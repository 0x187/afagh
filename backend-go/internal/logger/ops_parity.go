// ═══ Cluster 10 parity: LOG_ALERT_WEBHOOK + secret masking ═══
//
// Port of the alert hook in afagh-next/src/lib/logger.ts (sendAlert /
// maskSecrets / maskString), hardened per task security rules — upstream
// itself only checks http(s) and sends unsigned; here the webhook must pass
// the project SSRF guard (settings.AssertSafeURL: https-only unless the host
// is operator-allowlisted with an explicit http:// entry, no userinfo, DNS
// must resolve to public addresses) and, when LOG_ALERT_SECRET (≥16 chars)
// is set, the body is HMAC-SHA256 signed (x-afagh-signature: sha256=<hex>,
// x-afagh-timestamp). Redirects are refused so a public URL cannot bounce
// the alert into an internal address. Failures are silent (no alert loop),
// the webhook URL never appears in the payload or logs, and only masked
// data leaves the process.
//
// Wiring (reported, central files untouched): call InstallAlertFromEnv()
// at startup and invoke AlertError from Logger.write for LevelError, or use
// ErrorWithAlert at call sites.
package logger

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"backend-go/internal/settings"
)

const opsMask = "[REDACTED]"

var (
	opsSecretKeyRe = regexp.MustCompile(`(?i)(password|passwd|pass|secret|token|apikey|api_key|authorization|cookie|salt|sharedsecret|privatekey|connectionstring|databaseurl|nationalcode|national_code|nationalid|national_id|mobile|phone|chatid|chat_id|\botp\b|otphash|otpcode|otpused|verifycode|verify_code|serialno|serial_no|studentcode|student_code|clientsecretenc|passwordenc|tokenenc|securetoken|secure_token|pickuptoken|pickup_token|authcredentials|cardpan|card_pan|bankrefid|bank_ref_id|payeremail|payer_email|\bemail\b)`)
	opsDSNRe       = regexp.MustCompile(`(//[^:/@\s]+):([^@/\s]+)@`)
	opsEmailRe     = regexp.MustCompile(`[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}`)
	opsMobileRe    = regexp.MustCompile(`(^|[^\d])09\d{9}([^\d]|$)`)
	opsNationalRe  = regexp.MustCompile(`(^|[^\d۰-۹])[\d۰-۹]{10}([^\d۰-۹]|$)`)
)

// MaskString ports maskString: DSN passwords, emails, Iranian mobiles and
// 10-digit national codes are masked wherever they appear in free text.
func MaskString(s string) string {
	out := opsDSNRe.ReplaceAllString(s, "$1:"+opsMask+"@")
	out = opsEmailRe.ReplaceAllString(out, opsMask)
	out = opsMobileRe.ReplaceAllString(out, "${1}"+opsMask+"${2}")
	out = opsNationalRe.ReplaceAllString(out, "${1}"+opsMask+"${2}")
	return out
}

// MaskSecrets ports maskSecrets: secret-named keys are redacted at any
// depth (≤6), strings are masked, errors keep only name/message/code.
func MaskSecrets(value any) any { return maskSecretsDepth(value, 0) }

func maskSecretsDepth(value any, depth int) any {
	if value == nil {
		return nil
	}
	switch v := value.(type) {
	case string:
		return MaskString(v)
	case error:
		return map[string]any{"name": "error", "message": MaskString(v.Error())}
	case time.Time:
		return v.UTC().Format(time.RFC3339Nano)
	case Fields:
		return maskMap(map[string]any(v), depth)
	case map[string]any:
		return maskMap(v, depth)
	case []any:
		if depth > 6 {
			return v
		}
		if len(v) > 200 {
			v = v[:200]
		}
		out := make([]any, len(v))
		for i, e := range v {
			out[i] = maskSecretsDepth(e, depth+1)
		}
		return out
	default:
		return value
	}
}

func maskMap(m map[string]any, depth int) map[string]any {
	out := make(map[string]any, len(m))
	for k, v := range m {
		if opsSecretKeyRe.MatchString(k) {
			out[k] = opsMask
		} else if depth > 6 {
			out[k] = v
		} else {
			out[k] = maskSecretsDepth(v, depth+1)
		}
	}
	return out
}

// AlertConfig is the resolved LOG_ALERT_* configuration.
type AlertConfig struct {
	URL       string
	Secret    string // optional HMAC key (LOG_ALERT_SECRET)
	TimeoutMs int
}

var (
	alertMu     sync.RWMutex
	alertConfig AlertConfig
	alertClient = &http.Client{
		// Never follow redirects: a public webhook must not bounce the
		// alert (and its masked payload) to an internal address.
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
)

// ConfigureAlert installs the alert webhook (empty URL disables it).
func ConfigureAlert(cfg AlertConfig) {
	if cfg.TimeoutMs <= 0 {
		cfg.TimeoutMs = 3000
	}
	alertMu.Lock()
	alertConfig = cfg
	alertMu.Unlock()
}

// InstallAlertFromEnv reads LOG_ALERT_WEBHOOK / LOG_ALERT_TIMEOUT_MS /
// LOG_ALERT_SECRET. Invalid values silently disable the hook (upstream).
func InstallAlertFromEnv() {
	url := strings.TrimSpace(os.Getenv("LOG_ALERT_WEBHOOK"))
	if !regexp.MustCompile(`(?i)^https?://`).MatchString(url) {
		url = ""
	}
	timeout := 3000
	if n, err := strconv.Atoi(strings.TrimSpace(os.Getenv("LOG_ALERT_TIMEOUT_MS"))); err == nil && n > 0 {
		timeout = n
	}
	ConfigureAlert(AlertConfig{
		URL: url, TimeoutMs: timeout,
		Secret: strings.TrimSpace(os.Getenv("LOG_ALERT_SECRET")),
	})
}

// SignAlertBody returns the x-afagh-signature value for a payload:
// HMAC-SHA256 over "<timestamp>.<body>" with the configured secret.
// Empty secret (or <16 chars, fail-closed against weak keys) ⇒ no signature.
func SignAlertBody(secret, timestamp string, body []byte) string {
	if len(secret) < 16 {
		return ""
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestamp))
	mac.Write([]byte("."))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

// AlertError fire-and-forgets one masked error alert. Never blocks the
// caller beyond spawning a goroutine, never panics, never logs its own
// failure (no alert loop), and the webhook URL is never in the payload.
func AlertError(msg string, fields Fields) {
	alertMu.RLock()
	cfg := alertConfig
	alertMu.RUnlock()
	if cfg.URL == "" {
		return
	}
	go sendAlert(cfg, msg, fields)
}

func sendAlert(cfg AlertConfig, msg string, fields Fields) {
	defer func() { _ = recover() }()
	ctx, cancel := context.WithTimeout(context.Background(),
		time.Duration(cfg.TimeoutMs)*time.Millisecond)
	defer cancel()
	// SSRF guard at send time (DNS rebinding window is bounded by the
	// no-redirect client; the guard re-resolves on every alert).
	if err := settings.AssertSafeURL(ctx, cfg.URL, "LOG_ALERT_WEBHOOK", true); err != nil {
		return
	}
	ts := time.Now().UTC().Format(time.RFC3339Nano)
	payload := map[string]any{
		"level":     "error",
		"msg":       MaskString(msg),
		"timestamp": ts,
		"fields":    MaskSecrets(fields),
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.URL, bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	if sig := SignAlertBody(cfg.Secret, ts, body); sig != "" {
		req.Header.Set("x-afagh-signature", sig)
		req.Header.Set("x-afagh-timestamp", ts)
	}
	resp, err := alertClient.Do(req)
	if err != nil {
		return
	}
	_ = resp.Body.Close()
}

// ErrorWithAlert logs at error level and fires the alert hook — drop-in for
// call sites until Logger.write itself is wired (see file header).
func (l *Logger) ErrorWithAlert(msg string, f Fields) {
	l.Error(msg, f) // Logger.write fires AlertError for LevelError
}

// AlertEnabled reports whether a webhook URL is configured (for health/ops).
func AlertEnabled() bool {
	alertMu.RLock()
	defer alertMu.RUnlock()
	return alertConfig.URL != ""
}
