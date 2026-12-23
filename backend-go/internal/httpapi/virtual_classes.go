// ═══ Professor/student online classes + recordings HTTP layer ═══
//
//	GET  /professor/virtual-classes                    — my offerings (selected term)
//	POST /professor/virtual-classes/upsert             — {offeringId, meetingName}
//	POST /professor/virtual-classes/delete             — {classroomId}
//	POST /professor/virtual-classes/sync-status        — {classroomId}
//	GET  /professor/virtual-classes/recordings         — my recordings (professor)
//	GET  /student/virtual-classes/recordings           — my recordings (student)
//	POST /virtual-classes/recordings/open              — {recordingId} → {url}
//
// Joining a live class reuses POST /student/virtual-classes/join (the role
// is decided server-side there). Admin report stays in admin_modules6.go.
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/professor"
	"backend-go/internal/session"
	"backend-go/internal/virtualclass"
)

// VirtualClassesAPI professor/student online-class handlers.
type VirtualClassesAPI struct {
	Prof       *professor.Service
	Recordings *virtualclass.Service
	Store      *session.Store
}

func (a *VirtualClassesAPI) Register(r gin.IRouter) {
	r.GET("/professor/virtual-classes", a.profOfferings)
	r.POST("/professor/virtual-classes/upsert", a.profUpsert)
	r.POST("/professor/virtual-classes/delete", a.profDelete)
	r.POST("/professor/virtual-classes/sync-status", a.profSyncStatus)
	r.GET("/professor/virtual-classes/recordings", a.recordings)
	r.GET("/student/virtual-classes/recordings", a.recordings)
	r.POST("/virtual-classes/recordings/open", a.openRecording)
}

func (a *VirtualClassesAPI) currentUser(c *gin.Context) *session.User {
	token := session.ReadToken(parseCookies(c.Request))
	if token == "" {
		return nil
	}
	u, _ := a.Store.Get(c.Request.Context(), token, false)
	return u
}

func (a *VirtualClassesAPI) requireRoles(c *gin.Context, roles ...string) *session.User {
	user := a.currentUser(c)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	for _, r := range user.Roles {
		for _, want := range roles {
			if r == want {
				return user
			}
		}
	}
	c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی به این بخش مجاز نیست."})
	return nil
}

func (a *VirtualClassesAPI) profOfferings(c *gin.Context) {
	user := a.requireRoles(c, "PROFESSOR")
	if user == nil {
		return
	}
	rows, err := a.Prof.ListMyVirtualOfferings(c.Request.Context(), user.ID, termIDFromCookie(c))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"rows": rows}})
}

func (a *VirtualClassesAPI) profUpsert(c *gin.Context) {
	user := a.requireRoles(c, "PROFESSOR", "ADMIN", "EDU_EXPERT")
	if user == nil {
		return
	}
	var body struct {
		OfferingID  int64  `json:"offeringId"`
		MeetingName string `json:"meetingName"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.OfferingID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "ارائه یافت نشد."})
		return
	}
	classroomID, err := a.Prof.UpsertVirtualClassroom(
		c.Request.Context(), user.ID, user.Roles, body.OfferingID, body.MeetingName)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error(), "classroomId": classroomID})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "classroomId": classroomID})
}

func (a *VirtualClassesAPI) profDelete(c *gin.Context) {
	user := a.requireRoles(c, "PROFESSOR", "ADMIN", "EDU_EXPERT")
	if user == nil {
		return
	}
	var body struct {
		ClassroomID int64 `json:"classroomId"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.ClassroomID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "کلاس آنلاین یافت نشد."})
		return
	}
	if err := a.Prof.DeleteVirtualClassroom(c.Request.Context(), user.ID, user.Roles, body.ClassroomID); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *VirtualClassesAPI) profSyncStatus(c *gin.Context) {
	user := a.requireRoles(c, "PROFESSOR", "ADMIN", "EDU_EXPERT")
	if user == nil {
		return
	}
	var body struct {
		ClassroomID int64 `json:"classroomId"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.ClassroomID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "کلاس آنلاین یافت نشد."})
		return
	}
	updated, err := a.Prof.SyncVirtualClassroomStatus(c.Request.Context(), user.ID, user.Roles, body.ClassroomID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "updated": updated})
}

// recordings serves both professor and student lists; the viewer policy
// inside the service decides what is visible.
func (a *VirtualClassesAPI) recordings(c *gin.Context) {
	user := a.requireRoles(c, "PROFESSOR", "STUDENT", "ADMIN")
	if user == nil {
		return
	}
	rows, err := a.Recordings.ListMyRecordings(c.Request.Context(), user)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"rows": rows}})
}

func (a *VirtualClassesAPI) openRecording(c *gin.Context) {
	user := a.requireRoles(c, "PROFESSOR", "STUDENT", "ADMIN")
	if user == nil {
		return
	}
	var body struct {
		RecordingID int64 `json:"recordingId"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.RecordingID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ ضبط نامعتبر است."})
		return
	}
	url, err := a.Recordings.OpenRecording(c.Request.Context(), user, body.RecordingID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "url": url})
}
