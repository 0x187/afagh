// ═══ Term-plan templates (0146) endpoints — port of
// admin/curriculum/actions/term-plan.ts (EDITORS + DEP_HEAD). ═══
package httpapi

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/edu"
)

var eduTermPlanRoles = []string{"ADMIN", "EDU_EXPERT", "DEP_HEAD"}

func (a *EduAPI) eduTermPlanCandidates(c *gin.Context) {
	user := a.requireRoles(c, eduTermPlanRoles)
	if user == nil {
		return
	}
	versionID, _ := strconv.ParseInt(c.Query("versionId"), 10, 64)
	if versionID <= 0 {
		eduBadRequest(c)
		return
	}
	candidates, err := a.Svc.TermPlanCandidates(c.Request.Context(), user, a.uniCookie(c), versionID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "candidates": candidates})
}

func (a *EduAPI) eduTermPlanProposal(c *gin.Context) {
	user := a.requireRoles(c, eduTermPlanRoles)
	if user == nil {
		return
	}
	versionID, _ := strconv.ParseInt(c.Query("versionId"), 10, 64)
	studentID, _ := strconv.ParseInt(c.Query("studentId"), 10, 64)
	if versionID <= 0 || studentID <= 0 {
		eduBadRequest(c)
		return
	}
	proposal, err := a.Svc.TermPlanProposal(c.Request.Context(), user, a.uniCookie(c), versionID, studentID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "proposal": proposal})
}

func (a *EduAPI) eduTermPlanTemplateSave(c *gin.Context) {
	user := a.requireRoles(c, eduTermPlanRoles)
	if user == nil {
		return
	}
	var in edu.TermPlanTemplateSaveInput
	if err := c.ShouldBindJSON(&in); err != nil || in.VersionID <= 0 {
		eduBadRequest(c)
		return
	}
	id, err := a.Svc.TermPlanTemplateSave(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *EduAPI) eduTermPlanTemplates(c *gin.Context) {
	user := a.requireRoles(c, eduTermPlanRoles)
	if user == nil {
		return
	}
	versionID, _ := strconv.ParseInt(c.Query("versionId"), 10, 64)
	if versionID <= 0 {
		eduBadRequest(c)
		return
	}
	templates, err := a.Svc.TermPlanTemplates(c.Request.Context(), user, a.uniCookie(c), versionID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "templates": templates})
}

func (a *EduAPI) eduTermPlanEquivalenceGaps(c *gin.Context) {
	user := a.requireRoles(c, eduTermPlanRoles)
	if user == nil {
		return
	}
	versionID, _ := strconv.ParseInt(c.Query("versionId"), 10, 64)
	if versionID <= 0 {
		eduBadRequest(c)
		return
	}
	gaps, err := a.Svc.TermPlanEquivalenceGaps(c.Request.Context(), user, a.uniCookie(c), versionID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "gaps": gaps})
}

func (a *EduAPI) eduTermPlanOfferingCreate(c *gin.Context) {
	user := a.requireRoles(c, eduTermPlanRoles)
	if user == nil {
		return
	}
	var in edu.TargetedOfferingCreateInput
	if err := c.ShouldBindJSON(&in); err != nil || in.VersionID <= 0 || in.TermID <= 0 || in.CourseID <= 0 {
		eduBadRequest(c)
		return
	}
	id, err := a.Svc.TermPlanCreateOffering(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *EduAPI) eduTermPlanOfferingUpdate(c *gin.Context) {
	user := a.requireRoles(c, eduTermPlanRoles)
	if user == nil {
		return
	}
	var in edu.TargetedOfferingUpdateInput
	if err := c.ShouldBindJSON(&in); err != nil || in.OfferingID <= 0 {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.TermPlanUpdateOffering(c.Request.Context(), in); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *EduAPI) eduTermPlanBoard(c *gin.Context) {
	user := a.requireRoles(c, eduTermPlanRoles)
	if user == nil {
		return
	}
	versionID, _ := strconv.ParseInt(c.Query("versionId"), 10, 64)
	termID, _ := strconv.ParseInt(c.Query("termId"), 10, 64)
	if versionID <= 0 || termID <= 0 {
		eduBadRequest(c)
		return
	}
	board, err := a.Svc.TermPlanBoardData(c.Request.Context(), user, a.uniCookie(c), versionID, termID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "version": board.Version, "rows": board.Rows})
}
