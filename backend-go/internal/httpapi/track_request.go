// ═══ /track-request — public request tracking ═══
//
// Port of afagh-next/src/app/track-request/page.tsx: rate-limited by IP
// (20 per 10 minutes, fail-open), generic not-found, coarse stage only.
package httpapi

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/publicverify"
)

// RegisterTrackRequest registers GET /public/track-request?code=.
func (a *PublicExtraAPI) RegisterTrackRequest(r gin.IRouter) {
	r.GET("/public/track-request", a.trackRequest)
}

func (a *PublicExtraAPI) trackRequest(c *gin.Context) {
	raw := c.Query("code")
	code := publicverify.NormalizeTrackingCode(raw)
	submitted := strings.TrimSpace(raw) != ""

	logo := ""
	if a.Settings != nil {
		logo, _ = a.Settings.Get(c.Request.Context(), "UNIVERSITY_LOGO")
	}
	data := gin.H{"found": false, "logo": logo, "submitted": submitted}

	if submitted {
		limited := false
		if a.Limiter != nil {
			ok, _, err := a.Limiter.Allow(c.Request.Context(),
				"track-request:"+extraClientIP(c), 20, 600)
			if err == nil && !ok {
				limited = true
			}
		}
		if limited {
			data["limited"] = true
			data["message"] = publicverify.TrackRateLimitedMessage
			c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
			return
		}
		if publicverify.IsValidTrackingCodeShape(code) {
			var trackingCode, status, processTitle string
			var updatedAt *string
			err := a.Pool.QueryRow(c.Request.Context(), `
				select sr."trackingCode", coalesce(sr.status,''),
				       coalesce(sr."updatedAt", sr."createdAt")::text,
				       coalesce(pd.title,'')
				  from student_requests sr
				  join process_definitions pd on pd.id = sr."processId"
				 where sr."trackingCode" = $1
				 limit 1`, code).Scan(&trackingCode, &status, &updatedAt, &processTitle)
			if err == nil {
				stage := publicverify.MapStatusToPublicStage(status)
				if processTitle == "" {
					processTitle = "درخواست"
				}
				data = gin.H{
					"found": true, "logo": logo, "submitted": true,
					"trackingCode": trackingCode, "processTitle": processTitle,
					"statusLabel": stage.Label, "step": stage.Step,
					"totalSteps": stage.TotalSteps, "description": stage.Description,
					"updatedAt": updatedAt,
				}
				c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
				return
			}
		}
		data["message"] = publicverify.TrackNotFoundMessage
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}
