package edu

import (
	"testing"

	"backend-go/internal/session"
)

func TestResolveMinistryStatus(t *testing.T) {
	cases := []struct {
		base, key, reason string
		enabled           bool
	}{
		{"", "", "DISABLED_MISSING_CONFIG", false},
		{"  ", "k", "DISABLED_MISSING_BASE", false},
		{"https://x", " ", "DISABLED_MISSING_KEY", false},
		{"https://x", "k", "READY", true},
	}
	for _, tc := range cases {
		st := ResolveMinistryStatus(tc.base, tc.key)
		if st.Reason != tc.reason || st.Enabled != tc.enabled {
			t.Fatalf("base=%q key=%q: got %+v", tc.base, tc.key, st)
		}
		if st.Label == "" || st.ReasonLabel == "" {
			t.Fatalf("labels must be set: %+v", st)
		}
	}
}

func TestNormalizeAuditLimit(t *testing.T) {
	for in, want := range map[string]int{"": 50, "0": 50, "-3": 50, "5": 10, "20": 20, "999": 200, "abc": 50} {
		if got := NormalizeAuditLimit(in); got != want {
			t.Fatalf("limit %q: got %d want %d", in, got, want)
		}
	}
}

func TestPrintIssuerOf(t *testing.T) {
	if got := PrintIssuerOf(nil); got != nil {
		t.Fatalf("nil user: %+v", got)
	}
	got := PrintIssuerOf(&session.User{Name: "الف", Roles: []string{"STUDENT", "EDU_EXPERT"}})
	if got.Name != "الف" || got.Role != "کارشناس آموزش" {
		t.Fatalf("issuer: %+v", got)
	}
	got = PrintIssuerOf(&session.User{Name: "ب", Roles: []string{"STUDENT"}})
	if got.Role != "کارتابل سامانه" {
		t.Fatalf("fallback role: %+v", got)
	}
	got = PrintIssuerOf(&session.User{Name: "ج", Roles: []string{"CUSTOM_ROLE"}})
	if got.Role != "CUSTOM_ROLE" {
		t.Fatalf("unknown role fallback: %+v", got)
	}
}

func TestDegreeDocxFileName(t *testing.T) {
	if got := DegreeDocxFileName("AF 2026/1", 7, "GRAD_DIPLOMA", false); got != "AF-2026-1.docx" {
		t.Fatalf("serial sanitize: %s", got)
	}
	if got := DegreeDocxFileName("", 7, "GRAD_DIPLOMA", false); got != "degree-7.docx" {
		t.Fatalf("empty serial: %s", got)
	}
	if got := DegreeDocxFileName("AF-1", 7, "GRAD_TEMP", true); got != "sample-GRAD_TEMP.docx" {
		t.Fatalf("sample: %s", got)
	}
	if DegreeTypeLabel("TEMPORARY") != "گواهینامهٔ موقت پایان تحصیلات" || DegreeTypeLabel("X") != "X" {
		t.Fatal("degree labels")
	}
}
