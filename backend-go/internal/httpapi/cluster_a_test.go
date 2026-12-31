package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"backend-go/internal/messaging"
	"backend-go/internal/ratelimit"
	"backend-go/internal/settings"
)

func TestParseRumSampleStrict(t *testing.T) {
	valid := map[string]any{"route": "/app", "lcp": 1200.0, "mobile": true, "ts": 1.0}
	if s, ok := parseRumSample(valid); !ok || s.LCP == nil || *s.LCP != 1200 || !s.Mobile {
		t.Fatalf("valid sample rejected: %+v %v", s, ok)
	}
	for name, body := range map[string]map[string]any{
		"extra key":    {"route": "/app", "mobile": true, "ts": 1.0, "userId": 7.0},
		"missing ts":   {"route": "/app", "mobile": true},
		"missing mob":  {"route": "/app", "ts": 1.0},
		"negative lcp": {"route": "/app", "lcp": -1.0, "mobile": false, "ts": 1.0},
		"route type":   {"route": 3.0, "mobile": false, "ts": 1.0},
		"route empty":  {"route": "", "mobile": false, "ts": 1.0},
		"route long":   {"route": strings.Repeat("x", 201), "mobile": false, "ts": 1.0},
	} {
		if _, ok := parseRumSample(body); ok {
			t.Errorf("%s: sample must be invalid", name)
		}
	}
}

func TestClipField(t *testing.T) {
	if got := clipField(nil, 10); got != "" {
		t.Errorf("nil -> %q", got)
	}
	if got := clipField(strings.Repeat("a", 12), 10); got != strings.Repeat("a", 10)+"…" {
		t.Errorf("clip -> %q", got)
	}
	if got := clipField(42.0, 10); got != "42" {
		t.Errorf("number -> %q", got)
	}
}

func telemetryEngine() *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	(&TelemetryAPI{}).Register(r)
	return r
}

func TestTelemetryAlways204(t *testing.T) {
	r := telemetryEngine()
	for _, tc := range []struct{ method, path, body string }{
		{"POST", "/client-error", `{"where":"x","message":"boom","stack":"s"}`},
		{"POST", "/client-error", `not json`},
		{"POST", "/client-error", `["array"]`},
		{"POST", "/perf", `{"route":"/app","lcp":10,"mobile":false,"ts":1}`},
		{"POST", "/perf", `{"route":"/app","mobile":false,"ts":1,"evil":1}`},
		{"POST", "/perf", ``},
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body)))
		if w.Code != http.StatusNoContent {
			t.Errorf("%s %s body=%q -> %d, want 204", tc.method, tc.path, tc.body, w.Code)
		}
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/perf", nil))
	if w.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET /perf -> %d, want 405", w.Code)
	}
}

func telegramEngine(t *testing.T, secret string) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	t.Setenv("TELEGRAM_WEBHOOK_SECRET", secret)
	store := settings.New(nil, settings.PhaseOneDefs)
	r := gin.New()
	(&TelegramWebhookAPI{
		Svc:      messaging.New(nil, store),
		Settings: store,
		Limiter:  ratelimit.New(nil),
	}).Register(r)
	return r
}

func TestTelegramWebhookSecretFailClosed(t *testing.T) {
	// No secret configured: never processed, even with a header.
	r := telegramEngine(t, "")
	req := httptest.NewRequest("POST", "/api/telegram/webhook", strings.NewReader(`{"update_id":1}`))
	req.Header.Set("X-Telegram-Bot-Api-Secret-Token", "anything")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("no secret -> %d, want 401", w.Code)
	}

	r = telegramEngine(t, "s3cret")
	for _, tc := range []struct {
		header string
		want   int
	}{
		{"", http.StatusUnauthorized},
		{"wrong!", http.StatusUnauthorized},
		{"s3cret", http.StatusOK},
	} {
		req := httptest.NewRequest("POST", "/api/telegram/webhook", strings.NewReader(`{"update_id":2}`))
		if tc.header != "" {
			req.Header.Set("X-Telegram-Bot-Api-Secret-Token", tc.header)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Errorf("header %q -> %d, want %d", tc.header, w.Code, tc.want)
		}
	}
}

func TestTelegramWebhookDedupeAndInvalidBody(t *testing.T) {
	r := telegramEngine(t, "s3cret")
	post := func(body string) int {
		req := httptest.NewRequest("POST", "/api/telegram/webhook", strings.NewReader(body))
		req.Header.Set("X-Telegram-Bot-Api-Secret-Token", "s3cret")
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w.Code
	}
	// Invalid body still 200 (Telegram keeps delivering); duplicate update_id
	// is acked without processing — observable contract is 200 both times,
	// the dedupe counter itself is the limiter's.
	if code := post(`garbage`); code != http.StatusOK {
		t.Fatalf("invalid body -> %d, want 200", code)
	}
	if code := post(`{"update_id":99,"message":{"chat":{"id":1,"type":"private"},"text":"hi"}}`); code != http.StatusOK {
		t.Fatalf("first update -> %d, want 200", code)
	}
	if code := post(`{"update_id":99,"message":{"chat":{"id":1,"type":"private"},"text":"hi"}}`); code != http.StatusOK {
		t.Fatalf("duplicate update -> %d, want 200", code)
	}
}

func TestTelegramWebhookGetRequiresAdmin(t *testing.T) {
	r := telegramEngine(t, "s3cret")
	for _, path := range []string{"/api/telegram/webhook", "/api/telegram/webhook?setup=1"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != http.StatusForbidden {
			t.Errorf("GET %s without admin session -> %d, want 403", path, w.Code)
		}
	}
	// Cross-origin setup attempt is rejected before the session check.
	req := httptest.NewRequest("GET", "/api/telegram/webhook?setup=1", nil)
	req.Host = "uni.example.ir"
	req.Header.Set("Origin", "https://evil.example.com")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusForbidden {
		t.Errorf("cross-origin GET -> %d, want 403", w.Code)
	}
}

func TestLockNowWithoutSession(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	(&SessionLockAPI{}).Register(r)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("POST", "/session/lock-now", strings.NewReader(`{}`)))
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"ok":false`) {
		t.Fatalf("lock-now without session -> %d %s, want 200 {ok:false}", w.Code, w.Body.String())
	}
}

func TestUniClause(t *testing.T) {
	args := []any{}
	if got := uniClause(`m."universityId"`, nil, &args); got != "" || len(args) != 0 {
		t.Fatalf("nil uni -> %q %v, want no filter", got, args)
	}
	uni := int64(7)
	got := uniClause(`m."universityId"`, &uni, &args)
	if got != ` and (m."universityId" = $1 or m."universityId" is null)` || len(args) != 1 {
		t.Fatalf("uni clause = %q args=%v", got, args)
	}
}
