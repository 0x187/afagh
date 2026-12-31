// ═══ Multi-channel notification delivery — port of lib/messaging.ts ═══
//
//	Each module inserts the in-app message itself; this service sends the external
//	channels (SMS/messenger) and records every attempt in notification_deliveries.
//	No address/key is hardcoded — everything is read from settings.
package messaging

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/settings"
)

// Service is the delivery service.
type Service struct {
	Pool     *pgxpool.Pool
	Settings *settings.Store
}

// New constructs the service.
func New(pool *pgxpool.Pool, settingsStore *settings.Store) *Service {
	return &Service{Pool: pool, Settings: settingsStore}
}

// DeliveryResult result of one channel.
type DeliveryResult struct {
	Channel     string  `json:"channel"`
	Target      *string `json:"target"`
	Status      string  `json:"status"` // SENT | FAILED | SKIPPED
	Error       *string `json:"error,omitempty"`
	ProviderRef *string `json:"providerRef,omitempty"`
	DurationMs  int     `json:"durationMs,omitempty"`
}

var channelLabels = map[string]string{
	"INAPP": "پیام درون‌سامانه", "SMS": "پیامک", "TELEGRAM": "تلگرام",
	"BALE": "بله", "EITAA": "ایتا", "SOROUSH": "سروش", "IGAP": "ای‌گپ",
}

var validChannels = map[string]bool{
	"INAPP": true, "SMS": true, "TELEGRAM": true, "BALE": true, "EITAA": true, "SOROUSH": true, "IGAP": true,
}

// IsOtpEvent marks events carrying a one-time code — the text is never stored/logged.
func IsOtpEvent(eventCode string) bool {
	return strings.Contains(strings.ToUpper(eventCode), "OTP")
}

func (s *Service) timeoutMs() time.Duration {
	sec := s.Settings.GetNumber(context.Background(), "API_TIMEOUT_SECONDS", 10)
	if sec <= 0 {
		sec = 10
	}
	return time.Duration(sec * float64(time.Second))
}

func (s *Service) setting(ctx context.Context, key string) string {
	v, err := s.Settings.Get(ctx, key)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(v)
}

// httpPostJSON sends a POST and returns the response body (with a size limit).
func (s *Service) httpPost(ctx context.Context, urlStr, contentType string, body []byte, headers map[string]string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeoutMs())
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, urlStr, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", contentType)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	client := &http.Client{Timeout: s.timeoutMs()}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("HTTP %d: %s", resp.StatusCode, truncate(string(out), 160))
	}
	return string(out), nil
}

// encodeURIComponent mirrors the JS builtin (unreserved set kept verbatim,
// space is %20 — not the '+' of url.QueryEscape).
func encodeURIComponent(v string) string {
	var b strings.Builder
	for _, c := range []byte(v) {
		switch {
		case c >= 'A' && c <= 'Z', c >= 'a' && c <= 'z', c >= '0' && c <= '9',
			c == '-', c == '_', c == '.', c == '!', c == '~', c == '*', c == '\'', c == '(', c == ')':
			b.WriteByte(c)
		default:
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// customSmsURL expands the CUSTOM provider URL template — first occurrence of
// each placeholder, exactly like the JS String.replace in messaging.ts.
func customSmsURL(template, to, text, sender, key string) string {
	u := strings.Replace(template, "{to}", encodeURIComponent(to), 1)
	u = strings.Replace(u, "{text}", encodeURIComponent(text), 1)
	u = strings.Replace(u, "{sender}", encodeURIComponent(sender), 1)
	u = strings.Replace(u, "{key}", encodeURIComponent(key), 1)
	return u
}

// httpGetGuarded GETs a settings-supplied URL through the project SSRF guard
// (settings.AssertSafeURL — DNS must resolve only to public addresses, or the
// host is operator-allowlisted via AFAGH_SSRF_ALLOW_HOSTS). Redirects are
// re-validated and must stay same-origin, max 5 (ssrf-guard.ts).
func (s *Service) httpGetGuarded(ctx context.Context, urlStr, settingKey string) (string, error) {
	if err := settings.AssertSafeURL(ctx, urlStr, settingKey, true); err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeoutMs())
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, urlStr, nil)
	if err != nil {
		return "", err
	}
	client := &http.Client{
		Timeout: s.timeoutMs(),
		CheckRedirect: func(next *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("ریدایرکت بیش از حد مجاز است.")
			}
			if next.URL.Scheme != via[0].URL.Scheme || next.URL.Host != via[0].URL.Host {
				return errors.New("ریدایرکت به مبدأ دیگر مجاز نیست.")
			}
			return settings.AssertSafeURL(next.Context(), next.URL.String(), settingKey, true)
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("HTTP %d: %s", resp.StatusCode, truncate(string(out), 160))
	}
	return string(out), nil
}

func truncate(v string, n int) string {
	if len(v) <= n {
		return v
	}
	return v[:n]
}

// addressFor returns the user's address on a channel (dedicated table ← profile mobile for SMS).
func (s *Service) addressFor(ctx context.Context, userID int64, channel string) *string {
	var address *string
	var active *int
	err := s.Pool.QueryRow(ctx, `
		select address, "isActive" from notification_channels
		 where "userId" = $1 and channel = $2 limit 1`, userID, channel).Scan(&address, &active)
	if err == nil && address != nil && active != nil && *active == 1 && *address != "" {
		return address
	}
	if channel == "SMS" {
		var mobile *string
		if err := s.Pool.QueryRow(ctx, `select mobile from users where id = $1`, userID).Scan(&mobile); err == nil {
			return mobile
		}
	}
	return nil
}

// activeChannels returns the list of active channels from NOTIFY_CHANNELS.
func (s *Service) activeChannels(ctx context.Context) []string {
	raw := s.setting(ctx, "NOTIFY_CHANNELS")
	if raw == "" {
		raw = "INAPP"
	}
	out := []string{}
	for _, c := range strings.Split(raw, ",") {
		c = strings.ToUpper(strings.TrimSpace(c))
		if validChannels[c] {
			out = append(out, c)
		}
	}
	if len(out) == 0 {
		return []string{"INAPP"}
	}
	return out
}

// SendSMS is the port of sendSms — provider from settings (KAVENEGAR/SMSIR/FARAPAYAMAK/CUSTOM).
func (s *Service) SendSMS(ctx context.Context, to, text string) DeliveryResult {
	started := time.Now()
	provider := strings.ToUpper(s.setting(ctx, "SMS_PROVIDER"))
	key := s.setting(ctx, "SMS_API_KEY")
	sender := s.setting(ctx, "SMS_SENDER")
	base := strings.TrimRight(s.setting(ctx, "SMS_BASE_URL"), "/")

	if provider == "" {
		return DeliveryResult{Channel: "SMS", Target: ptr(to), Status: "SKIPPED", Error: ptr("سرویس‌دهندهٔ پیامک تنظیم نشده است.")}
	}
	if strings.TrimSpace(to) == "" {
		return DeliveryResult{Channel: "SMS", Status: "SKIPPED", Error: ptr("شمارهٔ موبایل کاربر ثبت نشده است.")}
	}
	ref := ""
	var err error
	switch provider {
	case "KAVENEGAR":
		root := base
		if root == "" {
			root = "https://api.kavenegar.com"
		}
		form := url.Values{"receptor": {to}, "sender": {sender}, "message": {text}}
		ref, err = s.httpPost(ctx, root+"/v1/"+url.PathEscape(key)+"/sms/send.json",
			"application/x-www-form-urlencoded", []byte(form.Encode()), nil)
	case "SMSIR":
		root := base
		if root == "" {
			root = "https://api.sms.ir"
		}
		payload, _ := json.Marshal(map[string]any{"lineNumber": sender, "messageText": text, "mobiles": []string{to}})
		ref, err = s.httpPost(ctx, root+"/v1/send/bulk", "application/json", payload,
			map[string]string{"x-api-key": key, "accept": "application/json"})
	case "FARAPAYAMAK":
		root := base
		if root == "" {
			root = "https://rest.payamak-panel.com"
		}
		payload, _ := json.Marshal(map[string]any{"username": sender, "password": key, "to": to, "from": sender, "text": text})
		ref, err = s.httpPost(ctx, root+"/api/SendSMS/SendSMS", "application/json", payload, nil)
	default:
		// CUSTOM (or any internal service): GET on the URL template from
		// settings, through the SSRF guard — port of the else branch in
		// sendSms (messaging.ts), which fetches with no init (GET).
		if base == "" {
			err = errors.New("برای سرویس دلخواه، «نشانی سرویس پیامک» را با جای‌گاه‌های {to} و {text} پر کنید.")
			break
		}
		ref, err = s.httpGetGuarded(ctx, customSmsURL(base, to, text, sender, key), "SMS_BASE_URL")
	}
	ref = truncate(ref, 100)
	duration := int(time.Since(started).Milliseconds())
	if err != nil {
		return DeliveryResult{Channel: "SMS", Target: ptr(to), Status: "FAILED", Error: ptr(err.Error()), DurationMs: duration}
	}
	return DeliveryResult{Channel: "SMS", Target: ptr(to), Status: "SENT", ProviderRef: ptr(ref), DurationMs: duration}
}

// messengerConfig returns the per-messenger configuration.
func (s *Service) messengerConfig(ctx context.Context, channel string) (token, base, style string) {
	switch channel {
	case "TELEGRAM":
		base = s.setting(ctx, "TELEGRAM_API_BASE")
		if base == "" {
			base = "https://api.telegram.org"
		}
		return s.setting(ctx, "TELEGRAM_TOKEN"), base, "BOT"
	case "BALE":
		base = s.setting(ctx, "BALE_API_BASE")
		if base == "" {
			base = "https://tapi.bale.ai"
		}
		return s.setting(ctx, "BALE_TOKEN"), base, "BOT"
	case "SOROUSH":
		base = s.setting(ctx, "SOROUSH_API_BASE")
		if base == "" {
			base = "https://api.splus.ir"
		}
		return s.setting(ctx, "SOROUSH_TOKEN"), base, "BOT"
	case "IGAP":
		base = s.setting(ctx, "IGAP_API_BASE")
		if base == "" {
			base = "https://igap.ai/api"
		}
		return s.setting(ctx, "IGAP_TOKEN"), base, "BOT"
	default: // EITAA
		base = s.setting(ctx, "EITAA_API_BASE")
		if base == "" {
			base = "https://eitaayar.ir/api"
		}
		return s.setting(ctx, "EITAA_TOKEN"), base, "EITAA"
	}
}

// transientMessengerErr mirrors isTransient in sendMessenger (messaging.ts):
// abort/timeout, HTTP 5xx, or a network-level failure. Go's error strings for
// the same failures ("context deadline exceeded", "dial tcp … i/o timeout")
// are covered by the timeout/deadline alternatives.
var transientMessengerRe = regexp.MustCompile(`(?i)abort|deadline exceeded|timeout|HTTP 5\d\d|fetch failed|network|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket|connection reset|connection refused|no such host`)

func isTransientMessengerErr(err error) bool {
	return err != nil && transientMessengerRe.MatchString(err.Error())
}

// SendMessenger is the port of sendMessenger.
func (s *Service) SendMessenger(ctx context.Context, channel, chatID, text string) DeliveryResult {
	started := time.Now()
	token, base, style := s.messengerConfig(ctx, channel)
	label := channelLabels[channel]
	if label == "" {
		label = channel
	}
	if token == "" {
		return DeliveryResult{Channel: channel, Target: ptr(chatID), Status: "SKIPPED", Error: ptr("توکن ربات " + label + " تنظیم نشده است.")}
	}
	if strings.TrimSpace(chatID) == "" {
		return DeliveryResult{Channel: channel, Status: "SKIPPED", Error: ptr("شناسهٔ کاربر در این پیام‌رسان ثبت نشده است.")}
	}
	root := strings.TrimRight(base, "/")
	urlStr := root + "/bot" + token + "/sendMessage"
	if style == "EITAA" {
		urlStr = root + "/" + token + "/sendMessage"
	}
	payload, _ := json.Marshal(map[string]any{"chat_id": chatID, "text": text})
	// One retry on a transient failure only (timeout/outage/5xx) after 800ms —
	// messenger APIs are sometimes slow and a single attempt loses the login
	// code on that channel (sendMessenger in messaging.ts).
	var ref string
	var err error
	for attempt := 0; attempt < 2; attempt++ {
		ref, err = s.httpPost(ctx, urlStr, "application/json", payload, nil)
		if err == nil || attempt == 1 || !isTransientMessengerErr(err) {
			break
		}
		select {
		case <-ctx.Done():
			attempt = 1
		case <-time.After(800 * time.Millisecond):
		}
	}
	duration := int(time.Since(started).Milliseconds())
	if err != nil {
		return DeliveryResult{Channel: channel, Target: ptr(chatID), Status: "FAILED", Error: ptr(err.Error()), DurationMs: duration}
	}
	return DeliveryResult{Channel: channel, Target: ptr(chatID), Status: "SENT", ProviderRef: ptr(truncate(ref, 100)), DurationMs: duration}
}

// NotifyExternal performs external delivery of an event (SMS/messenger) + records deliveries.
// The caller has inserted the in-app message; here only external channels.
func (s *Service) NotifyExternal(ctx context.Context, userID int64, eventCode, text string) {
	s.NotifyExternalWithChannels(ctx, userID, eventCode, text, nil)
}

// NotifyExternalWithChannels is the same as NotifyExternal with optional channel restriction
// (SCHED_WARN_CHANNELS). An empty/nil list means "all active channels".
func (s *Service) NotifyExternalWithChannels(ctx context.Context, userID int64, eventCode, text string, channels []string) {
	if s == nil || userID <= 0 {
		return
	}
	if !s.Settings.GetBool(ctx, "NOTIFY_ENABLED") {
		return
	}
	signature := s.setting(ctx, "NOTIFY_SIGNATURE")
	body := text
	if signature != "" {
		body = text + "\n" + signature
	}
	storedBody := truncate(body, 1000)
	if IsOtpEvent(eventCode) {
		storedBody = "[REDACTED]"
	}
	var notificationID *int64
	var id int64
	if err := s.Pool.QueryRow(ctx, `
		select id from notifications where "userId" = $1 and "eventCode" = $2 order by id desc limit 1`, userID, eventCode).Scan(&id); err == nil {
		notificationID = &id
	}
	active := s.activeChannels(ctx)
	if len(channels) > 0 {
		allowed := map[string]bool{}
		for _, c := range channels {
			c = strings.ToUpper(strings.TrimSpace(c))
			if validChannels[c] {
				allowed[c] = true
			}
		}
		filtered := []string{}
		for _, c := range active {
			if allowed[c] {
				filtered = append(filtered, c)
			}
		}
		active = filtered
	}
	results := []DeliveryResult{}
	for _, ch := range active {
		if ch == "INAPP" {
			continue
		}
		target := s.addressFor(ctx, userID, ch)
		var r DeliveryResult
		if target == nil {
			r = DeliveryResult{Channel: ch, Status: "SKIPPED", Error: ptr("نشانی کاربر در این کانال ثبت نشده است.")}
		} else if ch == "SMS" {
			r = s.SendSMS(ctx, *target, body)
		} else {
			r = s.SendMessenger(ctx, ch, *target, body)
		}
		results = append(results, r)
	}
	for _, r := range results {
		_, _ = s.Pool.Exec(ctx, `
			insert into notification_deliveries ("userId","notificationId","eventCode",channel,target,status,"providerRef",error,body,"durationMs")
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
			userID, notificationID, eventCode, r.Channel, r.Target, r.Status, r.ProviderRef, r.Error, storedBody, r.DurationMs)
	}
}

// ListUserChannels returns the user's registered addresses.
func (s *Service) ListUserChannels(ctx context.Context, userID int64) ([]map[string]any, error) {
	rows, err := s.Pool.Query(ctx, `
		select channel, address, "isActive" from notification_channels where "userId" = $1 order by channel`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var ch, address string
		var active *int
		if err := rows.Scan(&ch, &address, &active); err == nil {
			on := active != nil && *active == 1
			out = append(out, map[string]any{"channel": ch, "address": address, "isActive": on, "label": channelLabels[ch]})
		}
	}
	return out, nil
}

// SaveUserChannel adds/removes a user address with mobile validation.
func (s *Service) SaveUserChannel(ctx context.Context, userID int64, channel, address string) error {
	value := strings.TrimSpace(address)
	if value == "" {
		_, err := s.Pool.Exec(ctx, `delete from notification_channels where "userId" = $1 and channel = $2`, userID, channel)
		return err
	}
	if channel == "SMS" {
		if len(value) != 11 || !strings.HasPrefix(value, "09") {
			return errors.New("شمارهٔ موبایل باید ۱۱ رقم و با ۰۹ آغاز شود.")
		}
		for _, r := range value {
			if r < '0' || r > '9' {
				return errors.New("شمارهٔ موبایل باید ۱۱ رقم و با ۰۹ آغاز شود.")
			}
		}
	}
	_, err := s.Pool.Exec(ctx, `
		insert into notification_channels ("userId", channel, address, "isActive")
		values ($1,$2,$3,1)
		on conflict ("userId", channel) do update set address = excluded.address, "isActive" = 1`,
		userID, channel, value)
	return err
}

func ptr[T any](v T) *T { return &v }

// Default is the global service — main sets it once so modules can call external
// delivery without a structural dependency.
var Default *Service

// NotifyExternalDefault performs external delivery via the global service (no-op if not configured).
func NotifyExternalDefault(ctx context.Context, userID int64, eventCode, text string) {
	if Default == nil || userID <= 0 {
		return
	}
	Default.NotifyExternal(ctx, userID, eventCode, text)
}

// NotifyExternalDefaultChannels delivery with channel restriction.
func NotifyExternalDefaultChannels(ctx context.Context, userID int64, eventCode, text string, channels []string) {
	if Default == nil || userID <= 0 {
		return
	}
	Default.NotifyExternalWithChannels(ctx, userID, eventCode, text, channels)
}

// SendTestMessage sends a test message to an account on a channel (port of sendTestMessage).
// The text is fixed; the send path and delivery recording are exactly the same as inbox notifications.
func (s *Service) SendTestMessage(ctx context.Context, userID int64, channel string) DeliveryResult {
	const text = "پیام آزمایشی سامانهٔ جامع آموزشی — تنظیمات ارسال شما درست کار می‌کند."
	if channel == "INAPP" {
		_, err := s.Pool.Exec(ctx, `insert into notifications ("userId","eventCode",payload) values ($1,'TEST_NOTIFY',$2)`,
			userID, `{"text":`+jsonQuote(text)+`}`)
		if err != nil {
			return DeliveryResult{Channel: channel, Status: "FAILED", Error: ptr(err.Error())}
		}
		return DeliveryResult{Channel: channel, Status: "SENT"}
	}
	target := s.addressFor(ctx, userID, channel)
	var r DeliveryResult
	if target == nil || strings.TrimSpace(*target) == "" {
		r = DeliveryResult{Channel: channel, Status: "SKIPPED", Error: ptr("نشانی کاربر در این کانال ثبت نشده است.")}
	} else if channel == "SMS" {
		r = s.SendSMS(ctx, *target, text)
	} else {
		r = s.SendMessenger(ctx, channel, *target, text)
	}
	_, _ = s.Pool.Exec(ctx, `
		insert into notification_deliveries ("userId","eventCode",channel,target,status,error,body,"durationMs")
		values ($1,'TEST_NOTIFY',$2,$3,$4,$5,$6,$7)`,
		userID, r.Channel, r.Target, r.Status, r.Error, text, r.DurationMs)
	return r
}

// SendMessengerDirect sends directly to a chatId (without a user account).
func (s *Service) SendMessengerDirect(ctx context.Context, channel, chatID string) DeliveryResult {
	return s.SendMessenger(ctx, channel, chatID, "پیام آزمایشی سامانهٔ جامع آموزشی — تنظیمات ارسال شما درست کار می‌کند.")
}

func jsonQuote(s string) string {
	raw, _ := json.Marshal(s)
	return string(raw)
}
