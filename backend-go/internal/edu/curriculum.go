// ═══ Curriculum planning mode (0146) + coverage board + course modes
// (0150/0152) — port of admin/curriculum/coverage/page.tsx,
// setCurriculumPlanningModeAction and finance-base course-modes entity. ═══
package edu

import (
	"context"
	"errors"
	"sort"
	"strings"

	"backend-go/internal/session"
)

// ── Coverage board (admin/curriculum/coverage) ──

type CoverageRow struct {
	MajorID       int64    `json:"majorId"`
	DegreeLevelID int64    `json:"degreeLevelId"`
	MajorCode     *string  `json:"majorCode"`
	MajorName     string   `json:"majorName"`
	DegreeTitle   string   `json:"degreeTitle"`
	Students      int      `json:"students"`
	Covered       int      `json:"covered"`
	Uncovered     int      `json:"uncovered"`
	UncoveredFrom *int     `json:"uncoveredFrom"`
	UncoveredTo   *int     `json:"uncoveredTo"`
	Published     int      `json:"published"`
	Draft         int      `json:"draft"`
	Archived      int      `json:"archived"`
	InProgress    int      `json:"inProgress"`
	PublishedFrom *int     `json:"publishedFrom"`
	PublishedTo   *int     `json:"publishedTo"`
	NewestDraftID *int64   `json:"newestDraftId"`
	PlanningModes []string `json:"planningModes"`
}

type CoverageData struct {
	UniversityTitle      string        `json:"universityTitle"`
	Rows                 []CoverageRow `json:"rows"`
	StudentsWithoutMajor int           `json:"studentsWithoutMajor"`
}

// CurriculumCoverage ports the coverage page queries 1:1 (fail-closed on
// university). planningModes is an extra surfacing of 0146 per group.
func (s *Service) CurriculumCoverage(ctx context.Context, user *session.User, uniCookie string) (*CoverageData, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, errors.New("دانشگاه فعال مشخص نیست")
	}
	data := &CoverageData{Rows: []CoverageRow{}}
	_ = s.Pool.QueryRow(ctx, `select title from universities where id = $1`, uniID).Scan(&data.UniversityTitle)

	type group struct{ majorID, degreeID int64 }
	groups := map[group]*CoverageRow{}
	order := []group{}
	get := func(majorID, degreeID int64) *CoverageRow {
		g := group{majorID, degreeID}
		if r, ok := groups[g]; ok {
			return r
		}
		r := &CoverageRow{MajorID: majorID, DegreeLevelID: degreeID, DegreeTitle: "—", PlanningModes: []string{}}
		groups[g] = r
		order = append(order, g)
		return r
	}

	// 3) labels first (all majors of the university)
	rows, err := s.Pool.Query(ctx, `
		select m.id, m."majorCode", m.name, m."degreeLevelId", d.title
		  from majors m left join degree_level_configs d on d.id = m."degreeLevelId"
		 where m."universityId" = $1 order by m.name asc`, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id, degreeID int64
		var code, degreeTitle *string
		var name string
		if err := rows.Scan(&id, &code, &name, &degreeID, &degreeTitle); err != nil {
			rows.Close()
			return nil, err
		}
		r := get(id, degreeID)
		r.MajorCode = code
		r.MajorName = name
		if degreeTitle != nil {
			r.DegreeTitle = *degreeTitle
		}
	}
	rows.Close()

	// 1) active students by major/degree
	rows, err = s.Pool.Query(ctx, `
		select s."majorId", s."degreeLevelId", count(*)::int
		  from students s
		 where s."universityId" = $1 and s.status = 'ACTIVE' and s."majorId" is not null
		 group by 1, 2`, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var majorID, degreeID int64
		var n int
		if err := rows.Scan(&majorID, &degreeID, &n); err != nil {
			rows.Close()
			return nil, err
		}
		get(majorID, degreeID).Students = n
	}
	rows.Close()

	// 2) versions by major/degree (+ planning modes, 0146)
	rows, err = s.Pool.Query(ctx, `
		select v."majorId", v."degreeLevelId",
		  (count(*) filter (where v.status = 'PUBLISHED'))::int,
		  (count(*) filter (where v.status = 'ARCHIVED'))::int,
		  (count(*) filter (where v.status = 'DRAFT'))::int,
		  (count(*) filter (where v.status = 'REVIEW'))::int,
		  (count(*) filter (where v.status = 'APPROVED'))::int,
		  (min(v."entryYearFrom") filter (
		    where v.status = 'PUBLISHED' and coalesce(v."catalogKind", 'NORMAL') = 'NORMAL'))::int,
		  (max(coalesce(v."entryYearTo", 9999)) filter (
		    where v.status = 'PUBLISHED' and coalesce(v."catalogKind", 'NORMAL') = 'NORMAL'))::int,
		  (array_agg(v.id order by v.id desc) filter (where v.status = 'DRAFT'))[1],
		  coalesce(array_agg(distinct coalesce(v."planningMode", 'TERM_MAPPED')), '{}')
		  from curriculum_versions v
		 where v."universityId" = $1
		 group by 1, 2`, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var majorID, degreeID int64
		var published, archived, draft, review, approved int
		var pubFrom, pubTo *int
		var newestDraft *int64
		var modes []string
		if err := rows.Scan(&majorID, &degreeID, &published, &archived, &draft, &review, &approved,
			&pubFrom, &pubTo, &newestDraft, &modes); err != nil {
			rows.Close()
			return nil, err
		}
		r := get(majorID, degreeID)
		r.Published, r.Archived, r.Draft = published, archived, draft
		r.InProgress = review + approved
		r.PublishedFrom, r.PublishedTo, r.NewestDraftID = pubFrom, pubTo, newestDraft
		if modes != nil {
			r.PlanningModes = modes
		}
	}
	rows.Close()

	// 4) covered/uncovered per group
	rows, err = s.Pool.Query(ctx, `
		with s as (
		  select st."majorId" as mid, st."degreeLevelId" as did, st."entryYear" as ey,
		    exists (
		      select 1 from curriculum_versions v
		       where v."majorId" = st."majorId"
		         and v."degreeLevelId" = st."degreeLevelId"
		         and v."universityId" = $1
		         and v.status = 'PUBLISHED'
		         and coalesce(v."catalogKind", 'NORMAL') = 'NORMAL'
		         and v."entryYearFrom" <= st."entryYear"
		         and coalesce(v."entryYearTo", 9999) >= st."entryYear"
		    ) as covered
		  from students st
		  where st."universityId" = $1 and st.status = 'ACTIVE' and st."majorId" is not null
		)
		select mid, did,
		  (count(*) filter (where covered))::int,
		  (min(ey) filter (where not covered))::int,
		  (max(ey) filter (where not covered))::int
		  from s group by 1, 2`, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var majorID, degreeID int64
		var covered int
		var from, to *int
		if err := rows.Scan(&majorID, &degreeID, &covered, &from, &to); err != nil {
			rows.Close()
			return nil, err
		}
		r := get(majorID, degreeID)
		r.Covered = covered
		r.UncoveredFrom, r.UncoveredTo = from, to
	}
	rows.Close()

	_ = s.Pool.QueryRow(ctx, `
		select count(*)::int from students s
		 where s."universityId" = $1 and s.status = 'ACTIVE' and s."majorId" is null`, uniID).
		Scan(&data.StudentsWithoutMajor)

	for _, g := range order {
		r := groups[g]
		if r.MajorName == "" {
			r.MajorName = "رشتهٔ #" + itoa(r.MajorID)
		}
		if r.Covered > r.Students {
			r.Covered = r.Students
		}
		r.Uncovered = r.Students - r.Covered
		if r.Uncovered < 0 {
			r.Uncovered = 0
		}
		data.Rows = append(data.Rows, *r)
	}
	sort.SliceStable(data.Rows, func(i, j int) bool {
		a, b := data.Rows[i], data.Rows[j]
		if a.Uncovered != b.Uncovered {
			return a.Uncovered > b.Uncovered
		}
		if a.Students != b.Students {
			return a.Students > b.Students
		}
		if a.MajorName != b.MajorName {
			return a.MajorName < b.MajorName
		}
		if a.DegreeTitle != b.DegreeTitle {
			return a.DegreeTitle < b.DegreeTitle
		}
		return a.MajorID < b.MajorID
	})
	return data, nil
}

func itoa(v int64) string {
	if v == 0 {
		return "0"
	}
	neg := v < 0
	if neg {
		v = -v
	}
	buf := []byte{}
	for v > 0 {
		buf = append([]byte{byte('0' + v%10)}, buf...)
		v /= 10
	}
	if neg {
		buf = append([]byte{'-'}, buf...)
	}
	return string(buf)
}

// NormalizePlanningMode: anything but COURSE_LIST is TERM_MAPPED (reference).
func NormalizePlanningMode(mode string) string {
	if mode == "COURSE_LIST" {
		return "COURSE_LIST"
	}
	return "TERM_MAPPED"
}

// CurriculumPlanningModeGet returns a version's planning mode + status.
func (s *Service) CurriculumPlanningModeGet(ctx context.Context, versionID int64) (map[string]any, error) {
	var mode *string
	var status string
	err := s.Pool.QueryRow(ctx, `
		select coalesce("planningMode",'TERM_MAPPED'), status from curriculum_versions where id = $1`,
		versionID).Scan(&mode, &status)
	if err != nil {
		return nil, errors.New("نسخهٔ برنامهٔ درسی یافت نشد.")
	}
	return map[string]any{
		"versionId": versionID, "planningMode": NormalizePlanningMode(deref(mode)), "status": status,
	}, nil
}

// CurriculumPlanningModeSet ports setCurriculumPlanningModeAction
// (EDITORS = ADMIN/EDU_EXPERT; DRAFT only).
func (s *Service) CurriculumPlanningModeSet(ctx context.Context, versionID int64, planningMode string) (string, error) {
	var status string
	err := s.Pool.QueryRow(ctx, `select status from curriculum_versions where id = $1`, versionID).Scan(&status)
	if err != nil {
		return "", errors.New("نسخهٔ برنامهٔ درسی یافت نشد.")
	}
	if status != "DRAFT" {
		return "", errors.New("تغییر حالت برنامه‌ریزی فقط در وضعیت DRAFT مجاز است.")
	}
	mode := NormalizePlanningMode(planningMode)
	if _, err := s.Pool.Exec(ctx, `
		update curriculum_versions set "planningMode" = $2 where id = $1`, versionID, mode); err != nil {
		return "", err
	}
	if mode == "COURSE_LIST" {
		return "حالت «فهرست دروس بدون ترم‌بندی» فعال شد.", nil
	}
	return "حالت «چارت ترم‌به‌ترم» فعال شد.", nil
}

// ── Course modes (0150/0152) ──

type CourseMode struct {
	ID             int64   `json:"id"`
	Code           string  `json:"code"`
	Title          string  `json:"title"`
	AppliesTuition int     `json:"appliesTuition"`
	Note           *string `json:"note"`
	UniversityID   *int64  `json:"universityId"`
}

// TuitionAppliesForMode ports the pure gate (fail-closed: applies).
func TuitionAppliesForMode(modeCode string, rows []CourseMode) bool {
	m := strings.ToLower(strings.TrimSpace(modeCode))
	if m == "" || len(rows) == 0 {
		return true
	}
	for _, r := range rows {
		if strings.ToLower(strings.TrimSpace(r.Code)) == m {
			return r.AppliesTuition != 0
		}
	}
	return true
}

func (s *Service) CourseModesList(ctx context.Context, user *session.User, uniCookie string) ([]CourseMode, error) {
	uniID, _ := s.UniversityID(ctx, user, uniCookie)
	var uniArg *int64
	if uniID > 0 {
		uniArg = &uniID
	}
	rows, err := s.Pool.Query(ctx, `
		select id, code, title, "appliesTuition", note, "universityId"
		  from course_modes
		 where ($1::int is null or "universityId" = $1 or "universityId" is null)
		 order by code asc`, uniArg)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CourseMode{}
	for rows.Next() {
		var m CourseMode
		if err := rows.Scan(&m.ID, &m.Code, &m.Title, &m.AppliesTuition, &m.Note, &m.UniversityID); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// CourseModeSave upserts by (code, university) — finance-base entity rules:
// code/title required, appliesTuition 0/1.
func (s *Service) CourseModeSave(ctx context.Context, user *session.User, uniCookie string, in CourseMode) (int64, error) {
	in.Code = strings.TrimSpace(in.Code)
	in.Title = strings.TrimSpace(in.Title)
	if in.Code == "" || len([]rune(in.Code)) > 20 {
		return 0, errors.New("کد دوره الزامی است (حداکثر ۲۰ نویسه).")
	}
	if in.Title == "" || len([]rune(in.Title)) > 60 {
		return 0, errors.New("عنوان دوره الزامی است (حداکثر ۶۰ نویسه).")
	}
	if in.AppliesTuition != 0 {
		in.AppliesTuition = 1
	}
	// finance-base course-modes entity: note maxLength 400.
	if in.Note != nil && len([]rune(*in.Note)) > 400 {
		return 0, errors.New("یادداشت حداکثر ۴۰۰ نویسه است.")
	}
	uniID, _ := s.UniversityID(ctx, user, uniCookie)
	var uniArg *int64
	if uniID > 0 {
		uniArg = &uniID
	}
	if in.ID > 0 {
		tag, err := s.Pool.Exec(ctx, `
			update course_modes set code=$2, title=$3, "appliesTuition"=$4, note=$5
			 where id=$1 and ($6::int is null or "universityId" = $6 or "universityId" is null)`,
			in.ID, in.Code, in.Title, in.AppliesTuition, in.Note, uniArg)
		if err != nil {
			return 0, err
		}
		if tag.RowsAffected() == 0 {
			return 0, errors.New("کد دوره یافت نشد.")
		}
		return in.ID, nil
	}
	var id int64
	err := s.Pool.QueryRow(ctx, `
		insert into course_modes (code, title, "appliesTuition", note, "universityId")
		values ($1,$2,$3,$4,$5) returning id`,
		in.Code, in.Title, in.AppliesTuition, in.Note, uniArg).Scan(&id)
	return id, err
}

// CourseModeDelete: only ADMIN (finance base-data DELETE_ROLES).
func (s *Service) CourseModeDelete(ctx context.Context, user *session.User, uniCookie string, id int64) error {
	uniID, _ := s.UniversityID(ctx, user, uniCookie)
	var uniArg *int64
	if uniID > 0 {
		uniArg = &uniID
	}
	tag, err := s.Pool.Exec(ctx, `
		delete from course_modes where id = $1
		  and ($2::int is null or "universityId" = $2 or "universityId" is null)`, id, uniArg)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("کد دوره یافت نشد.")
	}
	return nil
}
