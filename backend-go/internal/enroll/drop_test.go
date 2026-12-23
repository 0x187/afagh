package enroll

import (
	"encoding/json"
	"testing"
)

func mustTree(t *testing.T, s string) *coreqNode {
	t.Helper()
	var n coreqNode
	if err := json.Unmarshal([]byte(s), &n); err != nil {
		t.Fatal(err)
	}
	return &n
}

func TestCoreqStillSatisfied(t *testing.T) {
	reg := map[string]bool{"MATH2": true, "PHYS1": true}
	cases := []struct {
		name    string
		tree    string
		dropped string
		want    bool
	}{
		{"and requires dropped", `{"operator":"AND","conditions":[{"course":"MATH1"}]}`, "MATH1", false},
		{"and other registered", `{"operator":"AND","conditions":[{"course":"MATH2"}]}`, "MATH1", true},
		{"or alternative registered", `{"operator":"OR","conditions":[{"course":"MATH1"},{"course":"MATH2"}]}`, "MATH1", true},
		{"or only dropped", `{"operator":"OR","conditions":[{"course":"MATH1"},{"course":"CHEM1"}]}`, "MATH1", false},
		{"non-course leaf satisfied", `{"operator":"AND","conditions":[{"minUnits":12}]}`, "MATH1", true},
		{"nested", `{"operator":"AND","conditions":[{"operator":"OR","conditions":[{"course":"MATH1"},{"course":"PHYS1"}]}]}`, "MATH1", true},
		{"empty and", `{"operator":"AND","conditions":[]}`, "MATH1", true},
		{"empty or", `{"operator":"OR","conditions":[]}`, "MATH1", false},
		{"default operator and", `{"conditions":[{"course":"MATH1"}]}`, "MATH1", false},
	}
	for _, tc := range cases {
		if got := coreqStillSatisfied(mustTree(t, tc.tree), tc.dropped, reg); got != tc.want {
			t.Errorf("%s: got %v want %v", tc.name, got, tc.want)
		}
	}
	if !coreqStillSatisfied(nil, "MATH1", reg) {
		t.Error("nil tree must be satisfied")
	}
}
