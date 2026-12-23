package enroll

import "testing"

func strp(v string) *string   { return &v }
func f64p(v float64) *float64 { return &v }
func intp(v int) *int         { return &v }

func TestEvaluateLogicTreeCtxLeaves(t *testing.T) {
	node := &LogicCondition{Operator: "AND", Conditions: []LogicCondition{
		{Course: strp("A")},
		{UnitsPassed: f64p(47)},
		{MinSemester: f64p(7)},
	}}
	ok, missing := EvaluateLogicTreeCtx(node, map[string]float64{"A": 15}, EvalContext{UnitsPassed: 40, SemesterNo: 5})
	if ok || len(missing) != 2 {
		t.Fatalf("ok=%v missing=%v", ok, missing)
	}
	ok, _ = EvaluateLogicTreeCtx(node, map[string]float64{"A": 15}, EvalContext{UnitsPassed: 50, SemesterNo: 7})
	if !ok {
		t.Fatal("expected ok")
	}
	// OR branch satisfied by units leaf alone
	or := &LogicCondition{Operator: "OR", Conditions: []LogicCondition{{Course: strp("B")}, {UnitsPassed: f64p(10)}}}
	if ok, _ := EvaluateLogicTreeCtx(or, nil, EvalContext{UnitsPassed: 12}); !ok {
		t.Fatal("OR units leaf should pass")
	}
}

func TestEvaluateCoreqTree(t *testing.T) {
	node := &LogicCondition{Operator: "AND", Conditions: []LogicCondition{
		{Course: strp("LAB")},
		{Operator: "OR", Conditions: []LogicCondition{{Course: strp("X")}, {Course: strp("Y")}}},
		{UnitsPassed: f64p(90)}, // non-course leaf always passes for coreq
	}}
	ok, groups := EvaluateCoreqTree(node, map[string]bool{"LAB": true, "Y": true})
	if !ok || len(groups) != 0 {
		t.Fatalf("ok=%v groups=%v", ok, groups)
	}
	ok, groups = EvaluateCoreqTree(node, map[string]bool{})
	if ok || len(groups) != 2 || len(groups[1]) != 2 {
		t.Fatalf("ok=%v groups=%v", ok, groups)
	}
}

func TestCheckHigherTermOffering(t *testing.T) {
	ordinal := 3
	rec := 5
	gpa := 17.5
	st := &higherTermState{
		Eligible: true, GPA: &gpa, MinGPA: 16, CurrentOrdinal: &ordinal,
		UsedUnits: 10, CapUnits: 20, RemainingUnits: 10,
		OpenRequestCourseIDs: map[int64]bool{}, RegisteredCourseIDs: map[int64]bool{},
		CartCourseIDs: map[int64]bool{},
		Prereq:        &PrereqContext{Passed: map[string]float64{}, RuleByCourse: map[int64]*LogicCondition{}, Titles: map[string]string{}},
		Scope: curriculumScope{
			Resolved: true, PlanningMode: "TERM_MAPPED",
			CourseIDs: map[int64]bool{9: true}, Recommended: map[int64]*int{9: &rec}, Granted: map[int64]bool{},
		},
		SchedMap: map[int64]*simpleSched{},
	}
	target := higherTermTarget{ID: 1, CourseID: 9, Code: "C9", Title: "درس", Units: 3, Capacity: 30, Enrolled: 10}
	if check := checkHigherTermOffering(st, target, nil); !check.OK {
		t.Fatalf("expected ok, reasons=%v", check.Reasons)
	}
	// capacity full + unit cap
	target.Enrolled = 30
	st.UsedUnits = 19
	check := checkHigherTermOffering(st, target, nil)
	if check.OK || !check.CapacityFull || len(check.Reasons) != 2 {
		t.Fatalf("check=%+v", check)
	}
	// class conflict with occupied
	st.UsedUnits = 10
	target.Enrolled = 10
	st.Occupied = []higherTermOccupied{{OfferingID: 7, CourseID: 3, Code: "C3", Title: "دیگر"}}
	st.SchedMap[7] = &simpleSched{Classes: []simpleClass{{DayOfWeek: 0, StartTime: "08:00", EndTime: "10:00"}}}
	check = checkHigherTermOffering(st, target, &simpleSched{Classes: []simpleClass{{DayOfWeek: 0, StartTime: "09:00", EndTime: "11:00"}}})
	if check.OK || check.ClassConflict == nil {
		t.Fatalf("check=%+v", check)
	}
	_ = intp
}
