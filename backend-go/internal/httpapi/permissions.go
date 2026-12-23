// ═══ Role-or-permission guard — port of requireRoleOrPermission
// (afagh-next/src/lib/permissions-enforcer.ts) ═══
//
// Permission storage is the same RBAC matrix Next reads:
// user_roles → roles → role_permissions → permissions (code). Access is
// additive: ADMIN always passes, a listed role passes exactly as before,
// and holding any one of the permission codes also passes. The permission
// lookup runs only when the role check fails, so role-based access is
// unchanged (and pays no extra query). Next caches permissions for
// 5 minutes; the Go guard queries per denied-role request instead —
// fresher, same semantics. Like Next's cache refresh, the permission
// join does not filter by role validity window (0182 applies to session
// role resolution; see session.IsRoleActive).
package httpapi

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/session"
)

// Permission codes used by the converted guards (Next call sites).
var (
	permFinancePayments   = []string{"finance:view", "finance:settings"}
	permAttendanceControl = []string{"edu:attendance_control"}
	permViewDossier       = []string{"students:view_dossier"}
	permManageChart       = []string{"scheduling:manage_chart"}
)

// roleOrPermissionAllowed is the pure Next decision: ADMIN or a listed
// role, or any granted permission.
func roleOrPermissionAllowed(user *session.User, allowedRoles []string, hasPermission bool) bool {
	if user == nil {
		return false
	}
	for _, r := range user.Roles {
		if r == "ADMIN" {
			return true
		}
		for _, want := range allowedRoles {
			if r == want {
				return true
			}
		}
	}
	return hasPermission
}

// userHasAnyPermission reads the RBAC matrix for one user. Any error (or a
// nil pool in partially-wired tests) denies the permission path only —
// the role path has already been decided by the caller.
func userHasAnyPermission(ctx context.Context, pool *pgxpool.Pool, userID int64, codes []string) bool {
	if pool == nil || userID <= 0 || len(codes) == 0 {
		return false
	}
	var ok bool
	err := pool.QueryRow(ctx, `
		select exists(
			select 1
			  from user_roles ur
			  join role_permissions rp on rp."roleId" = ur."roleId"
			  join permissions p on p.id = rp."permissionId"
			 where ur."userId" = $1 and p.code = any($2))`,
		userID, codes).Scan(&ok)
	return err == nil && ok
}

// guardRoleOrPermission is the shared handler guard: session → role check
// → permission check → 403 with the caller's existing deny message.
func guardRoleOrPermission(c *gin.Context, store *session.Store, pool *pgxpool.Pool,
	allowedRoles, permissionCodes []string, denyMsg string) *session.User {
	token := session.ReadToken(parseCookies(c.Request))
	if token == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	user, _ := store.Get(c.Request.Context(), token, false)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	if roleOrPermissionAllowed(user, allowedRoles, false) {
		return user
	}
	if userHasAnyPermission(c.Request.Context(), pool, user.ID, permissionCodes) {
		return user
	}
	c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": denyMsg})
	return nil
}

// adminPool resolves the AdminAPI pool (explicit field, else service DB).
func (a *AdminAPI) adminPool() *pgxpool.Pool {
	if a.Pool != nil {
		return a.Pool
	}
	if a.Svc != nil && a.Svc.DB != nil {
		return a.Svc.DB.Pool
	}
	return nil
}

// requireRolesOrPermission is AdminAPI's guard (deny message matches
// requireRoles).
func (a *AdminAPI) requireRolesOrPermission(c *gin.Context, roles, perms []string) *session.User {
	return guardRoleOrPermission(c, a.Store, a.adminPool(), roles, perms, "دسترسی غیرمجاز")
}

// requireFinanceOrPermission is the finance guard: exact Next finance
// roles OR finance:view/finance:settings (admin/finance/payments).
func (a *AdminAPI) requireFinanceOrPermission(c *gin.Context) *session.User {
	return guardRoleOrPermission(c, a.Store, a.adminPool(),
		[]string{"ADMIN", "FINANCE", "FINANCE_EXPERT"}, permFinancePayments,
		"دسترسی به این بخش مالی مجاز نیست.")
}

// EduAPI variant (wave E handlers).
func (a *EduAPI) requireRolesOrPermission(c *gin.Context, roles, perms []string) *session.User {
	var pool *pgxpool.Pool
	if a.Svc != nil {
		pool = a.Svc.Pool
	}
	return guardRoleOrPermission(c, a.Store, pool, roles, perms, "دسترسی غیرمجاز")
}

// EduExpertAPI variant (edu-expert-assign: scheduling:manage_chart).
func (a *EduExpertAPI) requireRolesOrPermission(c *gin.Context, roles, perms []string) *session.User {
	var pool *pgxpool.Pool
	if a.Svc != nil && a.Svc.DB != nil {
		pool = a.Svc.DB.Pool
	}
	return guardRoleOrPermission(c, a.Store, pool, roles, perms, "دسترسی غیرمجاز")
}
