// ═══ Professor gradebook — port of professor/grades ═══
package professor

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"backend-go/internal/examnotify"
	"backend-go/internal/jalali"
	"backend-go/internal/messaging"
	"backend-go/internal/otp"
)

// GradeStudent is a student in the gradebook.
type GradeStudent struct {
	StudentID    int64    `json:"studentId"`
	StudentCode  string   `json:"studentCode"`
	FullName     string   `json:"fullName"`
	EnrollmentID int64    `json:"enrollmentId"`
	OfferingID   int64    `json:"enrollmentOfferingId"`
	EntryYear    int      `json:"entryYear"`
	GradeValue   *float64 `json:"gradeValue"`
	GradeStatus  string   `json:"status"`
	SamaCode     *string  `json:"samaGradeStatusCode"`
	// Grade components (migration 0143); nil = not recorded.
	MidtermScore       *float64 `json:"midtermScore"`
	FinalExamScore     *float64 `json:"finalExamScore"`
	HomeworkScore      *float64 `json:"homeworkScore"`
	ParticipationScore *float64 `json:"participationScore"`
	TheoryProfScore    *float64 `json:"theoryProfScore"`
	LabProfScore       *float64 `json:"labProfScore"`
	PracticalScore     *float64 `json:"practicalScore"`
}

// GradeAppeal is a student appeal.
type GradeAppeal struct {
	ID                   int64    `json:"id"`
	StudentID            int64    `json:"studentId"`
	StudentCode          string   `json:"studentCode"`
	FullName             string   `json:"fullName"`
	CurrentGrade         *float64 `json:"currentGrade"`
	StudentMessage       string   `json:"studentMessage"`
	Status               string   `json:"status"`
	ProfessorReply       *string  `json:"professorReply"`
	NewGrade             *float64 `json:"newGrade"`
	CreatedAt            *string  `json:"createdAt"`
	EnrollmentOfferingID int64    `json:"enrollmentOfferingId"`
}

// Rubric is the default grading scheme.
type Rubric struct {
	Midterm       float64 `json:"midterm"`
	Homework      float64 `json:"homework"`
	Participation float64 `json:"participation"`
	Practical     float64 `json:"practical"`
	FinalExam     float64 `json:"finalExam"`
}

// GradeOffering is an offering in the gradebook.
type GradeOffering struct {
	ID            int64   `json:"id"`
	Code          string  `json:"code"`
	Title         string  `json:"title"`
	GroupNumber   int     `json:"groupNumber"`
	Units         float64 `json:"units"`
	CourseType    string  `json:"courseType"`
	IsCoTaught    bool    `json:"isCoTaught"`
	CoRole        *string `json:"coTaughtRole"`
	CoPartnerName *string `json:"coPartnerName"`
	// Theory/lab weight ratios (0..1) for the grade-minutes sheet; nil when
	// not co-taught. Source: offering_professors.sharePercentage, same
	// definition as upstream coTaughtDetails and serverCoTeach below.
	TheoryWeightRatio  *float64       `json:"theoryWeightRatio"`
	LabWeightRatio     *float64       `json:"labWeightRatio"`
	IsFinalized        bool           `json:"isFinalized"`
	FinalizedAt        *string        `json:"finalizedAt"`
	FinalSignatureHash *string        `json:"finalSignatureHash"`
	GradeDeadline      *string        `json:"gradeDeadline"`
	IsThesis           bool           `json:"isThesis"`
	Rubric             Rubric         `json:"rubric"`
	Students           []GradeStudent `json:"students"`
	Appeals            []GradeAppeal  `json:"appeals"`
}

// coTaughtRatiosFromShares ports the upstream coTaughtDetails ratio
// definition: theory ratio = highest offering_professors.sharePercentage
// (the lead), lab ratio = the remainder, both clamped to 0..1. Fewer than
// two instructors is not co-taught → nil, nil.
func coTaughtRatiosFromShares(shares []float64) (theory, lab *float64) {
	if len(shares) < 2 {
		return nil, nil
	}
	lead := shares[0]
	for _, s := range shares[1:] {
		if s > lead {
			lead = s
		}
	}
	t := math.Max(0, math.Min(1, lead/100))
	l := math.Max(0, math.Min(1, 1-t))
	return &t, &l
}

// GradesResponse is the gradebook response.
type GradesResponse struct {
	Professor ProfessorInfo   `json:"professor"`
	Term      TermInfo        `json:"term"`
	Offerings []GradeOffering `json:"offerings"`
}

// GetGrades ports professor/grades/page.tsx (no demo data).
func (s *Service) GetGrades(ctx context.Context, userID int64, cookie *int64) (*GradesResponse, error) {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil {
		return nil, err
	}
	if st == nil {
		return nil, errNoStaff
	}
	term := s.ResolveTerm(ctx, st.UniversityID, cookie)
	resp := &GradesResponse{Professor: s.professorInfo(ctx, st), Term: term, Offerings: []GradeOffering{}}
	if term.ID == nil {
		return resp, nil
	}

	type offRow struct {
		ID           int64
		Code         string
		Title        string
		Units        float64
		Group        int
		Nature       string
		ProfessorID  *int64
		IsActive     int
		FinalizedAt  *time.Time
		GradesHash   *string
		OfferingType string
	}
	orows, err := s.DB.Pool.Query(ctx, `
		select o.id, c.code, c.title, c.units, coalesce(o."groupNumber",0),
		       coalesce(c."courseNature",''), o."professorId", coalesce(o."isActive",1),
		       o."gradesFinalizedAt", o."gradesHash", coalesce(o."offeringType",'NORMAL')
		  from course_offerings o join courses c on c.id = o."courseId"
		 where o."termId" = $1 and (o."professorId" = $2 or exists (
		       select 1 from offering_professors op where op."offeringId" = o.id and op."staffId" = $2))
		 order by c.title, o."groupNumber"`, *term.ID, st.ID)
	if err != nil {
		return nil, err
	}
	offerings := []offRow{}
	for orows.Next() {
		var o offRow
		if err := orows.Scan(&o.ID, &o.Code, &o.Title, &o.Units, &o.Group, &o.Nature,
			&o.ProfessorID, &o.IsActive, &o.FinalizedAt, &o.GradesHash, &o.OfferingType); err == nil {
			offerings = append(offerings, o)
		}
	}
	orows.Close()
	if len(offerings) == 0 {
		return resp, nil
	}
	offeringIDs := []int64{}
	for _, o := range offerings {
		offeringIDs = append(offeringIDs, o.ID)
	}

	// Co-instructors of the shared course and their role.
	type coRow struct {
		OfferingID int64
		StaffID    int64
		Role       string
		Share      float64
		Name       string
	}
	coRows := []coRow{}
	crows, err := s.DB.Pool.Query(ctx, `
		select op."offeringId", op."staffId", coalesce(op.role,''), coalesce(op."sharePercentage",0),
		       coalesce(u."firstName" || ' ' || u."lastName",'')
		  from offering_professors op
		  join staff st on st.id = op."staffId"
		  join users u on u.id = st."userId"
		 where op."offeringId" = any($1)`, offeringIDs)
	if err == nil {
		for crows.Next() {
			var r coRow
			if err := crows.Scan(&r.OfferingID, &r.StaffID, &r.Role, &r.Share, &r.Name); err == nil {
				coRows = append(coRows, r)
			}
		}
		crows.Close()
	}
	coByOffering := map[int64][]coRow{}
	for _, r := range coRows {
		coByOffering[r.OfferingID] = append(coByOffering[r.OfferingID], r)
	}

	// Students.
	srows, err := s.DB.Pool.Query(ctx, `
		select e.id, e."offeringId", e."studentId", st."studentCode",
		       coalesce(u."firstName" || ' ' || u."lastName",''),
		       st."entryYear", e."gradeValue", coalesce(e."gradeStatus",'PENDING'), e."samaGradeStatusCode",
		       e."midtermScore", e."finalExamScore", e."homeworkScore", e."participationScore",
		       e."theoryProfScore", e."labProfScore", e."practicalScore"
		  from enrollments e
		  join students st on st.id = e."studentId"
		  join users u on u.id = st."userId"
		 where e."offeringId" = any($1) and e.status <> 'DROPPED'
		 order by u."lastName", u."firstName"`, offeringIDs)
	if err != nil {
		return nil, err
	}
	studentsByOffering := map[int64][]GradeStudent{}
	for srows.Next() {
		var gs GradeStudent
		if err := srows.Scan(&gs.EnrollmentID, &gs.OfferingID, &gs.StudentID, &gs.StudentCode,
			&gs.FullName, &gs.EntryYear, &gs.GradeValue, &gs.GradeStatus, &gs.SamaCode,
			&gs.MidtermScore, &gs.FinalExamScore, &gs.HomeworkScore, &gs.ParticipationScore,
			&gs.TheoryProfScore, &gs.LabProfScore, &gs.PracticalScore); err == nil {
			gs.FullName = strings.TrimSpace(gs.FullName)
			studentsByOffering[gs.OfferingID] = append(studentsByOffering[gs.OfferingID], gs)
		}
	}
	srows.Close()

	// Appeals.
	appealsByOffering := map[int64][]GradeAppeal{}
	arows, err := s.DB.Pool.Query(ctx, `
		select a.id, a."enrollmentId", e."studentId", st."studentCode",
		       coalesce(u."firstName" || ' ' || u."lastName",''), e."gradeValue",
		       coalesce(a."studentMessage",''), coalesce(a.status,'OPEN'),
		       a."professorReply", a."newGrade", a."createdAt"::text, e."offeringId"
		  from grade_appeals a
		  join enrollments e on e.id = a."enrollmentId"
		  join students st on st.id = e."studentId"
		  join users u on u.id = st."userId"
		 where e."offeringId" = any($1)
		 order by a.id desc`, offeringIDs)
	if err == nil {
		for arows.Next() {
			var a GradeAppeal
			if err := arows.Scan(&a.ID, new(int64), &a.StudentID, &a.StudentCode, &a.FullName,
				&a.CurrentGrade, &a.StudentMessage, &a.Status, &a.ProfessorReply,
				&a.NewGrade, &a.CreatedAt, &a.EnrollmentOfferingID); err == nil {
				a.FullName = strings.TrimSpace(a.FullName)
				appealsByOffering[a.EnrollmentOfferingID] = append(appealsByOffering[a.EnrollmentOfferingID], a)
			}
		}
		arows.Close()
	}

	for _, o := range offerings {
		coList := coByOffering[o.ID]
		isCo := len(coList) >= 2
		var role *string
		var partner *string
		shares := make([]float64, 0, len(coList))
		for _, r := range coList {
			shares = append(shares, r.Share)
		}
		theoryRatio, labRatio := coTaughtRatiosFromShares(shares)
		if isCo {
			for _, r := range coList {
				if r.StaffID == st.ID {
					v := "THEORY"
					if strings.EqualFold(r.Role, "PRACTICAL") || strings.EqualFold(r.Role, "LAB") {
						v = "LAB"
					}
					role = &v
				}
			}
			sorted := append([]coRow{}, coList...)
			sort.SliceStable(sorted, func(a, b int) bool { return sorted[a].Share > sorted[b].Share })
			if sorted[0].StaffID != st.ID {
				p := strings.TrimSpace(sorted[0].Name)
				partner = &p
			}
		}
		finalizedAt := (*string)(nil)
		if o.FinalizedAt != nil {
			v := o.FinalizedAt.Format(time.RFC3339)
			finalizedAt = &v
		}
		item := GradeOffering{
			ID: o.ID, Code: o.Code, Title: o.Title, GroupNumber: o.Group, Units: o.Units,
			CourseType: mapCourseType(o.Nature), IsCoTaught: isCo, CoRole: role, CoPartnerName: partner,
			TheoryWeightRatio: theoryRatio, LabWeightRatio: labRatio,
			IsFinalized: o.FinalizedAt != nil, FinalizedAt: finalizedAt,
			FinalSignatureHash: o.GradesHash, GradeDeadline: term.GradeDeadline,
			IsThesis: strings.Contains(strings.ToLower(o.OfferingType), "THESIS") || strings.Contains(o.Title, "پایان‌نامه"),
			Rubric:   Rubric{Midterm: 5, Homework: 3, Participation: 2, Practical: 0, FinalExam: 10},
			Students: studentsByOffering[o.ID], Appeals: appealsByOffering[o.ID],
		}
		if item.Students == nil {
			item.Students = []GradeStudent{}
		}
		if item.Appeals == nil {
			item.Appeals = []GradeAppeal{}
		}
		resp.Offerings = append(resp.Offerings, item)
	}
	return resp, nil
}

func (s *Service) ownsOffering(ctx context.Context, staffID, offeringID int64) (bool, error) {
	var professorID *int64
	if err := s.DB.Pool.QueryRow(ctx, `select "professorId" from course_offerings where id = $1`, offeringID).Scan(&professorID); err != nil {
		return false, errors.New("ارائهٔ درس یافت نشد.")
	}
	if professorID != nil && *professorID == staffID {
		return true, nil
	}
	var one int
	if err := s.DB.Pool.QueryRow(ctx, `
		select 1 from offering_professors where "offeringId" = $1 and "staffId" = $2 limit 1`,
		offeringID, staffID).Scan(&one); err == nil {
		return true, nil
	}
	return false, errors.New("شما استاد مسئول این درس نیستید.")
}

func (s *Service) logGradeChange(ctx context.Context, enrollmentID, studentID, offeringID int64, action string, newValue *float64, newStatus, reason string, userID int64) {
	var oldValue *float64
	var oldStatus *string
	_ = s.DB.Pool.QueryRow(ctx, `
		select "gradeValue", "gradeStatus" from enrollments where id = $1`, enrollmentID).Scan(&oldValue, &oldStatus)
	if action == "" {
		action = "DRAFT"
	}
	_, _ = s.DB.Pool.Exec(ctx, `
		insert into grade_change_log ("enrollmentId","studentId","offeringId",action,
		       "oldGradeValue","newGradeValue","oldGradeStatus","newGradeStatus","actorUserId","actorRole",reason)
		values ($1,$2,$3,$4,$5::float8::text,$6::float8::text,$7,$8,$9,'PROFESSOR',$10)`,
		enrollmentID, studentID, offeringID, action, oldValue, newValue, oldStatus, newStatus, userID, reason)
}

// logGradeChangeExplicit writes one grade_change_log row with caller-known
// old/new values (appeal path: status preserved, action APPEAL).
func (s *Service) logGradeChangeExplicit(ctx context.Context, enrollmentID, studentID, offeringID int64,
	action string, oldValue, newValue *float64, oldStatus, newStatus *string, reason string, userID int64) {
	_, _ = s.DB.Pool.Exec(ctx, `
		insert into grade_change_log ("enrollmentId","studentId","offeringId",action,
		       "oldGradeValue","newGradeValue","oldGradeStatus","newGradeStatus","actorUserId","actorRole",reason)
		values ($1,$2,$3,$4,$5::float8::text,$6::float8::text,$7,$8,$9,'PROFESSOR',$10)`,
		enrollmentID, studentID, offeringID, action, oldValue, newValue, oldStatus, newStatus, userID, reason)
}

// SaveScore stores one student's explicit final score (DRAFT).
// Delegates to SaveGradeField so deadline/finalize-lock/status gates match
// Next saveGradeAction.
func (s *Service) SaveScore(ctx context.Context, userID, offeringID, studentID int64, value *float64) error {
	_, err := s.SaveGradeField(ctx, userID, offeringID, studentID, "calculatedFinalScore", value, false, "")
	return err
}

// SubmitTemporary registers all course scores provisionally.
// Port of submitTemporaryAction: grade-deadline gate, finalized-offering
// lock, FINALIZED rows are never downgraded to TEMPORARY (counted as
// skipped), bulk TEMPORARY grade-change log. Returns the success message.
func (s *Service) SubmitTemporary(ctx context.Context, userID, offeringID int64) (string, error) {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return "", errNoStaff
	}
	owned, err := s.ownsOffering(ctx, st.ID, offeringID)
	if err != nil || !owned {
		if err != nil {
			return "", err
		}
		return "", errors.New("شما استاد مسئول این درس نیستید.")
	}
	if err := s.assertGradeDeadline(ctx, offeringID); err != nil {
		return "", err
	}
	var finalizedAt *time.Time
	_ = s.DB.Pool.QueryRow(ctx, `select "gradesFinalizedAt" from course_offerings where id = $1`, offeringID).Scan(&finalizedAt)
	if finalizedAt != nil {
		return "", errors.New("نمرات این ارائه نهایی شده است؛ ثبت موقت مجدد فقط با بازگشایی توسط مدیر (درخواست بازگشایی) امکان‌پذیر است.")
	}
	// Snapshot for the bulk log (old status per row).
	type row struct {
		id        int64
		studentID int64
		value     *float64
		status    *string
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "studentId", "gradeValue", "gradeStatus"
		  from enrollments where "offeringId" = $1`, offeringID)
	if err != nil {
		return "", err
	}
	snapshot := []row{}
	skipped := 0
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.studentID, &r.value, &r.status); err == nil {
			snapshot = append(snapshot, r)
			if r.status != nil && *r.status == "FINALIZED" {
				skipped++
			}
		}
	}
	rows.Close()
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `update course_offerings set "gradesTemporaryAt" = now() where id = $1`, offeringID); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `
		update enrollments set "gradeStatus" = 'TEMPORARY'
		 where "offeringId" = $1 and "gradeStatus" <> 'FINALIZED'`, offeringID); err != nil {
		return "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	for _, r := range snapshot {
		newStatus := "TEMPORARY"
		if r.status != nil && *r.status == "FINALIZED" {
			newStatus = "FINALIZED" // skipped rows keep their status
		}
		s.logGradeChangeExplicit(ctx, r.id, r.studentID, offeringID, "TEMPORARY",
			r.value, r.value, r.status, &newStatus, "ثبت موقت نمرات توسط استاد", userID)
	}
	msg := "ثبت موقت نمرات انجام شد"
	if skipped > 0 {
		msg += fmt.Sprintf("؛ %s ردیف قطعی‌شده بدون تغییر ماند", faInt(skipped))
	}
	return msg + ".", nil
}

// faInt Persian digits for small counts in messages.
func faInt(n int) string {
	r := strings.NewReplacer("0", "۰", "1", "۱", "2", "۲", "3", "۳", "4", "۴",
		"5", "۵", "6", "۶", "7", "۷", "8", "۸", "9", "۹")
	return r.Replace(fmt.Sprintf("%d", n))
}

// RequestFinalizeOTP issues the finalization code.
func (s *Service) RequestFinalizeOTP(ctx context.Context, userID, offeringID int64) (string, error) {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return "", errNoStaff
	}
	owned, err := s.ownsOffering(ctx, st.ID, offeringID)
	if err != nil || !owned {
		return "", err
	}
	var recent int
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*) from grade_submission_otps where "staffId" = $1 and "offeringId" = $2
		   and "createdAt" > now() - interval '15 minutes'`, st.ID, offeringID).Scan(&recent)
	if recent >= 3 {
		return "", errors.New("تعداد درخواست کد بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.")
	}
	pepper, err := otp.Pepper(s.Production)
	if err != nil {
		return "", err
	}
	code, err := otp.NewCode()
	if err != nil {
		return "", err
	}
	hash := otp.Digest(pepper, code, fmt.Sprintf("grade:%d:%d", st.ID, offeringID))
	if _, err := s.DB.Pool.Exec(ctx, `
		delete from grade_submission_otps where "staffId" = $1 and "offeringId" = $2`, st.ID, offeringID); err != nil {
		return "", err
	}
	if _, err := s.DB.Pool.Exec(ctx, `
		insert into grade_submission_otps ("staffId","offeringId","otpHash","expiresAt")
		values ($1,$2,$3, now() + interval '5 minutes')`, st.ID, offeringID, hash); err != nil {
		return "", err
	}
	text := "کد تأیید قفل نهایی نمرات (آفاق): " + code + " — تا ۵ دقیقه معتبر است."
	payload, _ := json.Marshal(map[string]string{"text": text})
	_, _ = s.DB.Pool.Exec(ctx, `
		insert into notifications ("userId","eventCode",payload) values ($1,'GRADE_FINALIZE_OTP',$2)`,
		st.UserID, string(payload))
	messaging.NotifyExternalDefault(ctx, st.UserID, "GRADE_FINALIZE_OTP", text)
	if s.Production {
		return "", nil
	}
	return code, nil
}

// Finalize with OTP, hash chain, and final status recording.
func (s *Service) Finalize(ctx context.Context, userID, offeringID int64, code string) error {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return errNoStaff
	}
	owned, err := s.ownsOffering(ctx, st.ID, offeringID)
	if err != nil || !owned {
		return err
	}
	var (
		rowID     int64
		hash      string
		expiresAt time.Time
		isUsed    int
		attempts  int
		lockedAt  *time.Time
	)
	err = s.DB.Pool.QueryRow(ctx, `
		select id, "otpHash", "expiresAt", coalesce("isUsed",0), coalesce(attempts,0), "lockedAt"
		  from grade_submission_otps
		 where "staffId" = $1 and "offeringId" = $2 and coalesce("isUsed",0) = 0
		 order by id desc limit 1`, st.ID, offeringID).
		Scan(&rowID, &hash, &expiresAt, &isUsed, &attempts, &lockedAt)
	if err != nil {
		return errors.New("کد تأییدی فعالی وجود ندارد؛ دوباره درخواست کد بدهید.")
	}
	if expiresAt.Before(time.Now()) {
		return errors.New("کد تأیید منقضی شده است؛ کد جدید بگیرید.")
	}
	if lockedAt != nil {
		return errors.New("به دلیل تلاش‌های ناموفق، درخواست امضا قفل شده است.")
	}
	pepper, err := otp.Pepper(s.Production)
	if err != nil {
		return err
	}
	inputHash := otp.Digest(pepper, code, fmt.Sprintf("grade:%d:%d", st.ID, offeringID))
	if !otp.Equal(inputHash, hash) && !otp.Equal(otp.LegacyDigest(code), hash) {
		attempts++
		var locked any
		if attempts >= 5 {
			locked = time.Now()
		}
		_, _ = s.DB.Pool.Exec(ctx, `update grade_submission_otps set attempts = $1, "lockedAt" = $2 where id = $3`, attempts, locked, rowID)
		return fmt.Errorf("کد تأیید نادرست است. (تلاش %d از ۵)", attempts)
	}

	// Hash chain over the stored scores.
	type gradeRow struct {
		ID         int64
		StudentID  int64
		GradeValue *float64
		Status     string
	}
	grows, err := s.DB.Pool.Query(ctx, `
		select id, "studentId", "gradeValue", coalesce("gradeStatus",'PENDING')
		  from enrollments where "offeringId" = $1 order by "studentId"`, offeringID)
	if err != nil {
		return err
	}
	grades := []gradeRow{}
	for grows.Next() {
		var g gradeRow
		if err := grows.Scan(&g.ID, &g.StudentID, &g.GradeValue, &g.Status); err == nil {
			grades = append(grades, g)
		}
	}
	grows.Close()
	var prevHash *string
	_ = s.DB.Pool.QueryRow(ctx, `select "gradesHash" from course_offerings where id = $1`, offeringID).Scan(&prevHash)
	now := time.Now()
	chainGrades := []any{}
	for _, g := range grades {
		chainGrades = append(chainGrades, []any{g.StudentID, g.GradeValue, "FINALIZED"})
	}
	chainInput, _ := json.Marshal(map[string]any{
		"offeringId": offeringID, "finalizedAt": now.UTC().Format("2006-01-02T15:04:05.000Z"),
		"prevHash": prevHash, "grades": chainGrades,
	})
	sum := sha256.Sum256(chainInput)
	memberHash := "SHA256:" + hex.EncodeToString(sum[:])

	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `update grade_submission_otps set "isUsed" = 1 where id = $1`, rowID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		update course_offerings set "gradesFinalizedAt" = $1, "gradesHash" = $2 where id = $3`,
		now, memberHash, offeringID); err != nil {
		return err
	}
	for _, g := range grades {
		if _, err := tx.Exec(ctx, `
			update enrollments set "gradeStatus" = 'FINALIZED' where id = $1`, g.ID); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	for _, g := range grades {
		s.logGradeChange(ctx, g.ID, g.StudentID, offeringID, "FINALIZED", g.GradeValue, "FINALIZED", "نهایی‌سازی نمرات با OTP", userID)
	}
	return nil
}

// ResolveAppeal handles the appeal.
type AppealDecision struct {
	AppealID   int64             `json:"appealId"`
	Decision   string            `json:"decision"`
	NewGrade   *float64          `json:"newGrade"`
	Reply      string            `json:"reply"`
	Components *AppealComponents `json:"components"`
}

// validateProfessorReply port of grade-objection-core validateProfessorReply:
// trimmed length 5..4000 (runes; JS counts UTF-16 units — close enough for FA).
func validateProfessorReply(reply string) (string, error) {
	text := strings.TrimSpace(reply)
	if len([]rune(text)) < 5 {
		return "", errors.New("پاسخ استاد باید حداقل ۵ نویسه باشد.")
	}
	if len([]rune(text)) > 4000 {
		return "", errors.New("پاسخ استاد بیش از حد طولانی است.")
	}
	return text, nil
}

// ResolveAppealAction ports resolveAppealAction, including the
// GRADE_APPEAL_RESOLVE audit entry (OBJECTION_AUDIT_ACTIONS.
// PROFESSOR_APPEAL_RESOLVE) with allowlisted, PII-free details.
func (s *Service) ResolveAppealAction(ctx context.Context, userID int64, input AppealDecision) error {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return errNoStaff
	}
	if input.Decision != "ACCEPTED" && input.Decision != "REJECTED" {
		return errors.New("تصمیم نامعتبر است.")
	}
	if input.Decision == "ACCEPTED" && (input.NewGrade == nil || *input.NewGrade < 0 || *input.NewGrade > 20) {
		return errors.New("نمرهٔ جدید باید بین ۰ تا ۲۰ باشد.")
	}
	cleanReply, err := validateProfessorReply(input.Reply)
	if err != nil {
		return err
	}
	var (
		enrollmentID int64
		offeringID   int64
		studentID    int64
		status       string
		oldGrade     *float64
		universityID *int64
		gradeValue   *float64
		gradeStatus  *string
	)
	err = s.DB.Pool.QueryRow(ctx, `
		select a."enrollmentId", e."offeringId", e."studentId", coalesce(a.status,'OPEN'),
		       a."oldGrade"::float8, a."universityId", e."gradeValue", e."gradeStatus"
		  from grade_appeals a join enrollments e on e.id = a."enrollmentId"
		 where a.id = $1`, input.AppealID).
		Scan(&enrollmentID, &offeringID, &studentID, &status,
			&oldGrade, &universityID, &gradeValue, &gradeStatus)
	if err != nil {
		return errors.New("اعتراض یافت نشد یا قبلاً بسته شده است.")
	}
	if status != "OPEN" {
		return errors.New("اعتراض یافت نشد یا قبلاً بسته شده است.")
	}
	owned, err := s.ownsOffering(ctx, st.ID, offeringID)
	if err != nil || !owned {
		return errors.New("شما استاد مسئول این درس نیستید.")
	}
	if input.Decision == "ACCEPTED" {
		if gradeStatus != nil && *gradeStatus == "FINALIZED" {
			return errors.New("این نمره نهایی شده است؛ تغییر آن فقط با درخواست بازگشایی و تأیید مدیر امکان‌پذیر است.")
		}
		if err := s.assertGradeWriteAllowed(ctx, offeringID); err != nil {
			return err
		}
		// Server recompute from components (non-co-taught only), like Next.
		if input.Components != nil && !s.serverCoTeach(ctx, offeringID, st.ID).isCoTaught {
			if recomputed := RecomputeAppealGrade(input.Components); recomputed != nil {
				input.NewGrade = recomputed
			}
		}
		if input.NewGrade != nil {
			v := math.Max(0, math.Min(20, round2(*input.NewGrade)))
			input.NewGrade = &v
		}
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var newGradeArg *float64
	if input.Decision == "ACCEPTED" {
		newGradeArg = input.NewGrade
	}
	tag, err := tx.Exec(ctx, `
		update grade_appeals set status = $1, "professorReply" = $2, "newGrade" = $3
		 where id = $4 and coalesce(status,'OPEN') = 'OPEN'`,
		input.Decision, cleanReply, newGradeArg, input.AppealID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("اعتراض یافت نشد یا قبلاً بسته شده است.")
	}
	gradeChanged := false
	if input.Decision == "ACCEPTED" && input.NewGrade != nil {
		// Grade status is preserved (never downgraded), as in Next.
		if _, err := tx.Exec(ctx, `
			update enrollments set "gradeValue" = $1 where id = $2`,
			input.NewGrade, enrollmentID); err != nil {
			return err
		}
		gradeChanged = gradeValue == nil || math.Abs(*gradeValue-*input.NewGrade) > 0.0001
	}
	// OBJECTION_AUDIT parity: allowlisted details only, no PII/reply text.
	oldTotal := oldGrade
	if oldTotal == nil {
		oldTotal = gradeValue
	}
	proposedTotal := gradeValue
	if input.Decision == "ACCEPTED" {
		proposedTotal = input.NewGrade
	}
	details, _ := json.Marshal(map[string]any{
		"requestId": input.AppealID, "universityId": universityID,
		"kind": "APPEAL", "source": "PROFESSOR_GRADE_APPEAL",
		"status": input.Decision, "previousStatus": "OPEN",
		"oldTotal": oldTotal, "proposedTotal": proposedTotal,
		"decision": input.Decision, "gradeChanged": gradeChanged,
		"hasReply": true,
	})
	iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte("|GRADE_APPEAL_RESOLVE|" + fmt.Sprintf("%d", input.AppealID) + "|" + iso))
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	if _, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,'GRADE_APPEAL_RESOLVE','grade_appeal',$2,$3,$4,$5)`,
		userID, input.AppealID, string(details), prev, hex.EncodeToString(h[:])); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if input.Decision == "ACCEPTED" && input.NewGrade != nil {
		s.logGradeChangeExplicit(ctx, enrollmentID, studentID, offeringID, "APPEAL",
			gradeValue, input.NewGrade, gradeStatus, gradeStatus,
			"پذیرش اعتراض: "+cleanReply, userID)
	}
	// اعلان چندکاناله به دانشجو دربارهٔ نتیجهٔ اعتراض به نمرهٔ موقت (آفلاین) —
	// قالب کامل: نام درس، نام/شمارهٔ دانشجو، نمرهٔ جدید، پاسخ و لینک سامانه.
	// شکست اعلان، نتیجهٔ ثبت‌شدهٔ اعتراض را باطل نمی‌کند.
	s.notifyAppealResolved(ctx, studentID, offeringID, input, cleanReply)
	return nil
}

// notifyAppealResolved mirrors the resolveAppealAction notification block.
func (s *Service) notifyAppealResolved(ctx context.Context, studentID, offeringID int64, input AppealDecision, cleanReply string) {
	var stuUserID int64
	var stuName, stuCode string
	if err := s.DB.Pool.QueryRow(ctx, `
		select st."userId", coalesce(u.name,''), coalesce(st."studentCode",'')
		  from students st join users u on u.id = st."userId"
		 where st.id = $1`, studentID).Scan(&stuUserID, &stuName, &stuCode); err != nil || stuUserID <= 0 {
		return
	}
	courseTitle := "—"
	_ = s.DB.Pool.QueryRow(ctx, `
		select c.title from course_offerings o
		  join courses c on c.id = o."courseId"
		 where o.id = $1`, offeringID).Scan(&courseTitle)
	if courseTitle == "" {
		courseTitle = "—"
	}
	studentLabel := "—"
	if stuName != "" {
		studentLabel = examnotify.StudentLabel(stuName, stuCode)
	}
	pageURL := ""
	if s.Settings != nil {
		pageURL = examnotify.SystemURL(ctx, s.Settings, "/student/transcript")
	}
	var newGrade *float64
	if input.Decision == "ACCEPTED" {
		newGrade = input.NewGrade
	}
	eventCode := "GRADE_APPEAL_REJECTED"
	if input.Decision == "ACCEPTED" {
		eventCode = "GRADE_APPEAL_ACCEPTED"
	}
	text := examnotify.GradeAppealResolvedText(examnotify.GradeAppealResolvedVars{
		Course: courseTitle, Student: studentLabel, Decision: input.Decision,
		NewGrade: newGrade, Reply: cleanReply, PageURL: pageURL,
	})
	payload, _ := json.Marshal(map[string]string{"text": text})
	if _, err := s.DB.Pool.Exec(ctx,
		`insert into notifications ("userId","eventCode",payload) values ($1,$2,$3)`,
		stuUserID, eventCode, string(payload)); err != nil {
		return
	}
	messaging.NotifyExternalDefault(ctx, stuUserID, eventCode, text)
}

// UnfinalizeRequest is a reopening request.
type UnfinalizeRequest struct {
	ID         int64   `json:"id"`
	OfferingID int64   `json:"offeringId"`
	Reason     string  `json:"reason"`
	Status     string  `json:"status"`
	CreatedAt  *string `json:"createdAt"`
	ReviewNote *string `json:"reviewNote"`
}

// RequestUnfinalize registers a score reopening request.
func (s *Service) RequestUnfinalize(ctx context.Context, userID, offeringID int64, reason string) error {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return errNoStaff
	}
	owned, err := s.ownsOffering(ctx, st.ID, offeringID)
	if err != nil || !owned {
		return err
	}
	reason = strings.TrimSpace(reason)
	if len([]rune(reason)) < 5 {
		return errors.New("دلیل درخواست را کامل بنویسید.")
	}
	var open int
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*) from grade_unfinalize_requests where "offeringId" = $1 and status = 'PENDING'`, offeringID).Scan(&open)
	if open > 0 {
		return errors.New("برای این درس یک درخواست بازگشاییِ باز وجود دارد.")
	}
	_, err = s.DB.Pool.Exec(ctx, `
		insert into grade_unfinalize_requests ("offeringId","requestedByUserId",reason,status)
		values ($1,$2,$3,'PENDING')`, offeringID, userID, reason)
	return err
}

// GetUnfinalizeRequests lists the professor's reopening requests.
func (s *Service) GetUnfinalizeRequests(ctx context.Context, userID int64) ([]UnfinalizeRequest, error) {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return nil, errNoStaff
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select r.id, r."offeringId", coalesce(r.reason,''), coalesce(r.status,'PENDING'),
		       r."createdAt"::text, r."reviewNote"
		  from grade_unfinalize_requests r
		  join course_offerings o on o.id = r."offeringId"
		 where o."professorId" = $1 or exists (
		       select 1 from offering_professors op where op."offeringId" = o.id and op."staffId" = $1)
		 order by r.id desc limit 50`, st.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []UnfinalizeRequest{}
	for rows.Next() {
		var r UnfinalizeRequest
		if err := rows.Scan(&r.ID, &r.OfferingID, &r.Reason, &r.Status, &r.CreatedAt, &r.ReviewNote); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

var _ = jalali.FaDigits

// AssertMidtermGradeWindow ports assertMidtermGradeWindow (0158):
// offering custom deadline overrides the term window; unconfigured = open.
func (s *Service) AssertMidtermGradeWindow(ctx context.Context, offeringID int64) error {
	var offCustom, termStart, termDeadline *time.Time
	err := s.DB.Pool.QueryRow(ctx, `
		select o."customMidtermGradeDeadline", t."midtermGradeEntryStart", t."midtermGradeEntryDeadline"
		  from course_offerings o join academic_terms t on t.id = o."termId"
		 where o.id = $1 limit 1`, offeringID).Scan(&offCustom, &termStart, &termDeadline)
	if err != nil {
		return errors.New("ارائهٔ درس یافت نشد.")
	}
	deadline := offCustom
	if deadline == nil {
		deadline = termDeadline
	}
	var start *time.Time
	if offCustom == nil {
		start = termStart
	}
	if offCustom == nil && termStart == nil && termDeadline == nil {
		return nil
	}
	now := time.Now()
	if start != nil && now.Before(*start) {
		return errors.New("بازهٔ ثبت نمرهٔ میان‌ترم هنوز شروع نشده است.")
	}
	if deadline != nil && now.After(*deadline) {
		return errors.New("مهلت ثبت نمرهٔ میان‌ترم به پایان رسیده است؛ برای تمدید با آموزش تماس بگیرید.")
	}
	return nil
}

// SaveMidtermScore stores the midterm component with window enforcement.
func (s *Service) SaveMidtermScore(ctx context.Context, userID, offeringID, studentID int64, value *float64) error {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return errNoStaff
	}
	owned, err := s.ownsOffering(ctx, st.ID, offeringID)
	if err != nil || !owned {
		return err
	}
	if err := s.AssertMidtermGradeWindow(ctx, offeringID); err != nil {
		return err
	}
	var finalizedAt *time.Time
	_ = s.DB.Pool.QueryRow(ctx, `select "gradesFinalizedAt" from course_offerings where id = $1`, offeringID).Scan(&finalizedAt)
	if finalizedAt != nil {
		return errors.New("نمرات این ارائه نهایی شده است؛ تغییر فقط با بازگشایی توسط مدیر.")
	}
	if value != nil && (*value < 0 || *value > 20) {
		return errors.New("نمره باید بین ۰ تا ۲۰ باشد.")
	}
	var enrollmentID int64
	var gradeStatus *string
	err = s.DB.Pool.QueryRow(ctx, `
		select id, "gradeStatus" from enrollments
		 where "offeringId" = $1 and "studentId" = $2 limit 1`, offeringID, studentID).
		Scan(&enrollmentID, &gradeStatus)
	if err != nil {
		return errors.New("دانشجو در این درس ثبت‌نام نشده است.")
	}
	if gradeStatus != nil && *gradeStatus == "FINALIZED" {
		return errors.New("نمرهٔ این دانشجو قطعی شده است؛ برای تغییر آن درخواست بازگشایی ثبت کنید.")
	}
	_, err = s.DB.Pool.Exec(ctx, `update enrollments set "midtermScore" = $1 where id = $2`, value, enrollmentID)
	return err
}
