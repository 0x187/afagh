// ═══ Admin panel endpoints (phase 6) ═══
package httpapi

import (
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/session"
)

// requirePlatformAdmin mirrors requirePlatformAdmin/requireRole(['ADMIN'])
// for the settings surface.
func (a *AdminAPI) requirePlatformAdmin(c *gin.Context) *session.User {
	user := a.requireAdmin(c)
	if user == nil {
		return nil
	}
	for _, r := range user.Roles {
		if r == "ADMIN" {
			return user
		}
	}
	c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "تنظیمات فقط برای مدیر سامانه است."})
	return nil
}

func (a *AdminAPI) settings(c *gin.Context) {
	user := a.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	resp, err := a.Svc.GetSettings(c.Request.Context(), user)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

func (a *AdminAPI) saveSetting(c *gin.Context) {
	user := a.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	var body struct {
		Key   string `json:"key"`
		Value string `json:"value"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.Key) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	message, err := a.Svc.SaveSetting(c.Request.Context(), user, body.Key, body.Value)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": message})
}

// saveSettingsBatch is the group-save form (saveSettingsAction payload).
func (a *AdminAPI) saveSettingsBatch(c *gin.Context) {
	user := a.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	var body struct {
		Values map[string]string `json:"values"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || len(body.Values) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	message, err := a.Svc.SaveSettingsBatch(c.Request.Context(), user, body.Values)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": message})
}

func (a *AdminAPI) resetSetting(c *gin.Context) {
	user := a.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	var body struct {
		Key string `json:"key"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.Key) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	if err := a.Svc.ResetSetting(c.Request.Context(), user, body.Key); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": "به مقدار ENV/پیش‌فرض بازگشت."})
}

// uploadLogo mirrors uploadLogoAction (multipart field "logo").
func (a *AdminAPI) uploadLogo(c *gin.Context) {
	user := a.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	file, header, err := c.Request.FormFile("logo")
	if err != nil || header.Size == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایلی انتخاب نشده است."})
		return
	}
	defer file.Close()
	buf, err := io.ReadAll(io.LimitReader(file, 2*1024*1024+1))
	if err != nil {
		a.fail(c, err)
		return
	}
	message, err := a.Svc.UploadLogo(c.Request.Context(), user, header.Header.Get("Content-Type"), buf)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": message})
}
