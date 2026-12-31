// ═══ Grade components (migration 0143) — port of professor/grades ═══
// Seven component columns on enrollments; saving a component recomputes
// gradeValue from ALL components (DEFAULT_RUBRIC, co-taught ratios from
// offering_professors.sharePercentage) and always writes DRAFT.
package professor

import (
	"context"
	"errors"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/fa"
	"backend-go/internal/jalali"
)

// ComponentScores are the seven nullable component values (nil = absent).
type ComponentScores struct {
	Midterm       *float64
	FinalExam     *float64
	Homework      *float64
	Participation *float64
	TheoryProf    *float64
	LabProf       *float64
	Practical     *float64
}

// ComponentFields are the whitelisted component field names (0143 columns).
var ComponentFields = []string{
	"midtermScore", "finalExamScore", "homeworkScore", "participationScore",
	"theoryProfScore", "labProfScore", "practicalScore",
}

func IsComponentField(field string) bool {
	for _, f := range ComponentFields {
		if f == field {
			return true
		}
	}
	return false
}

// DefaultRubric mirrors DEFAULT_RUBRIC (server save always uses it).
var DefaultRubric = Rubric{Midterm: 5, Homework: 3, Participation: 2, Practical: 0, FinalExam: 10}

func gradeRound2(v float64) float64 { return math.Round(v*100) / 100 }

func normalizeFinalScore(score float64) float64 {
	if math.IsNaN(score) || math.IsInf(score, 0) {
		return 0
	}
	return math.Max(0, math.Min(20, gradeRound2(score)))
}

// CoTaughtRatios are server-side theory/lab weights.
type CoTaughtRatios struct {
	Theory float64
	Lab    float64
}

// CalculateFinalFromComponents ports calculateFinalFromComponents:
// co-taught = theory×ratio + lab×ratio; otherwise rubric-capped sum
// (practical cap 0 contributes 0). Missing components count as 0.
func CalculateFinalFromComponents(c ComponentScores, rubric Rubric, ratios *CoTaughtRatios) float64 {
	val := func(p *float64) float64 {
		if p == nil {
			return 0
		}
		return *p
	}
	var calc float64
	if ratios != nil {
		calc = val(c.TheoryProf)*ratios.Theory + val(c.LabProf)*ratios.Lab
		calc = math.Min(20, gradeRound2(calc))
	} else {
		calc = math.Min(rubric.Midterm, val(c.Midterm)) +
			math.Min(rubric.Homework, val(c.Homework)) +
			math.Min(rubric.Participation, val(c.Participation)) +
			math.Min(rubric.Practical, val(c.Practical)) +
			math.Min(rubric.FinalExam, val(c.FinalExam))
		calc = math.Min(20, gradeRound2(calc))
	}
	return normalizeFinalScore(calc)
}

func (c *ComponentScores) set(field string, v *float64) {
	switch field {
	case "midtermScore":
		c.Midterm = v
	case "finalExamScore":
		c.FinalExam = v
	case "homeworkScore":
		c.Homework = v
	case "participationScore":
		c.Participation = v
	case "theoryProfScore":
		c.TheoryProf = v
	case "labProfScore":
		c.LabProf = v
	case "practicalScore":
		c.Practical = v
	}
}

type coTeachInfo struct {
	isCoTaught bool
	role       string // THEORY | LAB (when co-taught)
	ratios     *CoTaughtRatios
}

// serverCoTeach mirrors serverCoTeach: co-taught = ≥2 offering_professors;
// role PRACTICAL/LAB → LAB else THEORY; theory ratio = highest share.
func (s *Service) serverCoTeach(ctx context.Context, offeringID, staffID int64) coTeachInfo {
	rows, err := s.DB.Pool.Query(ctx, `
		select "staffId", coalesce(role,''), coalesce("sharePercentage",0)
		  from offering_professors where "offeringId" = $1`, offeringID)
	if err != nil {
		return coTeachInfo{}
	}
	defer rows.Close()
	type r struct {
		staffID int64
		role    string
		share   float64
	}
	var list []r
	for rows.Next() {
		var row r
		if rows.Scan(&row.staffID, &row.role, &row.share) == nil {
			list = append(list, row)
		}
	}
	if len(list) < 2 {
		return coTeachInfo{}
	}
	role := "THEORY"
	for _, row := range list {
		if row.staffID == staffID && (row.role == "PRACTICAL" || row.role == "LAB") {
			role = "LAB"
		}
	}
	sorted := append([]r{}, list...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].share > sorted[j].share })
	theory := math.Max(0, math.Min(1, sorted[0].share/100))
	lab := math.Max(0, math.Min(1, 1-theory))
	return coTeachInfo{isCoTaught: true, role: role,
		ratios: &CoTaughtRatios{Theory: theory, Lab: lab}}
}

var exemptNatures = map[string]bool{
	"کارآموزی": true, "پایان‌نامه": true, "پایان نامه": true,
	"رساله": true, "THESIS": true, "INTERNSHIP": true,
}

func isExemptGradeWindowCourse(nature, offeringType string) bool {
	if strings.ToUpper(strings.TrimSpace(offeringType)) == "DIRECTED_READING" {
		return true
	}
	nature = strings.TrimSpace(nature)
	if nature == "" {
		return false
	}
	if exemptNatures[nature] {
		return true
	}
	normalized := strings.Join(strings.Fields(nature), "")
	return strings.Contains(normalized, "کارآموزی") ||
		strings.Contains(normalized, "پایاننامه") ||
		strings.Contains(normalized, "رساله")
}

var examDateRe = regexp.MustCompile(`^(\d{4})[/-](\d{1,2})[/-](\d{1,2})`)

// examGradeWindow mirrors getExamGradeWindow: first EXAM schedule date
// (Shamsi label in schedules.examDate) .. +EXAM_GRADE_DEADLINE_DAYS.
func (s *Service) examGradeWindow(ctx context.Context, offeringID int64) (open, close time.Time, ok bool) {
	var raw *string
	_ = s.DB.Pool.QueryRow(ctx, `
		select "examDate"::text from schedules
		 where "offeringId" = $1 and "scheduleType" = 'EXAM'
		 order by "examDate" asc limit 1`, offeringID).Scan(&raw)
	if raw == nil || *raw == "" {
		_ = s.DB.Pool.QueryRow(ctx, `
			select es."examDate"::text from exam_sessions es
			  join schedules sc on sc."offeringId" = $1 and sc."scheduleType" = 'EXAM'
			 limit 1`, offeringID).Scan(&raw)
	}
	if raw == nil {
		return open, close, false
	}
	m := examDateRe.FindStringSubmatch(strings.TrimSpace(fa.ToEnDigits(*raw)))
	if m == nil {
		return open, close, false
	}
	y, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	d, _ := strconv.Atoi(m[3])
	if mo < 1 || mo > 12 || d < 1 || d > 31 {
		return open, close, false
	}
	var gy, gm, gd int
	if y < 1600 { // already Shamsi
		g := jalali.ToGregorian(y, mo, d)
		gy, gm, gd = g.Y, g.M, g.D
	} else {
		gy, gm, gd = y, mo, d
	}
	loc := time.Local
	open = time.Date(gy, time.Month(gm), gd, 0, 0, 0, 0, loc)
	days := 5.0
	if s.Settings != nil {
		days = s.Settings.GetNumber(ctx, "EXAM_GRADE_DEADLINE_DAYS", 5)
	}
	if days < 1 || math.IsNaN(days) {
		days = 5
	}
	close = open.AddDate(0, 0, int(days))
	close = time.Date(close.Year(), close.Month(), close.Day(), 23, 59, 59, 999000000, loc)
	return open, close, true
}

// assertGradeDeadline mirrors assertGradeDeadline (fail-closed).
func (s *Service) assertGradeDeadline(ctx context.Context, offeringID int64) error {
	var offeringType, nature string
	var deadline *time.Time
	err := s.DB.Pool.QueryRow(ctx, `
		select coalesce(o."offeringType",''), coalesce(c."courseNature",''),
		       coalesce(o."customGradeDeadline", t."gradeEntryDeadline")
		  from course_offerings o
		  join academic_terms t on t.id = o."termId"
		  left join courses c on c.id = o."courseId"
		 where o.id = $1 limit 1`, offeringID).Scan(&offeringType, &nature, &deadline)
	if err != nil {
		return errors.New("ارائهٔ درس یافت نشد.")
	}
	now := time.Now()
	if deadline != nil {
		if !now.After(*deadline) {
			return nil
		}
		return errors.New("مهلت ثبت نمرهٔ این درس به پایان رسیده است؛ برای تمدید با آموزش تماس بگیرید.")
	}
	if open, close, ok := s.examGradeWindow(ctx, offeringID); ok {
		if !now.Before(open) && !now.After(close) {
			return nil
		}
		if now.Before(open) {
			return errors.New("ثبت نمره از تاریخ اولین امتحان این درس باز می‌شود (مطابق آیین‌نامه).")
		}
		return errors.New("مهلت قانونی ثبت نمره پس از امتحان به پایان رسیده است؛ برای تمدید با آموزش تماس بگیرید.")
	}
	if isExemptGradeWindowCourse(nature, offeringType) {
		return errors.New("برای این درس (کارآموزی/پایان‌نامه/معرفی به استاد) بازهٔ زمان‌بندی ثبت نمره تعیین نشده است؛ ثبت نمره فقط در بازهٔ تعیین‌شده مجاز است.")
	}
	return errors.New("بازهٔ زمان‌بندی ثبت نمره برای این ترم/درس فعال نیست؛ ثبت نمره فقط در بازهٔ تعیین‌شده مجاز است.")
}

// assertMidtermGradeWindow mirrors assertMidtermGradeWindow.
func (s *Service) assertMidtermGradeWindow(ctx context.Context, offeringID int64) error {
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

// assertGradeWriteAllowed mirrors assertGradeWriteAllowed.
func (s *Service) assertGradeWriteAllowed(ctx context.Context, offeringID int64) error {
	var finalizedAt *time.Time
	_ = s.DB.Pool.QueryRow(ctx,
		`select "gradesFinalizedAt" from course_offerings where id = $1`, offeringID).Scan(&finalizedAt)
	if finalizedAt == nil {
		return nil
	}
	var approved int64
	err := s.DB.Pool.QueryRow(ctx, `
		select id from grade_unfinalize_requests
		 where "offeringId" = $1 and status = 'APPROVED' limit 1`, offeringID).Scan(&approved)
	if err != nil {
		return errors.New("نمرات این درس نهایی شده است. برای هر تغییر، ابتدا درخواست بازگشایی نمره ثبت و پس از تأیید معاون آموزشی اقدام کنید.")
	}
	return nil
}

type enrollmentGradeRow struct {
	id          int64
	status      string
	gradeValue  *float64
	gradeStatus *string
	components  ComponentScores
}

func (s *Service) loadEnrollmentGrade(ctx context.Context, offeringID, studentID int64) (*enrollmentGradeRow, error) {
	var r enrollmentGradeRow
	err := s.DB.Pool.QueryRow(ctx, `
		select id, coalesce(status,''), "gradeValue", "gradeStatus",
		       "midtermScore", "finalExamScore", "homeworkScore", "participationScore",
		       "theoryProfScore", "labProfScore", "practicalScore"
		  from enrollments where "offeringId" = $1 and "studentId" = $2 limit 1`,
		offeringID, studentID).Scan(&r.id, &r.status, &r.gradeValue, &r.gradeStatus,
		&r.components.Midterm, &r.components.FinalExam, &r.components.Homework,
		&r.components.Participation, &r.components.TheoryProf, &r.components.LabProf,
		&r.components.Practical)
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Service) logGradeChangeFull(ctx context.Context, enrollmentID, studentID, offeringID int64,
	oldValue, newValue *float64, oldStatus *string, reason string, userID int64) {
	_, _ = s.DB.Pool.Exec(ctx, `
		insert into grade_change_log ("enrollmentId","studentId","offeringId",action,
		       "oldGradeValue","newGradeValue","oldGradeStatus","newGradeStatus","actorUserId","actorRole",reason)
		values ($1,$2,$3,'DRAFT',$4::float8::text,$5::float8::text,$6,'DRAFT',$7,'PROFESSOR',$8)`,
		enrollmentID, studentID, offeringID, oldValue, newValue, oldStatus, userID, reason)
}

// gradeGateCommon runs ownership/deadline/finalized-lock checks shared by
// save and compute (Next order). midterm adds the midterm window.
func (s *Service) gradeGateCommon(ctx context.Context, staffID, offeringID int64, midterm bool) error {
	owned, err := s.ownsOffering(ctx, staffID, offeringID)
	if err != nil || !owned {
		if err != nil {
			return err
		}
		return errors.New("شما استاد مسئول این درس نیستید.")
	}
	if err := s.assertGradeDeadline(ctx, offeringID); err != nil {
		return err
	}
	if midterm {
		if err := s.assertMidtermGradeWindow(ctx, offeringID); err != nil {
			return err
		}
	}
	var finalizedAt *time.Time
	_ = s.DB.Pool.QueryRow(ctx,
		`select "gradesFinalizedAt" from course_offerings where id = $1`, offeringID).Scan(&finalizedAt)
	if finalizedAt != nil {
		return errors.New("نمرات این ارائه نهایی شده است؛ تغییر فقط با بازگشایی توسط مدیر.")
	}
	return nil
}

// SaveGradeField ports saveGradeAction. field is one of the seven
// components or "calculatedFinalScore" (explicit final). value nil clears.
// Client co-taught claim can only restrict further, never weaken.
// Returns the resulting gradeValue (nil when explicit final cleared).
func (s *Service) SaveGradeField(ctx context.Context, userID, offeringID, studentID int64,
	field string, value *float64, claimCoTaught bool, claimRole string) (*float64, error) {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return nil, errNoStaff
	}
	if err := s.gradeGateCommon(ctx, st.ID, offeringID, field == "midtermScore"); err != nil {
		return nil, err
	}
	isComponent := IsComponentField(field)
	if !isComponent && field != "calculatedFinalScore" {
		return nil, errors.New("فیلد نمره نامعتبر است.")
	}
	if value != nil && (math.IsNaN(*value) || math.IsInf(*value, 0) || *value < 0 || *value > 20) {
		return nil, errors.New("نمره باید بین ۰ تا ۲۰ باشد.")
	}
	serverCo := s.serverCoTeach(ctx, offeringID, st.ID)
	effectiveCoTaught := serverCo.isCoTaught || claimCoTaught
	effectiveRole := serverCo.role
	if effectiveRole == "" {
		effectiveRole = claimRole
	}
	if effectiveCoTaught {
		if effectiveRole == "THEORY" && field == "labProfScore" {
			return nil, errors.New("دسترسی: استاد بخش تئوری اجازهٔ تغییر نمرهٔ عملی را ندارد.")
		}
		if effectiveRole == "LAB" && field == "theoryProfScore" {
			return nil, errors.New("دسترسی: استاد بخش عملی اجازهٔ تغییر نمرهٔ تئوری را ندارد.")
		}
	}
	row, err := s.loadEnrollmentGrade(ctx, offeringID, studentID)
	if err != nil {
		return nil, errors.New("این دانشجو در این ارائه ثبت‌نام نکرده است؛ ثبت نمره ممکن نیست.")
	}
	if row.status == "DROPPED" || row.status == "REJECTED" {
		return nil, errors.New("ثبت‌نام این دانشجو در این ارائه حذف یا رد شده است؛ ثبت نمره ممکن نیست.")
	}
	if row.gradeStatus != nil && *row.gradeStatus == "FINALIZED" {
		return nil, errors.New("نمرهٔ این دانشجو قطعی شده است؛ برای تغییر آن درخواست بازگشایی ثبت کنید.")
	}
	if err := s.assertGradeWriteAllowed(ctx, offeringID); err != nil {
		return nil, err
	}
	var stored *float64
	if value != nil {
		v := gradeRound2(*value)
		stored = &v
	}
	if isComponent {
		components := row.components
		components.set(field, stored)
		finalValue := CalculateFinalFromComponents(components, DefaultRubric, serverCo.ratios)
		// Column name comes from the fixed whitelist above.
		if _, err := s.DB.Pool.Exec(ctx,
			`update enrollments set "`+field+`" = $1, "gradeValue" = $2, "gradeStatus" = 'DRAFT' where id = $3`,
			stored, finalValue, row.id); err != nil {
			return nil, err
		}
		s.logGradeChangeFull(ctx, row.id, studentID, offeringID, row.gradeValue, &finalValue,
			row.gradeStatus, "ثبت جزء نمره ("+field+") و بازمحاسبهٔ نمرهٔ نهایی از اجزا", userID)
		return &finalValue, nil
	}
	if _, err := s.DB.Pool.Exec(ctx,
		`update enrollments set "gradeValue" = $1, "gradeStatus" = 'DRAFT' where id = $2`,
		stored, row.id); err != nil {
		return nil, err
	}
	s.logGradeChangeFull(ctx, row.id, studentID, offeringID, row.gradeValue, stored,
		row.gradeStatus, "ویرایش نمره توسط استاد", userID)
	return stored, nil
}

// ComputeFinalFromComponents ports computeFinalFromComponentsAction.
func (s *Service) ComputeFinalFromComponents(ctx context.Context, userID, offeringID, studentID int64) (float64, string, error) {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil || st == nil {
		return 0, "", errNoStaff
	}
	if err := s.gradeGateCommon(ctx, st.ID, offeringID, false); err != nil {
		return 0, "", err
	}
	row, err := s.loadEnrollmentGrade(ctx, offeringID, studentID)
	if err != nil {
		return 0, "", errors.New("این دانشجو در این ارائه ثبت‌نام نکرده است؛ محاسبهٔ نمره ممکن نیست.")
	}
	if row.status == "DROPPED" || row.status == "REJECTED" {
		return 0, "", errors.New("ثبت‌نام این دانشجو در این ارائه حذف یا رد شده است؛ محاسبهٔ نمره ممکن نیست.")
	}
	if row.gradeStatus != nil && *row.gradeStatus == "FINALIZED" {
		return 0, "", errors.New("نمرهٔ این دانشجو قطعی شده است؛ برای تغییر آن درخواست بازگشایی ثبت کنید.")
	}
	if err := s.assertGradeWriteAllowed(ctx, offeringID); err != nil {
		return 0, "", err
	}
	co := s.serverCoTeach(ctx, offeringID, st.ID)
	c := row.components
	if co.isCoTaught && co.role == "THEORY" && c.TheoryProf == nil {
		return 0, "", errors.New("نمرهٔ بخش تئوری این دانشجو ثبت نشده است؛ ابتدا آن را وارد کنید.")
	}
	if co.isCoTaught && co.role == "LAB" && c.LabProf == nil {
		return 0, "", errors.New("نمرهٔ بخش عملی این دانشجو ثبت نشده است؛ ابتدا آن را وارد کنید.")
	}
	if !co.isCoTaught && c.Midterm == nil && c.FinalExam == nil && c.Homework == nil &&
		c.Participation == nil && c.Practical == nil {
		return 0, "", errors.New("هیچ جزئی از نمره برای این دانشجو ثبت نشده است؛ ابتدا اجزا را وارد کنید.")
	}
	finalValue := CalculateFinalFromComponents(c, DefaultRubric, co.ratios)
	if _, err := s.DB.Pool.Exec(ctx,
		`update enrollments set "gradeValue" = $1, "gradeStatus" = 'DRAFT' where id = $2`,
		finalValue, row.id); err != nil {
		return 0, "", err
	}
	s.logGradeChangeFull(ctx, row.id, studentID, offeringID, row.gradeValue, &finalValue,
		row.gradeStatus, "محاسبهٔ نمرهٔ نهایی از اجزا (اقدام صریح استاد)", userID)
	shown := jalali.FaDigits(strconv.FormatFloat(finalValue, 'f', 2, 64))
	msg := "نمرهٔ نهایی از اجزا محاسبه شد: " + shown + " از ۲۰ (پیش‌نویس — برای قطعی‌شدن باید با OTP نهایی شود)."
	return finalValue, msg, nil
}

// AppealComponents are the optional breakdown sent with an appeal decision.
type AppealComponents struct {
	MidtermScore       *float64 `json:"midtermScore"`
	HomeworkScore      *float64 `json:"homeworkScore"`
	ParticipationScore *float64 `json:"participationScore"`
	PracticalScore     *float64 `json:"practicalScore"`
	FinalExamScore     *float64 `json:"finalExamScore"`
}

// RecomputeAppealGrade ports recomputeAppealGradeFromComponents: capped
// sum with DEFAULT_RUBRIC; any present invalid/negative → nil; none → nil.
func RecomputeAppealGrade(comp *AppealComponents) *float64 {
	if comp == nil {
		return nil
	}
	entries := []struct {
		v   *float64
		max float64
	}{
		{comp.MidtermScore, DefaultRubric.Midterm},
		{comp.HomeworkScore, DefaultRubric.Homework},
		{comp.ParticipationScore, DefaultRubric.Participation},
		{comp.PracticalScore, DefaultRubric.Practical},
		{comp.FinalExamScore, DefaultRubric.FinalExam},
	}
	sum := 0.0
	seen := 0
	for _, e := range entries {
		if e.v == nil {
			continue
		}
		if math.IsNaN(*e.v) || math.IsInf(*e.v, 0) || *e.v < 0 {
			return nil
		}
		sum += math.Min(*e.v, e.max)
		seen++
	}
	if seen == 0 {
		return nil
	}
	out := math.Max(0, math.Min(20, gradeRound2(sum)))
	return &out
}
