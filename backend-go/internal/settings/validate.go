// Save-time validation — port of saveSettingsAction (settings-actions.ts)
// and the SSRF guard it applies to URL settings (ssrf-guard.ts).
package settings

import (
	"context"
	"fmt"
	"math"
	"net"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// NormalizeValue mirrors saveSettings/saveSettingsWithAudit normalization:
// trim, and a select value outside its options falls back to the default.
func NormalizeValue(def Def, raw string) string {
	value := strings.TrimSpace(raw)
	if def.Type == "select" && len(def.Options) > 0 {
		for _, o := range def.Options {
			if o.Value == value {
				return value
			}
		}
		return def.Default
	}
	return value
}

var (
	httpSchemeRe = regexp.MustCompile(`(?i)^https?://`)
	urlKeyRe     = regexp.MustCompile(`(?i)(_BASE_URL|_URL|WEBHOOK)$`)
)

// ValidateForSave mirrors the per-key checks in saveSettingsAction.
// The caller handles the secret-mask no-op and envOnly/unknown skipping.
func ValidateForSave(ctx context.Context, def Def, raw string) error {
	v := strings.TrimSpace(raw)
	if def.Type == "url" && v != "" && !httpSchemeRe.MatchString(v) {
		return fmt.Errorf("نشانی «%s» باید با http:// یا https:// شروع شود.", def.Label)
	}
	if (def.Type == "url" || urlKeyRe.MatchString(def.Key)) && v != "" {
		if err := AssertSafeURL(ctx, v, def.Key, !linkOnlyKeys[def.Key]); err != nil {
			return fmt.Errorf("نشانی «%s» ناامن است: %s", def.Label, err.Error())
		}
	}
	if def.Type == "number" && v != "" {
		n, err := strconv.ParseFloat(v, 64)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return fmt.Errorf("مقدار «%s» باید عدد باشد.", def.Label)
		}
	}
	return nil
}

// ── SSRF guard (ssrf-guard.ts) ──

// presetHosts: known default hosts per setting key (empty = syntax/DNS only).
var presetHosts = map[string][]string{
	"TELEGRAM_API_BASE":    {"api.telegram.org"},
	"BALE_API_BASE":        {"tapi.bale.ai"},
	"EITAA_API_BASE":       {"eitaayar.ir"},
	"SOROUSH_API_BASE":     {"api.splus.ir"},
	"IGAP_API_BASE":        {"igap.ai"},
	"SAJJAD_BASE_URL":      {"saorg.ir"},
	"IRANDOC_BASE_URL":     {},
	"KYC_BASE_URL":         {},
	"SHAPARAK_BASE_URL":    {},
	"SMS_BASE_URL":         {},
	"BBB_URL":              {},
	"MOODLE_URL":           {},
	"WORKFLOW_WEBHOOK_URL": {},
	"PAY_CALLBACK_URL":     {},
}

// linkOnlyKeys are never fetched by the server — no DNS check.
var linkOnlyKeys = map[string]bool{
	"PUBLIC_BASE_URL":   true,
	"PAY_CALLBACK_URL":  true,
	"SAJJAD_PORTAL_URL": true,
}

const envAllowHostsVar = "AFAGH_SSRF_ALLOW_HOSTS"

func envAllowedHosts() []string {
	raw := os.Getenv(envAllowHostsVar)
	if raw == "" {
		return nil
	}
	var out []string
	for _, s := range strings.Split(raw, ",") {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func hostAllowed(hostname string, allowed []string) bool {
	h := strings.ToLower(hostname)
	for _, a := range allowed {
		x := strings.TrimPrefix(strings.ToLower(a), ".")
		if h == x || strings.HasSuffix(h, "."+x) {
			return true
		}
	}
	return false
}

// AssertSafeURL mirrors assertSafeUrl(raw, {settingKey, dnsCheck}):
// https-only (http only for operator-allowlisted hosts declared with an
// explicit http:// prefix in AFAGH_SSRF_ALLOW_HOSTS), no userinfo, preset
// host allow-list, and DNS must resolve only to public addresses.
func AssertSafeURL(ctx context.Context, raw, settingKey string, dnsCheck bool) error {
	probe, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || probe.Host == "" {
		return fmt.Errorf("نشانی معتبر نیست.")
	}
	envHosts := envAllowedHosts()
	var httpsHosts, httpHosts []string
	for _, e := range envHosts {
		if strings.HasPrefix(strings.ToLower(e), "http://") {
			httpHosts = append(httpHosts, e[len("http://"):])
		} else {
			httpsHosts = append(httpsHosts, e)
		}
		// stripHttpPrefix in Next: every entry also counts for https trust.
		httpsHosts = append(httpsHosts, strings.TrimPrefix(strings.ToLower(e), "http://"))
	}
	trusted := (probe.Scheme == "https" && hostAllowed(probe.Hostname(), httpsHosts)) ||
		(probe.Scheme == "http" && hostAllowed(probe.Hostname(), httpHosts))
	if !trusted && probe.Scheme != "https" {
		return fmt.Errorf("نشانی باید با https:// شروع شود.")
	}
	if probe.User != nil {
		return fmt.Errorf("نشانی نباید نام‌کاربری/رمز داشته باشد.")
	}
	if probe.Hostname() == "" {
		return fmt.Errorf("میزبان نشانی نامشخص است.")
	}
	if allowed, ok := presetHosts[settingKey]; ok && !trusted && len(allowed) > 0 &&
		!hostAllowed(probe.Hostname(), allowed) {
		return fmt.Errorf("میزبان «%s» برای این سرویس مجاز نیست.", probe.Hostname())
	}
	if !dnsCheck {
		return nil
	}
	hostname := probe.Hostname()
	var addrs []net.IP
	if ip := net.ParseIP(hostname); ip != nil {
		addrs = []net.IP{ip}
	} else {
		rctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		ips, err := net.DefaultResolver.LookupIP(rctx, "ip", hostname)
		if err != nil {
			return fmt.Errorf("میزبان «%s» قابل تفکیک نیست.", hostname)
		}
		addrs = ips
	}
	if len(addrs) == 0 {
		return fmt.Errorf("میزبان «%s» رکورد DNS ندارد.", hostname)
	}
	for _, ip := range addrs {
		if !trusted && IsPrivateIP(ip) {
			return fmt.Errorf("میزبان «%s» به نشانی داخلی تفکیک می‌شود و مجاز نیست.", hostname)
		}
	}
	return nil
}

// IsPrivateIP mirrors isPrivateIP: only globally routable addresses pass.
func IsPrivateIP(ip net.IP) bool {
	if v4 := ip.To4(); v4 != nil {
		return isPrivateIPv4(v4)
	}
	v6 := ip.To16()
	if v6 == nil {
		return true
	}
	// Embedded IPv4 (mapped/compatible/NAT64) is handled by To4 for mapped;
	// compatible ::a.b.c.d and NAT64 64:ff9b::a.b.c.d need explicit unwrap.
	if isZero(v6[:6]) || (v6[0] == 0x00 && v6[1] == 0x64 && v6[2] == 0xff && v6[3] == 0x9b && isZero(v6[4:12])) {
		return isPrivateIPv4(net.IPv4(v6[12], v6[13], v6[14], v6[15]))
	}
	// Only Global Unicast (2000::/3) can be a public destination.
	if v6[0]&0xe0 != 0x20 {
		return true
	}
	if v6[0] == 0x20 && v6[1] == 0x01 && v6[2] == 0x0d && v6[3] == 0xb8 {
		return true // documentation
	}
	if v6[0] == 0x20 && v6[1] == 0x01 && v6[2] <= 0x01 {
		return true // special-purpose / Teredo (Next: words[1] <= 0x01ff)
	}
	if v6[0] == 0x20 && v6[1] == 0x02 {
		return true // 6to4 embeds an IPv4 destination
	}
	return false
}

func isZero(b []byte) bool {
	for _, x := range b {
		if x != 0 {
			return false
		}
	}
	return true
}

func isPrivateIPv4(ip net.IP) bool {
	a, b, c := int(ip[0]), int(ip[1]), int(ip[2])
	switch {
	case a == 10, a == 127, a == 0:
		return true
	case a == 172 && b >= 16 && b <= 31:
		return true
	case a == 192 && b == 168:
		return true
	case a == 169 && b == 254:
		return true
	case a == 100 && b >= 64 && b <= 127:
		return true
	case a == 192 && b == 0:
		return true
	case a == 192 && b == 2 && c == 0:
		return true
	case a == 192 && b == 88 && c == 99:
		return true
	case a == 198 && (b == 18 || b == 19):
		return true
	case a == 198 && b == 51 && c == 100:
		return true
	case a == 203 && b == 0 && c == 113:
		return true
	case a >= 224:
		return true
	}
	return false
}

// ── thesis degree codes (isThesisDegreeCode in settings.ts) ──

var thesisDegreeCodes = map[string]bool{
	"MS": true, "MSC": true, "MA": true, "MENG": true, "PHD": true,
}

var degreeCodeStrip = regexp.MustCompile(`[\s.\-_]+`)

// NormalizeDegreeCode: trim + upper + strip space/dot/dash (`M.Sc.` → `MSC`).
func NormalizeDegreeCode(code string) string {
	return degreeCodeStrip.ReplaceAllString(strings.ToUpper(strings.TrimSpace(code)), "")
}

// IsThesisDegreeCode reports whether the degree requires a thesis /
// Irandoc check. extraCodes (GRAD_THESIS_DEGREE_CODES) is additive only —
// it can never remove the safe MS/MSC/MA/MENG/PHD set.
func IsThesisDegreeCode(code, extraCodes string) bool {
	norm := NormalizeDegreeCode(code)
	if norm == "" {
		return false
	}
	if thesisDegreeCodes[norm] {
		return true
	}
	for _, c := range regexp.MustCompile(`[,،|\s]+`).Split(extraCodes, -1) {
		if n := NormalizeDegreeCode(c); n != "" && n == norm {
			return true
		}
	}
	return false
}
