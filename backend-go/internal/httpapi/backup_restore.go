// ═══ Executable restore + MinIO object management endpoints ═══
//
// Wiring (coordinator, central router untouched by this change):
//
//	(&httpapi.BackupAPI{Svc: a.backupSvc, Store: a.store}).RegisterRestore(g)
//
// next to the existing BackupAPI.Register(g) line. Platform ADMIN only;
// every destructive call needs its confirmation phrase.
package httpapi

import (
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/backup"
	"backend-go/internal/middleware"
)

const (
	restoreUploadMax  = 2 << 30 // 2 GiB signed dump upload
	bundleUploadMax   = 2 << 30
	objectDownloadMax = 50 << 20 // upstream downloadMinioObjectAction cap
	objectUploadMax   = 50 << 20
)

// RegisterRestore mounts restore/object routes.
func (b *BackupAPI) RegisterRestore(r gin.IRouter) {
	r.GET("/admin/backup/stats", b.backupStats)
	r.POST("/admin/backup/restore/plan/:jobId", b.restorePlanJob)
	r.POST("/admin/backup/restore/job/:jobId", b.restoreJob)
	r.POST("/admin/backup/restore/upload", b.restoreUpload)
	r.POST("/admin/backup/restore/files/job/:jobId", b.restoreFilesJob)
	r.POST("/admin/backup/restore/files/upload", b.restoreFilesUpload)
	r.GET("/admin/backup/objects", b.listObjects)
	r.GET("/admin/backup/objects/download", b.downloadObject)
	r.POST("/admin/backup/objects/upload", b.uploadObject)
	r.POST("/admin/backup/objects/delete", b.deleteObject)
}

func (b *BackupAPI) backupStats(c *gin.Context) {
	if b.requirePlatformAdmin(c) == nil {
		return
	}
	st, err := b.Svc.Stats(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خواندن آمار پشتیبان ناموفق بود."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": st})
}

type restoreBody struct {
	Confirm string `json:"confirm"`
	Force   bool   `json:"force"`
	DryRun  bool   `json:"dryRun"`
}

func (b *BackupAPI) restorePlanJob(c *gin.Context) {
	if b.requirePlatformAdmin(c) == nil {
		return
	}
	job, err := b.Svc.JobStatus(c.Param("jobId"))
	if err != nil || job.File == "" {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "پشتیبان یافت نشد."})
		return
	}
	plan, err := b.Svc.PlanRestore(c.Request.Context(), job.File)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": plan})
}

func (b *BackupAPI) restoreJob(c *gin.Context) {
	user := b.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	var body restoreBody
	_ = c.ShouldBindJSON(&body)
	jobID, err := b.Svc.StartRestoreFromJob(c.Param("jobId"), backup.RestoreOptions{
		Confirm: body.Confirm, Force: body.Force, DryRun: body.DryRun, ActorID: user.ID,
	})
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "jobId": jobID})
}

// restoreUpload accepts a signed dump file; dryRun=1 only verifies + plans.
func (b *BackupAPI) restoreUpload(c *gin.Context) {
	user := b.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, restoreUploadMax+(1<<20))
	fh, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل پشتیبان انتخاب نشده یا بیش از حد بزرگ است."})
		return
	}
	f, err := fh.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خواندن فایل ناموفق بود."})
		return
	}
	defer f.Close()
	filePath, _, err := b.Svc.SaveRestoreUpload(f, restoreUploadMax)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	dry := c.PostForm("dryRun") == "1" || c.PostForm("dryRun") == "true"
	if dry {
		plan, err := b.Svc.PlanRestore(c.Request.Context(), filePath)
		// Keep the verified upload for a follow-up execute call only when the
		// client echoes its token; simplest safe contract: delete now and let
		// execute re-upload. The plan is the deliverable here.
		_ = os.Remove(filePath)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": plan})
		return
	}
	jobID, err := b.Svc.StartRestoreJob(filePath, backup.RestoreOptions{
		Confirm: c.PostForm("confirm"),
		Force:   c.PostForm("force") == "1" || c.PostForm("force") == "true",
		ActorID: user.ID,
	}, true)
	if err != nil {
		_ = os.Remove(filePath)
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "jobId": jobID})
}

func (b *BackupAPI) restoreFilesJob(c *gin.Context) {
	user := b.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	var body restoreBody
	_ = c.ShouldBindJSON(&body)
	jobID, err := b.Svc.StartFilesRestoreFromJob(c.Param("jobId"), backup.RestoreOptions{
		Confirm: body.Confirm, ActorID: user.ID,
	})
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "jobId": jobID})
}

func (b *BackupAPI) restoreFilesUpload(c *gin.Context) {
	user := b.requirePlatformAdmin(c)
	if user == nil {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, bundleUploadMax+(1<<20))
	fh, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل باندل انتخاب نشده یا بیش از حد بزرگ است."})
		return
	}
	f, err := fh.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خواندن فایل ناموفق بود."})
		return
	}
	defer f.Close()
	filePath, _, err := b.Svc.SaveRestoreUpload(f, bundleUploadMax)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	jobID, err := b.Svc.StartFilesRestoreJob(filePath, backup.RestoreOptions{
		Confirm: c.PostForm("confirm"), ActorID: user.ID,
	}, true)
	if err != nil {
		_ = os.Remove(filePath)
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "jobId": jobID})
}

func (b *BackupAPI) listObjects(c *gin.Context) {
	if b.requirePlatformAdmin(c) == nil {
		return
	}
	prefix := strings.TrimSpace(c.Query("prefix"))
	limit := 1000
	if raw := c.Query("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			limit = n
		}
	}
	objects, truncated, err := b.Svc.ListObjects(c.Request.Context(), prefix, limit)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	if objects == nil {
		objects = []backup.ObjectInfo{}
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"objects": objects, "truncated": truncated}})
}

func (b *BackupAPI) downloadObject(c *gin.Context) {
	if b.requirePlatformAdmin(c) == nil {
		return
	}
	key := strings.TrimSpace(c.Query("key"))
	rc, info, err := b.Svc.DownloadObject(c.Request.Context(), key, objectDownloadMax)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	defer rc.Close()
	contentType := info.ContentType
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	middleware.NoStore(c.Writer)
	c.Header("Content-Type", contentType)
	c.Header("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(path.Base(key)))
	c.Header("Content-Length", strconv.FormatInt(info.Size, 10))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Status(http.StatusOK)
	_, _ = io.Copy(c.Writer, io.LimitReader(rc, objectDownloadMax))
}

func (b *BackupAPI) uploadObject(c *gin.Context) {
	if b.requirePlatformAdmin(c) == nil {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, objectUploadMax+(1<<20))
	key := strings.TrimSpace(c.PostForm("key"))
	if err := backup.ValidateObjectKey(key); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	fh, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل انتخاب نشده یا بیش از حد بزرگ است."})
		return
	}
	f, err := fh.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خواندن فایل ناموفق بود."})
		return
	}
	defer f.Close()
	info, err := b.Svc.UploadObject(c.Request.Context(), key, f, fh.Size, objectUploadMax)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": info})
}

func (b *BackupAPI) deleteObject(c *gin.Context) {
	if b.requirePlatformAdmin(c) == nil {
		return
	}
	var body struct {
		Key     string `json:"key"`
		Confirm string `json:"confirm"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات نامعتبر."})
		return
	}
	if err := b.Svc.DeleteObject(c.Request.Context(), strings.TrimSpace(body.Key), body.Confirm); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
