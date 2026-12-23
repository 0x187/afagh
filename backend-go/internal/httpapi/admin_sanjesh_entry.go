// ═══ Sanjesh conversion entry HTTP layer — port of admin/sanjesh/page.tsx ═══
//
//	GET  /admin/sanjesh/files            — entry bundle (files+counters, templates, terms)
//	POST /admin/sanjesh/files/upload     — multipart upload + parse + ingest
//	POST /admin/sanjesh/files/:id/delete — delete file and all its rows
//
// The drill-down steps stay in admin_sanjesh_drilldown.go. Roles match the
// reference page: ADMIN or EDU_EXPERT.
package httpapi

import (
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
)

// RegisterSanjeshEntry registers the sanjesh entry endpoints. Call it next
// to RegisterSanjeshDrilldown in internal/app/http.go.
func (a *AdminAPI) RegisterSanjeshEntry(r gin.IRouter) {
	r.GET("/admin/sanjesh/files", a.sanjeshEntryList)
	r.POST("/admin/sanjesh/files/upload", a.sanjeshEntryUpload)
	r.POST("/admin/sanjesh/files/:id/delete", a.sanjeshEntryDelete)
}

func (a *AdminAPI) sanjeshEntryList(c *gin.Context) {
	user := a.requireRoles(c, sanjeshDrilldownRoles)
	if user == nil {
		return
	}
	view, err := a.Svc.SanjeshEntryList(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": view})
}

// sanjeshEntryUpload ports uploadSanjeshFileAction — same form fields
// (file, title, templateKey, examKind, examYear, termId, separator,
// encoding); the response carries the ingest summary the reference put in
// the redirect flash message.
func (a *AdminAPI) sanjeshEntryUpload(c *gin.Context) {
	user := a.requireRoles(c, sanjeshDrilldownRoles)
	if user == nil {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, admin.SanjeshFileLimit+(2<<20))
	if err := c.Request.ParseMultipartForm(admin.SanjeshFileLimit); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل انتخاب نشده است."})
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil || header.Size == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل انتخاب نشده است."})
		return
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, admin.SanjeshFileLimit+1))
	if err != nil || len(raw) > admin.SanjeshFileLimit {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "حجم فایل بیش از حد مجاز است."})
		return
	}
	if len(raw) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل انتخاب نشده است."})
		return
	}

	in := admin.SanjeshUploadInput{
		Buffer:      raw,
		FileName:    header.Filename,
		Title:       strings.TrimSpace(c.PostForm("title")),
		TemplateKey: strings.TrimSpace(c.PostForm("templateKey")),
		ExamKind:    strings.TrimSpace(c.PostForm("examKind")),
	}
	if v := strings.TrimSpace(c.PostForm("examYear")); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			in.ExamYear = &n
		}
	}
	if v := strings.TrimSpace(c.PostForm("termId")); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n > 0 {
			in.TermID = &n
		}
	}
	// Separator/encoding pickers: empty means the reference defaults
	// ($ and auto-detection); "\t" in the form means a real tab.
	switch sep := c.PostForm("separator"); sep {
	case "":
	case `\t`:
		in.Separator = "\t"
	default:
		in.Separator = sep
	}
	switch enc := strings.TrimSpace(c.PostForm("encoding")); enc {
	case "utf-8", "utf-16le", "windows-1256":
		in.Encoding = enc
	}

	res, err := a.Svc.SanjeshUploadFile(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	bits := []string{
		fmt.Sprintf("%d ردیف ثبت شد", res.RowCount),
		fmt.Sprintf("%d ستون", res.ColumnCount),
	}
	if res.TemplateKey != nil {
		bits = append(bits, "قالب "+*res.TemplateKey)
	} else {
		bits = append(bits, "بدون قالب")
	}
	if res.UnmappedFields > 0 {
		bits = append(bits, fmt.Sprintf("%d ستون نگاشت‌نشده", res.UnmappedFields))
	}
	if res.DuplicatesInFile > 0 {
		bits = append(bits, fmt.Sprintf("%d ردیف تکراری", res.DuplicatesInFile))
	}
	if res.InvalidNationalCodes > 0 {
		bits = append(bits, fmt.Sprintf("%d کد ملی نامعتبر", res.InvalidNationalCodes))
	}
	if res.RepairedNationalCodes > 0 {
		bits = append(bits, fmt.Sprintf("%d کد ملی با صفرِ اول اصلاح شد", res.RepairedNationalCodes))
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": strings.Join(bits, " · "), "data": res})
}

func (a *AdminAPI) sanjeshEntryDelete(c *gin.Context) {
	user := a.requireRoles(c, sanjeshDrilldownRoles)
	if user == nil {
		return
	}
	fileID, ok := sanjeshFileID(c)
	if !ok {
		return
	}
	if err := a.Svc.SanjeshDeleteFile(c.Request.Context(), user, a.uniCookie(c), fileID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": "فایل و همهٔ ردیف‌های آن حذف شد."})
}
