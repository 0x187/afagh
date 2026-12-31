// ═══ Student attempt engine + SEB run guard + webcam
// (port of online-exam-attempt-engine.ts and online-exam-proctor.ts guard parts) ═══
package onlineexam

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/examnotify"
	"backend-go/internal/session"
)

func uaHashOf(ua string) *string {
	if ua == "" {
		return nil
	}
	h := sha256.Sum256([]byte(ua))
	v := hex.EncodeToString(h[:])
	return &v
}

func newSeed() string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	return fmt.Sprintf("%x-%x-%x-%x-%x", buf[0:4], buf[4:6], buf[6:8], buf[8:10], buf[10:16])
}

// ── Student exam list ──

type StudentExamRow struct {
	ExamID          int64      `json:"examId"`
	Title           string     `json:"title"`
	ExamType        string     `json:"examType"`
	Status          string     `json:"status"`
	Course          string     `json:"course"`
	StartAt         *time.Time `json:"startAt"`
	EndAt           *time.Time `json:"endAt"`
	DurationMinutes int        `json:"durationMinutes"`
	AttemptsAllowed int        `json:"attemptsAllowed"`
	AttemptsUsed    int        `json:"attemptsUsed"`
	LockdownLevel   string     `json:"lockdownLevel"`
	WebcamRequired  bool       `json:"webcamRequired"`
	ActiveAttemptID *int64     `json:"activeAttemptId"`
	LastAttemptID   *int64     `json:"lastAttemptId"`
	LastScore       *float64   `json:"lastScore"`
	LastPercentage  *float64   `json:"lastPercentage"`
	GradesFinalized bool       `json:"gradesFinalized"`
	AppealStatus    *string    `json:"appealStatus"`
	AppealKind      *string    `json:"appealKind"`
	// آخرین تلاشی که تصحیح آن کامل شده (GRADED/PUBLISHED + نمرهٔ معتبر).
	GradedAttemptID *int64 `json:"gradedAttemptId"`
	// آیا نمره و دکمهٔ اعتراض برای دانشجو نمایش داده شود؟ (resultPolicy)
	ResultVisible bool `json:"resultVisible"`
}

func (s *Service) ListStudentExams(ctx context.Context, user *session.User) ([]StudentExamRow, error) {
	_, _ = s.FinalizeOverdueAttempts(ctx, nil, 200)
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return []StudentExamRow{}, nil
	}
	rows, err := s.Pool.Query(ctx, `
		select e.id, e.title, e."examType", e.status, e."startAt", e."endAt", e."durationMinutes",
		       e."attemptsAllowed", e."lockdownLevel", e."webcamRequired", e."resultPolicy",
		       coalesce(so.course, c.title) as course,
		       (coalesce(so."gradesFinalizedAt", o."gradesFinalizedAt") is not null) as grades_finalized,
		       (select count(*) from online_exam_attempts a
		         where a."examId" = e.id and a."studentId" = $1)::int as attempts_used,
		       (select a.id from online_exam_attempts a
		         where a."examId" = e.id and a."studentId" = $1 and a.status = 'IN_PROGRESS'
		         order by a.id desc limit 1) as active_attempt,
		       (select a.id from online_exam_attempts a
		         where a."examId" = e.id and a."studentId" = $1
		         order by a.id desc limit 1) as last_attempt,
		       ga.score::float8 as last_score,
		       ga.percentage::float8 as last_percentage,
		       ga.id as graded_attempt,
		       ga.status as graded_status,
		       ga."submittedAt" as graded_submitted_at,
		       (select r.status from online_exam_review_requests r
		         join online_exam_attempts a2 on a2.id = r."attemptId"
		         where a2."examId" = e.id and a2."studentId" = $1
		         order by r.id desc limit 1) as appeal_status,
		       (select r.kind from online_exam_review_requests r
		         join online_exam_attempts a2 on a2.id = r."attemptId"
		         where a2."examId" = e.id and a2."studentId" = $1
		         order by r.id desc limit 1) as appeal_kind
		  from online_exam_defs e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		  /* فقط تلاشی که تصحیحش کامل شده (GRADED/PUBLISHED) — نمرهٔ خودکارِ
		     تلاشِ SUBMITTED مبنای نمایش نمره یا اعتراض نیست. */
		  left join lateral (
		    select a.id, a.score, a.percentage, a.status, a."submittedAt"
		      from online_exam_attempts a
		     where a."examId" = e.id and a."studentId" = $1
		       and a.status in ('GRADED','PUBLISHED') and a.score is not null
		     order by a.id desc limit 1
		  ) ga on true
		  left join lateral (
		    select en3."offeringId", o3."gradesFinalizedAt", c2.title as course
		      from enrollments en3
		      join online_exam_offerings eo3 on eo3."offeringId" = en3."offeringId" and eo3."examId" = e.id
		      join course_offerings o3 on o3.id = en3."offeringId"
		      join courses c2 on c2.id = o3."courseId"
		     where en3."studentId" = $1 and en3.status in ('REGISTERED','FINALIZED','PENDING_COUNCIL')
		     order by en3.id
		     limit 1
		  ) so on true
		 where e.status in ('PUBLISHED','RUNNING','CLOSED')
		   and so."offeringId" is not null
		   and ($2::int is null or coalesce(e."universityId", o."universityId") is null
		        or coalesce(e."universityId", o."universityId") = $2)
		 order by e."startAt" desc nulls last, e.id desc
		 limit 100`, student.ID, student.UniversityID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StudentExamRow{}
	for rows.Next() {
		var r StudentExamRow
		var webcam int16
		var resultPolicy string
		var gradedStatus *string
		var gradedSubmittedAt *time.Time
		if rows.Scan(&r.ExamID, &r.Title, &r.ExamType, &r.Status, &r.StartAt, &r.EndAt,
			&r.DurationMinutes, &r.AttemptsAllowed, &r.LockdownLevel, &webcam, &resultPolicy,
			&r.Course, &r.GradesFinalized, &r.AttemptsUsed, &r.ActiveAttemptID,
			&r.LastAttemptID, &r.LastScore, &r.LastPercentage, &r.GradedAttemptID,
			&gradedStatus, &gradedSubmittedAt, &r.AppealStatus,
			&r.AppealKind) == nil {
			r.WebcamRequired = webcam == 1
			r.ResultVisible = r.GradedAttemptID != nil && gradedStatus != nil &&
				IsResultVisible(resultPolicy, r.Status, *gradedStatus, gradedSubmittedAt)
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

// ── Pre-check info ──

type ExamCheckInfo struct {
	Exam struct {
		ID              int64      `json:"id"`
		Title           string     `json:"title"`
		ExamType        string     `json:"examType"`
		Course          string     `json:"course"`
		StartAt         *time.Time `json:"startAt"`
		EndAt           *time.Time `json:"endAt"`
		DurationMinutes int        `json:"durationMinutes"`
		AttemptsAllowed int        `json:"attemptsAllowed"`
		AttemptsUsed    int        `json:"attemptsUsed"`
		QuestionCount   int        `json:"questionCount"`
		TotalScore      float64    `json:"totalScore"`
		Status          string     `json:"status"`
	} `json:"exam"`
	Policy          RunPolicy `json:"policy"`
	ActiveAttemptID *int64    `json:"activeAttemptId"`
	CanStart        bool      `json:"canStart"`
	BlockReason     string    `json:"blockReason,omitempty"`
	ServerNow       time.Time `json:"serverNow"`
}

func (s *Service) ExamCheck(ctx context.Context, user *session.User, examID int64) (*ExamCheckInfo, error) {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	e, err := s.loadExam(ctx, examID)
	if err != nil {
		return nil, err
	}
	if UniversityMismatch(student.UniversityID, s.resolveExamUniversityID(ctx, e)) {
		return nil, errors.New("این آزمون به دانشگاه دیگری تعلق دارد.")
	}
	var enrolled bool
	_ = s.Pool.QueryRow(ctx, `select exists(
		select 1 from enrollments en
		join online_exam_offerings eo on eo."offeringId" = en."offeringId"
		where eo."examId"=$1 and en."studentId"=$2 and en.status in ('REGISTERED','FINALIZED','PENDING_COUNCIL'))`, examID, student.ID).Scan(&enrolled)
	if !enrolled {
		return nil, errors.New("شما در این درس ثبت‌نام نشده‌اید.")
	}
	info := &ExamCheckInfo{ServerNow: time.Now()}
	info.Exam.ID = e.ID
	info.Exam.Title = e.Title
	info.Exam.ExamType = e.ExamType
	info.Exam.StartAt = e.StartAt
	info.Exam.EndAt = e.EndAt
	info.Exam.DurationMinutes = e.DurationMinutes
	info.Exam.AttemptsAllowed = e.AttemptsAllowed
	info.Exam.Status = e.Status
	_ = s.Pool.QueryRow(ctx, `select c.title from course_offerings o join courses c on c.id=o."courseId"
		where o.id=$1`, e.OfferingID).Scan(&info.Exam.Course)
	_ = s.Pool.QueryRow(ctx, `select count(*)::int, coalesce(sum(score),0)::float8
		from online_exam_questions where "examId"=$1`, examID).
		Scan(&info.Exam.QuestionCount, &info.Exam.TotalScore)
	_ = s.Pool.QueryRow(ctx, `select count(*)::int from online_exam_attempts
		where "examId"=$1 and "studentId"=$2`, examID, student.ID).Scan(&info.Exam.AttemptsUsed)
	var active *int64
	_ = s.Pool.QueryRow(ctx, `select id from online_exam_attempts
		where "examId"=$1 and "studentId"=$2 and status='IN_PROGRESS' order by id desc limit 1`,
		examID, student.ID).Scan(&active)
	info.ActiveAttemptID = active
	info.Policy = ResolveRunPolicy(e.LockdownLevel, e.WebcamRequired, e.WebcamIntervalSeconds)
	now := time.Now()
	switch {
	case !IsExamAcceptingAttempts(e.Status):
		info.BlockReason = "این آزمون در دسترس نیست."
	case e.StartAt != nil && now.Before(*e.StartAt):
		info.BlockReason = "زمان شروع آزمون نرسیده است."
	case e.EndAt != nil && now.After(*e.EndAt):
		info.BlockReason = "پنجرهٔ زمانی آزمون تمام شده است."
	case active == nil && info.Exam.AttemptsUsed >= e.AttemptsAllowed:
		info.BlockReason = "تعداد تلاش‌های مجاز این آزمون تمام شده است."
	default:
		info.CanStart = true
	}
	return info, nil
}

// ── SEB run guard ──

type RunAccess struct {
	OK            bool
	Status        int
	Error         string
	Reason        string
	ExamID        int64
	AttemptStatus string
	ExpiresAt     *time.Time
	StudentID     int64
}

// CheckRunAccess mirrors checkRunAccess: ownership + university + STRICT SEB
// (missing headers allowed with event recorded — mobile; mismatch blocked).
func (s *Service) CheckRunAccess(ctx context.Context, user *session.User, attemptID int64,
	providedConfig, providedRequest, url string, body []byte) RunAccess {

	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return RunAccess{Status: 401, Error: "پروندهٔ دانشجو پیدا نشد."}
	}
	var examID int64
	var status, lockdown string
	var sebVerifiedAt, expiresAt *time.Time
	err = s.Pool.QueryRow(ctx, `select "examId", status, "lockdownLevelAtStart", "sebVerifiedAt", "expiresAt"
		from online_exam_attempts where id=$1 and "studentId"=$2`, attemptID, student.ID).
		Scan(&examID, &status, &lockdown, &sebVerifiedAt, &expiresAt)
	if err != nil {
		return RunAccess{Status: 404, Error: "تلاش پیدا نشد."}
	}
	var examUni *int64
	_ = s.Pool.QueryRow(ctx, `select coalesce(e."universityId", o."universityId")
		from online_exam_defs e join course_offerings o on o.id = e."offeringId"
		where e.id=$1`, examID).Scan(&examUni)
	if UniversityMismatch(student.UniversityID, examUni) {
		return RunAccess{Status: 403, Error: "این آزمون به دانشگاه دیگری تعلق دارد.", Reason: "UNIVERSITY_MISMATCH"}
	}
	ok := RunAccess{OK: true, ExamID: examID, AttemptStatus: status, ExpiresAt: expiresAt, StudentID: student.ID}
	if status != "IN_PROGRESS" || lockdown != "STRICT" {
		return ok
	}
	var cfgHash, examHash *string
	_ = s.Pool.QueryRow(ctx, `select "sebConfigKeyHash", "sebExamKeyHash" from online_exam_defs where id=$1`, examID).
		Scan(&cfgHash, &examHash)
	verdict, err := VerifySebRequest(providedConfig, providedRequest, examID, url, body,
		strVal(cfgHash), strVal(examHash), lockdown)
	if err != nil {
		return RunAccess{Status: 403, Error: "قفل مرورگر پیکربندی نشده است؛ با آموزش تماس بگیرید.", Reason: "SEB_NOT_CONFIGURED"}
	}
	if verdict.OK {
		if sebVerifiedAt == nil {
			_, _ = s.Pool.Exec(ctx, `update online_exam_attempts set "sebVerifiedAt"=now() where id=$1`, attemptID)
		}
		return ok
	}
	payload, _ := json.Marshal(map[string]any{"reason": verdict.Reason, "detail": verdict.Detail})
	_, _ = s.Pool.Exec(ctx, `insert into online_exam_events ("attemptId", type, severity, "payloadJson")
		values ($1,'SEB_MISMATCH',$2,$3::jsonb)`, attemptID, verdict.Severity, string(payload))
	_, _ = s.Pool.Exec(ctx, `update online_exam_attempts set "sebMismatchCount" = "sebMismatchCount" + 1 where id=$1`, attemptID)
	if verdict.Reason == "MISSING_HEADERS" && !s.strictSebRequired(ctx) {
		return ok
	}
	return RunAccess{Status: 403, Error: sebBlockMessage(verdict.Reason), Reason: verdict.Reason}
}

func strVal(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func sebBlockMessage(reason string) string {
	if reason == "MISSING_HEADERS" {
		return "این آزمون فقط داخل Safe Exam Browser اجرا می‌شود. فایل پیکربندی را دریافت و آزمون را از داخل مرورگر امن باز کنید."
	}
	return "اعتبارسنجی مرورگر امن این درخواست نامعتبر است. فایل پیکربندی را دوباره دریافت کنید یا با مراقب تماس بگیرید."
}

// CheckStartAccess mirrors checkStartAccess.
func (s *Service) CheckStartAccess(ctx context.Context, examID int64, providedConfig, providedRequest, url string, body []byte) RunAccess {
	var lockdown string
	var cfgHash, examHash *string
	err := s.Pool.QueryRow(ctx, `select "lockdownLevel", "sebConfigKeyHash", "sebExamKeyHash"
		from online_exam_defs where id=$1`, examID).Scan(&lockdown, &cfgHash, &examHash)
	if err != nil {
		return RunAccess{Status: 404, Error: "آزمون پیدا نشد."}
	}
	if lockdown != "STRICT" {
		return RunAccess{OK: true}
	}
	verdict, err := VerifySebRequest(providedConfig, providedRequest, examID, url, body,
		strVal(cfgHash), strVal(examHash), "STRICT")
	if err != nil {
		return RunAccess{Status: 403, Error: "قفل مرورگر پیکربندی نشده است؛ با آموزش تماس بگیرید.", Reason: "SEB_NOT_CONFIGURED"}
	}
	if verdict.OK || (verdict.Reason == "MISSING_HEADERS" && !s.strictSebRequired(ctx)) {
		return RunAccess{OK: true}
	}
	return RunAccess{Status: 403, Error: sebBlockMessage(verdict.Reason), Reason: verdict.Reason}
}

// ── Start attempt ──

func (s *Service) StartAttempt(ctx context.Context, user *session.User, examID int64, ip, ua string) (int64, error) {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return 0, err
	}
	e, err := s.loadExam(ctx, examID)
	if err != nil {
		return 0, err
	}
	if !IsExamAcceptingAttempts(e.Status) {
		return 0, errors.New("این آزمون در دسترس نیست.")
	}
	now := time.Now()
	if e.StartAt != nil && now.Before(*e.StartAt) {
		return 0, errors.New("زمان شروع آزمون نرسیده است.")
	}
	if e.EndAt != nil && now.After(*e.EndAt) {
		return 0, errors.New("پنجرهٔ زمانی آزمون تمام شده است.")
	}
	examUni := s.resolveExamUniversityID(ctx, e)
	if UniversityMismatch(student.UniversityID, examUni) {
		return 0, errors.New("این آزمون به دانشگاه دیگری تعلق دارد.")
	}
	var enrollmentID int64
	err = s.Pool.QueryRow(ctx, `select en.id from enrollments en
		join online_exam_offerings eo on eo."offeringId" = en."offeringId"
		where eo."examId"=$1 and en."studentId"=$2 and en.status in ('REGISTERED','FINALIZED','PENDING_COUNCIL') order by en.id limit 1`, examID, student.ID).Scan(&enrollmentID)
	if err != nil {
		return 0, errors.New("شما در این درس ثبت‌نام نشده‌اید.")
	}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext($1))`,
		fmt.Sprintf("exam_start:%d:%d", examID, student.ID)); err != nil {
		return 0, err
	}
	var count int
	_ = tx.QueryRow(ctx, `select count(*)::int from online_exam_attempts
		where "examId"=$1 and "studentId"=$2`, examID, student.ID).Scan(&count)
	attemptNo := count + 1
	if attemptNo > e.AttemptsAllowed {
		return 0, errors.New("تعداد تلاش‌های مجاز این آزمون تمام شده است.")
	}
	seed := newSeed()
	extraPct := 0
	_ = s.Pool.QueryRow(ctx, `select coalesce("extraTimePercent",0) from online_exam_accommodations where "examId"=$1 and "studentId"=$2`, examID, student.ID).Scan(&extraPct)
	extraPct = clampExtraTimePercent(extraPct)
	win := ComputeExamWindow(now, e.DurationMinutes, e.EndAt, extraPct, e.GraceSeconds)
	isStrict := e.LockdownLevel == "STRICT"
	var quitHash *string
	if isStrict {
		h := QuitPasswordHash(GenerateQuitPassword())
		quitHash = &h
		if e.sebConfigKeyHash == nil || e.sebExamKeyHash == nil {
			configKey, examKey, kerr := DeriveExamKeys(examID)
			if kerr != nil {
				return 0, errors.New("قفل مرورگر پیکربندی نشده است؛ با آموزش تماس بگیرید.")
			}
			if _, err := tx.Exec(ctx, `update online_exam_defs
				set "sebConfigKeyHash"=$2, "sebExamKeyHash"=$3 where id=$1`,
				examID, HashKey(configKey), HashKey(examKey)); err != nil {
				return 0, err
			}
		}
	}
	var attemptID int64
	err = tx.QueryRow(ctx, `
		insert into online_exam_attempts
		  ("examId","studentId","enrollmentId","attemptNo",status,seed,"startedAt","expiresAt",
		   "lastHeartbeatAt","ipFirst","ipLast","uaHash","lockdownLevelAtStart","webcamRequiredAtStart",
		   "sebQuitPasswordHash","integrityScore","extraTimePercent")
		values ($1,$2,$3,$4,'IN_PROGRESS',$5,$6,$7,$6,$8,$8,$9,$10,$11,$12,100,$13)
		returning id`,
		examID, student.ID, enrollmentID, attemptNo, seed, now, win.ExpiresAt,
		nullableStr(ip), uaHashOf(ua), e.LockdownLevel, boolInt(e.WebcamRequired), quitHash, extraPct).Scan(&attemptID)
	if err != nil {
		return 0, errors.New("شروع آزمون ناموفق بود.")
	}

	type built struct {
		examQuestionID *int64
		questionID     *int64
		score          float64
		snapshot       QuestionSnapshot
	}
	var builtList []built
	usedBank := map[int64]bool{}
	frows, err := tx.Query(ctx, `select id, "questionId", score::float8, "snapshotJson"
		from online_exam_questions where "examId"=$1 order by "order"`, examID)
	if err != nil {
		return 0, err
	}
	for frows.Next() {
		var id int64
		var qid *int64
		var score float64
		var snapRaw json.RawMessage
		if frows.Scan(&id, &qid, &score, &snapRaw) != nil {
			continue
		}
		if len(snapRaw) == 0 || string(snapRaw) == "null" {
			frows.Close()
			return 0, errors.New("این آزمون snapshot ندارد؛ لطفاً دوباره منتشر شود.")
		}
		var snap QuestionSnapshot
		if err := json.Unmarshal(snapRaw, &snap); err != nil {
			frows.Close()
			return 0, err
		}
		builtList = append(builtList, built{&id, qid, score, snap})
		if qid != nil {
			usedBank[*qid] = true
		}
	}
	frows.Close()

	// PER_STUDENT pools
	type poolRow struct {
		id        int64
		rule      PoolRuleInput
		scoreEach float64
		frozen    json.RawMessage
	}
	var pools []poolRow
	prows, err := tx.Query(ctx, `select id, "tagFilter", "typeFilter", "difficultyMin",
		"difficultyMax", "drawCount", "scoreEach"::float8, "frozenPoolJson" from online_exam_pool_rules
		where "examId"=$1 and "drawMode"='PER_STUDENT'`, examID)
	if err == nil {
		for prows.Next() {
			var p poolRow
			if prows.Scan(&p.id, &p.rule.TagFilter, &p.rule.TypeFilter, &p.rule.DifficultyMin,
				&p.rule.DifficultyMax, &p.rule.DrawCount, &p.scoreEach, &p.frozen) == nil {
				pools = append(pools, p)
			}
		}
		prows.Close()
	}
	if len(pools) > 0 {
		cands, err := s.poolCandidatesTx(ctx, tx, examUni, s.pickExamBankOwnerStaffID(ctx, e))
		if err != nil {
			return 0, err
		}
		for _, p := range pools {
			if len(p.frozen) > 0 && string(p.frozen) != "null" {
				var frozen []struct {
					QuestionID int64            `json:"questionId"`
					Snapshot   QuestionSnapshot `json:"snapshot"`
				}
				_ = json.Unmarshal(p.frozen, &frozen)
				var avail []int
				for i, f := range frozen {
					if !usedBank[f.QuestionID] {
						avail = append(avail, i)
					}
				}
				if len(avail) < p.rule.DrawCount {
					return 0, fmt.Errorf("استخر آزمون به اندازهٔ کافی سؤال واجد شرایط ندارد (%d/%d).", len(avail), p.rule.DrawCount)
				}
				// deterministic shuffle of indices
				idx := ShuffleWithSeed(avail, fmt.Sprintf("%s:pool:%d", seed, p.id))
				for _, i := range idx[:p.rule.DrawCount] {
					f := frozen[i]
					usedBank[f.QuestionID] = true
					qid := f.QuestionID
					builtList = append(builtList, built{nil, &qid, p.scoreEach, f.Snapshot})
				}
				continue
			}
			picked := PickPoolCandidates(cands, p.rule, fmt.Sprintf("%s:pool:%d", seed, p.id), usedBank)
			if len(picked) < p.rule.DrawCount {
				return 0, fmt.Errorf("استخر آزمون به اندازهٔ کافی سؤال واجد شرایط ندارد (%d/%d).", len(picked), p.rule.DrawCount)
			}
			for _, q := range picked {
				usedBank[q.ID] = true
				snap, err := s.snapshotForBankItem(ctx, tx, q.ID)
				if err != nil {
					continue
				}
				qid := q.ID
				builtList = append(builtList, built{nil, &qid, p.scoreEach, snap})
			}
		}
	}
	if len(builtList) == 0 {
		return 0, errors.New("این آزمون سؤالی ندارد.")
	}
	ordered := builtList
	if e.ShuffleQuestions {
		ordered = ShuffleWithSeed(builtList, seed+":questions")
	}
	for order, b := range ordered {
		render := BuildRenderMap(b.snapshot, e.ShuffleOptions, fmt.Sprintf("%s:q:%d", seed, order))
		snapRaw, _ := json.Marshal(b.snapshot)
		renderRaw, _ := json.Marshal(render)
		if _, err := tx.Exec(ctx, `insert into online_exam_attempt_questions
			("attemptId","examQuestionId","questionId","order",score,"snapshotJson","renderOptionsJson")
			values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
			attemptID, b.examQuestionID, b.questionID, order, b.score, string(snapRaw), string(renderRaw)); err != nil {
			return 0, err
		}
	}
	payload, _ := json.Marshal(map[string]any{"questions": len(builtList), "attemptNo": attemptNo})
	if _, err := tx.Exec(ctx, `insert into online_exam_events ("attemptId",type,severity,"payloadJson",ip,"uaHash")
		values ($1,'JOIN','INFO',$2::jsonb,$3,$4)`, attemptID, string(payload), nullableStr(ip), uaHashOf(ua)); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	s.audit(ctx, &user.ID, "ONLINE_EXAM_ATTEMPT_START", "online_exam_attempts", attemptID,
		map[string]any{"examId": examID, "attemptNo": attemptNo, "questions": len(builtList)})
	return attemptID, nil
}

func nullableStr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// ── Attempt state ──

type AttemptState struct {
	Attempt struct {
		ID          int64        `json:"id"`
		Status      string       `json:"status"`
		AttemptNo   int          `json:"attemptNo"`
		StartedAt   time.Time    `json:"startedAt"`
		ExpiresAt   time.Time    `json:"expiresAt"`
		SubmittedAt *time.Time   `json:"submittedAt"`
		Score       *float64     `json:"score"`
		MaxScore    *float64     `json:"maxScore"`
		Percentage  *float64     `json:"percentage"`
		Passed      *bool        `json:"passed"`
		Level       *LevelResult `json:"level"`
	} `json:"attempt"`
	Exam struct {
		ID                      int64  `json:"id"`
		Title                   string `json:"title"`
		ExamType                string `json:"examType"`
		DurationMinutes         int    `json:"durationMinutes"`
		GraceSeconds            int    `json:"graceSeconds"`
		AllowBackwardNav        bool   `json:"allowBackwardNav"`
		AllowReviewBeforeSubmit bool   `json:"allowReviewBeforeSubmit"`
		ResultPolicy            string `json:"resultPolicy"`
		ReviewPolicy            string `json:"reviewPolicy"`
		QuestionsPerPage        int    `json:"questionsPerPage"`
	} `json:"exam"`
	Lockdown struct {
		Policy          RunPolicy `json:"policy"`
		WebcamConsent   bool      `json:"webcamConsent"`
		SebRequest      bool      `json:"sebRequest"`
		ExtendedMinutes int       `json:"extendedMinutes"`
		Integrity       int       `json:"integrity"`
	} `json:"lockdown"`
	ServerNow     time.Time                       `json:"serverNow"`
	RemainingMs   int64                           `json:"remainingMs"`
	GraceEndsMs   int64                           `json:"graceEndsMs"`
	Questions     []StudentQuestion               `json:"questions"`
	Answers       map[int64]json.RawMessage       `json:"answers"`
	AnswerMeta    map[int64]map[string]*time.Time `json:"answerMeta"`
	ResultVisible bool                            `json:"resultVisible"`
}

func (s *Service) GetAttemptState(ctx context.Context, user *session.User, attemptID int64, ua string) (*AttemptState, error) {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	var examID int64
	var status, lockdown string
	var attemptNo, webcamReq, extended, integrity int
	var startedAt, expiresAt time.Time
	var submittedAt, consentAt *time.Time
	var score, maxScore, percentage *float64
	var passed *int16
	var levelRaw json.RawMessage
	err = s.Pool.QueryRow(ctx, `select "examId", status, "attemptNo", "startedAt", "expiresAt",
		"submittedAt", score::float8, "maxScore"::float8, percentage::float8, passed, "levelResult",
		"lockdownLevelAtStart", "webcamRequiredAtStart", "webcamConsentAt", "extendedMinutes",
		coalesce("integrityScore",100)
		from online_exam_attempts where id=$1 and "studentId"=$2`, attemptID, student.ID).
		Scan(&examID, &status, &attemptNo, &startedAt, &expiresAt, &submittedAt,
			&score, &maxScore, &percentage, &passed, &levelRaw, &lockdown, &webcamReq,
			&consentAt, &extended, &integrity)
	if err != nil {
		return nil, errors.New("تلاش پیدا نشد.")
	}
	e, err := s.loadExam(ctx, examID)
	if err != nil {
		return nil, err
	}
	if UniversityMismatch(student.UniversityID, s.resolveExamUniversityID(ctx, e)) {
		return nil, errors.New("این آزمون به دانشگاه دیگری تعلق دارد.")
	}
	rows, err := s.Pool.Query(ctx, `select id, "order", score::float8, "snapshotJson",
		"renderOptionsJson", "answerJson", "answerUpdatedAt"
		from online_exam_attempt_questions where "attemptId"=$1 order by "order"`, attemptID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	st := &AttemptState{
		Questions:  []StudentQuestion{},
		Answers:    map[int64]json.RawMessage{},
		AnswerMeta: map[int64]map[string]*time.Time{},
		ServerNow:  time.Now(),
	}
	for rows.Next() {
		var id int64
		var order int
		var qScore float64
		var snapRaw, renderRaw, answerRaw json.RawMessage
		var updatedAt *time.Time
		if rows.Scan(&id, &order, &qScore, &snapRaw, &renderRaw, &answerRaw, &updatedAt) != nil {
			continue
		}
		var snap QuestionSnapshot
		_ = json.Unmarshal(snapRaw, &snap)
		var render RenderMap
		_ = json.Unmarshal(renderRaw, &render)
		q := SanitizeQuestion(snap, render)
		q.ID, q.Order, q.Score = id, order, qScore
		st.Questions = append(st.Questions, q)
		if len(answerRaw) > 0 && string(answerRaw) != "null" {
			st.Answers[id] = answerRaw
		}
		st.AnswerMeta[id] = map[string]*time.Time{"updatedAt": updatedAt}
	}
	now := time.Now()
	graceEnds := expiresAt.Add(time.Duration(e.GraceSeconds) * time.Second)
	resultVisible := IsResultVisible(e.ResultPolicy, e.Status, status, submittedAt)
	st.ResultVisible = resultVisible
	st.Attempt.ID = attemptID
	st.Attempt.Status = status
	st.Attempt.AttemptNo = attemptNo
	st.Attempt.StartedAt = startedAt
	st.Attempt.ExpiresAt = expiresAt
	st.Attempt.SubmittedAt = submittedAt
	if resultVisible {
		st.Attempt.Score = score
		st.Attempt.MaxScore = maxScore
		st.Attempt.Percentage = percentage
		if passed != nil {
			p := *passed == 1
			st.Attempt.Passed = &p
		}
		st.Attempt.Level = AsLevelResult(levelRaw)
	}
	st.Exam.ID = e.ID
	st.Exam.Title = e.Title
	st.Exam.ExamType = e.ExamType
	st.Exam.DurationMinutes = e.DurationMinutes
	st.Exam.GraceSeconds = e.GraceSeconds
	st.Exam.AllowBackwardNav = e.AllowBackwardNav
	st.Exam.AllowReviewBeforeSubmit = e.AllowReviewBeforeSubmit
	st.Exam.ResultPolicy = e.ResultPolicy
	st.Exam.ReviewPolicy = e.ReviewPolicy
	st.Exam.QuestionsPerPage = e.QuestionsPerPage
	st.Lockdown.Policy = ResolveRunPolicy(lockdown, webcamReq == 1, e.WebcamIntervalSeconds)
	st.Lockdown.WebcamConsent = consentAt != nil
	st.Lockdown.SebRequest = LooksLikeSeb(ua)
	st.Lockdown.ExtendedMinutes = extended
	st.Lockdown.Integrity = integrity
	st.RemainingMs = RemainingMs(now, expiresAt)
	st.GraceEndsMs = RemainingMs(now, graceEnds)
	return st, nil
}

// ── Heartbeat / answer / events ──

func (s *Service) TouchHeartbeat(ctx context.Context, user *session.User, attemptID int64) error {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return err
	}
	tag, err := s.Pool.Exec(ctx, `update online_exam_attempts set "lastHeartbeatAt"=now()
		where id=$1 and "studentId"=$2 and status='IN_PROGRESS'`, attemptID, student.ID)
	if err != nil || tag.RowsAffected() == 0 {
		return errors.New("این تلاش در حال اجرا نیست.")
	}
	return nil
}

type SaveAnswerResult struct {
	SavedAt     time.Time `json:"savedAt"`
	RemainingMs int64     `json:"remainingMs"`
	AcceptedSeq *int64    `json:"acceptedSeq"`
}

func (s *Service) SaveAnswer(ctx context.Context, user *session.User, attemptID, attemptQuestionID int64,
	answerRaw json.RawMessage, seq *int64, actionAt *time.Time) (*SaveAnswerResult, string, error) {

	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return nil, "", err
	}
	var examID int64
	var status string
	var expiresAt time.Time
	var webcamReq int
	var consentAt *time.Time
	err = s.Pool.QueryRow(ctx, `select "examId", status, "expiresAt", "webcamRequiredAtStart", "webcamConsentAt" from online_exam_attempts
		where id=$1 and "studentId"=$2`, attemptID, student.ID).Scan(&examID, &status, &expiresAt, &webcamReq, &consentAt)
	if err != nil {
		return nil, "", errors.New("تلاش پیدا نشد.")
	}
	if status != "IN_PROGRESS" {
		return nil, "", errors.New("این تلاش بسته شده است.")
	}
	if webcamReq == 1 && consentAt == nil {
		return nil, "WEBCAM_CONSENT_REQUIRED", errors.New("برای ذخیرهٔ پاسخ ابتدا رضایت وب‌کم را ثبت کنید.")
	}
	var grace int
	_ = s.Pool.QueryRow(ctx, `select "graceSeconds" from online_exam_defs where id=$1`, examID).Scan(&grace)
	if time.Now().After(expiresAt.Add(time.Duration(grace) * time.Second)) {
		return nil, "", errors.New("زمان پاسخ‌دهی تمام شده است.")
	}
	if !IsValidAnswerShape(answerRaw) {
		return nil, "", errors.New("ساختار پاسخ نامعتبر است.")
	}
	if len(answerRaw) > 20000 {
		return nil, "", errors.New("پاسخ بیش از حد بزرگ است.")
	}
	now := time.Now()
	tag, err := s.Pool.Exec(ctx, `
		with aq_upd as (
		  update online_exam_attempt_questions
		     set "answerJson" = $3::jsonb, "answerUpdatedAt" = $4,
		         "answerSeq" = greatest("answerSeq", coalesce($7::bigint, "answerSeq"))
		   where id = $1 and "attemptId" = $2
		     and ($7::bigint is null or $7::bigint > "answerSeq")
		     and ($5::timestamptz is null or "answerUpdatedAt" is null
		          or "answerUpdatedAt" <= $5::timestamptz + interval '10 seconds')
		  returning 1 as ok
		)
		update online_exam_attempts
		   set "lastHeartbeatAt" = $4
		 where id = $2 and "studentId" = $6 and status = 'IN_PROGRESS'
		   and exists (select 1 from aq_upd)`,
		attemptQuestionID, attemptID, string(answerRaw), now, actionAt, student.ID, seq)
	if err != nil {
		return nil, "", errors.New("ذخیرهٔ پاسخ ناموفق بود.")
	}
	if tag.RowsAffected() == 0 {
		var exists bool
		_ = s.Pool.QueryRow(ctx, `select exists(select 1 from online_exam_attempt_questions
			where id=$1 and "attemptId"=$2)`, attemptQuestionID, attemptID).Scan(&exists)
		if exists {
			return nil, "STALE_ANSWER", errors.New("این پاسخ قدیمی‌تر از نسخهٔ ذخیره‌شدهٔ سرور است و نادیده گرفته شد.")
		}
		return nil, "", errors.New("سؤال تلاش پیدا نشد.")
	}
	return &SaveAnswerResult{SavedAt: now, RemainingMs: RemainingMs(now, expiresAt), AcceptedSeq: seq}, "", nil
}

type ClientEvent struct {
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload"`
}

var deviceHashRe = regexp.MustCompile(`^[a-f0-9]{16,64}$`)

func (s *Service) LogEvents(ctx context.Context, user *session.User, attemptID int64, events []ClientEvent) error {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return err
	}
	var deviceHash *string
	var attemptStatus string
	err = s.Pool.QueryRow(ctx, `select "deviceHash", status from online_exam_attempts
		where id=$1 and "studentId"=$2`, attemptID, student.ID).Scan(&deviceHash, &attemptStatus)
	if err == nil && attemptStatus != "IN_PROGRESS" {
		return nil
	}
	var existingEvents int
	_ = s.Pool.QueryRow(ctx, `select count(*)::int from online_exam_events where "attemptId"=$1`, attemptID).Scan(&existingEvents)
	if existingEvents >= 2000 {
		return nil
	}
	if err != nil {
		return errors.New("تلاش پیدا نشد.")
	}
	type cleanEvent struct {
		typ, severity string
		payload       json.RawMessage
	}
	var clean []cleanEvent
	allowedClient := map[string]bool{"TAB_BLUR": true, "WINDOW_BLUR": true, "TAB_FOCUS": true, "COPY_ATTEMPT": true, "CUT_ATTEMPT": true, "PASTE_ATTEMPT": true, "CONTEXT_MENU": true, "PRINT_ATTEMPT": true, "DRAG_ATTEMPT": true, "SELECT_ATTEMPT": true, "FULLSCREEN_EXIT": true, "NETWORK_LOSS": true, "WEBCAM_OFF": true, "WEBCAM_DENIED": true, "FACE_ABSENT": true, "EXTENDED_DISPLAY": true, "DEVTOOLS_HINT": true, "OTHER": true}
	for _, e := range events {
		if len(clean) >= 20 {
			break
		}
		t := NormalizeEventType(e.Type)
		if !allowedClient[t] {
			continue
		}
		payload := e.Payload
		if len(payload) > 2000 {
			payload = json.RawMessage(`{"truncated":true}`)
		}
		clean = append(clean, cleanEvent{t, SeverityFor(t), payload})
	}
	bound := strVal(deviceHash)
	for _, e := range events {
		var payload struct {
			DeviceHash string `json:"deviceHash"`
		}
		if json.Unmarshal(e.Payload, &payload) != nil {
			continue
		}
		hash := strings.ToLower(strings.TrimSpace(payload.DeviceHash))
		if len(hash) > 64 {
			hash = hash[:64]
		}
		if !deviceHashRe.MatchString(hash) {
			continue
		}
		if bound == "" {
			bound = hash
			_, _ = s.Pool.Exec(ctx, `update online_exam_attempts set "deviceHash"=$2 where id=$1`, attemptID, hash)
			continue
		}
		if hash != bound && len(clean) < 20 {
			p, _ := json.Marshal(map[string]any{"from": bound[:8], "to": hash[:8]})
			clean = append(clean, cleanEvent{"DEVICE_CHANGE", SeverityFor("DEVICE_CHANGE"), p})
		}
	}
	if len(clean) == 0 {
		return nil
	}
	for _, e := range clean {
		var payload any
		if len(e.payload) > 0 {
			payload = string(e.payload)
		}
		_, _ = s.Pool.Exec(ctx, `insert into online_exam_events ("attemptId",type,severity,"payloadJson")
			values ($1,$2,$3,$4::jsonb)`, attemptID, e.typ, e.severity, payload)
	}
	rows, err := s.Pool.Query(ctx, `select type from online_exam_events where "attemptId"=$1`, attemptID)
	if err == nil {
		var types []string
		for rows.Next() {
			var t string
			if rows.Scan(&t) == nil {
				types = append(types, t)
			}
		}
		rows.Close()
		_, _ = s.Pool.Exec(ctx, `update online_exam_attempts
			set "lastHeartbeatAt"=now(), "integrityScore"=$2 where id=$1`, attemptID, IntegrityScore(types))
	}
	return nil
}

// ── Submit ──

type SubmitResult struct {
	Status        string       `json:"status"`
	ResultVisible bool         `json:"resultVisible"`
	Score         *float64     `json:"score"`
	MaxScore      *float64     `json:"maxScore"`
	Percentage    *float64     `json:"percentage"`
	Passed        *bool        `json:"passed"`
	Level         *LevelResult `json:"level"`
	NeedsManual   bool         `json:"needsManual"`
}

func (s *Service) SubmitAttempt(ctx context.Context, user *session.User, attemptID int64, reason string) (*SubmitResult, error) {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	if !inList([]string{"MANUAL", "TIMEOUT"}, reason) {
		reason = "MANUAL"
	}
	var webcamReq int
	var consentAt, expiresAt *time.Time
	var grace int
	_ = s.Pool.QueryRow(ctx, `select a."webcamRequiredAtStart", a."webcamConsentAt", a."expiresAt", e."graceSeconds"
		from online_exam_attempts a join online_exam_defs e on e.id=a."examId"
		where a.id=$1 and a."studentId"=$2`, attemptID, student.ID).Scan(&webcamReq, &consentAt, &expiresAt, &grace)
	if reason == "MANUAL" && webcamReq == 1 && consentAt == nil {
		return nil, errors.New("WEBCAM_CONSENT_REQUIRED: برای ارسال دستی ابتدا رضایت وب‌کم را ثبت کنید.")
	}
	if expiresAt != nil {
		if reason == "TIMEOUT" && time.Now().Before(*expiresAt) {
			return nil, errors.New("هنوز زمان آزمون تمام نشده است.")
		}
		if reason == "MANUAL" && time.Now().After(expiresAt.Add(time.Duration(grace)*time.Second)) {
			reason = "TIMEOUT"
		}
	}
	return s.submitCore(ctx, attemptID, reason, user.ID, &student.ID)
}

func (s *Service) ForceSubmitAsProctor(ctx context.Context, attemptID, actorUserID int64) (*SubmitResult, error) {
	return s.submitCore(ctx, attemptID, "PROCTOR", actorUserID, nil)
}

func (s *Service) submitCore(ctx context.Context, attemptID int64, reason string, actorUserID int64, studentID *int64) (*SubmitResult, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var examID int64
	var status string
	var submittedAt *time.Time
	var curScore, curMax, curPct *float64
	var curPassed *int16
	var curLevel json.RawMessage
	query := `select "examId", status, "submittedAt", score::float8, "maxScore"::float8,
		percentage::float8, passed, "levelResult" from online_exam_attempts where id=$1`
	args := []any{attemptID}
	if studentID != nil {
		query += ` and "studentId"=$2`
		args = append(args, *studentID)
	}
	query += ` for update`
	err = tx.QueryRow(ctx, query, args...).Scan(&examID, &status, &submittedAt,
		&curScore, &curMax, &curPct, &curPassed, &curLevel)
	if err != nil {
		return nil, errors.New("تلاش پیدا نشد.")
	}
	if status == "VOIDED" {
		return nil, errors.New("این تلاش ابطال شده است.")
	}
	e, err := s.loadExamTx(ctx, tx, examID)
	if err != nil {
		return nil, err
	}
	if status != "IN_PROGRESS" {
		visible := IsResultVisible(e.ResultPolicy, e.Status, status, submittedAt)
		res := &SubmitResult{Status: status, ResultVisible: visible, NeedsManual: status == "SUBMITTED"}
		if visible {
			res.Score, res.MaxScore, res.Percentage = curScore, curMax, curPct
			if curPassed != nil {
				p := *curPassed == 1
				res.Passed = &p
			}
			res.Level = AsLevelResult(curLevel)
		}
		return res, tx.Commit(ctx)
	}

	rows, err := tx.Query(ctx, `select id, score::float8, "snapshotJson", "renderOptionsJson", "answerJson"
		from online_exam_attempt_questions where "attemptId"=$1 order by "order"`, attemptID)
	if err != nil {
		return nil, err
	}
	type aq struct {
		id     int64
		score  float64
		snap   QuestionSnapshot
		answer *StudentAnswer
	}
	var aqs []aq
	for rows.Next() {
		var id int64
		var score float64
		var snapRaw, renderRaw, answerRaw json.RawMessage
		if rows.Scan(&id, &score, &snapRaw, &renderRaw, &answerRaw) != nil {
			continue
		}
		var snap QuestionSnapshot
		_ = json.Unmarshal(snapRaw, &snap)
		var render RenderMap
		_ = json.Unmarshal(renderRaw, &render)
		var answer *StudentAnswer
		if len(answerRaw) > 0 && string(answerRaw) != "null" {
			var a StudentAnswer
			if json.Unmarshal(answerRaw, &a) == nil {
				answer = ResolveMatchAnswer(&a, render)
			}
		}
		aqs = append(aqs, aq{id, score, snap, answer})
	}
	rows.Close()

	var total, maxTotal float64
	needsManual := false
	for _, q := range aqs {
		g := GradeQuestion(q.snap, q.answer, q.score)
		if q.snap.Type != "DESCRIPTION" {
			maxTotal += q.score
		}
		if g.Score == nil || g.NeedsManual {
			needsManual = true
			if _, err := tx.Exec(ctx, `update online_exam_attempt_questions
				set "autoScore"=null, "finalScore"=null, "gradingStatus"='UNGRADED' where id=$1`, q.id); err != nil {
				return nil, err
			}
		} else {
			total += *g.Score
			if _, err := tx.Exec(ctx, `update online_exam_attempt_questions
				set "autoScore"=$2, "finalScore"=$2, "gradingStatus"='AUTO_GRADED' where id=$1`, q.id, *g.Score); err != nil {
				return nil, err
			}
		}
	}
	total = round2(maxFloat(0, total))
	maxTotal = round2(maxTotal)
	percentage := 0.0
	if maxTotal > 0 {
		percentage = round2(total / maxTotal * 100)
	}
	var passed *bool
	if e.PassScore != nil && !needsManual {
		p := percentage/100*20 >= *e.PassScore
		passed = &p
	}
	var level *LevelResult
	if !needsManual {
		level = ResolveLevel(e.LevelCuts, &percentage)
	}
	newStatus := "GRADED"
	if needsManual {
		newStatus = "SUBMITTED"
	}
	now := time.Now()
	evRows, _ := tx.Query(ctx, `select type from online_exam_events where "attemptId"=$1`, attemptID)
	var evTypes []string
	if evRows != nil {
		for evRows.Next() {
			var t string
			if evRows.Scan(&t) == nil {
				evTypes = append(evTypes, t)
			}
		}
		evRows.Close()
	}
	integrity := IntegrityScore(evTypes)
	var levelJSON any
	if level != nil {
		raw, _ := json.Marshal(level)
		levelJSON = string(raw)
	}
	var passedInt *int
	if passed != nil {
		v := boolInt(*passed)
		passedInt = &v
	}
	if _, err := tx.Exec(ctx, `update online_exam_attempts set status=$2, "submittedAt"=$3,
		"submitReason"=$4, score=$5, "maxScore"=$6, percentage=$7, passed=$8,
		"levelResult"=$9::jsonb, "integrityScore"=$10 where id=$1`,
		attemptID, newStatus, now, reason, total, maxTotal, percentage, passedInt, levelJSON, integrity); err != nil {
		return nil, err
	}
	eventType := "SUBMIT"
	if reason == "TIMEOUT" || reason == "FORCED" || reason == "PROCTOR" {
		eventType = "FORCE_SUBMIT"
	}
	var levelLabel any
	if level != nil {
		levelLabel = level.Label
	}
	payload, _ := json.Marshal(map[string]any{
		"reason": reason, "score": total, "max": maxTotal, "needsManual": needsManual,
		"level": levelLabel, "byProctor": studentID == nil,
	})
	if _, err := tx.Exec(ctx, `insert into online_exam_events ("attemptId",type,severity,"payloadJson")
		values ($1,$2,'INFO',$3::jsonb)`, attemptID, eventType, string(payload)); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	s.audit(ctx, &actorUserID, "ONLINE_EXAM_ATTEMPT_SUBMIT", "online_exam_attempts", attemptID,
		map[string]any{"examId": examID, "reason": reason, "score": total, "maxScore": maxTotal, "needsManual": needsManual})
	visible := IsResultVisible(e.ResultPolicy, e.Status, newStatus, &now)
	res := &SubmitResult{Status: newStatus, ResultVisible: visible, NeedsManual: needsManual}
	if visible {
		res.Score, res.MaxScore, res.Percentage, res.Passed, res.Level = &total, &maxTotal, &percentage, passed, level
	}
	// P1-E3: exam-event notification only for the student's own submit
	// (not proctor), after commit, respecting the examEvents pref (0184).
	if studentID != nil {
		s.notifyExamSubmit(ctx, actorUserID, attemptID, examID, e.Title, reason, visible, total, maxTotal)
	}
	return res, nil
}

func maxFloat(a, b float64) float64 {
	if a > b {
		return a
	}
	return b
}

func (s *Service) loadExamTx(ctx context.Context, tx pgx.Tx, examID int64) (*Exam, error) {
	row := tx.QueryRow(ctx, `select `+examCols+` from online_exam_defs where id = $1`, examID)
	e, err := scanExam(row.Scan)
	if err != nil {
		return nil, errors.New("آزمون پیدا نشد.")
	}
	return e, nil
}

// ── Webcam consent / shots ──

const WebcamRetentionDays = 30
const webcamMaxBytes = 512 * 1024
const webcamMinGap = 20 * time.Second

func (s *Service) RecordWebcamConsent(ctx context.Context, user *session.User, attemptID int64, deviceHash, ip string) error {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return err
	}
	var status string
	var webcamReq int
	err = s.Pool.QueryRow(ctx, `select status, "webcamRequiredAtStart" from online_exam_attempts
		where id=$1 and "studentId"=$2`, attemptID, student.ID).Scan(&status, &webcamReq)
	if err != nil {
		return errors.New("تلاش پیدا نشد.")
	}
	if status != "IN_PROGRESS" {
		return errors.New("این تلاش بسته شده است.")
	}
	if webcamReq != 1 {
		return errors.New("این آزمون وب‌کم لازم ندارد.")
	}
	now := time.Now()
	if deviceHash != "" {
		_, _ = s.Pool.Exec(ctx, `update online_exam_attempts set "webcamConsentAt"=$2, "deviceHash"=$3 where id=$1`,
			attemptID, now, deviceHash)
	} else {
		_, _ = s.Pool.Exec(ctx, `update online_exam_attempts set "webcamConsentAt"=$2 where id=$1`, attemptID, now)
	}
	payload, _ := json.Marshal(map[string]any{"at": now.Format(time.RFC3339), "retentionDays": s.webcamRetentionDays(ctx)})
	_, _ = s.Pool.Exec(ctx, `insert into online_exam_events ("attemptId",type,severity,"payloadJson",ip)
		values ($1,'WEBCAM_CONSENT',$2,$3::jsonb,$4)`, attemptID, SeverityFor("WEBCAM_CONSENT"), string(payload), nullableStr(ip))
	return nil
}

func (s *Service) SaveWebcamShot(ctx context.Context, user *session.User, attemptID int64, data []byte, mime, trigger string) (id *int64, skipped string, err error) {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return nil, "", err
	}
	var examID int64
	var status string
	var consentAt, lastAt *time.Time
	var webcamReq int
	err = s.Pool.QueryRow(ctx, `select "examId", status, "webcamConsentAt", "lastWebcamAt", "webcamRequiredAtStart"
		from online_exam_attempts where id=$1 and "studentId"=$2`, attemptID, student.ID).
		Scan(&examID, &status, &consentAt, &lastAt, &webcamReq)
	if err != nil {
		return nil, "", errors.New("تلاش پیدا نشد.")
	}
	if status != "IN_PROGRESS" {
		return nil, "", errors.New("این تلاش بسته شده است.")
	}
	if webcamReq != 1 {
		return nil, "", errors.New("این آزمون وب‌کم لازم ندارد.")
	}
	if consentAt == nil {
		return nil, "", errors.New("رضایت‌نامهٔ وب‌کم ثبت نشده است.")
	}
	if len(data) == 0 {
		return nil, "", errors.New("تصویر خالی است.")
	}
	if len(data) > webcamMaxBytes {
		return nil, "", errors.New("حجم تصویر بیش از حد است.")
	}
	if !inList([]string{"image/jpeg", "image/png", "image/webp"}, mime) {
		return nil, "", errors.New("فرمت تصویر مجاز نیست.")
	}
	now := time.Now()
	if lastAt != nil && now.Sub(*lastAt) < webcamMinGap {
		return nil, "too-soon", nil
	}
	if s.Archive == nil {
		return nil, "", errors.New("آرشیو فایل پیکربندی نشده است (S3/MinIO).")
	}
	ext := "jpg"
	if mime == "image/png" {
		ext = "png"
	} else if mime == "image/webp" {
		ext = "webp"
	}
	randBuf := make([]byte, 5)
	_, _ = rand.Read(randBuf)
	key := fmt.Sprintf("exam-webcam/%d/%d/%d-%x.%s", examID, attemptID, now.UnixMilli(), randBuf, ext)
	if err := s.Archive.Put(ctx, key, mime, data); err != nil {
		return nil, "", err
	}
	if trigger != "EVENT" && trigger != "MANUAL" {
		trigger = "PERIODIC"
	}
	var shotID int64
	err = s.Pool.QueryRow(ctx, `insert into online_exam_webcam_shots
		("attemptId", at, "objectKey", mime, bytes, trigger, "expiresAt")
		values ($1,$2,$3,$4,$5,$6,$7) returning id`,
		attemptID, now, key, mime, len(data), trigger,
		now.Add(time.Duration(s.webcamRetentionDays(ctx))*24*time.Hour)).Scan(&shotID)
	if err != nil {
		return nil, "", err
	}
	_, _ = s.Pool.Exec(ctx, `update online_exam_attempts set "lastWebcamAt"=$2 where id=$1`, attemptID, now)
	return &shotID, "", nil
}

// PurgeExpiredWebcamShots — cron; row remains as deletion evidence.
func (s *Service) PurgeExpiredWebcamShots(ctx context.Context, limit int) (scanned, removed, failed int, err error) {
	if limit < 1 {
		limit = 1
	}
	if limit > 2000 {
		limit = 2000
	}
	rows, err := s.Pool.Query(ctx, `select id, "objectKey" from online_exam_webcam_shots
		where "deletedAt" is null and "expiresAt" <= now() limit $1`, limit)
	if err != nil {
		return 0, 0, 0, err
	}
	type shot struct {
		id  int64
		key string
	}
	var shots []shot
	for rows.Next() {
		var sh shot
		if rows.Scan(&sh.id, &sh.key) == nil {
			shots = append(shots, sh)
		}
	}
	rows.Close()
	for _, sh := range shots {
		scanned++
		if s.Archive == nil {
			failed++
			continue
		}
		if err := s.Archive.Delete(ctx, sh.key); err != nil {
			failed++
			continue
		}
		if _, err := s.Pool.Exec(ctx, `update online_exam_webcam_shots set "deletedAt"=now() where id=$1`, sh.id); err != nil {
			failed++
			continue
		}
		removed++
	}
	return scanned, removed, failed, nil
}

// ── SEB config issue ──

func (s *Service) IssueSebConfig(ctx context.Context, user *session.User, origin string, examID, attemptID int64) (xml, filename string, err error) {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return "", "", err
	}
	var quitHash *string
	var attemptLockdown string
	if attemptID > 0 {
		var aExamID, aStudentID int64
		err := s.Pool.QueryRow(ctx, `select "examId", "studentId", "sebQuitPasswordHash", "lockdownLevelAtStart"
			from online_exam_attempts where id=$1`, attemptID).
			Scan(&aExamID, &aStudentID, &quitHash, &attemptLockdown)
		if err != nil || aStudentID != student.ID {
			return "", "", errors.New("تلاش پیدا نشد.")
		}
		examID = aExamID
	}
	if examID <= 0 {
		return "", "", errors.New("شناسهٔ آزمون لازم است.")
	}
	e, err := s.loadExam(ctx, examID)
	if err != nil {
		return "", "", err
	}
	if UniversityMismatch(student.UniversityID, s.resolveExamUniversityID(ctx, e)) {
		return "", "", errors.New("این آزمون به دانشگاه دیگری تعلق دارد.")
	}
	if e.LockdownLevel != "STRICT" && attemptLockdown != "STRICT" {
		return "", "", errors.New("این آزمون قفل مرورگر ندارد؛ نیازی به فایل SEB نیست.")
	}
	var enrolled bool
	_ = s.Pool.QueryRow(ctx, `select exists(
		select 1 from enrollments en
		join online_exam_offerings eo on eo."offeringId" = en."offeringId"
		where en."studentId"=$1 and eo."examId"=$2)`, student.ID, examID).Scan(&enrolled)
	if !enrolled {
		return "", "", errors.New("شما در این درس ثبت‌نام نشده‌اید.")
	}
	if e.sebConfigKeyHash == nil || e.sebExamKeyHash == nil {
		configKey, examKey, kerr := DeriveExamKeys(examID)
		if kerr != nil {
			return "", "", kerr
		}
		_, _ = s.Pool.Exec(ctx, `update online_exam_defs set "sebConfigKeyHash"=$2, "sebExamKeyHash"=$3 where id=$1`,
			examID, HashKey(configKey), HashKey(examKey))
	}
	origin = strings.TrimRight(origin, "/")
	quit := strVal(quitHash)
	if quit == "" {
		quit = strVal(e.sebQuitHash)
	}
	xml, err = BuildSebConfigXML(examID, e.Title, origin+"/student/online-exams", origin, quit)
	if err != nil {
		return "", "", err
	}
	return xml, SebConfigFilename(examID, e.Title), nil
}

// ── Answer file upload ──

var uploadMimeExt = map[string]string{
	"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
	"application/pdf": "pdf", "application/msword": "doc",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
}

const uploadMaxBytes = 4 * 1024 * 1024

func (s *Service) UploadAnswerFile(ctx context.Context, user *session.User, attemptID, attemptQuestionID int64, data []byte, mime string) (fileID, url string, err error) {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return "", "", err
	}
	var examID int64
	var status string
	var expiresAt time.Time
	err = s.Pool.QueryRow(ctx, `select "examId", status, "expiresAt" from online_exam_attempts
		where id=$1 and "studentId"=$2`, attemptID, student.ID).Scan(&examID, &status, &expiresAt)
	if err != nil {
		return "", "", errors.New("تلاش پیدا نشد.")
	}
	if status != "IN_PROGRESS" {
		return "", "", errors.New("این تلاش بسته شده است.")
	}
	var grace int
	_ = s.Pool.QueryRow(ctx, `select "graceSeconds" from online_exam_defs where id=$1`, examID).Scan(&grace)
	if time.Now().After(expiresAt.Add(time.Duration(grace) * time.Second)) {
		return "", "", errors.New("زمان پاسخ‌دهی تمام شده است.")
	}
	var snapRaw json.RawMessage
	err = s.Pool.QueryRow(ctx, `select "snapshotJson" from online_exam_attempt_questions
		where id=$1 and "attemptId"=$2`, attemptQuestionID, attemptID).Scan(&snapRaw)
	if err != nil {
		return "", "", errors.New("سؤال تلاش پیدا نشد.")
	}
	var snap struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(snapRaw, &snap)
	if snap.Type != "ESSAY" {
		return "", "", errors.New("آپلود فایل فقط برای سؤال تشریحی مجاز است.")
	}
	if len(data) > uploadMaxBytes {
		return "", "", errors.New("حجم فایل بیش از ۴ مگابایت است.")
	}
	if !magicMatchesMime(data, mime) {
		return "", "", errors.New("محتوای فایل با فرمت اعلام‌شده نمی‌خواند.")
	}
	ext, ok := uploadMimeExt[mime]
	if !ok {
		return "", "", errors.New("فرمت مجاز نیست؛ فقط JPG/PNG/WebP، PDF و Word (doc/docx).")
	}
	if len(data) == 0 {
		return "", "", errors.New("فایل خالی است.")
	}
	if s.Archive == nil {
		return "", "", errors.New("آرشیو فایل پیکربندی نشده است (S3/MinIO).")
	}
	key := fmt.Sprintf("exam-answers/%d/%d/%s.%s", attemptID, attemptQuestionID, newSeed(), ext)
	if err := s.Archive.Put(ctx, key, mime, data); err != nil {
		return "", "", err
	}
	// لینک از طریق اپ سرو می‌شود (میزبان داخلی MinIO از مرورگر باز نمیشود).
	url = examnotify.FileURL(key)
	s.audit(ctx, &user.ID, "ONLINE_EXAM_ANSWER_UPLOAD", "online_exam_attempts", attemptID,
		map[string]any{"examId": examID, "attemptQuestionId": attemptQuestionID, "size": len(data), "mime": mime})
	return key, url, nil
}

func magicMatchesMime(data []byte, mime string) bool {
	if len(data) < 4 {
		return false
	}
	switch mime {
	case "image/jpeg":
		return data[0] == 0xff && data[1] == 0xd8
	case "image/png":
		return string(data[:4]) == "\x89PNG"
	case "image/webp":
		return len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP"
	case "application/pdf":
		return string(data[:4]) == "%PDF"
	case "application/msword":
		return data[0] == 0xd0 && data[1] == 0xcf
	case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
		return data[0] == 'P' && data[1] == 'K'
	}
	return false
}

// FinalizeOverdueAttempts auto-submits expired IN_PROGRESS attempts (lazy + cron).
func (s *Service) FinalizeOverdueAttempts(ctx context.Context, examID *int64, limit int) (int, error) {
	if limit < 1 || limit > 500 {
		limit = 200
	}
	rows, err := s.Pool.Query(ctx, `select a.id from online_exam_attempts a join online_exam_defs e on e.id=a."examId"
		where a.status='IN_PROGRESS' and a."expiresAt" + (e."graceSeconds" * interval '1 second') < now()
		and ($1::bigint is null or a."examId"=$1) order by a.id limit $2`, examID, limit)
	if err != nil {
		return 0, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	done := 0
	for _, id := range ids {
		if _, err := s.submitCore(ctx, id, "TIMEOUT", 0, nil); err == nil {
			done++
		}
	}
	return done, nil
}

func (s *Service) FinalizeOpenAttempts(ctx context.Context, examID int64) (int, error) {
	rows, err := s.Pool.Query(ctx, `select id from online_exam_attempts where "examId"=$1 and status='IN_PROGRESS' order by id limit 500`, examID)
	if err != nil {
		return 0, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	done := 0
	for _, id := range ids {
		if _, err := s.submitCore(ctx, id, "TIMEOUT", 0, nil); err == nil {
			done++
		}
	}
	return done, nil
}
