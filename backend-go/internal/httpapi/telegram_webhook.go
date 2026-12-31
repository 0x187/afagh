// ═══ Telegram webhook — port of app/api/telegram/webhook/route.ts ═══
//
// Send-only mode. POST is processed only when TELEGRAM_BOT_ENABLED is
// explicitly on (default off — enforced in HandleMessengerUpdate);
// GET ?setup=1 is admin-only (session + same-origin) and deletes the webhook.
//
// Webhook authentication (fail-closed): TELEGRAM_WEBHOOK_SECRET must be set
// and the X-Telegram-Bot-Api-Secret-Token header must match it in constant
// time; without a secret or with a wrong one, 401 and never processed (so a
// forged sender gets no confirmation).
//
// Anti-replay: each update_id is processed once (rate-limit counter capped
// at 1 in a 7-day window — Redis, else the limiter's in-memory fallback).
// Duplicates get {ok:true} without processing, so a captured body cannot be
// replayed forever.
//
// INVARIANT: this inbound path alone establishes no delivery subscription —
// only the pendingChatId hint is recorded via the token flow and the final
// destination is written only with portal authentication (confirmLinkToken).
// The attempt cap sits on the proxy-trusted IP, not the claimed chatId.
package httpapi

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/logger"
	"backend-go/internal/messaging"
	"backend-go/internal/ratelimit"
	"backend-go/internal/session"
	"backend-go/internal/settings"
)

var telegramWebhookLog = logger.For("messenger.webhook")

// updateDedupeWindowSec is how long seen update_ids are kept (seconds) —
// late replays are covered too.
const updateDedupeWindowSec = 7 * 24 * 3600

// TelegramWebhookAPI serves /api/telegram/webhook (legacy path, registered
// with Telegram — the edge passes it through unstripped like /api/payment).
type TelegramWebhookAPI struct {
	Store    *session.Store
	Svc      *messaging.Service
	Settings *settings.Store
	Limiter  *ratelimit.Limiter
}

// Register route registration.
func (a *TelegramWebhookAPI) Register(r gin.IRouter) {
	if a.Limiter == nil {
		a.Limiter = ratelimit.New(nil)
	}
	r.POST("/api/telegram/webhook", a.post)
	r.GET("/api/telegram/webhook", a.get)
}

// checkWebhookSecret is fail-closed: an unset secret never authenticates.
// The secret resolves DB → ENV (TELEGRAM_WEBHOOK_SECRET) via settings; the
// upstream route reads the env var only, which this still honors.
func (a *TelegramWebhookAPI) checkWebhookSecret(c *gin.Context) bool {
	expected := ""
	if a.Settings != nil {
		if v, err := a.Settings.Get(c.Request.Context(), "TELEGRAM_WEBHOOK_SECRET"); err == nil {
			expected = strings.TrimSpace(v)
		}
	}
	if expected == "" {
		return false
	}
	provided := c.GetHeader("X-Telegram-Bot-Api-Secret-Token")
	if len(provided) != len(expected) || len(provided) == 0 {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) == 1
}

func (a *TelegramWebhookAPI) post(c *gin.Context) {
	if !a.checkWebhookSecret(c) {
		telegramWebhookLog.Warn("webhook_unauthorized", logger.Fields{"messenger": "TELEGRAM"})
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	ip := OpsClientIP(c)
	if ok, _, err := a.Limiter.Allow(c.Request.Context(), "tg-webhook:"+ip, 60, 60); err == nil && !ok {
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "too_many_requests"})
		return
	}
	// Telegram keeps delivering only on 200 — even an invalid body gets 200.
	// Reading still goes through the shared cap (1 MiB, plain JSON object).
	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, (1<<20)+1))
	if err != nil || len(raw) > 1<<20 {
		c.JSON(http.StatusOK, gin.H{"ok": true})
		return
	}
	var body map[string]json.RawMessage
	dec := json.NewDecoder(bytes.NewReader(raw))
	if err := dec.Decode(&body); err != nil || body == nil {
		c.JSON(http.StatusOK, gin.H{"ok": true})
		return
	}
	if idRaw, ok := body["update_id"]; ok {
		if updateID, err := strconv.ParseInt(strings.TrimSpace(string(idRaw)), 10, 64); err == nil {
			seen, _, err := a.Limiter.Allow(c.Request.Context(),
				"tg-update:"+strconv.FormatInt(updateID, 10), 1, updateDedupeWindowSec)
			if err == nil && !seen {
				c.JSON(http.StatusOK, gin.H{"ok": true}) // duplicate — not processed
				return
			}
		}
	}
	a.Svc.HandleMessengerUpdate(c.Request.Context(), "TELEGRAM", raw, ip)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// sameOriginOK mirrors assertSameOrigin for the setup GET (the edge applies
// the same check to every /api/* request; this keeps the handler correct on
// its own). No Origin/Referer (non-browser client) is allowed.
func sameOriginOK(c *gin.Context) bool {
	host := strings.ToLower(c.Request.Host)
	for _, h := range []string{"Origin", "Referer"} {
		v := c.GetHeader(h)
		if v == "" {
			continue
		}
		u, err := url.Parse(v)
		if err != nil || !strings.EqualFold(u.Host, host) {
			return false
		}
		return true
	}
	return true
}

func (a *TelegramWebhookAPI) get(c *gin.Context) {
	if !sameOriginOK(c) {
		c.JSON(http.StatusForbidden, gin.H{"error": "منشأ درخواست با سامانه هم‌خوان نیست (CSRF blocked)."})
		return
	}
	var user *session.User
	if token := session.ReadToken(parseCookies(c.Request)); token != "" && a.Store != nil {
		user, _ = a.Store.Get(c.Request.Context(), token, false)
	}
	isAdmin := false
	if user != nil {
		for _, r := range user.Roles {
			if r == "ADMIN" {
				isAdmin = true
			}
		}
	}
	if !isAdmin {
		c.JSON(http.StatusForbidden, gin.H{"error": "forbidden"})
		return
	}
	if c.Query("setup") == "1" {
		// The base URL comes from settings only — never a Host fallback.
		baseURL := ""
		if a.Settings != nil {
			if v, err := a.Settings.Get(c.Request.Context(), "PUBLIC_BASE_URL"); err == nil {
				baseURL = strings.TrimRight(strings.TrimSpace(v), "/")
			}
		}
		webhookURL := baseURL + "/api/telegram/webhook"
		// In send-only mode, setup means deleting the webhook (cut inbound).
		ok, errStr := a.Svc.DeleteMessengerWebhook(c.Request.Context(), "TELEGRAM")
		telegramWebhookLog.Info("webhook_setup", logger.Fields{
			"messenger": "TELEGRAM", "url": webhookURL, "ok": ok, "error": errStr,
		})
		out := gin.H{"setup": true, "messenger": "TELEGRAM", "url": webhookURL, "ok": ok}
		if errStr != "" {
			out["error"] = errStr
		}
		c.JSON(http.StatusOK, out)
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok", "messenger": "TELEGRAM", "mode": "send-only"})
}
