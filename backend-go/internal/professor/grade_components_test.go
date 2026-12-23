package professor

import "testing"

func fp(v float64) *float64 { return &v }

func TestCalculateFinalFromComponents(t *testing.T) {
	// Rubric caps: midterm 7→5, practical cap 0 contributes 0.
	c := ComponentScores{Midterm: fp(7), Homework: fp(3), Participation: fp(2),
		Practical: fp(9), FinalExam: fp(10)}
	if got := CalculateFinalFromComponents(c, DefaultRubric, nil); got != 20 {
		t.Fatalf("capped sum = %v, want 20", got)
	}
	// Missing components count as 0 (clearing recomputes without them).
	c = ComponentScores{FinalExam: fp(8.5)}
	if got := CalculateFinalFromComponents(c, DefaultRubric, nil); got != 8.5 {
		t.Fatalf("missing-as-zero = %v, want 8.5", got)
	}
	// Rounding to 2 decimals.
	c = ComponentScores{Midterm: fp(4.333), FinalExam: fp(9.111)}
	if got := CalculateFinalFromComponents(c, DefaultRubric, nil); got != 13.44 {
		t.Fatalf("round2 = %v, want 13.44", got)
	}
	// Co-taught weighted ratios.
	c = ComponentScores{TheoryProf: fp(16), LabProf: fp(10)}
	ratios := &CoTaughtRatios{Theory: 0.6, Lab: 0.4}
	if got := CalculateFinalFromComponents(c, DefaultRubric, ratios); got != 13.6 {
		t.Fatalf("co-taught = %v, want 13.6", got)
	}
	// Co-taught missing lab = 0.
	c = ComponentScores{TheoryProf: fp(20)}
	if got := CalculateFinalFromComponents(c, DefaultRubric, ratios); got != 12 {
		t.Fatalf("co-taught missing = %v, want 12", got)
	}
}

func TestRecomputeAppealGrade(t *testing.T) {
	if got := RecomputeAppealGrade(nil); got != nil {
		t.Fatalf("nil comp = %v", got)
	}
	if got := RecomputeAppealGrade(&AppealComponents{}); got != nil {
		t.Fatalf("empty comp = %v", got)
	}
	neg := &AppealComponents{MidtermScore: fp(-1)}
	if got := RecomputeAppealGrade(neg); got != nil {
		t.Fatalf("negative comp = %v, want nil", got)
	}
	comp := &AppealComponents{MidtermScore: fp(7), FinalExamScore: fp(9), PracticalScore: fp(5)}
	got := RecomputeAppealGrade(comp)
	if got == nil || *got != 14 { // 5 (cap) + 9 + 0 (practical cap)
		t.Fatalf("appeal recompute = %v, want 14", got)
	}
}

func TestIsComponentField(t *testing.T) {
	for _, f := range ComponentFields {
		if !IsComponentField(f) {
			t.Fatalf("%s should be a component field", f)
		}
	}
	if IsComponentField("gradeValue") || IsComponentField("calculatedFinalScore") {
		t.Fatal("final fields are not components")
	}
}
