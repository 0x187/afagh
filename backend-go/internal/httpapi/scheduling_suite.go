// ═══ Course scheduling suite endpoints — port of admin/scheduling ═══
package httpapi

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/session"
)

// SchedulingSuiteAPI scheduling suite handlers.
type SchedulingSuiteAPI struct {
	Admin *AdminAPI
}

func (a *SchedulingSuiteAPI) Register(r gin.IRouter) {
	r.GET("/admin/scheduling/dashboard", a.schedDashboard)
	r.GET("/admin/scheduling/workspace", a.schedWorkspace)
	r.GET("/admin/scheduling/demands", a.schedDemands)
	r.POST("/admin/scheduling/transition", a.schedTransition)
	r.POST("/admin/scheduling/supply-drafts", a.schedSupplyDrafts)
	r.POST("/admin/scheduling/allocate-sections", a.schedAllocateSections)
	r.POST("/admin/scheduling/allocate-room-quotas", a.schedAllocateRooms)
	r.POST("/admin/scheduling/smart-suggestions", a.schedSmartSuggestions)
	r.GET("/admin/scheduling/health", a.schedHealth)
	r.POST("/admin/scheduling/generate-sessions", a.schedGenerateSessions)
	r.POST("/admin/scheduling/check-conflicts", a.schedCheckConflicts)
	r.GET("/admin/scheduling/hard-conflicts", a.schedHardConflicts)
	r.POST("/admin/scheduling/professor-availability", a.schedSaveProfessorAvailability)
}

func (a *SchedulingSuiteAPI) require(c *gin.Context) *session.User {
	return a.Admin.requireRoles(c, schedSuiteRoles)
}

// DEP_HEAD is admitted for /group-manager/scheduling; pure dept heads are
// scoped to their departments (admin.DeptHeadScope) and locked out of the
// education-office actions below, matching the reference actions.
var schedSuiteRoles = []string{"ADMIN", "EDU_EXPERT", "VICE_EDU", "DEP_HEAD"}

// deptScope resolves the dept-head scope; ok=false means the response was
// already written (locked action for a pure dept head).
func (a *SchedulingSuiteAPI) deptScope(c *gin.Context, user *session.User) (bool, []int64) {
	return a.Admin.Svc.DeptHeadScope(c.Request.Context(), user)
}

func (a *SchedulingSuiteAPI) blockDeptHead(c *gin.Context, user *session.User, message string) bool {
	isDept, _ := a.deptScope(c, user)
	if isDept {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": message})
		return true
	}
	return false
}

func schedTermID(c *gin.Context) *int64 {
	v := c.Query("termId")
	if v == "" {
		return nil
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil || n <= 0 {
		return nil
	}
	return &n
}

func (a *SchedulingSuiteAPI) schedDashboard(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	if a.blockDeptHead(c, user, "دسترسی به این بخش مجاز نیست.") {
		return
	}
	res, err := a.Admin.Svc.GetSchedulingDashboard(c.Request.Context(), user, a.Admin.uniCookie(c), schedTermID(c))
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *SchedulingSuiteAPI) schedWorkspace(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	res, err := a.Admin.Svc.GetSchedulingWorkspace(c.Request.Context(), user, a.Admin.uniCookie(c), schedTermID(c))
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	if isDept, deptIDs := a.deptScope(c, user); isDept {
		a.Admin.Svc.ScopeSchedulingWorkspace(c.Request.Context(), res, deptIDs)
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *SchedulingSuiteAPI) schedDemands(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	termID, _ := strconv.ParseInt(c.Query("termId"), 10, 64)
	programID, _ := strconv.ParseInt(c.Query("programId"), 10, 64)
	if isDept, deptIDs := a.deptScope(c, user); isDept {
		if err := a.Admin.Svc.CheckCurriculumProgramScope(c.Request.Context(), deptIDs, programID); err != nil {
			a.Admin.fail(c, err)
			return
		}
		rows, err := a.Admin.Svc.GetCurriculumDemands(c.Request.Context(), user, a.Admin.uniCookie(c), termID, programID)
		if err != nil {
			a.Admin.fail(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"demands": admin.ScopeDemandsToDepts(rows, deptIDs)}})
		return
	}
	rows, err := a.Admin.Svc.GetCurriculumDemands(c.Request.Context(), user, a.Admin.uniCookie(c), termID, programID)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"demands": rows}})
}

func (a *SchedulingSuiteAPI) schedTransition(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	if a.blockDeptHead(c, user, "گذار فاز برنامه‌ریزی (انتشار ترم) مخصوص کارشناس آموزش است.") {
		return
	}
	var in struct {
		TermID int64  `json:"termId"`
		To     string `json:"to"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.TermID <= 0 || in.To == "" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	res, err := a.Admin.Svc.TransitionSchedulingPhase(c.Request.Context(), user, a.Admin.uniCookie(c), in.TermID, in.To)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *SchedulingSuiteAPI) schedSupplyDrafts(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	var px admin.SchedSupplyInput
	if err := c.ShouldBindJSON(&px); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	if isDept, deptIDs := a.deptScope(c, user); isDept {
		if err := a.Admin.Svc.CheckSupplyScope(c.Request.Context(), deptIDs, px); err != nil {
			a.Admin.fail(c, err)
			return
		}
	}
	res, err := a.Admin.Svc.SupplyGroupDrafts(c.Request.Context(), user, a.Admin.uniCookie(c), px)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *SchedulingSuiteAPI) schedAllocateSections(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	if a.blockDeptHead(c, user, "دسترسی به این بخش مجاز نیست.") {
		return
	}
	var in struct {
		TermID       int64   `json:"termId"`
		DepartmentID int64   `json:"departmentId"`
		OfferingIDs  []int64 `json:"offeringIds"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.TermID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	n, err := a.Admin.Svc.AllocateSections(c.Request.Context(), user, a.Admin.uniCookie(c), in.TermID, in.DepartmentID, in.OfferingIDs)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"allocated": n}})
}

func (a *SchedulingSuiteAPI) schedAllocateRooms(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	if a.blockDeptHead(c, user, "دسترسی به این بخش مجاز نیست.") {
		return
	}
	var in struct {
		TermID int64 `json:"termId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.TermID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	n, err := a.Admin.Svc.AllocateRoomQuotas(c.Request.Context(), user, a.Admin.uniCookie(c), in.TermID)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"allocated": n}})
}

func (a *SchedulingSuiteAPI) schedSmartSuggestions(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	var px admin.SchedSuggestInput
	if err := c.ShouldBindJSON(&px); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	if isDept, deptIDs := a.deptScope(c, user); isDept &&
		!a.Admin.Svc.ProfessorInDeptScope(c.Request.Context(), deptIDs, px.ProfessorID) {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی به این بخش مجاز نیست."})
		return
	}
	uniID := a.Admin.Svc.UniversityID(c.Request.Context(), user, a.Admin.uniCookie(c))
	res, err := a.Admin.Svc.GetSmartSuggestions(c.Request.Context(), uniID, px)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"suggestions": res}})
}

func (a *SchedulingSuiteAPI) schedHealth(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	termID, _ := strconv.ParseInt(c.Query("termId"), 10, 64)
	uniID := a.Admin.Svc.UniversityID(c.Request.Context(), user, a.Admin.uniCookie(c))
	res, err := a.Admin.Svc.GetSchedulingHealth(c.Request.Context(), uniID, termID)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *SchedulingSuiteAPI) schedGenerateSessions(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	if a.blockDeptHead(c, user, "تولید جلسات برای کل ترم توسط کارشناس آموزش انجام می‌شود.") {
		return
	}
	var px admin.SchedGenerateInput
	if err := c.ShouldBindJSON(&px); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	res, err := a.Admin.Svc.GenerateClassSessions(c.Request.Context(), user, a.Admin.uniCookie(c), px)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *SchedulingSuiteAPI) schedCheckConflicts(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	if a.blockDeptHead(c, user, "دسترسی به این بخش مجاز نیست.") {
		return
	}
	var in struct {
		TermID int64 `json:"termId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.TermID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	res, err := a.Admin.Svc.CheckScheduleConflicts(c.Request.Context(), user, a.Admin.uniCookie(c), in.TermID)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *SchedulingSuiteAPI) schedHardConflicts(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	termID, _ := strconv.ParseInt(c.Query("termId"), 10, 64)
	uniID := a.Admin.Svc.UniversityID(c.Request.Context(), user, a.Admin.uniCookie(c))
	if err := a.Admin.Svc.AssertSchedTermInUni(c.Request.Context(), termID, uniID); err != nil {
		a.Admin.fail(c, err)
		return
	}
	res, n := a.Admin.Svc.InspectSchedulingHardConflicts(c.Request.Context(), termID)
	if isDept, deptIDs := a.deptScope(c, user); isDept {
		ws, err := a.Admin.Svc.GetSchedulingWorkspace(c.Request.Context(), user, a.Admin.uniCookie(c), &termID)
		if err == nil {
			a.Admin.Svc.ScopeSchedulingWorkspace(c.Request.Context(), ws, deptIDs)
			own := map[int64]bool{}
			for _, d := range ws.Demands {
				own[d.OfferingID] = true
			}
			kept := res.Conflicts[:0]
			for _, cf := range res.Conflicts {
				for _, oid := range cf.OfferingIDs {
					if own[oid] {
						kept = append(kept, cf)
						break
					}
				}
			}
			res.Conflicts = kept
			res.Total = len(kept)
			n = len(kept)
		}
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"report": res, "count": n}})
}

// schedSaveProfessorAvailability ports saveProfessorAvailabilityForStaffAction
// (manager edits a professor's declared availability matrix).
func (a *SchedulingSuiteAPI) schedSaveProfessorAvailability(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	var body struct {
		StaffID int64                           `json:"staffId"`
		TermID  int64                           `json:"termId"`
		Cells   []admin.ManagerAvailabilityCell `json:"cells"`
		Notes   *string                         `json:"notes"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	if err := a.Admin.Svc.SaveProfessorAvailabilityForStaff(c.Request.Context(), user, a.Admin.uniCookie(c), body.StaffID, body.TermID, body.Cells, body.Notes); err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
