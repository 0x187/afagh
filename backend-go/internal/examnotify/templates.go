// ═══ قالب‌های متن اعلان‌ها و پیام‌های آزمون و اعتراض به نمره ═══
//
// Port of afagh-next/src/lib/exam-notification-templates.ts (+ exam-file-url.ts
// and grade-objection-core isGradedAttempt). ✅ محل ویرایش کلمات: همین فایل.
// هر متنی که برای اعتراض/نمره/نتیجهٔ آزمون (آنلاین و آفلاین) به استاد یا
// دانشجو می‌رود — در پیام‌رسان‌ها، زنگ اعلان و مرکز پیام — از همین توابع
// ساخته می‌شود. Persian wording is verbatim from the Next templates.
//
// متغیرها: course = نام درس، exam = عنوان آزمون (آفلاین: خالی)،
// student = «نام (شمارهٔ دانشجویی)»، caseId = شمارهٔ پروندهٔ اعتراض،
// gradingUrl/reviewsUrl/pageUrl = نشانی کامل صفحه در سامانهٔ آموزشی.
package examnotify

import (
	"context"
	"math"
	"net/url"
	"strconv"
	"strings"
)

// SettingsGetter is the slice of settings.Store the templates need.
type SettingsGetter interface {
	Get(ctx context.Context, key string) (string, error)
}

// SystemURL mirrors examSystemUrl: نشانی کامل یک صفحهٔ سامانهٔ آموزشی
// (خالی اگر PUBLIC_BASE_URL تنظیم نشده/خوانده نشود).
func SystemURL(ctx context.Context, settings SettingsGetter, path string) string {
	if settings == nil {
		return ""
	}
	base, err := settings.Get(ctx, "PUBLIC_BASE_URL")
	if err != nil {
		return ""
	}
	base = strings.TrimRight(base, "/")
	if base == "" {
		return ""
	}
	return base + path
}

// StudentLabel mirrors examStudentLabel: «نام (شمارهٔ دانشجویی)».
func StudentLabel(name, studentCode string) string {
	if studentCode != "" {
		return name + " (" + studentCode + ")"
	}
	return name
}

// Number formats a score like JS template interpolation (`${score}`).
func Number(v float64) string {
	return strconv.FormatFloat(v, 'f', -1, 64)
}

// NumberPtr renders an optional JS number; nil → fallback (template `?? '—'`).
func NumberPtr(v *float64, fallback string) string {
	if v == nil {
		return fallback
	}
	return Number(*v)
}

func joinLines(lines ...string) string {
	kept := lines[:0]
	for _, l := range lines {
		if l != "" {
			kept = append(kept, l)
		}
	}
	return strings.Join(kept, "\n")
}

func examSuffix(exam string) string {
	if exam == "" {
		return ""
	}
	return " — آزمون «" + exam + "»"
}

// ── ۱) اعتراض به نمره → استاد (آنلاین و آفلاین) ──

type ObjectionToProfessorVars struct {
	Course     string
	Exam       string // empty for offline
	Student    string
	CaseID     int64
	GradingURL string
	ReviewsURL string
}

// ObjectionToProfessorText: خلاصهٔ اعلان (زنگ + پیام‌رسان‌ها) برای استاد.
func ObjectionToProfessorText(v ObjectionToProfessorVars) string {
	grading, reviews := "", ""
	if v.GradingURL != "" {
		grading = "صف تصحیح: " + v.GradingURL
	}
	if v.ReviewsURL != "" {
		reviews = "اعتراض و بازبینی: " + v.ReviewsURL
	}
	return joinLines(
		"اعتراض به نمره — درس «"+v.Course+"»"+examSuffix(v.Exam),
		"دانشجو: "+v.Student,
		"شمارهٔ پرونده: #"+strconv.FormatInt(v.CaseID, 10),
		"برای مشاهدهٔ برگه، تصحیح مجدد آنلاین و ثبت پاسخ به سامانهٔ آموزشی مراجعه کنید:",
		grading,
		reviews,
	)
}

// ObjectionToProfessorInboxBody: متن کامل پیام مرکز پیام استاد.
func ObjectionToProfessorInboxBody(v ObjectionToProfessorVars, reason string) string {
	return ObjectionToProfessorText(v) + "\n\nمتن اعتراض:\n" + reason
}

// ── ۲) پاسخ استاد به اعتراض → دانشجو ──

type ObjectionAnsweredVars struct {
	Course  string
	Exam    string
	Student string
	CaseID  int64
	Reply   string
	PageURL string
}

func ObjectionAnsweredText(v ObjectionAnsweredVars) string {
	return joinLines(
		"پاسخ استاد به اعتراض به نمره — درس «"+v.Course+"»"+examSuffix(v.Exam),
		"دانشجو: "+v.Student,
		"شمارهٔ پرونده: #"+strconv.FormatInt(v.CaseID, 10),
		"برای مشاهدهٔ پاسخ به سامانهٔ آموزشی مراجعه کنید:",
		v.PageURL,
	)
}

func ObjectionAnsweredInboxBody(v ObjectionAnsweredVars) string {
	return ObjectionAnsweredText(v) + "\n\nمتن پاسخ استاد:\n" + v.Reply
}

// ── ۳) ثبت نهایی نمره → دانشجو ──

type GradeFinalizedVars struct {
	Course    string
	Exam      string
	Student   string
	Score     float64
	Max       float64
	AttemptID *int64
	PageURL   string
}

func GradeFinalizedText(v GradeFinalizedVars) string {
	attempt, page := "", ""
	if v.AttemptID != nil {
		attempt = "کد تلاش: #" + strconv.FormatInt(*v.AttemptID, 10)
	}
	if v.PageURL != "" {
		page = "برای مشاهدهٔ نتیجه به سامانهٔ آموزشی مراجعه کنید:\n" + v.PageURL
	}
	return joinLines(
		"نمرهٔ آزمون «"+v.Exam+"» نهایی شد: "+Number(v.Score)+" از "+Number(v.Max),
		"درس: «"+v.Course+"»",
		"دانشجو: "+v.Student,
		attempt,
		page,
	)
}

// ── ۴) انتشار نتایج آزمون → دانشجو ──

type ResultsPublishedVars struct {
	Course     string
	Exam       string
	Student    string
	Percentage *float64
	PageURL    string
}

func ResultsPublishedText(v ResultsPublishedVars) string {
	head := "نمرات آزمون «" + v.Exam + "» منتشر شد"
	if v.Percentage != nil {
		head += ": " + Number(*v.Percentage) + "٪"
	}
	page := ""
	if v.PageURL != "" {
		page = "برای مشاهدهٔ نتیجه به سامانهٔ آموزشی مراجعه کنید:\n" + v.PageURL
	}
	return joinLines(head, "درس: «"+v.Course+"»", "دانشجو: "+v.Student, page)
}

// ── ۵) ثبت ارسال پاسخ آزمون → دانشجو ──

type ExamSubmittedVars struct {
	Course    string
	Exam      string
	Student   string
	How       string
	AttemptID *int64
	PageURL   string
}

func ExamSubmittedText(v ExamSubmittedVars) string {
	student, page := "", ""
	if v.Student != "" {
		student = "دانشجو: " + v.Student
	}
	how := v.How
	if v.AttemptID != nil {
		how += " کد تلاش: #" + strconv.FormatInt(*v.AttemptID, 10)
	}
	if v.PageURL != "" {
		page = "برای مشاهدهٔ آزمون به سامانهٔ آموزشی مراجعه کنید:\n" + v.PageURL
	}
	return joinLines("آزمون «"+v.Exam+"» — درس «"+v.Course+"»", student, how, page)
}

// ── ۶) تصمیم دربارهٔ اعتراض آفلاین (کارشناس آموزش) → دانشجو ──

type OfflineObjectionDecisionVars struct {
	Course       string
	Student      string
	Decision     string // ACCEPTED | REJECTED
	GradeChanged bool
	OldGrade     *float64
	NewGrade     *float64
	Note         string
	PageURL      string
}

func OfflineObjectionDecisionText(v OfflineObjectionDecisionVars) string {
	gradeLine := ""
	if v.Decision == "ACCEPTED" {
		if v.GradeChanged {
			gradeLine = "نمره از " + NumberPtr(v.OldGrade, "—") + " به " + NumberPtr(v.NewGrade, "—") + " تغییر کرد."
		} else {
			shown := v.NewGrade
			if shown == nil {
				shown = v.OldGrade
			}
			gradeLine = "نمره بدون تغییر ماند (" + NumberPtr(shown, "—") + ")."
		}
	}
	head := "اعتراض شما به نمرهٔ درس «" + v.Course + "» بررسی و رد شد."
	if v.Decision == "ACCEPTED" {
		head = "اعتراض شما به نمرهٔ درس «" + v.Course + "» بررسی و پذیرفته شد."
	}
	page := ""
	if v.PageURL != "" {
		page = "برای مشاهدهٔ کارنامه به سامانهٔ آموزشی مراجعه کنید:\n" + v.PageURL
	}
	return joinLines(head, "دانشجو: "+v.Student, gradeLine, "یادداشت کارشناس: "+v.Note, page)
}

// ── ۷) پاسخ استاد به اعتراض نمرهٔ موقت (آفلاین) → دانشجو ──

type GradeAppealResolvedVars struct {
	Course   string
	Student  string
	Decision string // ACCEPTED | REJECTED
	NewGrade *float64
	Reply    string
	PageURL  string
}

func GradeAppealResolvedText(v GradeAppealResolvedVars) string {
	var head string
	if v.Decision == "ACCEPTED" {
		head = "اعتراض شما به نمرهٔ درس «" + v.Course + "» پذیرفته شد"
		if v.NewGrade != nil {
			head += " — نمرهٔ جدید: " + Number(*v.NewGrade)
		}
		head += "."
	} else {
		head = "اعتراض شما به نمرهٔ درس «" + v.Course + "» رد شد."
	}
	page := ""
	if v.PageURL != "" {
		page = "برای مشاهدهٔ کارنامه به سامانهٔ آموزشی مراجعه کنید:\n" + v.PageURL
	}
	return joinLines(head, "دانشجو: "+v.Student, "پاسخ استاد: "+v.Reply, page)
}

// ── فایل آزمون از طریق اپ (exam-file-url.ts) ──

// FileURL is the browser-facing app-proxy link for exam answer/webcam files.
// presignGet returns the docker-internal MinIO host, unreachable from the
// browser, so files stream through /api/v2/exam/file with session auth
// (Next: /api/exam/file).
func FileURL(key string) string {
	return "/api/v2/exam/file?key=" + url.QueryEscape(key)
}

// ── قفل اعتراض به تصحیح کامل استاد (grade-objection-core) ──

// IsGradedAttempt mirrors isGradedAttempt: submit writes the auto score even
// while essay questions await manual grading (SUBMITTED/GRADING), so only
// GRADED/PUBLISHED with a finite score counts as fully graded.
func IsGradedAttempt(status string, score *float64) bool {
	if status != "GRADED" && status != "PUBLISHED" {
		return false
	}
	if score == nil {
		return false
	}
	return !math.IsNaN(*score) && !math.IsInf(*score, 0)
}
