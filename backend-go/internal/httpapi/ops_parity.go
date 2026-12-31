// ═══ Cluster 10 parity: proxy-trust layer, demo mode gate, RUM privacy ═══
//
// Ports (upstream/FINAL@0345388a):
//   - src/lib/proxy-trust.ts trustedClientIp/normalizeClientIp +
//     src/lib/request-context.ts (AFAGH_TRUST_PROXY|TRUSTED_PROXY +
//     AFAGH_PROXY_SECRET ≥32, headers x-afagh-proxy-token/x-afagh-client-ip).
//     Cookie transport was already ported (authn/cookies.go); the client-IP
//     half was missing — handlers still use gin's ClientIP() (which trusts
//     X-Forwarded-For by default). This layer is fail-closed: no flag, short
//     secret, wrong token or non-canonical IP ⇒ the transport peer address
//     (RemoteAddr) only, never a forwarded header.
//   - demo mode gate (src/lib/auth.ts isDemoMode + demo-accounts.ts):
//     opt-in only, never in production, build-time lock honoured. Synthetic
//     demo payloads contain no real data and are served only while the gate
//     is open; account provisioning lives in authn/ops_parity.go.
//   - RUM route privacy (src/lib/rum/collector.ts): numeric segments were
//     already normalised client-side; here UUID/token-like segments and any
//     query string are also stripped so no PII can ride in a route.
//
// Wiring (reported): install ProxyTrustMiddleware early, set
// gin.SetTrustedProxies(nil), and replace OpsClientIP(c) rate-limit keys with
// OpsClientIP(c); register RegisterOpsParity for the demo/RUM endpoints.
package httpapi

import (
	"crypto/subtle"
	"net"
	"net/http"
	"os"
	"regexp"
	"strings"

	"github.com/gin-gonic/gin"
)

// ── proxy-trust ──

const (
	opsClientIPKey    = "afagh.clientIP"
	opsUnknownIP      = "unknown"
	opsProxyTokenHdr  = "x-afagh-proxy-token"
	opsProxyClientHdr = "x-afagh-client-ip"
)

// OpsProxyConfig mirrors ProxyConfig {enabled, secret}.
type OpsProxyConfig struct {
	Enabled bool
	Secret  string
}

func opsTrustFlagOn(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

// OpsProxyConfigFromEnv mirrors request-context.ts (both flag names).
func OpsProxyConfigFromEnv() OpsProxyConfig {
	return OpsProxyConfig{
		Enabled: opsTrustFlagOn(os.Getenv("AFAGH_TRUST_PROXY")) ||
			opsTrustFlagOn(os.Getenv("TRUSTED_PROXY")),
		Secret: os.Getenv("AFAGH_PROXY_SECRET"),
	}
}

// OpsNormalizeClientIP ports normalizeClientIp: exactly one canonical IP,
// no list/port/percent-encoding; IPv4-mapped IPv6 collapses to IPv4 so one
// client cannot hold two limiter identities.
func OpsNormalizeClientIP(input string) (string, bool) {
	if input == "" || len(input) > 64 || strings.Contains(input, "%") {
		return "", false
	}
	ip := net.ParseIP(strings.TrimSpace(input))
	if ip == nil {
		return "", false
	}
	if v4 := ip.To4(); v4 != nil {
		return v4.String(), true
	}
	return ip.String(), true
}

// OpsTrustedClientIP ports trustedClientIp (timing-safe token compare).
func OpsTrustedClientIP(getHeader func(string) string, cfg OpsProxyConfig) (string, bool) {
	if !cfg.Enabled || len(cfg.Secret) < 32 {
		return "", false
	}
	presented := getHeader(opsProxyTokenHdr)
	if len(presented) != len(cfg.Secret) ||
		subtle.ConstantTimeCompare([]byte(presented), []byte(cfg.Secret)) != 1 {
		return "", false
	}
	return OpsNormalizeClientIP(getHeader(opsProxyClientHdr))
}

// opsPeerIP is the transport peer (RemoteAddr) — the only identity trusted
// without the proxy secret.
func opsPeerIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if ip, ok := OpsNormalizeClientIP(host); ok {
		return ip
	}
	return opsUnknownIP
}

// OpsClientIP resolves the limiter/audit identity for a request: the
// proxy-authenticated client IP when the layer is wired and valid, else the
// peer address. It never reads X-Forwarded-For/X-Real-IP.
func OpsClientIP(c *gin.Context) string {
	if v, ok := c.Get(opsClientIPKey); ok {
		if s, ok := v.(string); ok && s != "" {
			return s
		}
	}
	if ip, ok := OpsTrustedClientIP(c.GetHeader, OpsProxyConfigFromEnv()); ok {
		return ip
	}
	return opsPeerIP(c.Request)
}

// ProxyTrustMiddleware stamps the resolved client IP into the context and
// strips the proxy headers so downstream code cannot re-trust them.
func ProxyTrustMiddleware(cfg OpsProxyConfig) gin.HandlerFunc {
	return func(c *gin.Context) {
		ip := opsPeerIP(c.Request)
		if trusted, ok := OpsTrustedClientIP(c.GetHeader, cfg); ok {
			ip = trusted
		}
		c.Set(opsClientIPKey, ip)
		c.Request.Header.Del(opsProxyTokenHdr)
		c.Request.Header.Del(opsProxyClientHdr)
		c.Next()
	}
}

// ── demo mode ──

// OpsDemoMode ports isDemoMode: build-time lock wins, opt-in flag only,
// and production is always fail-closed.
func OpsDemoMode() bool {
	if os.Getenv("NEXT_PUBLIC_AFAGH_DEMO_LOCK") == "1" || os.Getenv("AFAGH_DEMO_LOCK") == "1" {
		return false
	}
	env := strings.ToLower(strings.TrimSpace(os.Getenv("AFAGH_DEMO_MODE")))
	if env == "" {
		env = strings.ToLower(strings.TrimSpace(os.Getenv("DEMO_MODE")))
	}
	if env != "1" && env != "true" {
		return false
	}
	if strings.TrimSpace(os.Getenv("NODE_ENV")) == "production" {
		return false
	}
	return true
}

// opsDemoPayload is fully synthetic (demo-student-data/demo-professor-data
// shape): invented names/numbers only, no DB read, so demo can never leak
// real records even if wired onto a populated database.
func opsDemoPayload() gin.H {
	return gin.H{
		"demo": true,
		"student": gin.H{
			"name": "دانشجوی نمونه", "studentCode": "DEMO-001",
			"major": "مهندسی نرم‌افزار (نمایشی)", "term": "نیمسال نمایشی",
			"courses": []gin.H{
				{"title": "درس نمایشی ۱", "units": 3, "grade": 18.5},
				{"title": "درس نمایشی ۲", "units": 2, "grade": 17.0},
			},
			"balance": 0,
		},
		"professor": gin.H{
			"name": "استاد نمونه", "staffCode": "DEMO-F101",
			"department": "گروه نمایشی",
			"courses": []gin.H{
				{"title": "درس نمایشی ۱", "students": 24},
			},
		},
		"notice": "داده‌ها کاملاً ساختگی‌اند و از پایگاه داده خوانده نشده‌اند.",
	}
}

// ── RUM privacy ──

var (
	opsRumNumericSeg = regexp.MustCompile(`^\d+$`)
	opsRumUUIDSeg    = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	opsRumTokenSeg   = regexp.MustCompile(`^[A-Za-z0-9_-]{16,}$`)
	opsRumSafeSeg    = regexp.MustCompile(`^[A-Za-z0-9._~-]+$`)
)

// OpsNormalizeRumRoute strips query/fragment and replaces numeric, UUID and
// token-like path segments with :id; anything else unusual becomes :seg.
// Result is a stable route pattern with no identifiers or free text.
func OpsNormalizeRumRoute(raw string) string {
	path := strings.TrimSpace(raw)
	if i := strings.IndexAny(path, "?#"); i >= 0 {
		path = path[:i]
	}
	if path == "" {
		return "/"
	}
	parts := strings.Split(path, "/")
	for i, seg := range parts {
		switch {
		case seg == "":
		case opsRumNumericSeg.MatchString(seg), opsRumUUIDSeg.MatchString(seg),
			opsRumTokenSeg.MatchString(seg):
			parts[i] = ":id"
		case !opsRumSafeSeg.MatchString(seg):
			parts[i] = ":seg"
		}
	}
	out := strings.Join(parts, "/")
	if out == "" {
		return "/"
	}
	if len(out) > 200 {
		out = out[:200]
	}
	return out
}

// ── endpoints ──

// OpsParityAPI serves demo status/payload (gate-checked, synthetic only).
type OpsParityAPI struct{}

// RegisterOpsParity registers cluster-10 HTTP endpoints (wiring reported).
func (a *OpsParityAPI) RegisterOpsParity(r gin.IRouter) {
	r.GET("/ops/demo", a.demo)
	r.GET("/ops/proxy-trust", a.proxyTrustStatus)
}

func (a *OpsParityAPI) demo(c *gin.Context) {
	if !OpsDemoMode() {
		// Indistinguishable from "no such feature" outside demo.
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "یافت نشد."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": opsDemoPayload()})
}

// proxyTrustStatus reports only whether the layer is configured — never the
// secret, and the caller's own resolved IP (their data, for diagnostics).
func (a *OpsParityAPI) proxyTrustStatus(c *gin.Context) {
	cfg := OpsProxyConfigFromEnv()
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"enabled":             cfg.Enabled,
		"secretReady":         len(cfg.Secret) >= 32,
		"clientIp":            OpsClientIP(c),
		"forwardedForTrusted": false,
	}})
}
