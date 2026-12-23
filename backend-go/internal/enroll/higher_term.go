// ═══ «درخواست اخذ درس از ترم بالاتر» — port of lib/higher-term.ts ═══
//
// A higher-term course is hidden from the normal catalog
// (scopeOfferingsByCurriculum); this is the only sanctioned path to open
// it. Eligibility: ACTIVE file, term-mapped chart with a determinable
// ordinal, all previous-term courses passed, official GPA ≥
// ENROLL_HIGHER_TERM_MIN_GPA, all own-term courses taken. Graduating
// students (regulation isGraduating) are exempt from the GPA/previous/
// own-term conditions; per-course rules (prereq, class/exam conflict,
// capacity, unit cap) always apply.
package enroll

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"backend-go/internal/comms"
	"backend-go/internal/gpa"
	"backend-go/internal/scope"
)

type simpleClass struct {
	DayOfWeek int
	StartTime string
	EndTime   string
}

type simpleExam struct {
	ExamDate  string
	StartTime string
	EndTime   string
}

type simpleSched struct {
	Classes []simpleClass
	Exam    *simpleExam
}

type higherTermOccupied struct {
	OfferingID int64
	CourseID   int64
	Code       string
	Title      string
}

type higherTermState struct {
	Eligible                 bool
	Reasons                  []string
	GPA                      *float64
	MinGPA                   float64
	CurrentOrdinal           *int
	PreviousRemaining        []higherTermRemaining
	OwnTermMissing           []higherTermRemaining
	RegisteredUnits          float64
	CartUnits                float64
	PendingUnits             float64
	UsedUnits                float64
	CapUnits                 float64
	RemainingUnits           float64
	Graduating               bool
	RemainingUnitsToGraduate float64
	Occupied                 []higherTermOccupied
	OpenRequestCourseIDs     map[int64]bool
	RegisteredCourseIDs      map[int64]bool
	CartCourseIDs            map[int64]bool
	Prereq                   *PrereqContext
	Scope                    curriculumScope
	SchedMap                 map[int64]*simpleSched
}

type higherTermRemaining struct {
	Code     string
	Title    string
	Semester *int
}

// isBlockedHigherTermCourse ports isBlockedCourse (bachelor thesis and
// special courses are never takeable through enrollment).
func isBlockedHigherTermCourse(degreeLevelID *int64, code, title string) bool {
	if degreeLevelID != nil && *degreeLevelID == 1 && (strings.HasPrefix(code, "21") || strings.Contains(title, "پایان‌نامه")) {
		return true
	}
	return strings.Contains(title, "معرفی به استاد") || strings.Contains(title, "مطالعه فردی")
}

func (s *Service) loadSimpleSchedules(ctx context.Context, ids []int64) map[int64]*simpleSched {
	out := map[int64]*simpleSched{}
	if len(ids) == 0 {
		return out
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select "offeringId", "scheduleType", "dayOfWeek", "examDate"::text, "startTime"::text, "endTime"::text
		  from schedules where "offeringId" = any($1)`, ids)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var oid int64
		var typ string
		var dow *int
		var examDate, start, end *string
		if err := rows.Scan(&oid, &typ, &dow, &examDate, &start, &end); err != nil {
			continue
		}
		entry := out[oid]
		if entry == nil {
			entry = &simpleSched{}
			out[oid] = entry
		}
		st, et := "", ""
		if start != nil {
			st = *start
		}
		if end != nil {
			et = *end
		}
		if typ == "CLASS" && dow != nil {
			entry.Classes = append(entry.Classes, simpleClass{DayOfWeek: *dow, StartTime: st, EndTime: et})
		} else if typ == "EXAM" && examDate != nil && *examDate != "" {
			entry.Exam = &simpleExam{ExamDate: *examDate, StartTime: st, EndTime: et}
		}
	}
	return out
}

// findSchedConflicts ports findSchedConflicts.
func findSchedConflicts(a, b *simpleSched) (class, exam bool) {
	if a == nil || b == nil {
		return false, false
	}
	for _, c1 := range a.Classes {
		for _, c2 := range b.Classes {
			if c1.DayOfWeek == c2.DayOfWeek && timeOverlap(c1.StartTime, c1.EndTime, c2.StartTime, c2.EndTime) {
				class = true
			}
		}
	}
	if a.Exam != nil && b.Exam != nil && a.Exam.ExamDate == b.Exam.ExamDate {
		exam = timeOverlap(a.Exam.StartTime, a.Exam.EndTime, b.Exam.StartTime, b.Exam.EndTime)
	}
	return class, exam
}

// officialGPA computes the official GPA (calculateOfficialGPA) with the
// regulation config; totalUnits 0 means "not computed yet".
func (s *Service) officialGPA(ctx context.Context, studentID int64, regulationID, degreeLevelID *int64) (float64, float64) {
	cfg := LoadRegulationConfig(ctx, s.DB.Pool, regulationID, degreeLevelID)
	rows, err := s.DB.Pool.Query(ctx, `
		select c.code, c.units, e."gradeValue", e."gradeStatus", c."gradingType", c."affectsGpa", c."minPassedMark"
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1
		   and e."gradeStatus" in ('FINALIZED','EXEMPT','PASSED_NO_GRADE')`, studentID)
	if err != nil {
		return 0, 0
	}
	defer rows.Close()
	gpaRows := []gpa.Row{}
	for rows.Next() {
		var code string
		var units, grade, minMark *float64
		var gradeStatus, gradingType *string
		var affectsGpa *int
		if err := rows.Scan(&code, &units, &grade, &gradeStatus, &gradingType, &affectsGpa, &minMark); err != nil {
			continue
		}
		var unitsAny, gradeAny, minAny any
		if units != nil {
			unitsAny = *units
		}
		if grade != nil {
			gradeAny = *grade
		}
		if minMark != nil {
			minAny = *minMark
		}
		gpaRows = append(gpaRows, gpa.Row{
			Code: code, Units: unitsAny, GradeValue: gradeAny, GradeStatus: gradeStatus,
			GradingType: gradingType, AffectsGpa: affectsGpa, CourseMinMark: minAny,
		})
	}
	core := gpa.AggregateOfficialGpaRows(gpaRows, gpa.OfficialInput{
		PassingGrade: cfg.PassingGrade, RetakeMinGrade: cfg.RetakeMinGrade,
		Policy: cfg.Policy, DedupeRepeated: cfg.DedupeRepeated,
	})
	return core.GPA, core.TotalUnits
}

// loadHigherTermState ports loadHigherTermState: the single source used
// by both the enroll page summary and the request action validation.
func (s *Service) loadHigherTermState(ctx context.Context, studentID, termID int64) (*higherTermState, error) {
	var (
		uniID, majorID, degreeLevelID, regulationID *int64
		entryYear                                   int
		entryTerm                                   *int
		status                                      string
	)
	err := s.DB.Pool.QueryRow(ctx, `
		select "universityId", "majorId", "degreeLevelId", "regulationId", "entryYear", "entryTerm", status
		  from students where id = $1`, studentID).
		Scan(&uniID, &majorID, &degreeLevelID, &regulationID, &entryYear, &entryTerm, &status)
	if err != nil {
		return nil, actionErr("دانشجو یافت نشد")
	}
	var termCode string
	termFound := s.DB.Pool.QueryRow(ctx, `select "termCode" from academic_terms where id = $1`, termID).Scan(&termCode) == nil

	cscope := s.resolveCurriculumScope(ctx, studentID)
	prereq, err := BuildPrereqContext(ctx, s.DB.Pool, studentID)
	if err != nil {
		prereq = &PrereqContext{Passed: map[string]float64{}, RuleByCourse: map[int64]*LogicCondition{}, Titles: map[string]string{}}
	}

	minGpa := s.Settings.GetNumber(ctx, "ENROLL_HIGHER_TERM_MIN_GPA", 16)
	gpaVal, totalUnits := s.officialGPA(ctx, studentID, regulationID, degreeLevelID)
	var gpaPtr *float64
	if totalUnits > 0 {
		gpaPtr = &gpaVal
	}

	var ordinal *int
	if termFound {
		ordinal = scope.TermOrdinalForEntry(&entryYear, entryTerm, termCode)
	}

	// Chart courses (code/title) for previous/own-term assessment.
	type chartCourse struct {
		id    int64
		code  string
		title string
	}
	chart := []chartCourse{}
	if len(cscope.CourseIDs) > 0 {
		ids := make([]int64, 0, len(cscope.CourseIDs))
		for id := range cscope.CourseIDs {
			ids = append(ids, id)
		}
		if rows, qerr := s.DB.Pool.Query(ctx, `select id, code, title from courses where id = any($1)`, ids); qerr == nil {
			for rows.Next() {
				var c chartCourse
				if rows.Scan(&c.id, &c.code, &c.title) == nil {
					chart = append(chart, c)
				}
			}
			rows.Close()
		}
	}

	// Visible term offerings (own-term offered detection).
	ownTermOffered := map[int64]bool{}
	if termFound && cscope.Resolved && cscope.PlanningMode == "TERM_MAPPED" && ordinal != nil {
		rows, qerr := s.DB.Pool.Query(ctx, `
			select o."courseId", c.code, c.title, o."targetDegreeLevelId", o."targetMajorId",
			       o."entryYearStart", o."entryYearEnd", o."entryTermStart", o."entryTermEnd"
			  from course_offerings o join courses c on c.id = o."courseId"
			 where o."termId" = $1 and o."isActive" = 1 and ($2::bigint is null or o."universityId" = $2)`,
			termID, uniID)
		if qerr == nil {
			stuScope := StudentScope{DegreeLevelID: degreeLevelID, MajorID: majorID, EntryYear: entryYear, EntryTerm: entryTerm}
			for rows.Next() {
				var courseID int64
				var code, title string
				var tDeg, tMajor *int64
				var eyS, eyE, etS, etE *int
				if rows.Scan(&courseID, &code, &title, &tDeg, &tMajor, &eyS, &eyE, &etS, &etE) != nil {
					continue
				}
				if !OfferingVisible(Targeting{
					TargetDegreeLevelID: tDeg, TargetMajorID: tMajor,
					EntryYearStart: eyS, EntryYearEnd: eyE, EntryTermStart: etS, EntryTermEnd: etE,
				}, stuScope) {
					continue
				}
				if isBlockedHigherTermCourse(degreeLevelID, code, title) {
					continue
				}
				if rec := cscope.Recommended[courseID]; rec != nil && *rec == *ordinal {
					ownTermOffered[courseID] = true
				}
			}
			rows.Close()
		}
	}

	// Registered / cart / open requests of this term.
	loadOccupied := func(query string, args ...any) []struct {
		higherTermOccupied
		units float64
	} {
		out := []struct {
			higherTermOccupied
			units float64
		}{}
		rows, qerr := s.DB.Pool.Query(ctx, query, args...)
		if qerr != nil {
			return out
		}
		defer rows.Close()
		for rows.Next() {
			var r struct {
				higherTermOccupied
				units float64
			}
			if rows.Scan(&r.OfferingID, &r.CourseID, &r.Code, &r.Title, &r.units) == nil {
				out = append(out, r)
			}
		}
		return out
	}
	regRows := loadOccupied(`
		select e."offeringId", o."courseId", c.code, c.title, c.units
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1 and o."termId" = $2
		   and e.status in ('REGISTERED','PENDING_COUNCIL','FINALIZED','WAITLISTED')`, studentID, termID)
	cartRows := loadOccupied(`
		select ci."offeringId", o."courseId", c.code, c.title, c.units
		  from cart_items ci
		  join course_offerings o on o.id = ci."offeringId"
		  join courses c on c.id = o."courseId"
		 where ci."studentId" = $1 and o."termId" = $2`, studentID, termID)
	openRows := loadOccupied(`
		select b."offeringId", o."courseId", c.code, c.title, c.units
		  from enroll_bypass_requests b
		  join course_offerings o on o.id = b."offeringId"
		  join courses c on c.id = o."courseId"
		 where b."studentId" = $1 and b."termId" = $2
		   and b.status in ('PENDING_MANAGER','ESCALATED_EXPERT')`, studentID, termID)

	st := &higherTermState{
		MinGPA: minGpa, GPA: gpaPtr, CurrentOrdinal: ordinal,
		PreviousRemaining: []higherTermRemaining{}, OwnTermMissing: []higherTermRemaining{},
		OpenRequestCourseIDs: map[int64]bool{}, RegisteredCourseIDs: map[int64]bool{},
		CartCourseIDs: map[int64]bool{}, Prereq: prereq, Scope: cscope,
	}
	occupiedMap := map[int64]higherTermOccupied{}
	sum := func(rows []struct {
		higherTermOccupied
		units float64
	}, set map[int64]bool) float64 {
		total := 0.0
		for _, r := range rows {
			set[r.CourseID] = true
			occupiedMap[r.OfferingID] = r.higherTermOccupied
			total += r.units
		}
		return total
	}
	st.RegisteredUnits = sum(regRows, st.RegisteredCourseIDs)
	st.CartUnits = sum(cartRows, st.CartCourseIDs)
	st.PendingUnits = sum(openRows, st.OpenRequestCourseIDs)
	st.UsedUnits = st.RegisteredUnits + st.CartUnits + st.PendingUnits
	for _, occ := range occupiedMap {
		st.Occupied = append(st.Occupied, occ)
	}
	occIDs := make([]int64, 0, len(st.Occupied))
	for _, occ := range st.Occupied {
		occIDs = append(occIDs, occ.OfferingID)
	}
	st.SchedMap = s.loadSimpleSchedules(ctx, occIDs)

	st.CapUnits = 20
	if summary, rerr := EvaluateStudentRegulationStatus(ctx, s.DB.Pool, studentID, &termID); rerr == nil && summary != nil {
		if summary.EffectiveMaxUnits > 0 {
			st.CapUnits = summary.EffectiveMaxUnits
		}
		st.Graduating = summary.IsGraduating
		st.RemainingUnitsToGraduate = math.Round(math.Max(0, summary.TotalRequiredUnits-summary.PassedUnits)*100) / 100
	}
	st.RemainingUnits = math.Max(0, st.CapUnits-st.UsedUnits)

	if cscope.Resolved && cscope.PlanningMode == "TERM_MAPPED" && ordinal != nil {
		satisfied := map[int64]bool{}
		for id := range st.RegisteredCourseIDs {
			satisfied[id] = true
		}
		for id := range st.CartCourseIDs {
			satisfied[id] = true
		}
		for id := range st.OpenRequestCourseIDs {
			satisfied[id] = true
		}
		for _, c := range chart {
			rec := cscope.Recommended[c.id]
			if rec == nil {
				continue
			}
			_, passed := prereq.Passed[c.code]
			switch {
			case *rec < *ordinal:
				if !passed && !satisfied[c.id] {
					st.PreviousRemaining = append(st.PreviousRemaining, higherTermRemaining{Code: c.code, Title: c.title, Semester: rec})
				}
			case *rec == *ordinal:
				if !passed && !satisfied[c.id] && ownTermOffered[c.id] {
					st.OwnTermMissing = append(st.OwnTermMissing, higherTermRemaining{Code: c.code, Title: c.title})
				}
			}
		}
	}

	reasons := []string{}
	if status != "ACTIVE" {
		reasons = append(reasons, "وضعیت پروندهٔ دانشجویی شما فعال نیست؛ امکان درخواست اخذ از ترم بالاتر وجود ندارد.")
	}
	if !cscope.Resolved {
		reasons = append(reasons, "چارت تحصیلی مصوب برای شما قابل اعمال نیست؛ ابتدا به مدیر گروه مراجعه کنید.")
	} else if cscope.PlanningMode != "TERM_MAPPED" {
		reasons = append(reasons, "چارت تحصیلی شما ترم‌بندی‌شده نیست؛ در این حالت دروس ترم بالاتر معنا ندارد.")
	}
	if termFound && ordinal == nil {
		reasons = append(reasons, "شمارهٔ ترم تحصیلی شما قابل تعیین نیست.")
	}
	if !st.Graduating {
		if len(st.PreviousRemaining) > 0 {
			names := []string{}
			for i, c := range st.PreviousRemaining {
				if i >= 4 {
					break
				}
				names = append(names, "«"+c.Title+"»")
			}
			ellipsis := ""
			if len(st.PreviousRemaining) > 4 {
				ellipsis = " و …"
			}
			reasons = append(reasons, fmt.Sprintf(
				"هنوز %s درس از ترم‌های قبل را نگذرانده‌اید (%s%s)؛ ابتدا باید دروس ترم‌های قبل را بگذرانید.",
				faNum(float64(len(st.PreviousRemaining))), strings.Join(names, "، "), ellipsis))
		}
		if gpaPtr == nil {
			reasons = append(reasons, fmt.Sprintf(
				"معدل کل شما هنوز محاسبه نشده است؛ حداقل معدل لازم برای این درخواست %s است.", faNum(minGpa)))
		} else if *gpaPtr < minGpa {
			reasons = append(reasons, fmt.Sprintf(
				"معدل کل شما (%s) کمتر از حداقل معدل لازم (%s) برای اخذ درس از ترم بالاتر است.",
				faNum(*gpaPtr), faNum(minGpa)))
		}
		if len(st.OwnTermMissing) > 0 {
			names := []string{}
			for i, c := range st.OwnTermMissing {
				if i >= 4 {
					break
				}
				names = append(names, "«"+c.Title+"»")
			}
			ellipsis := ""
			if len(st.OwnTermMissing) > 4 {
				ellipsis = " و …"
			}
			reasons = append(reasons, fmt.Sprintf(
				"هنوز همهٔ دروس ترم جاری خود را اخذ نکرده‌اید: %s درس (%s%s) در سبد یا ثبت‌نام شما نیست.",
				faNum(float64(len(st.OwnTermMissing))), strings.Join(names, "، "), ellipsis))
		}
	}
	st.Reasons = reasons
	st.Eligible = len(reasons) == 0
	return st, nil
}

type higherTermTarget struct {
	ID       int64
	CourseID int64
	Code     string
	Title    string
	Units    float64
	Capacity int
	Enrolled int
}

type higherTermCheck struct {
	OK               bool
	Reasons          []string
	PrereqMet        bool
	ClassConflict    *string
	ExamConflict     *string
	CapacityFull     bool
	AlreadyRequested bool
}

var higherTermDayFa = []string{"شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنج‌شنبه", "جمعه"}

// checkHigherTermOffering ports checkHigherTermOffering.
func checkHigherTermOffering(st *higherTermState, target higherTermTarget, targetSched *simpleSched) higherTermCheck {
	local := []string{}
	rec := st.Scope.Recommended[target.CourseID]
	switch {
	case !st.Scope.Resolved:
		local = append(local, "چارت تحصیلی مصوب برای شما قابل اعمال نیست.")
	case st.Scope.PlanningMode != "TERM_MAPPED":
		local = append(local, "چارت تحصیلی شما ترم‌بندی‌شده نیست.")
	case rec == nil:
		local = append(local, "این درس در چارت شما ترم پیشنهادی ندارد و «ترم بالاتر» محسوب نمی‌شود.")
	case st.CurrentOrdinal != nil && *rec <= *st.CurrentOrdinal:
		local = append(local, "این درس متعلق به ترم بالاتر از ترم جاری شما نیست.")
	}
	if st.Scope.Granted[target.CourseID] {
		local = append(local, "این درس قبلاً توسط مدیر گروه به شما تخصیص داده شده است؛ از فهرست اصلی دروس قابل انتخاب است.")
	}
	if _, passed := st.Prereq.Passed[target.Code]; passed {
		local = append(local, "این درس را قبلاً گذرانده‌اید.")
	}
	alreadyRequested := st.OpenRequestCourseIDs[target.CourseID]
	switch {
	case st.RegisteredCourseIDs[target.CourseID]:
		local = append(local, "این درس را در همین ترم ثبت‌نام کرده‌اید.")
	case st.CartCourseIDs[target.CourseID]:
		local = append(local, "این درس هم‌اکنون در سبد انتخاب واحد شماست.")
	case alreadyRequested:
		local = append(local, "برای این درس یک درخواست باز دارید.")
	}

	prereqMet := true
	if node := st.Prereq.RuleByCourse[target.CourseID]; node != nil {
		ok, missing := EvaluateLogicTreeCtx(node, st.Prereq.Passed, st.Prereq.EvalCtx())
		prereqMet = ok
		if !ok {
			names := []string{}
			for _, code := range missing {
				name := code
				if t, has := st.Prereq.Titles[code]; has && t != "" {
					name = t
				}
				names = append(names, "«"+name+"»")
			}
			msg := "پیش‌نیازهای این درس را نگذرانده‌اید"
			if len(names) > 0 {
				msg += ": " + strings.Join(names, "، ")
			}
			local = append(local, msg+".")
		}
	}

	capacityFull := target.Capacity > 0 && target.Enrolled >= target.Capacity
	if capacityFull {
		local = append(local, "ظرفیت این گروه تکمیل است؛ برای اخذ از ترم بالاتر باید صندلی خالی وجود داشته باشد.")
	}

	var classConflict, examConflict *string
	if targetSched != nil {
		for _, occ := range st.Occupied {
			if occ.CourseID == target.CourseID {
				continue
			}
			occSched := st.SchedMap[occ.OfferingID]
			if occSched == nil {
				continue
			}
			classC, examC := findSchedConflicts(targetSched, occSched)
			if classC && classConflict == nil {
				dayName, timeLabel := "", ""
				for _, tc := range targetSched.Classes {
					hit := false
					for _, oc := range occSched.Classes {
						if oc.DayOfWeek == tc.DayOfWeek && timeOverlap(tc.StartTime, tc.EndTime, oc.StartTime, oc.EndTime) {
							hit = true
						}
					}
					if hit {
						if tc.DayOfWeek >= 0 && tc.DayOfWeek < len(higherTermDayFa) {
							dayName = higherTermDayFa[tc.DayOfWeek]
						} else {
							dayName = fmt.Sprintf("روز %s", faNum(float64(tc.DayOfWeek)))
						}
						timeLabel = clock5(tc.StartTime) + " تا " + clock5(tc.EndTime)
						break
					}
				}
				msg := "تداخل کلاسی با «" + occ.Title + "»"
				if dayName != "" {
					msg += " (" + dayName + " ساعت " + timeLabel + ")"
				}
				classConflict = &msg
			}
			if examC && examConflict == nil {
				examDate := ""
				if targetSched.Exam != nil {
					examDate = targetSched.Exam.ExamDate
				}
				msg := "تداخل امتحانی با «" + occ.Title + "» در تاریخ " + examDate
				examConflict = &msg
			}
		}
		if classConflict != nil {
			local = append(local, *classConflict+" — امکان اخذ هم‌زمان این دو درس وجود ندارد.")
		}
		if examConflict != nil {
			local = append(local, *examConflict+" — امکان اخذ هم‌زمان این دو درس وجود ندارد.")
		}
	}

	if st.UsedUnits+target.Units > st.CapUnits {
		local = append(local, fmt.Sprintf(
			"سقف واحد مجاز این ترم %s واحد است؛ با احتساب دروس ثبت‌شده، سبد و درخواست‌های باز شما %s واحد استفاده شده و %s واحد جا دارد؛ این درس %s واحد است.",
			faNum(st.CapUnits), faNum(st.UsedUnits), faNum(st.RemainingUnits), faNum(target.Units)))
	}

	reasons := append(append([]string{}, st.Reasons...), local...)
	seen := map[string]bool{}
	deduped := []string{}
	for _, r := range reasons {
		if !seen[r] {
			seen[r] = true
			deduped = append(deduped, r)
		}
	}
	return higherTermCheck{
		OK: st.Eligible && len(local) == 0, Reasons: deduped, PrereqMet: prereqMet,
		ClassConflict: classConflict, ExamConflict: examConflict,
		CapacityFull: capacityFull, AlreadyRequested: alreadyRequested,
	}
}

// HigherTermEligibility is the page summary (HigherTermEligibility).
type HigherTermEligibility struct {
	Eligible                 bool     `json:"eligible"`
	Reasons                  []string `json:"reasons"`
	GPA                      *float64 `json:"gpa"`
	MinGPA                   float64  `json:"minGpa"`
	UsedUnits                float64  `json:"usedUnits"`
	CapUnits                 float64  `json:"capUnits"`
	RemainingUnits           float64  `json:"remainingUnits"`
	Graduating               bool     `json:"graduating"`
	RemainingUnitsToGraduate float64  `json:"remainingUnitsToGraduate"`
	CurrentOrdinal           *int     `json:"currentOrdinal"`
	PreviousRemainingCount   int      `json:"previousRemainingCount"`
	OwnTermMissingCount      int      `json:"ownTermMissingCount"`
}

// HigherTermOffering is a higher-term catalog item.
type HigherTermOffering struct {
	OfferingOfferable
	RecommendedSemester int      `json:"recommendedSemester"`
	ClassConflict       *string  `json:"classConflict"`
	ExamConflict        *string  `json:"examConflict"`
	CapacityFull        bool     `json:"capacityFull"`
	AlreadyRequested    bool     `json:"alreadyRequested"`
	CheckReasons        []string `json:"checkReasons"`
}

// passedInProgressCourseIDs ports the page's passed/inProgress sets.
func (s *Service) passedInProgressCourseIDs(ctx context.Context, studentID int64) (map[int64]bool, map[int64]bool) {
	passed := map[int64]bool{}
	inProgress := map[int64]bool{}
	rows, err := s.DB.Pool.Query(ctx, `
		select c.id, e."gradeValue", e.status, c."gradingType", c."affectsGpa", c."minPassedMark"
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1`, studentID)
	if err != nil {
		return passed, inProgress
	}
	defer rows.Close()
	for rows.Next() {
		var cid int64
		var grade, minMark *float64
		var status, gradingType *string
		var affectsGpa *int
		if rows.Scan(&cid, &grade, &status, &gradingType, &affectsGpa, &minMark) != nil {
			continue
		}
		isDescriptive := (gradingType != nil && *gradingType == "DESCRIPTIVE") || (affectsGpa != nil && *affectsGpa == 0)
		bar := 10.0
		if minMark != nil {
			bar = *minMark
		}
		isPassed := (status != nil && *status == "EQUIV_PASSED") ||
			(grade != nil && ((isDescriptive && *grade != 0) || (!isDescriptive && *grade >= bar)))
		if isPassed {
			passed[cid] = true
			continue
		}
		if status != nil && *status == "DROPPED" {
			continue
		}
		if grade == nil && status != nil {
			switch *status {
			case "REGISTERED", "FINALIZED", "WAITLISTED", "PENDING_COUNCIL":
				inProgress[cid] = true
			}
		}
	}
	return passed, inProgress
}

// attachHigherTerm fills resp.HigherTerm* (page.tsx assembly). Called at
// the end of GetEnrollPage with the visible/scoped catalog in hand.
func (s *Service) attachHigherTerm(ctx context.Context, resp *EnrollPageResponse, me *studentRow, termID int64,
	visible, scoped []rawOffering, cscope curriculumScope, ordinal *int,
	classMap map[int64][]ClassSlot, examMap map[int64]*ExamSlot, prereq *PrereqContext) {
	resp.HigherTermOfferings = []HigherTermOffering{}
	if !cscope.Resolved || cscope.PlanningMode != "TERM_MAPPED" || ordinal == nil {
		return
	}
	scopedIDs := map[int64]bool{}
	for _, o := range scoped {
		scopedIDs[o.ID] = true
	}
	passedIDs, inProgressIDs := s.passedInProgressCourseIDs(ctx, me.ID)
	candidates := []rawOffering{}
	for _, o := range visible {
		if scopedIDs[o.ID] {
			continue
		}
		rec := cscope.Recommended[o.CourseID]
		if rec == nil || *rec <= *ordinal {
			continue
		}
		if cscope.Granted[o.CourseID] || passedIDs[o.CourseID] || inProgressIDs[o.CourseID] {
			continue
		}
		if prereq != nil {
			if _, ok := prereq.Passed[o.Code]; ok {
				continue
			}
		}
		if isBlockedHigherTermCourse(me.DegreeLevelID, o.Code, o.Title) {
			continue
		}
		candidates = append(candidates, o)
	}
	if len(candidates) == 0 {
		return
	}
	state, err := s.loadHigherTermState(ctx, me.ID, termID)
	if err != nil {
		return
	}
	resp.HigherTermEligibility = &HigherTermEligibility{
		Eligible: state.Eligible, Reasons: state.Reasons, GPA: state.GPA, MinGPA: state.MinGPA,
		UsedUnits: state.UsedUnits, CapUnits: state.CapUnits, RemainingUnits: state.RemainingUnits,
		Graduating: state.Graduating, RemainingUnitsToGraduate: state.RemainingUnitsToGraduate,
		CurrentOrdinal:         state.CurrentOrdinal,
		PreviousRemainingCount: len(state.PreviousRemaining), OwnTermMissingCount: len(state.OwnTermMissing),
	}
	candIDs := make([]int64, 0, len(candidates))
	for _, o := range candidates {
		candIDs = append(candIDs, o.ID)
	}
	schedMap := s.loadSimpleSchedules(ctx, candIDs)
	profNames := s.loadProfessorNames(ctx, candidates)
	for _, o := range candidates {
		check := checkHigherTermOffering(state, higherTermTarget{
			ID: o.ID, CourseID: o.CourseID, Code: o.Code, Title: o.Title,
			Units: o.Units, Capacity: o.Capacity, Enrolled: o.Enrolled,
		}, schedMap[o.ID])
		item := HigherTermOffering{
			RecommendedSemester: *cscope.Recommended[o.CourseID],
			ClassConflict:       check.ClassConflict,
			ExamConflict:        check.ExamConflict,
			CapacityFull:        check.CapacityFull,
			AlreadyRequested:    check.AlreadyRequested,
			CheckReasons:        check.Reasons,
		}
		item.ID = o.ID
		item.CourseID = o.CourseID
		item.Code = o.Code
		item.Title = o.Title
		item.Units = o.Units
		item.Capacity = o.Capacity
		item.Enrolled = o.Enrolled
		item.Group = o.Group
		item.Professor = "نامشخص"
		if o.ProfessorID != nil {
			if n, ok := profNames[*o.ProfessorID]; ok && n != "" {
				item.Professor = n
			}
		}
		item.PrereqMet = check.PrereqMet
		if prereq != nil {
			if rule := prereq.RuleByCourse[o.CourseID]; rule != nil {
				if label := FormatPrereq(rule, prereq.Titles); label != "" {
					item.Prereq = &label
				}
			}
		}
		item.ClassSchedules = classMap[o.ID]
		if item.ClassSchedules == nil {
			item.ClassSchedules = []ClassSlot{}
		}
		item.ExamSchedule = examMap[o.ID]
		resp.HigherTermOfferings = append(resp.HigherTermOfferings, item)
	}
}

// RequestHigherTerm ports requestHigherTermAction: enrollment write gate,
// ACTIVE file, offering scope/targeting, full state+check validation,
// then a HIGHER_TERM bypass request (seat reserved by createBypass).
func (s *Service) RequestHigherTerm(ctx context.Context, studentID, offeringID int64) error {
	termID, uni, err := s.currentTermForStudent(ctx, studentID)
	if err != nil {
		return actionErr("ترم جاری یافت نشد.")
	}
	if open, msg := comms.AssertTermWindowOpen(ctx, s.DB.Pool, &uni, &termID, "ENROLL", "STUDENT", false, time.Now()); !open {
		return actionErr(msg)
	}
	var status string
	var degreeLevelID, majorID *int64
	var entryYear int
	var entryTerm *int
	if err := s.DB.Pool.QueryRow(ctx, `
		select status, "degreeLevelId", "majorId", "entryYear", "entryTerm" from students where id = $1`, studentID).
		Scan(&status, &degreeLevelID, &majorID, &entryYear, &entryTerm); err != nil {
		return actionErr("دانشجو یافت نشد")
	}
	if status != "ACTIVE" {
		return actionErr("وضعیت پروندهٔ دانشجویی شما فعال نیست؛ امکان درخواست اخذ از ترم بالاتر وجود ندارد.")
	}
	var studentUni *int64
	_ = s.DB.Pool.QueryRow(ctx, `select "universityId" from students where id = $1`, studentID).Scan(&studentUni)
	off, err := s.offeringInMyScope(ctx, studentUni, termID, offeringID)
	if err != nil {
		return err
	}
	if !OfferingVisible(Targeting{
		TargetDegreeLevelID: off.TargetDegreeLevelID, TargetMajorID: off.TargetMajorID,
		EntryYearStart: off.EntryYearStart, EntryYearEnd: off.EntryYearEnd,
		EntryTermStart: off.EntryTermStart, EntryTermEnd: off.EntryTermEnd,
	}, StudentScope{DegreeLevelID: degreeLevelID, MajorID: majorID, EntryYear: entryYear, EntryTerm: entryTerm}) {
		return actionErr("این ارائه به مقطع/رشته/سال ورودی شما اختصاص ندارد.")
	}
	var target higherTermTarget
	err = s.DB.Pool.QueryRow(ctx, `
		select o.id, o."courseId", c.code, c.title, c.units, o.capacity, o."enrolledCount"
		  from course_offerings o join courses c on c.id = o."courseId"
		 where o.id = $1`, offeringID).
		Scan(&target.ID, &target.CourseID, &target.Code, &target.Title, &target.Units, &target.Capacity, &target.Enrolled)
	if err != nil {
		return actionErr("درس ارائه‌شده یافت نشد.")
	}
	state, err := s.loadHigherTermState(ctx, studentID, termID)
	if err != nil {
		return err
	}
	schedMap := s.loadSimpleSchedules(ctx, []int64{offeringID})
	check := checkHigherTermOffering(state, target, schedMap[offeringID])
	if !check.OK {
		return actionErr(strings.Join(check.Reasons, " "))
	}
	return s.createBypassRequest(ctx, studentID, offeringID, "HIGHER_TERM")
}
