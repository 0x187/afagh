// ═══ User-role temporal validity endpoints (admin/permissions) ═══
//
// Port of listUserRoleAssignmentsAction + updateUserRoleValidityAction:
// ADMIN-only, Jalali date inputs.
package httpapi

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

func (a *AdminAPI) permissionsRoleAssignments(c *gin.Context) {
	if a.requireRoles(c, module6AdminRoles) == nil {
		return
	}
	limit, _ := strconv.Atoi(c.Query("limit"))
	users, err := a.Svc.ListUserRoleAssignments(c.Request.Context(), strings.TrimSpace(c.Query("search")), limit)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"users": users,
		"now":   time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
	}})
}

func (a *AdminAPI) permissionsRoleValidityUpdate(c *gin.Context) {
	user := a.requireRoles(c, module6AdminRoles)
	if user == nil {
		return
	}
	var in struct {
		UserID     int64   `json:"userId"`
		RoleID     int64   `json:"roleId"`
		ValidFrom  *string `json:"validFrom"`
		ValidUntil *string `json:"validUntil"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "داده ورودی معتبر نیست."})
		return
	}
	from, until, err := a.Svc.UpdateUserRoleValidity(c.Request.Context(), user, in.UserID, in.RoleID, in.ValidFrom, in.ValidUntil)
	if err != nil {
		a.fail(c, err)
		return
	}
	iso := func(t *time.Time) *string {
		if t == nil {
			return nil
		}
		s := t.UTC().Format("2006-01-02T15:04:05.000Z")
		return &s
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"userId": in.UserID, "roleId": in.RoleID,
		"validFrom": iso(from), "validUntil": iso(until),
	}})
}
