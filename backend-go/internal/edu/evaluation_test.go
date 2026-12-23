package edu

import "testing"

func f64(v float64) *float64 { return &v }
func i64(v int64) *int64     { return &v }
func strp(v string) *string  { return &v }
func intPtrEval(v int) *int  { return &v }

func TestResolveEvalWeights(t *testing.T) {
	weights := []EvalWeightRow{
		{PeriodID: nil, Source: "STUDENT", Weight: 2, IsActive: true},
		{PeriodID: i64(7), Source: "STUDENT", Weight: 3, IsActive: true},
		{PeriodID: i64(7), Source: "VICE_EDU", Weight: 0, IsActive: false},
	}
	got := ResolveEvalWeights(weights, i64(7))
	if got["STUDENT"].Weight != 3 || got["STUDENT"].IsDefault {
		t.Fatalf("period weight should win: %+v", got["STUDENT"])
	}
	if got["VICE_EDU"].Weight != 1 || !got["VICE_EDU"].IsDefault {
		t.Fatalf("inactive weight ignored: %+v", got["VICE_EDU"])
	}
	got = ResolveEvalWeights(weights, i64(9))
	if got["STUDENT"].Weight != 2 {
		t.Fatalf("global weight fallback: %+v", got["STUDENT"])
	}
}

func TestSplitTop20(t *testing.T) {
	var grades []EvalGradeRow
	for i := 1; i <= 10; i++ {
		grades = append(grades, EvalGradeRow{RespondentKey: string(rune('a' + i)), GradeValue: f64(float64(i))})
	}
	top, eligible := SplitTop20(grades)
	if eligible != 10 || len(top) != 2 {
		t.Fatalf("eligible=%d top=%v", eligible, top)
	}
	top, eligible = SplitTop20([]EvalGradeRow{{RespondentKey: "x"}})
	if eligible != 0 || len(top) != 0 {
		t.Fatal("no grades -> no split")
	}
}

func TestComputeTriangulatedScore(t *testing.T) {
	responses := []EvalResponseRow{
		{RespondentKey: "s1", Source: "STUDENT", QuestionKey: 1, Score: 5},
		{RespondentKey: "s2", Source: "STUDENT", QuestionKey: 1, Score: 1},
		{RespondentKey: "v1", Source: "VICE_EDU", QuestionKey: 1, Score: 3},
	}
	grades := []EvalGradeRow{
		{RespondentKey: "s1", GradeValue: f64(20)},
		{RespondentKey: "s2", GradeValue: f64(10)},
		{RespondentKey: "s3", GradeValue: f64(9)},
		{RespondentKey: "s4", GradeValue: f64(8)},
		{RespondentKey: "s5", GradeValue: f64(7)},
	}
	weights := []EvalWeightRow{{Source: "STUDENT_TOP20", Weight: 2, IsActive: true}}
	res := ComputeTriangulatedScore(responses, grades, weights, nil)
	if !res.Top20Applied || res.TotalResponses != 3 {
		t.Fatalf("top20/total: %+v", res)
	}
	// (2*5 + 1*1 + 1*3) / 4 = 3.5
	if res.FinalScore == nil || *res.FinalScore != 3.5 {
		t.Fatalf("final=%v", res.FinalScore)
	}
	found := map[string]bool{}
	for _, b := range res.Breakdown {
		found[b.Source] = true
	}
	if !found["STUDENT_TOP20"] || !found["STUDENT"] || !found["VICE_EDU"] {
		t.Fatalf("breakdown %v", res.Breakdown)
	}
}

func TestClampEvaluationScore(t *testing.T) {
	if ClampEvaluationScore(nil) != 3 || ClampEvaluationScore(9.0) != 5 || ClampEvaluationScore(0.0) != 1 {
		t.Fatal("clamp")
	}
}

func TestPickTeachingHourlyRate(t *testing.T) {
	term := []TermRateLike{
		{ID: 1, AcademicRank: strp("استادیار"), AcademicBase: strp("1"), HourlyRate: 100},
		{ID: 2, AcademicRank: strp("استاديار"), HourlyRate: 90},
		{ID: 3, StaffID: i64(5), HourlyRate: 200},
	}
	yearly := []YearlyRateLike{
		{ID: 1, AcademicRank: strp("استادیار"), AcademicBase: strp("2"), BaseRatePerUnit: 1600, EffectiveYear: intPtrEval(1404)},
	}
	rate, src, ok := PickTeachingHourlyRate(term, yearly, i64(5), strp("استادیار"), strp("1"), 1405)
	if !ok || rate != 200 || src != "TERM_STAFF" {
		t.Fatalf("staff override: %v %s %v", rate, src, ok)
	}
	rate, src, ok = PickTeachingHourlyRate(term, yearly, i64(6), strp("استادیار"), strp("1"), 1405)
	if !ok || rate != 100 || src != "TERM_RANK" {
		t.Fatalf("exact base: %v %s", rate, src)
	}
	rate, src, ok = PickTeachingHourlyRate(term, yearly, i64(6), strp("استادیار"), strp("3"), 1405)
	if !ok || rate != 90 || src != "TERM_RANK" {
		t.Fatalf("generic rank (arabic yeh): %v %s", rate, src)
	}
	rate, src, ok = PickTeachingHourlyRate(nil, yearly, i64(6), strp("استادیار"), strp("2"), 1405)
	if !ok || rate != 100 || src != "YEARLY" {
		t.Fatalf("yearly/16: %v %s", rate, src)
	}
	if _, _, ok = PickTeachingHourlyRate(nil, yearly, i64(6), strp("استادیار"), strp("2"), 1403); ok {
		t.Fatal("future yearly rate must not apply")
	}
}
