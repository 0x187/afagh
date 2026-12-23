// ═══ Cutover admin endpoints (staff national-code mapping import) ═══
//
// cutover module — registered from internal/app/http.go in one appended
// block. ADMIN-only; responses carry counts only, never mapping values.
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
)

// RegisterCutoverAdmin registers cutover-only admin endpoints.
func (a *AdminAPI) RegisterCutoverAdmin(r gin.IRouter) {
	r.GET("/admin/staff-national-codes", a.staffNCStatus)
	r.POST("/admin/staff-national-codes/import", a.staffNCImport)
}

func (a *AdminAPI) staffNCStatus(c *gin.Context) {
	user := a.requireRoles(c, module6AdminRoles)
	if user == nil {
		return
	}
	total, err := a.Svc.StaffNationalCodesStatus(c.Request.Context())
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "total": total})
}

func (a *AdminAPI) staffNCImport(c *gin.Context) {
	user := a.requireRoles(c, module6AdminRoles)
	if user == nil {
		return
	}
	var body struct {
		Rows []admin.StaffNCRow `json:"rows"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "بدنهٔ درخواست نامعتبر است."})
		return
	}
	res, err := a.Svc.ImportStaffNationalCodes(c.Request.Context(), user, body.Rows)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}
