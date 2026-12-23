// ═══ Live monitor + proctor actions + monitor report
// (port of online-exam-proctor.ts monitor/actions and monitor-report server) ═══
package onlineexam

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"

	"backend-go/internal/session"
)

type MonitorRow struct {
	StudentID       int64      `json:"studentId"`
	StudentCode     string     `json:"studentCode"`
	StudentName     string     `json:"studentName"`
	AttemptID       *int64     `json:"attemptId"`
	Status          string     `json:"status"`
	AttemptNo       int        `json:"attemptNo"`
	Answered        int        `json:"answered"`
	Total           int        `json:"total"`
	Integrity       int        `json:"integrity"`
	HardEvents      int        `json:"hardEvents"`
	SebMismatches   int        `json:"sebMismatches"`
	WebcamShots     int        `json:"webcamShots"`
	WebcamConsent   bool       `json:"webcamConsent"`
	ExtendedMinutes int        `json:"extendedMinutes"`
	Score           *float64   `json:"score"`
	Percentage      *float64   `json:"percentage"`
	StartedAt       *time.Time `json:"startedAt"`
	ExpiresAt       *time.Time `json:"expiresAt"`
	LastHeartbeatAt *time.Time `json:"lastHeartbeatAt"`
	Online          bool       `json:"online"`
	LastEventType   *string    `json:"lastEventType"`
	LastEventAt     *time.Time `json:"lastEventAt"`
}

type Incident struct {
	ID          int64      `json:"id"`
	AttemptID   int64      `json:"attemptId"`
	StudentCode string     `json:"studentCode"`
	StudentName string     `json:"studentName"`
	Type        string     `json:"type"`
	Description *string    `json:"description"`
	Status      string     `json:"status"`
	Resolution  *string    `json:"resolution"`
	CreatedAt   time.Time  `json:"createdAt"`
	ResolvedAt  *time.Time `json:"resolvedAt"`
}

type MonitorPayload struct {
	Exam struct {
		ID              int64  `json:"id"`
		Title           string `json:"title"`
		Status          string `json:"status"`
		LockdownLevel   string `json:"lockdownLevel"`
		WebcamRequired  bool   `json:"webcamRequired"`
		DurationMinutes int    `json:"durationMinutes"`
	} `json:"exam"`
	Rows      []MonitorRow `json:"rows"`
	Incidents []Incident   `json:"incidents"`
	Summary   struct {
		Enrolled   int `json:"enrolled"`
		NotStarted int `json:"notStarted"`
		InProgress int `json:"inProgress"`
		Submitted  int `json:"submitted"`
		Voided     int `json:"voided"`
		Online     int `json:"online"`
	} `json:"summary"`
	ServerNow time.Time `json:"serverNow"`
}

func (s *Service) MonitorData(ctx context.Context, user *session.User, examID int64) (*MonitorPayload, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, err
	}
	p := &MonitorPayload{Rows: []MonitorRow{}, Incidents: []Incident{}, ServerNow: time.Now()}
	p.Exam.ID, p.Exam.Title, p.Exam.Status = e.ID, e.Title, e.Status
	p.Exam.LockdownLevel, p.Exam.WebcamRequired, p.Exam.DurationMinutes =
		e.LockdownLevel, e.WebcamRequired, e.DurationMinutes

	rows, err := s.Pool.Query(ctx, `
		select st.id, coalesce(st."studentCode",''), coalesce(u.name,''),
		       a.id, coalesce(a.status,'NOT_STARTED'), coalesce(a."attemptNo",0),
		       (select count(*) from online_exam_attempt_questions q
		         where q."attemptId" = a.id and q."answerJson" is not null)::int,
		       (select count(*) from online_exam_attempt_questions q
		         where q."attemptId" = a.id)::int,
		       coalesce(a."integrityScore",100),
		       (select count(*) from online_exam_events ev
		         where ev."attemptId" = a.id and ev.severity = 'HIGH')::int,
		       coalesce(a."sebMismatchCount",0),
		       (select count(*) from online_exam_webcam_shots w
		         where w."attemptId" = a.id and w."deletedAt" is null)::int,
		       a."webcamConsentAt", coalesce(a."extendedMinutes",0),
		       a.score::float8, a.percentage::float8, a."startedAt", a."expiresAt", a."lastHeartbeatAt",
		       (select ev.type from online_exam_events ev
		         where ev."attemptId" = a.id order by ev.id desc limit 1),
		       (select ev."createdAt" from online_exam_events ev
		         where ev."attemptId" = a.id order by ev.id desc limit 1)
		  from enrollments en
		  join online_exam_offerings eo on eo."offeringId" = en."offeringId" and eo."examId" = $1
		  join students st on st.id = en."studentId"
		  join users u on u.id = st."userId"
		  left join lateral (
		    select * from online_exam_attempts a2
		     where a2."examId" = $1 and a2."studentId" = st.id
		     order by a2.id desc limit 1
		  ) a on true
		 order by st."studentCode", st.id
		 limit 1000`, examID)
	if err != nil {
		return nil, err
	}
	seen := map[int64]bool{}
	now := time.Now()
	for rows.Next() {
		var r MonitorRow
		var consentAt *time.Time
		if rows.Scan(&r.StudentID, &r.StudentCode, &r.StudentName, &r.AttemptID, &r.Status,
			&r.AttemptNo, &r.Answered, &r.Total, &r.Integrity, &r.HardEvents, &r.SebMismatches,
			&r.WebcamShots, &consentAt, &r.ExtendedMinutes, &r.Score, &r.Percentage,
			&r.StartedAt, &r.ExpiresAt, &r.LastHeartbeatAt, &r.LastEventType, &r.LastEventAt) != nil {
			continue
		}
		if seen[r.StudentID] {
			continue
		}
		seen[r.StudentID] = true
		r.WebcamConsent = consentAt != nil
		r.Online = r.Status == "IN_PROGRESS" && r.LastHeartbeatAt != nil &&
			now.Sub(*r.LastHeartbeatAt) < 60*time.Second
		p.Rows = append(p.Rows, r)
		p.Summary.Enrolled++
		switch r.Status {
		case "NOT_STARTED":
			p.Summary.NotStarted++
		case "IN_PROGRESS":
			p.Summary.InProgress++
		case "VOIDED":
			p.Summary.Voided++
		default:
			p.Summary.Submitted++
		}
		if r.Online {
			p.Summary.Online++
		}
	}
	rows.Close()

	irows, err := s.Pool.Query(ctx, `
		select i.id, i."attemptId", coalesce(st."studentCode",''), coalesce(u.name,''),
		       i.type, i.description, i.status, i.resolution, i."createdAt", i."resolvedAt"
		  from online_exam_incidents i
		  join online_exam_attempts a on a.id = i."attemptId"
		  join students st on st.id = a."studentId"
		  join users u on u.id = st."userId"
		 where i."examId" = $1
		 order by i.id desc limit 100`, examID)
	if err == nil {
		for irows.Next() {
			var in Incident
			if irows.Scan(&in.ID, &in.AttemptID, &in.StudentCode, &in.StudentName, &in.Type,
				&in.Description, &in.Status, &in.Resolution, &in.CreatedAt, &in.ResolvedAt) == nil {
				p.Incidents = append(p.Incidents, in)
			}
		}
		irows.Close()
	}
	return p, nil
}

type WebcamShotView struct {
	ID        int64      `json:"id"`
	At        time.Time  `json:"at"`
	URL       string     `json:"url,omitempty"`
	Mime      string     `json:"mime"`
	Bytes     int        `json:"bytes"`
	Trigger   string     `json:"trigger"`
	DeletedAt *time.Time `json:"deletedAt"`
}

func (s *Service) WebcamShots(ctx context.Context, user *session.User, examID, attemptID int64) ([]WebcamShotView, error) {
	if _, err := s.LoadExamForUser(ctx, user, examID); err != nil {
		return nil, err
	}
	rows, err := s.Pool.Query(ctx, `
		select w.id, w.at, w."objectKey", w.mime, w.bytes, w.trigger, w."deletedAt"
		  from online_exam_webcam_shots w
		  join online_exam_attempts a on a.id = w."attemptId"
		 where w."attemptId"=$1 and a."examId"=$2
		 order by w.at desc limit 200`, attemptID, examID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WebcamShotView{}
	for rows.Next() {
		var v WebcamShotView
		var key string
		if rows.Scan(&v.ID, &v.At, &key, &v.Mime, &v.Bytes, &v.Trigger, &v.DeletedAt) != nil {
			continue
		}
		if v.DeletedAt == nil && s.Archive != nil {
			if url, err := s.Archive.PresignedGet(ctx, key, 600*time.Second); err == nil {
				v.URL = url
			}
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// ── Proctor actions ──

type ProctorAction struct {
	Action      string  `json:"action"`
	AttemptID   int64   `json:"attemptId"`
	Minutes     float64 `json:"minutes"`
	Reason      string  `json:"reason"`
	Type        string  `json:"type"`
	Description string  `json:"description"`
	IncidentID  int64   `json:"incidentId"`
	Resolution  string  `json:"resolution"`
	Status      string  `json:"status"`
}

type ProctorActionResult struct {
	OK            bool   `json:"ok"`
	QuitPassword  string `json:"quitPassword,omitempty"`
	Extended      int    `json:"extended,omitempty"`
	AttemptStatus string `json:"attemptStatus,omitempty"`
}

func (s *Service) ProctorAction(ctx context.Context, user *session.User, examID int64, in ProctorAction) (*ProctorActionResult, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, err
	}
	attemptOfExam := func() (status string, err error) {
		err = s.Pool.QueryRow(ctx, `select status from online_exam_attempts where id=$1 and "examId"=$2`,
			in.AttemptID, examID).Scan(&status)
		if err != nil {
			return "", errors.New("تلاش پیدا نشد.")
		}
		return status, nil
	}
	event := func(attemptID int64, typ string, payload map[string]any) {
		raw, _ := json.Marshal(payload)
		_, _ = s.Pool.Exec(ctx, `insert into online_exam_events ("attemptId",type,severity,"payloadJson")
			values ($1,$2,$3,$4::jsonb)`, attemptID, typ, SeverityFor(typ), string(raw))
	}

	switch in.Action {
	case "VOID":
		status, err := attemptOfExam()
		if err != nil {
			return nil, err
		}
		if status == "VOIDED" || status == "PUBLISHED" {
			return nil, errors.New("این تلاش قابل ابطال نیست.")
		}
		reason := strings.TrimSpace(in.Reason)
		if len([]rune(reason)) < 3 {
			return nil, errors.New("دلیل ابطال را بنویسید (حداقل ۳ نویسه).")
		}
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return nil, err
		}
		defer tx.Rollback(ctx)
		if _, err := tx.Exec(ctx, `update online_exam_attempts set status='VOIDED',
			"voidReason"=$3, "voidedByUserId"=$4, "voidedAt"=now()
			where id=$1 and "examId"=$2`, in.AttemptID, examID, reason, user.ID); err != nil {
			return nil, err
		}
		auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_VOID", "online_exam_attempts", in.AttemptID,
			map[string]any{"examId": examID, "reason": reason})
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		event(in.AttemptID, "PROCTOR_VOID", map[string]any{"reason": reason})
		return &ProctorActionResult{OK: true, AttemptStatus: "VOIDED"}, nil

	case "EXTEND":
		status, err := attemptOfExam()
		if err != nil {
			return nil, err
		}
		if status != "IN_PROGRESS" {
			return nil, errors.New("این تلاش در حال اجرا نیست.")
		}
		minutes := int(math.Round(in.Minutes))
		if minutes < 1 || minutes > 120 {
			return nil, errors.New("تمدید باید بین ۱ تا ۱۲۰ دقیقه باشد.")
		}
		if _, err := s.Pool.Exec(ctx, `update online_exam_attempts
			set "expiresAt" = "expiresAt" + ($3::int * interval '1 minute'),
			    "extendedMinutes" = "extendedMinutes" + $3
			where id=$1 and "examId"=$2 and status='IN_PROGRESS'`, in.AttemptID, examID, minutes); err != nil {
			return nil, err
		}
		event(in.AttemptID, "TIME_EXTENDED", map[string]any{"minutes": minutes})
		s.audit(ctx, &user.ID, "ONLINE_EXAM_EXTEND", "online_exam_attempts", in.AttemptID,
			map[string]any{"examId": examID, "minutes": minutes})
		return &ProctorActionResult{OK: true, Extended: 1}, nil

	case "EXTEND_ALL":
		minutes := int(math.Round(in.Minutes))
		if minutes < 1 || minutes > 120 {
			return nil, errors.New("تمدید باید بین ۱ تا ۱۲۰ دقیقه باشد.")
		}
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return nil, err
		}
		defer tx.Rollback(ctx)
		if _, err := tx.Exec(ctx, `update online_exam_defs
			set "endAt" = greatest(coalesce("endAt", now()), now()) + ($2::int * interval '1 minute'),
			    "updatedAt" = now()
			where id=$1`, examID, minutes); err != nil {
			return nil, err
		}
		tag, err := tx.Exec(ctx, `update online_exam_attempts
			set "expiresAt" = "expiresAt" + ($2::int * interval '1 minute'),
			    "extendedMinutes" = "extendedMinutes" + $2
			where "examId"=$1 and status='IN_PROGRESS'`, examID, minutes)
		if err != nil {
			return nil, err
		}
		extended := int(tag.RowsAffected())
		auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_EXTEND_ALL", "online_exam_defs", examID,
			map[string]any{"minutes": minutes, "attempts": extended})
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ProctorActionResult{OK: true, Extended: extended}, nil

	case "FORCE_SUBMIT":
		if _, err := attemptOfExam(); err != nil {
			return nil, err
		}
		res, err := s.ForceSubmitAsProctor(ctx, in.AttemptID, user.ID)
		if err != nil {
			return nil, err
		}
		return &ProctorActionResult{OK: true, AttemptStatus: res.Status}, nil

	case "INCIDENT":
		if _, err := attemptOfExam(); err != nil {
			return nil, err
		}
		typ := strings.TrimSpace(in.Type)
		if typ == "" || len([]rune(typ)) > 40 {
			return nil, errors.New("نوع تخلف را مشخص کنید (حداکثر ۴۰ نویسه).")
		}
		desc := strings.TrimSpace(in.Description)
		if len([]rune(desc)) > 2000 {
			return nil, errors.New("توضیح تخلف بیش از حد طولانی است.")
		}
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return nil, err
		}
		defer tx.Rollback(ctx)
		var id int64
		if err := tx.QueryRow(ctx, `insert into online_exam_incidents
			("examId","attemptId",type,description,"reportedByUserId",status)
			values ($1,$2,$3,$4,$5,'OPEN') returning id`,
			examID, in.AttemptID, typ, nullableStr(desc), user.ID).Scan(&id); err != nil {
			return nil, err
		}
		auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_INCIDENT", "online_exam_incidents", id,
			map[string]any{"examId": examID, "attemptId": in.AttemptID, "type": typ})
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		event(in.AttemptID, "INCIDENT", map[string]any{"type": typ})
		return &ProctorActionResult{OK: true}, nil

	case "RESOLVE_INCIDENT":
		resolution := strings.TrimSpace(in.Resolution)
		if len([]rune(resolution)) < 3 {
			return nil, errors.New("نتیجهٔ بررسی را بنویسید (حداقل ۳ نویسه).")
		}
		status := in.Status
		if status != "RESOLVED" && status != "DISMISSED" {
			status = "RESOLVED"
		}
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return nil, err
		}
		defer tx.Rollback(ctx)
		tag, err := tx.Exec(ctx, `update online_exam_incidents
			set status=$3, resolution=$4, "resolvedByUserId"=$5, "resolvedAt"=now()
			where id=$1 and "examId"=$2`, in.IncidentID, examID, status, resolution, user.ID)
		if err != nil {
			return nil, err
		}
		if tag.RowsAffected() == 0 {
			return nil, errors.New("گزارش تخلف پیدا نشد.")
		}
		auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_INCIDENT_RESOLVE", "online_exam_incidents", in.IncidentID,
			map[string]any{"examId": examID, "status": status})
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ProctorActionResult{OK: true}, nil

	case "ROTATE_QUIT":
		if e.LockdownLevel != "STRICT" {
			return nil, errors.New("این آزمون قفل سخت ندارد.")
		}
		status, err := attemptOfExam()
		if err != nil {
			return nil, err
		}
		if status != "IN_PROGRESS" {
			return nil, errors.New("این تلاش در حال اجرا نیست.")
		}
		plain := GenerateQuitPassword()
		if _, err := s.Pool.Exec(ctx, `update online_exam_attempts set "sebQuitPasswordHash"=$3
			where id=$1 and "examId"=$2`, in.AttemptID, examID, QuitPasswordHash(plain)); err != nil {
			return nil, err
		}
		s.audit(ctx, &user.ID, "ONLINE_EXAM_ROTATE_QUIT", "online_exam_attempts", in.AttemptID,
			map[string]any{"examId": examID})
		return &ProctorActionResult{OK: true, QuitPassword: plain}, nil
	}
	return nil, errors.New("اقدام مراقب نامعتبر است.")
}

// ── Monitor report (reports list + per-exam report) ──

type MonitorReportExam struct {
	ExamID    int64      `json:"examId"`
	Title     string     `json:"title"`
	Course    string     `json:"course"`
	Status    string     `json:"status"`
	StartAt   *time.Time `json:"startAt"`
	EndAt     *time.Time `json:"endAt"`
	Enrolled  int        `json:"enrolled"`
	Attempted int        `json:"attempted"`
	Absent    int        `json:"absent"`
	Incidents int        `json:"incidents"`
}

func (s *Service) ListMonitorReportExams(ctx context.Context, user *session.User, cookie string) ([]MonitorReportExam, error) {
	exams, err := s.ListExams(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	out := []MonitorReportExam{}
	for _, e := range exams {
		row := MonitorReportExam{
			ExamID: e.ID, Title: e.Title, Course: e.CourseTitle, Status: e.Status,
			StartAt: e.StartAt, EndAt: e.EndAt,
		}
		_ = s.Pool.QueryRow(ctx, `
			select
			  (select count(distinct en."studentId") from enrollments en
			    join online_exam_offerings eo on eo."offeringId"=en."offeringId" and eo."examId"=$1)::int,
			  (select count(distinct a."studentId") from online_exam_attempts a where a."examId"=$1)::int,
			  (select count(*) from online_exam_incidents i where i."examId"=$1)::int`, e.ID).
			Scan(&row.Enrolled, &row.Attempted, &row.Incidents)
		row.Absent = row.Enrolled - row.Attempted
		if row.Absent < 0 {
			row.Absent = 0
		}
		out = append(out, row)
	}
	return out, nil
}

type AttemptIssue struct {
	Code     string `json:"code"`
	Label    string `json:"label"`
	Severity string `json:"severity"`
	Detail   string `json:"detail,omitempty"`
}

type ExamReport struct {
	Exam struct {
		ID      int64      `json:"id"`
		Title   string     `json:"title"`
		Course  string     `json:"course"`
		Status  string     `json:"status"`
		StartAt *time.Time `json:"startAt"`
		EndAt   *time.Time `json:"endAt"`
	} `json:"exam"`
	Summary struct {
		Enrolled      int `json:"enrolled"`
		Attempted     int `json:"attempted"`
		Absent        int `json:"absent"`
		Submitted     int `json:"submitted"`
		Voided        int `json:"voided"`
		Incidents     int `json:"incidents"`
		OpenIncidents int `json:"openIncidents"`
		WithIssues    int `json:"withIssues"`
	} `json:"summary"`
	Rows []ReportRow `json:"rows"`
}

type ReportRow struct {
	StudentCode  string         `json:"studentCode"`
	StudentName  string         `json:"studentName"`
	AttemptID    *int64         `json:"attemptId"`
	Status       string         `json:"status"`
	Integrity    int            `json:"integrity"`
	Score        *float64       `json:"score"`
	Percentage   *float64       `json:"percentage"`
	SubmittedAt  *time.Time     `json:"submittedAt"`
	SubmitReason *string        `json:"submitReason"`
	Issues       []AttemptIssue `json:"issues"`
}

var issueLabels = map[string]string{
	"SEB_MISMATCH":    "عدم تطابق مرورگر امن",
	"DEVICE_CHANGE":   "تغییر دستگاه",
	"MULTI_SESSION":   "نشست هم‌زمان",
	"WEBCAM_DENIED":   "رد وب‌کم",
	"TAB_BLUR":        "خروج از صفحهٔ آزمون",
	"COPY_ATTEMPT":    "تلاش برای کپی",
	"PASTE_ATTEMPT":   "تلاش برای پیست",
	"FULLSCREEN_EXIT": "خروج از تمام‌صفحه",
	"NO_WEBCAM":       "بدون تصویر وب‌کم",
	"VOIDED":          "ابطال‌شده",
	"ABSENT":          "غایب",
	"LOW_INTEGRITY":   "امتیاز یکپارچگی پایین",
	"OPEN_INCIDENT":   "گزارش تخلف باز",
}

func (s *Service) ExamReport(ctx context.Context, user *session.User, examID int64) (*ExamReport, error) {
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, err
	}
	rep := &ExamReport{Rows: []ReportRow{}}
	rep.Exam.ID, rep.Exam.Title, rep.Exam.Status = e.ID, e.Title, e.Status
	rep.Exam.StartAt, rep.Exam.EndAt = e.StartAt, e.EndAt
	_ = s.Pool.QueryRow(ctx, `select c.title from course_offerings o join courses c on c.id=o."courseId"
		where o.id=$1`, e.OfferingID).Scan(&rep.Exam.Course)

	rows, err := s.Pool.Query(ctx, `
		select st.id, coalesce(st."studentCode",''), coalesce(u.name,''),
		       a.id, coalesce(a.status,'NOT_STARTED'), coalesce(a."integrityScore",100),
		       a.score::float8, a.percentage::float8, a."submittedAt", a."submitReason",
		       coalesce(a."sebMismatchCount",0),
		       (select count(*) from online_exam_webcam_shots w
		         where w."attemptId"=a.id and w."deletedAt" is null)::int,
		       (select count(*) from online_exam_incidents i
		         where i."attemptId"=a.id and i.status='OPEN')::int,
		       (select coalesce(jsonb_agg(jsonb_build_object('type',ev.type,'n',ev.n)), '[]'::jsonb)
		          from (select type, count(*)::int as n from online_exam_events
		                 where "attemptId"=a.id and severity in ('HIGH','WARN')
		                 group by type) ev)
		  from enrollments en
		  join online_exam_offerings eo on eo."offeringId"=en."offeringId" and eo."examId"=$1
		  join students st on st.id=en."studentId"
		  join users u on u.id=st."userId"
		  left join lateral (
		    select * from online_exam_attempts a2
		     where a2."examId"=$1 and a2."studentId"=st.id order by a2.id desc limit 1
		  ) a on true
		 order by st."studentCode", st.id limit 1000`, examID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	seen := map[int64]bool{}
	for rows.Next() {
		var studentID int64
		var r ReportRow
		var sebMismatch, webcamShots, openIncidents int
		var evRaw json.RawMessage
		if rows.Scan(&studentID, &r.StudentCode, &r.StudentName, &r.AttemptID, &r.Status,
			&r.Integrity, &r.Score, &r.Percentage, &r.SubmittedAt, &r.SubmitReason,
			&sebMismatch, &webcamShots, &openIncidents, &evRaw) != nil {
			continue
		}
		if seen[studentID] {
			continue
		}
		seen[studentID] = true
		r.Issues = []AttemptIssue{}
		add := func(code, severity, detail string) {
			r.Issues = append(r.Issues, AttemptIssue{Code: code, Label: issueLabels[code], Severity: severity, Detail: detail})
		}
		if r.AttemptID == nil {
			add("ABSENT", "INFO", "")
			rep.Summary.Absent++
		} else {
			rep.Summary.Attempted++
			if r.Status == "VOIDED" {
				add("VOIDED", "HIGH", "")
				rep.Summary.Voided++
			}
			if r.SubmittedAt != nil {
				rep.Summary.Submitted++
			}
			var evs []struct {
				Type string `json:"type"`
				N    int    `json:"n"`
			}
			_ = json.Unmarshal(evRaw, &evs)
			for _, ev := range evs {
				if ev.Type == "SEB_MISMATCH" || ev.Type == "JOIN" || ev.Type == "WEBCAM_CONSENT" {
					continue
				}
				label, ok := issueLabels[ev.Type]
				if !ok {
					label = ev.Type
				}
				r.Issues = append(r.Issues, AttemptIssue{
					Code: ev.Type, Label: label, Severity: SeverityFor(ev.Type),
					Detail: itoa(ev.N) + " بار",
				})
			}
			if sebMismatch > 0 {
				add("SEB_MISMATCH", "WARN", itoa(sebMismatch)+" بار")
			}
			if e.WebcamRequired && webcamShots == 0 && r.Status != "IN_PROGRESS" {
				add("NO_WEBCAM", "WARN", "")
			}
			if r.Integrity < 70 {
				add("LOW_INTEGRITY", "HIGH", itoa(r.Integrity))
			}
			if openIncidents > 0 {
				add("OPEN_INCIDENT", "HIGH", itoa(openIncidents)+" گزارش")
				rep.Summary.OpenIncidents += openIncidents
			}
		}
		rep.Summary.Enrolled++
		if len(r.Issues) > 0 && !(len(r.Issues) == 1 && r.Issues[0].Code == "ABSENT") {
			rep.Summary.WithIssues++
		}
		rep.Rows = append(rep.Rows, r)
	}
	_ = s.Pool.QueryRow(ctx, `select count(*)::int from online_exam_incidents where "examId"=$1`, examID).
		Scan(&rep.Summary.Incidents)
	return rep, rows.Err()
}
