package authn

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
)

func TestGovSsoConfigFromEnv(t *testing.T) {
	full := map[string]string{
		"AFAGH_GOV_SSO_AUTH_URL":      "https://idp.example.ir/authorize",
		"AFAGH_GOV_SSO_TOKEN_URL":     "https://idp.example.ir/token",
		"AFAGH_GOV_SSO_CLIENT_ID":     "fake-client",
		"AFAGH_GOV_SSO_CLIENT_SECRET": "fake-secret-0123456789",
		"AFAGH_GOV_SSO_REDIRECT_URI":  "https://afagh.example.ir/api/auth/gov-sso/callback",
	}
	get := func(m map[string]string) func(string) string {
		return func(k string) string { return m[k] }
	}
	cfg := govSsoConfigFromEnv(get(full))
	if cfg == nil || cfg.scope != "openid" {
		t.Fatalf("full config must parse with default scope: %+v", cfg)
	}
	if u := cfg.authorizeURL("STATE", "CHALLENGE"); !strings.Contains(u, "response_type=code") ||
		!strings.Contains(u, "state=STATE") || !strings.Contains(u, "client_id=fake-client") {
		t.Fatalf("authorize url wrong: %s", u)
	}
	for _, drop := range []string{"AFAGH_GOV_SSO_AUTH_URL", "AFAGH_GOV_SSO_CLIENT_ID", "AFAGH_GOV_SSO_REDIRECT_URI"} {
		m := map[string]string{}
		for k, v := range full {
			if k != drop {
				m[k] = v
			}
		}
		if govSsoConfigFromEnv(get(m)) != nil {
			t.Fatalf("missing %s must be unconfigured", drop)
		}
	}
	short := map[string]string{}
	for k, v := range full {
		short[k] = v
	}
	short["AFAGH_GOV_SSO_CLIENT_SECRET"] = "short"
	if govSsoConfigFromEnv(get(short)) != nil {
		t.Fatal("short secret must be unconfigured")
	}
}

func TestGovNationalCodeExtraction(t *testing.T) {
	if nc, ok := extractGovNationalCode(map[string]any{"national_code": "۰۰۱۲۳۴۵۶۷۸"}); !ok || nc != "0012345678" {
		t.Fatalf("persian digits: %q %v", nc, ok)
	}
	if _, ok := extractGovNationalCode(map[string]any{"national_code": "123"}); ok {
		t.Fatal("short code must not extract")
	}
	payload, _ := json.Marshal(map[string]any{"nationalId": "0012345678", "aud": "fake-client"})
	header, _ := json.Marshal(map[string]any{"alg": "HS256", "typ": "JWT"})
	signing := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, []byte("fake-secret-0123456789"))
	mac.Write([]byte(signing))
	jwt := signing + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	cfg := &govSsoConfig{clientID: "fake-client", clientSecret: "fake-secret-0123456789"}
	if nc, ok := identityFromTokenResponse(context.Background(), cfg, map[string]any{"id_token": jwt}); !ok || nc != "0012345678" {
		t.Fatalf("signed id_token claim: %q %v", nc, ok)
	}
	if _, ok := identityFromTokenResponse(context.Background(), cfg, map[string]any{"id_token": signing + ".y"}); ok {
		t.Fatal("unsigned id_token must be rejected")
	}
	if _, ok := identityFromTokenResponse(context.Background(), cfg, map[string]any{"access_token": "x"}); ok {
		t.Fatal("no identity must fail")
	}
}

func TestSafeNextPath(t *testing.T) {
	cases := map[string]string{
		"/professor": "/professor", "": "/", "https://evil.example": "/",
		"//evil.example": "/", "/\\evil": "/", "/a\r\nb": "/",
	}
	for in, want := range cases {
		if got := safeNextPath(in); got != want {
			t.Fatalf("safeNextPath(%q)=%q want %q", in, got, want)
		}
	}
}
