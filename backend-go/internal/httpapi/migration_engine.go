// ═══ Entity migration engine endpoints (cluster 1 parity) ═══
//
// Wiring (coordinator, central router untouched by this change):
//
//	(&httpapi.MigrationAdminAPI{Admin: a.adminAPI}).RegisterMigrationEngine(g)
//
// next to the existing MigrationAdminAPI.Register(g) line. ADMIN only;
// university scope is enforced for an explicit target university.
package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/session"
)

// RegisterMigrationEngine mounts inspect/dry-run/commit/photos/export/
// template/runs for the 11-entity migration engine.
func (a *MigrationAdminAPI) RegisterMigrationEngine(r gin.IRouter) {
	r.GET("/admin/migration/engine/entities", a.migEngineEntities)
	r.POST("/admin/migration/engine/inspect", a.migEngineInspect)
	r.POST("/admin/migration/engine/dry-run", a.migEngineRun(false))
	r.POST("/admin/migration/engine/commit", a.migEngineRun(true))
	r.POST("/admin/migration/engine/photos", a.migEnginePhotos)
	r.GET("/admin/migration/engine/template", a.migEngineTemplate)
	r.GET("/admin/migration/engine/export", a.migEngineExport)
	r.GET("/admin/migration/engine/runs", a.migEngineRuns)
}

func (a *MigrationAdminAPI) migEngineEntities(c *gin.Context) {
	if a.require(c) == nil {
		return
	}
	fields := map[string][]admin.MigFieldSpec{}
	for _, e := range admin.MigEntities {
		fields[e.ID] = admin.MigFieldSpecs[e.ID]
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"entities":      admin.MigEntities,
		"fields":        fields,
		"templateKinds": admin.MigTemplateKinds(),
		"maxUploadMb":   admin.MigEngineMaxUpload >> 20,
		"maxArchiveMb":  admin.MigEngineMaxArchive >> 20,
	}})
}

// migEngineUpload reads one multipart file with a hard size cap.
func migEngineUpload(c *gin.Context, maxBytes int64) (string, []byte, bool) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes+(1<<20))
	fh, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل انتخاب نشده یا حجم آن بیش از حد مجاز است."})
		return "", nil, false
	}
	if fh.Size > maxBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"ok": false, "error": "حجم فایل بیش از حد مجاز است."})
		return "", nil, false
	}
	f, err := fh.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خواندن فایل ناموفق بود."})
		return "", nil, false
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
	if err != nil || int64(len(data)) > maxBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"ok": false, "error": "حجم فایل بیش از حد مجاز است."})
		return "", nil, false
	}
	name := fh.Filename
	if len(name) > 255 {
		name = name[:255]
	}
	return name, data, true
}

// migEngineOptions parses + validates shared form fields, enforcing scope.
func (a *MigrationAdminAPI) migEngineOptions(c *gin.Context, user *session.User) (admin.MigEngineOptions, bool) {
	opts := admin.MigEngineOptions{
		SourceCode:   strings.TrimSpace(c.PostForm("sourceCode")),
		Sheet:        strings.TrimSpace(c.PostForm("sheet")),
		RewriteCodes: c.PostForm("rewriteCodes") == "true" || c.PostForm("rewriteCodes") == "1",
	}
	if len(opts.SourceCode) > 64 || len(opts.Sheet) > 128 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return opts, false
	}
	if raw := strings.TrimSpace(c.PostForm("universityId")); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || id <= 0 {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه مقصد نامعتبر است."})
			return opts, false
		}
		if a.Admin.Svc.Scope == nil || !a.Admin.Svc.Scope.CanActOnUniversity(c.Request.Context(), user, &id) {
			c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "به دانشگاه مقصد دسترسی ندارید."})
			return opts, false
		}
		opts.UniversityID = &id
	}
	if raw := strings.TrimSpace(c.PostForm("columnMap")); raw != "" {
		if len(raw) > 8192 {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نگاشت ستون‌ها نامعتبر است."})
			return opts, false
		}
		var m map[string]int
		if err := json.Unmarshal([]byte(raw), &m); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نگاشت ستون‌ها نامعتبر است."})
			return opts, false
		}
		for k, v := range m {
			if len(k) > 128 || v < 0 || v > 63 {
				c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نگاشت ستون‌ها نامعتبر است."})
				return opts, false
			}
		}
		opts.ColumnMap = m
	}
	return opts, true
}

func migEngineEntity(c *gin.Context) (string, bool) {
	entity := strings.TrimSpace(c.PostForm("entity"))
	if entity == "" {
		entity = strings.TrimSpace(c.Query("entity"))
	}
	// Inspect also serves the four staging kinds.
	if admin.MigEntityKnown(entity) {
		return entity, true
	}
	switch entity {
	case "codes", "tuition-formula", "legacy-financial", "grades":
		return entity, true
	}
	c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نوع موجودیت نامعتبر است."})
	return "", false
}

func (a *MigrationAdminAPI) migEngineInspect(c *gin.Context) {
	if a.require(c) == nil {
		return
	}
	entity, ok := migEngineEntity(c)
	if !ok {
		return
	}
	name, data, ok := migEngineUpload(c, admin.MigEngineMaxUpload)
	if !ok {
		return
	}
	tables, err := admin.MigEngineParse(name, data)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": admin.MigEngineInspect(entity, name, tables)})
}

func (a *MigrationAdminAPI) migEngineRun(commit bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		user := a.require(c)
		if user == nil {
			return
		}
		entity, ok := migEngineEntity(c)
		if !ok || !admin.MigEntityKnown(entity) {
			if ok {
				c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "این نوع فقط از مسیر واردسازی تخصصی قابل اجراست."})
			}
			return
		}
		opts, ok := a.migEngineOptions(c, user)
		if !ok {
			return
		}
		name, data, ok := migEngineUpload(c, admin.MigEngineMaxUpload)
		if !ok {
			return
		}
		tables, err := admin.MigEngineParse(name, data)
		if err != nil {
			a.Admin.fail(c, err)
			return
		}
		var rep *admin.MigEngineReport
		if commit {
			rep, err = a.Admin.Svc.MigEngineCommit(c.Request.Context(), user, entity, name, tables, opts)
		} else {
			rep, err = a.Admin.Svc.MigEngineDryRun(c.Request.Context(), user, entity, name, tables, opts)
		}
		if err != nil {
			a.Admin.fail(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": rep})
	}
}

func (a *MigrationAdminAPI) migEnginePhotos(c *gin.Context) {
	user := a.require(c)
	if user == nil {
		return
	}
	scope := strings.TrimSpace(c.PostForm("scope"))
	switch scope {
	case "", "all", "professor", "student", "staff":
	default:
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دامنهٔ عکس‌ها نامعتبر است."})
		return
	}
	commit := c.PostForm("mode") == "commit"
	opts, ok := a.migEngineOptions(c, user)
	if !ok {
		return
	}
	name, data, ok := migEngineUpload(c, admin.MigEngineMaxArchive)
	if !ok {
		return
	}
	if commit && a.Admin.Archive == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"ok": false, "error": "آرشیو (MinIO) پیکربندی نشده است."})
		return
	}
	rep, err := a.Admin.Svc.MigImportPhotoArchive(c.Request.Context(), a.Admin.Archive, data, name, scope, commit, opts.UniversityID)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": rep})
}

func migSendXLSX(c *gin.Context, data []byte, name string) {
	c.Header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	c.Header("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data)
}

func (a *MigrationAdminAPI) migEngineTemplate(c *gin.Context) {
	if a.require(c) == nil {
		return
	}
	kind := strings.TrimSpace(c.Query("kind"))
	data, name, err := admin.MigBuildTemplate(kind)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	migSendXLSX(c, data, name)
}

func (a *MigrationAdminAPI) migEngineExport(c *gin.Context) {
	if a.require(c) == nil {
		return
	}
	kind := strings.TrimSpace(c.Query("kind"))
	source := strings.TrimSpace(c.Query("sourceCode"))
	domain := strings.TrimSpace(c.Query("domain"))
	term := strings.TrimSpace(c.Query("termCode"))
	var runID int64
	if raw := strings.TrimSpace(c.Query("runId")); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || id < 0 {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ اجرا نامعتبر است."})
			return
		}
		runID = id
	}
	if len(source) > 64 || len(domain) > 64 || len(term) > 32 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	data, name, err := a.Admin.Svc.MigExport(c.Request.Context(), kind, source, domain, term, runID)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	migSendXLSX(c, data, name)
}

func (a *MigrationAdminAPI) migEngineRuns(c *gin.Context) {
	if a.require(c) == nil {
		return
	}
	limit := 30
	if raw := c.Query("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			limit = n
		}
	}
	rows, err := a.Admin.Svc.MigEngineRuns(c.Request.Context(), limit)
	if err != nil {
		a.Admin.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"runs": rows}})
}
