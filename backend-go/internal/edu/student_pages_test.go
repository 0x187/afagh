package edu

import (
	"testing"
	"time"
)

func spIntp(v int) *int           { return &v }
func spFloatp(v float64) *float64 { return &v }
func spBoolp(v bool) *bool        { return &v }

func TestVisibility(t *testing.T) {
	if !IsGraduateDegreeLevel("MS", "", nil) || IsGraduateDegreeLevel("BS", "کارشناسی ارشد", nil) {
		t.Fatal("code rules")
	}
	if IsGraduateDegreeLevel("MS", "", spIntp(0)) || !IsGraduateDegreeLevel("BS", "", spIntp(1)) {
		t.Fatal("explicit flag wins")
	}
	if !IsGraduateDegreeLevel("", "کارشناسی ارشد", nil) || IsGraduateDegreeLevel("", "کارشناسی پیوسته", nil) {
		t.Fatal("title rules")
	}
	if !IsThesisProcess("THESIS_DEFENSE", "", "") || !IsThesisProcess("X", "دفاع از پايان‌نامه", "") {
		t.Fatal("thesis detection with Arabic variants")
	}
	if IsThesisProcess("ENROLLMENT_CERT", "گواهی اشتغال", "") {
		t.Fatal("non-thesis")
	}
}

func TestEvaluateRequestAccess(t *testing.T) {
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	ev := EvaluateRequestAccess(nil, spIntp(3), 0, false, nil, nil, now)
	if !ev.Allowed || len(ev.Rules) != 1 || ev.Rules[0].Status != "info" {
		t.Fatalf("default: %+v", ev)
	}
	maxCount := 1
	policy := &RequestPolicy{IsActive: true, MaxCountPerTerm: &maxCount, PreventDuplicateOpen: true}
	ev = EvaluateRequestAccess(policy, spIntp(3), 1, true, nil, nil, now)
	if ev.Allowed || ev.Summary != "ثبت درخواست در حال حاضر مسدود است" {
		t.Fatalf("blocked: %+v", ev)
	}
	start := now.Add(time.Hour)
	policy = &RequestPolicy{IsActive: true, WindowStartAt: &start}
	ev = EvaluateRequestAccess(policy, nil, 0, false, nil, nil, now)
	if ev.Allowed || ev.Rules[0].Key != "window" {
		t.Fatalf("window: %+v", ev)
	}
	code := "ENROLLMENT_CERT"
	title := "گواهی اشتغال"
	policy = &RequestPolicy{IsActive: true, PrereqProcessCode: &code}
	ev = EvaluateRequestAccess(policy, nil, 0, false, &title, spBoolp(false), now)
	if ev.Allowed {
		t.Fatalf("prereq: %+v", ev)
	}
}

func TestWeightedGpaAndRank(t *testing.T) {
	rows := []GradeRow{
		{GradeValue: spFloatp(18), Units: spFloatp(3), GradeStatus: "FINALIZED"},
		{GradeValue: spFloatp(14), Units: spFloatp(1), GradeStatus: "EXEMPT"},
		{GradeValue: spFloatp(20), Units: spFloatp(3), GradeStatus: "DRAFT"},
		{GradeValue: spFloatp(20), Units: spFloatp(3), GradeStatus: "FINALIZED", AffectsGpa: spIntp(0)},
	}
	got := ComputeWeightedGpa(rows)
	if got.Gpa == nil || *got.Gpa != 17 || got.GradedUnits != 4 || got.CountedCourses != 2 {
		t.Fatalf("gpa: %+v", got)
	}
	rank := ComputeRank(spFloatp(17), []float64{17, 18, 16, 17})
	if rank.Rank == nil || *rank.Rank != 2 || rank.Total != 4 {
		t.Fatalf("rank: %+v", rank)
	}
	if rank.Percentile == nil || *rank.Percentile != 33.33 {
		t.Fatalf("percentile: %+v", rank)
	}
	solo := ComputeRank(spFloatp(15), []float64{15})
	if solo.Percentile == nil || *solo.Percentile != 100 || solo.Band != "TOP" {
		t.Fatalf("solo: %+v", solo)
	}
	none := ComputeRank(nil, []float64{15})
	if none.Rank != nil || none.Band != "UNKNOWN" || none.AverageGpa == nil {
		t.Fatalf("none: %+v", none)
	}
}
