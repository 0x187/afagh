package student

import "testing"

func TestCancelableRequestStatuses(t *testing.T) {
	for _, s := range []string{"SUBMITTED", "IN_REVIEW", "RETURNED"} {
		if !IsCancelableRequestStatus(s) {
			t.Errorf("%s must be cancelable", s)
		}
	}
	for _, s := range []string{"APPROVED", "REJECTED", "CANCELLED", "EXPIRED", "READY_TO_PRINT", "DRAFT", ""} {
		if IsCancelableRequestStatus(s) {
			t.Errorf("%s must not be cancelable", s)
		}
	}
}

func TestFinanceStatementTTLMinutes(t *testing.T) {
	if ttl, err := FinanceStatementTTLMinutes(10080); err != nil || ttl != 10080 {
		t.Fatalf("default ttl = %d, %v", ttl, err)
	}
	if ttl, err := FinanceStatementTTLMinutes(99999999); err != nil || ttl != 525600 {
		t.Fatalf("capped ttl = %d, %v", ttl, err)
	}
	for _, bad := range []float64{0, -5} {
		if _, err := FinanceStatementTTLMinutes(bad); err == nil {
			t.Fatalf("ttl %v must be rejected", bad)
		}
	}
}

func TestCertificateCodeOf(t *testing.T) {
	col := "CERT-1405-00042"
	if got := certificateCodeOf(&col, map[string]any{"certificateNumber": "X"}, "REQ-1"); got != col {
		t.Fatalf("column wins: %q", got)
	}
	if got := certificateCodeOf(nil, map[string]any{"certificateNumber": "CERT-FORM"}, "REQ-1"); got != "CERT-FORM" {
		t.Fatalf("form fallback: %q", got)
	}
	empty := "  "
	if got := certificateCodeOf(&empty, nil, "REQ-1405-00007"); got != "REQ-1405-00007" {
		t.Fatalf("tracking fallback: %q", got)
	}
}

func TestInt64FromAny(t *testing.T) {
	if int64FromAny(float64(42)) != 42 || int64FromAny("7") != 7 || int64FromAny(nil) != 0 {
		t.Fatal("int64FromAny mismatch")
	}
}
