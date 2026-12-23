// ═══ Evaluation sources/staff (0177) — port of evaluation-staff-server.ts,
// evaluation-triangulation-core.ts, evaluation-window.ts and
// evaluation-response-core.ts. Respondent identity is stored only for
// duplicate prevention and never leaves the server in any report.
package edu

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

// ── pure triangulation core ──

type EvalWeightRow struct {
	PeriodID *int64
	Source   string
	Weight   float64
	IsActive bool
}

type EvalResponseRow struct {
	RespondentKey string // "" = unknown
	Source        string
	QuestionKey   int64
	Score         float64
}

type EvalGradeRow struct {
	RespondentKey string
	GradeValue    *float64
}

type ResolvedWeight struct {
	Source    string
	Weight    float64
	IsDefault bool
}

func ResolveEvalWeights(weights []EvalWeightRow, periodID *int64) map[string]ResolvedWeight {
	out := map[string]ResolvedWeight{}
	for _, source := range []string{"STUDENT", "STUDENT_TOP20", "VICE_EDU", "DEP_HEAD"} {
		picked := ResolvedWeight{Source: source, Weight: 1, IsDefault: true}
		if periodID != nil {
			for _, w := range weights {
				if w.IsActive && w.Weight >= 0 && w.PeriodID != nil && *w.PeriodID == *periodID && w.Source == source {
					picked = ResolvedWeight{Source: source, Weight: w.Weight}
					break
				}
			}
		}
		if picked.IsDefault {
			for _, w := range weights {
				if w.IsActive && w.Weight >= 0 && w.PeriodID == nil && w.Source == source {
					picked = ResolvedWeight{Source: source, Weight: w.Weight}
					break
				}
			}
		}
		out[source] = picked
	}
	return out
}

func SplitTop20(grades []EvalGradeRow) (topKeys map[string]bool, eligibleCount int) {
	var eligible []EvalGradeRow
	for _, g := range grades {
		if g.RespondentKey != "" && g.GradeValue != nil && !math.IsNaN(*g.GradeValue) {
			eligible = append(eligible, g)
		}
	}
	topKeys = map[string]bool{}
	if len(eligible) == 0 {
		return topKeys, 0
	}
	sort.SliceStable(eligible, func(i, j int) bool {
		if *eligible[i].GradeValue != *eligible[j].GradeValue {
			return *eligible[i].GradeValue > *eligible[j].GradeValue
		}
		return eligible[i].RespondentKey < eligible[j].RespondentKey
	})
	topCount := int(math.Ceil(float64(len(eligible)) * 0.2))
	for _, g := range eligible[:topCount] {
		topKeys[g.RespondentKey] = true
	}
	return topKeys, len(eligible)
}

func round4(n float64) float64 { return math.Round(n*10000) / 10000 }

type EvalSourceBreakdown struct {
	Source          string   `json:"source"`
	Score           *float64 `json:"score"`
	ResponseCount   int      `json:"responseCount"`
	RespondentCount int      `json:"respondentCount"`
	Weight          float64  `json:"weight"`
	IsDefaultWeight bool     `json:"isDefaultWeight"`
}

type TriangulationResult struct {
	FinalScore     *float64
	Breakdown      []EvalSourceBreakdown
	Top20Applied   bool
	TotalResponses int
}

func ComputeTriangulatedScore(responses []EvalResponseRow, grades []EvalGradeRow, weights []EvalWeightRow, periodID *int64) TriangulationResult {
	resolved := ResolveEvalWeights(weights, periodID)
	topKeys, eligible := SplitTop20(grades)
	top20Applied := eligible > 0 && len(topKeys) > 0

	type scored struct {
		source, respondentKey string
		questionKey           int64
		score                 float64
	}
	var rows []scored
	for _, r := range responses {
		if math.IsNaN(r.Score) || math.IsInf(r.Score, 0) {
			continue
		}
		eff := r.Source
		if r.Source == "STUDENT" && top20Applied && r.RespondentKey != "" && topKeys[r.RespondentKey] {
			eff = "STUDENT_TOP20"
		}
		rows = append(rows, scored{eff, r.RespondentKey, r.QuestionKey, r.Score})
	}

	type agg struct{ weightedSum, weightSum float64 }
	byQuestion := map[int64]*agg{}
	var questionOrder []int64
	for _, r := range rows {
		w := resolved[r.source].Weight
		a, ok := byQuestion[r.questionKey]
		if !ok {
			a = &agg{}
			byQuestion[r.questionKey] = a
			questionOrder = append(questionOrder, r.questionKey)
		}
		a.weightedSum += w * r.score
		a.weightSum += w
	}
	var questionScores []float64
	for _, q := range questionOrder {
		a := byQuestion[q]
		if a.weightSum > 0 {
			questionScores = append(questionScores, round4(a.weightedSum/a.weightSum))
		}
	}
	var finalScore *float64
	if len(questionScores) > 0 {
		sum := 0.0
		for _, s := range questionScores {
			sum += s
		}
		v := round4(sum / float64(len(questionScores)))
		finalScore = &v
	}

	var breakdown []EvalSourceBreakdown
	for _, source := range []string{"STUDENT", "STUDENT_TOP20", "VICE_EDU", "DEP_HEAD"} {
		var src []scored
		for _, r := range rows {
			if r.source == source {
				src = append(src, r)
			}
		}
		if len(src) == 0 {
			continue
		}
		respondents := map[string]bool{}
		sum := 0.0
		for _, r := range src {
			sum += r.score
			if r.respondentKey != "" {
				respondents[r.respondentKey] = true
			}
		}
		avg := round4(sum / float64(len(src)))
		respCount := len(respondents)
		if respCount == 0 {
			respCount = len(src)
		}
		wr := resolved[source]
		breakdown = append(breakdown, EvalSourceBreakdown{
			Source: source, Score: &avg, ResponseCount: len(src),
			RespondentCount: respCount, Weight: wr.Weight, IsDefaultWeight: wr.IsDefault,
		})
	}
	return TriangulationResult{
		FinalScore: finalScore, Breakdown: breakdown,
		Top20Applied: top20Applied, TotalResponses: len(rows),
	}
}

// ── evaluation form catalog (evaluation-response-core) ──

type evalDimension struct {
	Key, Target, AxisLabel, QuestionText string
	Weight                               float64
	OrderIndex                           int
}

var evalDimensions = []evalDimension{
	{"profMastery", "PROFESSOR", "profMastery", "تسلط علمی و تسلط بر محتوای درس", 1.2, 1},
	{"profTeachingSkill", "PROFESSOR", "profTeachingSkill", "مهارت تدریس و انتقال مطالب", 1.2, 2},
	{"profDiscipline", "PROFESSOR", "profDiscipline", "نظم و پایبندی به برنامهٔ کلاس", 1.0, 3},
	{"profRespect", "PROFESSOR", "profRespect", "احترام و رفتار مناسب با دانشجویان", 1.0, 4},
	{"roomProjector", "CLASSROOM", "roomProjector", "کیفیت ویدئوپروژکتور و تجهیزات سمعی‌بصری", 1.0, 1},
	{"roomAirCondition", "CLASSROOM", "roomAirCondition", "وضعیت تهویه و سیستم سرمایش/گرمایش", 1.0, 2},
	{"roomLighting", "CLASSROOM", "roomLighting", "کیفیت روشنایی و دید کلاس", 1.0, 3},
	{"roomCleanliness", "CLASSROOM", "roomCleanliness", "نظافت و وضعیت صندلی‌ها و کلاس", 1.0, 4},
}

var evalOptionLabels = map[int]string{1: "خیلی کم", 2: "کم", 3: "متوسط", 4: "زیاد", 5: "خیلی زیاد"}

func ClampEvaluationScore(v any) int {
	var f float64
	switch t := v.(type) {
	case float64:
		f = t
	case int:
		f = float64(t)
	default:
		return 3
	}
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return 3
	}
	n := int(math.Round(f))
	if n < 1 {
		return 1
	}
	if n > 5 {
		return 5
	}
	return n
}

// ── evaluation window ──

type EvaluationWindow struct {
	PeriodID  *int64  `json:"periodId"`
	Title     *string `json:"title"`
	StartDate *string `json:"startDate"`
	EndDate   *string `json:"endDate"`
	Open      bool    `json:"open"`
	Reason    string  `json:"reason"`
	Message   string  `json:"message"`
}

func faDateTime(t *time.Time) string {
	if t == nil {
		return "—"
	}
	j := jalali.ToJalaliFromTime(*t)
	return jalali.FaDigits(fmt.Sprintf("%d/%02d/%02d، %02d:%02d", j.Y, j.M, j.D, t.Hour(), t.Minute()))
}

func (s *Service) evaluationWindow(ctx context.Context, uniID, termID *int64) EvaluationWindow {
	rows, err := s.Pool.Query(ctx, `
		select id, title, "startDate", "endDate" from evaluation_periods
		 where "isActive" = 1
		   and ($1::bigint is null or "termId" = $1 or "termId" is null)
		   and ($2::bigint is null or "universityId" = $2 or "universityId" is null)
		 order by id desc limit 5`, termID, uniID)
	if err != nil {
		return EvaluationWindow{Reason: "NO_PERIOD", Message: "پنجرهٔ ارزشیابی برای این ترم تعیین نشده است — ارزشیابی در حال حاضر بسته است."}
	}
	defer rows.Close()
	type period struct {
		id         int64
		title      string
		start, end *time.Time
	}
	var periods []period
	for rows.Next() {
		var p period
		if err := rows.Scan(&p.id, &p.title, &p.start, &p.end); err == nil {
			periods = append(periods, p)
		}
	}
	if len(periods) == 0 {
		return EvaluationWindow{Reason: "NO_PERIOD", Message: "پنجرهٔ ارزشیابی برای این ترم تعیین نشده است — ارزشیابی در حال حاضر بسته است."}
	}
	now := time.Now()
	var pick *period
	for i := range periods {
		p := &periods[i]
		if p.start != nil && p.end != nil && !now.Before(*p.start) && !now.After(*p.end) {
			pick = p
			break
		}
	}
	if pick != nil {
		return EvaluationWindow{
			PeriodID: &pick.id, Title: &pick.title,
			StartDate: timeISO(pick.start), EndDate: timeISO(pick.end),
			Open: true, Reason: "OPEN",
			Message: fmt.Sprintf("پنجرهٔ ارزشیابی باز است (%s تا %s).", faDateTime(pick.start), faDateTime(pick.end)),
		}
	}
	p := periods[0]
	reason := "BEFORE_START"
	msg := fmt.Sprintf("پنجرهٔ ارزشیابی از %s باز می‌شود.", faDateTime(p.start))
	if p.end != nil && now.After(*p.end) {
		reason = "AFTER_END"
		msg = fmt.Sprintf("پنجرهٔ ارزشیابی در %s بسته شده است.", faDateTime(p.end))
	}
	return EvaluationWindow{
		PeriodID: &p.id, Title: &p.title,
		StartDate: timeISO(p.start), EndDate: timeISO(p.end),
		Reason: reason, Message: msg + " تا آن زمان ثبت ارزشیابی ممکن نیست.",
	}
}

// ── staff evaluation page data ──

type StaffEvalPeriod struct {
	ID        int64   `json:"id"`
	Title     string  `json:"title"`
	TermTitle *string `json:"termTitle"`
	TermID    *int64  `json:"termId"`
	IsActive  *int    `json:"isActive"`
	StartDate *string `json:"startDate"`
	EndDate   *string `json:"endDate"`
	Label     string  `json:"label"`
}

type StaffEvalOffering struct {
	ID            int64   `json:"id"`
	CourseTitle   string  `json:"courseTitle"`
	ProfessorName *string `json:"professorName"`
	TermTitle     *string `json:"termTitle"`
	TermID        *int64  `json:"termId"`
	Label         string  `json:"label"`
}

type StaffEvalReportRow struct {
	Source          string   `json:"source"`
	SourceLabel     string   `json:"sourceLabel"`
	RespondentCount int      `json:"respondentCount"`
	ResponseCount   int      `json:"responseCount"`
	AverageScore    *float64 `json:"averageScore"`
	Weight          float64  `json:"weight"`
	IsDefaultWeight bool     `json:"isDefaultWeight"`
}

type StaffEvalReport struct {
	PeriodID      int64                `json:"periodId"`
	OfferingID    int64                `json:"offeringId"`
	OfferingLabel string               `json:"offeringLabel"`
	Breakdown     []StaffEvalReportRow `json:"breakdown"`
	Triangulation struct {
		Available      bool     `json:"available"`
		FinalScore     *float64 `json:"finalScore"`
		Top20Applied   bool     `json:"top20Applied"`
		TotalResponses int      `json:"totalResponses"`
		Note           string   `json:"note"`
	} `json:"triangulation"`
}

type StaffEvalPageData struct {
	Periods            []StaffEvalPeriod   `json:"periods"`
	Offerings          []StaffEvalOffering `json:"offerings"`
	SelectedPeriodID   int64               `json:"selectedPeriodId"`
	SelectedOfferingID int64               `json:"selectedOfferingId"`
	DefaultSource      string              `json:"defaultSource"`
	Window             EvaluationWindow    `json:"window"`
	Report             *StaffEvalReport    `json:"report"`
	UserRoles          []string            `json:"userRoles"`
	SelectedPeriod     *StaffEvalPeriod    `json:"selectedPeriod"`
}

func sourceLabelFa(source string) string {
	switch source {
	case "STUDENT":
		return "دانشجو"
	case "STUDENT_TOP20":
		return "دانشجو (۲۰٪ بالا)"
	case "VICE_EDU":
		return "معاون آموزش"
	case "DEP_HEAD":
		return "مدیر گروه"
	}
	return source
}

func (s *Service) StaffEvaluationPage(ctx context.Context, user *session.User, uniCookie string, periodID, offeringID int64, source string) (*StaffEvalPageData, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	data := &StaffEvalPageData{UserRoles: user.Roles, DefaultSource: "VICE_EDU"}
	if source == "DEP_HEAD" {
		data.DefaultSource = "DEP_HEAD"
	}
	prows, err := s.Pool.Query(ctx, `
		select p.id, p.title, t.title, p."termId", p."isActive", p."startDate", p."endDate"
		  from evaluation_periods p
		  left join academic_terms t on t.id = p."termId"
		 where p."universityId" = $1 or p."universityId" is null
		 order by p.id`, uniID)
	if err != nil {
		return nil, err
	}
	for prows.Next() {
		var p StaffEvalPeriod
		var start, end *time.Time
		if err := prows.Scan(&p.ID, &p.Title, &p.TermTitle, &p.TermID, &p.IsActive, &start, &end); err != nil {
			continue
		}
		p.StartDate, p.EndDate = timeISO(start), timeISO(end)
		p.Label = p.Title
		if p.TermTitle != nil {
			p.Label += " (" + *p.TermTitle + ")"
		}
		if p.IsActive != nil && *p.IsActive == 1 {
			p.Label += " — فعال"
		}
		data.Periods = append(data.Periods, p)
	}
	prows.Close()
	if data.Periods == nil {
		data.Periods = []StaffEvalPeriod{}
	}

	orows, err := s.Pool.Query(ctx, `
		select o.id, c.title, u."firstName", u."lastName", t.title, o."termId"
		  from course_offerings o
		  join courses c on c.id = o."courseId"
		  left join staff st on st.id = o."professorId"
		  left join users u on u.id = st."userId"
		  left join academic_terms t on t.id = o."termId"
		 where o."universityId" = $1
		 order by c.title, o.id`, uniID)
	if err != nil {
		return nil, err
	}
	for orows.Next() {
		var o StaffEvalOffering
		var first, last *string
		if err := orows.Scan(&o.ID, &o.CourseTitle, &first, &last, &o.TermTitle, &o.TermID); err != nil {
			continue
		}
		name := strings.TrimSpace(strVal(first) + " " + strVal(last))
		if name != "" {
			o.ProfessorName = &name
		}
		o.Label = o.CourseTitle
		if o.ProfessorName != nil {
			o.Label += " — " + *o.ProfessorName
		}
		if o.TermTitle != nil {
			o.Label += " (" + *o.TermTitle + ")"
		}
		data.Offerings = append(data.Offerings, o)
	}
	orows.Close()
	if data.Offerings == nil {
		data.Offerings = []StaffEvalOffering{}
	}

	data.SelectedPeriodID = periodID
	if data.SelectedPeriodID == 0 {
		for _, p := range data.Periods {
			if p.IsActive != nil && *p.IsActive == 1 {
				data.SelectedPeriodID = p.ID
				break
			}
		}
		if data.SelectedPeriodID == 0 && len(data.Periods) > 0 {
			data.SelectedPeriodID = data.Periods[0].ID
		}
	}
	data.SelectedOfferingID = offeringID
	if data.SelectedOfferingID == 0 && len(data.Offerings) > 0 {
		data.SelectedOfferingID = data.Offerings[0].ID
	}
	for i := range data.Periods {
		if data.Periods[i].ID == data.SelectedPeriodID {
			data.SelectedPeriod = &data.Periods[i]
		}
	}
	var selTerm *int64
	if data.SelectedPeriod != nil {
		selTerm = data.SelectedPeriod.TermID
	}
	data.Window = s.evaluationWindow(ctx, &uniID, selTerm)
	if data.SelectedPeriodID > 0 && data.SelectedOfferingID > 0 {
		report, err := s.staffEvaluationBreakdown(ctx, data.SelectedPeriodID, data.SelectedOfferingID)
		if err == nil {
			data.Report = report
		}
	}
	return data, nil
}

func strVal(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func (s *Service) staffEvaluationBreakdown(ctx context.Context, periodID, offeringID int64) (*StaffEvalReport, error) {
	var courseTitle string
	var first, last *string
	var offeringUni, periodUni *int64
	err := s.Pool.QueryRow(ctx, `
		select c.title, u."firstName", u."lastName", o."universityId"
		  from course_offerings o join courses c on c.id = o."courseId"
		  left join staff st on st.id = o."professorId"
		  left join users u on u.id = st."userId"
		 where o.id = $1`, offeringID).Scan(&courseTitle, &first, &last, &offeringUni)
	label := fmt.Sprintf("ارائه #%d", offeringID)
	if err == nil {
		label = courseTitle
		if name := strings.TrimSpace(strVal(first) + " " + strVal(last)); name != "" {
			label += " — " + name
		}
	}
	_ = s.Pool.QueryRow(ctx, `select "universityId" from evaluation_periods where id = $1`, periodID).Scan(&periodUni)
	uniID := offeringUni
	if uniID == nil {
		uniID = periodUni
	}

	var weights []EvalWeightRow
	if uniID != nil {
		wrows, err := s.Pool.Query(ctx, `
			select "periodId", source, weight::float8, coalesce("isActive",1)
			  from evaluation_source_weights where "universityId" = $1`, *uniID)
		if err == nil {
			for wrows.Next() {
				var w EvalWeightRow
				var active int
				if err := wrows.Scan(&w.PeriodID, &w.Source, &w.Weight, &active); err == nil {
					w.IsActive = active == 1
					weights = append(weights, w)
				}
			}
			wrows.Close()
		}
	}

	var responses []EvalResponseRow
	rrows, err := s.Pool.Query(ctx, `
		select r."respondentUserId", coalesce(r.source,'STUDENT'), r."questionId", qo."scoreValue"::float8
		  from evaluation_responses r
		  join evaluation_questions q on q.id = r."questionId"
		  join evaluation_forms f on f.id = q."formId"
		  join question_options qo on qo.id = r."selectedOptionId"
		 where r."offeringId" = $1 and r."periodId" = $2
		   and f."targetType" = 'PROFESSOR' and q."questionType" = 'SINGLE_CHOICE'`,
		offeringID, periodID)
	if err != nil {
		return nil, err
	}
	for rrows.Next() {
		var respondent *int64
		var source string
		var questionID int64
		var score float64
		if err := rrows.Scan(&respondent, &source, &questionID, &score); err != nil {
			continue
		}
		if source == "" {
			source = "STUDENT"
		}
		if source != "STUDENT" && source != "VICE_EDU" && source != "DEP_HEAD" {
			continue
		}
		key := ""
		if respondent != nil {
			key = fmt.Sprint(*respondent)
		}
		responses = append(responses, EvalResponseRow{
			RespondentKey: key, Source: source, QuestionKey: questionID, Score: score,
		})
	}
	rrows.Close()

	var grades []EvalGradeRow
	grows, err := s.Pool.Query(ctx, `
		select st."userId", e."gradeValue"::float8
		  from enrollments e join students st on st.id = e."studentId"
		 where e."offeringId" = $1`, offeringID)
	if err == nil {
		for grows.Next() {
			var userID int64
			var gv *float64
			if err := grows.Scan(&userID, &gv); err == nil {
				grades = append(grades, EvalGradeRow{RespondentKey: fmt.Sprint(userID), GradeValue: gv})
			}
		}
		grows.Close()
	}

	topKeys, _ := SplitTop20(grades)
	effectiveRespondents := map[string]map[string]bool{}
	for _, r := range responses {
		if r.RespondentKey == "" {
			continue
		}
		eff := r.Source
		if r.Source == "STUDENT" && topKeys[r.RespondentKey] {
			eff = "STUDENT_TOP20"
		}
		if effectiveRespondents[eff] == nil {
			effectiveRespondents[eff] = map[string]bool{}
		}
		effectiveRespondents[eff][r.RespondentKey] = true
	}

	result := ComputeTriangulatedScore(responses, grades, weights, &periodID)
	resolved := ResolveEvalWeights(weights, &periodID)
	bySource := map[string]StaffEvalReportRow{}
	for _, bd := range result.Breakdown {
		bySource[bd.Source] = StaffEvalReportRow{
			Source: bd.Source, SourceLabel: sourceLabelFa(bd.Source),
			RespondentCount: len(effectiveRespondents[bd.Source]),
			ResponseCount:   bd.ResponseCount, AverageScore: bd.Score,
			Weight: bd.Weight, IsDefaultWeight: bd.IsDefaultWeight,
		}
	}
	for _, source := range []string{"STUDENT", "VICE_EDU", "DEP_HEAD"} {
		if _, ok := bySource[source]; ok {
			continue
		}
		wr := resolved[source]
		bySource[source] = StaffEvalReportRow{
			Source: source, SourceLabel: sourceLabelFa(source),
			Weight: wr.Weight, IsDefaultWeight: wr.IsDefault,
		}
	}
	report := &StaffEvalReport{PeriodID: periodID, OfferingID: offeringID, OfferingLabel: label}
	for _, source := range []string{"STUDENT", "STUDENT_TOP20", "VICE_EDU", "DEP_HEAD"} {
		if row, ok := bySource[source]; ok {
			report.Breakdown = append(report.Breakdown, row)
		}
	}
	report.Triangulation.Available = true
	report.Triangulation.FinalScore = result.FinalScore
	report.Triangulation.Top20Applied = result.Top20Applied
	report.Triangulation.TotalResponses = result.TotalResponses
	report.Triangulation.Note = "نمرهٔ ترکیبی بر اساس وزن منابع (دانشجو/۲۰٪ بالا/معاون آموزش/مدیر گروه) محاسبه شده است."
	return report, nil
}

// ── staff evaluation submit ──

type catalogQuestion struct {
	questionID     int64
	optionsByScore map[int]int64
}

func ensureStaffCatalog(ctx context.Context, tx pgx.Tx, uniID *int64) (map[string]catalogQuestion, *int64, error) {
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext('eval-catalog'), $1)`, int32(ptrOrZero(uniID))); err != nil {
		return nil, nil, err
	}
	questions := map[string]catalogQuestion{}
	var commentQuestionID *int64
	for _, form := range []struct{ target, title string }{
		{"PROFESSOR", "ارزشیابی استاد"}, {"CLASSROOM", "ارزشیابی امکانات کلاس"},
	} {
		var formID int64
		err := tx.QueryRow(ctx, `
			select id from evaluation_forms
			 where "targetType" = $1 and (("universityId" is null and $2::bigint is null) or "universityId" = $2)
			 order by id limit 1`, form.target, uniID).Scan(&formID)
		if err != nil {
			err = tx.QueryRow(ctx, `
				insert into evaluation_forms (title, "targetType", "universityId")
				values ($1,$2,$3) returning id`, form.title, form.target, uniID).Scan(&formID)
			if err != nil {
				return nil, nil, errors.New("ایجاد فرم ارزشیابی ناموفق بود.")
			}
		}
		for _, dim := range evalDimensions {
			if dim.Target != form.target {
				continue
			}
			var questionID int64
			err := tx.QueryRow(ctx, `
				select id from evaluation_questions
				 where "formId" = $1 and "axisLabel" = $2 order by id limit 1`,
				formID, dim.AxisLabel).Scan(&questionID)
			if err != nil {
				err = tx.QueryRow(ctx, `
					insert into evaluation_questions ("formId", "questionText", "questionType", weight, "orderIndex", "axisLabel")
					values ($1,$2,'SINGLE_CHOICE',$3,$4,$5) returning id`,
					formID, dim.QuestionText, fmt.Sprint(dim.Weight), dim.OrderIndex, dim.AxisLabel).Scan(&questionID)
				if err != nil {
					return nil, nil, errors.New("ایجاد سؤال ارزشیابی ناموفق بود.")
				}
			}
			optionsByScore := map[int]int64{}
			orows, err := tx.Query(ctx, `
				select id, "scoreValue"::float8 from question_options
				 where "questionId" = $1 order by id`, questionID)
			if err == nil {
				for orows.Next() {
					var id int64
					var score float64
					if err := orows.Scan(&id, &score); err == nil {
						s := ClampEvaluationScore(score)
						if _, ok := optionsByScore[s]; !ok {
							optionsByScore[s] = id
						}
					}
				}
				orows.Close()
			}
			for score := 1; score <= 5; score++ {
				if _, ok := optionsByScore[score]; ok {
					continue
				}
				var id int64
				if err := tx.QueryRow(ctx, `
					insert into question_options ("questionId", "optionLabel", "scoreValue")
					values ($1,$2,$3) returning id`, questionID, evalOptionLabels[score], fmt.Sprint(score)).Scan(&id); err == nil {
					optionsByScore[score] = id
				}
			}
			questions[form.target+":"+dim.AxisLabel] = catalogQuestion{questionID, optionsByScore}
		}
		if form.target == "PROFESSOR" {
			var id int64
			err := tx.QueryRow(ctx, `
				select id from evaluation_questions
				 where "formId" = $1 and "questionType" = 'TEXT' and "axisLabel" = 'comment'
				 order by id limit 1`, formID).Scan(&id)
			if err != nil {
				err = tx.QueryRow(ctx, `
					insert into evaluation_questions ("formId", "questionText", "questionType", weight, "orderIndex", "axisLabel")
					values ($1,'نظر آزاد دربارهٔ استاد و کلاس','TEXT','1.0',99,'comment') returning id`, formID).Scan(&id)
			}
			if err == nil {
				commentQuestionID = &id
			}
		}
	}
	return questions, commentQuestionID, nil
}

func ptrOrZero(p *int64) int64 {
	if p == nil {
		return 0
	}
	return *p
}

func (s *Service) SubmitStaffEvaluation(ctx context.Context, user *session.User, uniCookie string, periodID, offeringID int64, source string, payload map[string]any) error {
	if periodID <= 0 {
		return errors.New("دوره ارزشیابی را انتخاب کنید.")
	}
	if offeringID <= 0 {
		return errors.New("ارائه درسی را انتخاب کنید.")
	}
	if source != "VICE_EDU" && source != "DEP_HEAD" {
		return errors.New("منبع ارزشیابی نامعتبر است.")
	}
	for _, k := range []string{"respondentUserId", "respondent_user_id", "userId", "nationalId"} {
		if _, ok := payload[k]; ok {
			return errors.New("اطلاعات ارسالی نامعتبر است.")
		}
	}
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	var periodTerm, periodUni *int64
	var periodActive *int
	if err := s.Pool.QueryRow(ctx, `
		select "termId", "universityId", "isActive" from evaluation_periods where id = $1`,
		periodID).Scan(&periodTerm, &periodUni, &periodActive); err != nil {
		return errors.New("اطلاعات انتخاب‌شده نامعتبر است.")
	}
	var offeringTerm, offeringUni *int64
	if err := s.Pool.QueryRow(ctx, `
		select "termId", "universityId" from course_offerings where id = $1`,
		offeringID).Scan(&offeringTerm, &offeringUni); err != nil {
		return errors.New("اطلاعات انتخاب‌شده نامعتبر است.")
	}
	if periodUni != nil && *periodUni != uniID {
		return errors.New("اطلاعات انتخاب‌شده نامعتبر است.")
	}
	if offeringUni != nil && *offeringUni != uniID {
		return errors.New("اطلاعات انتخاب‌شده نامعتبر است.")
	}
	if periodTerm != nil && offeringTerm != nil && *periodTerm != *offeringTerm {
		return errors.New("اطلاعات انتخاب‌شده نامعتبر است.")
	}
	winTerm := offeringTerm
	if winTerm == nil {
		winTerm = periodTerm
	}
	win := s.evaluationWindow(ctx, &uniID, winTerm)
	if !win.Open || periodActive == nil || *periodActive != 1 {
		return errors.New("پنجره ارزشیابی فعال نیست.")
	}

	scores := map[string]int{}
	for _, dim := range evalDimensions {
		scores[dim.Key] = ClampEvaluationScore(payload[dim.Key])
	}
	comment := ""
	if v, ok := payload["comment"].(string); ok {
		comment = strings.TrimSpace(v)
		if r := []rune(comment); len(r) > 2000 {
			comment = string(r[:2000])
		}
	}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext('eval-staff'), $1)`,
		int32(periodID*100000000+offeringID*100000+user.ID)); err != nil {
		return err
	}
	var existing int64
	err = tx.QueryRow(ctx, `
		select id from evaluation_responses
		 where "periodId" = $1 and "offeringId" = $2 and source = $3 and "respondentUserId" = $4
		 limit 1`, periodID, offeringID, source, user.ID).Scan(&existing)
	if err == nil {
		return errors.New("برای این دوره/ارائه/منبع قبلاً ثبت کرده‌اید.")
	}
	catalogUni := uniID
	questions, commentQuestionID, err := ensureStaffCatalog(ctx, tx, &catalogUni)
	if err != nil {
		return err
	}
	for _, dim := range evalDimensions {
		q, ok := questions[dim.Target+":"+dim.AxisLabel]
		if !ok {
			continue
		}
		var optionID *int64
		if id, ok := q.optionsByScore[scores[dim.Key]]; ok {
			optionID = &id
		}
		if _, err := tx.Exec(ctx, `
			insert into evaluation_responses
			  ("offeringId", "periodId", "questionId", "selectedOptionId", "universityId", source, "respondentUserId")
			values ($1,$2,$3,$4,$5,$6,$7)`,
			offeringID, periodID, q.questionID, optionID, uniID, source, user.ID); err != nil {
			return err
		}
	}
	if comment != "" && commentQuestionID != nil {
		if _, err := tx.Exec(ctx, `
			insert into evaluation_responses
			  ("offeringId", "periodId", "questionId", "textAnswer", "universityId", source, "respondentUserId")
			values ($1,$2,$3,$4,$5,$6,$7)`,
			offeringID, periodID, *commentQuestionID, comment, uniID, source, user.ID); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}
