// ═══ Inbound messenger update + webhook deletion — port of messenger-bot.ts ═══
//
// Send-only mode: inbound is off by default (*_BOT_ENABLED, fail-closed).
// When explicitly enabled, only token pairing (/start <token>) is accepted;
// anything else gets the fixed instructional reply.
//
// INVARIANT (security): this inbound path alone establishes/moves no delivery
// destination. Its only effect is recording the unverified pendingChatId hint
// via HandlePairingText; writing notification_channels happens only in
// ConfirmLinkToken (authenticated portal session). The chatId claimed in a
// webhook body is untrusted — trust in its origin comes only from transport
// authentication (the webhook secret in the route / the bot token in polling),
// and the pairing-attempt cap sits on the proxy-trusted IP (limiterKey).
package messaging

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/logger"
	"backend-go/internal/settings"
)

var webhookLog = logger.For("messenger-bot")

// IsInboundEnabled reports whether inbound is allowed for a channel —
// fail-closed: any error / missing flag means off (isInboundEnabled).
func (s *Service) IsInboundEnabled(ctx context.Context, channel string) bool {
	cfg, ok := messengerLinkConfigs[channel]
	if !ok || s.Settings == nil {
		return false
	}
	return s.Settings.GetBool(ctx, cfg.EnabledKey)
}

// HandleMessengerUpdate is the port of handleMessengerUpdate: process one
// inbound update body (already JSON-decoded by the caller is not required —
// raw bytes are decoded here into the minimal update shape).
func (s *Service) HandleMessengerUpdate(ctx context.Context, channel string, raw []byte, limiterKey string) {
	if !s.IsInboundEnabled(ctx, channel) {
		return
	}
	var u messengerUpdate
	if err := json.Unmarshal(raw, &u); err != nil {
		return
	}
	msg := u.Message
	if msg == nil || msg.Chat == nil || msg.Chat.Type != "private" {
		return
	}
	chatID := chatIDString(msg.Chat.ID)
	text := strings.TrimSpace(msg.Text)
	if chatID == "" || text == "" {
		return
	}
	if reply := s.HandlePairingText(ctx, channel, chatID, text, limiterKey); reply != "" {
		s.sendBotMessage(ctx, channel, chatID, reply)
		return
	}
	portal := ""
	if s.Settings != nil {
		if v, err := s.Settings.Get(ctx, "PUBLIC_BASE_URL"); err == nil {
			portal = strings.TrimRight(strings.TrimSpace(v), "/")
		}
	}
	reply := "این بات فقط اعلان خودکار می‌فرستد و به پیام‌ها پاسخ نمی‌دهد."
	if portal != "" {
		reply += "\nبرای پیگیری امور آموزشی به پورتال مراجعه کنید:\n" + portal
	}
	s.sendBotMessage(ctx, channel, chatID, reply)
}

// DeleteMessengerWebhook is the port of deleteMessengerWebhook (migration to
// send-only / polling). It never panics: an unreachable API is reported in the
// returned error string. The settings-supplied base passes the SSRF guard
// with the channel's own allow-list (baseKey).
func (s *Service) DeleteMessengerWebhook(ctx context.Context, channel string) (bool, string) {
	cfg, ok := messengerLinkConfigs[channel]
	if !ok {
		return false, "unknown_channel"
	}
	token, base, style := s.botConfig(ctx, channel)
	if token == "" {
		return false, "token_missing"
	}
	urlStr := base + "/bot" + token + "/deleteWebhook"
	if style == "EITAA" {
		urlStr = base + "/" + token + "/deleteWebhook"
	}
	if err := settings.AssertSafeURL(ctx, urlStr, cfg.BaseKey, true); err != nil {
		webhookLog.Warn("webhook_delete_unreachable", logger.Fields{"channel": channel, "error": err.Error()})
		return false, err.Error()
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, urlStr, nil)
	if err != nil {
		webhookLog.Warn("webhook_delete_unreachable", logger.Fields{"channel": channel, "error": err.Error()})
		return false, err.Error()
	}
	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		webhookLog.Warn("webhook_delete_unreachable", logger.Fields{"channel": channel, "error": err.Error()})
		return false, err.Error()
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1024))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		webhookLog.Warn("webhook_delete_http", logger.Fields{"channel": channel, "status": resp.StatusCode})
		return false, "HTTP " + strconv.Itoa(resp.StatusCode)
	}
	webhookLog.Info("webhook_deleted", logger.Fields{"channel": channel})
	return true, ""
}
