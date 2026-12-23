package edu

import "testing"

func intp(v int) *int { return &v }

func TestQuotaRemaining(t *testing.T) {
	if got := QuotaRemaining(nil, 0, 0, 0); got != 0 {
		t.Fatalf("unapproved quota remaining = %d, want 0", got)
	}
	if got := QuotaRemaining(intp(5), 1, 2, 1); got != 1 {
		t.Fatalf("remaining = %d, want 1", got)
	}
	if got := QuotaRemaining(intp(2), 3, 0, 0); got != 0 {
		t.Fatalf("overflow remaining = %d, want 0", got)
	}
	if got := QuotaUsed(1, 2, 3); got != 6 {
		t.Fatalf("used = %d, want 6", got)
	}
}

func TestValidateContributionPercents(t *testing.T) {
	if err := ValidateContributionPercents(nil); err != nil {
		t.Fatal(err)
	}
	if err := ValidateContributionPercents([]TeamItem{{Role: "SUPERVISOR", ContributionPercent: 0}}); err != nil {
		t.Fatal(err)
	}
	if err := ValidateContributionPercents([]TeamItem{
		{Role: "SUPERVISOR", ContributionPercent: 60},
		{Role: "ADVISOR_1", ContributionPercent: 40},
	}); err != nil {
		t.Fatal(err)
	}
	if err := ValidateContributionPercents([]TeamItem{
		{Role: "SUPERVISOR", ContributionPercent: 60},
	}); err == nil {
		t.Fatal("sum != 100 must fail")
	}
	if err := ValidateContributionPercents([]TeamItem{
		{Role: "SUPERVISOR", ContributionPercent: 101},
	}); err == nil {
		t.Fatal("percent > 100 must fail")
	}
}

func TestCohortState(t *testing.T) {
	if got := CohortState(0, 0, false); got != "NONE" {
		t.Fatalf("got %s", got)
	}
	if got := CohortState(1, 0, false); got != "PENDING" {
		t.Fatalf("got %s", got)
	}
	if got := CohortState(1, 1, false); got != "ASSIGNED" {
		t.Fatalf("got %s", got)
	}
	if got := CohortState(0, 0, true); got != "ASSIGNED" {
		t.Fatalf("got %s", got)
	}
}

func TestIsPostgraduateDegree(t *testing.T) {
	for _, code := range []string{"3", "MS", "HAMAVA-4", "PHD", "SAMA-8"} {
		if !isPostgraduateDegree(code) {
			t.Fatalf("%s should be postgraduate", code)
		}
	}
	for _, code := range []string{"1", "2", "BS", ""} {
		if isPostgraduateDegree(code) {
			t.Fatalf("%s should not be postgraduate", code)
		}
	}
}

func TestNormalizePlanningMode(t *testing.T) {
	if NormalizePlanningMode("COURSE_LIST") != "COURSE_LIST" {
		t.Fatal("COURSE_LIST")
	}
	if NormalizePlanningMode("whatever") != "TERM_MAPPED" {
		t.Fatal("default TERM_MAPPED")
	}
}

func TestTuitionAppliesForMode(t *testing.T) {
	rows := []CourseMode{{Code: "1", AppliesTuition: 0}, {Code: "2", AppliesTuition: 1}}
	if TuitionAppliesForMode("1", rows) {
		t.Fatal("daily exempt")
	}
	if !TuitionAppliesForMode("2", rows) {
		t.Fatal("evening applies")
	}
	if !TuitionAppliesForMode("", rows) || !TuitionAppliesForMode("9", rows) || !TuitionAppliesForMode("1", nil) {
		t.Fatal("fail-closed applies")
	}
}
