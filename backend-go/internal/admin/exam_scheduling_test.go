package admin

import "testing"

func TestExamZoningAndAllowedRanges(t *testing.T) {
	z, err := examValidateZoning(ExamZoning{
		TermID: 1, GlobalStart: "۱۴۰۵/۱۰/۰۱", GlobalEnd: "1405/10/20",
		GeneralStart: "1405/10/03", GeneralEnd: "1405/10/12",
		SpecializedStart: "1405/10/08", SpecializedEnd: "1405/10/20",
	})
	if err != nil {
		t.Fatal(err)
	}
	if z.GlobalStart != "1405/10/01" {
		t.Fatalf("global start not normalized: %s", z.GlobalStart)
	}
	if start, end := examAllowedRange(&z, "POSTGRADUATE", "SPECIALIZED"); start != z.GlobalStart || end != z.GlobalEnd {
		t.Fatalf("postgraduate range = %s..%s", start, end)
	}
	if start, _ := examAllowedRange(&z, "UNDERGRADUATE", "GENERAL_SHARED"); start != z.GeneralStart {
		t.Fatalf("general range start = %s", start)
	}
	if start, _ := examAllowedRange(&z, "UNDERGRADUATE", "SPECIALIZED"); start != z.SpecializedStart {
		t.Fatalf("specialized range start = %s", start)
	}
	if _, err := examValidateZoning(ExamZoning{
		GlobalStart: "1405/10/10", GlobalEnd: "1405/10/20",
		GeneralStart: "1405/10/03", GeneralEnd: "1405/10/12",
		SpecializedStart: "1405/10/08", SpecializedEnd: "1405/10/20",
	}); err == nil {
		t.Fatal("broken zoning chain accepted")
	}
	if _, _, err := examParseJalaliDateStrict("1405/07/31"); err == nil {
		t.Fatal("invalid Jalali month length accepted")
	}
}

func TestExamSplitScoreAndConflict(t *testing.T) {
	options := examSplitOptions(250, 100)
	if len(options) != 2 || options[0].Shifts != 3 || options[0].DemandPerShift != 84 {
		t.Fatalf("split options = %+v", options)
	}
	score, reasons := examSlotScore("POSTGRADUATE", true, "14:00")
	if score != 90 || len(reasons) != 3 {
		t.Fatalf("afternoon score = %d reasons=%v", score, reasons)
	}
	if score, _ := examSlotScore("POSTGRADUATE", true, "08:00"); score != 0 {
		t.Fatalf("morning score = %d", score)
	}
	a := ExamSlot{Date: "1405/10/10", StartTime: "08:00", EndTime: "10:00"}
	if got := examConflictKind(a, ExamSlot{Date: a.Date, StartTime: "09:00", EndTime: "11:00"}); got != "HARD" {
		t.Fatalf("overlap conflict = %s", got)
	}
	if got := examConflictKind(a, ExamSlot{Date: a.Date, StartTime: "10:30", EndTime: "12:30"}); got != "SOFT" {
		t.Fatalf("same-day conflict = %s", got)
	}
	if got := examConflictKind(a, ExamSlot{Date: "1405/10/11", StartTime: "08:00", EndTime: "10:00"}); got != "NONE" {
		t.Fatalf("different-day conflict = %s", got)
	}
}

func TestExamRadarClustersAndBookedOthers(t *testing.T) {
	clusterID := int64(7)
	clusterTitle := "ریاضی عمومی"
	slot := ExamSlot{Date: "1405/10/10", StartTime: "08:00", EndTime: "10:00"}
	otherSlot := ExamSlot{Date: "1405/10/10", StartTime: "10:30", EndTime: "12:30"}
	offerings := []ExamPlanningOffering{
		{OfferingID: 1, CourseID: 11, EnrolledCount: 40, ClusterID: &clusterID, ClusterTitle: &clusterTitle, Slot: &slot},
		{OfferingID: 2, CourseID: 12, EnrolledCount: 35, ClusterID: &clusterID, ClusterTitle: &clusterTitle, Slot: &otherSlot},
		{OfferingID: 3, CourseID: 13, EnrolledCount: 30, Slot: &slot},
	}
	radar := examBuildRadar(offerings, 60)
	if len(radar) != 2 || !radar[0].Overflow || radar[0].Demand != 70 || radar[0].Remaining != -10 {
		t.Fatalf("radar = %+v", radar)
	}
	clusters := examBuildClusters(offerings)
	if len(clusters) != 1 || clusters[0].Homogeneous || clusters[0].ScheduledSlot != nil || len(clusters[0].Slots) != 2 {
		t.Fatalf("clusters = %+v", clusters)
	}
	if booked := examBookedOthers(offerings, map[int64]bool{1: true, 2: true}, slot); booked != 30 {
		t.Fatalf("booked others excluding targets = %d", booked)
	}
}

func scheduleModelTestContext() *scheduleModelContext {
	return &scheduleModelContext{
		Rooms: []scheduleModelRoom{
			{ID: 2, Name: "بزرگ", Capacity: 80},
			{ID: 1, Name: "مناسب", Capacity: 40},
			{ID: 3, Name: "کوچک", Capacity: 20},
		},
		Availability: map[int64][]scheduleModelWindow{
			10: {
				{Day: 0, Start: 8 * 60, End: 12 * 60, Preferred: true},
				{Day: 1, Start: 8 * 60, End: 12 * 60, Preferred: true},
				{Day: 2, Start: 8 * 60, End: 12 * 60, Preferred: true},
				{Day: 3, Start: 8 * 60, End: 12 * 60, Preferred: true},
			},
			11: {{Day: 0, Start: 8 * 60, End: 12 * 60, Preferred: true}},
		},
		Busy:         map[int64][]scheduleModelBlock{},
		Occupied:     map[int64][]scheduleModelBlock{},
		Existing:     nil,
		RoomCapacity: nil,
		SeedDays:     map[int]bool{0: true},
	}
}

func TestScheduleModelAssignmentConstraintsAndCompact(t *testing.T) {
	demands := []scheduleModelDemand{
		{OfferingID: 1, CourseID: 101, Code: "101", Title: "الف", Capacity: 30, ProfessorID: 10},
		{OfferingID: 2, CourseID: 102, Code: "102", Title: "ب", Capacity: 30, ProfessorID: 10},
		{OfferingID: 3, CourseID: 103, Code: "103", Title: "ج", Capacity: 30, ProfessorID: 11},
	}
	assignments := assignScheduleModelSlots(demands, scheduleModelTestContext(), "COMPACT")
	if len(assignments) != 3 {
		t.Fatalf("assignments = %+v", assignments)
	}
	for _, assignment := range assignments {
		if assignment.DayOfWeek != 0 {
			t.Fatalf("compact assignment escaped seed day: %+v", assignment)
		}
		if assignment.RoomCapacity < assignment.Capacity {
			t.Fatalf("room capacity constraint violated: %+v", assignment)
		}
	}
	// Same professor cannot overlap; the two professor-10 sessions are
	// sequential on the compact day.
	if assignments[0].StartTime == assignments[1].StartTime {
		t.Fatalf("professor overlap: %+v", assignments)
	}
	preview := scheduleModelPreviewMetrics("COMPACT", demands, assignments, scheduleModelTestContext(), true)
	if preview.Days != 1 || preview.Sessions != 3 || preview.Unassigned != 0 || preview.ProfFit != 100 {
		t.Fatalf("preview = %+v", preview)
	}
}

func TestScheduleModelScoringAndGaps(t *testing.T) {
	if score, _ := scheduleModelScore("MORNING", 0, 8*60, 9*60+30, nil, nil); score != 45 {
		t.Fatalf("morning model score = %d", score)
	}
	if score, _ := scheduleModelScore("AFTERNOON_WORKING", 0, 8*60, 9*60+30, nil, nil); score != -35 {
		t.Fatalf("afternoon model score = %d", score)
	}
	blocks := []scheduleModelBlock{
		{Day: 0, Start: 8 * 60, End: 9*60 + 30},
		{Day: 0, Start: 11 * 60, End: 12*60 + 30},
		{Day: 0, Start: 14 * 60, End: 15*60 + 30},
	}
	if gaps := scheduleModelCountInternalGaps(blocks); gaps != 2 {
		t.Fatalf("internal gaps = %d", gaps)
	}
	if score, _ := scheduleModelScore("COMPACT", 4, 8*60, 9*60+30, map[int]bool{0: true, 1: true, 2: true}, nil); score != -400 {
		t.Fatalf("compact fourth-day score = %d", score)
	}
}
