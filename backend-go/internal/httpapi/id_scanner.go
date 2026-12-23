// ═══ /id gate scanner — card-token lookup by student code ═══
//
// Port of afagh-next/src/app/id/actions.ts +
// lib/verification.ts findCardTokenByStudentCode. The token page itself
// (GET /public/id/:token) already exists; this lookup is restricted to
// administrative/guard roles and rate-limited per user+IP because student
// codes are sequential.
package httpapi

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

var cardLookupRoles = map[string]bool{
	"ADMIN": true, "EDU_EXPERT": true, "ARCHIVE_EXPERT": true,
	"FINANCE_EXPERT": true, "FINANCE": true, "MILITARY_OFFICER": true,
	"VAULT_MANAGER": true, "DEP_HEAD": true, "VICE_EDU": true,
}

// RegisterIDScanner registers POST /public/id/lookup.
func (a *PublicExtraAPI) RegisterIDScanner(r gin.IRouter) {
	r.POST("/public/id/lookup", a.idLookupByStudentCode)
}

func (a *PublicExtraAPI) idLookupByStudentCode(c *gin.Context) {
	user := a.extraUser(c)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{
			"ok": false, "error": "برای استعلام با شمارهٔ دانشجویی باید وارد سامانه شوید.",
		})
		return
	}
	allowed := false
	for _, r := range user.Roles {
		if cardLookupRoles[r] {
			allowed = true
		}
	}
	if !allowed {
		c.JSON(http.StatusForbidden, gin.H{
			"ok": false, "error": "این استعلام فقط برای کاربران دارای نقش اداری/حراست مجاز است.",
		})
		return
	}
	if !a.extraAllow(c, fmt.Sprintf("verify-card:%d:%s", user.ID, extraClientIP(c)), 10, 600) {
		return
	}
	var body struct {
		StudentCode string `json:"studentCode"`
	}
	_ = c.ShouldBindJSON(&body)
	code := strings.TrimSpace(body.StudentCode)
	if code == "" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شمارهٔ دانشجویی را وارد کنید."})
		return
	}
	var cardToken, fullName string
	err := a.Pool.QueryRow(c.Request.Context(), `
		select sc."secureToken", (u."firstName" || ' ' || u."lastName")
		  from student_cards sc
		  join students st on st.id = sc."studentId"
		  join users u on u.id = st."userId"
		 where st."studentCode" = $1
		 limit 1`, code).Scan(&cardToken, &fullName)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"ok": true, "found": false})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok": true, "found": true, "token": cardToken, "fullName": strings.TrimSpace(fullName),
	})
}
