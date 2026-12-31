// ═══ organizational department management ═══
//
// Port of upstream admin/departments/actions.ts: department list with head
// and member/course/major counts, staff picks, faculty code, create/update
// department (unique code, unique name inside the faculty), set/remove the
// department head (DEP_HEAD role granted/revoked only when the person heads
// no other department), staff department assignment, group content, and
// orphan courses/majors listing + assignment. Roles ADMIN/VICE_EDU are
// enforced in httpapi; every operation is scoped to the active university
// plus global rows (universityId IS NULL) and fails closed without one.
// Deviation from upstream: a created department is stamped with the active
// university (upstream left it NULL/global), and mutations verify the target
// row is inside the scope instead of trusting the id.
package admin

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"backend-go/internal/fa"
)

// OrgDepartmentRow is one department with head + counts (DeptRow port).
type OrgDepartmentRow struct {
	ID           int64   `json:"id"`
	Name         string  `json:"name"`
	Code         *string `json:"code"`
	Kind         string  `json:"kind"`
	IsActive     bool    `json:"isActive"`
	FacultyID    int64   `json:"facultyId"`
	FacultyName  string  `json:"facultyName"`
	FacultyCode  *string `json:"facultyCode"`
	HeadStaffID  *int64  `json:"headStaffId"`
	HeadName     *string `json:"headName"`
	HeadUserID   *int64  `json:"headUserId"`
	Members      int     `json:"members"`
	CoursesCount int     `json:"coursesCount"`
	MajorsCount  int     `json:"majorsCount"`
}

// OrgStaffPick is one staff row for head/member pickers (StaffPick port).
type OrgStaffPick struct {
	ID        int64   `json:"id"`
	UserID    *int64  `json:"userId"`
	Name      string  `json:"name"`
	StaffCode *string `json:"staffCode"`
	Rank      *string `json:"rank"`
	DeptID    *int64  `json:"deptId"`
	DeptName  *string `json:"deptName"`
}

// OrgFacultyRow is one faculty (listFaculties port).
type OrgFacultyRow struct {
	ID   int64   `json:"id"`
	Name string  `json:"name"`
	Code *string `json:"code"`
}

// DepartmentsOrgWorkspace is the whole departments page payload.
type DepartmentsOrgWorkspace struct {
	Departments   []OrgDepartmentRow `json:"departments"`
	Faculties     []OrgFacultyRow    `json:"faculties"`
	Staff         []OrgStaffPick     `json:"staff"`
	OrphanCourses int                `json:"orphanCourses"`
	OrphanMajors  int                `json:"orphanMajors"`
}

func orgUni(uniID *int64) (int64, error) {
	if uniID == nil || *uniID <= 0 {
		return 0, errors.New("دانشگاه فعال نامشخص است.")
	}
	return *uniID, nil
}

// normalizeDeptKind mirrors the upstream kind coercion.
func normalizeDeptKind(kind string) string {
	if strings.TrimSpace(kind) == "GENERAL" {
		return "GENERAL"
	}
	return "ACADEMIC"
}

// validateDepartmentInput is the pure part of create/update validation.
func validateDepartmentInput(name string, facultyID int64) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", errors.New("نام گروه الزامی است.")
	}
	if facultyID <= 0 {
		return "", errors.New("دانشکده را انتخاب کنید.")
	}
	return name, nil
}

// DepartmentsOrgWorkspaceData ports listDepartments + listStaffPicks +
// listFaculties + countOrphanCourses (+ orphan majors count for the UI).
func (s *Service) DepartmentsOrgWorkspaceData(ctx context.Context, uniID *int64) (*DepartmentsOrgWorkspace, error) {
	uni, err := orgUni(uniID)
	if err != nil {
		return nil, err
	}
	ws := &DepartmentsOrgWorkspace{
		Departments: []OrgDepartmentRow{}, Faculties: []OrgFacultyRow{}, Staff: []OrgStaffPick{},
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select d.id, d.name, d."departmentCode", coalesce(d.kind,'ACADEMIC'), coalesce(d."isActive",1),
		       d."facultyId", f.name, f."facultyCode", d."headStaffId",
		       hs.title, hu."firstName", hu."lastName", hu.id,
		       (select count(*)::int from staff st where st."departmentId" = d.id),
		       (select count(*)::int from courses c where c."departmentId" = d.id),
		       (select count(*)::int from majors m where m."departmentId" = d.id)
		  from departments d
		  join faculties f on f.id = d."facultyId"
		  left join staff hs on hs.id = d."headStaffId"
		  left join users hu on hu.id = hs."userId"
		 where (d."universityId" = $1 or d."universityId" is null)
		 order by f.name, d.name`, uni)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r OrgDepartmentRow
		var kind string
		var active int
		var headTitle, headFirst, headLast *string
		if err := rows.Scan(&r.ID, &r.Name, &r.Code, &kind, &active, &r.FacultyID, &r.FacultyName,
			&r.FacultyCode, &r.HeadStaffID, &headTitle, &headFirst, &headLast, &r.HeadUserID,
			&r.Members, &r.CoursesCount, &r.MajorsCount); err != nil {
			continue
		}
		r.Kind = normalizeDeptKind(kind)
		r.IsActive = active != 0
		if r.HeadStaffID != nil {
			name := strings.TrimSpace(strings.Join(nonEmpty(derefStr(headTitle), derefStr(headFirst), derefStr(headLast)), " "))
			r.HeadName = &name
		}
		ws.Departments = append(ws.Departments, r)
	}
	rows.Close()

	frows, err := s.DB.Pool.Query(ctx, `
		select id, name, "facultyCode" from faculties
		 where ("universityId" = $1 or "universityId" is null) order by name`, uni)
	if err == nil {
		for frows.Next() {
			var f OrgFacultyRow
			if err := frows.Scan(&f.ID, &f.Name, &f.Code); err == nil {
				ws.Faculties = append(ws.Faculties, f)
			}
		}
		frows.Close()
	}

	srows, err := s.DB.Pool.Query(ctx, `
		select st.id, st."userId", u."firstName", u."lastName", st.title, st."staffCode",
		       st."academicRank", st."departmentId", d.name
		  from staff st
		  left join users u on u.id = st."userId"
		  left join departments d on d.id = st."departmentId"
		 where (st."universityId" = $1 or st."universityId" is null)
		   and coalesce(st."isActive",1) <> 0
		 order by u."lastName", u."firstName"`, uni)
	if err == nil {
		for srows.Next() {
			var p OrgStaffPick
			var first, last, title *string
			if err := srows.Scan(&p.ID, &p.UserID, &first, &last, &title, &p.StaffCode, &p.Rank, &p.DeptID, &p.DeptName); err != nil {
				continue
			}
			p.Name = strings.TrimSpace(strings.Join(nonEmpty(derefStr(title), derefStr(first), derefStr(last)), " "))
			if p.Name == "" {
				code := derefStr(p.StaffCode)
				if code == "" {
					code = fmt.Sprint(p.ID)
				}
				p.Name = "کد " + code
			}
			ws.Staff = append(ws.Staff, p)
		}
		srows.Close()
	}

	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from courses
		 where "departmentId" is null and ("universityId" = $1 or "universityId" is null)`, uni).Scan(&ws.OrphanCourses)
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from majors
		 where "departmentId" is null and ("universityId" = $1 or "universityId" is null)`, uni).Scan(&ws.OrphanMajors)
	return ws, nil
}

func nonEmpty(parts ...string) []string {
	out := []string{}
	for _, p := range parts {
		if strings.TrimSpace(p) != "" {
			out = append(out, strings.TrimSpace(p))
		}
	}
	return out
}

// deptInScope verifies a department exists inside the university scope.
func (s *Service) deptInScope(ctx context.Context, uni, deptID int64) error {
	var owner *int64
	err := s.DB.Pool.QueryRow(ctx, `select "universityId" from departments where id = $1`, deptID).Scan(&owner)
	if err != nil || (owner != nil && *owner != uni) {
		return errors.New("گروه یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	return nil
}

// SetFacultyCode ports setFacultyCodeAction (unique code across faculties).
func (s *Service) SetFacultyCode(ctx context.Context, uniID *int64, facultyID int64, code string) error {
	uni, err := orgUni(uniID)
	if err != nil {
		return err
	}
	if facultyID <= 0 {
		return errors.New("دانشکده نامعتبر است.")
	}
	code = strings.TrimSpace(code)
	var owner *int64
	if err := s.DB.Pool.QueryRow(ctx, `select "universityId" from faculties where id = $1`, facultyID).Scan(&owner); err != nil ||
		(owner != nil && *owner != uni) {
		return errors.New("دانشکده یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	if code != "" {
		var dup int64
		if err := s.DB.Pool.QueryRow(ctx,
			`select id from faculties where "facultyCode" = $1 and id <> $2 limit 1`, code, facultyID).Scan(&dup); err == nil {
			return fmt.Errorf("کد «%s» برای دانشکدهٔ دیگری ثبت شده است.", code)
		}
	}
	_, err = s.DB.Pool.Exec(ctx, `update faculties set "facultyCode" = nullif($2,'') where id = $1`, facultyID, code)
	return err
}

// DepartmentInput is the create/update payload.
type DepartmentInput struct {
	Name        string `json:"name"`
	FacultyID   int64  `json:"facultyId"`
	Code        string `json:"code"`
	Kind        string `json:"kind"`
	IsActive    *bool  `json:"isActive"`
	HeadStaffID *int64 `json:"headStaffId"`
}

func (s *Service) checkDeptDuplicates(ctx context.Context, name, code string, facultyID, excludeID int64) error {
	if code != "" {
		var dupName string
		if err := s.DB.Pool.QueryRow(ctx,
			`select name from departments where "departmentCode" = $1 and id <> $2 limit 1`,
			code, excludeID).Scan(&dupName); err == nil {
			return fmt.Errorf("کد گروه «%s» قبلاً برای «%s» ثبت شده — کد باید یکتا باشد.", code, dupName)
		}
	}
	// Duplicate names are only forbidden inside the same faculty.
	var dup int64
	if err := s.DB.Pool.QueryRow(ctx,
		`select id from departments where name = $1 and "facultyId" = $2 and id <> $3 limit 1`,
		name, facultyID, excludeID).Scan(&dup); err == nil {
		if excludeID > 0 {
			return fmt.Errorf("گروه دیگری با نام «%s» در این دانشکده هست.", name)
		}
		return fmt.Errorf("گروهی با نام «%s» در این دانشکده از قبل هست.", name)
	}
	return nil
}

// CreateDepartment ports createDepartmentAction (+ optional head).
func (s *Service) CreateDepartment(ctx context.Context, uniID *int64, in DepartmentInput) (int64, error) {
	uni, err := orgUni(uniID)
	if err != nil {
		return 0, err
	}
	name, err := validateDepartmentInput(in.Name, in.FacultyID)
	if err != nil {
		return 0, err
	}
	code := strings.TrimSpace(in.Code)
	if err := s.checkDeptDuplicates(ctx, name, code, in.FacultyID, 0); err != nil {
		return 0, err
	}
	var id int64
	if err := s.DB.Pool.QueryRow(ctx, `
		insert into departments (name, "facultyId", "departmentCode", kind, "isActive", "universityId")
		values ($1, $2, nullif($3,''), $4, 1, $5) returning id`,
		name, in.FacultyID, code, normalizeDeptKind(in.Kind), uni).Scan(&id); err != nil {
		return 0, err
	}
	if in.HeadStaffID != nil && *in.HeadStaffID > 0 {
		if err := s.setDepartmentHeadInternal(ctx, uni, id, in.HeadStaffID); err != nil {
			return id, err
		}
	}
	return id, nil
}

// UpdateDepartment ports updateDepartmentAction.
func (s *Service) UpdateDepartment(ctx context.Context, uniID *int64, id int64, in DepartmentInput) error {
	uni, err := orgUni(uniID)
	if err != nil {
		return err
	}
	if id <= 0 {
		return errors.New("گروه نامعتبر است.")
	}
	name, err := validateDepartmentInput(in.Name, in.FacultyID)
	if err != nil {
		return err
	}
	if err := s.deptInScope(ctx, uni, id); err != nil {
		return err
	}
	code := strings.TrimSpace(in.Code)
	if err := s.checkDeptDuplicates(ctx, name, code, in.FacultyID, id); err != nil {
		return err
	}
	active := 1
	if in.IsActive != nil && !*in.IsActive {
		active = 0
	}
	_, err = s.DB.Pool.Exec(ctx, `
		update departments set name = $2, "facultyId" = $3, "departmentCode" = nullif($4,''),
		       kind = $5, "isActive" = $6
		 where id = $1`, id, name, in.FacultyID, code, normalizeDeptKind(in.Kind), active)
	return err
}

func (s *Service) depHeadRoleID(ctx context.Context) (int64, bool) {
	var id int64
	err := s.DB.Pool.QueryRow(ctx, `select id from roles where code = 'DEP_HEAD' limit 1`).Scan(&id)
	return id, err == nil
}

// grantDepHead adds only the DEP_HEAD role row (never touches other roles).
func (s *Service) grantDepHead(ctx context.Context, userID int64) {
	rid, ok := s.depHeadRoleID(ctx)
	if !ok {
		return
	}
	_, _ = s.DB.Pool.Exec(ctx, `
		insert into user_roles ("userId", "roleId") values ($1, $2)
		on conflict ("userId", "roleId") do nothing`, userID, rid)
}

// revokeDepHeadIfUnused removes DEP_HEAD only when the person heads no
// department anymore — and only that one role row.
func (s *Service) revokeDepHeadIfUnused(ctx context.Context, staffID int64, userID *int64) {
	if userID == nil {
		return
	}
	var heads int
	_ = s.DB.Pool.QueryRow(ctx,
		`select count(*)::int from departments where "headStaffId" = $1`, staffID).Scan(&heads)
	if heads > 0 {
		return
	}
	rid, ok := s.depHeadRoleID(ctx)
	if !ok {
		return
	}
	_, _ = s.DB.Pool.Exec(ctx,
		`delete from user_roles where "userId" = $1 and "roleId" = $2`, *userID, rid)
}

func (s *Service) staffUserID(ctx context.Context, staffID int64) *int64 {
	var userID *int64
	_ = s.DB.Pool.QueryRow(ctx, `select "userId" from staff where id = $1`, staffID).Scan(&userID)
	return userID
}

// setDepartmentHeadInternal ports setHeadInternal (+ removal when staffID nil).
func (s *Service) setDepartmentHeadInternal(ctx context.Context, uni, deptID int64, staffID *int64) error {
	var prev *int64
	_ = s.DB.Pool.QueryRow(ctx, `select "headStaffId" from departments where id = $1`, deptID).Scan(&prev)
	if _, err := s.DB.Pool.Exec(ctx,
		`update departments set "headStaffId" = $2 where id = $1`, deptID, staffID); err != nil {
		return err
	}
	if staffID != nil {
		if uid := s.staffUserID(ctx, *staffID); uid != nil {
			s.grantDepHead(ctx, *uid)
		}
	}
	if prev != nil && (staffID == nil || *prev != *staffID) {
		s.revokeDepHeadIfUnused(ctx, *prev, s.staffUserID(ctx, *prev))
	}
	return nil
}

// SetDepartmentHead ports setDepartmentHeadAction; staffID nil removes the head.
func (s *Service) SetDepartmentHead(ctx context.Context, uniID *int64, deptID int64, staffID *int64) error {
	uni, err := orgUni(uniID)
	if err != nil {
		return err
	}
	if deptID <= 0 {
		return errors.New("گروه نامعتبر است.")
	}
	if err := s.deptInScope(ctx, uni, deptID); err != nil {
		return err
	}
	if staffID == nil || *staffID <= 0 {
		return s.setDepartmentHeadInternal(ctx, uni, deptID, nil)
	}
	var userID *int64
	err = s.DB.Pool.QueryRow(ctx, `select "userId" from staff where id = $1`, *staffID).Scan(&userID)
	if err != nil {
		return errors.New("پروندهٔ کارمندی یافت نشد.")
	}
	if userID == nil {
		return errors.New("این پرونده حساب کاربری ندارد؛ ابتدا حساب بسازید تا بتواند وارد پنل شود.")
	}
	return s.setDepartmentHeadInternal(ctx, uni, deptID, staffID)
}

// SetStaffDepartment ports setStaffDepartmentAction; deptID nil removes the
// staff member from their department (and faculty).
func (s *Service) SetStaffDepartment(ctx context.Context, uniID *int64, staffID int64, deptID *int64) error {
	uni, err := orgUni(uniID)
	if err != nil {
		return err
	}
	if staffID <= 0 {
		return errors.New("پروندهٔ کارمندی نامعتبر است.")
	}
	var facultyID *int64
	if deptID != nil && *deptID > 0 {
		var fid int64
		err := s.DB.Pool.QueryRow(ctx, `
			select "facultyId" from departments
			 where id = $1 and ("universityId" = $2 or "universityId" is null)`, *deptID, uni).Scan(&fid)
		if err != nil {
			return errors.New("گروه یافت نشد.")
		}
		facultyID = &fid
	} else {
		deptID = nil
	}
	tag, err := s.DB.Pool.Exec(ctx,
		`update staff set "departmentId" = $2, "facultyId" = $3 where id = $1`, staffID, deptID, facultyID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("پروندهٔ کارمندی یافت نشد.")
	}
	return nil
}

// OrgGroupContent is listGroupContent's payload.
type OrgGroupContent struct {
	Courses []OrgCourseRow `json:"courses"`
	Majors  []OrgMajorRow  `json:"majors"`
}

// OrgCourseRow is a course row in group/orphan lists.
type OrgCourseRow struct {
	ID         int64   `json:"id"`
	Code       string  `json:"code"`
	Title      string  `json:"title"`
	CourseType *string `json:"courseType,omitempty"`
}

// OrgMajorRow is a major row in group/orphan lists.
type OrgMajorRow struct {
	ID   int64   `json:"id"`
	Code *string `json:"code"`
	Name string  `json:"name"`
}

// ListGroupContent ports listGroupContent (empty when out of scope).
func (s *Service) ListGroupContent(ctx context.Context, uniID *int64, deptID int64) (*OrgGroupContent, error) {
	uni, err := orgUni(uniID)
	if err != nil {
		return nil, err
	}
	out := &OrgGroupContent{Courses: []OrgCourseRow{}, Majors: []OrgMajorRow{}}
	if err := s.deptInScope(ctx, uni, deptID); err != nil {
		return out, nil
	}
	crows, err := s.DB.Pool.Query(ctx,
		`select id, code, title from courses where "departmentId" = $1 order by code`, deptID)
	if err == nil {
		for crows.Next() {
			var r OrgCourseRow
			if err := crows.Scan(&r.ID, &r.Code, &r.Title); err == nil {
				out.Courses = append(out.Courses, r)
			}
		}
		crows.Close()
	}
	mrows, err := s.DB.Pool.Query(ctx,
		`select id, "majorCode", name from majors where "departmentId" = $1 order by name`, deptID)
	if err == nil {
		for mrows.Next() {
			var r OrgMajorRow
			if err := mrows.Scan(&r.ID, &r.Code, &r.Name); err == nil {
				out.Majors = append(out.Majors, r)
			}
		}
		mrows.Close()
	}
	return out, nil
}

// UnassignCourseFromDepartment ports unassignCourseAction.
func (s *Service) UnassignCourseFromDepartment(ctx context.Context, uniID *int64, courseID int64) error {
	uni, err := orgUni(uniID)
	if err != nil {
		return err
	}
	if courseID <= 0 {
		return errors.New("درس نامعتبر است.")
	}
	_, err = s.DB.Pool.Exec(ctx, `
		update courses set "departmentId" = null
		 where id = $1 and ("universityId" = $2 or "universityId" is null)`, courseID, uni)
	return err
}

// UnassignMajorFromDepartment ports unassignMajorAction.
func (s *Service) UnassignMajorFromDepartment(ctx context.Context, uniID *int64, majorID int64) error {
	uni, err := orgUni(uniID)
	if err != nil {
		return err
	}
	if majorID <= 0 {
		return errors.New("رشته نامعتبر است.")
	}
	_, err = s.DB.Pool.Exec(ctx, `
		update majors set "departmentId" = null
		 where id = $1 and ("universityId" = $2 or "universityId" is null)`, majorID, uni)
	return err
}

// OrphanPage is a paged orphan list.
type OrphanPage[T any] struct {
	Rows  []T `json:"rows"`
	Total int `json:"total"`
	Page  int `json:"page"`
	Per   int `json:"per"`
}

func orphanPaging(page, per int) (int, int) {
	if page < 1 {
		page = 1
	}
	if per < 1 {
		per = 20
	}
	if per > 100 {
		per = 100
	}
	return page, per
}

// ListOrphanCourses ports listOrphanCourses (search + paging).
func (s *Service) ListOrphanCourses(ctx context.Context, uniID *int64, q string, page, per int) (*OrphanPage[OrgCourseRow], error) {
	uni, err := orgUni(uniID)
	if err != nil {
		return nil, err
	}
	page, per = orphanPaging(page, per)
	like := "%" + fa.EscapeLikeChars(strings.TrimSpace(q)) + "%"
	out := &OrphanPage[OrgCourseRow]{Rows: []OrgCourseRow{}, Page: page, Per: per}
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from courses
		 where "departmentId" is null and ("universityId" = $1 or "universityId" is null)
		   and ($2 = '%%' or code ilike $2 escape '\' or title ilike $2 escape '\')`, uni, like).Scan(&out.Total)
	rows, err := s.DB.Pool.Query(ctx, `
		select id, code, title, "courseType" from courses
		 where "departmentId" is null and ("universityId" = $1 or "universityId" is null)
		   and ($2 = '%%' or code ilike $2 escape '\' or title ilike $2 escape '\')
		 order by code limit $3 offset $4`, uni, like, per, (page-1)*per)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r OrgCourseRow
		if err := rows.Scan(&r.ID, &r.Code, &r.Title, &r.CourseType); err == nil {
			out.Rows = append(out.Rows, r)
		}
	}
	return out, rows.Err()
}

// ListOrphanMajors ports listOrphanMajors (search + paging).
func (s *Service) ListOrphanMajors(ctx context.Context, uniID *int64, q string, page, per int) (*OrphanPage[OrgMajorRow], error) {
	uni, err := orgUni(uniID)
	if err != nil {
		return nil, err
	}
	page, per = orphanPaging(page, per)
	like := "%" + fa.EscapeLikeChars(strings.TrimSpace(q)) + "%"
	out := &OrphanPage[OrgMajorRow]{Rows: []OrgMajorRow{}, Page: page, Per: per}
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from majors
		 where "departmentId" is null and ("universityId" = $1 or "universityId" is null)
		   and ($2 = '%%' or name ilike $2 escape '\' or "majorCode" ilike $2 escape '\')`, uni, like).Scan(&out.Total)
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "majorCode", name from majors
		 where "departmentId" is null and ("universityId" = $1 or "universityId" is null)
		   and ($2 = '%%' or name ilike $2 escape '\' or "majorCode" ilike $2 escape '\')
		 order by name limit $3 offset $4`, uni, like, per, (page-1)*per)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r OrgMajorRow
		if err := rows.Scan(&r.ID, &r.Code, &r.Name); err == nil {
			out.Rows = append(out.Rows, r)
		}
	}
	return out, rows.Err()
}

// AssignOrphanCourses ports assignCoursesAction / assignOrphanCoursesAction:
// ids empty + all=true moves every orphan course of the university.
func (s *Service) AssignOrphanCourses(ctx context.Context, uniID *int64, deptID int64, ids []int64, all bool) (int, error) {
	uni, err := orgUni(uniID)
	if err != nil {
		return 0, err
	}
	if deptID <= 0 {
		return 0, errors.New("گروه مقصد را انتخاب کنید.")
	}
	if !all && len(ids) == 0 {
		return 0, errors.New("هیچ درسی انتخاب نشده است.")
	}
	if err := s.deptInScope(ctx, uni, deptID); err != nil {
		return 0, errors.New("گروه مقصد یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	var tag interface{ RowsAffected() int64 }
	if all {
		t, err := s.DB.Pool.Exec(ctx, `
			update courses set "departmentId" = $1
			 where "departmentId" is null and ("universityId" = $2 or "universityId" is null)`, deptID, uni)
		if err != nil {
			return 0, err
		}
		tag = t
	} else {
		t, err := s.DB.Pool.Exec(ctx, `
			update courses set "departmentId" = $1
			 where "departmentId" is null and ("universityId" = $2 or "universityId" is null)
			   and id = any($3)`, deptID, uni, ids)
		if err != nil {
			return 0, err
		}
		tag = t
	}
	return int(tag.RowsAffected()), nil
}

// AssignOrphanMajors ports assignMajorsAction.
func (s *Service) AssignOrphanMajors(ctx context.Context, uniID *int64, deptID int64, ids []int64) (int, error) {
	uni, err := orgUni(uniID)
	if err != nil {
		return 0, err
	}
	if deptID <= 0 {
		return 0, errors.New("گروه مقصد را انتخاب کنید.")
	}
	if len(ids) == 0 {
		return 0, errors.New("هیچ رشته‌ای انتخاب نشده است.")
	}
	if err := s.deptInScope(ctx, uni, deptID); err != nil {
		return 0, errors.New("گروه مقصد یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	tag, err := s.DB.Pool.Exec(ctx, `
		update majors set "departmentId" = $1
		 where "departmentId" is null and ("universityId" = $2 or "universityId" is null)
		   and id = any($3)`, deptID, uni, ids)
	if err != nil {
		return 0, err
	}
	return int(tag.RowsAffected()), nil
}
