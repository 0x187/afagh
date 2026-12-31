// ═══ Advanced search — port of admin/search ═══
package edu

import (
	"backend-go/internal/pii"
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"backend-go/internal/session"
)

const (
	AdvancedSearchPageSize = 50
	AdvancedSearchMaxPage  = 100
	SearchNIDCookie        = "afagh_search_nid_filter"
)

type AdvancedSearchInput struct {
	Entity, Q, Name, Code, Faculty, Major, Degree, Status, Term, Page, NationalID string
}

type AdvancedSearchPlan struct {
	Entity             string
	Q                  string
	Name               string
	Code               string
	NationalID         string
	FacultyID          *int64
	MajorID            *int64
	DegreeID           *int64
	TermID             *int64
	Status             string
	Page               int
	Limit              int
	Offset             int
	QNamePattern       *string
	QCodePattern       *string
	QNationalIDPattern *string
	NamePattern        *string
	CodePattern        *string
	NationalIDPattern  *string
}

type AdvancedSearchOption struct {
	ID            int64  `json:"id"`
	Name          string `json:"name,omitempty"`
	Title         string `json:"title,omitempty"`
	TermCode      string `json:"termCode,omitempty"`
	FacultyID     *int64 `json:"facultyId,omitempty"`
	DegreeLevelID *int64 `json:"degreeLevelId,omitempty"`
}

type AdvancedSearchStudent struct {
	ID                 int64   `json:"id"`
	StudentCode        string  `json:"studentCode"`
	FullName           string  `json:"fullName"`
	NationalCodeMasked string  `json:"nationalCodeMasked"`
	MajorName          *string `json:"majorName"`
	FacultyName        *string `json:"facultyName"`
	DegreeTitle        *string `json:"degreeTitle"`
	EntryYear          int     `json:"entryYear"`
	Status             string  `json:"status"`
	StatusLabel        string  `json:"statusLabel"`
}

type AdvancedSearchCourse struct {
	ID             int64   `json:"id"`
	Code           string  `json:"code"`
	Title          string  `json:"title"`
	DegreeTitle    *string `json:"degreeTitle"`
	FacultyName    *string `json:"facultyName"`
	DepartmentName *string `json:"departmentName"`
	Units          *string `json:"units"`
	IsActive       *int    `json:"isActive"`
}

type AdvancedSearchProfessor struct {
	ID                 int64   `json:"id"`
	StaffCode          string  `json:"staffCode"`
	PersonnelNo        *string `json:"personnelNo"`
	FullName           string  `json:"fullName"`
	NationalCodeMasked string  `json:"nationalCodeMasked"`
	AcademicRank       *string `json:"academicRank"`
	Degree             *string `json:"degree"`
	FieldMain          *string `json:"fieldMain"`
	FacultyName        *string `json:"facultyName"`
	DepartmentName     *string `json:"departmentName"`
	IsActive           *int    `json:"isActive"`
}

type AdvancedSearchData struct {
	NoUniversity       bool                      `json:"noUniversity"`
	UniversityTitle    string                    `json:"universityTitle"`
	Entity             string                    `json:"entity"`
	Q                  string                    `json:"q"`
	Name               string                    `json:"name"`
	Code               string                    `json:"code"`
	FacultyID          *int64                    `json:"facultyId"`
	MajorID            *int64                    `json:"majorId"`
	DegreeID           *int64                    `json:"degreeId"`
	TermID             *int64                    `json:"termId"`
	Status             string                    `json:"status"`
	Page               int                       `json:"page"`
	MaxPage            int                       `json:"maxPage"`
	HasMore            bool                      `json:"hasMore"`
	InvalidScopeFilter bool                      `json:"invalidScopeFilter"`
	QueryError         bool                      `json:"queryError"`
	ActiveNIDMasked    string                    `json:"activeNidMasked"`
	Faculties          []AdvancedSearchOption    `json:"faculties"`
	Majors             []AdvancedSearchOption    `json:"majors"`
	Degrees            []AdvancedSearchOption    `json:"degrees"`
	Terms              []AdvancedSearchOption    `json:"terms"`
	Students           []AdvancedSearchStudent   `json:"students"`
	Courses            []AdvancedSearchCourse    `json:"courses"`
	Professors         []AdvancedSearchProfessor `json:"professors"`
}

func cleanSearchText(raw string, maxLength int) string {
	if maxLength < 0 {
		maxLength = 0
	}
	if maxLength > 500 {
		maxLength = 500
	}
	var b strings.Builder
	for _, r := range raw {
		if r <= 0x1f || r == 0x7f {
			b.WriteRune(' ')
		} else {
			b.WriteRune(r)
		}
	}
	s := strings.Join(strings.Fields(b.String()), " ")
	runes := []rune(s)
	if len(runes) > maxLength {
		runes = runes[:maxLength]
	}
	return string(runes)
}

func NormalizeSearchCode(raw string) string {
	s := toEnDigits(raw)
	var b strings.Builder
	for _, r := range s {
		if r <= 0x1f || r == 0x7f {
			continue
		}
		b.WriteRune(r)
	}
	s = strings.Join(strings.Fields(b.String()), "")
	runes := []rune(s)
	if len(runes) > 30 {
		runes = runes[:30]
	}
	return string(runes)
}

// NormalizeNationalIDInput mirrors normalizeNationalIdInput.
func NormalizeNationalIDInput(raw string) string {
	s := toEnDigits(raw)
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	out := b.String()
	if len(out) > 10 {
		out = out[:10]
	}
	return out
}

func escapeLikeChars(s string) string {
	return strings.NewReplacer("\\", "\\\\", "%", "\\%", "_", "\\_").Replace(s)
}

func searchNamePattern(raw string) *string {
	normalized := NormalizeFa(cleanSearchText(raw, 100))
	if normalized == "" {
		return nil
	}
	p := "%" + escapeLikeChars(normalized) + "%"
	return &p
}

func searchCodePattern(raw string) *string {
	code := NormalizeSearchCode(raw)
	if code == "" {
		return nil
	}
	p := "%" + escapeLikeChars(code) + "%"
	return &p
}

func searchNationalIDPattern(raw string) *string {
	digits := NormalizeNationalIDInput(raw)
	if digits == "" {
		return nil
	}
	p := "%" + escapeLikeChars(digits) + "%"
	return &p
}

var searchPositiveIDRe = regexp.MustCompile(`^\d{1,10}$`)

func parseSearchPositiveID(raw string) *int64 {
	s := toEnDigits(strings.TrimSpace(raw))
	if !searchPositiveIDRe.MatchString(s) {
		return nil
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n <= 0 || n > 2147483647 {
		return nil
	}
	return &n
}

func normalizeSearchEntity(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "course", "professor":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "student"
	}
}

func normalizeSearchStatus(entity, raw string) string {
	v := strings.ToUpper(strings.TrimSpace(raw))
	if v == "" || v == "ALL" {
		return "ALL"
	}
	var allowed []string
	if entity == "student" {
		allowed = []string{"ACTIVE", "GRADUATED", "SUSPENDED", "WITHDRAWN", "EXPELLED", "TRANSFERRED", "NO_SHOW", "DECEASED"}
	} else {
		allowed = []string{"ACTIVE", "INACTIVE"}
	}
	for _, a := range allowed {
		if v == a {
			return v
		}
	}
	return "ALL"
}

func clampSearchPage(raw string) int {
	n, err := strconv.ParseFloat(toEnDigits(strings.TrimSpace(raw)), 64)
	if err != nil || n < 1 {
		return 1
	}
	page := int(n)
	if page > AdvancedSearchMaxPage {
		return AdvancedSearchMaxPage
	}
	return page
}

// BuildAdvancedSearchPlan mirrors buildAdvancedSearchPlan with PAGE_SIZE.
func BuildAdvancedSearchPlan(in AdvancedSearchInput) AdvancedSearchPlan {
	entity := normalizeSearchEntity(in.Entity)
	plan := AdvancedSearchPlan{
		Entity:     entity,
		Q:          cleanSearchText(in.Q, 80),
		Name:       cleanSearchText(NormalizeFa(in.Name), 100),
		Code:       NormalizeSearchCode(in.Code),
		NationalID: NormalizeNationalIDInput(in.NationalID),
		FacultyID:  parseSearchPositiveID(in.Faculty),
		Status:     normalizeSearchStatus(entity, in.Status),
		Page:       clampSearchPage(in.Page),
		Limit:      AdvancedSearchPageSize,
	}
	plan.Offset = (plan.Page - 1) * plan.Limit
	if entity == "student" {
		plan.MajorID = parseSearchPositiveID(in.Major)
	}
	if entity == "student" || entity == "course" {
		plan.DegreeID = parseSearchPositiveID(in.Degree)
	}
	if entity == "course" {
		plan.TermID = parseSearchPositiveID(in.Term)
	}
	plan.QNamePattern = searchNamePattern(plan.Q)
	if regexp.MustCompile(`[0-9A-Za-z]`).MatchString(toEnDigits(plan.Q)) {
		plan.QCodePattern = searchCodePattern(plan.Q)
	}
	numericQ := strings.TrimSpace(toEnDigits(plan.Q))
	if numericQ != "" && regexp.MustCompile(`^[0-9\s-]+$`).MatchString(numericQ) {
		plan.QNationalIDPattern = searchNationalIDPattern(plan.Q)
	}
	plan.NamePattern = searchNamePattern(plan.Name)
	plan.CodePattern = searchCodePattern(plan.Code)
	plan.NationalIDPattern = searchNationalIDPattern(plan.NationalID)
	return plan
}

func MaskNationalCode(value string) string {
	s := strings.TrimSpace(value)
	if s == "" {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= 4 {
		return strings.Repeat("*", len(runes))
	}
	return strings.Repeat("*", len(runes)-4) + string(runes[len(runes)-4:])
}

var studentStatusFA = map[string]string{
	"ACTIVE": "در حال تحصیل", "GRADUATED": "فارغ‌التحصیل", "EXPELLED": "اخراج",
	"WITHDRAWN": "انصراف", "SUSPENDED": "محروم از تحصیل", "TRANSFERRED": "انتقالی / میهمان",
	"UNKNOWN": "نامشخص", "NO_SHOW": "عدم مراجعه", "DECEASED": "فوت",
}

type expertScopeFilters struct {
	universityIDs []int64
	facultyIDs    []int64
	departmentIDs []int64
	majorIDs      []int64
}

func (s *Service) currentExpertFilters(ctx context.Context, user *session.User) (*expertScopeFilters, error) {
	if !hasRole(user, "EDU_EXPERT") {
		return nil, nil
	}
	rows, err := s.Pool.Query(ctx, `
		select "scopeType", "scopeId", "universityId" from expert_scopes where "userId" = $1`, user.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	f := &expertScopeFilters{}
	for rows.Next() {
		var scopeType string
		var scopeID, universityID *int64
		if err := rows.Scan(&scopeType, &scopeID, &universityID); err != nil {
			return nil, err
		}
		var id *int64
		if scopeType == "UNIVERSITY" {
			if scopeID != nil {
				id = scopeID
			} else {
				id = universityID
			}
		} else {
			id = scopeID
		}
		if id == nil {
			continue
		}
		switch scopeType {
		case "UNIVERSITY":
			f.universityIDs = append(f.universityIDs, *id)
		case "FACULTY":
			f.facultyIDs = append(f.facultyIDs, *id)
		case "DEPARTMENT":
			f.departmentIDs = append(f.departmentIDs, *id)
		case "MAJOR":
			f.majorIDs = append(f.majorIDs, *id)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(f.universityIDs)+len(f.facultyIDs)+len(f.departmentIDs)+len(f.majorIDs) == 0 {
		return nil, nil
	}
	return f, nil
}

func (s *Service) scopedMajorIDs(ctx context.Context, f *expertScopeFilters, uniID int64) ([]int64, bool, error) {
	if f == nil {
		return nil, false, nil
	}
	out := map[int64]bool{}
	for _, id := range f.majorIDs {
		out[id] = true
	}
	if len(f.departmentIDs) > 0 || len(f.facultyIDs) > 0 {
		rows, err := s.Pool.Query(ctx, `
			select id from majors
			 where ($1::bigint[] is not null and "departmentId" = any($1))
			    or ($2::bigint[] is not null and "facultyId" = any($2))
			 limit 5000`, nullableIDs(f.departmentIDs), nullableIDs(f.facultyIDs))
		if err != nil {
			return nil, true, err
		}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return nil, true, err
			}
			out[id] = true
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, true, err
		}
		rows.Close()
	}
	if len(f.universityIDs) > 0 {
		found := false
		for _, id := range f.universityIDs {
			if id == uniID {
				found = true
			}
		}
		if !found {
			return []int64{}, true, nil
		}
		rows, err := s.Pool.Query(ctx, `select id from majors where "universityId" = $1 limit 5000`, uniID)
		if err != nil {
			return nil, true, err
		}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return nil, true, err
			}
			out[id] = true
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, true, err
		}
		rows.Close()
	}
	ids := make([]int64, 0, len(out))
	for id := range out {
		ids = append(ids, id)
	}
	return ids, true, nil
}

func nullableIDs(ids []int64) []int64 {
	if len(ids) == 0 {
		return nil
	}
	return ids
}

type searchCondBuilder struct {
	conds []string
	args  []any
}

func (b *searchCondBuilder) arg(v any) string {
	b.args = append(b.args, v)
	return fmt.Sprintf("$%d", len(b.args))
}

func (b *searchCondBuilder) add(cond string) {
	b.conds = append(b.conds, cond)
}

func normColSQL(expr string) string {
	return "replace(replace(replace(replace(replace(replace(replace(replace(replace(" +
		expr + ", 'ي', 'ی'), 'ك', 'ک'), 'ة', 'ه'), 'ؤ', 'و'), 'ئ', 'ی'), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), chr(8204), ' ')"
}

func (b *searchCondBuilder) like(expr string, pattern *string) string {
	if pattern == nil {
		return ""
	}
	return normColSQL(expr) + " ilike " + b.arg(*pattern) + ` escape '\'`
}

func (b *searchCondBuilder) fullName(raw string) string {
	tokens := strings.Fields(NormalizeFa(raw))
	if len(tokens) > 6 {
		tokens = tokens[:6]
	}
	if len(tokens) == 0 {
		return ""
	}
	full := normColSQL(`coalesce(u."firstName", '') || ' ' || coalesce(u."lastName", '')`)
	parts := make([]string, 0, len(tokens))
	for _, token := range tokens {
		parts = append(parts, full+" ilike "+b.arg("%"+escapeLikeChars(token)+"%")+` escape '\'`)
	}
	return "(" + strings.Join(parts, " and ") + ")"
}

func joinOr(parts []string) string {
	filtered := []string{}
	for _, p := range parts {
		if p != "" {
			filtered = append(filtered, p)
		}
	}
	if len(filtered) == 0 {
		return ""
	}
	if len(filtered) == 1 {
		return filtered[0]
	}
	return "(" + strings.Join(filtered, " or ") + ")"
}

func (s *Service) majorDepartmentIDs(ctx context.Context, uniID int64, majorIDs []int64) ([]int64, error) {
	rows, err := s.Pool.Query(ctx, `
		select distinct "departmentId" from majors
		 where "universityId" = $1 and id = any($2) and "departmentId" is not null
		 limit 5000`, uniID, majorIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func containsID(ids []int64, want int64) bool {
	for _, id := range ids {
		if id == want {
			return true
		}
	}
	return false
}

// AdvancedSearch mirrors the reference page queries and expert scoping.
func (s *Service) AdvancedSearch(ctx context.Context, user *session.User, uniCookie string, in AdvancedSearchInput) (*AdvancedSearchData, error) {
	plan := BuildAdvancedSearchPlan(in)
	data := &AdvancedSearchData{
		Entity: plan.Entity, Q: plan.Q, Name: plan.Name, Code: plan.Code,
		FacultyID: plan.FacultyID, MajorID: plan.MajorID, DegreeID: plan.DegreeID,
		TermID: plan.TermID, Status: plan.Status, Page: plan.Page, MaxPage: AdvancedSearchMaxPage,
		Faculties: []AdvancedSearchOption{}, Majors: []AdvancedSearchOption{},
		Degrees: []AdvancedSearchOption{}, Terms: []AdvancedSearchOption{},
		Students: []AdvancedSearchStudent{}, Courses: []AdvancedSearchCourse{},
		Professors: []AdvancedSearchProfessor{},
	}
	if plan.NationalID != "" {
		data.ActiveNIDMasked = MaskNationalCode(plan.NationalID)
	}
	uni, err := s.Scope.CurrentUniversity(ctx, user, uniCookie)
	if err != nil || uni.ID <= 0 || uni.Kind == "NONE" {
		data.NoUniversity = true
		return data, nil
	}
	data.UniversityTitle = uni.Title
	uniID := uni.ID

	if rows, err := s.Pool.Query(ctx, `
		select id, name from faculties where "universityId" = $1 order by name limit 1000`, uniID); err == nil {
		for rows.Next() {
			var o AdvancedSearchOption
			if rows.Scan(&o.ID, &o.Name) == nil {
				data.Faculties = append(data.Faculties, o)
			}
		}
		rows.Close()
	}
	if rows, err := s.Pool.Query(ctx, `
		select id, name, "facultyId", "degreeLevelId" from majors
		 where "universityId" = $1 order by name limit 5000`, uniID); err == nil {
		for rows.Next() {
			var o AdvancedSearchOption
			if rows.Scan(&o.ID, &o.Name, &o.FacultyID, &o.DegreeLevelID) == nil {
				data.Majors = append(data.Majors, o)
			}
		}
		rows.Close()
	}
	if rows, err := s.Pool.Query(ctx, `
		select id, title from degree_level_configs
		 where "universityId" = $1 or "universityId" is null
		 order by id limit 200`, uniID); err == nil {
		for rows.Next() {
			var o AdvancedSearchOption
			if rows.Scan(&o.ID, &o.Title) == nil {
				data.Degrees = append(data.Degrees, o)
			}
		}
		rows.Close()
	}
	if rows, err := s.Pool.Query(ctx, `
		select id, title, "termCode" from academic_terms
		 where "universityId" = $1
		 order by "sortOrder" desc, "termCode" desc limit 500`, uniID); err == nil {
		for rows.Next() {
			var o AdvancedSearchOption
			var title, code *string
			if rows.Scan(&o.ID, &title, &code) == nil {
				if title != nil {
					o.Title = *title
				}
				if code != nil {
					o.TermCode = *code
				}
				data.Terms = append(data.Terms, o)
			}
		}
		rows.Close()
	}

	optionIDs := func(options []AdvancedSearchOption) map[int64]bool {
		out := map[int64]bool{}
		for _, o := range options {
			out[o.ID] = true
		}
		return out
	}
	if (plan.FacultyID != nil && !optionIDs(data.Faculties)[*plan.FacultyID]) ||
		(plan.MajorID != nil && !optionIDs(data.Majors)[*plan.MajorID]) ||
		(plan.DegreeID != nil && !optionIDs(data.Degrees)[*plan.DegreeID]) ||
		(plan.TermID != nil && !optionIDs(data.Terms)[*plan.TermID]) {
		data.InvalidScopeFilter = true
		return data, nil
	}

	expertFilters, expertErr := s.currentExpertFilters(ctx, user)
	expertLoadFailed := expertErr != nil
	isExpert := hasRole(user, "EDU_EXPERT")

	b := &searchCondBuilder{}
	switch plan.Entity {
	case "student":
		b.add(`s."universityId" = ` + b.arg(uniID))
		if isExpert {
			if expertLoadFailed {
				b.add("1 = 0")
			} else {
				scoped, restricted, err := s.scopedMajorIDs(ctx, expertFilters, uniID)
				if err != nil {
					scoped, restricted = []int64{}, true
				}
				if restricted {
					if len(scoped) == 0 {
						b.add("1 = 0")
					} else {
						b.add(`s."majorId" = any(` + b.arg(scoped) + ")")
					}
				}
			}
		}
		if plan.NamePattern != nil {
			if c := b.fullName(plan.Name); c != "" {
				b.add(c)
			}
		}
		if plan.CodePattern != nil {
			b.add(b.like(`s."studentCode"`, plan.CodePattern))
		}
		if plan.NationalIDPattern != nil {
			b.add(`u."nationalCodeBlindIndex" = ` + b.arg(pii.BlindOrEmpty(NormalizeNationalIDInput(plan.NationalID), "users.nationalCode")))
		}
		qParts := []string{b.fullName(plan.Q)}
		if plan.QCodePattern != nil {
			qParts = append(qParts, b.like(`s."studentCode"`, plan.QCodePattern))
		}
		if plan.QNationalIDPattern != nil {
			qParts = append(qParts, `u."nationalCodeBlindIndex" = `+b.arg(pii.BlindOrEmpty(NormalizeNationalIDInput(plan.Q), "users.nationalCode")))
		}
		if c := joinOr(qParts); c != "" {
			b.add(c)
		}
		if plan.FacultyID != nil {
			b.add(`m."facultyId" = ` + b.arg(*plan.FacultyID))
		}
		if plan.MajorID != nil {
			b.add(`s."majorId" = ` + b.arg(*plan.MajorID))
		}
		if plan.DegreeID != nil {
			b.add(`s."degreeLevelId" = ` + b.arg(*plan.DegreeID))
		}
		if plan.Status != "ALL" {
			b.add("s.status = " + b.arg(plan.Status))
		}
		limitArg := b.arg(plan.Limit + 1)
		offsetArg := b.arg(plan.Offset)
		rows, err := s.Pool.Query(ctx, `
			select s.id, s."studentCode", u."firstName", u."lastName", u."nationalCodeEnc",
			       s."entryYear", s.status, m.name, f.name, d.title
			  from students s
			  join users u on u.id = s."userId"
			  left join majors m on m.id = s."majorId"
			  left join faculties f on f.id = m."facultyId"
			  left join degree_level_configs d on d.id = s."degreeLevelId"
			 where `+strings.Join(b.conds, " and ")+`
			 order by s.id desc limit `+limitArg+` offset `+offsetArg, b.args...)
		if err != nil {
			data.QueryError = true
			return data, nil
		}
		defer rows.Close()
		for rows.Next() {
			var r AdvancedSearchStudent
			var first, last, national *string
			if err := rows.Scan(&r.ID, &r.StudentCode, &first, &last, pii.ScanCode(&national),
				&r.EntryYear, &r.Status, &r.MajorName, &r.FacultyName, &r.DegreeTitle); err != nil {
				data.QueryError = true
				data.Students = []AdvancedSearchStudent{}
				return data, nil
			}
			r.FullName = strings.TrimSpace(strPtrValue(first) + " " + strPtrValue(last))
			if r.FullName == "" {
				r.FullName = "—"
			}
			r.NationalCodeMasked = MaskNationalCode(strPtrValue(national))
			r.StatusLabel = studentStatusFA[r.Status]
			if r.StatusLabel == "" {
				r.StatusLabel = r.Status
			}
			data.Students = append(data.Students, r)
		}
		if rows.Err() != nil {
			data.QueryError = true
			data.Students = []AdvancedSearchStudent{}
			return data, nil
		}
		if len(data.Students) > plan.Limit {
			data.HasMore = true
			data.Students = data.Students[:plan.Limit]
		}

	case "course":
		b.add(`c."universityId" = ` + b.arg(uniID))
		if isExpert {
			if expertLoadFailed {
				b.add("1 = 0")
			} else if expertFilters != nil {
				if len(expertFilters.universityIDs) > 0 && !containsID(expertFilters.universityIDs, uniID) {
					b.add("1 = 0")
				} else if len(expertFilters.departmentIDs)+len(expertFilters.facultyIDs)+len(expertFilters.majorIDs) > 0 {
					deptIDs := append([]int64{}, expertFilters.departmentIDs...)
					if len(expertFilters.majorIDs) > 0 {
						majorDepts, err := s.majorDepartmentIDs(ctx, uniID, expertFilters.majorIDs)
						if err == nil {
							deptIDs = append(deptIDs, majorDepts...)
						}
					}
					parts := []string{}
					if len(deptIDs) > 0 {
						parts = append(parts, `c."departmentId" = any(`+b.arg(deptIDs)+")")
					}
					if len(expertFilters.facultyIDs) > 0 {
						parts = append(parts, `d."facultyId" = any(`+b.arg(expertFilters.facultyIDs)+")")
					}
					if len(parts) == 0 {
						b.add("1 = 0")
					} else {
						b.add(joinOr(parts))
					}
				}
			}
		}
		if plan.NamePattern != nil {
			b.add(b.like("c.title", plan.NamePattern))
		}
		if plan.CodePattern != nil {
			b.add(b.like("c.code", plan.CodePattern))
		}
		qParts := []string{}
		if plan.QNamePattern != nil {
			qParts = append(qParts, b.like("c.title", plan.QNamePattern))
		}
		if plan.QCodePattern != nil {
			qParts = append(qParts, b.like("c.code", plan.QCodePattern))
		}
		if c := joinOr(qParts); c != "" {
			b.add(c)
		}
		if plan.FacultyID != nil {
			b.add(`d."facultyId" = ` + b.arg(*plan.FacultyID))
		}
		if plan.DegreeID != nil {
			b.add(`c."degreeLevelId" = ` + b.arg(*plan.DegreeID))
		}
		if plan.Status == "ACTIVE" {
			b.add(`coalesce(c."courseIsActive", 1) = 1`)
		}
		if plan.Status == "INACTIVE" {
			b.add(`coalesce(c."courseIsActive", 1) = 0`)
		}
		if plan.TermID != nil {
			termArg := b.arg(*plan.TermID)
			uniArg := b.arg(uniID)
			b.add(`exists (select 1 from course_offerings co
			          where co."courseId" = c.id and co."termId" = ` + termArg +
				` and co."universityId" = ` + uniArg + ")")
		}
		limitArg := b.arg(plan.Limit + 1)
		offsetArg := b.arg(plan.Offset)
		rows, err := s.Pool.Query(ctx, `
			select c.id, c.code, c.title, c.units::text, c."courseIsActive",
			       deg.title, f.name, d.name
			  from courses c
			  left join departments d on d.id = c."departmentId"
			  left join faculties f on f.id = d."facultyId"
			  left join degree_level_configs deg on deg.id = c."degreeLevelId"
			 where `+strings.Join(b.conds, " and ")+`
			 order by c.id desc limit `+limitArg+` offset `+offsetArg, b.args...)
		if err != nil {
			data.QueryError = true
			return data, nil
		}
		defer rows.Close()
		for rows.Next() {
			var r AdvancedSearchCourse
			if err := rows.Scan(&r.ID, &r.Code, &r.Title, &r.Units, &r.IsActive,
				&r.DegreeTitle, &r.FacultyName, &r.DepartmentName); err != nil {
				data.QueryError = true
				data.Courses = []AdvancedSearchCourse{}
				return data, nil
			}
			data.Courses = append(data.Courses, r)
		}
		if rows.Err() != nil {
			data.QueryError = true
			data.Courses = []AdvancedSearchCourse{}
			return data, nil
		}
		if len(data.Courses) > plan.Limit {
			data.HasMore = true
			data.Courses = data.Courses[:plan.Limit]
		}

	default: // professor
		b.add(`st."universityId" = ` + b.arg(uniID))
		if isExpert {
			if expertLoadFailed {
				b.add("1 = 0")
			} else if expertFilters != nil {
				switch {
				case len(expertFilters.universityIDs) > 0 && !containsID(expertFilters.universityIDs, uniID):
					b.add("1 = 0")
				case len(expertFilters.departmentIDs) > 0:
					b.add(`st."departmentId" = any(` + b.arg(expertFilters.departmentIDs) + ")")
				case len(expertFilters.facultyIDs) > 0:
					b.add(`st."facultyId" = any(` + b.arg(expertFilters.facultyIDs) + ")")
				case len(expertFilters.majorIDs) > 0:
					deptIDs, err := s.majorDepartmentIDs(ctx, uniID, expertFilters.majorIDs)
					if err != nil || len(deptIDs) == 0 {
						b.add("1 = 0")
					} else {
						b.add(`st."departmentId" = any(` + b.arg(deptIDs) + ")")
					}
				}
			}
		}
		if plan.NamePattern != nil {
			if c := b.fullName(plan.Name); c != "" {
				b.add(c)
			}
		}
		if plan.CodePattern != nil {
			b.add(joinOr([]string{
				b.like(`st."staffCode"`, plan.CodePattern),
				b.like(`st."personnelNo"`, plan.CodePattern),
			}))
		}
		if plan.NationalIDPattern != nil {
			b.add(`u."nationalCodeBlindIndex" = ` + b.arg(pii.BlindOrEmpty(NormalizeNationalIDInput(plan.NationalID), "users.nationalCode")))
		}
		qParts := []string{b.fullName(plan.Q)}
		if plan.QCodePattern != nil {
			qParts = append(qParts,
				b.like(`st."staffCode"`, plan.QCodePattern),
				b.like(`st."personnelNo"`, plan.QCodePattern))
		}
		if plan.QNationalIDPattern != nil {
			qParts = append(qParts, `u."nationalCodeBlindIndex" = `+b.arg(pii.BlindOrEmpty(NormalizeNationalIDInput(plan.Q), "users.nationalCode")))
		}
		if c := joinOr(qParts); c != "" {
			b.add(c)
		}
		if plan.FacultyID != nil {
			facultyArg := b.arg(*plan.FacultyID)
			b.add(`(st."facultyId" = ` + facultyArg + ` or d."facultyId" = ` + facultyArg + ")")
		}
		if plan.Status == "ACTIVE" {
			b.add(`coalesce(st."isActive", 1) = 1`)
		}
		if plan.Status == "INACTIVE" {
			b.add(`coalesce(st."isActive", 1) = 0`)
		}
		limitArg := b.arg(plan.Limit + 1)
		offsetArg := b.arg(plan.Offset)
		rows, err := s.Pool.Query(ctx, `
			select st.id, st."staffCode", st."personnelNo", u."firstName", u."lastName",
			       u."nationalCodeEnc", st."academicRank", st.degree, st."fieldMain",
			       st."isActive", f.name, d.name
			  from staff st
			  join users u on u.id = st."userId"
			  left join departments d on d.id = st."departmentId"
			  left join faculties f on f.id = st."facultyId"
			 where `+strings.Join(b.conds, " and ")+`
			 order by st.id desc limit `+limitArg+` offset `+offsetArg, b.args...)
		if err != nil {
			data.QueryError = true
			return data, nil
		}
		defer rows.Close()
		for rows.Next() {
			var r AdvancedSearchProfessor
			var first, last, national *string
			if err := rows.Scan(&r.ID, &r.StaffCode, &r.PersonnelNo, &first, &last, pii.ScanCode(&national),
				&r.AcademicRank, &r.Degree, &r.FieldMain, &r.IsActive,
				&r.FacultyName, &r.DepartmentName); err != nil {
				data.QueryError = true
				data.Professors = []AdvancedSearchProfessor{}
				return data, nil
			}
			r.FullName = strings.TrimSpace(strPtrValue(first) + " " + strPtrValue(last))
			if r.FullName == "" {
				r.FullName = "—"
			}
			r.NationalCodeMasked = MaskNationalCode(strPtrValue(national))
			data.Professors = append(data.Professors, r)
		}
		if rows.Err() != nil {
			data.QueryError = true
			data.Professors = []AdvancedSearchProfessor{}
			return data, nil
		}
		if len(data.Professors) > plan.Limit {
			data.HasMore = true
			data.Professors = data.Professors[:plan.Limit]
		}
	}
	return data, nil
}

func strPtrValue(v *string) string {
	if v == nil {
		return ""
	}
	return *v
}
