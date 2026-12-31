package messaging

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"backend-go/internal/settings"
)

func testService() *Service {
	return New(nil, settings.New(nil, settings.PhaseOneDefs))
}

func TestCustomSmsURLTemplate(t *testing.T) {
	got := customSmsURL("https://sms.example/send?to={to}&text={text}&from={sender}&key={key}&again={to}",
		"0912 3", "سلام + تست", "1000", "k&y")
	want := "https://sms.example/send?to=0912%203&text=" +
		encodeURIComponent("سلام + تست") + "&from=1000&key=k%26y&again={to}"
	if got != want {
		t.Fatalf("customSmsURL = %q, want %q (first occurrence only, encodeURIComponent)", got, want)
	}
	if strings.Contains(got, "+") && !strings.Contains(got, "%2B") {
		t.Fatalf("literal + must be %%2B, space %%20: %q", got)
	}
}

func TestCustomSmsGetThroughGuard(t *testing.T) {
	var method, query string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		method, query = r.Method, r.URL.RawQuery
		_, _ = w.Write([]byte("ok-ref"))
	}))
	defer srv.Close()
	// Operator-allowlisted loopback host (AFAGH_SSRF_ALLOW_HOSTS http:// form).
	t.Setenv("AFAGH_SSRF_ALLOW_HOSTS", "http://127.0.0.1")
	t.Setenv("SMS_PROVIDER", "CUSTOM")
	t.Setenv("SMS_BASE_URL", srv.URL+"/send?to={to}&text={text}")
	res := testService().SendSMS(context.Background(), "09120000000", "hi there")
	if res.Status != "SENT" || method != http.MethodGet {
		t.Fatalf("status=%s method=%s err=%v", res.Status, method, res.Error)
	}
	if query != "to=09120000000&text=hi%20there" {
		t.Fatalf("query = %q", query)
	}
}

func TestCustomSmsGuardBlocksPrivate(t *testing.T) {
	t.Setenv("AFAGH_SSRF_ALLOW_HOSTS", "")
	t.Setenv("SMS_PROVIDER", "CUSTOM")
	for _, base := range []string{
		"https://127.0.0.1/send?to={to}&text={text}",
		"https://169.254.169.254/latest/meta-data?to={to}",
		"http://sms.example.com/send?to={to}&text={text}", // https-only
	} {
		t.Setenv("SMS_BASE_URL", base)
		res := testService().SendSMS(context.Background(), "09120000000", "x")
		if res.Status != "FAILED" {
			t.Fatalf("%s: status=%s, want FAILED (SSRF guard)", base, res.Status)
		}
	}
}

func TestMessengerRetryTransientOnly(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()
	t.Setenv("TELEGRAM_BOT_TOKEN", "tok")
	t.Setenv("TELEGRAM_API_BASE", srv.URL)
	res := testService().SendMessenger(context.Background(), "TELEGRAM", "42", "hi")
	if res.Status != "SENT" || calls.Load() != 2 {
		t.Fatalf("status=%s calls=%d, want SENT after 1 retry", res.Status, calls.Load())
	}

	var calls400 atomic.Int32
	srv400 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls400.Add(1)
		w.WriteHeader(http.StatusBadRequest)
	}))
	defer srv400.Close()
	t.Setenv("TELEGRAM_API_BASE", srv400.URL)
	res = testService().SendMessenger(context.Background(), "TELEGRAM", "42", "hi")
	if res.Status != "FAILED" || calls400.Load() != 1 {
		t.Fatalf("status=%s calls=%d, want FAILED without retry on 4xx", res.Status, calls400.Load())
	}
}

func TestIsTransientMessengerErr(t *testing.T) {
	for _, msg := range []string{
		"HTTP 503: down", "context deadline exceeded", "dial tcp: i/o timeout",
		"read: connection reset by peer", "no such host",
	} {
		if !isTransientMessengerErr(errors.New(msg)) {
			t.Errorf("%q should be transient", msg)
		}
	}
	for _, msg := range []string{"HTTP 400: bad", "HTTP 401: unauthorized", "invalid chat"} {
		if isTransientMessengerErr(errors.New(msg)) {
			t.Errorf("%q should not be transient", msg)
		}
	}
	if isTransientMessengerErr(nil) {
		t.Error("nil must not be transient")
	}
}

func TestPollDisabledSwitch(t *testing.T) {
	t.Setenv("AFAGH_POLL_DISABLED", "1")
	if !PollDisabled() {
		t.Fatal("AFAGH_POLL_DISABLED=1 must disable polling")
	}
	for _, v := range []string{"", "0", "true", "yes"} {
		t.Setenv("AFAGH_POLL_DISABLED", v)
		if PollDisabled() {
			t.Fatalf("AFAGH_POLL_DISABLED=%q must not disable (upstream checks === '1')", v)
		}
	}
}
