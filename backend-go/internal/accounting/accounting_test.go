package accounting

import (
	"testing"

	"backend-go/internal/finance"
)

// The default chart/rules must cover exactly the canonical 20 ledger types.
func TestDefaultRulesCoverCanonicalTypes(t *testing.T) {
	if len(DefaultChart) != 17 {
		t.Fatalf("chart size = %d, want 17", len(DefaultChart))
	}
	if len(DefaultRules) != 20 {
		t.Fatalf("rules size = %d, want 20", len(DefaultRules))
	}
	canonical := map[string]bool{}
	for _, group := range [][]string{finance.DebtLedgerTypes, finance.PaidLedgerTypes, finance.DiscountLedgerTypes} {
		for _, typ := range group {
			if canonical[typ] {
				t.Fatalf("duplicate canonical type %s", typ)
			}
			canonical[typ] = true
		}
	}
	if len(canonical) != 20 {
		t.Fatalf("canonical types = %d, want 20", len(canonical))
	}
	chartCodes := map[string]bool{}
	for _, a := range DefaultChart {
		chartCodes[a.Code] = true
	}
	for _, r := range DefaultRules {
		if !canonical[r.EventKey] {
			t.Errorf("rule %s is not a canonical ledger type", r.EventKey)
		}
		if !chartCodes[r.DebitAccountCode] || !chartCodes[r.CreditAccountCode] {
			t.Errorf("rule %s references account outside default chart", r.EventKey)
		}
		if r.DebitAccountCode == r.CreditAccountCode {
			t.Errorf("rule %s debit == credit", r.EventKey)
		}
		delete(canonical, r.EventKey)
	}
	if len(canonical) != 0 {
		t.Fatalf("canonical types without a default rule: %v", canonical)
	}
}

func TestLedgerSidesFallbackAndSwap(t *testing.T) {
	cases := []struct {
		typ      string
		negative bool
		dr, cr   string
		ok       bool
	}{
		{"TUITION_FIXED", false, "1101", "4001", true},
		{"CHARGE", true, "4001", "1101", true}, // reversal swaps sides
		{"TUITION_BATES_FIXED", false, "4101", "1101", true},
		{"DISCOUNT_VARIABLE", true, "1101", "4101", true},
		{"PAYMENT", false, "1002", "1101", true},
		{"PAYMENT", true, "1101", "1002", true},
		{"POS_REFUND", false, "1101", "4001", true}, // debt-group fallback (rule overrides to 1002)
		{"SPONSORSHIP", false, "1002", "1101", true},
		{"UNKNOWN_TYPE", false, "", "", false},
		{"", false, "", "", false},
	}
	for _, c := range cases {
		dr, cr, ok := LedgerSides(c.typ, nil, c.negative)
		if dr != c.dr || cr != c.cr || ok != c.ok {
			t.Errorf("LedgerSides(%q,%v) = %q/%q/%v, want %q/%q/%v", c.typ, c.negative, dr, cr, ok, c.dr, c.cr, c.ok)
		}
	}
	// An explicit rule wins over the group fallback (SPONSORSHIP → 4003).
	rule := &PostingRule{EventKey: "SPONSORSHIP", DebitAccountCode: "1002", CreditAccountCode: "4003"}
	dr, cr, ok := LedgerSides("SPONSORSHIP", rule, false)
	if !ok || dr != "1002" || cr != "4003" {
		t.Errorf("rule override = %q/%q/%v", dr, cr, ok)
	}
	dr, cr, _ = LedgerSides("SPONSORSHIP", rule, true)
	if dr != "4003" || cr != "1002" {
		t.Errorf("rule override swapped = %q/%q", dr, cr)
	}
}

func TestNormalizeLines(t *testing.T) {
	lines, td, tc, bad := NormalizeLines([]PostLine{
		{AccountCode: "1101", Debit: 1500},
		{AccountCode: "4001", Credit: 1500},
	})
	if bad != nil || td != 1500 || tc != 1500 || len(lines) != 2 {
		t.Fatalf("balanced lines rejected: %+v", bad)
	}
	if _, _, _, bad := NormalizeLines([]PostLine{{AccountCode: "1101", Debit: 1}}); bad == nil || bad.Code != "INVALID" {
		t.Fatal("single line must be INVALID")
	}
	if _, _, _, bad := NormalizeLines([]PostLine{
		{AccountCode: "1101", Debit: 100, Credit: 100},
		{AccountCode: "4001", Credit: 100},
	}); bad == nil || bad.Code != "INVALID" {
		t.Fatal("both-sides line must be INVALID")
	}
	if _, _, _, bad := NormalizeLines([]PostLine{
		{AccountCode: "1101", Debit: 0},
		{AccountCode: "4001", Credit: 100},
	}); bad == nil || bad.Code != "INVALID" {
		t.Fatal("zero line must be INVALID")
	}
	if _, _, _, bad := NormalizeLines([]PostLine{
		{AccountCode: "1101", Debit: -5},
		{AccountCode: "4001", Credit: 100},
	}); bad == nil || bad.Code != "INVALID" {
		t.Fatal("negative line must be INVALID")
	}
	_, _, _, bad = NormalizeLines([]PostLine{
		{AccountCode: "1101", Debit: 200},
		{AccountCode: "4001", Credit: 100},
	})
	if bad == nil || bad.Code != "UNBALANCED" {
		t.Fatalf("unbalanced must be UNBALANCED, got %+v", bad)
	}
}

func TestNormalizeISODate(t *testing.T) {
	if got := NormalizeISODate("2026-02-28"); got != "2026-02-28" {
		t.Errorf("valid date = %q", got)
	}
	if got := NormalizeISODate("2026-02-31"); got != "" {
		t.Errorf("Feb 31 must be rejected, got %q", got)
	}
	if got := NormalizeISODate("2026-13-01"); got != "" {
		t.Errorf("month 13 must be rejected, got %q", got)
	}
	if got := MonthTitleOf("2026-12-23 10:00:00"); got != "2026-12" {
		t.Errorf("month title = %q", got)
	}
}

func TestFaMoney(t *testing.T) {
	if got := FaMoney(1250000); got != "۱٬۲۵۰٬۰۰۰" {
		t.Errorf("FaMoney = %q", got)
	}
	if got := FaMoney(0); got != "۰" {
		t.Errorf("FaMoney(0) = %q", got)
	}
}
