// Exam planning, room grants, schedule models and scheduling tabs.
//
// RegisterExamScheduling is intentionally not called from the central route
// file in this change; the parent wiring is:
//
//	a.adminAPI.RegisterExamScheduling(g)
package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
)

var (
	examSchedulingEditorRoles = []string{"ADMIN", "EDU_EXPERT"}
	examSchedulingViewerRoles = []string{"ADMIN", "EDU_EXPERT", "DEP_HEAD"}
)

func examSchedulingDecode(c *gin.Context, dst any) bool {
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return false
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return false
	}
	return true
}

func examSchedulingQueryID(c *gin.Context, key string) int64 {
	id, _ := strconv.ParseInt(c.Query(key), 10, 64)
	return id
}

// RegisterExamScheduling registers cluster-3 endpoints.
func (a *AdminAPI) RegisterExamScheduling(r gin.IRouter) {
	r.GET("/admin/exams/planning", a.examPlanning)
	r.POST("/admin/exams/planning/zoning", a.examPlanningZoning)
	r.GET("/admin/exams/planning/suggestions", a.examPlanningSuggestions)
	r.POST("/admin/exams/planning/schedule", a.examPlanningSchedule)
	r.POST("/admin/exams/planning/cluster", a.examPlanningCluster)

	r.GET("/admin/scheduling/room-grants", a.schedulingRoomGrants)
	r.POST("/admin/scheduling/room-grants/upsert", a.schedulingRoomGrantUpsert)
	r.POST("/admin/scheduling/room-grants/release", a.schedulingRoomGrantRelease)
	r.POST("/admin/scheduling/room-grants/borrow", a.schedulingRoomGrantBorrow)
	r.POST("/admin/scheduling/room-grants/copy-previous", a.schedulingRoomGrantsCopyPrevious)
	r.POST("/admin/scheduling/models/preview", a.schedulingModelsPreview)
	r.POST("/admin/scheduling/models/apply", a.schedulingModelApply)
	r.GET("/admin/scheduling/tabs-data", a.schedulingTabsData)

	r.POST("/admin/exams/planning/seats", a.examPlanningSeats)
	r.GET("/admin/curriculum/undoable-transfers", a.curriculumUndoableTransfers)
	r.POST("/admin/scheduling/offering-cohort-merge", a.schedulingOfferingCohortMerge)
	r.POST("/admin/scheduling/room-grants/expert-override", a.schedulingExpertOverrideGrant)
	r.POST("/admin/scheduling/term-calendar", a.schedulingTermCalendarSave)
}

func (a *AdminAPI) examPlanningSeats(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	var in struct {
		TermID int64 `json:"termId"`
	}
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.GenerateExamSeatAllocations(c.Request.Context(), user, a.uniCookie(c), in.TermID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) curriculumUndoableTransfers(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.ListUndoableTransfers(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) schedulingOfferingCohortMerge(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingViewerRoles)
	if user == nil {
		return
	}
	var in admin.OfferingCohortMergeInput
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.SetOfferingCohortMerge(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) schedulingExpertOverrideGrant(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	var in admin.ExpertOverrideGrantInput
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.ExpertOverrideGrant(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) schedulingTermCalendarSave(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	var in admin.SchedulingTermCalendarInput
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.SaveSchedulingTermCalendar(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) examPlanning(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.GetExamPlanningData(c.Request.Context(), user, a.uniCookie(c), examSchedulingQueryID(c, "termId"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) examPlanningZoning(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	var in admin.ExamZoning
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.SaveExamZoning(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) examPlanningSuggestions(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.GetExamSlotSuggestions(
		c.Request.Context(), user, a.uniCookie(c),
		examSchedulingQueryID(c, "termId"), examSchedulingQueryID(c, "offeringId"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) examPlanningScheduleResult(c *gin.Context, res *admin.ExamScheduleResult, err error) {
	if err != nil {
		a.fail(c, err)
		return
	}
	// Capacity overflow is a structured business result, not a transport
	// error: splitOptions must survive the frontend API envelope.
	c.JSON(http.StatusOK, gin.H{"ok": res.OK, "data": res})
}

func (a *AdminAPI) examPlanningSchedule(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	var in admin.ExamScheduleInput
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.ScheduleExamOffering(c.Request.Context(), user, a.uniCookie(c), in)
	a.examPlanningScheduleResult(c, res, err)
}

func (a *AdminAPI) examPlanningCluster(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	var in admin.ExamScheduleInput
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.ScheduleExamCluster(c.Request.Context(), user, a.uniCookie(c), in)
	a.examPlanningScheduleResult(c, res, err)
}

func (a *AdminAPI) schedulingRoomGrants(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingViewerRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.GetSchedulingRoomGrants(c.Request.Context(), user, a.uniCookie(c), examSchedulingQueryID(c, "termId"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) schedulingRoomGrantAction(c *gin.Context, action string) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	var in admin.SchedulingRoomGrantInput
	if !examSchedulingDecode(c, &in) {
		return
	}
	var res *admin.SchedulingRoomGrantsData
	var err error
	switch action {
	case "upsert":
		res, err = a.Svc.UpsertSchedulingRoomGrant(c.Request.Context(), user, a.uniCookie(c), in)
	case "release":
		res, err = a.Svc.ReleaseSchedulingRoomShift(c.Request.Context(), user, a.uniCookie(c), in)
	case "borrow":
		res, err = a.Svc.BorrowSchedulingRoomShift(c.Request.Context(), user, a.uniCookie(c), in)
	}
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) schedulingRoomGrantUpsert(c *gin.Context) {
	a.schedulingRoomGrantAction(c, "upsert")
}

func (a *AdminAPI) schedulingRoomGrantRelease(c *gin.Context) {
	a.schedulingRoomGrantAction(c, "release")
}

func (a *AdminAPI) schedulingRoomGrantBorrow(c *gin.Context) {
	a.schedulingRoomGrantAction(c, "borrow")
}

func (a *AdminAPI) schedulingRoomGrantsCopyPrevious(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingEditorRoles)
	if user == nil {
		return
	}
	var in struct {
		TermID int64 `json:"termId"`
	}
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.CopySchedulingRoomGrantsFromPreviousTerm(c.Request.Context(), user, a.uniCookie(c), in.TermID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) schedulingModelsPreview(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingViewerRoles)
	if user == nil {
		return
	}
	var in admin.ScheduleModelsPreviewInput
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.PreviewScheduleModels(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) schedulingModelApply(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingViewerRoles)
	if user == nil {
		return
	}
	var in admin.ScheduleModelApplyInput
	if !examSchedulingDecode(c, &in) {
		return
	}
	res, err := a.Svc.ApplyScheduleModel(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) schedulingTabsData(c *gin.Context) {
	user := a.requireRoles(c, examSchedulingViewerRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.GetSchedulingTabsData(c.Request.Context(), user, a.uniCookie(c), examSchedulingQueryID(c, "termId"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}
