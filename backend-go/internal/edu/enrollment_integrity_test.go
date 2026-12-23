package edu

import (
	"testing"
	"time"
)

func TestPickDuplicateKeepRow(t *testing.T) {
	old := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	newer := old.Add(time.Hour)
	grade := func(v float64) *float64 { return &v }

	keep, reason := PickDuplicateKeepRow([]rawDuplicateRow{
		{EnrollmentID: 1, Status: "REGISTERED", RegisteredAt: &old},
		{EnrollmentID: 2, Status: "WAITLISTED", GradeValue: grade(12), RegisteredAt: &newer},
		{EnrollmentID: 3, Status: "PENDING_COUNCIL", GradeValue: grade(15), RegisteredAt: &newer},
	})
	if keep.EnrollmentID != 3 || reason != "ردیفِ دارای نمره (بالاترین نمره)" {
		t.Fatalf("graded keep=%+v reason=%q", keep, reason)
	}

	keep, reason = PickDuplicateKeepRow([]rawDuplicateRow{
		{EnrollmentID: 4, Status: "WAITLISTED", RegisteredAt: &old},
		{EnrollmentID: 5, Status: "REGISTERED", RegisteredAt: &newer},
		{EnrollmentID: 6, Status: "REGISTERED"},
	})
	if keep.EnrollmentID != 5 || reason != "قدیمی‌ترین ردیفِ REGISTERED" {
		t.Fatalf("registered keep=%+v reason=%q", keep, reason)
	}

	keep, reason = PickDuplicateKeepRow([]rawDuplicateRow{
		{EnrollmentID: 7, Status: "WAITLISTED"},
		{EnrollmentID: 8, Status: "PENDING_COUNCIL", RegisteredAt: &newer},
	})
	if keep.EnrollmentID != 8 || reason != "قدیمی‌ترین ردیف" {
		t.Fatalf("oldest keep=%+v reason=%q", keep, reason)
	}
}
