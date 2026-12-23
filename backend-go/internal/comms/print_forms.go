package comms

// Print forms (registration/commitment/confirmation) — port of
// print-forms-core.ts as used by the applicant receipt print-forms page.

import (
	"fmt"
	"strings"
	"time"
)

const PrintFormVersion = "1.0"

var PrintFormKinds = []string{"REGISTRATION", "COMMITMENT", "CONFIRMATION"}

type PrintKindMeta struct {
	Title, Hint, Intro string
	Clauses            []string
	SignatureLabels    []string
}

var PrintKindMetas = map[string]PrintKindMeta{
	"REGISTRATION": {
		Title: "فرم ثبت‌نام دانشجو", Hint: "ثبت و تأیید اطلاعات ثبت‌نام دانشجو در دانشگاه.",
		Intro: "این فرم برای ثبت و تأیید اطلاعات ثبت‌نام دانشجو در دانشگاه صادر می‌شود.",
		Clauses: []string{
			"صحت اطلاعات هویتی و تحصیلی درج‌شده در این فرم را تأیید می‌کنم.",
			"متعهد می‌شوم مقررات آموزشی و انضباطی دانشگاه را رعایت کنم.",
			"متعهد می‌شوم شهریه و هزینه‌های قانونی را در مهلت مقرر پرداخت کنم.",
		},
		SignatureLabels: []string{"دانشجو", "کارشناس آموزش", "مدیر آموزش"},
	},
	"COMMITMENT": {
		Title: "فرم تعهد دانشجو", Hint: "ثبت تعهد دانشجو نسبت به مقررات و ضوابط دانشگاه.",
		Intro: "این فرم برای ثبت تعهد دانشجو نسبت به مقررات و ضوابط دانشگاه صادر می‌شود.",
		Clauses: []string{
			"متعهد می‌شوم مقررات آموزشی، انضباطی و مالی دانشگاه را رعایت کنم.",
			"مسئولیت صحت اطلاعات ارائه‌شده به دانشگاه را می‌پذیرم.",
			"متعهد می‌شوم در حفظ اموال و امکانات دانشگاه کوشا باشم و خسارت‌های احتمالی را طبق مقررات جبران کنم.",
		},
		SignatureLabels: []string{"دانشجو", "کارشناس آموزش", "مدیر آموزش"},
	},
	"CONFIRMATION": {
		Title: "فرم تأییدیهٔ اطلاعات دانشجو", Hint: "تأیید اطلاعات تحصیلی دانشجو بر اساس پروندهٔ دانشگاه.",
		Intro: "بدین‌وسیله صحت اطلاعات تحصیلی دانشجو در پروندهٔ دانشگاه تأیید می‌شود.",
		Clauses: []string{
			"اطلاعات مندرج در این تأییدیه بر اساس پروندهٔ دانشجو در دانشگاه است.",
			"این تأییدیه صرفاً برای ارائه به مراجع ذی‌ربط صادر شده و جایگزین مدرک تحصیلی نیست.",
		},
		SignatureLabels: []string{"دانشجو", "کارشناس آموزش", "مدیر آموزش"},
	},
}

func ValidPrintKind(k string) bool {
	_, ok := PrintKindMetas[k]
	return ok
}

type printField struct {
	key, label string
	sensitive  bool
}

var printFieldDefs = map[string]printField{
	"fullName":        {"fullName", "نام و نام خانوادگی", false},
	"fatherName":      {"fatherName", "نام پدر", false},
	"nationalCode":    {"nationalCode", "کد ملی", true},
	"birthCertNo":     {"birthCertNo", "شمارهٔ شناسنامه", true},
	"birthCertSeries": {"birthCertSeries", "سری شناسنامه", true},
	"mobile":          {"mobile", "تلفن همراه", true},
	"email":           {"email", "پست الکترونیکی", true},
	"address":         {"address", "نشانی", true},
	"postalCode":      {"postalCode", "کد پستی", true},
	"studentCode":     {"studentCode", "شمارهٔ دانشجویی", false},
	"major":           {"major", "رشته", false},
	"degree":          {"degree", "مقطع", false},
	"entryYear":       {"entryYear", "سال ورود", false},
	"termTitle":       {"termTitle", "نیمسال جاری", false},
	"statusTitle":     {"statusTitle", "وضعیت تحصیلی", false},
}

var printFieldKeys = map[string][]string{
	"REGISTRATION": {"fullName", "fatherName", "nationalCode", "birthCertNo", "birthCertSeries", "mobile", "email", "address", "postalCode", "studentCode", "major", "degree", "entryYear"},
	"COMMITMENT":   {"fullName", "nationalCode", "mobile", "address", "studentCode", "major", "degree", "termTitle", "statusTitle"},
	"CONFIRMATION": {"fullName", "nationalCode", "studentCode", "major", "degree", "entryYear", "termTitle", "statusTitle"},
}

// PrintStudent is the print-form data bag (applicant: studentCode = tracking code).
type PrintStudent map[string]string

type PrintRow struct {
	Key       string `json:"key"`
	Label     string `json:"label"`
	Value     string `json:"value"`
	Sensitive bool   `json:"sensitive"`
}

func maskTail(s string, keep int) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	r := []rune(s)
	if len(r) <= keep {
		return strings.Repeat("*", len(r))
	}
	return strings.Repeat("*", len(r)-keep) + string(r[len(r)-keep:])
}

func printDisplayValue(key, value, copyKind string) string {
	raw := strings.TrimSpace(value)
	if raw == "" {
		return "—"
	}
	if copyKind != "UNOFFICIAL" || !printFieldDefs[key].sensitive {
		return raw
	}
	switch key {
	case "nationalCode", "mobile", "postalCode":
		if m := maskTail(raw, 4); m != "" {
			return m
		}
	case "birthCertNo", "birthCertSeries":
		if m := maskTail(raw, 2); m != "" {
			return m
		}
	default: // address, email
		return "********"
	}
	return "—"
}

// BuildPrintRows mirrors buildPrintFormRows.
func BuildPrintRows(kind, copyKind string, student PrintStudent) []PrintRow {
	keys := printFieldKeys[kind]
	if keys == nil {
		keys = printFieldKeys["REGISTRATION"]
	}
	rows := make([]PrintRow, 0, len(keys))
	for _, k := range keys {
		def := printFieldDefs[k]
		rows = append(rows, PrintRow{k, def.label, printDisplayValue(k, student[k], copyKind), def.sensitive})
	}
	return rows
}

// ValidatePrintInput mirrors validatePrintFormInput; returns resolved kind/copy.
func ValidatePrintInput(kind, copyKind string, student PrintStudent) (string, string, []string) {
	var errs []string
	if !ValidPrintKind(kind) {
		errs = append(errs, "نوع فرم نامعتبر است.")
		kind = ""
	}
	if copyKind == "" {
		copyKind = "OFFICIAL"
	} else if copyKind != "OFFICIAL" && copyKind != "UNOFFICIAL" {
		errs = append(errs, "نوع نسخهٔ کپی نامعتبر است.")
		copyKind = ""
	}
	if student == nil {
		errs = append(errs, "دانشجو انتخاب نشده است.")
	} else {
		if strings.TrimSpace(student["fullName"]) == "" {
			errs = append(errs, "نام و نام خانوادگی دانشجو الزامی است.")
		}
		if strings.TrimSpace(student["studentCode"]) == "" {
			errs = append(errs, "شمارهٔ دانشجویی الزامی است.")
		}
		if strings.TrimSpace(student["major"]) == "" {
			errs = append(errs, "رشتهٔ تحصیلی الزامی است.")
		}
		if copyKind == "OFFICIAL" && strings.TrimSpace(student["nationalCode"]) == "" {
			errs = append(errs, "کد ملی برای نسخهٔ رسمی الزامی است.")
		}
	}
	return kind, copyKind, errs
}

type PrintMeta struct {
	Kind                string   `json:"kind"`
	Title               string   `json:"title"`
	Copy                string   `json:"copy"`
	CopyLabel           string   `json:"copyLabel"`
	Version             string   `json:"version"`
	GeneratedAtIso      string   `json:"generatedAtIso"`
	GeneratedAtJalali   string   `json:"generatedAtJalali"`
	GeneratedDateJalali string   `json:"generatedDateJalali"`
	WatermarkText       string   `json:"watermarkText"`
	UniversityTitle     string   `json:"universityTitle"`
	SignatureLabels     []string `json:"signatureLabels"`
	Filename            string   `json:"filename"`
	Intro               string   `json:"intro"`
	Hint                string   `json:"hint"`
	Clauses             []string `json:"clauses"`
}

// BuildPrintMeta mirrors buildPrintFormMeta (universityTitle empty => دانشگاه,
// as in the applicant action which does not pass one).
func BuildPrintMeta(kind, copyKind, universityTitle string, generatedAt time.Time, version string) PrintMeta {
	meta := PrintKindMetas[kind]
	if version == "" {
		version = PrintFormVersion
	}
	if strings.TrimSpace(universityTitle) == "" {
		universityTitle = "دانشگاه"
	}
	copyLabel := "نسخهٔ رسمی"
	if copyKind == "UNOFFICIAL" {
		copyLabel = "نسخهٔ غیررسمی (ماسک‌شده)"
	}
	iso := generatedAt.UTC().Format("2006-01-02T15:04:05.000Z")
	dateJ := jalaliDateTime(generatedAt)
	// generatedDateJalali is date-only in Next; derive from the datetime label.
	dateOnly := dateJ
	if i := strings.LastIndex(dateJ, " "); i > 0 {
		dateOnly = dateJ[:i]
	}
	watermark := fmt.Sprintf("%s — %s — نسخه %s — %s", universityTitle, meta.Title, faDigitsStr(version), dateOnly)
	if copyKind == "UNOFFICIAL" {
		watermark = fmt.Sprintf("%s — %s — %s — نسخه %s — %s", universityTitle, meta.Title, copyLabel, faDigitsStr(version), dateOnly)
	}
	stamp := generatedAt.UTC().Format("20060102-150405")
	copyPart := "official"
	if copyKind == "UNOFFICIAL" {
		copyPart = "unofficial"
	}
	return PrintMeta{
		Kind: kind, Title: meta.Title, Copy: copyKind, CopyLabel: copyLabel, Version: version,
		GeneratedAtIso: iso, GeneratedAtJalali: dateJ, GeneratedDateJalali: dateOnly,
		WatermarkText: watermark, UniversityTitle: universityTitle,
		SignatureLabels: meta.SignatureLabels,
		Filename:        fmt.Sprintf("%s-%s_%s.html", strings.ToLower(kind), copyPart, stamp),
		Intro:           meta.Intro, Hint: meta.Hint, Clauses: meta.Clauses,
	}
}

func faDigitsStr(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune('۰' + (r - '0'))
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}
