// ═══ University branding/logo/Samin + login-showcase full edit (cluster 7) ═══
//
// New routes only — RegisterBrandingShowcase is called from the central
// route table (one line, see wiring note in the parity report). The older
// small_admin.go showcase endpoints (create/toggle/delete) keep working;
// these add the full Next edit surface: universityId/kind/body/subtitle/
// sortOrder editing, slide-image upload, per-university logo upload/delete,
// brand editor payload + save/reset, and the Samin connection form.
// All authorization/scope/upload validation lives in admin/branding_showcase.go.
package httpapi

import (
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/session"
)

// RegisterBrandingShowcase mounts cluster-7 routes on the admin router group.
func (a *AdminAPI) RegisterBrandingShowcase(r gin.IRouter) {
	r.GET("/admin/login-showcase/full", a.showcaseFull)
	r.POST("/admin/login-showcase/notice/save", a.showcaseNoticeSave)
	r.POST("/admin/login-showcase/notice/remove", a.showcaseNoticeRemove)
	r.POST("/admin/login-showcase/slide/save", a.showcaseSlideSave)
	r.POST("/admin/login-showcase/slide/remove", a.showcaseSlideRemove)
	r.POST("/admin/login-showcase/slide-image", a.showcaseSlideImage)
	r.GET("/admin/universities/:id/branding", a.universityBranding)
	r.POST("/admin/universities/:id/brand", a.universityBrandSave)
	r.POST("/admin/universities/:id/brand/reset", a.universityBrandReset)
	r.POST("/admin/universities/:id/logo", a.universityLogoUpload)
	r.POST("/admin/universities/:id/logo/delete", a.universityLogoDelete)
	r.POST("/admin/universities/:id/samin-connection", a.universitySaminConnection)
}

func (a *AdminAPI) requireBrandAdmin(c *gin.Context) *session.User {
	return a.requireRoles(c, []string{"ADMIN"})
}

func brandingUniID(c *gin.Context) (int64, bool) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه نامشخص است."})
		return 0, false
	}
	return id, true
}

// readShowcaseUpload caps the request body before parsing multipart so a
// huge upload cannot exhaust memory/disk (2MB file + form overhead).
func readShowcaseUpload(c *gin.Context, field string) (string, []byte, bool) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2*1024*1024+512*1024)
	file, header, err := c.Request.FormFile(field)
	if err != nil || header.Size == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایلی انتخاب نشده است."})
		return "", nil, false
	}
	defer file.Close()
	buf, err := io.ReadAll(io.LimitReader(file, 2*1024*1024+1))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خواندن فایل ناموفق بود."})
		return "", nil, false
	}
	return header.Header.Get("Content-Type"), buf, true
}

func (a *AdminAPI) showcaseFull(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	data, err := a.Svc.GetShowcaseAdmin(c.Request.Context(), user)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *AdminAPI) showcaseNoticeSave(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	var in admin.ShowcaseNoticeInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	id, err := a.Svc.SaveShowcaseNotice(c.Request.Context(), user, in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *AdminAPI) showcaseNoticeRemove(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	if err := a.Svc.DeleteShowcaseNotice(c.Request.Context(), user, in.ID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) showcaseSlideSave(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	var in admin.ShowcaseSlideInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	id, err := a.Svc.SaveShowcaseSlide(c.Request.Context(), user, in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *AdminAPI) showcaseSlideRemove(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	if err := a.Svc.DeleteShowcaseSlide(c.Request.Context(), user, in.ID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) showcaseSlideImage(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	mime, buf, ok := readShowcaseUpload(c, "image")
	if !ok {
		return
	}
	url, err := a.Svc.UploadShowcaseSlideImage(c.Request.Context(), user, mime, buf)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "url": url})
}

func (a *AdminAPI) universityBranding(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	id, ok := brandingUniID(c)
	if !ok {
		return
	}
	data, err := a.Svc.GetUniversityBranding(c.Request.Context(), user, id)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *AdminAPI) universityBrandSave(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	id, ok := brandingUniID(c)
	if !ok {
		return
	}
	var in struct {
		Brand map[string]string `json:"brand"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || len(in.Brand) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	if err := a.Svc.SaveUniversityBrand(c.Request.Context(), user, id, in.Brand); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) universityBrandReset(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	id, ok := brandingUniID(c)
	if !ok {
		return
	}
	if err := a.Svc.ResetUniversityBrand(c.Request.Context(), user, id); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) universityLogoUpload(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	id, ok := brandingUniID(c)
	if !ok {
		return
	}
	mime, buf, ok := readShowcaseUpload(c, "logo")
	if !ok {
		return
	}
	url, err := a.Svc.UploadUniversityLogo(c.Request.Context(), user, id, mime, buf)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "url": url})
}

func (a *AdminAPI) universityLogoDelete(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	id, ok := brandingUniID(c)
	if !ok {
		return
	}
	if err := a.Svc.DeleteUniversityLogo(c.Request.Context(), user, id); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) universitySaminConnection(c *gin.Context) {
	user := a.requireBrandAdmin(c)
	if user == nil {
		return
	}
	id, ok := brandingUniID(c)
	if !ok {
		return
	}
	var in admin.SaminConnectionInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	in.UniversityID = id // path wins over body — no cross-university smuggling
	if err := a.Svc.SaveSaminConnection(c.Request.Context(), user, in); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
