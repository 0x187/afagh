// ═══ Grading queue/manual/publish + analysis + results CSV
// (port of online-exam-grading.ts, -analysis.ts, api/admin/online-exams/[id]/*) ═══
package onlineexam

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"backend-go/internal/examnotify"
	"backend-go/internal/session"
)

type GradingRow struct {
	AttemptID     int64        `json:"attemptId"`
	AttemptNo     int          `json:"attemptNo"`
	Status        string       `json:"status"`
	SubmittedAt   *time.Time   `json:"submittedAt"`
	Score         *float64     `json:"score"`
	MaxScore      *float64     `json:"maxScore"`
	Percentage    *float64     `json:"percentage"`
	Passed        *bool        `json:"passed"`
	Level         *LevelResult `json:"level"`
	PendingManual int          `json:"pendingManual"`
	Integrity     int          `json:"integrity"`
	StudentCode   string       `json:"studentCode"`
	StudentName   string       `json:"studentName"`
	// آخرین اعتراض به نمرهٔ همین تلاش (در صفحهٔ تصحیح دیده میشود).
	ObjectionID        *int64     `json:"objectionId"`
	ObjectionStatus    *string    `json:"objectionStatus"`
	ObjectionReason    *string    `json:"objectionReason"`
	ObjectionCreatedAt *time.Time `json:"objectionCreatedAt"`
}

func (s *Service) GradingQueue(ctx context.Context, user *session.User, examID int64) (*Exam, []GradingRow, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, nil, err
	}
	rows, err := s.Pool.Query(ctx, `
		select a.id, a."attemptNo", a.status, a."submittedAt", a.score::float8, a."maxScore"::float8,
		       a.percentage::float8, a.passed, a."levelResult", coalesce(a."integrityScore",100),
		       coalesce(st."studentCode",''), coalesce(trim(u."firstName" || ' ' || u."lastName"),''),
		       (select count(*) from online_exam_attempt_questions q
		         where q."attemptId" = a.id and q."finalScore" is null)::int,
		       ob.id, ob.status, ob."reasonText", ob."createdAt"
		  from online_exam_attempts a
		  join students st on st.id = a."studentId"
		  join users u on u.id = st."userId"
		  left join lateral (
		    select r.id, r.status, r."reasonText", r."createdAt"
		      from online_exam_review_requests r
		     where r."attemptId" = a.id and r.kind = 'OBJECTION'
		     order by r.id desc limit 1
		  ) ob on true
		 where a."examId" = $1 and a.status in ('SUBMITTED','GRADING','GRADED','PUBLISHED')
		 order by case when a.status in ('SUBMITTED','GRADING') then 0
		               when ob.status = 'OBJECTION_PENDING' then 1 else 2 end,
		          a."submittedAt" desc nulls last, st."studentCode", a.id
		 limit 500`, examID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	out := []GradingRow{}
	for rows.Next() {
		var r GradingRow
		var passed *int16
		var levelRaw json.RawMessage
		if rows.Scan(&r.AttemptID, &r.AttemptNo, &r.Status, &r.SubmittedAt, &r.Score,
			&r.MaxScore, &r.Percentage, &passed, &levelRaw, &r.Integrity,
			&r.StudentCode, &r.StudentName, &r.PendingManual,
			&r.ObjectionID, &r.ObjectionStatus, &r.ObjectionReason, &r.ObjectionCreatedAt) == nil {
			if passed != nil {
				p := *passed == 1
				r.Passed = &p
			}
			r.Level = AsLevelResult(levelRaw)
			out = append(out, r)
		}
	}
	return e, out, rows.Err()
}

type GradingQuestionView struct {
	ID            int64      `json:"id"`
	Order         int        `json:"order"`
	Type          string     `json:"type"`
	Stem          string     `json:"stem"`
	Score         float64    `json:"score"`
	AutoScore     *float64   `json:"autoScore"`
	FinalScore    *float64   `json:"finalScore"`
	GradingStatus string     `json:"gradingStatus"`
	GraderNote    *string    `json:"graderNote"`
	StudentText   string     `json:"studentText"`
	Files         []FileView `json:"files"`
	Selected      []string   `json:"selected"`
	CorrectLabels []string   `json:"correctLabels"`
	Explanation   *string    `json:"explanation"`
}

type FileView struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
	URL  string `json:"url,omitempty"`
}

type GradingObjectionView struct {
	ID               int64      `json:"id"`
	Status           string     `json:"status"`
	ReasonText       string     `json:"reasonText"`
	CreatedAt        time.Time  `json:"createdAt"`
	ProfessorReply   *string    `json:"professorReply"`
	ProfessorReplyAt *time.Time `json:"professorReplyAt"`
}

type GradingAttemptView struct {
	AttemptID   int64                 `json:"attemptId"`
	AttemptNo   int                   `json:"attemptNo"`
	Status      string                `json:"status"`
	StudentCode string                `json:"studentCode"`
	StudentName string                `json:"studentName"`
	Questions   []GradingQuestionView `json:"questions"`
	Objection   *GradingObjectionView `json:"objection"`
}

func (s *Service) GradingAttemptView(ctx context.Context, user *session.User, examID, attemptID int64) (*GradingAttemptView, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, err
	}
	if IsPrivileged(user) && ExamContentLockedForPrivileged(e.Status, e.EndAt, time.Now()) {
		return nil, errors.New("🔒 تا پایان امتحان، دیدن سؤالها برای مدیر/کارشناس مجاز نیست (سیاست امنیتی).")
	}
	view := &GradingAttemptView{AttemptID: attemptID, Questions: []GradingQuestionView{}}
	err = s.Pool.QueryRow(ctx, `
		select a."attemptNo", a.status, coalesce(st."studentCode",''), coalesce(trim(u."firstName" || ' ' || u."lastName"),'')
		  from online_exam_attempts a
		  join students st on st.id = a."studentId"
		  join users u on u.id = st."userId"
		 where a.id=$1 and a."examId"=$2`, attemptID, examID).
		Scan(&view.AttemptNo, &view.Status, &view.StudentCode, &view.StudentName)
	if err != nil {
		return nil, errors.New("تلاش پیدا نشد.")
	}
	// آخرین اعتراض به نمرهٔ همین تلاش (نمایش و تصحیح مجدد در صفحهٔ تصحیح)
	var ob GradingObjectionView
	if err := s.Pool.QueryRow(ctx, `
		select r.id, r.status, r."reasonText", r."createdAt", r."professorReply", r."professorReplyAt"
		  from online_exam_review_requests r
		 where r."attemptId" = $1 and r.kind = 'OBJECTION'
		 order by r.id desc limit 1`, attemptID).
		Scan(&ob.ID, &ob.Status, &ob.ReasonText, &ob.CreatedAt, &ob.ProfessorReply, &ob.ProfessorReplyAt); err == nil {
		view.Objection = &ob
	}
	rows, err := s.Pool.Query(ctx, `
		select q.id, q."order", q.score::float8, q."autoScore"::float8, q."finalScore"::float8,
		       q."gradingStatus", q."graderComment", q."snapshotJson", q."renderOptionsJson", q."answerJson"
		  from online_exam_attempt_questions q
		 where q."attemptId"=$1 order by q."order"`, attemptID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var q GradingQuestionView
		var snapRaw, renderRaw, answerRaw json.RawMessage
		if rows.Scan(&q.ID, &q.Order, &q.Score, &q.AutoScore, &q.FinalScore,
			&q.GradingStatus, &q.GraderNote, &snapRaw, &renderRaw, &answerRaw) != nil {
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
		q.Type = snap.Type
		q.Stem = snap.Stem
		q.Explanation = snap.Explanation
		if answer != nil {
			switch answer.Kind {
			case "TEXT", "FILE":
				q.StudentText = answer.Text
				for _, f := range answer.Files {
					q.Files = append(q.Files, s.fileView(ctx, f.ID, f.Name))
				}
				if len(answer.Files) == 0 && answer.FileID != "" {
					q.Files = append(q.Files, s.fileView(ctx, answer.FileID, ""))
				}
			case "CHOICE":
				q.Selected = answer.Selected
				q.StudentText = strings.Join(answer.Selected, "، ")
			case "NUMERIC":
				q.StudentText = answer.Value
			case "MATCH":
				var parts []string
				for label, target := range answer.Pairs {
					parts = append(parts, label+" ← "+target)
				}
				sort.Strings(parts)
				q.StudentText = strings.Join(parts, "؛ ")
			case "ORDER":
				q.StudentText = strings.Join(answer.Order, " ← ")
			}
		}
		if q.Files == nil {
			q.Files = []FileView{}
		}
		if q.Selected == nil {
			q.Selected = []string{}
		}
		q.CorrectLabels = []string{}
		if snap.AnswerKey != nil && snap.AnswerKey.Kind == "CHOICE" {
			q.CorrectLabels = snap.AnswerKey.CorrectLabels
		}
		view.Questions = append(view.Questions, q)
	}
	return view, rows.Err()
}

func (s *Service) fileView(ctx context.Context, fileID, name string) FileView {
	// لینک امن از طریق اپ (نه presign با میزبان داخلی minio:9000)
	fv := FileView{ID: fileID, Name: name}
	if fileID != "" {
		fv.URL = examnotify.FileURL(fileID)
	}
	return fv
}

func (s *Service) ManualGrade(ctx context.Context, user *session.User, examID, attemptID, attemptQuestionID int64, score float64, note *string) (*SubmitResult, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, err
	}
	var status string
	var maxScore *float64
	err = s.Pool.QueryRow(ctx, `select status, "maxScore"::float8 from online_exam_attempts
		where id=$1 and "examId"=$2`, attemptID, examID).Scan(&status, &maxScore)
	if err != nil {
		return nil, errors.New("تلاش پیدا نشد.")
	}
	if status == "IN_PROGRESS" {
		return nil, errors.New("تلاش هنوز در حال اجراست.")
	}
	var qMax float64
	var snapRaw json.RawMessage
	err = s.Pool.QueryRow(ctx, `select score::float8, "snapshotJson" from online_exam_attempt_questions
		where id=$1 and "attemptId"=$2`, attemptQuestionID, attemptID).Scan(&qMax, &snapRaw)
	if err == nil && IsPrivileged(user) {
		var snap QuestionSnapshot
		_ = json.Unmarshal(snapRaw, &snap)
		if snap.AnswerKey != nil && snap.Type != "ESSAY" {
			return nil, errors.New("مدیر/کارشناس فقط سؤال‌های تشریحی را دستی تصحیح می‌کند.")
		}
	}
	if err != nil {
		return nil, errors.New("سؤال تلاش پیدا نشد.")
	}
	if math.IsNaN(score) || score < 0 || score > qMax {
		return nil, errors.New("نمره باید بین ۰ تا بارم سؤال باشد.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update online_exam_attempt_questions
		set "finalScore"=$3, "manualScore"=$3, "graderComment"=$4, "graderUserId"=$5, "gradingStatus"='MANUAL_GRADED'
		where id=$1 and "attemptId"=$2`, attemptQuestionID, attemptID, score, note, user.ID); err != nil {
		return nil, err
	}
	var total float64
	var pending int
	_ = tx.QueryRow(ctx, `select coalesce(sum("finalScore"),0)::float8,
		(select count(*) from online_exam_attempt_questions q
		  where q."attemptId"=$1 and q."finalScore" is null)::int
		from online_exam_attempt_questions where "attemptId"=$1`, attemptID).Scan(&total, &pending)
	max := 0.0
	if maxScore != nil {
		max = *maxScore
	}
	if max <= 0 {
		_ = tx.QueryRow(ctx, `select coalesce(sum(score) filter (where coalesce("snapshotJson"->>'type','') <> 'DESCRIPTION'),0)::float8 from online_exam_attempt_questions where "attemptId"=$1`, attemptID).Scan(&max)
	}
	total = round2(maxFloat(0, total))
	max = round2(max)
	percentage := 0.0
	if max > 0 {
		percentage = round2(total / max * 100)
	}
	var passed *bool
	if e.PassScore != nil {
		p := percentage/100*20 >= *e.PassScore
		passed = &p
	}
	// تصحیح مجدد پس از انتشار نباید وضعیت PUBLISHED را به GRADED برگرداند
	// (وگرنه نتیجه طبق resultPolicy از دید دانشجو پنهان میشود).
	newStatus := "GRADED"
	if status == "PUBLISHED" {
		newStatus = "PUBLISHED"
	}
	var level *LevelResult
	if pending > 0 {
		newStatus = "GRADING"
	} else {
		level = ResolveLevel(e.LevelCuts, &percentage)
	}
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
	if _, err := tx.Exec(ctx, `update online_exam_attempts set score=$2, "maxScore"=$3,
		percentage=$4, passed=$5, "levelResult"=$6::jsonb, status=$7
		where id=$1`,
		attemptID, total, max, percentage, passedInt, levelJSON, newStatus); err != nil {
		return nil, err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_MANUAL_GRADE", "online_exam_attempts", attemptID,
		map[string]any{"examId": examID, "attemptQuestionId": attemptQuestionID, "score": score})
	// Student user id + name/code and course title for the post-commit
	// notification (full template text).
	var studentUserID *int64
	var studentName, studentCode, courseTitle string
	_ = tx.QueryRow(ctx, `select st."userId", coalesce(trim(u."firstName" || ' ' || u."lastName"),''), coalesce(st."studentCode",''),
		       coalesce((select c.title from enrollments en
		                   join course_offerings o on o.id = en."offeringId"
		                   join courses c on c.id = o."courseId"
		                  where en.id = a."enrollmentId"),'')
		  from online_exam_attempts a
		  join students st on st.id = a."studentId"
		  join users u on u.id = st."userId"
		 where a.id = $1`, attemptID).Scan(&studentUserID, &studentName, &studentCode, &courseTitle)
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	// P1-E3: grading complete (incl. online regrade after an objection) ⇒
	// final grade notification, respecting the examEvents pref.
	if pending == 0 && (newStatus == "GRADED" || newStatus == "PUBLISHED") && studentUserID != nil {
		label := "—"
		if studentName != "" {
			label = examnotify.StudentLabel(studentName, studentCode)
		}
		if courseTitle == "" {
			courseTitle = "—"
		}
		s.notifyGradePublished(ctx, *studentUserID, attemptID, e.Title, courseTitle, label, total, max)
	}
	return &SubmitResult{Status: newStatus, ResultVisible: true, Score: &total,
		MaxScore: &max, Percentage: &percentage, Passed: passed, Level: level, NeedsManual: pending > 0}, nil
}

type PublishResult struct {
	Published     int    `json:"published"`
	Synced        int    `json:"synced"`
	Skipped       int    `json:"skipped"`
	Notifications int    `json:"notifications"`
	AppliedSyncs  int    `json:"appliedSyncs"`
	SyncStatus    string `json:"syncStatus"`
}

func (s *Service) PublishResults(ctx context.Context, user *session.User, examID int64) (*PublishResult, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, err
	}
	if e.Status != "PUBLISHED" && e.Status != "CLOSED" {
		return nil, errors.New("ابتدا آزمون را منتشر یا ببندید.")
	}
	courseTitle := s.courseTitleOfOffering(ctx, e.OfferingID)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	type attemptRow struct {
		id, studentID, userID int64
		enrollmentID          *int64
		percentage            *float64
		studentLabel          string
	}
	var attempts []attemptRow
	rows, err := tx.Query(ctx, `
		select a.id, a."studentId", st."userId", a."enrollmentId", a.percentage::float8,
		       coalesce(trim(u."firstName" || ' ' || u."lastName"),''), coalesce(st."studentCode",'')
		  from online_exam_attempts a
		  join students st on st.id = a."studentId"
		  join users u on u.id = st."userId"
		 where a."examId"=$1 and a.status='GRADED'`, examID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var a attemptRow
		var name, code string
		if rows.Scan(&a.id, &a.studentID, &a.userID, &a.enrollmentID, &a.percentage, &name, &code) == nil {
			a.studentLabel = examnotify.StudentLabel(name, code)
			attempts = append(attempts, a)
		}
	}
	rows.Close()
	res := &PublishResult{}
	var recipients []attemptRow
	if len(attempts) > 0 {
		var pubID int64
		err = tx.QueryRow(ctx, `insert into online_exam_result_publications
			("examId", scope, "publishedByUserId", "publishedCount") values ($1,'ALL_GRADED',$2,$3) returning id`,
			examID, user.ID, len(attempts)).Scan(&pubID)
		if err != nil {
			return nil, err
		}
		for _, a := range attempts {
			if _, err := tx.Exec(ctx, `update online_exam_attempts
				set status='PUBLISHED' where id=$1`, a.id); err != nil {
				return nil, err
			}
			res.Published++
		}
		// chosen score per enrollment by gradingMethod
		byEnroll := map[int64][]attemptRow{}
		var enrollOrder []int64
		for _, a := range attempts {
			if a.enrollmentID == nil || a.percentage == nil {
				continue
			}
			if _, ok := byEnroll[*a.enrollmentID]; !ok {
				enrollOrder = append(enrollOrder, *a.enrollmentID)
			}
			byEnroll[*a.enrollmentID] = append(byEnroll[*a.enrollmentID], a)
		}
		mode := normalizeGradeSyncMode(e.GradeSyncMode)
		_, hasComponent := componentField[strings.ToUpper(e.GradeComponent)]
		syncStatus := "REPORT_ONLY"
		if hasComponent && mode == "AUTO" {
			syncStatus = "APPLIED"
		} else if hasComponent && mode == "MANUAL_APPLY" {
			syncStatus = "PENDING"
		}
		res.SyncStatus = syncStatus
		for _, enrollID := range enrollOrder {
			list := byEnroll[enrollID]
			rep := list[len(list)-1]
			score20 := round2(*rep.percentage / 5)
			switch strings.ToUpper(e.GradingMethod) {
			case "FIRST":
				rep = list[0]
				score20 = round2(*rep.percentage / 5)
			case "HIGHEST":
				for _, a := range list {
					if *a.percentage >= *rep.percentage {
						rep = a
					}
				}
				score20 = round2(*rep.percentage / 5)
			case "AVERAGE":
				sum := 0.0
				for _, a := range list {
					sum += *a.percentage
				}
				score20 = round2(sum / float64(len(list)) / 5)
			}
			status := syncStatus
			note := fmt.Sprintf("از آزمون آنلاین «%s» — %s", e.Title, status)
			var prev *float64
			var appliedBy *int64
			if status == "APPLIED" {
				p, aerr := applySyncRowToTranscript(ctx, tx, enrollID, e.GradeComponent, &score20, user.ID,
					fmt.Sprintf("اعمال خودکار نمرهٔ آزمون «%s» در کارنامه", e.Title))
				if aerr != nil {
					status = "FAILED"
					note = "اعمال خودکار ناموفق: " + aerr.Error()
				} else {
					prev = p
					appliedBy = &user.ID
					res.AppliedSyncs++
				}
			}
			if _, err := tx.Exec(ctx, `
				insert into online_exam_grade_syncs
				  ("attemptId","enrollmentId","examId",component,status,score,note,"previousValue","appliedByUserId","appliedAt")
				values ($1,$2,$3,$4,$5,$6,$7,$8,$9::bigint,case when $9::bigint is null then null else now() end)
				on conflict ("examId", "enrollmentId", component) do update
				  set score=excluded.score, status=excluded.status, note=excluded.note,
				      "attemptId"=excluded."attemptId", "previousValue"=excluded."previousValue",
				      "appliedByUserId"=excluded."appliedByUserId", "appliedAt"=excluded."appliedAt"`,
				rep.id, enrollID, examID, e.GradeComponent, status, score20, note, prev, appliedBy); err != nil {
				return nil, err
			}
			res.Synced++
		}
		// P1-E3: «نمرات منتشر شد» for every published attempt — one per user,
		// filtered by each user's examEvents pref (only explicit 0 opts out).
		// Multichannel delivery happens after commit (below) so the
		// transaction never waits on the network.
		seen := map[int64]bool{}
		for _, a := range attempts {
			if seen[a.userID] {
				continue
			}
			var enabled int
			err := tx.QueryRow(ctx, `select "examEvents" from user_notification_prefs where "userId"=$1`, a.userID).Scan(&enabled)
			if err == nil && enabled == 0 {
				continue
			}
			seen[a.userID] = true
			recipients = append(recipients, a)
		}
	}
	res.Notifications = len(recipients)
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_PUBLISH_RESULTS", "online_exam_defs", examID,
		map[string]any{"published": res.Published, "synced": res.Synced, "notifications": res.Notifications})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	// اعلان چندکاناله پس از commit (شکست اعلان انتشار را باطل نمی‌کند) —
	// متن کامل: نام درس، نام/شمارهٔ دانشجو، عنوان آزمون، درصد و نشانی سامانه.
	pageURL := s.examSystemURL(ctx, "/student/online-exams")
	for _, r := range recipients {
		s.notifyExamEvent(ctx, r.userID, "EXAM_GRADE_PUBLISHED",
			publishNotificationText(e.Title, courseTitle, r.studentLabel, r.percentage, pageURL))
	}
	return res, nil
}

// ── Analysis ──

type ExamAnalysis struct {
	Summary struct {
		Attempts int      `json:"attempts"`
		Graded   int      `json:"graded"`
		Mean     *float64 `json:"mean"`
		Median   *float64 `json:"median"`
		Min      *float64 `json:"min"`
		Max      *float64 `json:"max"`
		StdDev   *float64 `json:"stdDev"`
		Passed   int      `json:"passed"`
		Failed   int      `json:"failed"`
		PassRate *float64 `json:"passRate"`
	} `json:"summary"`
	Distribution []struct {
		Bucket string `json:"bucket"`
		Count  int    `json:"count"`
	} `json:"distribution"`
	LevelDistribution []struct {
		Label string `json:"label"`
		Count int    `json:"count"`
	} `json:"levelDistribution"`
	Items []ItemStat `json:"items"`
}

type ItemStat struct {
	QuestionID     int64          `json:"questionId"`
	Stem           string         `json:"stem"`
	Type           string         `json:"type"`
	Attempts       int            `json:"attempts"`
	Mean           *float64       `json:"mean"`
	FullCredit     int            `json:"fullCredit"`
	Zero           int            `json:"zero"`
	Discrimination *float64       `json:"discrimination"`
	TopDistractor  *string        `json:"topDistractor"`
	OptionCounts   map[string]int `json:"optionCounts,omitempty"`
}

func summarizePercentages(pcts []float64) (mean, median, min, max, std *float64) {
	if len(pcts) == 0 {
		return
	}
	sorted := append([]float64{}, pcts...)
	sort.Float64s(sorted)
	sum := 0.0
	for _, p := range sorted {
		sum += p
	}
	m := sum / float64(len(sorted))
	med := sorted[len(sorted)/2]
	if len(sorted)%2 == 0 {
		med = (sorted[len(sorted)/2-1] + sorted[len(sorted)/2]) / 2
	}
	variance := 0.0
	for _, p := range sorted {
		variance += (p - m) * (p - m)
	}
	sd := math.Sqrt(variance / float64(len(sorted)))
	mr, medr, minr, maxr, sdr := round2(m), round2(med), sorted[0], sorted[len(sorted)-1], round2(sd)
	return &mr, &medr, &minr, &maxr, &sdr
}

func (s *Service) ExamAnalysis(ctx context.Context, user *session.User, examID int64) (*ExamAnalysis, error) {
	if _, err := s.LoadExamForUser(ctx, user, examID); err != nil {
		return nil, err
	}
	out := &ExamAnalysis{Items: []ItemStat{}}
	rows, err := s.Pool.Query(ctx, `select percentage::float8, passed, "levelResult"
		from online_exam_attempts
		where "examId"=$1 and percentage is not null
		  and status in ('GRADED','PUBLISHED','SUBMITTED','GRADING')`, examID)
	if err != nil {
		return nil, err
	}
	var pcts []float64
	levelCounts := map[string]int{}
	var levelOrder []string
	for rows.Next() {
		var pct *float64
		var passed *int16
		var levelRaw json.RawMessage
		if rows.Scan(&pct, &passed, &levelRaw) != nil || pct == nil {
			continue
		}
		pcts = append(pcts, *pct)
		if passed != nil && *passed == 1 {
			out.Summary.Passed++
		} else if passed != nil {
			out.Summary.Failed++
		}
		if lv := AsLevelResult(levelRaw); lv != nil {
			if _, seen := levelCounts[lv.Label]; !seen {
				levelOrder = append(levelOrder, lv.Label)
			}
			levelCounts[lv.Label]++
		}
	}
	rows.Close()
	out.Summary.Attempts = len(pcts)
	out.Summary.Graded = len(pcts)
	out.Summary.Mean, out.Summary.Median, out.Summary.Min, out.Summary.Max, out.Summary.StdDev =
		summarizePercentages(pcts)
	if out.Summary.Passed+out.Summary.Failed > 0 {
		rate := round2(float64(out.Summary.Passed) / float64(out.Summary.Passed+out.Summary.Failed) * 100)
		out.Summary.PassRate = &rate
	}
	buckets := []string{"0-19", "20-39", "40-59", "60-79", "80-100"}
	counts := make([]int, 5)
	for _, p := range pcts {
		idx := int(p / 20)
		if idx > 4 {
			idx = 4
		}
		if idx < 0 {
			idx = 0
		}
		counts[idx]++
	}
	for i, b := range buckets {
		out.Distribution = append(out.Distribution, struct {
			Bucket string `json:"bucket"`
			Count  int    `json:"count"`
		}{b, counts[i]})
	}
	for _, label := range levelOrder {
		out.LevelDistribution = append(out.LevelDistribution, struct {
			Label string `json:"label"`
			Count int    `json:"count"`
		}{label, levelCounts[label]})
	}
	if out.LevelDistribution == nil {
		out.LevelDistribution = []struct {
			Label string `json:"label"`
			Count int    `json:"count"`
		}{}
	}

	// per-item stats
	irows, err := s.Pool.Query(ctx, `
		select q."questionId", q.score::float8, q."finalScore"::float8, q."snapshotJson", q."answerJson",
		       coalesce(a.percentage,0)::float8
		  from online_exam_attempt_questions q
		  join online_exam_attempts a on a.id = q."attemptId"
		 where a."examId"=$1 and a.status in ('SUBMITTED','GRADING','GRADED','PUBLISHED')
		   and q."questionId" is not null`, examID)
	if err != nil {
		return out, nil
	}
	defer irows.Close()
	type itemAgg struct {
		stat      ItemStat
		sumRatio  float64
		graded    int
		ratios    []float64
		pcts      []float64
		optCounts map[string]int
		correct   map[string]bool
	}
	aggs := map[int64]*itemAgg{}
	var order []int64
	for irows.Next() {
		var qid int64
		var score float64
		var final *float64
		var snapRaw, answerRaw json.RawMessage
		var pct float64
		if irows.Scan(&qid, &score, &final, &snapRaw, &answerRaw, &pct) != nil {
			continue
		}
		agg, ok := aggs[qid]
		if !ok {
			var snap QuestionSnapshot
			_ = json.Unmarshal(snapRaw, &snap)
			agg = &itemAgg{optCounts: map[string]int{}, correct: map[string]bool{}}
			agg.stat.QuestionID = qid
			agg.stat.Stem = snap.Stem
			agg.stat.Type = snap.Type
			if snap.AnswerKey != nil {
				for _, l := range snap.AnswerKey.CorrectLabels {
					agg.correct[l] = true
				}
			}
			aggs[qid] = agg
			order = append(order, qid)
		}
		agg.stat.Attempts++
		if final != nil && score > 0 {
			ratio := *final / score
			agg.sumRatio += ratio
			agg.graded++
			agg.ratios = append(agg.ratios, ratio)
			agg.pcts = append(agg.pcts, pct)
			if ratio >= 0.999 {
				agg.stat.FullCredit++
			}
			if ratio == 0 {
				agg.stat.Zero++
			}
		}
		if len(answerRaw) > 0 {
			var a StudentAnswer
			if json.Unmarshal(answerRaw, &a) == nil && a.Kind == "CHOICE" {
				for _, l := range a.Selected {
					agg.optCounts[l]++
				}
			}
		}
	}
	for _, qid := range order {
		agg := aggs[qid]
		if agg.graded > 0 {
			mean := round2(agg.sumRatio / float64(agg.graded) * 100)
			agg.stat.Mean = &mean
			agg.stat.Discrimination = pearson(agg.ratios, agg.pcts)
		}
		if len(agg.optCounts) > 0 {
			agg.stat.OptionCounts = agg.optCounts
			best, bestN := "", 0
			for label, n := range agg.optCounts {
				if !agg.correct[label] && n > bestN {
					best, bestN = label, n
				}
			}
			if best != "" {
				agg.stat.TopDistractor = &best
			}
		}
		out.Items = append(out.Items, agg.stat)
	}
	return out, nil
}

func pearson(x, y []float64) *float64 {
	n := len(x)
	if n < 3 || len(y) != n {
		return nil
	}
	var mx, my float64
	for i := range x {
		mx += x[i]
		my += y[i]
	}
	mx /= float64(n)
	my /= float64(n)
	var num, dx, dy float64
	for i := range x {
		num += (x[i] - mx) * (y[i] - my)
		dx += (x[i] - mx) * (x[i] - mx)
		dy += (y[i] - my) * (y[i] - my)
	}
	if dx == 0 || dy == 0 {
		return nil
	}
	v := round2(num / math.Sqrt(dx*dy))
	return &v
}

// ResultsCSV mirrors api/admin/online-exams/[id]/results-csv.
func (s *Service) ResultsCSV(ctx context.Context, user *session.User, examID int64) (string, error) {
	if _, err := s.LoadExamForUser(ctx, user, examID); err != nil {
		return "", err
	}
	rows, err := s.Pool.Query(ctx, `
		select coalesce(st."studentCode",''), coalesce(trim(u."firstName" || ' ' || u."lastName"),''), a."attemptNo", a.status,
		       a.score::float8, a."maxScore"::float8, a.percentage::float8, a.passed,
		       a."levelResult", a."submittedAt"
		  from online_exam_attempts a
		  join students st on st.id = a."studentId"
		  join users u on u.id = st."userId"
		 where a."examId"=$1
		 order by st."studentCode", a."attemptNo"`, examID)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var b strings.Builder
	b.WriteString("\ufeffstudentCode,studentName,attemptNo,status,score,maxScore,percentage,passed,level,submittedAt\n")
	quote := func(v string) string {
		return `"` + strings.ReplaceAll(v, `"`, `""`) + `"`
	}
	for rows.Next() {
		var code, name, status string
		var attemptNo int
		var score, maxScore, pct *float64
		var passed *int16
		var levelRaw json.RawMessage
		var submittedAt *time.Time
		if rows.Scan(&code, &name, &attemptNo, &status, &score, &maxScore, &pct,
			&passed, &levelRaw, &submittedAt) != nil {
			continue
		}
		num := func(p *float64) string {
			if p == nil {
				return ""
			}
			return fmt.Sprintf("%v", *p)
		}
		passedStr := ""
		if passed != nil {
			if *passed == 1 {
				passedStr = "1"
			} else {
				passedStr = "0"
			}
		}
		levelLabel := ""
		if lv := AsLevelResult(levelRaw); lv != nil {
			levelLabel = lv.Label
		}
		sub := ""
		if submittedAt != nil {
			sub = submittedAt.Format(time.RFC3339)
		}
		b.WriteString(strings.Join([]string{
			quote(code), quote(name), fmt.Sprint(attemptNo), quote(status),
			num(score), num(maxScore), num(pct), passedStr, quote(levelLabel), quote(sub),
		}, ",") + "\n")
	}
	return b.String(), rows.Err()
}
