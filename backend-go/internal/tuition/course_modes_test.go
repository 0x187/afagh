package tuition

import "testing"

func TestTuitionAppliesForMode(t *testing.T) {
	zero, one := 0.0, 1.0
	rows := []CourseModeRow{
		{Code: "DAILY", AppliesTuition: &zero},
		{Code: "شبانه", AppliesTuition: &one},
	}
	str := func(s string) *string { return &s }
	if TuitionAppliesForMode(str("DAILY"), rows) {
		t.Fatal("DAILY exempt expected")
	}
	if TuitionAppliesForMode(str(" daily "), rows) {
		t.Fatal("trim/lowercase match expected exempt")
	}
	if !TuitionAppliesForMode(str("شبانه"), rows) {
		t.Fatal("applies=1 expected tuition")
	}
	if !TuitionAppliesForMode(str("UNKNOWN"), rows) {
		t.Fatal("unknown mode fail-closed to applies")
	}
	if !TuitionAppliesForMode(nil, rows) || !TuitionAppliesForMode(str(""), rows) {
		t.Fatal("blank mode applies")
	}
	if !TuitionAppliesForMode(str("DAILY"), nil) {
		t.Fatal("empty table applies")
	}
}
