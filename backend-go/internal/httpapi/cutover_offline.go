package httpapi

// Cutover PWA offline snapshot endpoint (port of Next
// /api/student/offline-snapshot): student session only, no-store.

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

func (a *StudentAPI) offlineSnapshot(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	user := a.currentUser(c)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "برای همگام‌سازی محتوای آفلاین باید وارد سامانه شوید."})
		return
	}
	isStudent := false
	for _, role := range user.Roles {
		if role == "STUDENT" {
			isStudent = true
		}
	}
	if !isStudent {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "محتوای آفلاین فقط برای کارتابل دانشجو در دسترس است."})
		return
	}
	snap, err := a.Svc.OfflineSnapshotFor(c.Request.Context(), user.ID, user.Name)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "تهیهٔ محتوای آفلاین ناموفق بود. کمی بعد دوباره تلاش کنید."})
		return
	}
	if snap == nil {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "پروندهٔ دانشجویی یافت نشد."})
		return
	}
	c.JSON(http.StatusOK, snap)
}
