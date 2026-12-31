package settings

import (
	"context"
	"net"
	"strings"
	"testing"
)

type fakeReader struct{ rows map[string]string }

func (f fakeReader) ReadAll(ctx context.Context) (map[string]string, error) { return f.rows, nil }

func TestRegistryParityShape(t *testing.T) {
	// Next SETTING_DEFS after FINAL sync + hidden Go-only aliases.
	if len(PhaseOneDefs) != 239 {
		t.Fatalf("defs = %d, want 239", len(PhaseOneDefs))
	}
	seen := map[string]bool{}
	visible, secrets, selects := 0, 0, 0
	for _, d := range PhaseOneDefs {
		if seen[d.Key] {
			t.Fatalf("duplicate key %s", d.Key)
		}
		seen[d.Key] = true
		if d.Label == "" || d.Group == "" || d.Type == "" || d.Env == "" {
			t.Fatalf("incomplete def %s: %+v", d.Key, d)
		}
		if !d.Hidden {
			visible++
		}
		if d.Type == "secret" {
			secrets++
		}
		if d.Type == "select" {
			selects++
			if len(d.Options) == 0 {
				t.Fatalf("select %s has no options", d.Key)
			}
			ok := false
			for _, o := range d.Options {
				if o.Value == d.Default {
					ok = true
				}
			}
			if !ok {
				t.Fatalf("select %s default %q not in options", d.Key, d.Default)
			}
		}
	}
	// visible defs after FINAL sync.
	if visible != 235 {
		t.Fatalf("visible = %d, want 235", visible)
	}
	if selects != 12 {
		t.Fatalf("selects = %d, want 12", selects)
	}
	if len(Groups) != 15 {
		t.Fatalf("groups = %d, want 15", len(Groups))
	}
}

func TestResolveAllSourcesAndHidden(t *testing.T) {
	t.Setenv("AFAGH_UNIVERSITY_NAME", "Env University")
	s := NewWithReader(fakeReader{rows: map[string]string{
		"UNIVERSITY_NAME":        "DB University",
		"STUDENT_CARD_DESIGNS":   "{}",
		"ENROLLMENT_WINDOW_OPEN": "false",
	}}, PhaseOneDefs)
	resolved := s.ResolveAll(context.Background())
	if len(resolved) != 235 {
		t.Fatalf("resolved = %d, want 235", len(resolved))
	}
	byKey := map[string]Resolved{}
	for _, r := range resolved {
		byKey[r.Key] = r
	}
	if r := byKey["UNIVERSITY_NAME"]; r.Source != "db" || r.Value != "DB University" || !r.HasEnv {
		t.Fatalf("UNIVERSITY_NAME = %+v", r)
	}
	if _, ok := byKey["STUDENT_CARD_DESIGNS"]; ok {
		t.Fatal("hidden def leaked into ResolveAll")
	}
	if r := byKey["SUPPORT_EMAIL"]; r.Source != "default" || r.Value != "support@example.ac.ir" {
		t.Fatalf("SUPPORT_EMAIL = %+v", r)
	}
	// envOnly: DB row must be ignored.
	s2 := NewWithReader(fakeReader{rows: map[string]string{"DATABASE_URL": "postgres://db"}}, PhaseOneDefs)
	for _, r := range s2.ResolveAll(context.Background()) {
		if r.Key == "DATABASE_URL" && r.Source == "db" {
			t.Fatal("envOnly def resolved from DB")
		}
	}
}

func TestGetUnknownAndDefaults(t *testing.T) {
	s := New(nil, PhaseOneDefs)
	if _, err := s.Get(context.Background(), "NOPE"); err == nil {
		t.Fatal("unknown key must error")
	}
	// Keys Go consumers already read but were missing from the registry.
	for key, want := range map[string]string{
		"BBB_CHECKSUM_ALGO":        "SHA256",
		"SIGNERS_TRANSCRIPT":       "مسئول ثبت نمرات | کارشناس آموزش | معاون آموزشی",
		"NOTIFY_ENABLED":           "true",
		"GRAD_THESIS_DEGREE_CODES": "MS,PHD",
		"ADD_DROP_MAX_CHANGES":     "2",
		"PREREQ_FAIL_POLICY":       "STRICT",
	} {
		got, err := s.Get(context.Background(), key)
		if err != nil || got != want {
			t.Fatalf("Get(%s) = %q, %v; want %q", key, got, err, want)
		}
	}
}

func TestNormalizeSelectFallback(t *testing.T) {
	s := New(nil, PhaseOneDefs)
	def, _ := s.Def("THESIS_QUOTA_YEAR_BASIS")
	if got := NormalizeValue(def, " BOGUS "); got != "ACADEMIC_YEAR" {
		t.Fatalf("bogus select = %q", got)
	}
	if got := NormalizeValue(def, " STUDENT_ENTRY_YEAR "); got != "STUDENT_ENTRY_YEAR" {
		t.Fatalf("valid select = %q", got)
	}
}

func TestValidateForSave(t *testing.T) {
	s := New(nil, PhaseOneDefs)
	ctx := context.Background()
	cases := []struct {
		key, value string
		wantErr    string
	}{
		{"GRAD_MIN_GPA", "abc", "باید عدد باشد"},
		{"GRAD_MIN_GPA", "12.5", ""},
		{"GRAD_MIN_GPA", "", ""},
		{"BBB_URL", "vc.example.ac.ir", "باید با http:// یا https:// شروع شود"},
		{"BBB_URL", "http://vc.example.ac.ir", "ناامن است"}, // https-only SSRF guard
		{"PUBLIC_BASE_URL", "http://localhost:8080", "ناامن است"},
		{"PUBLIC_BASE_URL", "https://uni.example.ac.ir", ""}, // link-only: no DNS
		{"SAJJAD_PORTAL_URL", "https://portal.saorg.ir", ""},
		{"TELEGRAM_API_BASE", "https://evil.example.com", "مجاز نیست"}, // preset host
		// (preset-host acceptance needs public DNS — not asserted offline)
		{"UNIVERSITY_NAME", "دانشگاه", ""},
	}
	for _, c := range cases {
		def, _ := s.Def(c.key)
		err := ValidateForSave(ctx, def, c.value)
		if c.wantErr == "" && err != nil {
			t.Fatalf("Validate(%s,%q) err = %v", c.key, c.value, err)
		}
		if c.wantErr != "" && (err == nil || !strings.Contains(err.Error(), c.wantErr)) {
			t.Fatalf("Validate(%s,%q) err = %v, want containing %q", c.key, c.value, err, c.wantErr)
		}
	}
}

func TestAssertSafeURLPrivateLiteral(t *testing.T) {
	ctx := context.Background()
	for _, raw := range []string{
		"https://127.0.0.1/admin",
		"https://10.0.0.5/",
		"https://[::1]/",
		"https://[::ffff:127.0.0.1]/",
		"https://user:pass@api.telegram.org/",
	} {
		if err := AssertSafeURL(ctx, raw, "BBB_URL", true); err == nil {
			t.Fatalf("AssertSafeURL(%q) must fail", raw)
		}
	}
	// Operator allow-list: http internal service explicitly declared.
	t.Setenv(envAllowHostsVar, "http://minio.internal")
	if err := AssertSafeURL(ctx, "http://minio.internal:9000", "BBB_URL", true); err != nil {
		// DNS for the fake host may not resolve; the scheme/host trust must
		// at least not reject it as https-only/private.
		if !strings.Contains(err.Error(), "قابل تفکیک نیست") && !strings.Contains(err.Error(), "رکورد DNS ندارد") {
			t.Fatalf("allowlisted http err = %v", err)
		}
	}
}

func TestIsPrivateIP(t *testing.T) {
	for ip, want := range map[string]bool{
		"8.8.8.8": false, "127.0.0.1": true, "192.168.1.1": true,
		"172.16.0.1": true, "172.32.0.1": false, "100.64.0.1": true,
		"169.254.1.1": true, "224.0.0.1": true, "::1": true,
		"fe80::1": true, "fd00::1": true, "2606:4700:4700::1111": false,
		"2001:db8::1": true, "64:ff9b::7f00:1": true, "::ffff:8.8.8.8": false,
	} {
		if got := IsPrivateIP(net.ParseIP(ip)); got != want {
			t.Fatalf("IsPrivateIP(%s) = %v, want %v", ip, got, want)
		}
	}
}

func TestIsThesisDegreeCode(t *testing.T) {
	for code, want := range map[string]bool{
		"MS": true, "MSC": true, "M.Sc.": true, "MA": true, "MENG": true,
		"PHD": true, "BS": false, "AD": false, "": false,
	} {
		if got := IsThesisDegreeCode(code, "MS,PHD"); got != want {
			t.Fatalf("IsThesisDegreeCode(%q) = %v, want %v", code, got, want)
		}
	}
	// Extra codes are additive only.
	if !IsThesisDegreeCode("BS", "BS") {
		t.Fatal("extra code BS must be accepted")
	}
	if !IsThesisDegreeCode("MS", "BS") {
		t.Fatal("safe set must survive extraCodes without MS")
	}
}

// Cluster A parity: the six ONLINE_EXAM_* settings read their env fallback
// with the AFAGH_ prefix (upstream settings.ts); the finalize cron secret
// stays unprefixed.
func TestOnlineExamEnvPrefix(t *testing.T) {
	want := map[string]string{
		"ONLINE_EXAM_STRICT_SEB_REQUIRED":   "AFAGH_ONLINE_EXAM_STRICT_SEB_REQUIRED",
		"ONLINE_EXAM_FORMAL_TYPES":          "AFAGH_ONLINE_EXAM_FORMAL_TYPES",
		"ONLINE_EXAM_PLANNING_TYPES":        "AFAGH_ONLINE_EXAM_PLANNING_TYPES",
		"ONLINE_EXAM_MAX_DURATION_MINUTES":  "AFAGH_ONLINE_EXAM_MAX_DURATION_MINUTES",
		"ONLINE_EXAM_TARGET_TOTAL_SCORE":    "AFAGH_ONLINE_EXAM_TARGET_TOTAL_SCORE",
		"ONLINE_EXAM_WEBCAM_RETENTION_DAYS": "AFAGH_ONLINE_EXAM_WEBCAM_RETENTION_DAYS",
		"ONLINE_EXAM_FINALIZE_CRON_SECRET":  "ONLINE_EXAM_FINALIZE_CRON_SECRET",
		"ONLINE_EXAM_DASHBOARD_SHOW":        "AFAGH_ONLINE_EXAM_DASHBOARD_SHOW",
	}
	store := New(nil, PhaseOneDefs)
	for key, env := range want {
		def, ok := store.Def(key)
		if !ok {
			t.Fatalf("missing def %s", key)
		}
		if def.Env != env {
			t.Errorf("%s env = %q, want %q", key, def.Env, env)
		}
	}
	// The prefixed env var actually feeds the setting.
	t.Setenv("AFAGH_ONLINE_EXAM_MAX_DURATION_MINUTES", "90")
	if got := store.GetNumber(context.Background(), "ONLINE_EXAM_MAX_DURATION_MINUTES", 120); got != 90 {
		t.Fatalf("GetNumber = %v, want 90 from AFAGH_ env", got)
	}
}
