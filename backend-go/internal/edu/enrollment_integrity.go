// ═══ Enrollment integrity — port of admin/enrollment-integrity ═══
package edu

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"backend-go/internal/session"
)

const seatCountSQL = `(
  (select count(*) from enrollments e
    where e."offeringId" = o.id and e.status = 'REGISTERED')
  + (select count(*) from enroll_bypass_requests b
    where b."offeringId" = o.id and b."seatReserved" = 1
      and b.status in ('PENDING_MANAGER', 'ESCALATED_EXPERT'))
)::int`

type integrityQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

type IntegrityDriftRow struct {
	OfferingID  int64   `json:"offeringId"`
	Stored      int     `json:"stored"`
	Computed    int     `json:"computed"`
	CourseCode  *string `json:"courseCode"`
	CourseTitle *string `json:"courseTitle"`
	GroupNumber *int    `json:"groupNumber"`
	TermID      int64   `json:"termId"`
	TermCode    *string `json:"termCode"`
	Capacity    *int    `json:"capacity"`
}

type IntegrityDuplicateRow struct {
	EnrollmentID int64    `json:"enrollmentId"`
	OfferingID   int64    `json:"offeringId"`
	GroupNumber  *int     `json:"groupNumber"`
	Status       string   `json:"status"`
	GradeValue   *float64 `json:"gradeValue"`
	RegisteredAt *string  `json:"registeredAt"`
	Keep         bool     `json:"keep"`
}

type IntegrityDuplicateGroup struct {
	Key         string                  `json:"key"`
	StudentID   int64                   `json:"studentId"`
	StudentCode *string                 `json:"studentCode"`
	StudentName string                  `json:"studentName"`
	TermID      int64                   `json:"termId"`
	TermCode    string                  `json:"termCode"`
	CourseID    int64                   `json:"courseId"`
	CourseCode  string                  `json:"courseCode"`
	CourseTitle string                  `json:"courseTitle"`
	Rows        []IntegrityDuplicateRow `json:"rows"`
	KeepReason  string                  `json:"keepReason"`
}

type IntegrityTerm struct {
	ID       int64  `json:"id"`
	TermCode string `json:"termCode"`
}

type EnrollmentIntegrityData struct {
	NoUniversity   bool                      `json:"noUniversity"`
	UniversityName string                    `json:"universityName"`
	ScopeTermCode  *string                   `json:"scopeTermCode"`
	KPI            IntegrityKPI              `json:"kpi"`
	Drift          []IntegrityDriftRow       `json:"drift"`
	Duplicates     []IntegrityDuplicateGroup `json:"duplicates"`
	Terms          []IntegrityTerm           `json:"terms"`
}

type IntegrityKPI struct {
	DriftOfferings  int `json:"driftOfferings"`
	TotalDrift      int `json:"totalDrift"`
	DuplicateGroups int `json:"duplicateGroups"`
	ExtraRows       int `json:"extraRows"`
}

type DuplicatePreview struct {
	Groups     int                       `json:"groups"`
	RowsToDrop int                       `json:"rowsToDrop"`
	Sample     []IntegrityDuplicateGroup `json:"sample"`
}

type DuplicateApplyResult struct {
	Groups             int `json:"groups"`
	RowsDropped        int `json:"rowsDropped"`
	OfferingsRecounted int `json:"offeringsRecounted"`
}

type rawDuplicateRow struct {
	EnrollmentID int64
	StudentID    int64
	StudentCode  *string
	FirstName    *string
	LastName     *string
	TermID       int64
	TermCode     *string
	CourseID     int64
	CourseCode   *string
	CourseTitle  *string
	OfferingID   int64
	GroupNumber  *int
	Status       string
	GradeValue   *float64
	RegisteredAt *time.Time
}

func (s *Service) integrityUniversity(ctx context.Context, user *session.User, uniCookie string) (int64, string, error) {
	uni, err := s.Scope.CurrentUniversity(ctx, user, uniCookie)
	if err != nil || uni.ID <= 0 || uni.Kind == "NONE" {
		return 0, "", errors.New("دانشگاه فعال مشخص نیست؛ عملیات انجام نشد.")
	}
	return uni.ID, uni.Title, nil
}

func (s *Service) countIntegrityDrift(ctx context.Context, uniID int64, termID *int64) (int, int, error) {
	var offerings, drift int
	err := s.Pool.QueryRow(ctx, `
		select count(*)::int,
		       coalesce(sum(abs(o."enrolledCount" - `+seatCountSQL+`)), 0)::int
		  from course_offerings o
		 where o."universityId" = $1
		   and ($2::int is null or o."termId" = $2::int)
		   and o."enrolledCount" is distinct from `+seatCountSQL,
		uniID, termID).Scan(&offerings, &drift)
	return offerings, drift, err
}

func (s *Service) loadIntegrityDrift(ctx context.Context, uniID int64, termID *int64) ([]IntegrityDriftRow, error) {
	rows, err := s.Pool.Query(ctx, `
		select o.id, o."enrolledCount"::int, `+seatCountSQL+`,
		       o."groupNumber", o."termId", o.capacity,
		       t."termCode", c.code, c.title
		  from course_offerings o
		  join courses c on c.id = o."courseId"
		  join academic_terms t on t.id = o."termId"
		 where o."universityId" = $1
		   and ($2::int is null or o."termId" = $2::int)
		   and o."enrolledCount" is distinct from `+seatCountSQL+`
		 order by abs(o."enrolledCount" - `+seatCountSQL+`) desc, o.id
		 limit 100`, uniID, termID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []IntegrityDriftRow{}
	for rows.Next() {
		var r IntegrityDriftRow
		if err := rows.Scan(&r.OfferingID, &r.Stored, &r.Computed, &r.GroupNumber,
			&r.TermID, &r.Capacity, &r.TermCode, &r.CourseCode, &r.CourseTitle); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func loadDuplicateRows(ctx context.Context, q integrityQuerier, uniID int64) ([]rawDuplicateRow, error) {
	rows, err := q.Query(ctx, `
		with dup as (
		  select e."studentId" as "studentId", o."termId" as "termId", o."courseId" as "courseId"
		    from enrollments e
		    join course_offerings o on o.id = e."offeringId"
		   where e.status in ('REGISTERED', 'WAITLISTED', 'PENDING_COUNCIL')
		     and o."universityId" = $1
		   group by e."studentId", o."termId", o."courseId"
		  having count(*) > 1
		)
		select e.id, e."studentId", s."studentCode", u2."firstName", u2."lastName",
		       o."termId", t."termCode", o."courseId", c.code, c.title,
		       o.id, o."groupNumber", e.status, e."gradeValue"::text, e."registeredAt"
		  from dup d
		  join enrollments e on e."studentId" = d."studentId"
		  join course_offerings o
		    on o.id = e."offeringId" and o."termId" = d."termId" and o."courseId" = d."courseId"
		  join students s on s.id = e."studentId"
		  join users u2 on u2.id = s."userId"
		  join academic_terms t on t.id = o."termId"
		  join courses c on c.id = o."courseId"
		 where e.status in ('REGISTERED', 'WAITLISTED', 'PENDING_COUNCIL')
		   and o."universityId" = $1
		 order by e."studentId", o."termId", o."courseId", e.id`, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []rawDuplicateRow{}
	for rows.Next() {
		var r rawDuplicateRow
		var grade *string
		if err := rows.Scan(&r.EnrollmentID, &r.StudentID, &r.StudentCode, &r.FirstName, &r.LastName,
			&r.TermID, &r.TermCode, &r.CourseID, &r.CourseCode, &r.CourseTitle,
			&r.OfferingID, &r.GroupNumber, &r.Status, &grade, &r.RegisteredAt); err != nil {
			return nil, err
		}
		if grade != nil {
			if n, err := strconv.ParseFloat(strings.TrimSpace(*grade), 64); err == nil && !math.IsNaN(n) && !math.IsInf(n, 0) {
				r.GradeValue = &n
			}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func duplicateOldest(a, b rawDuplicateRow) bool {
	at, bt := int64(math.MaxInt64), int64(math.MaxInt64)
	if a.RegisteredAt != nil {
		at = a.RegisteredAt.UnixMilli()
	}
	if b.RegisteredAt != nil {
		bt = b.RegisteredAt.UnixMilli()
	}
	if at != bt {
		return at < bt
	}
	return a.EnrollmentID < b.EnrollmentID
}

// PickDuplicateKeepRow mirrors pickKeepRow.
func PickDuplicateKeepRow(rows []rawDuplicateRow) (rawDuplicateRow, string) {
	graded := []rawDuplicateRow{}
	registered := []rawDuplicateRow{}
	for _, r := range rows {
		if r.GradeValue != nil {
			graded = append(graded, r)
		}
		if r.Status == "REGISTERED" {
			registered = append(registered, r)
		}
	}
	if len(graded) > 0 {
		sort.SliceStable(graded, func(i, j int) bool {
			if *graded[i].GradeValue != *graded[j].GradeValue {
				return *graded[i].GradeValue > *graded[j].GradeValue
			}
			return duplicateOldest(graded[i], graded[j])
		})
		return graded[0], "ردیفِ دارای نمره (بالاترین نمره)"
	}
	if len(registered) > 0 {
		sort.SliceStable(registered, func(i, j int) bool { return duplicateOldest(registered[i], registered[j]) })
		return registered[0], "قدیمی‌ترین ردیفِ REGISTERED"
	}
	sorted := append([]rawDuplicateRow{}, rows...)
	sort.SliceStable(sorted, func(i, j int) bool { return duplicateOldest(sorted[i], sorted[j]) })
	return sorted[0], "قدیمی‌ترین ردیف"
}

type duplicateGroup struct {
	key    string
	raw    []rawDuplicateRow
	keep   rawDuplicateRow
	reason string
}

func buildDuplicateGroups(rows []rawDuplicateRow) []duplicateGroup {
	byKey := map[string][]rawDuplicateRow{}
	for _, r := range rows {
		key := fmt.Sprintf("%d:%d:%d", r.StudentID, r.TermID, r.CourseID)
		byKey[key] = append(byKey[key], r)
	}
	groups := []duplicateGroup{}
	for key, list := range byKey {
		if len(list) <= 1 {
			continue
		}
		keep, reason := PickDuplicateKeepRow(list)
		groups = append(groups, duplicateGroup{key: key, raw: list, keep: keep, reason: reason})
	}
	sort.Slice(groups, func(i, j int) bool {
		if len(groups[i].raw) != len(groups[j].raw) {
			return len(groups[i].raw) > len(groups[j].raw)
		}
		return groups[i].key < groups[j].key
	})
	return groups
}

func duplicateGroupView(g duplicateGroup) IntegrityDuplicateGroup {
	first := g.raw[0]
	strOr := func(v *string, fallback string) string {
		if v == nil {
			return fallback
		}
		return *v
	}
	name := strings.TrimSpace(strOr(first.FirstName, "") + " " + strOr(first.LastName, ""))
	if name == "" {
		name = strOr(first.StudentCode, "—")
	}
	view := IntegrityDuplicateGroup{
		Key: g.key, StudentID: first.StudentID, StudentCode: first.StudentCode,
		StudentName: name, TermID: first.TermID, TermCode: strOr(first.TermCode, "—"),
		CourseID: first.CourseID, CourseCode: strOr(first.CourseCode, "—"),
		CourseTitle: strOr(first.CourseTitle, "—"), KeepReason: g.reason,
		Rows: []IntegrityDuplicateRow{},
	}
	for _, r := range g.raw {
		var registeredAt *string
		if r.RegisteredAt != nil {
			v := r.RegisteredAt.UTC().Format("2006-01-02T15:04:05.000Z")
			registeredAt = &v
		}
		view.Rows = append(view.Rows, IntegrityDuplicateRow{
			EnrollmentID: r.EnrollmentID, OfferingID: r.OfferingID,
			GroupNumber: r.GroupNumber, Status: r.Status, GradeValue: r.GradeValue,
			RegisteredAt: registeredAt, Keep: r.EnrollmentID == g.keep.EnrollmentID,
		})
	}
	return view
}

func (s *Service) duplicateSummary(ctx context.Context, uniID int64) (int, int, error) {
	var groups, extra int
	err := s.Pool.QueryRow(ctx, `
		select count(*)::int, coalesce(sum(t.n - 1), 0)::int
		  from (
		    select e."studentId", o."termId", o."courseId", count(*)::int as n
		      from enrollments e
		      join course_offerings o on o.id = e."offeringId"
		     where e.status in ('REGISTERED', 'WAITLISTED', 'PENDING_COUNCIL')
		       and o."universityId" = $1
		     group by e."studentId", o."termId", o."courseId"
		    having count(*) > 1
		  ) t`, uniID).Scan(&groups, &extra)
	return groups, extra, err
}

// EnrollmentIntegrityBoard mirrors the reference page data loading, including
// current-term drift scope and fail-closed university handling.
func (s *Service) EnrollmentIntegrityBoard(ctx context.Context, user *session.User, uniCookie string) (*EnrollmentIntegrityData, error) {
	data := &EnrollmentIntegrityData{
		Drift: []IntegrityDriftRow{}, Duplicates: []IntegrityDuplicateGroup{}, Terms: []IntegrityTerm{},
	}
	uni, err := s.Scope.CurrentUniversity(ctx, user, uniCookie)
	if err != nil || uni.ID <= 0 || uni.Kind == "NONE" {
		data.NoUniversity = true
		return data, nil
	}
	data.UniversityName = uni.Title
	if data.UniversityName == "" {
		data.UniversityName = "—"
	}
	var currentTermID *int64
	var currentTermCode *string
	if err := s.Pool.QueryRow(ctx, `
		select id, "termCode" from academic_terms
		 where "universityId" = $1 and "isCurrent" = 1
		 order by id desc limit 1`, uni.ID).Scan(&currentTermID, &currentTermCode); err == nil {
		if currentTermCode != nil && *currentTermCode != "" {
			data.ScopeTermCode = currentTermCode
		}
	} else {
		currentTermID = nil
	}
	if offerings, drift, err := s.countIntegrityDrift(ctx, uni.ID, currentTermID); err == nil {
		data.KPI.DriftOfferings = offerings
		data.KPI.TotalDrift = drift
	}
	if groups, extra, err := s.duplicateSummary(ctx, uni.ID); err == nil {
		data.KPI.DuplicateGroups = groups
		data.KPI.ExtraRows = extra
	}
	if drift, err := s.loadIntegrityDrift(ctx, uni.ID, currentTermID); err == nil {
		data.Drift = drift
	}
	if raw, err := loadDuplicateRows(ctx, s.Pool, uni.ID); err == nil {
		groups := buildDuplicateGroups(raw)
		if len(groups) > 100 {
			groups = groups[:100]
		}
		for _, g := range groups {
			data.Duplicates = append(data.Duplicates, duplicateGroupView(g))
		}
	}
	if rows, err := s.Pool.Query(ctx, `
		select id, "termCode" from academic_terms
		 where "universityId" = $1 order by "termCode" desc limit 60`, uni.ID); err == nil {
		for rows.Next() {
			var t IntegrityTerm
			var code *string
			if rows.Scan(&t.ID, &code) == nil {
				if code != nil {
					t.TermCode = *code
				} else {
					t.TermCode = strconv.FormatInt(t.ID, 10)
				}
				data.Terms = append(data.Terms, t)
			}
		}
		rows.Close()
	}
	return data, nil
}

type duplicatePlan struct {
	groups      []duplicateGroup
	dropIDs     []int64
	affectedIDs []int64
	sample      []IntegrityDuplicateGroup
	rowsToDrop  int
}

func planDuplicateCleanup(ctx context.Context, q integrityQuerier, uniID int64, sampleLimit int) (*duplicatePlan, error) {
	raw, err := loadDuplicateRows(ctx, q, uniID)
	if err != nil {
		return nil, err
	}
	groups := buildDuplicateGroups(raw)
	plan := &duplicatePlan{groups: groups, sample: []IntegrityDuplicateGroup{}}
	affected := map[int64]bool{}
	for _, g := range groups {
		for _, r := range g.raw {
			affected[r.OfferingID] = true
			if r.EnrollmentID != g.keep.EnrollmentID {
				plan.dropIDs = append(plan.dropIDs, r.EnrollmentID)
			}
		}
	}
	plan.rowsToDrop = len(plan.dropIDs)
	for id := range affected {
		plan.affectedIDs = append(plan.affectedIDs, id)
	}
	if sampleLimit < 1 {
		sampleLimit = 1
	}
	if sampleLimit > 500 {
		sampleLimit = 500
	}
	for i, g := range groups {
		if i >= sampleLimit {
			break
		}
		plan.sample = append(plan.sample, duplicateGroupView(g))
	}
	return plan, nil
}

// PreviewDuplicateCleanup writes nothing.
func (s *Service) PreviewDuplicateCleanup(ctx context.Context, user *session.User, uniCookie string) (*DuplicatePreview, error) {
	uniID, _, err := s.integrityUniversity(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	plan, err := planDuplicateCleanup(ctx, s.Pool, uniID, 50)
	if err != nil {
		return nil, err
	}
	return &DuplicatePreview{Groups: len(plan.groups), RowsToDrop: plan.rowsToDrop, Sample: plan.sample}, nil
}

func recountOfferings(ctx context.Context, q integrityQuerier, ids []int64) error {
	seen := map[int64]bool{}
	unique := []int64{}
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}
	for start := 0; start < len(unique); start += 500 {
		end := start + 500
		if end > len(unique) {
			end = len(unique)
		}
		if _, err := q.Exec(ctx, `
			update course_offerings o
			   set "enrolledCount" = sub.n
			  from (
			    select x.id as id, (
			      (select count(*) from enrollments e2
			        where e2."offeringId" = x.id and e2.status = 'REGISTERED')
			      + (select count(*) from enroll_bypass_requests b
			          where b."offeringId" = x.id and b."seatReserved" = 1
			            and b.status in ('PENDING_MANAGER', 'ESCALATED_EXPERT'))
			    )::int as n
			      from course_offerings x
			     where x.id = any($1)
			  ) sub
			 where o.id = sub.id
			   and o."enrolledCount" is distinct from sub.n`, unique[start:end]); err != nil {
			return err
		}
	}
	return nil
}

// ApplyDuplicateCleanup soft-drops duplicate rows in one transaction.
func (s *Service) ApplyDuplicateCleanup(ctx context.Context, user *session.User, uniCookie string, confirm bool) (*DuplicateApplyResult, error) {
	uniID, _, err := s.integrityUniversity(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	if !confirm {
		return nil, errors.New("اجرای پاک‌سازی فقط با تأیید صریح مجاز است.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext('enrollment-duplicate-cleanup'))`); err != nil {
		return nil, err
	}
	plan, err := planDuplicateCleanup(ctx, tx, uniID, 1)
	if err != nil {
		return nil, err
	}
	if len(plan.dropIDs) == 0 {
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &DuplicateApplyResult{Groups: len(plan.groups)}, nil
	}
	touched := map[int64]bool{}
	for _, id := range plan.affectedIDs {
		touched[id] = true
	}
	dropped := 0
	for start := 0; start < len(plan.dropIDs); start += 200 {
		end := start + 200
		if end > len(plan.dropIDs) {
			end = len(plan.dropIDs)
		}
		rows, err := tx.Query(ctx, `
			update enrollments
			   set status = 'DROPPED',
			       "enrollOverrideReason" = 'پاک‌سازی رکورد تکراری (سیستم)'
			 where id = any($1)
			   and status in ('REGISTERED', 'WAITLISTED', 'PENDING_COUNCIL')
			returning "offeringId"`, plan.dropIDs[start:end])
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var offeringID int64
			if err := rows.Scan(&offeringID); err != nil {
				rows.Close()
				return nil, err
			}
			touched[offeringID] = true
			dropped++
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}
	offeringIDs := []int64{}
	for id := range touched {
		if id > 0 {
			offeringIDs = append(offeringIDs, id)
		}
	}
	if err := recountOfferings(ctx, tx, offeringIDs); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &DuplicateApplyResult{
		Groups: len(plan.groups), RowsDropped: dropped, OfferingsRecounted: len(offeringIDs),
	}, nil
}

// FixOfferingDrift recounts every drifted offering in the university.
func (s *Service) FixOfferingDrift(ctx context.Context, user *session.User, uniCookie string) (int, int, error) {
	uniID, _, err := s.integrityUniversity(ctx, user, uniCookie)
	if err != nil {
		return 0, 0, err
	}
	_, driftBefore, err := s.countIntegrityDrift(ctx, uniID, nil)
	if err != nil {
		return 0, 0, err
	}
	rows, err := s.Pool.Query(ctx, `
		select o.id from course_offerings o
		 where o."universityId" = $1
		   and o."enrolledCount" is distinct from `+seatCountSQL+`
		 order by o.id`, uniID)
	if err != nil {
		return 0, 0, err
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, 0, err
		}
		if id > 0 {
			ids = append(ids, id)
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, 0, err
	}
	rows.Close()
	for start := 0; start < len(ids); start += 200 {
		end := start + 200
		if end > len(ids) {
			end = len(ids)
		}
		if err := recountOfferings(ctx, s.Pool, ids[start:end]); err != nil {
			return 0, 0, err
		}
	}
	return len(ids), driftBefore, nil
}

// FixTermDrift recounts one term's offerings in the active university.
func (s *Service) FixTermDrift(ctx context.Context, user *session.User, uniCookie string, termID int64) (int, error) {
	uniID, _, err := s.integrityUniversity(ctx, user, uniCookie)
	if err != nil {
		return 0, err
	}
	if termID <= 0 {
		return 0, errors.New("ترم انتخاب‌شده معتبر نیست.")
	}
	rows, err := s.Pool.Query(ctx, `
		update course_offerings o
		   set "enrolledCount" = `+seatCountSQL+`
		 where o."termId" = $1
		   and o."universityId" = $2
		   and o."enrolledCount" is distinct from `+seatCountSQL+`
		returning o.id`, termID, uniID)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	updated := 0
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return 0, err
		}
		updated++
	}
	return updated, rows.Err()
}
