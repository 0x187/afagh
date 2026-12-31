// ═══ Question-bank media upload/serve (parity cluster 6) ═══
//
// Wiring (one line in app/http.go, next to the OnlineExamAPI Register):
//
//	onlineExamAPI.RegisterQuestionMedia(g)  // keep the constructed value in a var
package httpapi

import (
	"errors"
	"fmt"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/onlineexam"
	"backend-go/internal/session"
)

// RegisterQuestionMedia registers professor image upload + safe serving.
func (a *OnlineExamAPI) RegisterQuestionMedia(r gin.IRouter) {
	r.POST("/admin/question-bank/media", a.uploadQuestionMedia)
	r.GET("/exam/media-file", a.examMediaFile)
}

// uploadQuestionMedia — آپلود تصویر صورت سؤال/گزینه (فقط استاد، ≤۲MB، magic bytes).
func (a *OnlineExamAPI) uploadQuestionMedia(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if onlineexam.IsPrivileged(user) {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "بارگذاری تصویر سؤال فقط برای استاد مجاز است."})
		return
	}
	if a.Limiter != nil {
		allowed, _, err := a.Limiter.Allow(c.Request.Context(), fmt.Sprintf("exam:media:u%d", user.ID), 30, 60)
		if err == nil && !allowed {
			c.JSON(http.StatusTooManyRequests, gin.H{"ok": false, "error": "تعداد بارگذاری‌ها بیش از حد مجاز است؛ لحظاتی بعد دوباره تلاش کنید."})
			return
		}
	}
	// Multipart overhead allowance over the 2MB image cap.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, onlineexam.MaxQuestionMediaBytes+512*1024)
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "تصویری انتخاب نشده است یا حجم آن بیش از ۲ مگابایت است."})
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, onlineexam.MaxQuestionMediaBytes+1))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خواندن تصویر ناموفق بود."})
		return
	}
	item, err := a.Svc.UploadQuestionMedia(c.Request.Context(), user, header.Filename, data)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, onlineexam.ErrQuestionMediaForbidden) {
			status = http.StatusForbidden
		}
		c.JSON(status, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "key": item.Key, "name": item.Name})
}

// examMediaFile — سرو امن تصویر سؤال از آرشیو (مالک استاد یا دانشجوی تلاش).
func (a *OnlineExamAPI) examMediaFile(c *gin.Context) {
	token := session.ReadToken(parseCookies(c.Request))
	user, _ := a.Store.Get(c.Request.Context(), token, false)
	if token == "" || user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "برای دسترسی به این فایل باید وارد سامانه شوید."})
		return
	}
	f, err := a.Svc.ExamMediaByKey(c.Request.Context(), user, c.Query("key"))
	if err != nil {
		var fe *onlineexam.ExamFileError
		if errors.As(err, &fe) {
			c.Header("Cache-Control", "no-store")
			c.JSON(fe.Status, gin.H{"ok": false, "error": fe.Msg})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "دریافت فایل ناموفق بود."})
		return
	}
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Disposition", fmt.Sprintf("inline; filename=%q", f.FileName))
	c.Data(http.StatusOK, f.ContentType, f.Data)
}
