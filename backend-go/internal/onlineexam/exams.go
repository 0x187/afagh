// ═══ Admin exam builder (port of app/admin/online-exams/actions.ts +
// list page queries) ═══
package onlineexam

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"backend-go/internal/session"
)

type OfferingOption struct {
	ID          int64   `json:"id"`
	Title       string  `json:"title"`
	Code        string  `json:"code,omitempty"`
	Term        string  `json:"term,omitempty"`
	GroupNumber int     `json:"groupNumber"`
	MergeKey    *string `json:"mergeKey"`
}

// ListExams: privileged see current-university exams; professor only own offerings.
func (s *Service) ListExams(ctx context.Context, user *session.User, cookie string) ([]*Exam, error) {
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	var staffID *int64
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil {
			return nil, errors.New("پروندهٔ استاد پیدا نشد.")
		}
		staffID = &staff.ID
	}
	rows, err := s.Pool.Query(ctx, `
		select `+prefixCols("e")+`,
		       c.title, c.code, o."groupNumber", t.title,
		       (select count(*) from online_exam_questions q where q."examId" = e.id)::int,
		       (select count(*) from online_exam_attempts a where a."examId" = e.id)::int,
		       coalesce((select sum(q.score) from online_exam_questions q where q."examId" = e.id),0)::float8
		  from online_exam_defs e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		  join academic_terms t on t.id = e."termId"
		 where ($1::int is null or coalesce(e."universityId", o."universityId") = $1
		        or coalesce(e."universityId", o."universityId") is null)
		   and ($2::int is null or exists (
		         select 1 from online_exam_offerings eo
		         join course_offerings o2 on o2.id = eo."offeringId"
		         where eo."examId" = e.id and (o2."professorId" = $2
		           or exists (select 1 from offering_professors op
		                      where op."offeringId" = o2.id and op."staffId" = $2))))
		 order by e."createdAt" desc, e.id desc
		 limit 500`, uniID, staffID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Exam{}
	for rows.Next() {
		var courseTitle, courseCode, termTitle string
		var groupNumber, qCount, aCount int
		var total float64
		// scanExam consumes the first columns; wrap scan to append joined fields.
		e, err := scanExam(func(dest ...any) error {
			all := append(append([]any{}, dest...), &courseTitle, &courseCode, &groupNumber, &termTitle, &qCount, &aCount, &total)
			return rows.Scan(all...)
		})
		if err != nil {
			return nil, err
		}
		e.CourseTitle, e.CourseCode, e.TermTitle = courseTitle, courseCode, termTitle
		e.GroupNumber, e.QuestionCount, e.AttemptCount, e.TotalScore = groupNumber, qCount, aCount, total
		out = append(out, e)
	}
	return out, rows.Err()
}

// prefixCols prefixes each exam column with a table alias for joins.
func prefixCols(alias string) string {
	parts := strings.Split(examCols, ",")
	out := make([]string, 0, len(parts))
	for i := 0; i < len(parts); i++ {
		p := strings.TrimSpace(parts[i])
		if strings.HasPrefix(p, "coalesce(") {
			// coalesce("webcamIntervalSeconds",90) contains a comma: rejoin
			// the default-value fragment instead of prefixing it (e.90 bug).
			expr := strings.Replace(p, `"webcamIntervalSeconds"`, alias+`."webcamIntervalSeconds"`, 1)
			for !strings.HasSuffix(expr, ")") && i+1 < len(parts) {
				i++
				expr += "," + strings.TrimSpace(parts[i])
			}
			out = append(out, expr)
		} else {
			out = append(out, alias+"."+p)
		}
	}
	return strings.Join(out, ", ")
}

func (s *Service) CreateExam(ctx context.Context, user *session.User, offeringID int64, title, examType string) (int64, error) {
	title = strings.TrimSpace(title)
	if len([]rune(title)) < 3 {
		return 0, errors.New("عنوان آزمون باید حداقل ۳ نویسه باشد.")
	}
	if !inList(ExamTypes, examType) {
		examType = "QUIZ"
	}
	var termID int64
	var offeringUni *int64
	var isActive int
	err := s.Pool.QueryRow(ctx, `
		select o."termId", o."universityId", o."isActive"
		  from course_offerings o join courses c on c.id = o."courseId"
		 where o.id = $1`, offeringID).Scan(&termID, &offeringUni, &isActive)
	if err != nil || isActive != 1 {
		return 0, errors.New("ارائهٔ درس پیدا نشد یا غیرفعال است.")
	}
	if offeringUni != nil && !s.canActOnUniversity(ctx, user, offeringUni) {
		return 0, errors.New("این ارائه به دانشگاه دیگری تعلق دارد.")
	}
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil || !s.offeringOfProfessor(ctx, staff.ID, offeringID) {
			return 0, errors.New("این درس مربوط به شما نیست.")
		}
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var id int64
	err = tx.QueryRow(ctx, `
		insert into online_exam_defs
		  ("universityId","termId","offeringId",title,"examType","deliveryMode","structureMode",
		   "gradingMode","questionBehaviour","gradingMethod","durationMinutes","graceSeconds",
		   "attemptsAllowed","questionsPerPage","allowBackwardNav","allowReviewBeforeSubmit",
		   "lockdownLevel","resultPolicy","reviewPolicy","gradeComponent","gradeSyncMode",
		   status,"createdByUserId")
		values ($1,$2,$3,$4,$5,'SCHEDULED','LINEAR','AUTO','DEFERRED','HIGHEST',60,60,1,1,1,1,
		        'NONE','AFTER_PUBLISH','AFTER_CLOSE','NONE','REPORT_ONLY','DRAFT',$6)
		returning id`, offeringUni, termID, offeringID, title, examType, user.ID).Scan(&id)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `insert into online_exam_offerings ("examId","offeringId") values ($1,$2)
		on conflict do nothing`, id, offeringID); err != nil {
		return 0, err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_CREATE", "online_exam_defs", id,
		map[string]any{"offeringId": offeringID, "title": title, "examType": examType})
	return id, tx.Commit(ctx)
}

func (s *Service) SaveExamSettings(ctx context.Context, user *session.User, examID int64, in ExamSettingsInput) error {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if err := assertEditable(e); err != nil {
		return err
	}
	v := ValidateExamSettings(in)
	if !v.OK {
		return errors.New(strings.Join(v.Errors, " "))
	}
	// Formal/planning policy + role locks (upstream wave).
	formalTypes := map[string]bool{}
	if s.Settings != nil {
		raw, _ := s.Settings.Get(ctx, "ONLINE_EXAM_FORMAL_TYPES")
		for _, t := range strings.Split(raw, ",") {
			formalTypes[strings.TrimSpace(t)] = true
		}
	}
	if len(formalTypes) == 0 {
		formalTypes = map[string]bool{"FINAL": true, "MIDTERM": true}
	}
	newType := in.ExamType
	if !inList(ExamTypes, newType) {
		newType = e.ExamType
	}
	if !IsPrivileged(user) {
		if formalTypes[e.ExamType] && newType != e.ExamType {
			return errors.New("تغییر نوع آزمون رسمی برای استاد قفل است.")
		}
		// admin-only fields preserved for professor
		in.LockdownLevel, in.WebcamRequired, in.GraceSeconds = e.LockdownLevel, e.WebcamRequired, float64(e.GraceSeconds)
		in.GradeComponent, in.GradeSyncMode, in.RequireEduApproval = e.GradeComponent, e.GradeSyncMode, e.RequireEduApproval
	}
	if formalTypes[newType] {
		maxDur := 120.0
		if s.Settings != nil {
			maxDur = s.Settings.GetNumber(ctx, "ONLINE_EXAM_MAX_DURATION_MINUTES", 120)
		}
		if in.AttemptsAllowed != 1 {
			return errors.New("آزمون رسمی فقط یک تلاش دارد.")
		}
		if in.DeliveryMode != "SCHEDULED" {
			return errors.New("آزمون رسمی باید هم‌زمان برگزار شود.")
		}
		if in.DurationMinutes > maxDur {
			return errors.New("مدت آزمون رسمی از سقف مجاز بیشتر است.")
		}
		if in.QuestionsPerPage != 1 {
			return errors.New("در آزمون رسمی هر صفحه فقط یک سؤال دارد.")
		}
		if v.StartAt != nil && v.EndAt == nil {
			end := v.StartAt.Add(time.Duration(in.DurationMinutes) * time.Minute)
			v.EndAt = &end
		}
		// conflict with active exams sharing offering/term
		if v.StartAt != nil && v.EndAt != nil {
			var conflict bool
			_ = s.Pool.QueryRow(ctx, `select exists(select 1 from online_exam_defs x
				join online_exam_offerings xo on xo."examId"=x.id
				join online_exam_offerings eo on eo."offeringId"=xo."offeringId" and eo."examId"=$1
				where x.id<>$1 and x."termId"=$2 and x.status in ('PUBLISHED','RUNNING','PENDING_APPROVAL')
				and x."startAt" < $4 and x."endAt" > $3)`, examID, e.TermID, v.StartAt, v.EndAt).Scan(&conflict)
			if conflict {
				return errors.New("با آزمون فعال دیگری در همین ارائه تداخل زمانی دارد.")
			}
		}
	}
	// enum fallbacks (fail-closed to current values when unknown)
	pick := func(val string, list []string, cur string) string {
		if inList(list, val) {
			return val
		}
		return cur
	}
	var levelCuts any
	if len(v.LevelCuts) > 0 {
		raw, _ := json.Marshal(v.LevelCuts)
		levelCuts = string(raw)
	}
	var reviewMatrix any
	if len(in.ReviewMatrix) > 0 && string(in.ReviewMatrix) != "null" {
		reviewMatrix = string(in.ReviewMatrix)
	}
	requireProctor := 0
	if in.LockdownLevel != "NONE" {
		requireProctor = 1
	}
	webcamInterval := e.WebcamIntervalSeconds
	if in.WebcamIntervalSeconds != nil {
		webcamInterval = *in.WebcamIntervalSeconds
		if webcamInterval < 30 {
			webcamInterval = 30
		}
		if webcamInterval > 600 {
			webcamInterval = 600
		}
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `
		update online_exam_defs set
		  title=$2, description=$30, "examType"=$3, "deliveryMode"=$4, "structureMode"=$5, "gradingMode"=$6,
		  "questionBehaviour"=$7, "gradingMethod"=$8, "startAt"=$9, "endAt"=$10,
		  "durationMinutes"=$11, "graceSeconds"=$12, "attemptsAllowed"=$13, "passScore"=$14,
		  "shuffleQuestions"=$15, "shuffleOptions"=$16, "questionsPerPage"=$17,
		  "allowBackwardNav"=$18, "allowReviewBeforeSubmit"=$19, "lockdownLevel"=$20,
		  "webcamRequired"=$21, "webcamIntervalSeconds"=$22, "requireProctor"=$23,
		  "resultPolicy"=$24, "reviewPolicy"=$25, "reviewMatrix"=$26::jsonb,
		  "gradeComponent"=$27, "gradeSyncMode"=$31, "requireEduApproval"=$28, "levelCuts"=$29::jsonb, "updatedAt"=now()
		where id=$1`,
		examID, strings.TrimSpace(in.Title),
		pick(in.ExamType, ExamTypes, e.ExamType),
		pick(in.DeliveryMode, DeliveryModes, e.DeliveryMode),
		pick(in.StructureMode, StructureModes, e.StructureMode),
		pick(in.GradingMode, GradingModes, e.GradingMode),
		pick(in.QuestionBehaviour, QuestionBehaviours, e.QuestionBehaviour),
		pick(in.GradingMethod, GradingMethods, e.GradingMethod),
		v.StartAt, v.EndAt,
		int(math.Round(in.DurationMinutes)), int(math.Round(in.GraceSeconds)),
		int(math.Round(in.AttemptsAllowed)), in.PassScore,
		boolInt(in.ShuffleQuestions), boolInt(in.ShuffleOptions), int(math.Round(in.QuestionsPerPage)),
		boolInt(in.AllowBackwardNav), boolInt(in.AllowReviewBeforeSubmit),
		pick(in.LockdownLevel, LockdownLevels, e.LockdownLevel),
		boolInt(in.WebcamRequired), webcamInterval, requireProctor,
		pick(in.ResultPolicy, ResultPolicies, e.ResultPolicy),
		pick(in.ReviewPolicy, ReviewPolicies, e.ReviewPolicy),
		reviewMatrix,
		pick(in.GradeComponent, []string{"NONE", "MIDTERM", "FINAL", "HOMEWORK", "PRACTICAL", "PARTICIPATION"}, e.GradeComponent),
		boolInt(in.RequireEduApproval), levelCuts, trimPtr(&in.Description),
		pick(in.GradeSyncMode, []string{"REPORT_ONLY", "MANUAL_APPLY", "AUTO"}, e.GradeSyncMode))
	if err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_SETTINGS", "online_exam_defs", examID,
		map[string]any{"title": strings.TrimSpace(in.Title), "lockdownLevel": in.LockdownLevel})
	return tx.Commit(ctx)
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// ── Detail ──

type ExamSection struct {
	ID               int64   `json:"id"`
	ExamID           int64   `json:"examId"`
	Title            string  `json:"title"`
	Order            int     `json:"order"`
	TimeLimitMinutes *int    `json:"timeLimitMinutes"`
	Instructions     *string `json:"instructions,omitempty"`
}

type ExamQuestionRow struct {
	ID          int64   `json:"id"`
	ExamID      int64   `json:"examId"`
	SectionID   *int64  `json:"sectionId"`
	QuestionID  *int64  `json:"questionId"`
	Order       int     `json:"order"`
	Score       float64 `json:"score"`
	IsMandatory bool    `json:"isMandatory"`
	PoolGroupID *string `json:"poolGroupId"`
	Stem        string  `json:"stem"`
	Type        string  `json:"type"`
	HasSnapshot bool    `json:"hasSnapshot"`
}

type PoolRule struct {
	ID            int64   `json:"id"`
	ExamID        int64   `json:"examId"`
	SectionID     *int64  `json:"sectionId"`
	TagFilter     *string `json:"tagFilter"`
	TypeFilter    *string `json:"typeFilter"`
	DifficultyMin *int    `json:"difficultyMin"`
	DifficultyMax *int    `json:"difficultyMax"`
	DrawCount     int     `json:"drawCount"`
	ScoreEach     float64 `json:"scoreEach"`
	DrawMode      string  `json:"drawMode"`
	EligibleCount int     `json:"eligibleCount"`
}

type ExamDetail struct {
	Exam            *Exam             `json:"exam"`
	Sections        []ExamSection     `json:"sections"`
	Questions       []ExamQuestionRow `json:"questions"`
	PoolRules       []PoolRule        `json:"poolRules"`
	LinkedOfferings []OfferingOption  `json:"linkedOfferings"`
	LinkTargets     []OfferingOption  `json:"linkTargets"`
	ContentLocked   bool              `json:"contentLocked"`
	TotalScore      float64           `json:"totalScore"`
}

func (s *Service) ExamDetail(ctx context.Context, user *session.User, examID int64) (*ExamDetail, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, err
	}
	// joined display fields
	_ = s.Pool.QueryRow(ctx, `
		select c.title, c.code, o."groupNumber", t.title
		  from course_offerings o join courses c on c.id = o."courseId"
		  join academic_terms t on t.id = $2
		 where o.id = $1`, e.OfferingID, e.TermID).
		Scan(&e.CourseTitle, &e.CourseCode, &e.GroupNumber, &e.TermTitle)

	locked := IsPrivileged(user) && ExamContentLockedForPrivileged(e.Status, e.EndAt, time.Now())
	d := &ExamDetail{Exam: e, Sections: []ExamSection{}, Questions: []ExamQuestionRow{},
		PoolRules: []PoolRule{}, LinkedOfferings: []OfferingOption{}, LinkTargets: []OfferingOption{},
		ContentLocked: locked}

	rows, err := s.Pool.Query(ctx, `select id, "examId", title, "order", "timeLimitMinutes", instructions
		from online_exam_sections where "examId" = $1 order by "order"`, examID)
	if err == nil {
		for rows.Next() {
			var sec ExamSection
			if rows.Scan(&sec.ID, &sec.ExamID, &sec.Title, &sec.Order, &sec.TimeLimitMinutes, &sec.Instructions) == nil {
				d.Sections = append(d.Sections, sec)
			}
		}
		rows.Close()
	}

	qrows, err := s.Pool.Query(ctx, `
		select q.id, q."examId", q."sectionId", q."questionId", q."order", q.score::float8,
		       q."isMandatory", q."poolGroupId", coalesce(b.stem,''), coalesce(b.type,''),
		       q."snapshotJson" is not null
		  from online_exam_questions q
		  left join question_bank_items b on b.id = q."questionId"
		 where q."examId" = $1 order by q."order"`, examID)
	if err == nil {
		for qrows.Next() {
			var q ExamQuestionRow
			var mandatory int16
			if qrows.Scan(&q.ID, &q.ExamID, &q.SectionID, &q.QuestionID, &q.Order, &q.Score,
				&mandatory, &q.PoolGroupID, &q.Stem, &q.Type, &q.HasSnapshot) == nil {
				q.IsMandatory = mandatory == 1
				if locked {
					q.Stem = "🔒 تا پایان امتحان، متن سؤال برای مدیر/کارشناس نمایش داده نمی‌شود."
				}
				d.TotalScore += q.Score
				d.Questions = append(d.Questions, q)
			}
		}
		qrows.Close()
	}

	prows, err := s.Pool.Query(ctx, `select id, "examId", "sectionId", "tagFilter", "typeFilter",
		"difficultyMin", "difficultyMax", "drawCount", "scoreEach"::float8, "drawMode"
		from online_exam_pool_rules where "examId" = $1 order by id`, examID)
	if err == nil {
		for prows.Next() {
			var p PoolRule
			if prows.Scan(&p.ID, &p.ExamID, &p.SectionID, &p.TagFilter, &p.TypeFilter,
				&p.DifficultyMin, &p.DifficultyMax, &p.DrawCount, &p.ScoreEach, &p.DrawMode) == nil {
				d.PoolRules = append(d.PoolRules, p)
			}
		}
		prows.Close()
	}
	// eligible counts per pool
	if len(d.PoolRules) > 0 {
		cands, _ := s.poolCandidates(ctx, s.resolveExamUniversityID(ctx, e), s.pickExamBankOwnerStaffID(ctx, e))
		used := map[int64]bool{}
		for _, q := range d.Questions {
			if q.QuestionID != nil {
				used[*q.QuestionID] = true
			}
		}
		for i := range d.PoolRules {
			p := &d.PoolRules[i]
			p.EligibleCount = len(PoolEligible(cands, PoolRuleInput{
				TagFilter: p.TagFilter, TypeFilter: p.TypeFilter,
				DifficultyMin: p.DifficultyMin, DifficultyMax: p.DifficultyMax, DrawCount: p.DrawCount,
			}, used))
		}
	}

	lrows, err := s.Pool.Query(ctx, `
		select o.id, c.title, c.code, o."groupNumber", o."sharedScheduleGroupKey"
		  from online_exam_offerings eo
		  join course_offerings o on o.id = eo."offeringId"
		  join courses c on c.id = o."courseId"
		 where eo."examId" = $1 order by o.id`, examID)
	if err == nil {
		for lrows.Next() {
			var o OfferingOption
			if lrows.Scan(&o.ID, &o.Title, &o.Code, &o.GroupNumber, &o.MergeKey) == nil {
				d.LinkedOfferings = append(d.LinkedOfferings, o)
			}
		}
		lrows.Close()
	}
	if IsExamEditable(e.Status) {
		d.LinkTargets, _ = s.listLinkTargets(ctx, user, e)
	}
	return d, nil
}

func (s *Service) listLinkTargets(ctx context.Context, user *session.User, e *Exam) ([]OfferingOption, error) {
	uni := s.resolveExamUniversityID(ctx, e)
	var staffID *int64
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil {
			return []OfferingOption{}, nil
		}
		staffID = &staff.ID
	}
	rows, err := s.Pool.Query(ctx, `
		select o.id, c.title, o."groupNumber", o."sharedScheduleGroupKey"
		  from course_offerings o join courses c on c.id = o."courseId"
		 where o."isActive" = 1 and o."termId" = $1 and o.id <> $2
		   and not exists (select 1 from online_exam_offerings eo
		                   where eo."examId" = $3 and eo."offeringId" = o.id)
		   and (($4::int is not null and o."universityId" = $4)
		        or ($4::int is null and o."universityId" is null))
		   and ($5::int is null or o."professorId" = $5
		        or exists (select 1 from offering_professors op
		                   where op."offeringId" = o.id and op."staffId" = $5))
		 order by (o."sharedScheduleGroupKey" is not null
		           and o."sharedScheduleGroupKey" not like 'SOLO-%'
		           and o."sharedScheduleGroupKey" = (select o2."sharedScheduleGroupKey"
		                                              from course_offerings o2 where o2.id = $2)) desc,
		          (o."courseId" = (select o2."courseId" from course_offerings o2 where o2.id = $2)) desc,
		          c.title, o."groupNumber"
		 limit 500`, e.TermID, e.OfferingID, e.ID, uni, staffID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []OfferingOption{}
	for rows.Next() {
		var o OfferingOption
		if rows.Scan(&o.ID, &o.Title, &o.GroupNumber, &o.MergeKey) == nil {
			out = append(out, o)
		}
	}
	return out, rows.Err()
}

func (s *Service) ListOfferingsForExam(ctx context.Context, user *session.User, cookie string) ([]OfferingOption, error) {
	var staffID *int64
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil {
			return nil, errors.New("پروندهٔ استاد پیدا نشد؛ لطفاً با کارشناس آموزش تماس بگیرید.")
		}
		staffID = &staff.ID
	}
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	rows, err := s.Pool.Query(ctx, `
		select o.id, c.title, c.code, o."groupNumber", t.title, o."sharedScheduleGroupKey"
		  from course_offerings o
		  join courses c on c.id = o."courseId"
		  join academic_terms t on t.id = o."termId"
		 where o."isActive" = 1 and t."isCurrent" = 1
		   and $1::int is not null and (o."universityId" = $1 or o."universityId" is null)
		   and ($2::int is null or o."professorId" = $2
		        or exists (select 1 from offering_professors op
		                   where op."offeringId" = o.id and op."staffId" = $2))
		 order by c.title, o."groupNumber"
		 limit 500`, uniID, staffID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []OfferingOption{}
	for rows.Next() {
		var o OfferingOption
		if rows.Scan(&o.ID, &o.Title, &o.Code, &o.GroupNumber, &o.Term, &o.MergeKey) == nil {
			out = append(out, o)
		}
	}
	return out, rows.Err()
}

// ── Sections / questions / pools ──

func (s *Service) SaveSection(ctx context.Context, user *session.User, examID int64, id *int64, title string, timeLimit *int) (int64, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return 0, err
	}
	if err := assertEditable(e); err != nil {
		return 0, err
	}
	title = strings.TrimSpace(title)
	if title == "" {
		return 0, errors.New("عنوان بخش خالی است.")
	}
	if id != nil && *id > 0 {
		_, err := s.Pool.Exec(ctx, `update online_exam_sections set title=$3, "timeLimitMinutes"=$4
			where id=$1 and "examId"=$2`, *id, examID, title, timeLimit)
		return *id, err
	}
	var newID int64
	err = s.Pool.QueryRow(ctx, `
		insert into online_exam_sections ("examId", title, "order", "timeLimitMinutes")
		values ($1,$2,(select coalesce(max("order"),-1)+1 from online_exam_sections where "examId"=$1),$3)
		returning id`, examID, title, timeLimit).Scan(&newID)
	return newID, err
}

func (s *Service) DeleteSection(ctx context.Context, user *session.User, sectionID int64) error {
	var examID int64
	if err := s.Pool.QueryRow(ctx, `select "examId" from online_exam_sections where id=$1`, sectionID).Scan(&examID); err != nil {
		return errors.New("بخش پیدا نشد.")
	}
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if err := assertEditable(e); err != nil {
		return err
	}
	var poolCount int
	_ = s.Pool.QueryRow(ctx, `select count(*)::int from online_exam_pool_rules where "sectionId"=$1`, sectionID).Scan(&poolCount)
	if poolCount > 0 {
		return errors.New("بخشی که قاعدهٔ انتخاب تصادفی دارد حذف نمی‌شود.")
	}
	_, err = s.Pool.Exec(ctx, `delete from online_exam_sections where id=$1`, sectionID)
	return err
}

func (s *Service) AddExamQuestions(ctx context.Context, user *session.User, examID int64, questionIDs []int64) (int, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return 0, err
	}
	if err := assertEditable(e); err != nil {
		return 0, err
	}
	uni := s.resolveExamUniversityID(ctx, e)
	seen := map[int64]bool{}
	var ids []int64
	for _, id := range questionIDs {
		if id > 0 && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return 0, errors.New("سؤالی انتخاب نشده است.")
	}
	ownerID := s.pickExamBankOwnerStaffID(ctx, e)
	if staff := s.StaffByUser(ctx, user.ID); staff != nil && !IsPrivileged(user) {
		ownerID = &staff.ID
	}
	rows, err := s.Pool.Query(ctx, `
		select id, "defaultScore"::float8 from question_bank_items
		 where id = any($1) and status <> 'RETIRED' and "ownerStaffId" = $3
		   and ($2::int is null or "universityId" = $2 or "universityId" is null)`, ids, uni, ownerID)
	if err != nil {
		return 0, err
	}
	type item struct {
		id    int64
		score float64
	}
	var items []item
	for rows.Next() {
		var it item
		if rows.Scan(&it.id, &it.score) == nil {
			items = append(items, it)
		}
	}
	rows.Close()
	if len(items) == 0 {
		return 0, errors.New("سؤال معتبری پیدا نشد.")
	}
	existing := map[int64]bool{}
	erows, _ := s.Pool.Query(ctx, `select "questionId" from online_exam_questions
		where "examId"=$1 and "questionId" = any($2)`, examID, ids)
	if erows != nil {
		for erows.Next() {
			var qid *int64
			if erows.Scan(&qid) == nil && qid != nil {
				existing[*qid] = true
			}
		}
		erows.Close()
	}
	var order int
	_ = s.Pool.QueryRow(ctx, `select coalesce(max("order"),-1) from online_exam_questions where "examId"=$1`, examID).Scan(&order)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	added := 0
	for _, it := range items {
		if existing[it.id] {
			continue
		}
		order++
		if _, err := tx.Exec(ctx, `insert into online_exam_questions ("examId","questionId","order",score)
			values ($1,$2,$3,$4)`, examID, it.id, order, it.score); err != nil {
			return 0, err
		}
		added++
	}
	if added > 0 {
		auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_ADD_QUESTIONS", "online_exam_defs", examID,
			map[string]any{"added": added})
	}
	return added, tx.Commit(ctx)
}

func (s *Service) CreateExamQuestion(ctx context.Context, user *session.User, examID int64, in BankQuestionInput) (int64, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return 0, err
	}
	if err := assertEditable(e); err != nil {
		return 0, err
	}
	var ownerStaffID *int64
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil {
			return 0, errors.New("پروندهٔ استاد پیدا نشد.")
		}
		ownerStaffID = &staff.ID
	}
	normalized, errMsg := NormalizeBankQuestion(in)
	if errMsg != "" {
		return 0, errors.New(errMsg)
	}
	var courseID *int64
	_ = s.Pool.QueryRow(ctx, `select "courseId" from course_offerings where id=$1`, e.OfferingID).Scan(&courseID)
	uni := s.resolveExamUniversityID(ctx, e)
	// بانک اختیاری: فقط بانک فعالِ خود استاد قابل اتصال است؛ درس سؤال در
	// این مسیر درس ارائه‌ی آزمون می‌ماند.
	if _, err := s.assertBank(ctx, in.BankID, ownerStaffID, uni); err != nil {
		return 0, err
	}
	var difficulty *int
	if in.Difficulty != nil && *in.Difficulty >= 1 && *in.Difficulty <= 5 {
		d := int(math.Round(*in.Difficulty))
		difficulty = &d
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	id, err := insertBankItem(ctx, tx, bankInsert{
		UniversityID: uni, CourseID: courseID, BankID: in.BankID, OwnerStaffID: ownerStaffID,
		Normalized: normalized, Stem: strings.TrimSpace(in.Stem), Difficulty: difficulty,
		TopicTags: trimPtr(in.TopicTags), Score: in.Score,
		NegativeScore: math.Max(0, in.NegativeScore), Explanation: trimPtr(in.Explanation),
		Media:  ownQuestionMedia(NormalizeQuestionMedia(in.MediaJSON, nil), ownerStaffID),
		Status: "DRAFT", CreatedByUserID: user.ID,
	})
	if err != nil {
		return 0, err
	}
	var order int
	_ = tx.QueryRow(ctx, `select coalesce(max("order"),-1) from online_exam_questions where "examId"=$1`, examID).Scan(&order)
	if _, err := tx.Exec(ctx, `insert into online_exam_questions ("examId","questionId","order",score)
		values ($1,$2,$3,$4)`, examID, id, order+1, in.Score); err != nil {
		return 0, err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_CREATE", "question_bank_items", id,
		map[string]any{"examId": examID, "type": normalized.Type})
	return id, tx.Commit(ctx)
}

func trimPtr(p *string) *string {
	if p == nil || strings.TrimSpace(*p) == "" {
		return nil
	}
	v := strings.TrimSpace(*p)
	return &v
}

func (s *Service) UpdateExamQuestion(ctx context.Context, user *session.User, id int64, score *float64, sectionID **int64, order *int) error {
	var examID int64
	if err := s.Pool.QueryRow(ctx, `select "examId" from online_exam_questions where id=$1`, id).Scan(&examID); err != nil {
		return errors.New("سؤال آزمون پیدا نشد.")
	}
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if err := assertEditable(e); err != nil {
		return err
	}
	if score != nil {
		if math.IsNaN(*score) || *score < 0 {
			return errors.New("بارم نامعتبر است.")
		}
		if _, err := s.Pool.Exec(ctx, `update online_exam_questions set score=$2 where id=$1`, id, *score); err != nil {
			return err
		}
	}
	if sectionID != nil {
		if _, err := s.Pool.Exec(ctx, `update online_exam_questions set "sectionId"=$2 where id=$1`, id, *sectionID); err != nil {
			return err
		}
	}
	if order != nil {
		if _, err := s.Pool.Exec(ctx, `update online_exam_questions set "order"=$2 where id=$1`, id, *order); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) RemoveExamQuestion(ctx context.Context, user *session.User, id int64) error {
	var examID int64
	if err := s.Pool.QueryRow(ctx, `select "examId" from online_exam_questions where id=$1`, id).Scan(&examID); err != nil {
		return errors.New("سؤال آزمون پیدا نشد.")
	}
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if err := assertEditable(e); err != nil {
		return err
	}
	_, err = s.Pool.Exec(ctx, `delete from online_exam_questions where id=$1`, id)
	return err
}

type PoolRuleInputDTO struct {
	ID            *int64  `json:"id"`
	TagFilter     *string `json:"tagFilter"`
	TypeFilter    *string `json:"typeFilter"`
	DifficultyMin *int    `json:"difficultyMin"`
	DifficultyMax *int    `json:"difficultyMax"`
	DrawCount     float64 `json:"drawCount"`
	ScoreEach     float64 `json:"scoreEach"`
	DrawMode      string  `json:"drawMode"`
	SectionID     *int64  `json:"sectionId"`
}

func (s *Service) SavePoolRule(ctx context.Context, user *session.User, examID int64, in PoolRuleInputDTO) (int64, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return 0, err
	}
	if err := assertEditable(e); err != nil {
		return 0, err
	}
	count := int(math.Round(in.DrawCount))
	if count < 1 || count > 200 {
		return 0, errors.New("تعداد سؤال استخر باید بین ۱ تا ۲۰۰ باشد.")
	}
	if math.IsNaN(in.ScoreEach) || in.ScoreEach < 0 {
		return 0, errors.New("بارم هر سؤال استخر نامعتبر است.")
	}
	if in.DifficultyMin != nil && in.DifficultyMax != nil && *in.DifficultyMin > *in.DifficultyMax {
		return 0, errors.New("بازهٔ سختی نامعتبر است.")
	}
	drawMode := in.DrawMode
	if drawMode != "FIXED" && drawMode != "PER_STUDENT" {
		drawMode = "PER_STUDENT"
	}
	if in.ID != nil && *in.ID > 0 {
		_, err := s.Pool.Exec(ctx, `update online_exam_pool_rules set
			"sectionId"=$3, "tagFilter"=$4, "typeFilter"=$5, "difficultyMin"=$6, "difficultyMax"=$7,
			"drawCount"=$8, "scoreEach"=$9, "drawMode"=$10
			where id=$1 and "examId"=$2`,
			*in.ID, examID, in.SectionID, trimPtr(in.TagFilter), trimPtr(in.TypeFilter),
			in.DifficultyMin, in.DifficultyMax, count, in.ScoreEach, drawMode)
		return *in.ID, err
	}
	var id int64
	err = s.Pool.QueryRow(ctx, `insert into online_exam_pool_rules
		("examId","sectionId","tagFilter","typeFilter","difficultyMin","difficultyMax","drawCount","scoreEach","drawMode")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
		examID, in.SectionID, trimPtr(in.TagFilter), trimPtr(in.TypeFilter),
		in.DifficultyMin, in.DifficultyMax, count, in.ScoreEach, drawMode).Scan(&id)
	return id, err
}

func (s *Service) DeletePoolRule(ctx context.Context, user *session.User, id int64) error {
	var examID int64
	if err := s.Pool.QueryRow(ctx, `select "examId" from online_exam_pool_rules where id=$1`, id).Scan(&examID); err != nil {
		return errors.New("قاعدهٔ استخر پیدا نشد.")
	}
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if err := assertEditable(e); err != nil {
		return err
	}
	_, err = s.Pool.Exec(ctx, `delete from online_exam_pool_rules where id=$1`, id)
	return err
}

// ── Publish lifecycle ──

func (s *Service) poolCandidates(ctx context.Context, uni *int64, ownerID ...*int64) ([]PoolCandidate, error) {
	var owner *int64
	if len(ownerID) > 0 {
		owner = ownerID[0]
	}
	rows, err := s.Pool.Query(ctx, `
		select id, type, difficulty, "topicTags", "courseId" from question_bank_items
		 where status <> 'RETIRED' and "ownerStaffId" = $2
		   and ($1::int is null or "universityId" = $1 or "universityId" is null)`, uni, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PoolCandidate
	for rows.Next() {
		var c PoolCandidate
		if rows.Scan(&c.ID, &c.Type, &c.Difficulty, &c.TopicTags, &c.CourseID) == nil {
			out = append(out, c)
		}
	}
	return out, rows.Err()
}

func (s *Service) PublishExam(ctx context.Context, user *session.User, examID int64) (questions int, totalScore float64, status string, err error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return 0, 0, "", err
	}
	if !IsExamEditable(e.Status) {
		return 0, 0, "", errors.New("این آزمون قبلاً منتشر شده است.")
	}
	uni := s.resolveExamUniversityID(ctx, e)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, 0, "", err
	}
	defer tx.Rollback(ctx)

	// pools
	type poolRow struct {
		id        int64
		sectionID *int64
		rule      PoolRuleInput
		scoreEach float64
		drawMode  string
	}
	var pools []poolRow
	prows, err := tx.Query(ctx, `select id, "sectionId", "tagFilter", "typeFilter",
		"difficultyMin", "difficultyMax", "drawCount", "scoreEach"::float8, "drawMode"
		from online_exam_pool_rules where "examId"=$1`, examID)
	if err != nil {
		return 0, 0, "", err
	}
	for prows.Next() {
		var p poolRow
		if prows.Scan(&p.id, &p.sectionID, &p.rule.TagFilter, &p.rule.TypeFilter,
			&p.rule.DifficultyMin, &p.rule.DifficultyMax, &p.rule.DrawCount, &p.scoreEach, &p.drawMode) == nil {
			pools = append(pools, p)
		}
	}
	prows.Close()

	if _, err := tx.Exec(ctx, `delete from online_exam_questions
		where "examId"=$1 and "poolGroupId" is not null`, examID); err != nil {
		return 0, 0, "", err
	}

	cands, err := s.poolCandidatesTx(ctx, tx, uni, s.pickExamBankOwnerStaffID(ctx, e))
	if err != nil {
		return 0, 0, "", err
	}
	used := map[int64]bool{}
	urows, _ := tx.Query(ctx, `select "questionId" from online_exam_questions where "examId"=$1`, examID)
	if urows != nil {
		for urows.Next() {
			var qid *int64
			if urows.Scan(&qid) == nil && qid != nil {
				used[*qid] = true
			}
		}
		urows.Close()
	}
	union := map[int64]bool{}
	totalDraw := 0
	for _, p := range pools {
		for _, c := range PoolEligible(cands, p.rule, used) {
			union[c.ID] = true
		}
		totalDraw += p.rule.DrawCount
	}
	if totalDraw > len(union) {
		return 0, 0, "", errors.New("مجموع انتخاب تصادفی از سؤال‌های واجد شرایط یکتا بیشتر است.")
	}
	for _, p := range pools {
		eligible := PoolEligible(cands, p.rule, used)
		if len(eligible) < p.rule.DrawCount {
			tag := "بدون برچسب"
			if p.rule.TagFilter != nil && *p.rule.TagFilter != "" {
				tag = *p.rule.TagFilter
			}
			return 0, 0, "", fmt.Errorf("استخر «%s» فقط %d سؤال واجد شرایط دارد؛ %d لازم است.", tag, len(eligible), p.rule.DrawCount)
		}
		if p.drawMode != "FIXED" {
			type frozenQ struct {
				QuestionID int64            `json:"questionId"`
				Snapshot   QuestionSnapshot `json:"snapshot"`
			}
			frozen := []frozenQ{}
			for _, q := range eligible {
				snap, err := s.snapshotForBankItem(ctx, tx, q.ID)
				if err != nil {
					return 0, 0, "", err
				}
				frozen = append(frozen, frozenQ{q.ID, snap})
			}
			raw, _ := json.Marshal(frozen)
			if _, err := tx.Exec(ctx, `update online_exam_pool_rules set "frozenPoolJson"=$2::jsonb where id=$1`, p.id, string(raw)); err != nil {
				return 0, 0, "", err
			}
			totalScore += float64(p.rule.DrawCount) * p.scoreEach
			continue
		}
		picked := PickPoolCandidates(cands, p.rule, fmt.Sprintf("exam:%d:pool:%d", examID, p.id), used)
		var order int
		_ = tx.QueryRow(ctx, `select coalesce(max("order"),-1) from online_exam_questions where "examId"=$1`, examID).Scan(&order)
		for _, q := range picked {
			order++
			used[q.ID] = true
			if _, err := tx.Exec(ctx, `insert into online_exam_questions
				("examId","sectionId","questionId","order",score,"poolGroupId") values ($1,$2,$3,$4,$5,$6)`,
				examID, p.sectionID, q.ID, order, p.scoreEach, fmt.Sprintf("pool:%d", p.id)); err != nil {
				return 0, 0, "", err
			}
		}
	}

	// snapshot all questions
	type qRow struct {
		id         int64
		questionID *int64
		score      float64
	}
	var qlist []qRow
	qrows, err := tx.Query(ctx, `select id, "questionId", score::float8 from online_exam_questions where "examId"=$1`, examID)
	if err != nil {
		return 0, 0, "", err
	}
	for qrows.Next() {
		var q qRow
		if qrows.Scan(&q.id, &q.questionID, &q.score) == nil {
			qlist = append(qlist, q)
		}
	}
	qrows.Close()

	for _, q := range qlist {
		if q.questionID == nil {
			return 0, 0, "", errors.New("یکی از سؤال‌های آزمون در بانک پیدا نشد.")
		}
		snap, err := s.snapshotForBankItem(ctx, tx, *q.questionID)
		if err != nil {
			return 0, 0, "", errors.New("یکی از سؤال‌های آزمون در بانک پیدا نشد.")
		}
		raw, _ := json.Marshal(snap)
		if _, err := tx.Exec(ctx, `update online_exam_questions set "snapshotJson"=$2::jsonb where id=$1`, q.id, string(raw)); err != nil {
			return 0, 0, "", err
		}
		totalScore += q.score
		if _, err := tx.Exec(ctx, `update question_bank_items
			set "usageCount" = "usageCount" + 1, "lastUsedAt" = now() where id=$1`, *q.questionID); err != nil {
			return 0, 0, "", err
		}
	}
	if errs := PublishReadiness(len(qlist), totalScore, e.StartAt, e.EndAt, e.DurationMinutes); len(errs) > 0 {
		// PER_STUDENT pools alone can make an exam publishable (reference checks pools separately);
		// only fail on window errors when pools exist.
		if len(pools) == 0 || len(qlist) > 0 {
			return 0, 0, "", errors.New(strings.Join(errs, " "))
		}
		for _, msg := range errs {
			if strings.Contains(msg, "پنجره") || strings.Contains(msg, "مدت آزمون") {
				return 0, 0, "", errors.New(msg)
			}
		}
	}
	needsApproval := e.RequireEduApproval && !IsPrivileged(user)
	status = "PUBLISHED"
	if needsApproval {
		status = "PENDING_APPROVAL"
	}
	if _, err := tx.Exec(ctx, `update online_exam_defs set status=$2,
		"publishedAt" = case when $3 then null else now() end,
		"publishedByUserId" = case when $3 then null else $4::bigint end,
		"updatedAt" = now() where id=$1`, examID, status, needsApproval, user.ID); err != nil {
		return 0, 0, "", err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_PUBLISH", "online_exam_defs", examID,
		map[string]any{"questions": len(qlist), "totalScore": totalScore, "status": status})
	if err := tx.Commit(ctx); err != nil {
		return 0, 0, "", err
	}
	return len(qlist), totalScore, status, nil
}

func (s *Service) poolCandidatesTx(ctx context.Context, tx pgx.Tx, uni *int64, ownerID ...*int64) ([]PoolCandidate, error) {
	var owner *int64
	if len(ownerID) > 0 {
		owner = ownerID[0]
	}
	rows, err := tx.Query(ctx, `
		select id, type, difficulty, "topicTags", "courseId" from question_bank_items
		 where status <> 'RETIRED' and "ownerStaffId" = $2
		   and ($1::int is null or "universityId" = $1 or "universityId" is null)`, uni, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PoolCandidate
	for rows.Next() {
		var c PoolCandidate
		if rows.Scan(&c.ID, &c.Type, &c.Difficulty, &c.TopicTags, &c.CourseID) == nil {
			out = append(out, c)
		}
	}
	return out, rows.Err()
}

func (s *Service) snapshotForBankItem(ctx context.Context, q querier, itemID int64) (QuestionSnapshot, error) {
	var item BankItemLike
	var stemFormat, pcm *string
	err := q.QueryRow(ctx, `select id, type, stem, "stemFormat", "answerKeyJson", explanation, "partialCreditMode", "negativeScore"::float8, "mediaJson"
		from question_bank_items where id=$1`, itemID).
		Scan(&item.ID, &item.Type, &item.Stem, &stemFormat, &item.AnswerKeyJSON, &item.Explanation, &pcm, &item.NegativeScore, &item.MediaJSON)
	if err != nil {
		return QuestionSnapshot{}, err
	}
	if stemFormat != nil {
		item.StemFormat = *stemFormat
	}
	if pcm != nil {
		item.PartialCreditMode = *pcm
	}
	rows, err := q.Query(ctx, `select coalesce(label,''), body, "isCorrect", "matchKey"
		from question_bank_options where "questionId"=$1 order by "order"`, itemID)
	if err != nil {
		return QuestionSnapshot{}, err
	}
	defer rows.Close()
	var opts []BankOptionLike
	for rows.Next() {
		var o BankOptionLike
		var isCorrect int16
		if rows.Scan(&o.Label, &o.Body, &isCorrect, &o.MatchKey) == nil {
			o.IsCorrect = isCorrect == 1
			opts = append(opts, o)
		}
	}
	return BuildQuestionSnapshot(item, opts), rows.Err()
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

func (s *Service) UnpublishExam(ctx context.Context, user *session.User, examID int64) error {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if e.Status == "RUNNING" {
		return errors.New("آزمون در حال اجراست؛ ابتدا آن را ببندید.")
	}
	if !CanTransitionExam(e.Status, "DRAFT") {
		return errors.New("این آزمون منتشر نشده است.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update online_exam_defs set status='DRAFT',
		"publishedAt"=null, "publishedByUserId"=null, "updatedAt"=now() where id=$1`, examID); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_UNPUBLISH", "online_exam_defs", examID, map[string]any{})
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	_, _ = s.FinalizeOpenAttempts(ctx, examID)
	return nil
}

func (s *Service) ApproveExam(ctx context.Context, user *session.User, examID int64) error {
	if !IsPrivileged(user) {
		return errors.New("دسترسی غیرمجاز")
	}
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if e.Status != "PENDING_APPROVAL" || !CanTransitionExam(e.Status, "PUBLISHED") {
		return errors.New("این آزمون در انتظار تأیید نیست.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update online_exam_defs set status='PUBLISHED',
		"publishedAt"=now(), "publishedByUserId"=coalesce("publishedByUserId",$2), "updatedAt"=now() where id=$1`, examID, user.ID); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_APPROVE", "online_exam_defs", examID, map[string]any{})
	return tx.Commit(ctx)
}

func (s *Service) CloseExam(ctx context.Context, user *session.User, examID int64) error {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if !CanTransitionExam(e.Status, "CLOSED") {
		return errors.New("فقط آزمون منتشرشده بسته می‌شود.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update online_exam_defs set status='CLOSED',
		"closedAt"=now(), "updatedAt"=now() where id=$1`, examID); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_CLOSE", "online_exam_defs", examID, map[string]any{})
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	_, _ = s.FinalizeOpenAttempts(ctx, examID)
	return nil
}

// ── Copy / link / unlink ──

func (s *Service) offeringTarget(ctx context.Context, offeringID int64) (termID int64, uni *int64, isActive int, err error) {
	err = s.Pool.QueryRow(ctx, `select "termId", "universityId", "isActive" from course_offerings where id=$1`, offeringID).
		Scan(&termID, &uni, &isActive)
	if err != nil {
		err = errors.New("ارائهٔ مقصد پیدا نشد.")
	}
	return
}

func (s *Service) CopyExam(ctx context.Context, user *session.User, sourceExamID, targetOfferingID int64, title string) (int64, error) {
	e, err := s.LoadExamForUser(ctx, user, sourceExamID)
	if err != nil {
		return 0, err
	}
	if IsPrivileged(user) && ExamContentLockedForPrivileged(e.Status, e.EndAt, time.Now()) {
		return 0, errors.New("🔒 تا پایان امتحان، کپی آزمون برای مدیر/کارشناس مجاز نیست (سیاست امنیتی محتوای سؤالها).")
	}
	sourceUni := s.resolveExamUniversityID(ctx, e)
	termID, targetUni, isActive, err := s.offeringTarget(ctx, targetOfferingID)
	if err != nil {
		return 0, err
	}
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil || !s.offeringOfProfessor(ctx, staff.ID, targetOfferingID) {
			return 0, errors.New("ارائهٔ مقصد مربوط به شما نیست.")
		}
	}
	if msg := CopyTargetError(e.OfferingID, e.TermID, sourceUni, targetOfferingID, termID, targetUni, isActive); msg != "" {
		return 0, errors.New(msg)
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = e.Title
	}
	if len([]rune(title)) < 3 {
		return 0, errors.New("عنوان آزمون باید حداقل ۳ نویسه باشد.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var newID int64
	err = tx.QueryRow(ctx, `
		insert into online_exam_defs
		  ("universityId","termId","offeringId",title,description,"examType","deliveryMode","structureMode",
		   "gradingMode","questionBehaviour","gradingMethod","startAt","endAt","durationMinutes","graceSeconds",
		   "attemptsAllowed","passScore","decimalPlaces","shuffleQuestions","shuffleOptions","questionsPerPage",
		   "allowBackwardNav","allowReviewBeforeSubmit","requireProctor","lockdownLevel","webcamRequired",
		   "webcamIntervalSeconds","resultPolicy","reviewPolicy","reviewMatrix","gradeComponent","gradeSyncMode",
		   "requireEduApproval","levelCuts",status,"createdByUserId")
		select $1,$2,$3,$4,description,"examType","deliveryMode","structureMode",
		   "gradingMode","questionBehaviour","gradingMethod","startAt","endAt","durationMinutes","graceSeconds",
		   "attemptsAllowed","passScore","decimalPlaces","shuffleQuestions","shuffleOptions","questionsPerPage",
		   "allowBackwardNav","allowReviewBeforeSubmit","requireProctor","lockdownLevel","webcamRequired",
		   "webcamIntervalSeconds","resultPolicy","reviewPolicy","reviewMatrix","gradeComponent","gradeSyncMode",
		   "requireEduApproval","levelCuts",'DRAFT',$5
		  from online_exam_defs where id=$6
		returning id`, sourceUni, termID, targetOfferingID, title, user.ID, e.ID).Scan(&newID)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `insert into online_exam_offerings ("examId","offeringId") values ($1,$2)
		on conflict do nothing`, newID, targetOfferingID); err != nil {
		return 0, err
	}
	// sections with id remap
	sectionMap := map[int64]int64{}
	srows, err := tx.Query(ctx, `select id, title, "order", "timeLimitMinutes", instructions,
		"shuffleQuestions", "questionsPerPage" from online_exam_sections where "examId"=$1`, e.ID)
	if err != nil {
		return 0, err
	}
	type secRow struct {
		id    int64
		title string
		order int
		limit *int
		instr *string
		shuf  *int16
		per   *int
	}
	var secs []secRow
	for srows.Next() {
		var r secRow
		if srows.Scan(&r.id, &r.title, &r.order, &r.limit, &r.instr, &r.shuf, &r.per) == nil {
			secs = append(secs, r)
		}
	}
	srows.Close()
	for _, r := range secs {
		var nid int64
		if err := tx.QueryRow(ctx, `insert into online_exam_sections
			("examId",title,"order","timeLimitMinutes",instructions,"shuffleQuestions","questionsPerPage")
			values ($1,$2,$3,$4,$5,$6,$7) returning id`,
			newID, r.title, r.order, r.limit, r.instr, r.shuf, r.per).Scan(&nid); err != nil {
			return 0, err
		}
		sectionMap[r.id] = nid
	}
	poolMap := map[int64]int64{}
	prows, err := tx.Query(ctx, `select id, "sectionId", "tagFilter", "typeFilter", "difficultyMin",
		"difficultyMax", "drawCount", "scoreEach", "drawMode" from online_exam_pool_rules where "examId"=$1`, e.ID)
	if err != nil {
		return 0, err
	}
	type poolCopy struct {
		id        int64
		sectionID *int64
		tag, typ  *string
		dmin      *int
		dmax      *int
		draw      int
		score     float64
		mode      string
	}
	var pools []poolCopy
	for prows.Next() {
		var p poolCopy
		if prows.Scan(&p.id, &p.sectionID, &p.tag, &p.typ, &p.dmin, &p.dmax, &p.draw, &p.score, &p.mode) == nil {
			pools = append(pools, p)
		}
	}
	prows.Close()
	for _, p := range pools {
		var nid int64
		var secID *int64
		if p.sectionID != nil {
			if mapped, ok := sectionMap[*p.sectionID]; ok {
				secID = &mapped
			}
		}
		if err := tx.QueryRow(ctx, `insert into online_exam_pool_rules
			("examId","sectionId","tagFilter","typeFilter","difficultyMin","difficultyMax","drawCount","scoreEach","drawMode")
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
			newID, secID, p.tag, p.typ, p.dmin, p.dmax, p.draw, p.score, p.mode).Scan(&nid); err != nil {
			return 0, err
		}
		poolMap[p.id] = nid
	}
	qrows, err := tx.Query(ctx, `select "sectionId", "questionId", "order", score::float8, "isMandatory", "poolGroupId"
		from online_exam_questions where "examId"=$1`, e.ID)
	if err != nil {
		return 0, err
	}
	type qCopy struct {
		sectionID  *int64
		questionID *int64
		order      int
		score      float64
		mandatory  int16
		poolGroup  *string
	}
	var qs []qCopy
	for qrows.Next() {
		var q qCopy
		if qrows.Scan(&q.sectionID, &q.questionID, &q.order, &q.score, &q.mandatory, &q.poolGroup) == nil {
			qs = append(qs, q)
		}
	}
	qrows.Close()
	for _, q := range qs {
		var secID *int64
		if q.sectionID != nil {
			if mapped, ok := sectionMap[*q.sectionID]; ok {
				secID = &mapped
			}
		}
		if _, err := tx.Exec(ctx, `insert into online_exam_questions
			("examId","sectionId","questionId","order",score,"isMandatory","poolGroupId")
			values ($1,$2,$3,$4,$5,$6,$7)`,
			newID, secID, q.questionID, q.order, q.score, q.mandatory, RemapPoolGroupID(q.poolGroup, poolMap)); err != nil {
			return 0, err
		}
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_COPY", "online_exam_defs", newID,
		map[string]any{"sourceExamId": e.ID, "targetOfferingId": targetOfferingID, "questions": len(qs), "pools": len(pools)})
	return newID, tx.Commit(ctx)
}

func (s *Service) LinkOffering(ctx context.Context, user *session.User, examID, offeringID int64) error {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if err := assertEditable(e); err != nil {
		return err
	}
	var already bool
	_ = s.Pool.QueryRow(ctx, `select exists(select 1 from online_exam_offerings
		where "examId"=$1 and "offeringId"=$2)`, examID, offeringID).Scan(&already)
	if already {
		return errors.New("این گروه از قبل به آزمون متصل است.")
	}
	termID, targetUni, isActive, err := s.offeringTarget(ctx, offeringID)
	if err != nil {
		return err
	}
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil || !s.offeringOfProfessor(ctx, staff.ID, offeringID) {
			return errors.New("این درس مربوط به شما نیست.")
		}
	}
	if msg := CopyTargetError(e.OfferingID, e.TermID, s.resolveExamUniversityID(ctx, e),
		offeringID, termID, targetUni, isActive); msg != "" {
		// link allows the primary offering check to differ: same-offering already handled above
		if offeringID != e.OfferingID {
			return errors.New(msg)
		}
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `insert into online_exam_offerings ("examId","offeringId") values ($1,$2)
		on conflict do nothing`, examID, offeringID); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_LINK_OFFERING", "online_exam_defs", examID,
		map[string]any{"offeringId": offeringID})
	return tx.Commit(ctx)
}

func (s *Service) UnlinkOffering(ctx context.Context, user *session.User, examID, offeringID int64) error {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return err
	}
	if err := assertEditable(e); err != nil {
		return err
	}
	if offeringID == e.OfferingID {
		return errors.New("ارائهٔ اصلی آزمون قابل حذف نیست.")
	}
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil || !s.offeringOfProfessor(ctx, staff.ID, offeringID) {
			return errors.New("این درس مربوط به شما نیست.")
		}
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `delete from online_exam_offerings where "examId"=$1 and "offeringId"=$2`,
		examID, offeringID); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_UNLINK_OFFERING", "online_exam_defs", examID,
		map[string]any{"offeringId": offeringID})
	return tx.Commit(ctx)
}
