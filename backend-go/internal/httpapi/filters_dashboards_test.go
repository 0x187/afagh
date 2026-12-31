package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestFdResolveControlDate(t *testing.T) {
	// 1403/07/15 is a Sunday? Verify via dow helper consistency instead of
	// hard-coding weekday facts: day filter must land on the requested dow.
	today := "1403/07/15"
	for day := 0; day <= 6; day++ {
		got, ok := fdResolveControlDate(today, "", string(rune('0'+day)))
		if !ok {
			t.Fatalf("day %d rejected", day)
		}
		dow, ok := fdIranDowFromJalali(got)
		if !ok || dow != day {
			t.Fatalf("day %d -> %s dow %d", day, got, dow)
		}
		if got < today {
			t.Fatalf("day %d -> %s before today", day, got)
		}
	}
	if got, ok := fdResolveControlDate(today, "1403/08/01", "3"); !ok || got != "1403/08/01" {
		t.Fatalf("explicit date must win: %s %v", got, ok)
	}
	for _, bad := range []string{"1403/13/01", "1403/07/32", "07/15/1403", "1403-07-15", "x"} {
		if _, ok := fdResolveControlDate(today, bad, ""); ok {
			t.Fatalf("bad date %q accepted", bad)
		}
	}
	if _, ok := fdResolveControlDate(today, "", "7"); ok {
		t.Fatal("day 7 accepted")
	}
}

func TestFdCheckinState(t *testing.T) {
	cases := []struct {
		start, end string
		now        int
		want       string
	}{
		{"10:00", "12:00", 9*60 + 29, "BEFORE"},
		{"10:00", "12:00", 9*60 + 30, "OPEN"},
		{"10:00", "12:00", 12*60 + 20, "OPEN"},
		{"10:00", "12:00", 12*60 + 21, "CLOSED"},
		{"bad", "12:00", 600, "CLOSED"},
	}
	for _, tc := range cases {
		if got := fdCheckinState(tc.start, tc.end, tc.now); got != tc.want {
			t.Errorf("%s-%s @%d = %s, want %s", tc.start, tc.end, tc.now, got, tc.want)
		}
	}
}

func TestFdSmsBulkCore(t *testing.T) {
	if fdSmsBulkTemplate(99) != nil {
		t.Fatal("non-allowlisted template accepted")
	}
	body, ok := fdRenderSmsTemplate(fdSmsBulkTemplates[0].Template, map[string]string{"university": "دانشگاه نمونه"})
	if !ok || !strings.Contains(body, "دانشگاه نمونه") {
		t.Fatalf("render failed: %q %v", body, ok)
	}
	if _, ok := fdRenderSmsTemplate("سلام {{name}}", map[string]string{}); ok {
		t.Fatal("unresolved placeholder accepted")
	}
	if fdSmsVolumeAllowed(101, 100, 0, 1000) || fdSmsVolumeAllowed(10, 100, 995, 1000) ||
		!fdSmsVolumeAllowed(10, 100, 990, 1000) || fdSmsVolumeAllowed(0, 100, 0, 1000) {
		t.Fatal("volume guard wrong")
	}
	if _, _, _, st := fdSummarizeSmsAttempts(nil); st != "FAILED" {
		t.Fatalf("empty batch = %s, want FAILED", st)
	}
	if _, _, _, st := fdSummarizeSmsAttempts([]string{"SENT", "FAILED"}); st != "PARTIAL" {
		t.Fatalf("mixed = %s, want PARTIAL", st)
	}
	if got := fdNormalizeUserIDs([]int64{3, 3, -1, 0, 5}); len(got) != 2 {
		t.Fatalf("normalize ids: %v", got)
	}
}

func TestFdMilitaryMinistry(t *testing.T) {
	if v := fdMapMilitarySamaToMinistry("کارت پایان خدمت"); v == nil || *v != "780001" {
		t.Fatal("known military status not mapped")
	}
	if v := fdMapMilitarySamaToMinistry("نامشخص"); v != nil {
		t.Fatal("unknown military status must stay null")
	}
}

func TestOpsProxyTrustFailClosed(t *testing.T) {
	secret := strings.Repeat("s", 40)
	get := func(token, ip string) func(string) string {
		return func(name string) string {
			if name == opsProxyTokenHdr {
				return token
			}
			return ip
		}
	}
	if ip, ok := OpsTrustedClientIP(get(secret, "203.0.113.9"), OpsProxyConfig{Enabled: true, Secret: secret}); !ok || ip != "203.0.113.9" {
		t.Fatalf("valid proxy identity rejected: %s %v", ip, ok)
	}
	bad := []struct {
		name string
		cfg  OpsProxyConfig
		hdr  func(string) string
	}{
		{"disabled", OpsProxyConfig{Enabled: false, Secret: secret}, get(secret, "203.0.113.9")},
		{"short secret", OpsProxyConfig{Enabled: true, Secret: "short"}, get("short", "203.0.113.9")},
		{"wrong token", OpsProxyConfig{Enabled: true, Secret: secret}, get(strings.Repeat("x", 40), "203.0.113.9")},
		{"xff list", OpsProxyConfig{Enabled: true, Secret: secret}, get(secret, "10.0.0.1, 203.0.113.9")},
		{"ip port", OpsProxyConfig{Enabled: true, Secret: secret}, get(secret, "203.0.113.9:80")},
		{"percent", OpsProxyConfig{Enabled: true, Secret: secret}, get(secret, "203.0.113.9%2f")},
	}
	for _, tc := range bad {
		if ip, ok := OpsTrustedClientIP(tc.hdr, tc.cfg); ok {
			t.Errorf("%s accepted as %s", tc.name, ip)
		}
	}
	if ip, ok := OpsNormalizeClientIP("::ffff:127.0.0.1"); !ok || ip != "127.0.0.1" {
		t.Fatalf("mapped v6 not collapsed: %s %v", ip, ok)
	}
}

func TestOpsClientIPIgnoresForwardedFor(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "198.51.100.7:1234"
	req.Header.Set("X-Forwarded-For", "203.0.113.9")
	c.Request = req
	if got := OpsClientIP(c); got != "198.51.100.7" {
		t.Fatalf("XFF trusted without proxy secret: %s", got)
	}
}

func TestOpsDemoGate(t *testing.T) {
	t.Setenv("NODE_ENV", "production")
	t.Setenv("AFAGH_DEMO_MODE", "1")
	if OpsDemoMode() {
		t.Fatal("demo enabled in production")
	}
	t.Setenv("NODE_ENV", "development")
	if !OpsDemoMode() {
		t.Fatal("demo opt-in rejected in development")
	}
	t.Setenv("AFAGH_DEMO_LOCK", "1")
	if OpsDemoMode() {
		t.Fatal("demo lock ignored")
	}
}

func TestOpsNormalizeRumRouteNoPII(t *testing.T) {
	cases := map[string]string{
		"/admin/students/12345?nationalCode=0012345678": "/admin/students/:id",
		"/x/550e8400-e29b-41d4-a716-446655440000":       "/x/:id",
		"/verify/abcdef0123456789abcdef":                "/verify/:id",
		"/admin/finance":                                "/admin/finance",
		"":                                              "/",
	}
	for in, want := range cases {
		if got := OpsNormalizeRumRoute(in); got != want {
			t.Errorf("%q -> %q, want %q", in, got, want)
		}
	}
}
