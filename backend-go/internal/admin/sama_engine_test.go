package admin

import (
	"strings"
	"testing"
)

func TestParseSamaEnrollmentsHeaderAndNoHeader(t *testing.T) {
	withHeader := "Stno\tTermCode\tLessonCode\tLessonGroup\tMark\tStatus\n" +
		"0012345\t14051\t12345\t2\t۱۹٫۵\t\n" +
		"0012346\t14051\t12345\t2\t\t\n" +
		"\t14051\t12345\t2\t10\t\n"
	rows, term, warnings := parseSamaEnrollments(withHeader, "")
	if len(rows) != 2 || term != "14051" {
		t.Fatalf("rows=%d term=%q warnings=%v", len(rows), term, warnings)
	}
	if rows[0].Grade == nil || *rows[0].Grade != 19.5 {
		t.Fatalf("grade parse: %+v", rows[0].Grade)
	}
	if rows[0].GroupNumber == nil || *rows[0].GroupNumber != 2 {
		t.Fatalf("group parse: %+v", rows[0].GroupNumber)
	}

	noHeader := "0012345\t14051\t12345\t1\t200\t\n"
	rows, _, warnings = parseSamaEnrollments(noHeader, "")
	if len(rows) != 1 || rows[0].Grade == nil || *rows[0].Grade != 20 {
		t.Fatalf("no-header/scaled grade: %+v %v", rows, warnings)
	}
	if len(warnings) == 0 {
		t.Fatal("no-header must warn")
	}
}

func TestBuildSamaPlanRules(t *testing.T) {
	grade := 15.0
	sama := samaSnapshot{TermCode: "14051", Enrollments: []SamaEnrollRow{
		{StudentCode: "1001", TermCode: "14051", CourseCode: "500", GroupNumber: samaIntPtr(1), Grade: &grade}, // fill grade
		{StudentCode: "1002", TermCode: "14051", CourseCode: "500", GroupNumber: samaIntPtr(1)},                // insert
		{StudentCode: "1003", TermCode: "14051", CourseCode: "500", GroupNumber: samaIntPtr(2)},                // group mismatch (has group 1)
		{StudentCode: "9999", TermCode: "14051", CourseCode: "500", GroupNumber: samaIntPtr(1)},                // missing student
		{StudentCode: "1002", TermCode: "14051", CourseCode: "777", GroupNumber: samaIntPtr(1)},                // offering missing
	}}
	afagh := afaghSnapshot{UniversityID: 1, TermCode: "14051", TermID: 9}
	for _, id := range []int64{1, 2, 3} {
		afagh.Students = append(afagh.Students, struct {
			ID          int64
			StudentCode string
			Status      string
		}{ID: id, StudentCode: "100" + string(rune('0'+id)), Status: "ACTIVE"})
	}
	afagh.Offerings = []afaghOfferingRow{
		{ID: 10, TermCode: "14051", CourseCode: "500", GroupNumber: 1, IsActive: 1, EnrolledCount: 2},
		{ID: 11, TermCode: "14051", CourseCode: "500", GroupNumber: 1, IsActive: 1, EnrolledCount: 0}, // duplicate empty
		{ID: 12, TermCode: "14051", CourseCode: "500", GroupNumber: 2, IsActive: 1, EnrolledCount: 1},
		{ID: 13, TermCode: "14051", CourseCode: "600", GroupNumber: 1, IsActive: 1, EnrolledCount: 1},
	}
	afagh.Enrollments = []afaghEnrollRow{
		{ID: 100, StudentID: 1, OfferingID: 10, Status: "REGISTERED"},                               // grade empty → fill
		{ID: 101, StudentID: 3, OfferingID: 10, Status: "REGISTERED"},                               // group mismatch target
		{ID: 102, StudentID: 2, OfferingID: 13, Status: "REGISTERED", GradeValue: samaStrPtr("12")}, // extra (report)
	}
	plan := buildSamaPlan(sama, afagh)
	s := plan.Stats
	if s.FillGrade != 1 || s.AddEnrollment != 1 || s.GroupMismatch != 1 ||
		s.StudentMissing != 1 || s.OfferingMissing != 1 || s.DuplicateOffering != 1 {
		t.Fatalf("stats: %+v issues=%v", s, plan.Issues)
	}
	if len(plan.Actions) != 2 {
		t.Fatalf("actions: %+v", plan.Actions)
	}
	for _, a := range plan.Actions {
		if a.OfferingID == 11 {
			t.Fatal("must pick the offering with enrollments, not the empty duplicate")
		}
	}
	md := samaPlanMarkdown(plan, "test")
	if !strings.Contains(md, "گزارش همگام‌سازی سما") || !strings.Contains(samaPlanSummary(plan), "14051") {
		t.Fatal("report rendering broken")
	}
}

func samaIntPtr(n int) *int       { return &n }
func samaStrPtr(s string) *string { return &s }
