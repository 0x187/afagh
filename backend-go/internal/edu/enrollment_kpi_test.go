package edu

import "testing"

func kpiInt(v int64) *int64       { return &v }
func kpiStr(v string) *string     { return &v }
func kpiFloat(v float64) *float64 { return &v }

func TestParseEnrollmentKPIFilters(t *testing.T) {
	f := ParseEnrollmentKPIFilters("12", "0", "-3", "1234567890", " pending_council ")
	if f.TermID == nil || *f.TermID != 12 || f.FacultyID != nil || f.MajorID != nil || f.DegreeLevelID != nil {
		t.Fatalf("unexpected id filters: %+v", f)
	}
	if f.Status == nil || *f.Status != "PENDING_COUNCIL" {
		t.Fatalf("unexpected status: %+v", f.Status)
	}
	if got := ParseEnrollmentKPIFilters("all", "", "", "", "X"); got.TermID != nil || got.Status != nil {
		t.Fatalf("invalid values should mean no filter: %+v", got)
	}
}

func TestComputeEnrollmentKPI(t *testing.T) {
	rows := []EnrollmentKPIRow{
		{StudentID: 1, OfferingID: 10, TermID: 5, FacultyID: kpiInt(1), FacultyName: kpiStr("فنی"), MajorID: kpiInt(2), MajorName: kpiStr("کامپیوتر"), DegreeLevelID: kpiInt(3), DegreeTitle: kpiStr("کارشناسی"), Status: "REGISTERED", Units: kpiFloat(3)},
		{StudentID: 1, OfferingID: 11, TermID: 5, FacultyID: kpiInt(1), FacultyName: kpiStr("فنی"), MajorID: kpiInt(2), MajorName: kpiStr("کامپیوتر"), DegreeLevelID: kpiInt(3), DegreeTitle: kpiStr("کارشناسی"), Status: "DROPPED", Units: kpiFloat(2)},
		{StudentID: 2, OfferingID: 10, TermID: 5, Status: "custom", Units: kpiFloat(1.255)},
	}
	summary, table, breakdown := ComputeEnrollmentKPI(rows, EnrollmentKPIFilters{})
	if summary.Total != 3 || summary.ActiveSeats != 1 || summary.UniqueStudents != 2 || summary.UniqueOfferings != 2 || summary.Other != 1 {
		t.Fatalf("unexpected summary: %+v", summary)
	}
	if summary.TotalUnits != 4.26 {
		t.Fatalf("total units = %v, want 4.26", summary.TotalUnits)
	}
	if len(table) != 2 || table[0].Total != 2 || table[0].Students != 1 || table[1].FacultyName != "بدون دانشکده" {
		t.Fatalf("unexpected table: %+v", table)
	}
	if len(breakdown) != 3 || breakdown[0].Status != "REGISTERED" || breakdown[2].Status != "CUSTOM" {
		t.Fatalf("unexpected breakdown: %+v", breakdown)
	}
}
