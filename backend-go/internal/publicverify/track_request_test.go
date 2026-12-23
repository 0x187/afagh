package publicverify

import "testing"

func TestNormalizeTrackingCode(t *testing.T) {
	if got := NormalizeTrackingCode(" cert-۱۴۰۵-٠٠١ "); got != "CERT-1405-001" {
		t.Fatalf("got %q", got)
	}
	if got := NormalizeTrackingCode(""); got != "" {
		t.Fatalf("got %q", got)
	}
}

func TestTrackingCodeShapeAndStage(t *testing.T) {
	if !IsValidTrackingCodeShape("CERT-1405-00001") {
		t.Fatal("valid code rejected")
	}
	if IsValidTrackingCodeShape("ab") || IsValidTrackingCodeShape("BAD CODE!") {
		t.Fatal("invalid code accepted")
	}
	if st := MapStatusToPublicStage("in_review"); st.Step != 3 || st.Label != "در حال بررسی" {
		t.Fatalf("stage %+v", st)
	}
	if st := MapStatusToPublicStage("WHATEVER"); st.Label != "در حال پیگیری" {
		t.Fatalf("unknown stage %+v", st)
	}
}
