// ═══ Student term status + complete deletion endpoints ═══
//
// Port of setStudentTermStatusAction (ADMIN/EDU_EXPERT),
// setStudentTermStateAction (ADMIN/EDU_EXPERT/GRADUATEAFFAIRS) and
// deleteStudentCompletelyAction (ADMIN only) under the dossier namespace.
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
)

var (
	dossierTermStatusRoles = []string{"ADMIN", "EDU_EXPERT"}
	dossierTermStateRoles  = []string{"ADMIN", "EDU_EXPERT", "GRADUATEAFFAIRS"}
)

func (a *AdminAPI) dossierTermStatusTypes(c *gin.Context) {
	if a.requireRoles(c, dossierTermStateRoles) == nil {
		return
	}
	rows, err := a.Svc.ListTermStatusTypes(c.Request.Context())
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"types": rows}})
}

func (a *AdminAPI) dossierSetTermStatus(c *gin.Context) {
	user := a.requireRoles(c, dossierTermStatusRoles)
	if user == nil {
		return
	}
	var in struct {
		StudentID int64 `json:"studentId"`
		Code      int   `json:"code"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.StudentID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "ورودی نامعتبر است."})
		return
	}
	title, err := a.Svc.SetStudentTermStatus(c.Request.Context(), user, a.uniCookie(c), in.StudentID, in.Code)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"title": title}})
}

func (a *AdminAPI) dossierSetTermState(c *gin.Context) {
	user := a.requireRoles(c, dossierTermStateRoles)
	if user == nil {
		return
	}
	var in admin.SetStudentTermStateInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "ورودی نامعتبر است."})
		return
	}
	title, err := a.Svc.SetStudentTermState(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"title": title}})
}

func (a *AdminAPI) dossierDeleteStudentCompletely(c *gin.Context) {
	user := a.requireRoles(c, dossierAdminRoles)
	if user == nil {
		return
	}
	var in struct {
		StudentID int64 `json:"studentId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.StudentID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ دانشجو نامعتبر است."})
		return
	}
	if err := a.Svc.DeleteStudentCompletely(c.Request.Context(), user, a.uniCookie(c), in.StudentID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
