package edu

import (
	"encoding/json"
	"testing"
)

func TestBuildEquivalenceIndexTransitive(t *testing.T) {
	str := func(s string) *string { return &s }
	rows := []equivCourseRow{
		{ID: 1, Code: "A", Equiv: str("B")},
		{ID: 2, Code: "B", Equiv: str("C, MISSING")},
		{ID: 3, Code: "C"},
		{ID: 4, Code: "D", Equiv: str("D")},
	}
	idx := buildEquivalenceIndex(rows)
	if len(idx[1]) != 2 || !idx[1][2] || !idx[1][3] {
		t.Fatalf("A equivalents = %v, want {2,3}", idx[1])
	}
	if _, ok := idx[4]; ok {
		t.Fatal("self-reference must not create equivalence")
	}
	expanded := expandPassedCourseIDs(map[int64]bool{3: true}, idx)
	if !expanded[1] || !expanded[2] || !expanded[3] {
		t.Fatalf("expanded = %v", expanded)
	}
}

func TestPassingGrade(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	s := func(v string) *string { return &v }
	i := func(v int) *int { return &v }
	if !passingGrade(nil, nil, nil, nil, "EQUIV_PASSED") {
		t.Fatal("EQUIV_PASSED passes")
	}
	if passingGrade(nil, nil, nil, nil, "REGISTERED") {
		t.Fatal("no grade fails")
	}
	if !passingGrade(f(1), s("DESCRIPTIVE"), nil, nil, "REGISTERED") {
		t.Fatal("descriptive nonzero passes")
	}
	if passingGrade(f(0), nil, i(0), nil, "REGISTERED") {
		t.Fatal("descriptive zero fails")
	}
	if passingGrade(f(11), nil, nil, f(12), "REGISTERED") {
		t.Fatal("below minPassedMark fails")
	}
	if !passingGrade(f(12), nil, nil, f(12), "REGISTERED") {
		t.Fatal("at minPassedMark passes")
	}
}

func TestTargetedOfferingUpdatePresence(t *testing.T) {
	var in TargetedOfferingUpdateInput
	if err := json.Unmarshal([]byte(`{"offeringId":5,"targetMajorId":null,"capacity":0}`), &in); err != nil {
		t.Fatal(err)
	}
	if !in.HasTargetMajor || in.TargetMajorID != nil {
		t.Fatal("present-but-null targetMajorId must be tracked")
	}
	if in.HasEntryYearStart {
		t.Fatal("absent field must not be tracked")
	}
}
