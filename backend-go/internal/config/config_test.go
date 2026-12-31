package config

import (
	"strings"
	"testing"
)

// Go-only defaults: full owned prefix set, no Next upstream.
func TestLoadGoOnlyDefaults(t *testing.T) {
	t.Setenv("NODE_ENV", "development")
	t.Setenv("DATABASE_URL", "postgres://afagh:afagh@localhost:5432/afagh_db")
	t.Setenv("AFAGH_OWNED_PREFIXES", "")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(cfg.OwnedPrefixes, ","); got != GoOnlyOwnedPrefixes {
		t.Fatalf("default owned prefixes = %q", got)
	}
}

// Explicit full prefix set keeps payment/SSO/PWA prefixes owned.
func TestLoadGoOnly(t *testing.T) {
	t.Setenv("NODE_ENV", "production")
	t.Setenv("DATABASE_URL", "postgres://x")
	t.Setenv("AFAGH_OWNED_PREFIXES", GoOnlyOwnedPrefixes)
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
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

// Compose passes S3_ENDPOINT=minio + S3_PORT=9000.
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
