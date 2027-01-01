package admin

import "testing"

func TestExamPlanSeatAllocationUpstreamOrder(t *testing.T) {
	entries := []ExamSeatEntry{
		{EnrollmentID: 3, StudentID: 30, OfferingID: 1},
		{EnrollmentID: 1, StudentID: 10, OfferingID: 1},
		{EnrollmentID: 2, StudentID: 10, OfferingID: 2},
		{EnrollmentID: 4, StudentID: 40, OfferingID: 1},
	}
	halls := []ExamSeatHall{{ID: 5, Capacity: 2}, {ID: 9, Capacity: 3}}
	plan := examPlanSeatAllocation(entries, halls)
	// Largest hall first (9, capacity 3), students by (studentId, enrollmentId).
	want := []ExamSeatPlanRow{
		{EnrollmentID: 1, HallID: 9, SeatNumber: 1, BlockKey: "9-B1"},
		{EnrollmentID: 2, HallID: 9, SeatNumber: 2, BlockKey: "9-B1"},
		{EnrollmentID: 3, HallID: 9, SeatNumber: 3, BlockKey: "9-B1"},
		{EnrollmentID: 4, HallID: 5, SeatNumber: 1, BlockKey: "5-B1"},
	}
	if len(plan) != len(want) {
		t.Fatalf("plan = %+v", plan)
	}
	for i := range want {
		if plan[i] != want[i] {
			t.Fatalf("plan[%d] = %+v, want %+v", i, plan[i], want[i])
		}
	}
}

func TestExamPlanSeatAllocationBlocksAndExhaustion(t *testing.T) {
	entries := []ExamSeatEntry{}
	for i := int64(1); i <= 65; i++ {
		entries = append(entries, ExamSeatEntry{EnrollmentID: i, StudentID: i, OfferingID: 1})
	}
	plan := examPlanSeatAllocation(entries, []ExamSeatHall{{ID: 7, Capacity: 61}})
	if len(plan) != 61 {
		t.Fatalf("allocated = %d, want 61 (rest unallocated)", len(plan))
	}
	if plan[29].BlockKey != "7-B1" || plan[30].BlockKey != "7-B2" || plan[60].BlockKey != "7-B3" {
		t.Fatalf("block keys = %s %s %s", plan[29].BlockKey, plan[30].BlockKey, plan[60].BlockKey)
	}
	if got := examPlanSeatAllocation(entries, nil); len(got) != 0 {
		t.Fatalf("no halls allocated %d seats", len(got))
	}
	if got := examPlanSeatAllocation(nil, []ExamSeatHall{{ID: 1, Capacity: 10}}); len(got) != 0 {
		t.Fatalf("no entries allocated %d seats", len(got))
	}
}

func TestUndoableTransferNotePredicate(t *testing.T) {
	copyNote := "کپی از نسخهٔ 1402 (PUBLISHED)"
	revisionNote := "ویرایش از نسخهٔ 1402 (PUBLISHED)"
	if !isUndoableTransferNote(&copyNote) {
		t.Fatal("deep-copy note not recognised")
	}
	if isUndoableTransferNote(&revisionNote) || isUndoableTransferNote(nil) {
		t.Fatal("revision/nil note must stay out of the undoable list")
	}
}

func TestCohortMergeRangeAndTitle(t *testing.T) {
	from, to, ok := cohortYearRange([]int{1403, 0, 1402, -1, 1403})
	if !ok || from != 1402 || to != 1403 {
		t.Fatalf("range = %d..%d ok=%v", from, to, ok)
	}
	if _, _, ok := cohortYearRange([]int{0, -5}); ok {
		t.Fatal("empty cohort range accepted")
	}
	if got := cohortMergeTitle(1403, 1403); got != "نیمسال ورود 1403 (ادغام مهر و بهمن)" {
		t.Fatalf("same-year title = %s", got)
	}
	if got := cohortMergeTitle(1402, 1403); got != "نیمسال‌های ورود 1402–1403 (ادغام‌شده)" {
		t.Fatalf("range title = %s", got)
	}
}

func TestExpertOverridePhaseGuard(t *testing.T) {
	if err := expertOverridePhaseError("REVIEW"); err != nil {
		t.Fatalf("REVIEW rejected: %v", err)
	}
	for _, phase := range []string{"SUPPLY", "ALLOCATION", "PUBLISHED", ""} {
		if err := expertOverridePhaseError(phase); err == nil {
			t.Fatalf("phase %q accepted for expert override", phase)
		}
	}
}

func TestValidateTermCalendarInput(t *testing.T) {
	weeks := 16
	dates, err := validateTermCalendarInput(SchedulingTermCalendarInput{
		TermID:         1,
		ClassStartDate: "۱۴۰۵/۰۷/۰۱",
		ClassEndDate:   "1405/10/10",
		ExamStartDate:  "1405/10/15",
		ExamEndDate:    "1405/11/05",
		WeeksCount:     &weeks,
	})
	if err != nil {
		t.Fatal(err)
	}
	// 1405/07/01 Jalali = 2026-09-23 Gregorian.
	if dates.classStart == nil || *dates.classStart != "2026-09-23" {
		t.Fatalf("classStart = %v", dates.classStart)
	}
	if dates.examEnd == nil || *dates.examEnd <= *dates.examStart {
		t.Fatalf("exam range = %v..%v", dates.examStart, dates.examEnd)
	}

	// Empty labels clear the stored date.
	cleared, err := validateTermCalendarInput(SchedulingTermCalendarInput{TermID: 1})
	if err != nil {
		t.Fatal(err)
	}
	if cleared.classStart != nil || cleared.examEnd != nil {
		t.Fatalf("cleared dates = %+v", cleared)
	}

	bad := []SchedulingTermCalendarInput{
		{ClassStartDate: "1405/07/31"},                             // invalid Jalali day
		{ClassStartDate: "2026-09-23"},                             // Gregorian label rejected
		{ClassStartDate: "1405/07/10", ClassEndDate: "1405/07/01"}, // reversed class range
		{ExamStartDate: "1405/10/20", ExamEndDate: "1405/10/15"},   // reversed exam range
		{ClassStartDate: "1405/07/01", ExamEndDate: "1405/06/01"},  // exams end before classes
		{WeeksCount: func() *int { v := 0; return &v }()},          // weeks below range
		{WeeksCount: func() *int { v := 31; return &v }()},         // weeks above range
	}
	for i, in := range bad {
		if _, err := validateTermCalendarInput(in); err == nil {
			t.Fatalf("bad calendar input %d accepted: %+v", i, in)
		}
	}
}
