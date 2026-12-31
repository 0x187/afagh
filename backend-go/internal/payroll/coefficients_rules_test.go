package payroll

import (
	"math"
	"testing"
)

func TestValidateCoefficientInput(t *testing.T) {
	if name, err := ValidateCoefficientInput("  ضریب درس عملی ", 1.25); err != nil || name != "ضریب درس عملی" {
		t.Fatalf("valid coefficient rejected: %q %v", name, err)
	}
	for _, tc := range []struct {
		name string
		mult float64
	}{
		{"", 1}, {"   ", 1}, {"x", -0.01}, {"x", 10}, {"x", math.NaN()},
	} {
		if _, err := ValidateCoefficientInput(tc.name, tc.mult); err == nil {
			t.Fatalf("invalid coefficient accepted: %+v", tc)
		}
	}
	if _, err := ValidateCoefficientInput("x", 9.99); err != nil {
		t.Fatalf("boundary 9.99 rejected: %v", err)
	}
	if _, err := ValidateCoefficientInput("x", 0); err != nil {
		t.Fatalf("boundary 0 rejected: %v", err)
	}
}

func TestValidateCalculationRule(t *testing.T) {
	expr := "UN * RT * CF"
	in := CalculationRuleInput{Title: "  قانون تست ", Expression: &expr}
	if err := ValidateCalculationRule(&in); err != nil {
		t.Fatalf("valid rule rejected: %v", err)
	}
	if in.Title != "قانون تست" || *in.ClassMode != "ANY" || *in.IsActive != 1 {
		t.Fatalf("normalization wrong: %+v", in)
	}
	empty := "  "
	in2 := CalculationRuleInput{Title: "x", OfferingType: &empty}
	if err := ValidateCalculationRule(&in2); err != nil || in2.OfferingType != nil {
		t.Fatalf("empty string must become NULL: %+v %v", in2, err)
	}
	min, max := 50, 10
	bad := CalculationRuleInput{Title: "x", MinStudents: &min, MaxStudents: &max}
	if err := ValidateCalculationRule(&bad); err == nil {
		t.Fatal("min>max window accepted")
	}
	badExpr := "UN ** RT"
	bad2 := CalculationRuleInput{Title: "x", Expression: &badExpr}
	if err := ValidateCalculationRule(&bad2); err == nil {
		t.Fatal("invalid formula accepted")
	}
	mode := "SOMETIMES"
	bad3 := CalculationRuleInput{Title: "x", ClassMode: &mode}
	if err := ValidateCalculationRule(&bad3); err == nil {
		t.Fatal("invalid classMode accepted")
	}
	rep := 21
	bad4 := CalculationRuleInput{Title: "x", RepeatNumber: &rep}
	if err := ValidateCalculationRule(&bad4); err == nil {
		t.Fatal("repeatNumber 21 accepted")
	}
	if err := ValidateCalculationRule(&CalculationRuleInput{}); err == nil {
		t.Fatal("missing title accepted")
	}
}
