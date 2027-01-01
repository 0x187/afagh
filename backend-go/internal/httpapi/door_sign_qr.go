// ═══ Door-sign poster QR — port of weekly-board/door-sign-print.tsx ═══
//
// Upstream generates the QR server-side with the `qrcode` package:
// target `${NEXT_PUBLIC_APP_URL || 'https://b.afagh.ac.ir'}/p/room-<id>`,
// PNG data URL, margin 1, width 240, default ECC level M; on error the
// poster keeps only the caption. Here the existing Go qr package
// (skip2/go-qrcode) renders an SVG wrapped as a data URL, so the React
// poster's <img qrDataUrl> contract is unchanged and no frontend QR
// dependency is added. The public target page itself is the existing
// sessionless GET /public/room/:code header + session /room-checkin/:code
// (port of p/[code]); this endpoint only mints the poster image and is
// admin-guarded like the weekly board it feeds.
package httpapi

import (
	"encoding/base64"
	"net/http"
	"os"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/qr"
)

// doorSignQRURL is the exact upstream QR target: <base>/p/room-<id>.
func doorSignQRURL(base string, roomID int64) string {
	return strings.TrimRight(strings.TrimSpace(base), "/") + "/p/room-" + strconv.FormatInt(roomID, 10)
}

// doorSignBaseURL resolves the public base for the printed QR. A configured
// PUBLIC_BASE_URL setting / AFAGH_PUBLIC_BASE_URL wins; the settings default
// placeholder (http://localhost:8080) counts as unset, because a poster QR
// pointing at localhost is useless once printed — the request origin
// (forwarded proto/host behind the proxy) is the honest fallback.
func doorSignBaseURL(setting, env, proto, host string) string {
	for _, v := range []string{setting, env} {
		v = strings.TrimRight(strings.TrimSpace(v), "/")
		if v != "" && v != "http://localhost:8080" {
			return v
		}
	}
	if proto == "" {
		proto = "http"
	}
	return proto + "://" + host
}

// doorSignQRDataURL renders the QR as an SVG data URL (margin 1, size 240,
// ECC M — upstream door-sign parameters).
func doorSignQRDataURL(url string) (string, error) {
	svg, err := qr.SVG(url, qr.Options{Level: "M", Margin: 1, Size: 240})
	if err != nil {
		return "", err
	}
	return "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(svg)), nil
}

// doorSignRoomQR — GET /admin/weekly-board/room-qr/:id
// Admin-only (same guard as the weekly board); the room must belong to the
// admin's active university when both are known (legacy rooms without a
// university stay printable, mirroring the public header scope).
func (a *AdminAPI) doorSignRoomQR(c *gin.Context) {
	user := a.requireAdmin(c)
	if user == nil {
		return
	}
	roomID, err := strconv.ParseInt(strings.TrimSpace(c.Param("id")), 10, 64)
	if err != nil || roomID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسه کلاس نامعتبر است."})
		return
	}
	if a.Pool == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "تولید QR انجام نشد."})
		return
	}
	var roomUni *int64
	if err := a.Pool.QueryRow(c.Request.Context(),
		`select "universityId" from classrooms where id = $1`, roomID).Scan(&roomUni); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "کلاس یافت نشد."})
		return
	}
	if uni := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)); uni != nil && roomUni != nil && *roomUni != *uni {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "کلاس یافت نشد."})
		return
	}
	setting := ""
	if a.Svc != nil && a.Svc.Store != nil {
		if v, err := a.Svc.Store.Get(c.Request.Context(), "PUBLIC_BASE_URL"); err == nil {
			setting = v
		}
	}
	proto := c.GetHeader("X-Forwarded-Proto")
	if proto == "" && c.Request.TLS != nil {
		proto = "https"
	}
	host := c.GetHeader("X-Forwarded-Host")
	if host == "" {
		host = c.Request.Host
	}
	qrURL := doorSignQRURL(doorSignBaseURL(setting, os.Getenv("AFAGH_PUBLIC_BASE_URL"), proto, host), roomID)
	dataURL, err := doorSignQRDataURL(qrURL)
	if err != nil {
		// Upstream keeps the caption without an image on QR failure.
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
			"roomId": roomID, "qrUrl": qrURL, "qrDataUrl": "",
		}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"roomId": roomID, "qrUrl": qrURL, "qrDataUrl": dataURL,
	}})
}
