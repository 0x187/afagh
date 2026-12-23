package onlineexam

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestComputeExamWindowCapsAtEndAt(t *testing.T) {
	start := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	end := start.Add(45 * time.Minute)
	w := ComputeExamWindow(start, 60, &end, 0, 60)
	if !w.ExpiresAt.Equal(end) {
		t.Fatalf("expires=%v want %v", w.ExpiresAt, end)
	}
	if !w.GraceEndsAt.Equal(end.Add(60 * time.Second)) {
		t.Fatalf("grace=%v", w.GraceEndsAt)
	}
	// extra time percent extends duration when no hard end
	w2 := ComputeExamWindow(start, 60, nil, 50, 0)
	if !w2.ExpiresAt.Equal(start.Add(90 * time.Minute)) {
		t.Fatalf("extra expires=%v", w2.ExpiresAt)
	}
}

func TestShuffleDeterministic(t *testing.T) {
	in := []int{1, 2, 3, 4, 5, 6, 7, 8}
	a := ShuffleWithSeed(in, "seed:q:0")
	b := ShuffleWithSeed(in, "seed:q:0")
	for i := range a {
		if a[i] != b[i] {
			t.Fatalf("nondeterministic shuffle %v vs %v", a, b)
		}
	}
	seen := map[int]bool{}
	for _, v := range a {
		seen[v] = true
	}
	if len(seen) != len(in) {
		t.Fatalf("shuffle lost items %v", a)
	}
}

func TestGradeChoicePartialCredit(t *testing.T) {
	snap := QuestionSnapshot{Type: "MCQ_MULTI", PartialCreditMode: "PROPORTIONAL",
		AnswerKey: &AnswerKey{Kind: "CHOICE", CorrectLabels: []string{"A", "C"}}}
	r := GradeQuestion(snap, &StudentAnswer{Kind: "CHOICE", Selected: []string{"A", "B"}}, 4)
	// (1 correct - 1 wrong)/2 = 0
	if r.Score == nil || *r.Score != 0 {
		t.Fatalf("score=%v", r.Score)
	}
	r = GradeQuestion(snap, &StudentAnswer{Kind: "CHOICE", Selected: []string{"A"}}, 4)
	if r.Score == nil || *r.Score != 2 {
		t.Fatalf("half score=%v", r.Score)
	}
	r = GradeQuestion(snap, nil, 4)
	if r.Score == nil || *r.Score != 0 || r.NeedsManual {
		t.Fatalf("blank=%+v", r)
	}
}

func TestGradeEssayNeedsManualAndDescriptionZero(t *testing.T) {
	if r := GradeQuestion(QuestionSnapshot{Type: "ESSAY"}, nil, 5); !r.NeedsManual || r.Score != nil {
		t.Fatalf("essay=%+v", r)
	}
	if r := GradeQuestion(QuestionSnapshot{Type: "DESCRIPTION"}, nil, 0); r.NeedsManual || r.Score == nil || *r.Score != 0 {
		t.Fatalf("description=%+v", r)
	}
	if r := GradeQuestion(QuestionSnapshot{Type: "CODE"}, nil, 5); !r.NeedsManual {
		t.Fatalf("code must need manual")
	}
}

func TestGradeShortAnswerPersianNormalization(t *testing.T) {
	snap := QuestionSnapshot{Type: "SHORT_ANSWER",
		AnswerKey: &AnswerKey{Kind: "TEXT", AcceptedText: []string{"نیوتن", "متد*"}}}
	r := GradeQuestion(snap, &StudentAnswer{Kind: "TEXT", Text: "نيوتن"}, 2) // Arabic yeh
	if r.Score == nil || *r.Score != 2 {
		t.Fatalf("arabic yeh score=%v", r.Score)
	}
	r = GradeQuestion(snap, &StudentAnswer{Kind: "TEXT", Text: "متدولوژی"}, 2)
	if r.Score == nil || *r.Score != 2 {
		t.Fatalf("wildcard score=%v", r.Score)
	}
}

func TestGradeNumericPersianDigits(t *testing.T) {
	snap := QuestionSnapshot{Type: "NUMERICAL",
		AnswerKey: &AnswerKey{Kind: "NUMERIC", AcceptedNums: []float64{36}, Tolerance: 0.5}}
	r := GradeQuestion(snap, &StudentAnswer{Kind: "NUMERIC", Value: "۳۶"}, 1)
	if r.Score == nil || *r.Score != 1 {
		t.Fatalf("score=%v", r.Score)
	}
}

func TestIntegrityScoreCap(t *testing.T) {
	events := []string{"TAB_BLUR", "TAB_BLUR", "TAB_BLUR", "TAB_BLUR", "TAB_BLUR", "SEB_MISMATCH"}
	// TAB_BLUR capped at 3*2=6, SEB_MISMATCH=15 → 79
	if got := IntegrityScore(events); got != 79 {
		t.Fatalf("integrity=%d want 79", got)
	}
	if NormalizeEventType("bogus") != "OTHER" {
		t.Fatal("unknown event must normalize to OTHER")
	}
	if SeverityFor("SEB_MISMATCH") != "HIGH" || SeverityFor("TAB_BLUR") != "WARN" {
		t.Fatal("severity mapping wrong")
	}
}

func TestAttemptAndExamTransitions(t *testing.T) {
	if !CanTransitionAttempt("IN_PROGRESS", "GRADED") || CanTransitionAttempt("PUBLISHED", "VOIDED") {
		t.Fatal("attempt transitions wrong")
	}
	if !CanTransitionExam("PUBLISHED", "DRAFT") || CanTransitionExam("RUNNING", "DRAFT") {
		t.Fatal("exam transitions wrong")
	}
	if CanTransitionExam("BOGUS", "DRAFT") {
		t.Fatal("unknown status must fail closed")
	}
}

func TestResultVisibility(t *testing.T) {
	now := time.Now()
	if IsResultVisible("AFTER_PUBLISH", "CLOSED", "GRADED", &now) {
		t.Fatal("AFTER_PUBLISH must hide until PUBLISHED")
	}
	if !IsResultVisible("AFTER_PUBLISH", "CLOSED", "PUBLISHED", &now) {
		t.Fatal("PUBLISHED attempt must show")
	}
	if IsResultVisible("NEVER", "CLOSED", "PUBLISHED", &now) {
		t.Fatal("NEVER must hide")
	}
	if IsResultVisible("IMMEDIATE", "PUBLISHED", "IN_PROGRESS", nil) {
		t.Fatal("unsubmitted must hide")
	}
}

func TestSanitizeNeverLeaksKey(t *testing.T) {
	mk := "تهران"
	snap := QuestionSnapshot{Type: "MATCHING", Stem: "جور کنید", Options: []QuestionOption{
		{Label: "A", Body: "ایران", IsCorrect: true, MatchKey: &mk},
		{Label: "B", Body: "فرانسه", MatchKey: func() *string { s := "پاریس"; return &s }()},
	}, AnswerKey: &AnswerKey{Kind: "MATCH", Pairs: map[string]string{"A": "تهران"}}}
	render := BuildRenderMap(snap, false, "seed")
	q := SanitizeQuestion(snap, render)
	raw, _ := json.Marshal(q)
	for _, leak := range []string{"isCorrect", "matchKey", "answerKey"} {
		if strings.Contains(string(raw), leak) {
			t.Fatalf("sanitized question leaks %s: %s", leak, raw)
		}
	}
	if len(q.Targets) != 2 {
		t.Fatalf("targets=%v", q.Targets)
	}
	// match answer resolves target ids back to bodies
	ans := ResolveMatchAnswer(&StudentAnswer{Kind: "MATCH", Pairs: map[string]string{"A": q.Targets[0].ID}}, render)
	if ans.Pairs["A"] != q.Targets[0].Body {
		t.Fatalf("resolve=%v", ans.Pairs)
	}
}

func TestAnswerShapeValidation(t *testing.T) {
	if !IsValidAnswerShape(json.RawMessage(`{"kind":"CHOICE","selected":["A"]}`)) {
		t.Fatal("valid choice rejected")
	}
	if IsValidAnswerShape(json.RawMessage(`{"kind":"HACK","selected":[]}`)) {
		t.Fatal("unknown kind accepted")
	}
	if IsValidAnswerShape(json.RawMessage(`{"kind":"TEXT","text":123}`)) {
		t.Fatal("non-string text accepted")
	}
}

func TestSebVerify(t *testing.T) {
	t.Setenv("AFAGH_SEB_SECRET", "test-secret")
	configKey, examKey, err := DeriveExamKeys(42)
	if err != nil {
		t.Fatal(err)
	}
	url := "https://example.ac.ir/api/v2/exam/attempt/7/answer"
	body := []byte(`{"x":1}`)
	reqHash := ComputeRequestHash(examKey, url, body)
	res, err := VerifySebRequest(HashKey(configKey), reqHash, 42, url, body, "", "", "STRICT")
	if err != nil || !res.OK {
		t.Fatalf("valid SEB rejected: %+v %v", res, err)
	}
	res, _ = VerifySebRequest("", "", 42, url, body, "", "", "STRICT")
	if res.OK || res.Reason != "MISSING_HEADERS" {
		t.Fatalf("missing headers: %+v", res)
	}
	res, _ = VerifySebRequest(HashKey("wrong"), reqHash, 42, url, body, "", "", "STRICT")
	if res.OK || res.Reason != "CONFIG_MISMATCH" || res.Severity != "HIGH" {
		t.Fatalf("config mismatch: %+v", res)
	}
	res, _ = VerifySebRequest("", "", 42, url, body, "", "", "BASIC")
	if !res.OK || res.Reason != "NOT_STRICT" {
		t.Fatalf("basic must pass: %+v", res)
	}
	xml, err := BuildSebConfigXML(42, "آزمون <تست>", "https://example.ac.ir/student/online-exams", "https://example.ac.ir", "")
	if err != nil || !strings.Contains(xml, "browserExamKey") || strings.Contains(xml, "<تست>") {
		t.Fatalf("seb xml bad: %v", err)
	}
}

func TestParseJalaliDateTime(t *testing.T) {
	got := ParseJalaliDateTime("1405/10/20 09:00")
	if got == nil {
		t.Fatal("parse failed")
	}
	// Tehran 09:00 = UTC 05:30
	if got.Hour() != 5 || got.Minute() != 30 {
		t.Fatalf("tehran offset wrong: %v", got)
	}
	if back := FormatJalaliInput(got); back != "1405/10/20 09:00" {
		t.Fatalf("round trip %q", back)
	}
	if ParseJalaliDateTime("garbage") != nil {
		t.Fatal("garbage must be nil")
	}
}

func TestNormalizeBankQuestion(t *testing.T) {
	n, errMsg := NormalizeBankQuestion(BankQuestionInput{
		Type: "MCQ_SINGLE", Stem: "پایتخت ایران؟", Score: 2,
		Options: []BankOptionInput{{Body: "تهران", IsCorrect: true}, {Body: "قم"}},
	})
	if errMsg != "" || n.Key == nil || n.Key.CorrectLabels[0] != "A" {
		t.Fatalf("normalize=%+v err=%s", n, errMsg)
	}
	if _, errMsg := NormalizeBankQuestion(BankQuestionInput{
		Type: "MCQ_SINGLE", Stem: "سؤال؟", Score: 1,
		Options: []BankOptionInput{{Body: "الف", IsCorrect: true}, {Body: "ب", IsCorrect: true}},
	}); errMsg == "" {
		t.Fatal("two correct in single must fail")
	}
}

func TestImportCSVAndXLSX(t *testing.T) {
	csvText := "نوع سؤال,صورت سؤال,گزینه 1,گزینه 2,پاسخ صحیح,پاسخ,بارم\n" +
		"چندگزینه‌ای,پایتخت ایران؟,تهران,قم,A,,2\n" +
		"پاسخ کوتاه,واحد نیرو؟,,,,نیوتن|Newton,1\n" +
		"ناشناخته,سؤال؟,,,,,1\n"
	res := ParseQuestionImport("q.csv", []byte(csvText))
	if len(res.HeaderErrors) > 0 {
		t.Fatalf("header errors %v", res.HeaderErrors)
	}
	if res.Total != 3 || !res.Rows[0].OK || !res.Rows[1].OK || res.Rows[2].OK {
		t.Fatalf("rows=%+v", res.Rows)
	}
	if res.Rows[0].Question.AnswerKey.CorrectLabels[0] != "A" {
		t.Fatalf("key=%+v", res.Rows[0].Question.AnswerKey)
	}
	// xlsx round trip through our writer
	buf, err := WriteXLSX([][]string{
		{"نوع سؤال", "صورت سؤال", "گزینه 1", "گزینه 2", "پاسخ صحیح"},
		{"چندگزینه‌ای", "پایتخت؟", "تهران", "قم", "A"},
	})
	if err != nil {
		t.Fatal(err)
	}
	res = ParseQuestionImport("q.xlsx", buf)
	if res.Total != 1 || !res.Rows[0].OK {
		t.Fatalf("xlsx rows=%+v header=%v", res.Rows, res.HeaderErrors)
	}
}

func TestValidateSettingsStrictNeedsWebcam(t *testing.T) {
	r := ValidateExamSettings(ExamSettingsInput{
		Title: "آزمون پایان‌ترم", DeliveryMode: "WINDOWED", DurationMinutes: 60,
		GraceSeconds: 60, AttemptsAllowed: 1, QuestionsPerPage: 1,
		LockdownLevel: "STRICT", WebcamRequired: false,
	})
	if r.OK {
		t.Fatal("STRICT without webcam must fail")
	}
}
