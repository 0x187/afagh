// ═══ Enrollment KPI report — port of admin/reports/enrollment-kpi ═══
package edu

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"backend-go/internal/session"
)

var enrollmentKPIStatuses = []string{"REGISTERED", "FINALIZED", "PENDING_COUNCIL", "WAITLISTED", "DROPPED"}

var enrollmentKPIStatusFA = map[string]string{
	"REGISTERED":      "ثبت‌شده",
	"FINALIZED":       "نهایی‌شده",
	"PENDING_COUNCIL": "در انتظار شورا",
	"WAITLISTED":      "لیست انتظار",
	"DROPPED":         "حذف‌شده",
}

func EnrollmentKPIStatusFA(status string) string {
	s := strings.ToUpper(strings.TrimSpace(status))
	if s == "" {
		return "نامشخص"
	}
	if label, ok := enrollmentKPIStatusFA[s]; ok {
		return label
	}
	return s
}

type EnrollmentKPIFilters struct {
	TermID        *int64  `json:"termId"`
	FacultyID     *int64  `json:"facultyId"`
	MajorID       *int64  `json:"majorId"`
	DegreeLevelID *int64  `json:"degreeLevelId"`
	Status        *string `json:"status"`
}

type EnrollmentKPIRow struct {
	EnrollmentID  int64
	StudentID     int64
	OfferingID    int64
	TermID        int64
	FacultyID     *int64
	FacultyName   *string
	MajorID       *int64
	MajorName     *string
	DegreeLevelID *int64
	DegreeTitle   *string
	Status        string
	Units         *float64
}

type EnrollmentKPISummary struct {
	Total           int     `json:"total"`
	Registered      int     `json:"registered"`
	Finalized       int     `json:"finalized"`
	PendingCouncil  int     `json:"pendingCouncil"`
	Waitlisted      int     `json:"waitlisted"`
	Dropped         int     `json:"dropped"`
	Other           int     `json:"other"`
	ActiveSeats     int     `json:"activeSeats"`
	UniqueStudents  int     `json:"uniqueStudents"`
	UniqueOfferings int     `json:"uniqueOfferings"`
	TotalUnits      float64 `json:"totalUnits"`
}

type EnrollmentKPITableRow struct {
	Key            string  `json:"key"`
	FacultyID      *int64  `json:"facultyId"`
	FacultyName    string  `json:"facultyName"`
	MajorID        *int64  `json:"majorId"`
	MajorName      string  `json:"majorName"`
	DegreeLevelID  *int64  `json:"degreeLevelId"`
	DegreeTitle    string  `json:"degreeTitle"`
	Total          int     `json:"total"`
	Registered     int     `json:"registered"`
	Finalized      int     `json:"finalized"`
	PendingCouncil int     `json:"pendingCouncil"`
	Waitlisted     int     `json:"waitlisted"`
	Dropped        int     `json:"dropped"`
	Other          int     `json:"other"`
	ActiveSeats    int     `json:"activeSeats"`
	Students       int     `json:"students"`
	Offerings      int     `json:"offerings"`
	Units          float64 `json:"units"`
}

type EnrollmentKPIStatusCount struct {
	Status string `json:"status"`
	Label  string `json:"label"`
	Count  int    `json:"count"`
}

type EnrollmentKPIOption struct {
	ID            int64  `json:"id"`
	TermCode      string `json:"termCode,omitempty"`
	Title         string `json:"title,omitempty"`
	Name          string `json:"name,omitempty"`
	IsCurrent     int    `json:"isCurrent,omitempty"`
	FacultyID     *int64 `json:"facultyId,omitempty"`
	DegreeLevelID *int64 `json:"degreeLevelId,omitempty"`
}

type EnrollmentKPIData struct {
	NoUniversity    bool                       `json:"noUniversity"`
	UniversityTitle string                     `json:"universityTitle"`
	Terms           []EnrollmentKPIOption      `json:"terms"`
	Faculties       []EnrollmentKPIOption      `json:"faculties"`
	Majors          []EnrollmentKPIOption      `json:"majors"`
	Degrees         []EnrollmentKPIOption      `json:"degrees"`
	Filters         EnrollmentKPIFilters       `json:"filters"`
	TermLabel       string                     `json:"termLabel"`
	ActiveFilters   int                        `json:"activeFilterCount"`
	LoadError       bool                       `json:"loadError"`
	Truncated       bool                       `json:"truncated"`
	MaxRows         int                        `json:"maxRows"`
	Summary         EnrollmentKPISummary       `json:"summary"`
	Table           []EnrollmentKPITableRow    `json:"table"`
	StatusBreakdown []EnrollmentKPIStatusCount `json:"statusBreakdown"`
}

var (
	kpiPositiveIntRe = regexp.MustCompile(`^\d{1,9}$`)
	kpiStatusRe      = regexp.MustCompile(`^[A-Z][A-Z_]{1,29}$`)
)

func parseKPIPositiveInt(raw string) *int64 {
	s := strings.TrimSpace(raw)
	if !kpiPositiveIntRe.MatchString(s) {
		return nil
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n <= 0 {
		return nil
	}
	return &n
}

// ParseEnrollmentKPIFilters mirrors parseEnrollmentKpiFilters.
func ParseEnrollmentKPIFilters(term, faculty, major, degree, status string) EnrollmentKPIFilters {
	f := EnrollmentKPIFilters{
		TermID:        parseKPIPositiveInt(term),
		FacultyID:     parseKPIPositiveInt(faculty),
		MajorID:       parseKPIPositiveInt(major),
		DegreeLevelID: parseKPIPositiveInt(degree),
	}
	s := strings.ToUpper(strings.TrimSpace(status))
	if kpiStatusRe.MatchString(s) {
		f.Status = &s
	}
	return f
}

func kpiSameID(rowID, filterID *int64) bool {
	if filterID == nil {
		return true
	}
	return rowID != nil && *rowID == *filterID
}

func enrollmentKPIMatches(row EnrollmentKPIRow, f EnrollmentKPIFilters) bool {
	if f.TermID != nil && row.TermID != *f.TermID {
		return false
	}
	if !kpiSameID(row.FacultyID, f.FacultyID) || !kpiSameID(row.MajorID, f.MajorID) || !kpiSameID(row.DegreeLevelID, f.DegreeLevelID) {
		return false
	}
	if f.Status != nil && strings.ToUpper(strings.TrimSpace(row.Status)) != *f.Status {
		return false
	}
	return true
}

func kpiUnitOf(units *float64) float64 {
	if units == nil || math.IsNaN(*units) || math.IsInf(*units, 0) || *units <= 0 {
		return 0
	}
	return *units
}

func kpiRound2(n float64) float64 { return math.Round(n*100) / 100 }

func countKPIStatus(status string, registered, finalized, pending, waitlisted, dropped, other *int) {
	switch status {
	case "REGISTERED":
		*registered++
	case "FINALIZED":
		*finalized++
	case "PENDING_COUNCIL":
		*pending++
	case "WAITLISTED":
		*waitlisted++
	case "DROPPED":
		*dropped++
	default:
		*other++
	}
}

// ComputeEnrollmentKPI mirrors computeEnrollmentKpi.
func ComputeEnrollmentKPI(rows []EnrollmentKPIRow, filters EnrollmentKPIFilters) (EnrollmentKPISummary, []EnrollmentKPITableRow, []EnrollmentKPIStatusCount) {
	filtered := make([]EnrollmentKPIRow, 0, len(rows))
	for _, row := range rows {
		if enrollmentKPIMatches(row, filters) {
			filtered = append(filtered, row)
		}
	}

	var summary EnrollmentKPISummary
	students := map[int64]bool{}
	offerings := map[int64]bool{}
	var units float64
	type group struct {
		row       EnrollmentKPITableRow
		students  map[int64]bool
		offerings map[int64]bool
	}
	groups := map[string]*group{}
	statusCounts := map[string]int{}

	label := func(v *string, fallback string) string {
		if v == nil || strings.TrimSpace(*v) == "" {
			return fallback
		}
		return strings.TrimSpace(*v)
	}
	idKey := func(v *int64) string {
		if v == nil {
			return "n"
		}
		return strconv.FormatInt(*v, 10)
	}

	for _, row := range filtered {
		status := strings.ToUpper(strings.TrimSpace(row.Status))
		summary.Total++
		countKPIStatus(status, &summary.Registered, &summary.Finalized, &summary.PendingCouncil, &summary.Waitlisted, &summary.Dropped, &summary.Other)
		students[row.StudentID] = true
		offerings[row.OfferingID] = true
		if status != "DROPPED" {
			units += kpiUnitOf(row.Units)
		}
		breakdownStatus := status
		if breakdownStatus == "" {
			breakdownStatus = "UNKNOWN"
		}
		statusCounts[breakdownStatus]++

		key := idKey(row.FacultyID) + ":" + idKey(row.MajorID) + ":" + idKey(row.DegreeLevelID)
		g := groups[key]
		if g == nil {
			g = &group{
				row: EnrollmentKPITableRow{
					Key: key, FacultyID: row.FacultyID, FacultyName: label(row.FacultyName, "بدون دانشکده"),
					MajorID: row.MajorID, MajorName: label(row.MajorName, "بدون رشته"),
					DegreeLevelID: row.DegreeLevelID, DegreeTitle: label(row.DegreeTitle, "بدون مقطع"),
				},
				students: map[int64]bool{}, offerings: map[int64]bool{},
			}
			groups[key] = g
		}
		g.row.Total++
		countKPIStatus(status, &g.row.Registered, &g.row.Finalized, &g.row.PendingCouncil, &g.row.Waitlisted, &g.row.Dropped, &g.row.Other)
		g.students[row.StudentID] = true
		g.offerings[row.OfferingID] = true
		if status != "DROPPED" {
			g.row.Units += kpiUnitOf(row.Units)
		}
	}
	summary.ActiveSeats = summary.Registered + summary.Finalized
	summary.UniqueStudents = len(students)
	summary.UniqueOfferings = len(offerings)
	summary.TotalUnits = kpiRound2(units)

	table := make([]EnrollmentKPITableRow, 0, len(groups))
	for _, g := range groups {
		g.row.ActiveSeats = g.row.Registered + g.row.Finalized
		g.row.Students = len(g.students)
		g.row.Offerings = len(g.offerings)
		g.row.Units = kpiRound2(g.row.Units)
		table = append(table, g.row)
	}
	sort.Slice(table, func(i, j int) bool {
		a, b := table[i], table[j]
		if a.Total != b.Total {
			return a.Total > b.Total
		}
		if a.FacultyName != b.FacultyName {
			return a.FacultyName < b.FacultyName
		}
		if a.MajorName != b.MajorName {
			return a.MajorName < b.MajorName
		}
		if a.DegreeTitle != b.DegreeTitle {
			return a.DegreeTitle < b.DegreeTitle
		}
		return a.Key < b.Key
	})

	breakdown := []EnrollmentKPIStatusCount{}
	seen := map[string]bool{}
	for _, status := range enrollmentKPIStatuses {
		if count, ok := statusCounts[status]; ok {
			breakdown = append(breakdown, EnrollmentKPIStatusCount{Status: status, Label: EnrollmentKPIStatusFA(status), Count: count})
			seen[status] = true
		}
	}
	unknown := []string{}
	for status := range statusCounts {
		if !seen[status] {
			unknown = append(unknown, status)
		}
	}
	sort.Strings(unknown)
	for _, status := range unknown {
		breakdown = append(breakdown, EnrollmentKPIStatusCount{Status: status, Label: EnrollmentKPIStatusFA(status), Count: statusCounts[status]})
	}
	return summary, table, breakdown
}

const enrollmentKPIMaxRows = 100000

// EnrollmentKPI loads the university-scoped report. termPresent distinguishes
// an absent/empty term parameter (default current) from term=all.
func (s *Service) EnrollmentKPI(ctx context.Context, user *session.User, uniCookie, term, faculty, major, degree, status string, termPresent bool) (*EnrollmentKPIData, error) {
	data := &EnrollmentKPIData{
		Terms: []EnrollmentKPIOption{}, Faculties: []EnrollmentKPIOption{},
		Majors: []EnrollmentKPIOption{}, Degrees: []EnrollmentKPIOption{},
		Table: []EnrollmentKPITableRow{}, StatusBreakdown: []EnrollmentKPIStatusCount{},
		MaxRows: enrollmentKPIMaxRows, TermLabel: "همهٔ ترم‌ها",
	}
	uni, err := s.Scope.CurrentUniversity(ctx, user, uniCookie)
	if err != nil || uni.ID <= 0 || uni.Kind == "NONE" {
		data.NoUniversity = true
		return data, nil
	}
	data.UniversityTitle = uni.Title
	uniID := uni.ID

	if rows, err := s.Pool.Query(ctx, `
		select id, "termCode", title, coalesce("isCurrent",0)::int
		  from academic_terms where "universityId" = $1
		 order by "sortOrder" desc nulls last, "termCode" desc limit 200`, uniID); err == nil {
		for rows.Next() {
			var o EnrollmentKPIOption
			var title *string
			if rows.Scan(&o.ID, &o.TermCode, &title, &o.IsCurrent) == nil && o.ID > 0 {
				if title != nil {
					o.Title = *title
				}
				data.Terms = append(data.Terms, o)
			}
		}
		rows.Close()
	}
	if rows, err := s.Pool.Query(ctx, `select id, name from faculties where "universityId" = $1 order by name asc`, uniID); err == nil {
		for rows.Next() {
			var o EnrollmentKPIOption
			if rows.Scan(&o.ID, &o.Name) == nil && o.ID > 0 {
				data.Faculties = append(data.Faculties, o)
			}
		}
		rows.Close()
	}
	if rows, err := s.Pool.Query(ctx, `
		select id, name, "facultyId", "degreeLevelId" from majors
		 where "universityId" = $1 order by name asc`, uniID); err == nil {
		for rows.Next() {
			var o EnrollmentKPIOption
			if rows.Scan(&o.ID, &o.Name, &o.FacultyID, &o.DegreeLevelID) == nil && o.ID > 0 {
				data.Majors = append(data.Majors, o)
			}
		}
		rows.Close()
	}
	if rows, err := s.Pool.Query(ctx, `
		select d.id, d.title from degree_level_configs d
		 where d.id in (
		   select m."degreeLevelId" from majors m where m."universityId" = $1 and m."degreeLevelId" is not null
		   union
		   select s."degreeLevelId" from students s where s."universityId" = $1 and s."degreeLevelId" is not null)
		 order by d.title asc`, uniID); err == nil {
		for rows.Next() {
			var o EnrollmentKPIOption
			if rows.Scan(&o.ID, &o.Title) == nil && o.ID > 0 {
				data.Degrees = append(data.Degrees, o)
			}
		}
		rows.Close()
	}

	filters := ParseEnrollmentKPIFilters(term, faculty, major, degree, status)
	if !termPresent && len(data.Terms) > 0 {
		current := data.Terms[0]
		for _, t := range data.Terms {
			if t.IsCurrent == 1 {
				current = t
				break
			}
		}
		filters.TermID = &current.ID
	}
	data.Filters = filters
	for _, active := range []bool{filters.TermID != nil, filters.FacultyID != nil, filters.MajorID != nil, filters.DegreeLevelID != nil, filters.Status != nil} {
		if active {
			data.ActiveFilters++
		}
	}
	if filters.TermID != nil {
		data.TermLabel = fmt.Sprintf("ترم #%d", *filters.TermID)
		for _, t := range data.Terms {
			if t.ID == *filters.TermID {
				title := t.Title
				if title == "" {
					title = t.TermCode
				}
				data.TermLabel = title
				if t.TermCode != "" {
					data.TermLabel += " (" + t.TermCode + ")"
				}
				break
			}
		}
	}

	args := []any{uniID}
	termClause := ""
	if filters.TermID != nil {
		args = append(args, *filters.TermID)
		termClause = " and t.id = $2"
	}
	rows, err := s.Pool.Query(ctx, `
		select e.id, e."studentId", e."offeringId", t.id,
		       fc.id, fc.name, m.id, m.name, d.id, d.title,
		       coalesce(e.status,'UNKNOWN'), coalesce(c.units,0)::float8
		  from enrollments e
		  join course_offerings co on co.id = e."offeringId"
		  join academic_terms t on t.id = co."termId"
		  join courses c on c.id = co."courseId"
		  join students s on s.id = e."studentId"
		  left join majors m on m.id = s."majorId"
		  left join faculties fc on fc.id = m."facultyId"
		  left join degree_level_configs d on d.id = s."degreeLevelId"
		 where t."universityId" = $1
		   and (co."universityId" = $1 or co."universityId" is null)
		   and (e."universityId" = $1 or e."universityId" is null)`+termClause+`
		 limit 100000`, args...)
	if err != nil {
		data.LoadError = true
		return data, nil
	}
	defer rows.Close()
	raw := []EnrollmentKPIRow{}
	for rows.Next() {
		var r EnrollmentKPIRow
		var units float64
		if err := rows.Scan(&r.EnrollmentID, &r.StudentID, &r.OfferingID, &r.TermID,
			&r.FacultyID, &r.FacultyName, &r.MajorID, &r.MajorName,
			&r.DegreeLevelID, &r.DegreeTitle, &r.Status, &units); err != nil {
			data.LoadError = true
			raw = nil
			break
		}
		r.Units = &units
		raw = append(raw, r)
	}
	if rows.Err() != nil {
		data.LoadError = true
		raw = nil
	}
	data.Truncated = len(raw) >= enrollmentKPIMaxRows
	data.Summary, data.Table, data.StatusBreakdown = ComputeEnrollmentKPI(raw, filters)
	return data, nil
}
