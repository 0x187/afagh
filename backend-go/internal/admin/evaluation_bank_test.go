package admin

import (
	"math"
	"strings"
	"testing"
)

func TestParseEvalOptionsText(t *testing.T) {
	opts := ParseEvalOptionsText("کم|1\nمتوسط=3\nزیاد:5\n\nبدون امتیاز\nبد:abc")
	if len(opts) != 5 {
		t.Fatalf("len = %d, want 5 (%+v)", len(opts), opts)
	}
	if opts[0].Label != "کم" || opts[0].ScoreValue != 1 {
		t.Errorf("opt0 = %+v", opts[0])
	}
	if opts[1].ScoreValue != 3 || opts[2].ScoreValue != 5 {
		t.Errorf("separators: %+v", opts)
	}
	if !math.IsNaN(opts[3].ScoreValue) || !math.IsNaN(opts[4].ScoreValue) {
		t.Errorf("missing/invalid score must be NaN: %+v", opts[3:])
	}
	// Label containing a colon keeps everything before the last separator.
	opts = ParseEvalOptionsText("نسبت ۱:۲|4")
	if opts[0].Label != "نسبت ۱:۲" || opts[0].ScoreValue != 4 {
		t.Errorf("last-separator split: %+v", opts[0])
	}
}

func TestValidateEvalQuestion(t *testing.T) {
	valid := EvalQuestionInput{
		QuestionText: "تسلط استاد", QuestionType: "SCALE", Weight: 1.2,
		Options: []EvalOptionInput{{"کم", 1}, {"زیاد", 5}},
	}
	if errs := ValidateEvalQuestion(valid); len(errs) != 0 {
		t.Errorf("valid question rejected: %v", errs)
	}
	text := EvalQuestionInput{QuestionText: "نظر آزاد", QuestionType: "TEXT", Weight: 1}
	if errs := ValidateEvalQuestion(text); len(errs) != 0 {
		t.Errorf("valid TEXT rejected: %v", errs)
	}
	text.Options = []EvalOptionInput{{"کم", 1}}
	if errs := ValidateEvalQuestion(text); len(errs) == 0 {
		t.Error("TEXT with options must be rejected")
	}
	dup := valid
	dup.Options = []EvalOptionInput{{"کم", 1}, {"کم", 1}}
	errs := ValidateEvalQuestion(dup)
	joined := strings.Join(errs, " ")
	if !strings.Contains(joined, "گزینه تکراری") || !strings.Contains(joined, "امتیاز تکراری") {
		t.Errorf("duplicate label/score not reported: %v", errs)
	}
	one := valid
	one.Options = []EvalOptionInput{{"کم", 1}}
	if errs := ValidateEvalQuestion(one); len(errs) == 0 {
		t.Error("single option must be rejected")
	}
	bad := EvalQuestionInput{QuestionText: " ", QuestionType: "MULTI", Weight: 0}
	if errs := ValidateEvalQuestion(bad); len(errs) < 3 {
		t.Errorf("empty text/type/weight must all fail: %v", errs)
	}
	nanScore := valid
	nanScore.Options = []EvalOptionInput{{"کم", math.NaN()}, {"زیاد", 5}}
	if errs := ValidateEvalQuestion(nanScore); len(errs) == 0 {
		t.Error("NaN score must be rejected")
	}
}

func TestValidateEvalFormHeadAndAssignment(t *testing.T) {
	if errs := ValidateEvalFormHead("ارزشیابی استاد", "PROFESSOR"); len(errs) != 0 {
		t.Errorf("valid head rejected: %v", errs)
	}
	if errs := ValidateEvalFormHead("", "STUDENT"); len(errs) != 2 {
		t.Errorf("empty title + bad target: %v", errs)
	}
	dept := int64(3)
	if errs := ValidateEvalAssignment(1, "CLASSROOM", &dept, "عملی"); len(errs) != 0 {
		t.Errorf("valid assignment rejected: %v", errs)
	}
	zero := int64(0)
	if errs := ValidateEvalAssignment(0, "X", &zero, strings.Repeat("ا", 51)); len(errs) != 4 {
		t.Errorf("bad assignment: %v", errs)
	}
}

func TestEvalPublishCheckAndStatus(t *testing.T) {
	if ComputeEvalFormStatus(0) != "DRAFT" || ComputeEvalFormStatus(2) != "PUBLISHED" {
		t.Error("status inference wrong")
	}
	q := EvalQuestionInput{
		QuestionText: "سؤال", QuestionType: "SINGLE_CHOICE", Weight: 1,
		Options: []EvalOptionInput{{"بله", 1}, {"خیر", 0}},
	}
	if errs := EvalPublishCheck("فرم", "PROFESSOR", []EvalQuestionInput{q}); len(errs) != 0 {
		t.Errorf("publishable form rejected: %v", errs)
	}
	if errs := EvalPublishCheck("فرم", "PROFESSOR", nil); len(errs) == 0 {
		t.Error("form without questions must not publish")
	}
	if errs := EvalPublishCheck("فرم", "PROFESSOR", []EvalQuestionInput{q, q}); len(errs) == 0 {
		t.Error("duplicate question text must block publish")
	}
}
