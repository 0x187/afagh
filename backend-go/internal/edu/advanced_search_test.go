package edu

import "testing"

func TestBuildAdvancedSearchPlan(t *testing.T) {
	plan := BuildAdvancedSearchPlan(AdvancedSearchInput{
		Entity: "professor", Q: "۱۲۳-۴", Name: " علي  رضايي ", Code: " SA ۰۱۲ ",
		Faculty: "7", Major: "8", Degree: "9", Term: "10", Status: "ACTIVE",
		Page: "999", NationalID: "۰۰۱۲۳۴۵۶۷۸۹۹",
	})
	if plan.Entity != "professor" || plan.MajorID != nil || plan.DegreeID != nil || plan.TermID != nil {
		t.Fatalf("entity-scoped filters leaked: %+v", plan)
	}
	if plan.Page != 100 || plan.Offset != 99*50 {
		t.Fatalf("pagination page=%d offset=%d", plan.Page, plan.Offset)
	}
	if plan.Code != "SA012" || plan.NationalID != "0012345678" {
		t.Fatalf("code=%q nationalId=%q", plan.Code, plan.NationalID)
	}
	if plan.QNationalIDPattern == nil || *plan.QNationalIDPattern != "%1234%" {
		t.Fatalf("q national pattern=%v", plan.QNationalIDPattern)
	}
	if plan.Name != "علی رضایی" {
		t.Fatalf("normalized name=%q", plan.Name)
	}
}

func TestMaskNationalCode(t *testing.T) {
	if got := MaskNationalCode("0012345678"); got != "******5678" {
		t.Fatalf("mask=%q", got)
	}
	if got := MaskNationalCode("123"); got != "***" {
		t.Fatalf("short mask=%q", got)
	}
}
