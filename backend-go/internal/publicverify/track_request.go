package publicverify

import "strings"

// ═══ Public request tracking — port of lib/track-request-core.ts ═══
// The public answer shows only a coarse stage; no name/national code/
// mobile is ever disclosed.

const TrackCodeMaxLength = 30

const TrackNotFoundMessage = "درخواستی با این کد رهگیری یافت نشد. کد رهگیری را بررسی و دوباره تلاش کنید."

const TrackRateLimitedMessage = "تعداد پیگیری‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید."

// NormalizeTrackingCode strips spaces/ZWNJ/marks, converts Persian/Arabic
// digits and upper-cases.
func NormalizeTrackingCode(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= '۰' && r <= '۹':
			b.WriteRune('0' + (r - '۰'))
		case r >= '٠' && r <= '٩':
			b.WriteRune('0' + (r - '٠'))
		case r == ' ' || r == '\t' || r == '\n' || r == '\r' ||
			r == '‌' || r == '‏' || r == '‎':
			// dropped
		default:
			b.WriteRune(r)
		}
	}
	out := strings.ToUpper(b.String())
	if len(out) > TrackCodeMaxLength {
		out = out[:TrackCodeMaxLength]
	}
	return out
}

// IsValidTrackingCodeShape letters/digits/dash, 3–30 chars.
func IsValidTrackingCodeShape(code string) bool {
	if len(code) < 3 || len(code) > TrackCodeMaxLength {
		return false
	}
	for _, r := range code {
		if !(r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-') {
			return false
		}
	}
	return true
}

// PublicRequestStage coarse public stage of a request.
type PublicRequestStage struct {
	Label       string `json:"label"`
	Step        int    `json:"step"`
	TotalSteps  int    `json:"totalSteps"`
	Description string `json:"description"`
}

var stageByStatus = map[string]PublicRequestStage{
	"DRAFT":          {"پیش‌نویس", 1, 5, "درخواست هنوز به‌طور نهایی ثبت نشده است."},
	"SUBMITTED":      {"ثبت‌شده", 2, 5, "درخواست دریافت شده و در صف بررسی کارشناسان است."},
	"IN_REVIEW":      {"در حال بررسی", 3, 5, "درخواست در مراحل بررسی و تأیید کارشناسان مربوطه است."},
	"RETURNED":       {"نیازمند اصلاح", 3, 5, "درخواست برای تکمیل یا اصلاح به دانشجو بازگردانده شده است."},
	"APPROVED":       {"تأییدشده", 4, 5, "درخواست مراحل تأیید را طی کرده است."},
	"READY_TO_PRINT": {"آمادهٔ دریافت", 5, 5, "درخواست نهایی شده و آمادهٔ دریافت یا چاپ است."},
	"REJECTED":       {"ردشده", 5, 5, "درخواست پس از بررسی رد شده است."},
	"CANCELLED":      {"لغوشده", 5, 5, "درخواست لغو شده است."},
}

// MapStatusToPublicStage unknown statuses stay generic.
func MapStatusToPublicStage(status string) PublicRequestStage {
	if st, ok := stageByStatus[strings.ToUpper(strings.TrimSpace(status))]; ok {
		return st
	}
	return PublicRequestStage{"در حال پیگیری", 2, 5, "وضعیت درخواست در حال به‌روزرسانی است."}
}
