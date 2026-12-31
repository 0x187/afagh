// ═══ Exam review requests: objection + formal review
// (port of online-exam-review.ts + app/admin/exam-reviews/actions.ts) ═══
package onlineexam

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"

	"backend-go/internal/examnotify"
	"backend-go/internal/objectionaudit"
	"backend-go/internal/session"
)

var ReviewStatusLabels = map[string]string{
	"OBJECTION_PENDING":  "اعتراض — در انتظار پاسخ استاد",
	"OBJECTION_ANSWERED": "اعتراض — پاسخ داده شد",
	"PENDING_HEAD":       "بازبینی — نزد مدیر گروه",
	"ASSIGNED":           "بازبینی — نزد مصحح دوم",
	"REJECTED":           "رد شد",
	"NO_CHANGE":          "بدون تغییر نمره",
	"COUNCIL":            "در انتظار تصمیم شورا",
	"RESOLVED":           "تصمیم نهایی شورا",
}

// objectionDetails builds the allowlisted OBJECTION_AUDIT details for a
// review request from its visibility snapshot (Next: buildObjectionAuditDetails
// with requestId/universityId/kind/source/status/previousStatus/oldTotal).
func objectionDetails(id int64, vis map[string]any, status string) objectionaudit.Input {
	return objectionaudit.Input{
		RequestID: &id, UniversityID: vis["universityId"].(*int64),
		Kind: vis["kind"].(string), Source: vis["source"].(string),
		Status: status, PreviousStatus: vis["status"].(string),
		OldTotal: vis["originalScore"].(*float64),
	}
}

type ReviewRow struct {
	ID            int64     `json:"id"`
	Kind          string    `json:"kind"`
	Status        string    `json:"status"`
	StatusLabel   string    `json:"statusLabel"`
	AttemptID     *int64    `json:"attemptId"`
	EnrollmentID  *int64    `json:"enrollmentId"`
	StudentCode   string    `json:"studentCode"`
	StudentName   string    `json:"studentName"`
	Course        string    `json:"course"`
	ProfessorName string    `json:"professorName"`
	Reason        string    `json:"reason"`
	CreatedAt     time.Time `json:"createdAt"`
}

const reviewRowCols = `
	r.id, r.kind, r.status, r."attemptId", r."enrollmentId",
	coalesce(st."studentCode",''), coalesce(trim(u."firstName" || ' ' || u."lastName"),''),
	coalesce(c.title,''), coalesce(trim(pu."firstName" || ' ' || pu."lastName"),''), r."reasonText", r."createdAt"`

const reviewRowJoins = `
	from online_exam_review_requests r
	join students st on st.id = r."studentId"
	join users u on u.id = st."userId"
	join enrollments en on en.id = r."enrollmentId"
	join course_offerings o on o.id = en."offeringId"
	join courses c on c.id = o."courseId"
	left join staff ps on ps.id = r."professorStaffId"
	left join users pu on pu.id = ps."userId"`

func scanReviewRow(scan func(dest ...any) error) (*ReviewRow, error) {
	var r ReviewRow
	err := scan(&r.ID, &r.Kind, &r.Status, &r.AttemptID, &r.EnrollmentID,
		&r.StudentCode, &r.StudentName, &r.Course, &r.ProfessorName, &r.Reason, &r.CreatedAt)
	if err != nil {
		return nil, err
	}
	r.StatusLabel = ReviewStatusLabels[r.Status]
	return &r, nil
}

func (s *Service) ReviewQueue(ctx context.Context, user *session.User) ([]ReviewRow, error) {
	var staffID *int64
	privileged := IsPrivileged(user)
	if !privileged {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil {
			return []ReviewRow{}, nil
		}
		staffID = &staff.ID
	}
	rows, err := s.Pool.Query(ctx, `select `+reviewRowCols+reviewRowJoins+`
		where ($1 or r."professorStaffId" = $2 or r."headStaffId" = $2 or r."assignedStaffId" = $2)
		order by r."createdAt" desc, r.id desc limit 300`, privileged, staffID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ReviewRow{}
	for rows.Next() {
		r, err := scanReviewRow(rows.Scan)
		if err == nil {
			out = append(out, *r)
		}
	}
	return out, rows.Err()
}

type ReviewCase struct {
	Row              *ReviewRow            `json:"row"`
	OriginalScore    *float64              `json:"originalScore"`
	ProposedScore    *float64              `json:"proposedScore"`
	FinalScore       *float64              `json:"finalScore"`
	ProfessorReply   *string               `json:"professorReply"`
	ProfessorReplyAt *time.Time            `json:"professorReplyAt"`
	AssignedName     string                `json:"assignedName,omitempty"`
	HeadName         string                `json:"headName,omitempty"`
	RegradeNote      *string               `json:"regradeNote"`
	CouncilNote      *string               `json:"councilNote"`
	CouncilDecision  *string               `json:"councilDecision"`
	RejectNote       *string               `json:"rejectNote"`
	CanAnswer        bool                  `json:"canAnswer"`
	CanAssign        bool                  `json:"canAssign"`
	CanRegrade       bool                  `json:"canRegrade"`
	CanCouncil       bool                  `json:"canCouncil"`
	CanReject        bool                  `json:"canReject"`
	Questions        []GradingQuestionView `json:"questions"`
}

func (s *Service) reviewVisibility(ctx context.Context, user *session.User, id int64) (map[string]any, error) {
	row := s.Pool.QueryRow(ctx, `
		select r.kind, r.status, coalesce(r.source,''), r."attemptId", r."enrollmentId", en."offeringId", r."studentId",
		       r."professorStaffId", r."headStaffId", r."assignedStaffId",
		       r."oldTotal"::float8, r."proposedTotal"::float8,
		       (case when r.status='RESOLVED' and r."councilDecision"='APPLY_CHANGE' then r."proposedTotal"
		             when r.status='RESOLVED' then r."oldTotal" end)::float8,
		       r."professorReply", r."professorReplyAt", r."regradeNote", r."councilNote",
		       r."councilDecision",
		       (case when r.status='REJECTED' then r."councilNote" end),
		       coalesce(r."universityId", o."universityId")
		  from online_exam_review_requests r
		  join enrollments en on en.id = r."enrollmentId"
		  join course_offerings o on o.id = en."offeringId"
		 where r.id=$1`, id)
	var kind, status, source string
	var attemptID, enrollmentID, professorStaffID, headStaffID, assignedStaffID, uni *int64
	var offeringID, studentID int64
	var original, proposed, final *float64
	var reply, regradeNote, councilNote, councilDecision, rejectNote *string
	var replyAt *time.Time
	err := row.Scan(&kind, &status, &source, &attemptID, &enrollmentID, &offeringID, &studentID,
		&professorStaffID, &headStaffID, &assignedStaffID, &original, &proposed, &final,
		&reply, &replyAt, &regradeNote, &councilNote, &councilDecision, &rejectNote, &uni)
	if err != nil {
		return nil, errors.New("درخواست پیدا نشد.")
	}
	if uni != nil && !s.canActOnUniversity(ctx, user, uni) {
		return nil, errors.New("این درخواست به دانشگاه دیگری تعلق دارد.")
	}
	staff := s.StaffByUser(ctx, user.ID)
	privileged := IsPrivileged(user)
	isProfessor := staff != nil && professorStaffID != nil && staff.ID == *professorStaffID
	isHead := staff != nil && headStaffID != nil && staff.ID == *headStaffID
	isAssigned := staff != nil && assignedStaffID != nil && staff.ID == *assignedStaffID
	if !privileged && !isProfessor && !isHead && !isAssigned {
		return nil, errors.New("دسترسی به این درخواست مجاز نیست.")
	}
	return map[string]any{
		"kind": kind, "status": status, "source": source, "universityId": uni, "attemptId": attemptID, "enrollmentId": enrollmentID,
		"offeringId": offeringID, "studentId": studentID,
		"professorStaffId": professorStaffID, "headStaffId": headStaffID, "assignedStaffId": assignedStaffID,
		"originalScore": original, "proposedScore": proposed, "finalScore": final,
		"professorReply": reply, "professorReplyAt": replyAt, "regradeNote": regradeNote,
		"councilNote": councilNote, "councilDecision": councilDecision, "rejectNote": rejectNote,
		"privileged": privileged, "isProfessor": isProfessor, "isHead": isHead, "isAssigned": isAssigned,
		"staff": staff,
	}, nil
}

func (s *Service) ReviewCase(ctx context.Context, user *session.User, id int64) (*ReviewCase, error) {
	vis, err := s.reviewVisibility(ctx, user, id)
	if err != nil {
		return nil, err
	}
	row, err := scanReviewRow(s.Pool.QueryRow(ctx,
		`select `+reviewRowCols+reviewRowJoins+` where r.id=$1`, id).Scan)
	if err != nil {
		return nil, err
	}
	c := &ReviewCase{Row: row, Questions: []GradingQuestionView{}}
	c.OriginalScore = vis["originalScore"].(*float64)
	c.ProposedScore = vis["proposedScore"].(*float64)
	c.FinalScore = vis["finalScore"].(*float64)
	c.ProfessorReply = vis["professorReply"].(*string)
	c.ProfessorReplyAt = vis["professorReplyAt"].(*time.Time)
	c.RegradeNote = vis["regradeNote"].(*string)
	c.CouncilNote = vis["councilNote"].(*string)
	c.CouncilDecision = vis["councilDecision"].(*string)
	c.RejectNote = vis["rejectNote"].(*string)
	status := vis["status"].(string)
	c.CanAnswer = status == "OBJECTION_PENDING" && (vis["isProfessor"].(bool) || vis["privileged"].(bool))
	c.CanAssign = status == "PENDING_HEAD" && (vis["isHead"].(bool) || vis["privileged"].(bool))
	c.CanRegrade = status == "ASSIGNED" && vis["isAssigned"].(bool)
	c.CanCouncil = status == "COUNCIL" && vis["privileged"].(bool)
	c.CanReject = (status == "PENDING_HEAD" || status == "ASSIGNED") &&
		(vis["isHead"].(bool) || vis["privileged"].(bool))
	if assigned := vis["assignedStaffId"].(*int64); assigned != nil {
		_ = s.Pool.QueryRow(ctx, `select coalesce(trim(u."firstName" || ' ' || u."lastName"),'') from staff st join users u on u.id=st."userId"
			where st.id=$1`, *assigned).Scan(&c.AssignedName)
	}
	if head := vis["headStaffId"].(*int64); head != nil {
		_ = s.Pool.QueryRow(ctx, `select coalesce(trim(u."firstName" || ' ' || u."lastName"),'') from staff st join users u on u.id=st."userId"
			where st.id=$1`, *head).Scan(&c.HeadName)
	}
	// attempt questions (online) — full grading view for involved staff
	if attemptID := vis["attemptId"].(*int64); attemptID != nil {
		var examID int64
		if err := s.Pool.QueryRow(ctx, `select "examId" from online_exam_attempts where id=$1`, *attemptID).Scan(&examID); err == nil {
			// bypass content lock: the exam window has ended by definition of a review;
			// still honor it via the grading view for privileged users.
			if view, err := s.GradingAttemptView(ctx, user, examID, *attemptID); err == nil {
				c.Questions = view.Questions
			} else if vis["privileged"].(bool) {
				// locked: leave empty, status still visible
				c.Questions = []GradingQuestionView{}
			}
		}
	}
	return c, nil
}

type ProfessorOption struct {
	StaffID int64  `json:"staffId"`
	Name    string `json:"name"`
}

func (s *Service) ListProfessors(ctx context.Context, user *session.User, cookie string) ([]ProfessorOption, error) {
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	rows, err := s.Pool.Query(ctx, `
		select st.id, coalesce(trim(u."firstName" || ' ' || u."lastName"),'') from staff st
		  join users u on u.id = st."userId"
		 where ($1::int is null or st."universityId" = $1 or st."universityId" is null)
		 order by u."firstName", u."lastName" limit 500`, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ProfessorOption{}
	for rows.Next() {
		var p ProfessorOption
		if rows.Scan(&p.StaffID, &p.Name) == nil {
			out = append(out, p)
		}
	}
	return out, rows.Err()
}

// ── Student-side creation ──

func validateReason(reason string) (string, error) {
	reason = strings.TrimSpace(reason)
	n := len([]rune(reason))
	if n < 10 {
		return "", errors.New("دلیل درخواست باید حداقل ۱۰ نویسه باشد.")
	}
	if n > 4000 {
		return "", errors.New("دلیل درخواست بیش از حد طولانی است.")
	}
	return reason, nil
}

func (s *Service) offeringProfessorAndHead(ctx context.Context, offeringID int64) (professor, head *int64) {
	_ = s.Pool.QueryRow(ctx, `select "professorId" from course_offerings where id=$1`, offeringID).Scan(&professor)
	_ = s.Pool.QueryRow(ctx, `
		select d."headStaffId" from course_offerings o
		  join courses c on c.id = o."courseId"
		  left join departments d on d.id = c."departmentId"
		 where o.id=$1`, offeringID).Scan(&head)
	if head == nil && professor != nil {
		_ = s.Pool.QueryRow(ctx, `
			select d."headStaffId" from staff st
			  left join departments d on d.id = st."departmentId"
			 where st.id=$1`, *professor).Scan(&head)
	}
	return
}

func (s *Service) gradesFinalized(ctx context.Context, offeringID, enrollmentID int64) bool {
	var ok bool
	_ = s.Pool.QueryRow(ctx, `
		select (o."gradesFinalizedAt" is not null or coalesce(en."gradeStatus",'') = 'FINALIZED')
		  from course_offerings o
		  left join enrollments en on en.id = $2
		 where o.id = $1`, offeringID, enrollmentID).Scan(&ok)
	return ok
}

// CreateReviewRequest handles both kinds for online attempts.
func (s *Service) CreateReviewRequest(ctx context.Context, user *session.User, kind string, attemptID int64, reason string) (int64, error) {
	if kind != "OBJECTION" && kind != "REVIEW" {
		return 0, errors.New("نوع درخواست نامعتبر است.")
	}
	reason, err := validateReason(reason)
	if err != nil {
		return 0, err
	}
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return 0, err
	}
	var examID, offeringID int64
	var score *float64
	var attemptStatus, examTitle string
	var examUniID *int64
	err = s.Pool.QueryRow(ctx, `
		select a."examId", a.score::float8, a.status, e.title, e."universityId",
		       (select en."offeringId" from enrollments en where en.id = a."enrollmentId")
		  from online_exam_attempts a
		  join online_exam_defs e on e.id = a."examId"
		 where a.id=$1 and a."studentId"=$2`, attemptID, student.ID).
		Scan(&examID, &score, &attemptStatus, &examTitle, &examUniID, &offeringID)
	if err != nil {
		return 0, errors.New("تلاش پیدا نشد.")
	}
	if offeringID == 0 {
		_ = s.Pool.QueryRow(ctx, `select "offeringId" from online_exam_defs where id=$1`, examID).Scan(&offeringID)
	}
	// اعتراض/بازبینی فقط پس از تصحیح کامل استاد فعال است — نه به‌محض ارسال
	// (نمرهٔ خودکار تلاش SUBMITTED) و نه مشروط به پایان پنجرهٔ آزمون.
	if !examnotify.IsGradedAttempt(attemptStatus, score) {
		if kind == "OBJECTION" {
			return 0, errors.New("این تلاش هنوز تصحیح نشده است؛ پس از تصحیح استاد، امکان اعتراض فعال میشود.")
		}
		return 0, errors.New("این تلاش هنوز تصحیح نشده است؛ پس از تصحیح استاد، امکان درخواست بازبینی فعال میشود.")
	}
	// duplicate check
	var dup bool
	_ = s.Pool.QueryRow(ctx, `select exists(select 1 from online_exam_review_requests
		where "attemptId"=$1 and kind=$2)`, attemptID, kind).Scan(&dup)
	if dup {
		return 0, errors.New("برای این تلاش قبلاً درخواست ثبت شده است.")
	}
	var enrollmentID *int64
	_ = s.Pool.QueryRow(ctx, `select "enrollmentId" from online_exam_attempts where id=$1`, attemptID).Scan(&enrollmentID)
	if enrollmentID != nil && kind == "OBJECTION" && s.gradesFinalized(ctx, offeringID, *enrollmentID) {
		return 0, errors.New("نمرات نهایی شده‌اند؛ مسیر بازبینی رسمی را استفاده کنید.")
	}
	if enrollmentID != nil && kind == "REVIEW" && !s.gradesFinalized(ctx, offeringID, *enrollmentID) {
		return 0, errors.New("بازبینی رسمی پس از نهایی‌شدن نمرات ممکن است.")
	}
	professor, head := s.offeringProfessorAndHead(ctx, offeringID)
	if kind == "OBJECTION" && professor == nil {
		return 0, errors.New("استاد این درس یافت نشد؛ با کارشناس آموزش تماس بگیرید.")
	}
	status := "OBJECTION_PENDING"
	var headID *int64
	if kind == "REVIEW" {
		status = "PENDING_HEAD"
		headID = head
	}
	var id int64
	var examUni *int64
	_ = s.Pool.QueryRow(ctx, `select "universityId" from course_offerings where id=$1`, offeringID).Scan(&examUni)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	err = tx.QueryRow(ctx, `insert into online_exam_review_requests
		(kind, status, source, "onlineExamId", "attemptId", "enrollmentId", "studentId",
		 "professorStaffId", "headStaffId", "reasonText", "oldTotal", "universityId")
		values ($1,$2,'ONLINE',$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
		kind, status, examID, attemptID, enrollmentID, student.ID, professor, headID, reason, score, examUni).Scan(&id)
	if err != nil {
		return 0, err
	}
	auditTx(ctx, tx, &user.ID, objectionaudit.Create, objectionaudit.EntityReviewRequest, id,
		objectionaudit.BuildDetails(objectionaudit.Input{
			RequestID: &id, UniversityID: examUni, Kind: kind, Source: "ONLINE",
			Status: status, OldTotal: score,
		}))
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	if kind == "OBJECTION" && professor != nil {
		s.deliverObjectionToProfessor(ctx, user, student, *professor, id, offeringID,
			examTitle, &examID, firstNonNil(examUniID, examUni, user.UniversityID), reason)
	}
	return id, nil
}

// firstNonNil picks the first set university id (exam ?? professor ?? user).
func firstNonNil(ids ...*int64) *int64 {
	for _, id := range ids {
		if id != nil {
			return id
		}
	}
	return nil
}

// deliverObjectionToProfessor: رساندن اعتراض به استاد — اعلان چندکاناله
// (با ترجیح examEvents) + پیام مستقیم در مرکز پیام؛ شکست هیچ‌کدام ثبت
// اعتراض را باطل نمی‌کند. examTitle/examID nil ⇒ آفلاین.
func (s *Service) deliverObjectionToProfessor(ctx context.Context, user *session.User, student *Student, professorStaffID, caseID, offeringID int64, examTitle string, examID *int64, universityID *int64, reason string) {
	var profUserID int64
	var profUni *int64
	if err := s.Pool.QueryRow(ctx, `select "userId", "universityId" from staff where id = $1`,
		professorStaffID).Scan(&profUserID, &profUni); err != nil || profUserID <= 0 {
		return
	}
	courseTitle := s.courseTitleOfOffering(ctx, offeringID)
	vars := examnotify.ObjectionToProfessorVars{
		Course: courseTitle, Exam: examTitle,
		Student:    examnotify.StudentLabel(user.Name, student.StudentCode),
		CaseID:     caseID,
		ReviewsURL: s.examSystemURL(ctx, "/admin/exam-reviews"),
	}
	if examID != nil {
		vars.GradingURL = s.examSystemURL(ctx, "/admin/online-exams/"+itoa64(*examID)+"/grading")
	}
	s.notifyExamEvent(ctx, profUserID, "EXAM_OBJECTION_RECEIVED", examnotify.ObjectionToProfessorText(vars))
	s.sendObjectionInboxMessage(ctx, user.ID, profUserID,
		firstNonNil(universityID, profUni, user.UniversityID),
		"اعتراض به نمره — درس «"+courseTitle+"» — "+vars.Student,
		examnotify.ObjectionToProfessorInboxBody(vars, reason))
}

// CreateOfflineReviewRequest handles both kinds for offline enrollments.
func (s *Service) CreateOfflineReviewRequest(ctx context.Context, user *session.User, kind string, enrollmentID int64, reason string) (int64, error) {
	if kind != "OBJECTION" && kind != "REVIEW" {
		return 0, errors.New("نوع درخواست نامعتبر است.")
	}
	reason, err := validateReason(reason)
	if err != nil {
		return 0, err
	}
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return 0, err
	}
	var offeringID, termID int64
	var gradeValue *float64
	var samaCode *string
	var enrollStatus string
	var enrollUni *int64
	err = s.Pool.QueryRow(ctx, `
		select en."offeringId", o."termId", en."gradeValue"::float8, en."samaGradeStatusCode",
		       coalesce(en.status,''), en."universityId"
		  from enrollments en join course_offerings o on o.id = en."offeringId"
		 where en.id=$1 and en."studentId"=$2`, enrollmentID, student.ID).
		Scan(&offeringID, &termID, &gradeValue, &samaCode, &enrollStatus, &enrollUni)
	if err != nil {
		return 0, errors.New("ثبت‌نام پیدا نشد.")
	}
	if gradeValue == nil {
		return 0, errors.New("نمره‌ای برای این درس ثبت نشده است.")
	}
	if enrollStatus == "EQUIV_PASSED" ||
		(samaCode != nil && inList([]string{"3", "16", "17", "32"}, *samaCode)) {
		return 0, errors.New("این نمره به‌صورت معادل‌سازی/انتقالی (میهمانی) ثبت شده و برگهٔ آن در دانشگاه میزبان است؛ بازبینی با همان دانشگاه انجام می‌شود.")
	}
	var dup bool
	_ = s.Pool.QueryRow(ctx, `select exists(select 1 from online_exam_review_requests
		where "enrollmentId"=$1 and kind=$2 and source='OFFLINE')`, enrollmentID, kind).Scan(&dup)
	if dup {
		return 0, errors.New("برای این درس قبلاً درخواست ثبت شده است.")
	}
	finalized := s.gradesFinalized(ctx, offeringID, enrollmentID)
	if kind == "OBJECTION" && finalized {
		return 0, errors.New("نمرات نهایی شده‌اند؛ مسیر بازبینی رسمی را استفاده کنید.")
	}
	if kind == "REVIEW" {
		if !finalized {
			return 0, errors.New("بازبینی رسمی پس از نهایی‌شدن نمرات ممکن است.")
		}
		if ok, reason := s.reviewWindowOpen(ctx, student.ID, termID); !ok {
			return 0, errors.New(reason)
		}
	}
	professor, head := s.offeringProfessorAndHead(ctx, offeringID)
	if kind == "OBJECTION" && professor == nil {
		return 0, errors.New("استاد این درس یافت نشد؛ با کارشناس آموزش تماس بگیرید.")
	}
	status := "OBJECTION_PENDING"
	var headID *int64
	if kind == "REVIEW" {
		status = "PENDING_HEAD"
		headID = head
	}
	var id int64
	var offUni *int64
	_ = s.Pool.QueryRow(ctx, `select "universityId" from course_offerings where id=$1`, offeringID).Scan(&offUni)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	err = tx.QueryRow(ctx, `insert into online_exam_review_requests
		(kind, status, source, "enrollmentId", "studentId",
		 "professorStaffId", "headStaffId", "reasonText", "oldTotal", "universityId")
		values ($1,$2,'OFFLINE',$3,$4,$5,$6,$7,$8,$9) returning id`,
		kind, status, enrollmentID, student.ID, professor, headID, reason, gradeValue, offUni).Scan(&id)
	if err != nil {
		return 0, err
	}
	auditTx(ctx, tx, &user.ID, objectionaudit.Create, objectionaudit.EntityReviewRequest, id,
		objectionaudit.BuildDetails(objectionaudit.Input{
			RequestID: &id, UniversityID: offUni, Kind: kind, Source: "OFFLINE",
			Status: status, OldTotal: gradeValue,
		}))
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	if kind == "OBJECTION" && professor != nil {
		s.deliverObjectionToProfessor(ctx, user, student, *professor, id, offeringID,
			"", nil, firstNonNil(enrollUni, offUni, user.UniversityID), reason)
	}
	return id, nil
}

// reviewWindowOpen delegates to the faithful review-window port.
func (s *Service) reviewWindowOpen(ctx context.Context, studentID, termID int64) (bool, string) {
	info := SheetReviewWindow(ctx, s.Pool, s.Settings, studentID, termID)
	if info.OK {
		return true, ""
	}
	if info.Reason != nil {
		return false, *info.Reason
	}
	return false, sheetReviewWindowReason
}

// ── Staff actions ──

func (s *Service) AnswerObjection(ctx context.Context, user *session.User, id int64, reply string) error {
	vis, err := s.reviewVisibility(ctx, user, id)
	if err != nil {
		return err
	}
	if vis["status"] != "OBJECTION_PENDING" {
		return errors.New("این اعتراض در انتظار پاسخ نیست.")
	}
	if !vis["isProfessor"].(bool) && !vis["privileged"].(bool) {
		return errors.New("دسترسی مجاز نیست.")
	}
	reply = strings.TrimSpace(reply)
	if n := len([]rune(reply)); n < 5 || n > 4000 {
		return errors.New("پاسخ استاد باید بین ۵ تا ۴۰۰۰ نویسه باشد.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update online_exam_review_requests
		set status='OBJECTION_ANSWERED', "professorReply"=$2, "professorReplyAt"=now(), "updatedAt"=now()
		where id=$1`, id, reply); err != nil {
		return err
	}
	details := objectionDetails(id, vis, "OBJECTION_ANSWERED")
	hasReply := true
	details.HasReply = &hasReply
	auditTx(ctx, tx, &user.ID, objectionaudit.Answer, objectionaudit.EntityReviewRequest, id,
		objectionaudit.BuildDetails(details))
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	s.deliverObjectionAnswered(ctx, user, id, vis, reply)
	return nil
}

// deliverObjectionAnswered: پاسخ استاد → دانشجو (اعلان چندکاناله با ترجیح
// examEvents + پیام مرکز پیام)؛ شکست آن ثبت پاسخ را باطل نمی‌کند.
func (s *Service) deliverObjectionAnswered(ctx context.Context, user *session.User, requestID int64, vis map[string]any, reply string) {
	studentID := vis["studentId"].(int64)
	var stuUserID int64
	var stuName, stuCode string
	if err := s.Pool.QueryRow(ctx, `
		select st."userId", coalesce(trim(u."firstName" || ' ' || u."lastName"),''), coalesce(st."studentCode",'')
		  from students st join users u on u.id = st."userId"
		 where st.id = $1`, studentID).Scan(&stuUserID, &stuName, &stuCode); err != nil || stuUserID <= 0 {
		return
	}
	offeringID := vis["offeringId"].(int64)
	courseTitle := s.courseTitleOfOffering(ctx, offeringID)
	examTitle := ""
	if attemptID := vis["attemptId"].(*int64); attemptID != nil {
		_ = s.Pool.QueryRow(ctx, `
			select e.title from online_exam_attempts a
			  join online_exam_defs e on e.id = a."examId"
			 where a.id = $1`, *attemptID).Scan(&examTitle)
	}
	pagePath := "/student/transcript"
	if vis["source"].(string) == "ONLINE" {
		pagePath = "/student/online-exams"
	}
	name := stuName
	if name == "" {
		name = user.Name
	}
	vars := examnotify.ObjectionAnsweredVars{
		Course: courseTitle, Exam: examTitle,
		Student: examnotify.StudentLabel(name, stuCode),
		CaseID:  requestID, Reply: reply,
		PageURL: s.examSystemURL(ctx, pagePath),
	}
	s.notifyExamEvent(ctx, stuUserID, "EXAM_OBJECTION_ANSWERED", examnotify.ObjectionAnsweredText(vars))
	s.sendObjectionInboxMessage(ctx, user.ID, stuUserID,
		firstNonNil(vis["universityId"].(*int64), user.UniversityID),
		"پاسخ استاد به اعتراض به نمره — درس «"+courseTitle+"» — "+vars.Student,
		examnotify.ObjectionAnsweredInboxBody(vars))
}

func (s *Service) AssignReview(ctx context.Context, user *session.User, id, staffID int64) error {
	vis, err := s.reviewVisibility(ctx, user, id)
	if err != nil {
		return err
	}
	if vis["status"] != "PENDING_HEAD" {
		return errors.New("این درخواست نزد مدیر گروه نیست.")
	}
	if !vis["isHead"].(bool) && !vis["privileged"].(bool) {
		return errors.New("دسترسی مجاز نیست.")
	}
	if prof := vis["professorStaffId"].(*int64); prof != nil && *prof == staffID {
		return errors.New("مصحح دوم نمی‌تواند استاد اصلی درس باشد.")
	}
	var offeringUni, staffUni *int64
	_ = s.Pool.QueryRow(ctx, `select "universityId" from course_offerings where id=$1`, vis["offeringId"]).Scan(&offeringUni)
	err = s.Pool.QueryRow(ctx, `select "universityId" from staff where id=$1`, staffID).Scan(&staffUni)
	if err != nil {
		return errors.New("استاد انتخاب‌شده پیدا نشد.")
	}
	if offeringUni != nil && staffUni != nil && *offeringUni != *staffUni {
		return errors.New("مصحح دوم باید از همان دانشگاه باشد.")
	}
	payHours := 2.0
	if s.Settings != nil {
		payHours = s.Settings.GetNumber(ctx, "EXAM_REVIEW_GRADER_PAY_HOURS", 2)
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update online_exam_review_requests
		set status='ASSIGNED', "assignedStaffId"=$2, "assignedAt"=now(),
		    "graderPayHours"=$3, "updatedAt"=now()
		where id=$1`, id, staffID, payHours); err != nil {
		return err
	}
	details := objectionDetails(id, vis, "ASSIGNED")
	details.Decision = "ASSIGN_GRADER"
	details.GraderPayHours = &payHours
	auditTx(ctx, tx, &user.ID, objectionaudit.AssignGrader, objectionaudit.EntityReviewRequest, id,
		objectionaudit.BuildDetails(details))
	return tx.Commit(ctx)
}

func (s *Service) RejectReview(ctx context.Context, user *session.User, id int64, note string) error {
	vis, err := s.reviewVisibility(ctx, user, id)
	if err != nil {
		return err
	}
	status := vis["status"].(string)
	if status != "PENDING_HEAD" && status != "ASSIGNED" {
		return errors.New("این درخواست در مرحلهٔ قابل رد نیست.")
	}
	if !vis["isHead"].(bool) && !vis["privileged"].(bool) {
		return errors.New("دسترسی مجاز نیست.")
	}
	note = strings.TrimSpace(note)
	if len([]rune(note)) < 3 {
		return errors.New("دلیل رد درخواست را بنویسید (حداقل ۳ نویسه).")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update online_exam_review_requests
		set status='REJECTED', "councilNote"=$2, "resolvedAt"=now(), "updatedAt"=now() where id=$1`, id, note); err != nil {
		return err
	}
	details := objectionDetails(id, vis, "REJECTED")
	details.Decision = "REJECT"
	auditTx(ctx, tx, &user.ID, objectionaudit.Reject, objectionaudit.EntityReviewRequest, id,
		objectionaudit.BuildDetails(details))
	return tx.Commit(ctx)
}

func (s *Service) RegradeReview(ctx context.Context, user *session.User, id int64, proposed float64, note string) error {
	vis, err := s.reviewVisibility(ctx, user, id)
	if err != nil {
		return err
	}
	if vis["status"] != "ASSIGNED" || !vis["isAssigned"].(bool) {
		return errors.New("این درخواست نزد شما نیست.")
	}
	note = strings.TrimSpace(note)
	if len([]rune(note)) < 3 {
		return errors.New("یادداشت بازتصحیح را بنویسید (حداقل ۳ نویسه).")
	}
	max := 20.0
	if attemptID := vis["attemptId"].(*int64); attemptID != nil {
		var attemptMax *float64
		_ = s.Pool.QueryRow(ctx, `select "maxScore"::float8 from online_exam_attempts where id=$1`, *attemptID).Scan(&attemptMax)
		if attemptMax != nil {
			max = *attemptMax
		}
	}
	if math.IsNaN(proposed) || proposed < 0 || proposed > max {
		return errors.New("نمرهٔ پیشنهادی خارج از بازهٔ مجاز است.")
	}
	original := vis["originalScore"].(*float64)
	newStatus := "COUNCIL"
	if original != nil && math.Abs(proposed-*original) < 0.005 {
		newStatus = "NO_CHANGE"
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update online_exam_review_requests
		set status=$2, "proposedTotal"=$3, "regradeNote"=$4, "regradedAt"=now(), "updatedAt"=now() where id=$1`,
		id, newStatus, proposed, note); err != nil {
		return err
	}
	details := objectionDetails(id, vis, newStatus)
	details.ProposedTotal = &proposed
	details.Decision = "NO_CHANGE"
	if newStatus == "COUNCIL" {
		details.Decision = "PROPOSE_CHANGE"
	}
	auditTx(ctx, tx, &user.ID, objectionaudit.Regrade, objectionaudit.EntityReviewRequest, id,
		objectionaudit.BuildDetails(details))
	return tx.Commit(ctx)
}

func (s *Service) CouncilDecision(ctx context.Context, user *session.User, id int64, decision, note string) error {
	vis, err := s.reviewVisibility(ctx, user, id)
	if err != nil {
		return err
	}
	if vis["status"] != "COUNCIL" {
		return errors.New("این درخواست در انتظار شورا نیست.")
	}
	if !vis["privileged"].(bool) {
		return errors.New("تصمیم شورا فقط توسط آموزش ثبت می‌شود.")
	}
	if decision != "APPLY_CHANGE" && decision != "KEEP_ORIGINAL" {
		return errors.New("تصمیم شورا نامعتبر است.")
	}
	note = strings.TrimSpace(note)
	if len([]rune(note)) < 3 {
		return errors.New("یادداشت شورا را بنویسید (حداقل ۳ نویسه).")
	}
	proposed := vis["proposedScore"].(*float64)
	original := vis["originalScore"].(*float64)
	final := original
	if decision == "APPLY_CHANGE" {
		final = proposed
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if decision == "APPLY_CHANGE" && final != nil {
		if attemptID := vis["attemptId"].(*int64); attemptID != nil {
			var maxScore *float64
			_ = tx.QueryRow(ctx, `select "maxScore"::float8 from online_exam_attempts where id=$1`, *attemptID).Scan(&maxScore)
			var pct any
			if maxScore != nil && *maxScore > 0 {
				pct = round2(*final / *maxScore * 100)
			}
			if _, err := tx.Exec(ctx, `update online_exam_attempts set score=$2, percentage=$3 where id=$1`,
				*attemptID, *final, pct); err != nil {
				return err
			}
		} else if enrollmentID := vis["enrollmentId"].(*int64); enrollmentID != nil {
			if _, err := tx.Exec(ctx, `update enrollments set "gradeValue"=$2 where id=$1`,
				*enrollmentID, *final); err != nil {
				return err
			}
			// grade-change history is recorded in the audit chain below
		}
	}
	if _, err := tx.Exec(ctx, `update online_exam_review_requests
		set status='RESOLVED', "councilDecision"=$2, "councilNote"=$3,
		    "councilDecidedAt"=now(), "resolvedAt"=now(), "updatedAt"=now() where id=$1`,
		id, decision, note); err != nil {
		return err
	}
	details := objectionDetails(id, vis, "RESOLVED")
	details.ProposedTotal = proposed
	details.Decision = decision
	// Next: gradeChanged is set when the proposed grade is actually applied
	// (online attempt or offline enrollment), regardless of equality.
	gradeChanged := decision == "APPLY_CHANGE" && final != nil &&
		(vis["attemptId"].(*int64) != nil || vis["enrollmentId"].(*int64) != nil)
	details.GradeChanged = &gradeChanged
	auditTx(ctx, tx, &user.ID, objectionaudit.CouncilDecision, objectionaudit.EntityReviewRequest, id,
		objectionaudit.BuildDetails(details))
	return tx.Commit(ctx)
}

// ── Review window grants (admin) ──

type WindowGrant struct {
	ID          int64     `json:"id"`
	StudentID   int64     `json:"studentId"`
	StudentCode string    `json:"studentCode"`
	StudentName string    `json:"studentName"`
	ValidUntil  time.Time `json:"validUntil"`
	Note        *string   `json:"note"`
	CreatedAt   time.Time `json:"createdAt"`
}

func (s *Service) ListWindowGrants(ctx context.Context, user *session.User, cookie string) ([]WindowGrant, error) {
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	rows, err := s.Pool.Query(ctx, `
		select g.id, g."studentId", coalesce(st."studentCode",''), coalesce(trim(u."firstName" || ' ' || u."lastName"),''),
		       g."validUntil", g.note, g."createdAt"
		  from review_window_grants g
		  join students st on st.id = g."studentId"
		  join users u on u.id = st."userId"
		 where ($1::int is null or g."universityId" = $1 or g."universityId" is null)
		   and g."validUntil" > now()
		 order by g."validUntil" desc limit 200`, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WindowGrant{}
	for rows.Next() {
		var g WindowGrant
		if rows.Scan(&g.ID, &g.StudentID, &g.StudentCode, &g.StudentName,
			&g.ValidUntil, &g.Note, &g.CreatedAt) == nil {
			out = append(out, g)
		}
	}
	return out, rows.Err()
}

func (s *Service) OpenWindowGrant(ctx context.Context, user *session.User, cookie, studentCode string, days int, note string) (int64, error) {
	studentCode = strings.TrimSpace(studentCode)
	if studentCode == "" {
		return 0, errors.New("شمارهٔ دانشجویی را وارد کنید.")
	}
	if days < 1 {
		days = 30
	}
	if days > 365 {
		days = 365
	}
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	var studentID int64
	err := s.Pool.QueryRow(ctx, `select id from students where "studentCode"=$1
		and ($2::int is null or "universityId"=$2 or "universityId" is null) limit 1`,
		studentCode, uniID).Scan(&studentID)
	if err != nil {
		return 0, errors.New("دانشجو با این شماره پیدا نشد.")
	}
	var id int64
	err = s.Pool.QueryRow(ctx, `insert into review_window_grants
		("universityId","studentId","validUntil",note,"grantedByUserId")
		values ($1,$2, now() + ($3::int * interval '1 day'), $4, $5) returning id`,
		uniID, studentID, days, nullableStr(strings.TrimSpace(note)), user.ID).Scan(&id)
	if err != nil {
		return 0, err
	}
	s.audit(ctx, &user.ID, "REVIEW_WINDOW_OPEN", "review_window_grants", id,
		map[string]any{"studentId": studentID, "days": days})
	return id, nil
}

func (s *Service) RevokeWindowGrant(ctx context.Context, user *session.User, id int64) error {
	tag, err := s.Pool.Exec(ctx, `update review_window_grants set "validUntil"=now() where id=$1`, id)
	if err != nil || tag.RowsAffected() == 0 {
		return errors.New("مجوز پیدا نشد.")
	}
	s.audit(ctx, &user.ID, "REVIEW_WINDOW_REVOKE", "review_window_grants", id, map[string]any{})
	return nil
}

// DashboardShow: ONLINE_EXAM_DASHBOARD_SHOW setting (default on).
func (s *Service) DashboardShow(ctx context.Context) bool {
	if s.Settings == nil {
		return true
	}
	v, err := s.Settings.Get(ctx, "ONLINE_EXAM_DASHBOARD_SHOW")
	if err != nil {
		return true
	}
	return strings.TrimSpace(v) != "0"
}

var _ = json.RawMessage{}
