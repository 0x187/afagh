package tuition

import "testing"

func TestParseLeaveRule(t *testing.T) {
	if got := ParseLeaveRule(""); got != DefaultLeaveRule {
		t.Fatalf("%+v", got)
	}
	if got := ParseLeaveRule(`{"fixedCoefficient":9,"variableUnits":41.6}`); got.FixedCoefficient != 5 || got.VariableUnits != 40 {
		t.Fatalf("%+v", got)
	}
	if got := ParseLeaveRule(`not json`); got != DefaultLeaveRule {
		t.Fatalf("%+v", got)
	}
	if got := ParseLeaveRule(`{"fixedCoefficient":0.5,"variableUnits":3}`); got.FixedCoefficient != 0.5 || got.VariableUnits != 3 {
		t.Fatalf("%+v", got)
	}
}

func TestParseWithdrawalRules(t *testing.T) {
	rules := ParseWithdrawalRules(`[
		{"degreeLevelId":0,"fixedCoefficient":1,"unitsByType":{"theory":10,"practical":2,"general":99},"note":"x"},
		{"degreeLevelId":0,"fixedCoefficient":2},
		{"degreeLevelId":2,"variableUnits":7},
		{"degreeLevelId":-1},
		{"fixedCoefficient":1},
		"junk"
	]`)
	if len(rules) != 2 {
		t.Fatalf("%+v", rules)
	}
	if rules[0].UnitsByType.General != 40 || rules[0].Note == nil {
		t.Fatalf("%+v", rules[0])
	}
	if rules[1].UnitsByType.Theory != 7 { // legacy variableUnits → theory
		t.Fatalf("%+v", rules[1])
	}
	deg := int64(3)
	if r := ResolveWithdrawalRule(rules, &deg); r == nil || r.DegreeLevelID != 0 {
		t.Fatalf("%+v", r)
	}
	if r := ResolveWithdrawalRule(nil, &deg); r != nil {
		t.Fatalf("%+v", r)
	}
}

func TestComputeCharges(t *testing.T) {
	leave := ComputeLeaveCharge(1000, 100, &LeaveRule{FixedCoefficient: 1, VariableUnits: 2})
	if leave.Fixed != 1000 || leave.Variable != 200 || leave.Total != 1200 {
		t.Fatalf("%+v", leave)
	}
	rules := ParseWithdrawalRules(`[{"degreeLevelId":0,"fixedCoefficient":0.5,"unitsByType":{"theory":10,"practical":2,"general":1}}]`)
	charge := ComputeWithdrawalCharge(nil, 1000, PerUnitRates{Theory: 100, Practical: 200, General: 50}, rules)
	if charge == nil || charge.Fixed != 500 || charge.Variable != 1450 || charge.Total != 1950 {
		t.Fatalf("%+v", charge)
	}
	if ComputeWithdrawalCharge(nil, 1000, PerUnitRates{}, nil) != nil {
		t.Fatal("expected nil without rules")
	}
}
