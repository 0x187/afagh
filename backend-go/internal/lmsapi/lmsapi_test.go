package lmsapi

import (
	"context"
	"net/http"
	"testing"
)

type fakeSettings map[string]string

func (f fakeSettings) Get(_ context.Context, key string) (string, error) { return f[key], nil }

func TestProvidedTokenHeaderOnly(t *testing.T) {
	h := http.Header{}
	h.Set("Authorization", "Bearer abc")
	if got := ProvidedToken(h); got != "abc" {
		t.Fatalf("bearer: %q", got)
	}
	h.Set("Authorization", "Basic abc")
	h.Set("x-lms-token", "xyz")
	if got := ProvidedToken(h); got != "" {
		t.Fatalf("non-bearer must not fall back: %q", got)
	}
	h.Del("Authorization")
	if got := ProvidedToken(h); got != "xyz" {
		t.Fatalf("x-lms-token: %q", got)
	}
}

func TestTokenBindings(t *testing.T) {
	got := TokenBindings("tokA:AFAGH, tok:with:colons:ZARINE\n# comment\nbad\n:XX")
	if len(got) != 2 || got[0].ref != "AFAGH" || got[1].token != "tok:with:colons" || got[1].ref != "ZARINE" {
		t.Fatalf("bindings: %+v", got)
	}
}

func TestPagingClamp(t *testing.T) {
	if l, o := Paging("", ""); l != 500 || o != 0 {
		t.Fatalf("default %d %d", l, o)
	}
	if l, o := Paging("9999", "-5"); l != 500 || o != 0 {
		t.Fatalf("clamp %d %d", l, o)
	}
	if l, o := Paging("0", "10"); l != 1 || o != 10 {
		t.Fatalf("floor %d %d", l, o)
	}
}

func TestAuthenticateDisabledAndUnauthorized(t *testing.T) {
	s := &Service{Settings: fakeSettings{}}
	h := http.Header{}
	h.Set("x-lms-token", "whatever")
	_, deny := s.Authenticate(context.Background(), h, "1.2.3.4")
	if deny == nil || deny.Status != 503 || deny.Error != "disabled" {
		t.Fatalf("disabled: %+v", deny)
	}
	s.Settings = fakeSettings{"MOODLE_PULL_TOKEN": "secret-token"}
	_, deny = s.Authenticate(context.Background(), h, "1.2.3.4")
	if deny == nil || deny.Status != 401 {
		t.Fatalf("unauthorized: %+v", deny)
	}
	// Correct legacy token but no DB → cannot resolve tenant → fail-closed.
	h.Set("x-lms-token", "secret-token")
	_, deny = s.Authenticate(context.Background(), h, "1.2.3.4")
	if deny == nil || deny.Error != "tenant_scope_required" {
		t.Fatalf("fail-closed: %+v", deny)
	}
}

func TestUniMismatch(t *testing.T) {
	scope := &Scope{UniversityID: 3, UniversityCode: "AFAGH"}
	if UniMismatch("", scope) != nil || UniMismatch("afagh", scope) != nil || UniMismatch("3", scope) != nil {
		t.Fatal("matching uni must pass")
	}
	if d := UniMismatch("ZARINE", scope); d == nil || d.Status != 403 {
		t.Fatalf("mismatch: %+v", d)
	}
}

func TestMoodleUnconfigured(t *testing.T) {
	s := &Service{Settings: fakeSettings{}}
	st := s.TestMoodleConnection(context.Background())
	if st.Configured || st.Error == "" {
		t.Fatalf("unconfigured must report missing config: %+v", st)
	}
}
