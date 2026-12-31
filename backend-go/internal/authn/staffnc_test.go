package authn

import (
	"context"
	"testing"
)

// Fake identifiers only — never real mapping values in tests.
func TestStaffNCLegacyFileAbsent(t *testing.T) {
	// No AFAGH_STAFF_NC_MAP_PATH in tests: legacy expansion is empty.
	if _, ok := legacyNcForCode("FAKE-CODE-1"); ok {
		t.Fatal("no legacy file → no mapping")
	}
}

// With no DB pool and fallback off, expansion is empty (DB-only mode);
// with fallback on it consults the legacy map (unknown fake code → empty).
func TestLinkedStaffCodesNoPool(t *testing.T) {
	s := &Service{}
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
