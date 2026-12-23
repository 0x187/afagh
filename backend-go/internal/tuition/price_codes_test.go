package tuition

import "testing"

func i64p(i int64) *int64 { return &i }

func TestShiftPriceCodeYear(t *testing.T) {
	if got := ShiftPriceCodeYear(sp("3990121"), 1390, 1393); got == nil || *got != "3993121" {
		t.Fatalf("shift = %v", got)
	}
	if got := ShiftPriceCodeYear(sp("3990121"), 1391, 1393); got == nil || *got != "3990121" {
		t.Fatalf("mismatched digit unchanged = %v", got)
	}
	if got := ShiftPriceCodeYear(sp("ABC"), 1390, 1393); got == nil || *got != "ABC" {
		t.Fatalf("non-numeric unchanged = %v", got)
	}
	if got := ShiftPriceCodeYear(nil, 1390, 1393); got != nil {
		t.Fatalf("nil = %v", got)
	}
}

func TestPickTemplateSpecificity(t *testing.T) {
	rows := []TemplateRow{
		{ID: 1, FixedPriceCode: sp("GLOBAL")},
		{ID: 2, UniversityID: i64p(1), MajorID: i64p(110), EntryYear: 1390, FixedPriceCode: sp("SPECIFIC")},
		{ID: 3, UniversityID: i64p(1), FixedPriceCode: sp("UNI")},
	}
	got := PickTemplate(rows)
	if got.FixedPriceCode == nil || *got.FixedPriceCode != "SPECIFIC" {
		t.Fatalf("pick = %+v", got)
	}
}

func TestResolvePriceCodesPure(t *testing.T) {
	template := PriceCodeTemplate{FixedPriceCode: sp("221901901")}
	tariff := []TariffCodeRow{
		{TermYear: ip(1390), UPriceCode: sp("3990121")},
		{TermYear: ip(1390), UPriceCode: sp("3990121")},
		{TermYear: ip(1390), UPriceCode: sp("1111111")},
		{TermYear: ip(1391), UPriceCode: sp("3991121")},
	}
	termCodes := map[int64]*string{10: sp("13901"), 11: sp("13911"), 12: sp("13931"), 13: nil}
	res := ResolvePriceCodesPure(template, tariff, ip(1390), termCodes, []int64{10, 11, 12, 13})
	if res.Template.InitialFixedPriceCode == nil || *res.Template.InitialFixedPriceCode != "221901901" {
		t.Fatalf("initialFixed fallback = %+v", res.Template)
	}
	if res.Template.InitialVariablePriceCode == nil || *res.Template.InitialVariablePriceCode != "3990121" {
		t.Fatalf("initialVariable vote = %+v", res.Template)
	}
	if v := res.ByTerm[10].VariablePriceCode; v == nil || *v != "3990121" {
		t.Fatalf("term10 variable = %v", v)
	}
	if v := res.ByTerm[11].VariablePriceCode; v == nil || *v != "3991121" {
		t.Fatalf("term11 variable = %v", v)
	}
	// 1393 has no tariff row: shift entry-year code digit 0 -> 3.
	if v := res.ByTerm[12].VariablePriceCode; v == nil || *v != "3993121" {
		t.Fatalf("term12 shifted = %v", v)
	}
	if v := res.ByTerm[13].VariablePriceCode; v != nil {
		t.Fatalf("unknown term variable = %v", v)
	}
	if res.ByTerm[13].FixedPriceCode == nil {
		t.Fatal("unknown term still gets template codes")
	}
}
