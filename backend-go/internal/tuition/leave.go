// Leave/withdrawal tuition rules — port of lib/leave-tuition.ts.
//
// Business rule: leave usually charges only the fixed tuition
// (coefficient 1, no variable units); withdrawal is defined per degree
// level and per course type (theory/practical/general variable units),
// matching the finance engine's per-unit buckets. Pure module so the
// definitions panel and the finance engine share one formula.
package tuition

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

// LeaveRule is TUITION_LEAVE_RULE.
type LeaveRule struct {
	FixedCoefficient float64 `json:"fixedCoefficient"` // 0..5, 1 = full fixed
	VariableUnits    int     `json:"variableUnits"`    // 0..40
}

// WithdrawalUnits are variable units by course type.
type WithdrawalUnits struct {
	Theory    int `json:"theory"`
	Practical int `json:"practical"`
	General   int `json:"general"`
}

// WithdrawalRule is one TUITION_WITHDRAWAL_RULES row (degree 0 = default).
type WithdrawalRule struct {
	DegreeLevelID    int64           `json:"degreeLevelId"`
	FixedCoefficient float64         `json:"fixedCoefficient"`
	UnitsByType      WithdrawalUnits `json:"unitsByType"`
	Note             *string         `json:"note"`
}

// DefaultLeaveRule mirrors DEFAULT_LEAVE_RULE.
var DefaultLeaveRule = LeaveRule{FixedCoefficient: 1, VariableUnits: 0}

func clampNum(v any, min, max, fallback float64) float64 {
	n, ok := leaveNum(v)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
		return fallback
	}
	return math.Min(max, math.Max(min, n))
}

// leaveNum mirrors Number(v) for JSON values (numbers and numeric strings).
func leaveNum(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
		return f, err == nil
	case bool:
		if n {
			return 1, true
		}
		return 0, true
	case nil:
		return 0, false
	}
	return 0, false
}

func clampUnits(u map[string]any) WithdrawalUnits {
	return WithdrawalUnits{
		Theory:    int(math.Round(clampNum(u["theory"], 0, 40, 0))),
		Practical: int(math.Round(clampNum(u["practical"], 0, 40, 0))),
		General:   int(math.Round(clampNum(u["general"], 0, 40, 0))),
	}
}

// ParseLeaveRule reads the leave rule from the setting JSON; any invalid
// value falls back to the safe default.
func ParseLeaveRule(raw string) LeaveRule {
	if strings.TrimSpace(raw) == "" {
		return DefaultLeaveRule
	}
	var o map[string]any
	if err := json.Unmarshal([]byte(raw), &o); err != nil || o == nil {
		return DefaultLeaveRule
	}
	coef := DefaultLeaveRule.FixedCoefficient
	if v, present := o["fixedCoefficient"]; present {
		if v == nil {
			coef = 0 // Number(null) === 0
		} else {
			coef = clampNum(v, 0, 5, coef)
		}
	}
	return LeaveRule{
		FixedCoefficient: coef,
		VariableUnits:    int(math.Round(clampNum(o["variableUnits"], 0, 40, float64(DefaultLeaveRule.VariableUnits)))),
	}
}

// ParseWithdrawalRules reads withdrawal rules from the setting JSON
// (invalid rows dropped, first row per degree wins). Legacy rows with a
// bare variableUnits are read as theory units.
func ParseWithdrawalRules(raw string) []WithdrawalRule {
	out := []WithdrawalRule{}
	if strings.TrimSpace(raw) == "" {
		return out
	}
	var arr []any
	if err := json.Unmarshal([]byte(raw), &arr); err != nil {
		return out
	}
	seen := map[int64]bool{}
	for _, item := range arr {
		row, ok := item.(map[string]any)
		if !ok {
			continue
		}
		degNum, ok := leaveNum(row["degreeLevelId"])
		if !ok {
			continue
		}
		degreeID := int64(math.Trunc(degNum))
		if degreeID < 0 || seen[degreeID] {
			continue
		}
		seen[degreeID] = true
		rule := WithdrawalRule{
			DegreeLevelID:    degreeID,
			FixedCoefficient: clampNum(row["fixedCoefficient"], 0, 5, 0),
		}
		if units, ok := row["unitsByType"].(map[string]any); ok {
			rule.UnitsByType = clampUnits(units)
		} else {
			rule.UnitsByType = WithdrawalUnits{
				Theory: int(math.Round(clampNum(row["variableUnits"], 0, 40, 0))),
			}
		}
		if note, ok := row["note"].(string); ok {
			rule.Note = &note
		}
		out = append(out, rule)
	}
	return out
}

// ResolveWithdrawalRule returns the rule for a degree, else the
// all-degrees default (0), else nil.
func ResolveWithdrawalRule(rules []WithdrawalRule, degreeLevelID *int64) *WithdrawalRule {
	if len(rules) == 0 {
		return nil
	}
	id := int64(0)
	if degreeLevelID != nil {
		id = *degreeLevelID
	}
	for i := range rules {
		if rules[i].DegreeLevelID == id {
			return &rules[i]
		}
	}
	for i := range rules {
		if rules[i].DegreeLevelID == 0 {
			return &rules[i]
		}
	}
	return nil
}

// Charge is a computed leave/withdrawal charge.
type Charge struct {
	Fixed    float64 `json:"fixed"`
	Variable float64 `json:"variable"`
	Total    float64 `json:"total"`
	Formula  string  `json:"formula"`
}

func round2Leave(n float64) float64 { return math.Round(n*100) / 100 }

func numStr(n float64) string {
	return strconv.FormatFloat(n, 'g', -1, 64)
}

// ComputeLeaveCharge: fixed = fixedTuition × coefficient,
// variable = units × per-unit (theory) tuition.
func ComputeLeaveCharge(fixedTuition, perUnitTuition float64, rule *LeaveRule) Charge {
	r := DefaultLeaveRule
	if rule != nil {
		r = *rule
	}
	fixed := round2Leave(math.Max(0, fixedTuition) * r.FixedCoefficient)
	variable := round2Leave(float64(r.VariableUnits) * math.Max(0, perUnitTuition))
	return Charge{
		Fixed: fixed, Variable: variable, Total: round2Leave(fixed + variable),
		Formula: fmt.Sprintf("ثابت %s × %s + %d واحد × %s",
			numStr(fixedTuition), numStr(r.FixedCoefficient), r.VariableUnits, numStr(perUnitTuition)),
	}
}

// PerUnitRates are the resolved per-unit rates by course type.
type PerUnitRates struct {
	Theory    float64
	Practical float64
	General   float64
}

// WithdrawalCharge adds the applied rule and units.
type WithdrawalCharge struct {
	Charge
	Rule  WithdrawalRule  `json:"rule"`
	Units WithdrawalUnits `json:"units"`
}

// ComputeWithdrawalCharge applies the degree's rule at per-type rates;
// nil when the degree has no rule (no automatic charge).
func ComputeWithdrawalCharge(degreeLevelID *int64, fixedTuition float64, perUnit PerUnitRates, rules []WithdrawalRule) *WithdrawalCharge {
	rule := ResolveWithdrawalRule(rules, degreeLevelID)
	if rule == nil {
		return nil
	}
	rate := func(n float64) float64 { return math.Max(0, n) }
	fixed := round2Leave(math.Max(0, fixedTuition) * rule.FixedCoefficient)
	varTheory := round2Leave(float64(rule.UnitsByType.Theory) * rate(perUnit.Theory))
	varPractical := round2Leave(float64(rule.UnitsByType.Practical) * rate(perUnit.Practical))
	varGeneral := round2Leave(float64(rule.UnitsByType.General) * rate(perUnit.General))
	variable := round2Leave(varTheory + varPractical + varGeneral)
	return &WithdrawalCharge{
		Charge: Charge{
			Fixed: fixed, Variable: variable, Total: round2Leave(fixed + variable),
			Formula: fmt.Sprintf("ثابت %s × %s + نظری %d×%s + عملی %d×%s + عمومی %d×%s",
				numStr(fixedTuition), numStr(rule.FixedCoefficient),
				rule.UnitsByType.Theory, numStr(perUnit.Theory),
				rule.UnitsByType.Practical, numStr(perUnit.Practical),
				rule.UnitsByType.General, numStr(perUnit.General)),
		},
		Rule: *rule, Units: rule.UnitsByType,
	}
}
