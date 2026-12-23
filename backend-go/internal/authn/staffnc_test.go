package authn

import (
	"context"
	"testing"
)

// Fake identifiers only — never real mapping values in tests.
func TestStaffNCLegacyFallbackFlag(t *testing.T) {
	for _, v := range []string{"", "1", "true", "yes"} {
		t.Setenv("AFAGH_STAFF_NC_LEGACY_FALLBACK", v)
		if !staffNCLegacyFallbackEnabled() {
			t.Fatalf("%q must keep fallback on", v)
		}
	}
	for _, v := range []string{"0", "false", "no", "off", " OFF "} {
		t.Setenv("AFAGH_STAFF_NC_LEGACY_FALLBACK", v)
		if staffNCLegacyFallbackEnabled() {
			t.Fatalf("%q must disable fallback", v)
		}
	}
}

// With no DB pool and fallback off, expansion is empty (DB-only mode);
// with fallback on it consults the legacy map (unknown fake code → empty).
func TestLinkedStaffCodesNoPool(t *testing.T) {
	s := &Service{}
	t.Setenv("AFAGH_STAFF_NC_LEGACY_FALLBACK", "0")
	if got := s.linkedStaffCodes(context.Background(), "FAKE-CODE-1"); len(got) != 0 {
		t.Fatalf("fallback off + no DB must be empty, got %v", got)
	}
	t.Setenv("AFAGH_STAFF_NC_LEGACY_FALLBACK", "1")
	if got := s.linkedStaffCodes(context.Background(), "FAKE-CODE-1"); len(got) != 0 {
		t.Fatalf("unknown fake code must expand to nothing, got %v", got)
	}
	if _, known := s.staffNationalCodes(context.Background(), []string{"FAKE-CODE-1"}); len(known) != 0 {
		t.Fatal("no pool → nothing known")
	}
	if codes, known := s.codesForNationalCodes(context.Background(), []string{"0000000000"}); len(codes) != 0 || len(known) != 0 {
		t.Fatal("no pool → no codes")
	}
}
