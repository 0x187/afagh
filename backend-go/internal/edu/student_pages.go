// ═══ Wave E student pages: access rules + rank comparison.
// Ports of student/access (+ lib/student-access.ts, request-visibility.ts)
// and student/rank (+ lib/student-rank-core.ts, rank/actions.ts).
// Rank output is aggregate-only: no other student's identity or grade. ═══
package edu

import (
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

// ── Persian normalization (lib/persian-search.ts normalizeFa/faIncludes) ──

var faDiacriticsRe = regexp.MustCompile("[\u064b-\u0656\u0670]")
var faSpaceRe = regexp.MustCompile(`\s+`)

func NormalizeFa(s string) string {
	r := strings.NewReplacer(
		"ي", "ی", "ك", "ک", "ة", "ه", "ؤ", "و", "ئ", "ی",
		"أ", "ا", "إ", "ا", "آ", "ا", "ـ", "", "‌", " ",
	)
	s = r.Replace(s)
	s = faDiacriticsRe.ReplaceAllString(s, "")
	return strings.TrimSpace(faSpaceRe.ReplaceAllString(s, " "))
}

func toEnDigits(s string) string {
	return strings.NewReplacer(
		"۰", "0", "۱", "1", "۲", "2", "۳", "3", "۴", "4",
		"۵", "5", "۶", "6", "۷", "7", "۸", "8", "۹", "9",
		"٠", "0", "١", "1", "٢", "2", "٣", "3", "٤", "4",
		"٥", "5", "٦", "6", "٧", "7", "٨", "8", "٩", "9",
	).Replace(s)
}

func FaIncludes(haystack, needle string) bool {
	n := toEnDigits(NormalizeFa(needle))
	if n == "" {
		return true
	}
	return strings.Contains(toEnDigits(NormalizeFa(haystack)), n)
}

// ── Request visibility (lib/request-visibility.ts) ──

func IsGraduateDegreeLevel(code, title string, isGraduate *int) bool {
	if isGraduate != nil {
		if *isGraduate == 1 {
			return true
		}
		if *isGraduate == 0 {
			return false
		}
	}
	c := strings.ToUpper(strings.TrimSpace(code))
	if c != "" {
		switch c {
		case "AD", "AS", "BS", "BA":
			return false
		case "DBA", "DVM", "DOC":
			return true
		}
		if strings.HasPrefix(c, "M") || strings.HasPrefix(c, "PHD") {
			return true
		}
	}
	if title != "" {
		if FaIncludes(title, "ارشد") || FaIncludes(title, "دکتری") ||
			FaIncludes(title, "دکترا") || FaIncludes(title, "رساله") {
			return true
		}
		if FaIncludes(title, "کاردانی") || FaIncludes(title, "کارشناسی") {
			return false
		}
	}
	return false
}

func IsThesisProcess(code, title, description string) bool {
	if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(code)), "THESIS") {
		return true
	}
	text := title + " " + description
	return FaIncludes(text, "پایان نامه") || FaIncludes(text, "پایاننامه") ||
		FaIncludes(text, "پروپوزال") || FaIncludes(text, "رساله") || FaIncludes(text, "دفاع")
}

// ── Access evaluation (lib/student-access.ts) ──

type RequestPolicy struct {
	ProcessID            int64
	WindowStartAt        *time.Time
	WindowEndAt          *time.Time
	MaxCountPerTerm      *int
	MaxUnits             *int
	FirstTermFee         *int
	MaxSemesters         *int
	SmsMaxLength         *int
	PreventDuplicateOpen bool
	PrereqProcessCode    *string
	IsActive             bool
}

type AccessRule struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Status string `json:"status"` // ok | blocked | info
	Reason string `json:"reason"`
}

type AccessEvaluation struct {
	Allowed bool         `json:"allowed"`
	Summary string       `json:"summary"`
	Rules   []AccessRule `json:"rules"`
}

func faNumberInt(n int) string {
	// fa-IR grouping with Persian digits.
	neg := n < 0
	if neg {
		n = -n
	}
	s := strconv.Itoa(n)
	var parts []string
	for len(s) > 3 {
		parts = append([]string{s[len(s)-3:]}, parts...)
		s = s[:len(s)-3]
	}
	parts = append([]string{s}, parts...)
	out := jalali.FaDigits(strings.Join(parts, "٬"))
	if neg {
		out = "−" + out
	}
	return out
}

var jalaliMonthsFa = []string{
	"فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
	"مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
}

// faDateTimeTehran approximates Intl fa-IR medium date + short time in
// Asia/Tehran (e.g. «۱ دی ۱۴۰۵، ساعت ۱۰:۳۰»).
func faDateTimeTehran(t time.Time) string {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		loc = time.Local
	}
	lt := t.In(loc)
	j := jalali.ToJalaliFromTime(lt)
	month := ""
	if j.M >= 1 && j.M <= 12 {
		month = jalaliMonthsFa[j.M-1]
	}
	return jalali.FaDigits(fmt.Sprintf("%d %s %d، ساعت %d:%02d", j.D, month, j.Y, lt.Hour(), lt.Minute()))
}

// EvaluateRequestAccess mirrors evaluateRequestAccess exactly.
func EvaluateRequestAccess(policy *RequestPolicy, currentTermNo *int, currentTermCount int, hasOpenRequest bool, prereqTitle *string, prereqApproved *bool, now time.Time) AccessEvaluation {
	if policy == nil || !policy.IsActive {
		return AccessEvaluation{
			Allowed: true,
			Summary: "ثبت درخواست مجاز است",
			Rules: []AccessRule{{
				Key: "default", Label: "قاعدهٔ اختصاصی", Status: "info",
				Reason: "برای این فرآیند قاعدهٔ محدودکننده‌ای فعال نیست؛ ثبت درخواست با محدودیت‌های پیش‌فرض سامانه آزاد است.",
			}},
		}
	}
	var rules []AccessRule
	add := func(key, label, status, reason string) {
		rules = append(rules, AccessRule{Key: key, Label: label, Status: status, Reason: reason})
	}

	// Window
	if policy.WindowStartAt != nil {
		start := *policy.WindowStartAt
		if now.Before(start) {
			add("window", "بازهٔ زمانی ثبت", "blocked",
				fmt.Sprintf("بازهٔ ثبت این درخواست از %s آغاز می‌شود.", faDateTimeTehran(start)))
		} else if policy.WindowEndAt != nil {
			end := *policy.WindowEndAt
			if now.After(end) {
				add("window", "بازهٔ زمانی ثبت", "blocked",
					fmt.Sprintf("بازهٔ ثبت این درخواست در %s پایان یافته است.", faDateTimeTehran(end)))
			} else {
				add("window", "بازهٔ زمانی ثبت", "ok",
					fmt.Sprintf("درون بازهٔ مجاز (تا %s) هستید.", faDateTimeTehran(end)))
			}
		} else {
			add("window", "بازهٔ زمانی ثبت", "ok",
				fmt.Sprintf("بازهٔ ثبت از %s آغاز شده است.", faDateTimeTehran(start)))
		}
	} else if policy.WindowEndAt != nil {
		end := *policy.WindowEndAt
		if now.After(end) {
			add("window", "بازهٔ زمانی ثبت", "blocked",
				fmt.Sprintf("بازهٔ ثبت این درخواست در %s پایان یافته است.", faDateTimeTehran(end)))
		} else {
			add("window", "بازهٔ زمانی ثبت", "ok",
				fmt.Sprintf("درون بازهٔ مجاز (تا %s) هستید.", faDateTimeTehran(end)))
		}
	}

	if policy.MaxSemesters != nil {
		termNo := 0
		if currentTermNo != nil {
			termNo = *currentTermNo
		}
		switch {
		case termNo > 0 && termNo > *policy.MaxSemesters:
			add("maxSemesters", "سقف نیمسال", "blocked",
				fmt.Sprintf("نیمسال فعلی شما (%s) از سقف مجاز (%s) بیشتر است.", faNumberInt(termNo), faNumberInt(*policy.MaxSemesters)))
		case termNo > 0:
			add("maxSemesters", "سقف نیمسال", "ok",
				fmt.Sprintf("نیمسال فعلی (%s) در سقف مجاز (%s) است.", faNumberInt(termNo), faNumberInt(*policy.MaxSemesters)))
		default:
			add("maxSemesters", "سقف نیمسال", "info",
				fmt.Sprintf("حداکثر نیمسال مجاز: %s.", faNumberInt(*policy.MaxSemesters)))
		}
	}

	if policy.MaxCountPerTerm != nil {
		used := currentTermCount
		if used < 0 {
			used = 0
		}
		if used >= *policy.MaxCountPerTerm {
			add("maxCountPerTerm", "سقف تعداد در ترم", "blocked",
				fmt.Sprintf("سقف تعداد درخواست این فرآیند در ترم جاری (%s) تکمیل شده است.", faNumberInt(*policy.MaxCountPerTerm)))
		} else {
			add("maxCountPerTerm", "سقف تعداد در ترم", "ok",
				fmt.Sprintf("مصرف‌شده در ترم جاری: %s از %s.", faNumberInt(used), faNumberInt(*policy.MaxCountPerTerm)))
		}
	}

	if policy.PreventDuplicateOpen {
		if hasOpenRequest {
			add("duplicateOpen", "درخواست باز تکراری", "blocked",
				"شما یک درخواست باز (در جریان) برای این فرآیند دارید؛ پس از تعیین تکلیف آن می‌توانید درخواست جدید ثبت کنید.")
		} else {
			add("duplicateOpen", "درخواست باز تکراری", "ok",
				"درخواست باز فعالی برای این فرآیند ندارید.")
		}
	}

	if policy.PrereqProcessCode != nil && *policy.PrereqProcessCode != "" {
		title := *policy.PrereqProcessCode
		if prereqTitle != nil && *prereqTitle != "" {
			title = *prereqTitle
		}
		switch {
		case prereqApproved != nil && !*prereqApproved:
			add("prereq", "پیش‌نیاز", "blocked",
				fmt.Sprintf("ابتدا باید فرآیند «%s» با وضعیت تأیید نهایی داشته باشید.", title))
		case prereqApproved != nil && *prereqApproved:
			add("prereq", "پیش‌نیاز", "ok",
				fmt.Sprintf("فرآیند پیش‌نیاز «%s» تأیید شده است.", title))
		default:
			add("prereq", "پیش‌نیاز", "info",
				fmt.Sprintf("این درخواست به تأیید نهایی فرآیند «%s» نیاز دارد.", title))
		}
	}

	if policy.MaxUnits != nil {
		add("maxUnits", "سقف واحد", "info",
			fmt.Sprintf("حداکثر واحد مجاز برای این درخواست: %s واحد.", faNumberInt(*policy.MaxUnits)))
	}
	if policy.SmsMaxLength != nil {
		add("smsMaxLength", "حداکثر طول پیام", "info",
			fmt.Sprintf("طول متن درخواست نباید از %s کاراکتر بیشتر باشد.", faNumberInt(*policy.SmsMaxLength)))
	}
	if policy.FirstTermFee != nil {
		add("firstTermFee", "هزینهٔ ترم اول", "info",
			fmt.Sprintf("هزینهٔ ثبت در ترم اول: %s ریال.", faNumberInt(*policy.FirstTermFee)))
	}

	allowed := true
	for _, r := range rules {
		if r.Status == "blocked" {
			allowed = false
		}
	}
	summary := "ثبت درخواست مجاز است"
	if !allowed {
		summary = "ثبت درخواست در حال حاضر مسدود است"
	}
	if rules == nil {
		rules = []AccessRule{}
	}
	return AccessEvaluation{Allowed: allowed, Summary: summary, Rules: rules}
}

type StudentAccessCard struct {
	ID         int64            `json:"id"`
	Code       string           `json:"code"`
	Title      string           `json:"title"`
	Category   string           `json:"category"`
	Evaluation AccessEvaluation `json:"evaluation"`
}

type StudentAccessData struct {
	NotFound     bool                `json:"notFound"`
	Cards        []StudentAccessCard `json:"cards"`
	AllowedCount int                 `json:"allowedCount"`
}

// StudentAccess mirrors student/access/page.tsx. Note: the reference calls
// ensureDefaultProcesses() first; the Go student-requests module likewise
// relies on seeded process_definitions (no Go seeder exists yet), so this
// page reads the same definitions the requests page shows.
func (s *Service) StudentAccess(ctx context.Context, user *session.User) (*StudentAccessData, error) {
	var studentID int64
	var universityID, degreeLevelID *int64
	var currentTermNo *int
	err := s.Pool.QueryRow(ctx, `
		select id, "universityId", "degreeLevelId", "currentTermNo"
		  from students where "userId" = $1 limit 1`, user.ID).
		Scan(&studentID, &universityID, &degreeLevelID, &currentTermNo)
	if err != nil {
		return &StudentAccessData{NotFound: true, Cards: []StudentAccessCard{}}, nil
	}

	var levelCode, levelTitle string
	var isGraduate *int
	if degreeLevelID != nil {
		_ = s.Pool.QueryRow(ctx, `
			select coalesce(code,''), coalesce(title,''), "isGraduate"
			  from degree_level_configs where id = $1`, *degreeLevelID).
			Scan(&levelCode, &levelTitle, &isGraduate)
	}
	showThesis := IsGraduateDegreeLevel(levelCode, levelTitle, isGraduate)

	type proc struct {
		id                  int64
		code, title, cat, d string
	}
	var procs []proc
	rows, err := s.Pool.Query(ctx, `
		select id, code, title, coalesce(category,''), coalesce(description,'')
		  from process_definitions where "isActive" = 1 order by id`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var p proc
		if err := rows.Scan(&p.id, &p.code, &p.title, &p.cat, &p.d); err != nil {
			rows.Close()
			return nil, err
		}
		procs = append(procs, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	policies := map[int64]*RequestPolicy{}
	if universityID != nil {
		prows, err := s.Pool.Query(ctx, `
			select "processId", "windowStartAt", "windowEndAt", "maxCountPerTerm",
			       "maxUnits", "firstTermFee", "maxSemesters", "smsMaxLength",
			       coalesce("preventDuplicateOpen",0), "prereqProcessCode", coalesce("isActive",1)
			  from request_policies where "universityId" = $1`, *universityID)
		if err != nil {
			return nil, err
		}
		for prows.Next() {
			var pol RequestPolicy
			var prevent, active int
			if err := prows.Scan(&pol.ProcessID, &pol.WindowStartAt, &pol.WindowEndAt,
				&pol.MaxCountPerTerm, &pol.MaxUnits, &pol.FirstTermFee, &pol.MaxSemesters,
				&pol.SmsMaxLength, &prevent, &pol.PrereqProcessCode, &active); err != nil {
				prows.Close()
				return nil, err
			}
			pol.PreventDuplicateOpen = prevent != 0
			pol.IsActive = active != 0
			policies[pol.ProcessID] = &pol
		}
		prows.Close()
		if err := prows.Err(); err != nil {
			return nil, err
		}
	}

	type myReq struct {
		processID int64
		status    string
		createdAt *time.Time
	}
	var myRequests []myReq
	rrows, err := s.Pool.Query(ctx, `
		select "processId", coalesce(status,''), "createdAt"
		  from student_requests where "studentId" = $1`, studentID)
	if err != nil {
		return nil, err
	}
	for rrows.Next() {
		var r myReq
		if err := rrows.Scan(&r.processID, &r.status, &r.createdAt); err != nil {
			rrows.Close()
			return nil, err
		}
		myRequests = append(myRequests, r)
	}
	rrows.Close()
	if err := rrows.Err(); err != nil {
		return nil, err
	}

	var termStart, termEnd *time.Time
	hasTerm := false
	if universityID != nil {
		err := s.Pool.QueryRow(ctx, `
			select "startDate", "endDate" from academic_terms
			 where "isCurrent" = 1 and "universityId" = $1 limit 1`, *universityID).
			Scan(&termStart, &termEnd)
		hasTerm = err == nil
	}
	inCurrentTerm := func(createdAt *time.Time) bool {
		if !hasTerm {
			return true
		}
		if createdAt == nil {
			return false
		}
		if termStart != nil && createdAt.Before(*termStart) {
			return false
		}
		if termEnd != nil && createdAt.After(*termEnd) {
			return false
		}
		return true
	}

	openStatuses := map[string]bool{"SUBMITTED": true, "IN_REVIEW": true, "RETURNED": true}
	countedStatuses := map[string]bool{
		"SUBMITTED": true, "IN_REVIEW": true, "RETURNED": true,
		"APPROVED": true, "READY_TO_PRINT": true,
	}
	approved := map[int64]bool{}
	for _, r := range myRequests {
		if r.status == "APPROVED" {
			approved[r.processID] = true
		}
	}

	out := &StudentAccessData{Cards: []StudentAccessCard{}}
	now := time.Now()
	for _, p := range procs {
		if p.code == "PREREQ_WAIVER" {
			continue
		}
		if !showThesis && IsThesisProcess(p.code, p.title, p.d) {
			continue
		}
		hasOpen := false
		count := 0
		for _, r := range myRequests {
			if r.processID != p.id {
				continue
			}
			if openStatuses[r.status] {
				hasOpen = true
			}
			if countedStatuses[r.status] && inCurrentTerm(r.createdAt) {
				count++
			}
		}
		policy := policies[p.id]
		var prereqTitle *string
		var prereqApproved *bool
		if policy != nil && policy.PrereqProcessCode != nil && *policy.PrereqProcessCode != "" {
			found := false
			for _, cand := range procs {
				if strings.EqualFold(cand.code, *policy.PrereqProcessCode) {
					t := cand.title
					prereqTitle = &t
					a := approved[cand.id]
					prereqApproved = &a
					found = true
					break
				}
			}
			if !found {
				t := *policy.PrereqProcessCode
				prereqTitle = &t
				a := false
				prereqApproved = &a
			}
		}
		evaluation := EvaluateRequestAccess(policy, currentTermNo, count, hasOpen, prereqTitle, prereqApproved, now)
		cat := p.cat
		if cat == "" {
			cat = "عمومی"
		}
		out.Cards = append(out.Cards, StudentAccessCard{
			ID: p.id, Code: p.code, Title: p.title, Category: cat, Evaluation: evaluation,
		})
		if evaluation.Allowed {
			out.AllowedCount++
		}
	}
	return out, nil
}

// ── Rank (lib/student-rank-core.ts + student/rank/actions.ts) ──

type GradeRow struct {
	GradeValue  *float64
	Units       *float64
	GradeStatus string
	AffectsGpa  *int
	GradingType *string
}

type WeightedGpa struct {
	Gpa            *float64 `json:"gpa"`
	GradedUnits    float64  `json:"gradedUnits"`
	CountedCourses int      `json:"countedCourses"`
}

func round2(v float64) float64 {
	return math.Round((v+math.Nextafter(1, 2)-1)*100) / 100
}

func IsFinalGradeStatus(status string) bool {
	switch strings.TrimSpace(status) {
	case "FINALIZED", "EXEMPT", "PASSED_NO_GRADE":
		return true
	}
	return false
}

func RowCountsTowardWeightedGpa(row GradeRow) bool {
	if !IsFinalGradeStatus(row.GradeStatus) {
		return false
	}
	if row.GradingType != nil && *row.GradingType == "DESCRIPTIVE" {
		return false
	}
	if row.AffectsGpa != nil && *row.AffectsGpa == 0 {
		return false
	}
	if row.GradeValue == nil || row.Units == nil {
		return false
	}
	if *row.Units <= 0 || *row.GradeValue < 0 || *row.GradeValue > 20 {
		return false
	}
	return true
}

func ComputeWeightedGpa(rows []GradeRow) WeightedGpa {
	var weighted, units float64
	count := 0
	for _, row := range rows {
		if !RowCountsTowardWeightedGpa(row) {
			continue
		}
		weighted += *row.GradeValue * *row.Units
		units += *row.Units
		count++
	}
	if units <= 0 {
		return WeightedGpa{Gpa: nil, GradedUnits: 0, CountedCourses: 0}
	}
	gpa := round2(weighted / units)
	return WeightedGpa{Gpa: &gpa, GradedUnits: round2(units), CountedCourses: count}
}

type RankResult struct {
	Gpa              *float64 `json:"gpa"`
	Rank             *int     `json:"rank"`
	Total            int      `json:"total"`
	Percentile       *float64 `json:"percentile"`
	Band             string   `json:"band"`
	BandLabel        string   `json:"bandLabel"`
	AverageGpa       *float64 `json:"averageGpa"`
	DeltaFromAverage *float64 `json:"deltaFromAverage"`
	Scope            string   `json:"scope"`
	Label            string   `json:"label"`
}

func RankBandLabel(band string) string {
	switch band {
	case "TOP":
		return "بالاتر از میانگین گروه"
	case "ABOVE_AVERAGE":
		return "کمی بالاتر از میانگین گروه"
	case "NEAR_AVERAGE":
		return "نزدیک به میانگین گروه"
	case "BELOW_AVERAGE":
		return "زیر میانگین گروه"
	default:
		return "نامشخص"
	}
}

// ComputeRank mirrors computeRank (competition ranking, aggregate only).
func ComputeRank(myGpa *float64, groupGpas []float64) RankResult {
	var gpas []float64
	for _, v := range groupGpas {
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 20 {
			continue
		}
		gpas = append(gpas, round2(v))
	}
	total := len(gpas)
	var average *float64
	if total > 0 {
		sum := 0.0
		for _, g := range gpas {
			sum += g
		}
		a := round2(sum / float64(total))
		average = &a
	}
	if myGpa == nil || math.IsNaN(*myGpa) || *myGpa < 0 || *myGpa > 20 {
		return RankResult{
			Gpa: nil, Rank: nil, Total: total, Percentile: nil,
			Band: "UNKNOWN", BandLabel: RankBandLabel("UNKNOWN"),
			AverageGpa: average, DeltaFromAverage: nil,
		}
	}
	my := round2(*myGpa)
	higher, lower := 0, 0
	for _, g := range gpas {
		if g > my {
			higher++
		} else if g < my {
			lower++
		}
	}
	rank := higher + 1
	var percentile float64
	if total <= 1 {
		percentile = 100
	} else {
		percentile = round2(float64(lower) / float64(total-1) * 100)
	}
	var delta *float64
	band := "UNKNOWN"
	if average != nil {
		d := round2(my - *average)
		delta = &d
		switch {
		case percentile >= 75 || my >= *average+1:
			band = "TOP"
		case my > *average+0.1:
			band = "ABOVE_AVERAGE"
		case my < *average-0.1:
			band = "BELOW_AVERAGE"
		default:
			band = "NEAR_AVERAGE"
		}
	}
	return RankResult{
		Gpa: &my, Rank: &rank, Total: total, Percentile: &percentile,
		Band: band, BandLabel: RankBandLabel(band),
		AverageGpa: average, DeltaFromAverage: delta,
	}
}

type StudentRankData struct {
	Student struct {
		MajorID       *int64 `json:"majorId"`
		DegreeLevelID *int64 `json:"degreeLevelId"`
		UniversityID  *int64 `json:"universityId"`
	} `json:"student"`
	My         WeightedGpa `json:"my"`
	Major      RankResult  `json:"major"`
	University RankResult  `json:"university"`
}

var (
	ErrStudentNotFound   = errors.New("پروندهٔ دانشجویی یافت نشد.")
	ErrStudentUniversity = errors.New("دانشگاه پرونده مشخص نیست.")
)

// StudentRank mirrors getMyRankSnapshot.
func (s *Service) StudentRank(ctx context.Context, user *session.User) (*StudentRankData, error) {
	var studentID int64
	var majorID, degreeLevelID, universityID *int64
	err := s.Pool.QueryRow(ctx, `
		select id, "majorId", "degreeLevelId", "universityId"
		  from students where "userId" = $1 limit 1`, user.ID).
		Scan(&studentID, &majorID, &degreeLevelID, &universityID)
	if err != nil {
		return nil, ErrStudentNotFound
	}
	if universityID == nil {
		return nil, ErrStudentUniversity
	}

	rows, err := s.Pool.Query(ctx, `
		select e."gradeValue"::float8, e."gradeStatus", c.units::float8,
		       c."affectsGpa", c."gradingType"
		  from enrollments e
		  join course_offerings co on co.id = e."offeringId"
		  join courses c on c.id = co."courseId"
		 where e."studentId" = $1
		   and e."gradeStatus" in ('FINALIZED','EXEMPT','PASSED_NO_GRADE')`, studentID)
	if err != nil {
		return nil, err
	}
	var gradeRows []GradeRow
	for rows.Next() {
		var r GradeRow
		var status *string
		if err := rows.Scan(&r.GradeValue, &status, &r.Units, &r.AffectsGpa, &r.GradingType); err != nil {
			rows.Close()
			return nil, err
		}
		if status != nil {
			r.GradeStatus = *status
		}
		gradeRows = append(gradeRows, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	my := ComputeWeightedGpa(gradeRows)

	groupGpas := func(withMajor, withDegree bool) ([]float64, error) {
		q := `
			select case when sum(c.units::numeric) > 0
			        then round((sum(e."gradeValue"::numeric * c.units::numeric) / sum(c.units::numeric))::numeric, 2)
			        else null end::float8
			  from enrollments e
			  join course_offerings co on co.id = e."offeringId"
			  join courses c on c.id = co."courseId"
			  join students s on s.id = e."studentId"
			 where s."universityId" = $1`
		args := []any{*universityID}
		if withMajor && majorID != nil {
			args = append(args, *majorID)
			q += fmt.Sprintf(` and s."majorId" = $%d`, len(args))
		}
		if withDegree && degreeLevelID != nil {
			args = append(args, *degreeLevelID)
			q += fmt.Sprintf(` and s."degreeLevelId" = $%d`, len(args))
		}
		q += `
			   and e."gradeStatus" in ('FINALIZED','EXEMPT','PASSED_NO_GRADE')
			   and e."gradeValue" is not null and c.units is not null
			   and c.units::numeric > 0
			   and coalesce(c."affectsGpa",1) <> 0
			   and coalesce(c."gradingType",'NUMERIC') <> 'DESCRIPTIVE'
			   and e."gradeValue"::numeric >= 0 and e."gradeValue"::numeric <= 20
			 group by e."studentId"
			having sum(c.units::numeric) > 0`
		grows, err := s.Pool.Query(ctx, q, args...)
		if err != nil {
			return nil, err
		}
		defer grows.Close()
		var out []float64
		for grows.Next() {
			var g *float64
			if err := grows.Scan(&g); err != nil {
				return nil, err
			}
			if g != nil {
				out = append(out, *g)
			}
		}
		return out, grows.Err()
	}

	majorGpas, err := groupGpas(true, true)
	if err != nil {
		return nil, err
	}
	uniGpas, err := groupGpas(false, false)
	if err != nil {
		return nil, err
	}

	out := &StudentRankData{My: my}
	out.Student.MajorID = majorID
	out.Student.DegreeLevelID = degreeLevelID
	out.Student.UniversityID = universityID
	out.Major = ComputeRank(my.Gpa, majorGpas)
	out.Major.Scope = "major"
	if majorID != nil {
		out.Major.Label = "هم‌رشته (همان دانشگاه/رشته/مقطع)"
	} else {
		out.Major.Label = "هم‌دانشگاهی (رشته مشخص نیست)"
	}
	out.University = ComputeRank(my.Gpa, uniGpas)
	out.University.Scope = "university"
	out.University.Label = "کل دانشگاه"
	return out, nil
}
