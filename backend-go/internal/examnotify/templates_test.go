package examnotify

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func f64(v float64) *float64 { return &v }
func i64(v int64) *int64     { return &v }

// Templates mirror exam-notification-templates.ts verbatim.
func TestObjectionToProfessor(t *testing.T) {
	v := ObjectionToProfessorVars{
		Course: "ریاضی", Exam: "میان‌ترم", Student: StudentLabel("علی رضایی", "40101"),
		CaseID: 7, GradingURL: "https://edu.example/admin/online-exams/3/grading",
		ReviewsURL: "https://edu.example/admin/exam-reviews",
	}
	want := "اعتراض به نمره — درس «ریاضی» — آزمون «میان‌ترم»\n" +
		"دانشجو: علی رضایی (40101)\nشمارهٔ پرونده: #7\n" +
		"برای مشاهدهٔ برگه، تصحیح مجدد آنلاین و ثبت پاسخ به سامانهٔ آموزشی مراجعه کنید:\n" +
		"صف تصحیح: https://edu.example/admin/online-exams/3/grading\n" +
		"اعتراض و بازبینی: https://edu.example/admin/exam-reviews"
	if got := ObjectionToProfessorText(v); got != want {
		t.Fatalf("got %q", got)
	}
	if got := ObjectionToProfessorInboxBody(v, "دلیل"); !strings.HasSuffix(got, "\n\nمتن اعتراض:\nدلیل") {
		t.Fatalf("inbox body %q", got)
	}
	// Offline: no exam suffix, no grading link.
	off := ObjectionToProfessorText(ObjectionToProfessorVars{Course: "فیزیک", Student: "سارا", CaseID: 8})
	if strings.Contains(off, "آزمون «") || strings.Contains(off, "صف تصحیح") {
		t.Fatalf("offline text %q", off)
	}
}

func TestAnsweredFinalizedPublishedSubmitted(t *testing.T) {
	ans := ObjectionAnsweredInboxBody(ObjectionAnsweredVars{
		Course: "ریاضی", Student: "علی (1)", CaseID: 7, Reply: "بررسی شد",
		PageURL: "https://edu.example/student/online-exams",
	})
	if !strings.HasPrefix(ans, "پاسخ استاد به اعتراض به نمره — درس «ریاضی»\n") ||
		!strings.HasSuffix(ans, "\n\nمتن پاسخ استاد:\nبررسی شد") {
		t.Fatalf("answered %q", ans)
	}
	fin := GradeFinalizedText(GradeFinalizedVars{
		Course: "ریاضی", Exam: "پایان‌ترم", Student: "علی (1)", Score: 17.5, Max: 20,
		AttemptID: i64(42), PageURL: "https://edu.example/student/online-exams",
	})
	want := "نمرهٔ آزمون «پایان‌ترم» نهایی شد: 17.5 از 20\nدرس: «ریاضی»\nدانشجو: علی (1)\n" +
		"کد تلاش: #42\nبرای مشاهدهٔ نتیجه به سامانهٔ آموزشی مراجعه کنید:\nhttps://edu.example/student/online-exams"
	if fin != want {
		t.Fatalf("finalized %q", fin)
	}
	pub := ResultsPublishedText(ResultsPublishedVars{
		Course: "ریاضی", Exam: "پایان‌ترم", Student: "علی (1)", Percentage: f64(85.5),
	})
	if pub != "نمرات آزمون «پایان‌ترم» منتشر شد: 85.5٪\nدرس: «ریاضی»\nدانشجو: علی (1)" {
		t.Fatalf("published %q", pub)
	}
	sub := ExamSubmittedText(ExamSubmittedVars{
		Course: "ریاضی", Exam: "پایان‌ترم", Student: "علی (1)",
		How: "پاسخ‌های شما با موفقیت ثبت شد.", AttemptID: i64(42),
	})
	if sub != "آزمون «پایان‌ترم» — درس «ریاضی»\nدانشجو: علی (1)\nپاسخ‌های شما با موفقیت ثبت شد. کد تلاش: #42" {
		t.Fatalf("submitted %q", sub)
	}
}

func TestOfflineTemplates(t *testing.T) {
	acc := OfflineObjectionDecisionText(OfflineObjectionDecisionVars{
		Course: "ریاضی", Student: "علی (1)", Decision: "ACCEPTED", GradeChanged: true,
		OldGrade: f64(10), NewGrade: f64(12.5), Note: "بازبینی شد",
		PageURL: "https://edu.example/student/transcript",
	})
	if !strings.Contains(acc, "بررسی و پذیرفته شد.\nدانشجو: علی (1)\nنمره از 10 به 12.5 تغییر کرد.\nیادداشت کارشناس: بازبینی شد") {
		t.Fatalf("accepted %q", acc)
	}
	rej := OfflineObjectionDecisionText(OfflineObjectionDecisionVars{
		Course: "ریاضی", Student: "علی (1)", Decision: "REJECTED", Note: "تأیید نشد",
	})
	if strings.Contains(rej, "نمره از") || !strings.Contains(rej, "بررسی و رد شد.") {
		t.Fatalf("rejected %q", rej)
	}
	appeal := GradeAppealResolvedText(GradeAppealResolvedVars{
		Course: "ریاضی", Student: "علی (1)", Decision: "ACCEPTED",
		NewGrade: f64(15), Reply: "اصلاح شد",
	})
	if appeal != "اعتراض شما به نمرهٔ درس «ریاضی» پذیرفته شد — نمرهٔ جدید: 15.\nدانشجو: علی (1)\nپاسخ استاد: اصلاح شد" {
		t.Fatalf("appeal %q", appeal)
	}
}

type fakeSettings struct {
	v   string
	err error
}

func (f fakeSettings) Get(context.Context, string) (string, error) { return f.v, f.err }

func TestSystemURLAndFileURL(t *testing.T) {
	ctx := context.Background()
	if got := SystemURL(ctx, fakeSettings{v: "https://edu.example/"}, "/student/online-exams"); got != "https://edu.example/student/online-exams" {
		t.Fatalf("system url %q", got)
	}
	if got := SystemURL(ctx, fakeSettings{err: errors.New("x")}, "/x"); got != "" {
		t.Fatalf("error → empty, got %q", got)
	}
	if got := SystemURL(ctx, nil, "/x"); got != "" {
		t.Fatalf("nil settings → empty, got %q", got)
	}
	if got := FileURL("exam-answers/1/2/a b.pdf"); got != "/api/v2/exam/file?key=exam-answers%2F1%2F2%2Fa+b.pdf" {
		t.Fatalf("file url %q", got)
	}
}

func TestIsGradedAttempt(t *testing.T) {
	// grade-objection-flow.test.ts parity
	if IsGradedAttempt("SUBMITTED", f64(1)) || IsGradedAttempt("GRADING", f64(5)) {
		t.Fatal("SUBMITTED/GRADING with auto score is not graded")
	}
	if !IsGradedAttempt("GRADED", f64(1)) || !IsGradedAttempt("PUBLISHED", f64(12.5)) {
		t.Fatal("GRADED/PUBLISHED with score is graded")
	}
	if IsGradedAttempt("GRADED", nil) {
		t.Fatal("GRADED without score is not graded")
	}
}
