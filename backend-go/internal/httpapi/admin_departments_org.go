// ═══ Organizational department management endpoints ═══
//
// Port of upstream admin/departments/actions.ts (ADMIN/VICE_EDU). The legacy
// read-only GET /admin/departments stays untouched; the management workspace
// lives under /admin/departments/org*.
package httpapi

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/session"
)

var deptOrgRoles = []string{"ADMIN", "VICE_EDU"}

func (a *AdminAPI) deptOrgUser(c *gin.Context) *session.User {
	return a.requireRoles(c, deptOrgRoles)
}

func (a *AdminAPI) departmentsOrg(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	ws, err := a.Svc.DepartmentsOrgWorkspaceData(c.Request.Context(), a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": ws})
}

func (a *AdminAPI) departmentCreate(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	var in admin.DepartmentInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "داده ورودی معتبر نیست."})
		return
	}
	id, err := a.Svc.CreateDepartment(c.Request.Context(), a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"id": id}})
}

func (a *AdminAPI) departmentUpdate(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
		admin.DepartmentInput
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.ID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "گروه نامعتبر است."})
		return
	}
	if err := a.Svc.UpdateDepartment(c.Request.Context(), a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)), in.ID, in.DepartmentInput); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) departmentSetHead(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	var in struct {
		DeptID  int64  `json:"deptId"`
		StaffID *int64 `json:"staffId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.DeptID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "گروه نامعتبر است."})
		return
	}
	if err := a.Svc.SetDepartmentHead(c.Request.Context(), a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)), in.DeptID, in.StaffID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) departmentSetStaff(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	var in struct {
		StaffID int64  `json:"staffId"`
		DeptID  *int64 `json:"deptId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.StaffID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "پروندهٔ کارمندی نامعتبر است."})
		return
	}
	if err := a.Svc.SetStaffDepartment(c.Request.Context(), a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)), in.StaffID, in.DeptID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) facultySetCode(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	var in struct {
		FacultyID int64  `json:"facultyId"`
		Code      string `json:"code"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.FacultyID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشکده نامعتبر است."})
		return
	}
	if err := a.Svc.SetFacultyCode(c.Request.Context(), a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)), in.FacultyID, in.Code); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) departmentContent(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	deptID, err := strconv.ParseInt(strings.TrimSpace(c.Query("deptId")), 10, 64)
	if err != nil || deptID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "گروه نامعتبر است."})
		return
	}
	content, err := a.Svc.ListGroupContent(c.Request.Context(), a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)), deptID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": content})
}

func (a *AdminAPI) departmentOrphans(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	q := strings.TrimSpace(c.Query("q"))
	page, _ := strconv.Atoi(c.Query("page"))
	per, _ := strconv.Atoi(c.Query("per"))
	if c.Query("kind") == "majors" {
		res, err := a.Svc.ListOrphanMajors(c.Request.Context(), uniID, q, page, per)
		if err != nil {
			a.fail(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
		return
	}
	res, err := a.Svc.ListOrphanCourses(c.Request.Context(), uniID, q, page, per)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) departmentAssignOrphans(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	var in struct {
		DeptID int64   `json:"deptId"`
		Kind   string  `json:"kind"` // courses | majors
		IDs    []int64 `json:"ids"`
		All    bool    `json:"all"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.DeptID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "گروه مقصد را انتخاب کنید."})
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	var moved int
	var err error
	if in.Kind == "majors" {
		moved, err = a.Svc.AssignOrphanMajors(c.Request.Context(), uniID, in.DeptID, in.IDs)
	} else {
		moved, err = a.Svc.AssignOrphanCourses(c.Request.Context(), uniID, in.DeptID, in.IDs, in.All)
	}
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"moved": moved}})
}

func (a *AdminAPI) departmentUnassign(c *gin.Context) {
	user := a.deptOrgUser(c)
	if user == nil {
		return
	}
	var in struct {
		Kind string `json:"kind"` // course | major
		ID   int64  `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.ID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "داده ورودی معتبر نیست."})
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	var err error
	if in.Kind == "major" {
		err = a.Svc.UnassignMajorFromDepartment(c.Request.Context(), uniID, in.ID)
	} else {
		err = a.Svc.UnassignCourseFromDepartment(c.Request.Context(), uniID, in.ID)
	}
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
