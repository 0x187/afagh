package config

import (
	"strings"
	"testing"
)

// Strangler defaults must stay until parity is proven: Next upstream set,
// only /api/v2 + /app owned.
func TestLoadStranglerDefaults(t *testing.T) {
	t.Setenv("NODE_ENV", "development")
	t.Setenv("DATABASE_URL", "postgres://x")
	// Ensure the vars under test are unset, not inherited.
	t.Setenv("AFAGH_NEXT_UPSTREAM", "http://127.0.0.1:8080")
	t.Setenv("AFAGH_OWNED_PREFIXES", "")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.NextUpstream == "" {
		t.Fatal("default must keep the Next upstream (strangler)")
	}
	if got := strings.Join(cfg.OwnedPrefixes, ","); got != "/api/v2,/app" {
		t.Fatalf("default owned prefixes = %q", got)
	}
}

// The documented Go-only switch: explicit empty upstream + full prefixes.
func TestLoadGoOnly(t *testing.T) {
	t.Setenv("NODE_ENV", "production")
	t.Setenv("DATABASE_URL", "postgres://x")
	t.Setenv("AFAGH_NEXT_UPSTREAM", "")
	t.Setenv("AFAGH_OWNED_PREFIXES", GoOnlyOwnedPrefixes)
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.NextUpstream != "" {
		t.Fatalf("explicit empty upstream must stay empty, got %q", cfg.NextUpstream)
	}
	for _, want := range []string{"/api/v2", "/app", "/api/payment", "/api/auth/gov-sso", "/sw.js", "/manifest.webmanifest"} {
		found := false
		for _, p := range cfg.OwnedPrefixes {
			if p == want {
				found = true
			}
		}
		if !found {
			t.Fatalf("go-only prefixes missing %s: %v", want, cfg.OwnedPrefixes)
		}
	}
}

func TestLoadRejectsBadPrefix(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://x")
	t.Setenv("AFAGH_OWNED_PREFIXES", "api/v2")
	if _, err := Load(); err == nil {
		t.Fatal("prefix without leading slash must fail")
	}
}

// Compose passes S3_ENDPOINT=minio + S3_PORT=9000 (Next contract).
func TestS3EndpointJoin(t *testing.T) {
	cases := []struct{ ep, port, want string }{
		{"minio", "9000", "minio:9000"},
		{"minio:9000", "9000", "minio:9000"},
		{"https://s3.example.ir", "443", "https://s3.example.ir:443"},
		{"https://s3.example.ir:8443", "443", "https://s3.example.ir:8443"},
		{"minio", "", "minio"},
		{"", "9000", ""},
	}
	for _, tc := range cases {
		t.Setenv("S3_ENDPOINT", tc.ep)
		t.Setenv("S3_PORT", tc.port)
		if got := s3EndpointFromEnv(); got != tc.want {
			t.Fatalf("s3EndpointFromEnv(%q,%q) = %q, want %q", tc.ep, tc.port, got, tc.want)
		}
	}
}
