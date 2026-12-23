// ═══ Term-plan templates (0146) — port of admin/curriculum/actions/term-plan.ts
// + lib/term-plan-from-transcript.ts + lib/course-equivalence-map.ts (index
// subset). Roles: EDITORS (ADMIN/EDU_EXPERT) + DEP_HEAD; every version read
// goes through the tenant guard of getVersionOrThrow/assertVersionTenant. ═══
package edu

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"backend-go/internal/scope"
	"backend-go/internal/session"
)

// ── Version + tenant guard ──

type termPlanVersion struct {
	ID            int64
	MajorID       int64
	DegreeLevelID int64
	VersionCode   string
	Title         string
	Status        string
	PlanningMode  string
	EntryYearFrom int
	EntryYearTo   *int
	EntryTermID   *int64
	UniversityID  *int64
}

// termPlanVersionOrThrow ports getVersionOrThrow + assertVersionTenant:
// owner = version.universityId, else major's university; must equal the
// active university, fail-closed with the reference messages.
func (s *Service) termPlanVersionOrThrow(ctx context.Context, user *session.User, uniCookie string, versionID int64) (*termPlanVersion, error) {
	var v termPlanVersion
	var mode *string
	err := s.Pool.QueryRow(ctx, `
		select id, "majorId", "degreeLevelId", "versionCode", title, status,
		       "planningMode", "entryYearFrom", "entryYearTo", "entryTermId", "universityId"
		  from curriculum_versions where id = $1`, versionID).
		Scan(&v.ID, &v.MajorID, &v.DegreeLevelID, &v.VersionCode, &v.Title, &v.Status,
			&mode, &v.EntryYearFrom, &v.EntryYearTo, &v.EntryTermID, &v.UniversityID)
	if err != nil {
		return nil, errors.New("نسخهٔ برنامهٔ درسی یافت نشد.")
	}
	v.PlanningMode = NormalizePlanningMode(deref(mode))
	actingUniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil || actingUniID <= 0 {
		return nil, errors.New("دانشگاه فعال مشخص نیست.")
	}
	ownerUniID := v.UniversityID
	if ownerUniID == nil || *ownerUniID <= 0 {
		var majorUni *int64
		_ = s.Pool.QueryRow(ctx, `select "universityId" from majors where id = $1`, v.MajorID).Scan(&majorUni)
		ownerUniID = majorUni
	}
	if ownerUniID == nil || *ownerUniID <= 0 {
		return nil, errors.New("دانشگاهِ مالکِ این نسخهٔ چارت مشخص نیست؛ نسخه باید به یک دانشگاه تعلق داشته باشد.")
	}
	if *ownerUniID != actingUniID {
		return nil, errors.New("این نسخهٔ چارت متعلق به دانشگاه دیگری است.")
	}
	// Reference stores v.universityId (may be NULL) on templates/offerings;
	// keep the resolved owner for equivalence-bank scoping (?? 1 there).
	uni := *ownerUniID
	v.UniversityID = &uni
	return &v, nil
}

// ── Equivalence index (course-equivalence-map subset) ──

var equivSep = regexp.MustCompile(`[,،|;\s]+`)

// parseEquivalentCodes: split, trim, uppercase, dedupe (reference).
func parseEquivalentCodes(raw *string) []string {
	out := []string{}
	if raw == nil {
		return out
	}
	for _, part := range equivSep.Split(*raw, -1) {
		c := strings.ToUpper(strings.TrimSpace(part))
		if c == "" {
			continue
		}
		found := false
		for _, o := range out {
			if o == c {
				found = true
			}
		}
		if !found {
			out = append(out, c)
		}
	}
	return out
}

type equivCourseRow struct {
	ID    int64
	Code  string
	Equiv *string
}

// buildEquivalenceIndex: symmetric transitive closure via union-find;
// byId excludes self, singletons omitted.
func buildEquivalenceIndex(rows []equivCourseRow) map[int64]map[int64]bool {
	byCode := map[string]int64{}
	for _, r := range rows {
		if strings.TrimSpace(r.Code) != "" {
			byCode[strings.ToUpper(strings.TrimSpace(r.Code))] = r.ID
		}
	}
	parent := map[int64]int64{}
	var find func(x int64) int64
	find = func(x int64) int64 {
		p, ok := parent[x]
		if !ok {
			parent[x] = x
			return x
		}
		if p == x {
			return x
		}
		root := find(p)
		parent[x] = root
		return root
	}
	union := func(a, b int64) {
		ra, rb := find(a), find(b)
		if ra != rb {
			parent[rb] = ra
		}
	}
	for _, r := range rows {
		selfCode := strings.ToUpper(strings.TrimSpace(r.Code))
		for _, code := range parseEquivalentCodes(r.Equiv) {
			if code == selfCode {
				continue
			}
			if otherID, ok := byCode[code]; ok {
				union(r.ID, otherID)
			}
		}
	}
	groups := map[int64][]int64{}
	for _, r := range rows {
		root := find(r.ID)
		groups[root] = append(groups[root], r.ID)
	}
	byID := map[int64]map[int64]bool{}
	for _, g := range groups {
		if len(g) < 2 {
			continue
		}
		for _, id := range g {
			set := map[int64]bool{}
			for _, x := range g {
				if x != id {
					set[x] = true
				}
			}
			byID[id] = set
		}
	}
	return byID
}

func expandPassedCourseIDs(passed map[int64]bool, index map[int64]map[int64]bool) map[int64]bool {
	out := map[int64]bool{}
	for id := range passed {
		out[id] = true
		for e := range index[id] {
			out[e] = true
		}
	}
	return out
}

func (s *Service) equivalenceIndexForUni(ctx context.Context, uniID int64) map[int64]map[int64]bool {
	rows, err := s.Pool.Query(ctx, `
		select id, code, "equivalentCourseCodes" from courses where "universityId" = $1`, uniID)
	if err != nil {
		return map[int64]map[int64]bool{}
	}
	defer rows.Close()
	list := []equivCourseRow{}
	for rows.Next() {
		var r equivCourseRow
		if err := rows.Scan(&r.ID, &r.Code, &r.Equiv); err == nil {
			list = append(list, r)
		}
	}
	return buildEquivalenceIndex(list)
}

// ── Chart + passing grade ──

type termPlanChartCourse struct {
	CourseID int64
	Code     string
	Title    string
	Units    float64
	RoleType string
}

func (s *Service) loadVersionChart(ctx context.Context, versionID int64) []termPlanChartCourse {
	rows, err := s.Pool.Query(ctx, `
		select cc."courseId", c.code, c.title, c.units::float8, cc."roleType"
		  from curriculum_courses cc
		  join courses c on c.id = cc."courseId"
		 where cc."curriculumVersionId" = $1`, versionID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := []termPlanChartCourse{}
	for rows.Next() {
		var c termPlanChartCourse
		var units *float64
		if err := rows.Scan(&c.CourseID, &c.Code, &c.Title, &units, &c.RoleType); err == nil {
			if units != nil {
				c.Units = *units
			}
			out = append(out, c)
		}
	}
	return out
}

// passingGrade ports term-plan-from-transcript passingGrade.
func passingGrade(grade *float64, gradingType *string, affectsGpa *int, minPassedMark *float64, status string) bool {
	if status == "EQUIV_PASSED" {
		return true
	}
	isDesc := (gradingType != nil && *gradingType == "DESCRIPTIVE") || (affectsGpa != nil && *affectsGpa == 0)
	minMark := 10.0
	if minPassedMark != nil {
		minMark = *minPassedMark
	}
	if grade == nil {
		return false
	}
	if isDesc {
		return *grade != 0
	}
	return *grade >= minMark
}

// ── Transcript-plan candidates / proposal ──

type TranscriptPlanCandidate struct {
	StudentID          int64    `json:"studentId"`
	StudentCode        string   `json:"studentCode"`
	FullName           string   `json:"fullName"`
	EntryYear          int      `json:"entryYear"`
	EntryTerm          *int     `json:"entryTerm"`
	Status             string   `json:"status"`
	PassedChartCourses int      `json:"passedChartCourses"`
	TotalChartCourses  int      `json:"totalChartCourses"`
	CoveragePercent    float64  `json:"coveragePercent"`
	GPA                *float64 `json:"gpa"`
}

type TranscriptPlanItem struct {
	CourseID         int64    `json:"courseId"`
	CourseCode       string   `json:"courseCode"`
	CourseTitle      string   `json:"courseTitle"`
	Units            float64  `json:"units"`
	RoleType         string   `json:"roleType"`
	ProposedSemester *int     `json:"proposedSemester"`
	SourceTermCode   *string  `json:"sourceTermCode"`
	SourceCourseCode *string  `json:"sourceCourseCode"`
	ViaEquivalence   bool     `json:"viaEquivalence"`
	Warnings         []string `json:"warnings"`
}

type TranscriptPlanProposal struct {
	Candidate       TranscriptPlanCandidate `json:"candidate"`
	Items           []TranscriptPlanItem    `json:"items"`
	Unmapped        []TranscriptPlanItem    `json:"unmapped"`
	CoveragePercent float64                 `json:"coveragePercent"`
}

type passedRow struct {
	courseID     int64
	courseCode   string
	termCode     string
	grade        *float64
	gradeStatus  string
	enrollStatus string
	gradingType  *string
	affectsGpa   *int
	minPassed    *float64
}

func (s *Service) studentPassedRows(ctx context.Context, studentID int64, withTerm bool) []passedRow {
	q := `
		select co."courseId", c.code, coalesce(t."termCode",''), e."gradeValue"::float8,
		       e."gradeStatus", e.status, c."gradingType", c."affectsGpa", c."minPassedMark"::float8
		  from enrollments e
		  join course_offerings co on co.id = e."offeringId"
		  join courses c on c.id = co."courseId"
		  left join academic_terms t on t.id = co."termId"
		 where e."studentId" = $1 and e."gradeStatus" in ('FINALIZED','EXEMPT','PASSED_NO_GRADE')`
	rows, err := s.Pool.Query(ctx, q, studentID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := []passedRow{}
	for rows.Next() {
		var r passedRow
		var gradeStatus *string
		if err := rows.Scan(&r.courseID, &r.courseCode, &r.termCode, &r.grade,
			&gradeStatus, &r.enrollStatus, &r.gradingType, &r.affectsGpa, &r.minPassed); err == nil {
			r.gradeStatus = deref(gradeStatus)
			out = append(out, r)
		}
	}
	return out
}

// TermPlanCandidates ports listTranscriptPlanCandidatesAction (limit 20,
// coverage ≥ 60%, graduates first in the 300-row scan).
func (s *Service) TermPlanCandidates(ctx context.Context, user *session.User, uniCookie string, versionID int64) ([]TranscriptPlanCandidate, error) {
	v, err := s.termPlanVersionOrThrow(ctx, user, uniCookie, versionID)
	if err != nil {
		return nil, err
	}
	chart := s.loadVersionChart(ctx, v.ID)
	if len(chart) == 0 {
		return []TranscriptPlanCandidate{}, nil
	}
	eqIndex := s.equivalenceIndexForUni(ctx, *v.UniversityID)
	chartIDs := map[int64]bool{}
	for _, c := range chart {
		chartIDs[c.CourseID] = true
	}
	rows, err := s.Pool.Query(ctx, `
		select s.id, s."studentCode", u."firstName", u."lastName", s."entryYear", s."entryTerm", s.status
		  from students s join users u on u.id = s."userId"
		 where s."majorId" = $1 and s."degreeLevelId" = $2 and s."universityId" = $3
		 order by (case when s.status = 'GRADUATED' then 1 else 0 end) desc, s."entryYear" desc
		 limit 300`, v.MajorID, v.DegreeLevelID, *v.UniversityID)
	if err != nil {
		return nil, err
	}
	type stu struct {
		id                    int64
		code, first, last, st string
		entryYear             int
		entryTerm             *int
	}
	students := []stu{}
	for rows.Next() {
		var x stu
		if err := rows.Scan(&x.id, &x.code, &x.first, &x.last, &x.entryYear, &x.entryTerm, &x.st); err == nil {
			students = append(students, x)
		}
	}
	rows.Close()

	candidates := []TranscriptPlanCandidate{}
	for _, st := range students {
		passedIDs := map[int64]bool{}
		gpaSum, gpaW := 0.0, 0
		for _, r := range s.studentPassedRows(ctx, st.id, false) {
			if passingGrade(r.grade, r.gradingType, r.affectsGpa, r.minPassed, r.enrollStatus) {
				passedIDs[r.courseID] = true
			}
			if r.grade != nil && (r.affectsGpa == nil || *r.affectsGpa != 0) && r.gradeStatus == "FINALIZED" {
				gpaSum += *r.grade
				gpaW++
			}
		}
		expanded := expandPassedCourseIDs(passedIDs, eqIndex)
		passedChart := 0
		for cid := range chartIDs {
			if expanded[cid] {
				passedChart++
			}
		}
		coverage := round2(float64(passedChart) / float64(len(chart)) * 100)
		if coverage < 60 {
			continue
		}
		cand := TranscriptPlanCandidate{
			StudentID: st.id, StudentCode: st.code,
			FullName:  strings.TrimSpace(st.first + " " + st.last),
			EntryYear: st.entryYear, EntryTerm: st.entryTerm, Status: st.st,
			PassedChartCourses: passedChart, TotalChartCourses: len(chart),
			CoveragePercent: coverage,
		}
		if gpaW > 0 {
			g := round2(gpaSum / float64(gpaW))
			cand.GPA = &g
		}
		candidates = append(candidates, cand)
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		a, b := candidates[i], candidates[j]
		if a.CoveragePercent != b.CoveragePercent {
			return a.CoveragePercent > b.CoveragePercent
		}
		ga, gb := 0.0, 0.0
		if a.GPA != nil {
			ga = *a.GPA
		}
		if b.GPA != nil {
			gb = *b.GPA
		}
		if ga != gb {
			return ga > gb
		}
		return a.Status == "GRADUATED" && b.Status != "GRADUATED"
	})
	if len(candidates) > 20 {
		candidates = candidates[:20]
	}
	return candidates, nil
}

// TermPlanProposal ports buildTranscriptPlanProposalAction.
func (s *Service) TermPlanProposal(ctx context.Context, user *session.User, uniCookie string, versionID, studentID int64) (*TranscriptPlanProposal, error) {
	v, err := s.termPlanVersionOrThrow(ctx, user, uniCookie, versionID)
	if err != nil {
		return nil, err
	}
	chart := s.loadVersionChart(ctx, v.ID)
	var code, first, last, status string
	var entryYear int
	var entryTerm *int
	var stuUni *int64
	err = s.Pool.QueryRow(ctx, `
		select s."studentCode", u."firstName", u."lastName", s."entryYear", s."entryTerm", s.status, s."universityId"
		  from students s join users u on u.id = s."userId" where s.id = $1`, studentID).
		Scan(&code, &first, &last, &entryYear, &entryTerm, &status, &stuUni)
	if err != nil {
		return nil, errors.New("کارنامهٔ مرجع پیدا نشد یا نسخهٔ چارت نامعتبر است.")
	}
	uniForEquiv := *v.UniversityID
	if stuUni != nil && *stuUni > 0 {
		uniForEquiv = *stuUni
	}
	eqIndex := s.equivalenceIndexForUni(ctx, uniForEquiv)

	type firstPass struct {
		termCode, courseCode string
		ordinal              *int
	}
	firstPassByCourse := map[int64]*firstPass{}
	for _, r := range s.studentPassedRows(ctx, studentID, true) {
		if !passingGrade(r.grade, r.gradingType, r.affectsGpa, r.minPassed, r.enrollStatus) {
			continue
		}
		ord := scope.TermOrdinalForEntry(&entryYear, entryTerm, r.termCode)
		prev := firstPassByCourse[r.courseID]
		if prev == nil || (ord != nil && (prev.ordinal == nil || *ord < *prev.ordinal)) {
			firstPassByCourse[r.courseID] = &firstPass{termCode: r.termCode, courseCode: r.courseCode, ordinal: ord}
		}
	}

	items := []TranscriptPlanItem{}
	unmapped := []TranscriptPlanItem{}
	passedChart := 0
	for _, c := range chart {
		src := firstPassByCourse[c.CourseID]
		viaEquivalence := false
		if src == nil {
			// deterministic order over equivalents (reference iterates a Set)
			eqIDs := []int64{}
			for eid := range eqIndex[c.CourseID] {
				eqIDs = append(eqIDs, eid)
			}
			sort.Slice(eqIDs, func(i, j int) bool { return eqIDs[i] < eqIDs[j] })
			for _, eid := range eqIDs {
				alt := firstPassByCourse[eid]
				if alt != nil && (src == nil || (alt.ordinal != nil && (src.ordinal == nil || *alt.ordinal < *src.ordinal))) {
					src = alt
					viaEquivalence = true
				}
			}
		}
		warnings := []string{}
		if src != nil && src.ordinal != nil && *src.ordinal > 8 {
			warnings = append(warnings, "ترم بالاتر از ۸")
		}
		if src != nil && src.ordinal == nil {
			warnings = append(warnings, "ترم مبدا قابل محاسبه نبود")
		}
		if viaEquivalence {
			warnings = append(warnings, "از طریق درس هم‌ارز پاس شده")
		}
		item := TranscriptPlanItem{
			CourseID: c.CourseID, CourseCode: c.Code, CourseTitle: c.Title,
			Units: c.Units, RoleType: c.RoleType, ViaEquivalence: viaEquivalence,
			Warnings: warnings,
		}
		if src != nil {
			item.ProposedSemester = src.ordinal
			tc, cc := src.termCode, src.courseCode
			item.SourceTermCode = &tc
			item.SourceCourseCode = &cc
			passedChart++
		}
		if item.ProposedSemester == nil {
			unmapped = append(unmapped, item)
		} else {
			items = append(items, item)
		}
	}
	coverage := 0.0
	if len(chart) > 0 {
		coverage = round2(float64(passedChart) / float64(len(chart)) * 100)
	}
	return &TranscriptPlanProposal{
		Candidate: TranscriptPlanCandidate{
			StudentID: studentID, StudentCode: code,
			FullName:  strings.TrimSpace(first + " " + last),
			EntryYear: entryYear, EntryTerm: entryTerm, Status: status,
			PassedChartCourses: passedChart, TotalChartCourses: len(chart),
			CoveragePercent: coverage,
		},
		Items: items, Unmapped: unmapped, CoveragePercent: coverage,
	}, nil
}

// ── Templates save/list ──

type TermPlanTemplateItem struct {
	CourseID       int64   `json:"courseId"`
	Semester       *int    `json:"semester"`
	SourceTermCode *string `json:"sourceTermCode,omitempty"`
	Note           *string `json:"note,omitempty"`
}

type TermPlanTemplateSaveInput struct {
	VersionID       int64                  `json:"versionId"`
	Title           string                 `json:"title"`
	SourceType      string                 `json:"sourceType"`
	SourceStudentID *int64                 `json:"sourceStudentId"`
	CoveragePercent *float64               `json:"coveragePercent"`
	Items           []TermPlanTemplateItem `json:"items"`
}

// TermPlanTemplateSave ports saveTermPlanTemplateAction.
func (s *Service) TermPlanTemplateSave(ctx context.Context, user *session.User, uniCookie string, in TermPlanTemplateSaveInput) (int64, error) {
	v, err := s.termPlanVersionOrThrow(ctx, user, uniCookie, in.VersionID)
	if err != nil {
		return 0, err
	}
	titleRunes := []rune(strings.TrimSpace(in.Title))
	if len(titleRunes) > 150 {
		titleRunes = titleRunes[:150]
	}
	title := string(titleRunes)
	if title == "" {
		title = "قالب برنامه‌ریزی " + v.VersionCode
	}
	sourceType := in.SourceType
	if sourceType != "GRADUATE_TRANSCRIPT" {
		sourceType = "MANUAL"
	}
	items := in.Items
	if items == nil {
		items = []TermPlanTemplateItem{}
	}
	itemsJSON, _ := json.Marshal(items)
	var coverage *string
	if in.CoveragePercent != nil {
		cs := strconv.FormatFloat(*in.CoveragePercent, 'f', -1, 64)
		coverage = &cs
	}
	var id int64
	err = s.Pool.QueryRow(ctx, `
		insert into term_plan_templates
		  ("curriculumVersionId","majorId","degreeLevelId","entryYearFrom","entryYearTo",
		   "entryTermFrom","entryTermTo",title,"sourceType","sourceStudentId",
		   "coveragePercent",items,"createdByUserId","universityId")
		values ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
		v.ID, v.MajorID, v.DegreeLevelID, v.EntryYearFrom, v.EntryYearTo,
		v.EntryTermID, title, sourceType, in.SourceStudentID,
		coverage, string(itemsJSON), user.ID, v.UniversityID).Scan(&id)
	return id, err
}

type TermPlanTemplate struct {
	ID                  int64                  `json:"id"`
	CurriculumVersionID int64                  `json:"curriculumVersionId"`
	MajorID             int64                  `json:"majorId"`
	DegreeLevelID       int64                  `json:"degreeLevelId"`
	EntryYearFrom       *int                   `json:"entryYearFrom"`
	EntryYearTo         *int                   `json:"entryYearTo"`
	EntryTermFrom       *int                   `json:"entryTermFrom"`
	EntryTermTo         *int                   `json:"entryTermTo"`
	Title               string                 `json:"title"`
	SourceType          string                 `json:"sourceType"`
	SourceStudentID     *int64                 `json:"sourceStudentId"`
	CoveragePercent     *float64               `json:"coveragePercent"`
	Items               []TermPlanTemplateItem `json:"items"`
	CreatedByUserID     *int64                 `json:"createdByUserId"`
	CreatedAt           *string                `json:"createdAt"`
	UniversityID        *int64                 `json:"universityId"`
}

// TermPlanTemplates ports listTermPlanTemplatesAction (newest first,
// items parsed with safeParseItems semantics).
func (s *Service) TermPlanTemplates(ctx context.Context, user *session.User, uniCookie string, versionID int64) ([]TermPlanTemplate, error) {
	v, err := s.termPlanVersionOrThrow(ctx, user, uniCookie, versionID)
	if err != nil {
		return nil, err
	}
	rows, err := s.Pool.Query(ctx, `
		select id, "curriculumVersionId", "majorId", "degreeLevelId", "entryYearFrom", "entryYearTo",
		       "entryTermFrom", "entryTermTo", title, "sourceType", "sourceStudentId",
		       "coveragePercent"::float8, items, "createdByUserId", "createdAt"::text, "universityId"
		  from term_plan_templates where "curriculumVersionId" = $1
		 order by "createdAt" desc`, v.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TermPlanTemplate{}
	for rows.Next() {
		var t TermPlanTemplate
		var rawItems *string
		if err := rows.Scan(&t.ID, &t.CurriculumVersionID, &t.MajorID, &t.DegreeLevelID,
			&t.EntryYearFrom, &t.EntryYearTo, &t.EntryTermFrom, &t.EntryTermTo,
			&t.Title, &t.SourceType, &t.SourceStudentID, &t.CoveragePercent,
			&rawItems, &t.CreatedByUserID, &t.CreatedAt, &t.UniversityID); err != nil {
			continue
		}
		t.Items = []TermPlanTemplateItem{}
		if rawItems != nil {
			_ = json.Unmarshal([]byte(*rawItems), &t.Items)
			if t.Items == nil {
				t.Items = []TermPlanTemplateItem{}
			}
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// ── Equivalence-gap report ──

type EquivalenceGap struct {
	Type       string `json:"type"`
	CourseCode string `json:"courseCode"`
	Title      string `json:"title"`
	Detail     string `json:"detail"`
}

func normGapTitle(s string) string {
	s = strings.ReplaceAll(s, "ي", "ی")
	s = strings.ReplaceAll(s, "ك", "ک")
	return strings.Join(strings.Fields(s), " ")
}

var gapEqSep = regexp.MustCompile(`[,،|\s]+`)

// TermPlanEquivalenceGaps ports getEquivalenceGapReportAction.
func (s *Service) TermPlanEquivalenceGaps(ctx context.Context, user *session.User, uniCookie string, versionID int64) ([]EquivalenceGap, error) {
	v, err := s.termPlanVersionOrThrow(ctx, user, uniCookie, versionID)
	if err != nil {
		return nil, err
	}
	type chartRow struct {
		code, title string
		equiv       *string
	}
	chart := []chartRow{}
	rows, err := s.Pool.Query(ctx, `
		select c.code, c.title, c."equivalentCourseCodes"
		  from curriculum_courses cc join courses c on c.id = cc."courseId"
		 where cc."curriculumVersionId" = $1`, v.ID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r chartRow
		if err := rows.Scan(&r.code, &r.title, &r.equiv); err == nil {
			chart = append(chart, r)
		}
	}
	rows.Close()

	bank := []equivCourseRow{}
	bankTitles := map[int64]string{}
	brows, err := s.Pool.Query(ctx, `select id, code, title from courses where "universityId" = $1`, *v.UniversityID)
	if err != nil {
		return nil, err
	}
	for brows.Next() {
		var r equivCourseRow
		var title string
		if err := brows.Scan(&r.ID, &r.Code, &title); err == nil {
			bank = append(bank, r)
			bankTitles[r.ID] = title
		}
	}
	brows.Close()

	byCode := map[string]bool{}
	byNormTitle := map[string][]equivCourseRow{}
	for _, b := range bank {
		byCode[strings.ToUpper(strings.TrimSpace(b.Code))] = true
		k := normGapTitle(bankTitles[b.ID])
		byNormTitle[k] = append(byNormTitle[k], b)
	}
	gaps := []EquivalenceGap{}
	for _, c := range chart {
		eqCodes := []string{}
		for _, part := range gapEqSep.Split(deref(c.equiv), -1) {
			if code := strings.ToUpper(strings.TrimSpace(part)); code != "" {
				eqCodes = append(eqCodes, code)
			}
		}
		missingEq := []string{}
		for _, code := range eqCodes {
			if !byCode[code] {
				missingEq = append(missingEq, code)
			}
		}
		if len(missingEq) > 0 {
			gaps = append(gaps, EquivalenceGap{Type: "MISSING_EQ_CODE", CourseCode: c.code, Title: c.title, Detail: strings.Join(missingEq, ", ")})
		}
		missingSame := []string{}
		for _, b := range byNormTitle[normGapTitle(c.title)] {
			if b.Code == c.code {
				continue
			}
			declared := false
			for _, code := range eqCodes {
				if code == strings.ToUpper(b.Code) {
					declared = true
				}
			}
			if !declared {
				missingSame = append(missingSame, b.Code)
			}
		}
		if len(missingSame) > 0 {
			if len(missingSame) > 8 {
				missingSame = missingSame[:8]
			}
			gaps = append(gaps, EquivalenceGap{Type: "POSSIBLE_EQUIVALENT", CourseCode: c.code, Title: c.title, Detail: strings.Join(missingSame, ", ")})
		}
	}
	return gaps, nil
}

// ── Targeted offerings ──

type TargetedOfferingCreateInput struct {
	VersionID           int64  `json:"versionId"`
	TermID              int64  `json:"termId"`
	CourseID            int64  `json:"courseId"`
	GroupNumber         *int   `json:"groupNumber"`
	Capacity            *int   `json:"capacity"`
	TargetMajorID       *int64 `json:"targetMajorId"`
	TargetDegreeLevelID *int64 `json:"targetDegreeLevelId"`
	EntryYearStart      *int   `json:"entryYearStart"`
	EntryYearEnd        *int   `json:"entryYearEnd"`
	EntryTermStart      *int   `json:"entryTermStart"`
	EntryTermEnd        *int   `json:"entryTermEnd"`
}

// TermPlanCreateOffering ports createTargetedOfferingAction.
func (s *Service) TermPlanCreateOffering(ctx context.Context, user *session.User, uniCookie string, in TargetedOfferingCreateInput) (int64, error) {
	v, err := s.termPlanVersionOrThrow(ctx, user, uniCookie, in.VersionID)
	if err != nil {
		return 0, err
	}
	var cc int64
	if err := s.Pool.QueryRow(ctx, `
		select "courseId" from curriculum_courses
		 where "curriculumVersionId" = $1 and "courseId" = $2 limit 1`, v.ID, in.CourseID).Scan(&cc); err != nil {
		return 0, errors.New("این درس در نسخهٔ چارت انتخاب‌شده نیست.")
	}
	var termID int64
	var termUni *int64
	if err := s.Pool.QueryRow(ctx, `select id, "universityId" from academic_terms where id = $1 limit 1`, in.TermID).Scan(&termID, &termUni); err != nil {
		return 0, errors.New("ترم یافت نشد.")
	}
	groupNumber := 1
	if in.GroupNumber != nil && *in.GroupNumber != 0 {
		groupNumber = *in.GroupNumber
	}
	capacity := 30
	if in.Capacity != nil && *in.Capacity != 0 {
		capacity = *in.Capacity
	}
	if capacity < 1 {
		capacity = 1
	}
	targetDegree := in.TargetDegreeLevelID
	if targetDegree == nil {
		targetDegree = &v.DegreeLevelID
	}
	targetMajor := in.TargetMajorID
	if targetMajor == nil {
		targetMajor = &v.MajorID
	}
	uniID := v.UniversityID
	if uniID == nil {
		uniID = termUni
	}
	var id int64
	err = s.Pool.QueryRow(ctx, `
		insert into course_offerings
		  ("termId","courseId","groupNumber",capacity,"waitlistCapacity","enrolledCount",
		   "isActive","offeringType","targetDegreeLevelId","targetMajorId",
		   "entryYearStart","entryYearEnd","entryTermStart","entryTermEnd","universityId")
		values ($1,$2,$3,$4,0,0,1,'NORMAL',$5,$6,$7,$8,$9,$10,$11) returning id`,
		termID, in.CourseID, groupNumber, capacity, targetDegree, targetMajor,
		in.EntryYearStart, in.EntryYearEnd, in.EntryTermStart, in.EntryTermEnd, uniID).Scan(&id)
	return id, err
}

type TargetedOfferingUpdateInput struct {
	OfferingID          int64  `json:"offeringId"`
	GroupNumber         *int   `json:"groupNumber"`
	Capacity            *int   `json:"capacity"`
	TargetMajorID       *int64 `json:"targetMajorId"`
	HasTargetMajor      bool   `json:"-"`
	TargetDegreeLevelID *int64 `json:"targetDegreeLevelId"`
	HasTargetDegree     bool   `json:"-"`
	EntryYearStart      *int   `json:"entryYearStart"`
	HasEntryYearStart   bool   `json:"-"`
	EntryYearEnd        *int   `json:"entryYearEnd"`
	HasEntryYearEnd     bool   `json:"-"`
	EntryTermStart      *int   `json:"entryTermStart"`
	HasEntryTermStart   bool   `json:"-"`
	EntryTermEnd        *int   `json:"entryTermEnd"`
	HasEntryTermEnd     bool   `json:"-"`
}

// UnmarshalJSON preserves "field present but null" (reference !== undefined).
func (in *TargetedOfferingUpdateInput) UnmarshalJSON(raw []byte) error {
	type alias TargetedOfferingUpdateInput
	if err := json.Unmarshal(raw, (*alias)(in)); err != nil {
		return err
	}
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(raw, &keys); err != nil {
		return err
	}
	_, in.HasTargetMajor = keys["targetMajorId"]
	_, in.HasTargetDegree = keys["targetDegreeLevelId"]
	_, in.HasEntryYearStart = keys["entryYearStart"]
	_, in.HasEntryYearEnd = keys["entryYearEnd"]
	_, in.HasEntryTermStart = keys["entryTermStart"]
	_, in.HasEntryTermEnd = keys["entryTermEnd"]
	return nil
}

// TermPlanUpdateOffering ports updateTargetedOfferingAction.
func (s *Service) TermPlanUpdateOffering(ctx context.Context, in TargetedOfferingUpdateInput) error {
	var id int64
	if err := s.Pool.QueryRow(ctx, `select id from course_offerings where id = $1 limit 1`, in.OfferingID).Scan(&id); err != nil {
		return errors.New("ارائه یافت نشد.")
	}
	sets := []string{}
	args := []any{in.OfferingID}
	add := func(col string, val any) {
		args = append(args, val)
		sets = append(sets, `"`+col+`" = $`+strconv.Itoa(len(args)))
	}
	if in.GroupNumber != nil {
		g := *in.GroupNumber
		if g == 0 {
			g = 1
		}
		add("groupNumber", g)
	}
	if in.Capacity != nil {
		capacity := *in.Capacity
		if capacity < 1 {
			capacity = 1
		}
		add("capacity", capacity)
	}
	if in.HasTargetMajor {
		add("targetMajorId", in.TargetMajorID)
	}
	if in.HasTargetDegree {
		add("targetDegreeLevelId", in.TargetDegreeLevelID)
	}
	if in.HasEntryYearStart {
		add("entryYearStart", in.EntryYearStart)
	}
	if in.HasEntryYearEnd {
		add("entryYearEnd", in.EntryYearEnd)
	}
	if in.HasEntryTermStart {
		add("entryTermStart", in.EntryTermStart)
	}
	if in.HasEntryTermEnd {
		add("entryTermEnd", in.EntryTermEnd)
	}
	if len(sets) == 0 {
		return nil
	}
	_, err := s.Pool.Exec(ctx, `update course_offerings set `+strings.Join(sets, ", ")+` where id = $1`, args...)
	return err
}

// ── Term-plan board ──

type TermPlanBoardOffering struct {
	ID                  int64  `json:"id"`
	CourseID            int64  `json:"courseId"`
	GroupNumber         int    `json:"groupNumber"`
	Capacity            int    `json:"capacity"`
	EnrolledCount       int    `json:"enrolledCount"`
	TargetDegreeLevelID *int64 `json:"targetDegreeLevelId"`
	TargetMajorID       *int64 `json:"targetMajorId"`
	EntryYearStart      *int   `json:"entryYearStart"`
	EntryYearEnd        *int   `json:"entryYearEnd"`
	EntryTermStart      *int   `json:"entryTermStart"`
	EntryTermEnd        *int   `json:"entryTermEnd"`
}

type TermPlanBoardRow struct {
	CourseID            int64                   `json:"courseId"`
	Code                string                  `json:"code"`
	Title               string                  `json:"title"`
	Units               float64                 `json:"units"`
	RoleType            string                  `json:"roleType"`
	RecommendedSemester *int                    `json:"recommendedSemester"`
	Offerings           []TermPlanBoardOffering `json:"offerings"`
}

type TermPlanBoard struct {
	Version map[string]any     `json:"version"`
	Rows    []TermPlanBoardRow `json:"rows"`
}

// TermPlanBoardData ports getTermPlanBoardAction.
func (s *Service) TermPlanBoardData(ctx context.Context, user *session.User, uniCookie string, versionID, termID int64) (*TermPlanBoard, error) {
	v, err := s.termPlanVersionOrThrow(ctx, user, uniCookie, versionID)
	if err != nil {
		return nil, err
	}
	rows, err := s.Pool.Query(ctx, `
		select cc."courseId", c.code, c.title, cc.units::float8, cc."roleType", cc."recommendedSemester"
		  from curriculum_courses cc join courses c on c.id = cc."courseId"
		 where cc."curriculumVersionId" = $1`, v.ID)
	if err != nil {
		return nil, err
	}
	boardRows := []TermPlanBoardRow{}
	courseIDs := []int64{}
	for rows.Next() {
		var r TermPlanBoardRow
		var units *float64
		if err := rows.Scan(&r.CourseID, &r.Code, &r.Title, &units, &r.RoleType, &r.RecommendedSemester); err == nil {
			if units != nil {
				r.Units = *units
			}
			r.Offerings = []TermPlanBoardOffering{}
			boardRows = append(boardRows, r)
			courseIDs = append(courseIDs, r.CourseID)
		}
	}
	rows.Close()

	if len(courseIDs) > 0 {
		orows, err := s.Pool.Query(ctx, `
			select id, "courseId", "groupNumber", capacity, "enrolledCount",
			       "targetDegreeLevelId", "targetMajorId", "entryYearStart", "entryYearEnd",
			       "entryTermStart", "entryTermEnd"
			  from course_offerings
			 where "termId" = $1 and "courseId" = any($2) and "isActive" = 1`, termID, courseIDs)
		if err == nil {
			byCourse := map[int64][]TermPlanBoardOffering{}
			for orows.Next() {
				var o TermPlanBoardOffering
				if err := orows.Scan(&o.ID, &o.CourseID, &o.GroupNumber, &o.Capacity, &o.EnrolledCount,
					&o.TargetDegreeLevelID, &o.TargetMajorID, &o.EntryYearStart, &o.EntryYearEnd,
					&o.EntryTermStart, &o.EntryTermEnd); err == nil {
					byCourse[o.CourseID] = append(byCourse[o.CourseID], o)
				}
			}
			orows.Close()
			for i := range boardRows {
				if offs := byCourse[boardRows[i].CourseID]; offs != nil {
					boardRows[i].Offerings = offs
				}
			}
		}
	}
	return &TermPlanBoard{
		Version: map[string]any{
			"id": v.ID, "planningMode": v.PlanningMode, "versionCode": v.VersionCode,
			"title": v.Title, "majorId": v.MajorID, "degreeLevelId": v.DegreeLevelID,
			"entryYearFrom": v.EntryYearFrom, "entryYearTo": v.EntryYearTo,
		},
		Rows: boardRows,
	}, nil
}
