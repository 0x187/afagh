// ═══ Integration consumers admin surface (wave 4 settings consumers) ═══
//
//	GET  /admin/integrations               — builtin services (KYC/Shaparak/…)
//	                                         + API audit trail
//	POST /admin/integrations/moodle/test   — MOODLE_URL/MOODLE_TOKEN check
//	POST /admin/templates/broadcast        — post to *_CHANNEL public channels
package httpapi

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/integrations"
	"backend-go/internal/lmsapi"
)

// RegisterIntegrationsCons2 mounts the wave-4 integration endpoints.
func (a *AdminAPI) RegisterIntegrationsCons2(r gin.IRouter) {
	r.GET("/admin/integrations", a.integrationsList)
	r.POST("/admin/integrations/moodle/test", a.moodleTest)
	r.POST("/admin/templates/broadcast", a.templatesBroadcast)
}

func (a *AdminAPI) integrationsList(c *gin.Context) {
	if a.requireRoles(c, templateRoles) == nil {
		return
	}
	ctx := c.Request.Context()
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"services": integrations.Builtin(ctx, a.Svc.Store),
		"audit":    integrations.AuditTrail(ctx, a.Pool, a.Svc.Store),
	}})
}

func (a *AdminAPI) moodleTest(c *gin.Context) {
	if a.requireRoles(c, []string{"ADMIN"}) == nil {
		return
	}
	svc := &lmsapi.Service{Pool: a.Pool, Settings: a.Svc.Store}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": svc.TestMoodleConnection(c.Request.Context())})
}

func (a *AdminAPI) templatesBroadcast(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	var in struct {
		Text     string   `json:"text"`
		Channels []string `json:"channels"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || strings.TrimSpace(in.Text) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "متن اطلاعیه الزامی است."})
		return
	}
	if len([]rune(in.Text)) > 4000 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "متن اطلاعیه بیش از حد مجاز (۴۰۰۰ نویسه) است."})
		return
	}
	if a.Messaging == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"ok": false, "error": "سرویس پیام‌رسان در دسترس نیست."})
		return
	}
	results := a.Messaging.Broadcast(c.Request.Context(), user.ID, strings.TrimSpace(in.Text), in.Channels)
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"results": results}})
}
