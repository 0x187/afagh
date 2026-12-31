package student

import (
	"math"
	"strings"
	"testing"
)

func f64(v float64) *float64 { return &v }

func TestClampCourseEvaluationScore(t *testing.T) {
	cases := []struct {
		in   *float64
		want int
	}{
		{nil, 3},
		{f64(math.NaN()), 3},
		{f64(math.Inf(1)), 3},
		{f64(0), 1},
		{f64(-4), 1},
		{f64(1), 1},
		{f64(3.4), 3},
		{f64(3.5), 4},
		{f64(5), 5},
		{f64(9), 5},
	}
	for _, c := range cases {
		if got := ClampCourseEvaluationScore(c.in); got != c.want {
			t.Errorf("clamp(%v) = %d, want %d", c.in, got, c.want)
		}
	}
}

func TestNormalizeCourseEvaluation(t *testing.T) {
	scores, comment := NormalizeCourseEvaluation(CourseEvaluationPayload{
		ProfMastery: f64(5), RoomLighting: f64(2),
		Comment: "  " + strings.Repeat("ن", 2500) + "  ",
	})
	if len(scores) != 8 {
		t.Fatalf("scores = %d keys, want 8", len(scores))
	}
	if scores["profMastery"] != 5 || scores["roomLighting"] != 2 {
		t.Errorf("explicit scores: %v", scores)
	}
	// Absent dimensions default to the neutral 3 (upstream clamp).
	if scores["profRespect"] != 3 || scores["roomCleanliness"] != 3 {
		t.Errorf("absent scores must be 3: %v", scores)
	}
	if len([]rune(comment)) != 2000 {
		t.Errorf("comment runes = %d, want 2000", len([]rune(comment)))
	}
	_, comment = NormalizeCourseEvaluation(CourseEvaluationPayload{Comment: "   "})
	if comment != "" {
		t.Errorf("blank comment = %q", comment)
	}
}
