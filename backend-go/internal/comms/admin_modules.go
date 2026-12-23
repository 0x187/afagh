package comms

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/fa"
	"backend-go/internal/jalali"
)

// ── Org posts (0178) ────────────────────────────────────────────────────────

type OrgPostInput struct {
	Code        string `json:"code"`
	Title       string `json:"title"`
	Description string `json:"description"`
	IsActive    *bool  `json:"isActive"`
}

func ValidateOrgPost(in OrgPostInput) (OrgPostInput, int, []string) {
	var errs []string
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	title := strings.TrimSpace(in.Title)
	desc := strings.TrimSpace(in.Description)
	if code == "" {
		errs = append(errs, "کد پست الزامی است.")
	} else if runeLen(code) > 30 {
		errs = append(errs, fmt.Sprintf("کد پست نباید بیشتر از %s نویسه باشد.", FaDigits(30)))
	} else if !codeRe.MatchString(code) {
		errs = append(errs, "کد پست فقط می‌تواند شامل حروف لاتین، رقم، خط تیره و زیرخط باشد.")
	}
	if title == "" {
		errs = append(errs, "عنوان پست الزامی است.")
	} else if runeLen(title) > 150 {
		errs = append(errs, fmt.Sprintf("عنوان پست نباید بیشتر از %s نویسه باشد.", FaDigits(150)))
	}
	if runeLen(desc) > 2000 {
		errs = append(errs, fmt.Sprintf("توضیح پست نباید بیشتر از %s نویسه باشد.", FaDigits(2000)))
	}
	active := 1
	if in.IsActive != nil && !*in.IsActive {
		active = 0
	}
	return OrgPostInput{Code: code, Title: title, Description: desc}, active, errs
}

type AssignmentInput struct {
	UserID   int64  `json:"userId"`
	PostID   int64  `json:"postId"`
	StartsAt string `json:"startsAt"`
	EndsAt   string `json:"endsAt"`
	IsActive *bool  `json:"isActive"`
}

type AssignmentValue struct {
	UserID, PostID int64
	StartsAt       time.Time
	EndsAt         *time.Time
	IsActive       int
}

func ValidateAssignment(in AssignmentInput) (AssignmentValue, []string) {
	var errs []string
	if in.UserID <= 0 {
		errs = append(errs, "شناسهٔ کاربر نامعتبر است.")
	}
	if in.PostID <= 0 {
		errs = append(errs, "شناسهٔ پست نامعتبر است.")
	}
	start := ParseTime(in.StartsAt)
	if start == nil {
		errs = append(errs, "زمان شروع تخصیص الزامی است.")
	}
	var end *time.Time
	if strings.TrimSpace(in.EndsAt) != "" {
		end = ParseTime(in.EndsAt)
		if end == nil {
			errs = append(errs, "زمان پایان تخصیص نامعتبر است.")
		}
	}
	if start != nil && end != nil && !end.After(*start) {
		errs = append(errs, "زمان پایان تخصیص باید بعد از زمان شروع باشد.")
	}
	if len(errs) > 0 {
		return AssignmentValue{}, errs
	}
	active := 1
	if in.IsActive != nil && !*in.IsActive {
		active = 0
	}
	return AssignmentValue{in.UserID, in.PostID, *start, end, active}, nil
}

// IsAssignmentActiveAt: isActive && startsAt <= now < endsAt (null end = open).
func IsAssignmentActiveAt(isActive int, startsAt time.Time, endsAt *time.Time, now time.Time) bool {
	if isActive != 1 || now.Before(startsAt) {
		return false
	}
	return endsAt == nil || now.Before(*endsAt)
}

// ── Term windows (0179) ─────────────────────────────────────────────────────

var TermWindowKinds = []string{"ENROLL", "LATE_ENROLL", "DROP_ADD", "EMERGENCY_DROP", "EXAMS", "THESIS_REVIEW"}

var TermWindowKindLabels = map[string]string{
	"ENROLL": "ثبت‌نام", "LATE_ENROLL": "ثبت‌نام با تأخیر", "DROP_ADD": "حذف و اضافه",
	"EMERGENCY_DROP": "حذف اضطراری", "EXAMS": "امتحانات", "THESIS_REVIEW": "بررسی پایان‌نامه",
}

func ValidTermWindowKind(k string) bool {
	for _, x := range TermWindowKinds {
		if x == k {
			return true
		}
	}
	return false
}

func ValidTermWindowAudience(a string) bool {
	return a == "STUDENT" || a == "STAFF" || a == "ALL"
}

func TermAudienceMatches(windowAudience, queryAudience string) bool {
	return windowAudience == "ALL" || queryAudience == "ALL" || windowAudience == queryAudience
}

type TermWindow struct {
	ID                 int64
	Kind, Audience     string
	StartsAt, EndsAt   time.Time
	AllowAdminOverride int
	IsActive           int
}

// TermWindowOverlapError validates range + overlap vs active same-kind rows.
func TermWindowOverlapError(existing []TermWindow, cand TermWindow, ignoreID int64) string {
	if !ValidTermWindowKind(cand.Kind) {
		return "نوع پنجره نامعتبر است."
	}
	if !ValidTermWindowAudience(cand.Audience) {
		return "مخاطب پنجره نامعتبر است."
	}
	if !cand.StartsAt.Before(cand.EndsAt) {
		return "زمان شروع باید قبل از زمان پایان باشد."
	}
	for _, w := range existing {
		if ignoreID > 0 && w.ID == ignoreID {
			continue
		}
		if w.IsActive != 1 || w.Kind != cand.Kind || !TermAudienceMatches(w.Audience, cand.Audience) {
			continue
		}
		if cand.StartsAt.Before(w.EndsAt) && w.StartsAt.Before(cand.EndsAt) {
			return "بازهٔ این پنجره با پنجرهٔ فعال دیگری از همان نوع تداخل دارد."
		}
	}
	return ""
}

type TermGateResult struct {
	Open               bool   `json:"open"`
	Reason             string `json:"reason"`
	Message            string `json:"message"`
	MatchedWindowID    int64  `json:"matchedWindowId,omitempty"`
	AllowAdminOverride bool   `json:"allowAdminOverride"`
}

func jalaliDateTime(t time.Time) string {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err == nil {
		t = t.In(loc)
	}
	d := jalali.ToJalaliFromTime(t)
	return fmt.Sprintf("%s/%02s/%02s %02s:%02s",
		FaDigits(d.Y), FaDigits(d.M), FaDigits(d.D), FaDigits(t.Hour()), FaDigits(t.Minute()))
}

// EvaluateTermWindowGate mirrors evaluateTermWindowGate.
func EvaluateTermWindowGate(windows []TermWindow, kind, audience string, now time.Time) TermGateResult {
	var relevant []TermWindow
	for _, w := range windows {
		if w.IsActive == 1 && w.Kind == kind && TermAudienceMatches(w.Audience, audience) {
			relevant = append(relevant, w)
		}
	}
	label := TermWindowKindLabels[kind]
	if label == "" {
		label = kind
	}
	if len(relevant) == 0 {
		return TermGateResult{true, "NO_WINDOW", "پنجره‌ای برای این بازه تعریف نشده است؛ دسترسی مطابق رفتار پیشین باز است.", 0, false}
	}
	for _, w := range relevant {
		if !now.Before(w.StartsAt) && !now.After(w.EndsAt) {
			return TermGateResult{true, "OPEN",
				fmt.Sprintf("پنجرهٔ «%s» باز است (%s تا %s).", label, jalaliDateTime(w.StartsAt), jalaliDateTime(w.EndsAt)),
				w.ID, w.AllowAdminOverride == 1}
		}
	}
	ranges := make([]string, len(relevant))
	anyOverride := false
	for i, w := range relevant {
		ranges[i] = jalaliDateTime(w.StartsAt) + " تا " + jalaliDateTime(w.EndsAt)
		if w.AllowAdminOverride == 1 {
			anyOverride = true
		}
	}
	return TermGateResult{false, "CLOSED",
		fmt.Sprintf("پنجرهٔ «%s» در حال حاضر بسته است. بازه‌های مجاز: %s.", label, strings.Join(ranges, "، ")),
		relevant[0].ID, anyOverride}
}

// ── Supervisor reviews (0180) ───────────────────────────────────────────────

var SupervisorStatuses = []string{"SUBMITTED", "IN_REVIEW", "APPROVED", "CHANGED", "REJECTED"}

var SupervisorStatusLabels = map[string]string{
	"SUBMITTED": "ثبت شده", "IN_REVIEW": "در حال بررسی", "APPROVED": "تأیید شده",
	"CHANGED": "نیازمند اصلاح", "REJECTED": "رد شده",
}

var SupervisorTransitions = map[string][]string{
	"SUBMITTED": {"IN_REVIEW", "APPROVED", "CHANGED", "REJECTED"},
	"IN_REVIEW": {"APPROVED", "CHANGED", "REJECTED"},
	"APPROVED":  {"IN_REVIEW"},
	"CHANGED":   {"IN_REVIEW", "APPROVED", "REJECTED"},
	"REJECTED":  {"IN_REVIEW", "SUBMITTED"},
}

func NormalizeSupervisorStatus(v string) string {
	return oneOf(v, SupervisorStatuses...)
}

func CanTransitionSupervisor(from, to string) bool {
	if from == "" || to == "" || from == to {
		return false
	}
	for _, x := range SupervisorTransitions[from] {
		if x == to {
			return true
		}
	}
	return false
}

// ValidateSupervisorComment returns (value *string, error string).
func ValidateSupervisorComment(comment, targetStatus string) (*string, string) {
	trimmed := strings.TrimSpace(comment)
	var value *string
	if trimmed != "" {
		value = &trimmed
	}
	if value != nil && runeLen(trimmed) > 1000 {
		return nil, "توضیح نباید بیش از 1000 نویسه باشد."
	}
	if (targetStatus == "REJECTED" || targetStatus == "CHANGED") && value == nil {
		return nil, fmt.Sprintf("برای وضعیت «%s» ثبت توضیح الزامی است.", SupervisorStatusLabels[targetStatus])
	}
	return value, ""
}

// ── Welfare requests (0181) ─────────────────────────────────────────────────

var WelfareKindLabels = map[string]string{
	"LOAN": "وام", "GRANT": "کمک‌هزینه", "DORMITORY": "خوابگاه", "FOOD_BASKET": "سبد غذا", "OTHER": "سایر",
}

var WelfareStatusLabels = map[string]string{
	"SUBMITTED": "ثبت شده", "UNDER_REVIEW": "در حال بررسی", "ACCEPTED": "پذیرفته شده",
	"REJECTED": "رد شده", "DONE": "بسته شده",
}

var WelfareTransitions = map[string][]string{
	"SUBMITTED":    {"UNDER_REVIEW", "ACCEPTED", "REJECTED"},
	"UNDER_REVIEW": {"ACCEPTED", "REJECTED"},
	"ACCEPTED":     {"DONE"},
	"REJECTED":     {"DONE"},
	"DONE":         {},
}

func collapseWS(s string) string { return strings.Join(strings.Fields(s), " ") }

// ValidateWelfareInput returns (kind, title, details *string, error string).
func ValidateWelfareInput(kind, title, details string) (string, string, *string, string) {
	if _, ok := WelfareKindLabels[kind]; !ok {
		return "", "", nil, "نوع درخواست نامعتبر است."
	}
	title = collapseWS(title)
	if title == "" {
		return "", "", nil, "عنوان درخواست الزامی است."
	}
	if runeLen(title) > 200 {
		return "", "", nil, "عنوان درخواست نباید بیشتر از 200 نویسه باشد."
	}
	d := collapseWS(details)
	var dp *string
	if d != "" {
		if runeLen(d) > 2000 {
			return "", "", nil, "توضیحات نباید بیشتر از 2000 نویسه باشد."
		}
		dp = &d
	}
	return kind, title, dp, ""
}

// ValidateWelfareDecision returns (comment *string, closeNow bool, error string).
func ValidateWelfareDecision(from, to, comment string) (*string, bool, string) {
	if _, ok := WelfareStatusLabels[from]; !ok {
		return nil, false, "وضعیت درخواست نامعتبر است."
	}
	if _, ok := WelfareStatusLabels[to]; !ok {
		return nil, false, "وضعیت درخواست نامعتبر است."
	}
	if from == to {
		return nil, false, "وضعیت جدید باید با وضعیت فعلی متفاوت باشد."
	}
	allowed := false
	for _, x := range WelfareTransitions[from] {
		if x == to {
			allowed = true
		}
	}
	if !allowed {
		return nil, false, fmt.Sprintf("تغییر وضعیت از «%s» به «%s» مجاز نیست.", WelfareStatusLabels[from], WelfareStatusLabels[to])
	}
	c := collapseWS(comment)
	var cp *string
	if c != "" {
		if runeLen(c) > 1000 {
			return nil, false, "توضیح تصمیم نباید بیشتر از 1000 نویسه باشد."
		}
		cp = &c
	}
	if (to == "ACCEPTED" || to == "REJECTED") && cp == nil {
		return nil, false, "ثبت توضیح برای تصمیم (پذیرش یا رد) الزامی است."
	}
	return cp, to == "DONE", ""
}

// ── Request policies (0169) ─────────────────────────────────────────────────

type RequestPolicyInput struct {
	WindowStartAt        *string `json:"windowStartAt"`
	WindowEndAt          *string `json:"windowEndAt"`
	MaxCountPerTerm      *int    `json:"maxCountPerTerm"`
	MaxUnits             *int    `json:"maxUnits"`
	FirstTermFee         *int    `json:"firstTermFee"`
	MaxSemesters         *int    `json:"maxSemesters"`
	SmsMaxLength         *int    `json:"smsMaxLength"`
	PreventDuplicateOpen bool    `json:"preventDuplicateOpen"`
	PrereqProcessCode    *string `json:"prereqProcessCode"`
	IsActive             *bool   `json:"isActive"`
}

type RequestPolicyValue struct {
	WindowStartAt, WindowEndAt              *time.Time
	MaxCountPerTerm, MaxUnits, FirstTermFee *int
	MaxSemesters, SmsMaxLength              *int
	PreventDuplicateOpen, IsActive          int
	PrereqProcessCode                       *string
}

var prereqRe = regexp.MustCompile(`^[A-Z0-9_]+$`)

func ValidateRequestPolicy(in RequestPolicyInput) (RequestPolicyValue, []string) {
	var errs []string
	var start, end *time.Time
	if in.WindowStartAt != nil && strings.TrimSpace(*in.WindowStartAt) != "" {
		start = ParseTime(fa.ToEnDigits(*in.WindowStartAt))
		if start == nil {
			errs = append(errs, "تاریخ شروع بازه زمانی نامعتبر است.")
		}
	}
	if in.WindowEndAt != nil && strings.TrimSpace(*in.WindowEndAt) != "" {
		end = ParseTime(fa.ToEnDigits(*in.WindowEndAt))
		if end == nil {
			errs = append(errs, "تاریخ پایان بازه زمانی نامعتبر است.")
		}
	}
	if start != nil && end != nil && start.After(*end) {
		errs = append(errs, "تاریخ شروع بازه نمی‌تواند بعد از تاریخ پایان باشد.")
	}
	positive := func(name string, v *int) *int {
		if v != nil && *v <= 0 {
			errs = append(errs, name+" باید عدد صحیح بزرگ‌تر از صفر باشد.")
			return nil
		}
		return v
	}
	nonNeg := func(name string, v *int) *int {
		if v != nil && *v < 0 {
			errs = append(errs, name+" باید عدد صحیح نامنفی باشد.")
			return nil
		}
		return v
	}
	var prereq *string
	if in.PrereqProcessCode != nil {
		s := strings.ToUpper(strings.TrimSpace(*in.PrereqProcessCode))
		if s != "" {
			if len(s) > 50 {
				s = s[:50]
			}
			if !prereqRe.MatchString(s) {
				errs = append(errs, "کد فرآیند پیش‌نیاز فقط باید شامل حروف انگلیسی، عدد و زیرخط باشد.")
			}
			prereq = &s
		}
	}
	active := 1
	if in.IsActive != nil && !*in.IsActive {
		active = 0
	}
	dup := 0
	if in.PreventDuplicateOpen {
		dup = 1
	}
	return RequestPolicyValue{
		WindowStartAt: start, WindowEndAt: end,
		MaxCountPerTerm:      positive("سقف تعداد در هر ترم", in.MaxCountPerTerm),
		MaxUnits:             positive("سقف واحد", in.MaxUnits),
		FirstTermFee:         nonNeg("هزینه ترم اول", in.FirstTermFee),
		MaxSemesters:         positive("حداکثر نیمسال", in.MaxSemesters),
		SmsMaxLength:         positive("حداکثر طول پیامک", in.SmsMaxLength),
		PreventDuplicateOpen: dup, IsActive: active, PrereqProcessCode: prereq,
	}, errs
}

var unitKeys = []string{"requestedUnits", "units", "unitCount", "sourceUnits", "remainingUnits"}
var messageKeys = []string{"requestText", "message", "description", "reason", "dropReason", "note", "purpose", "abstractText"}

// ExtractRequestedUnits mirrors extractRequestedUnits.
func ExtractRequestedUnits(form map[string]any) *float64 {
	for _, k := range unitKeys {
		raw, ok := form[k]
		if !ok || raw == nil || raw == "" {
			continue
		}
		cleaned := fa.ToEnDigits(fmt.Sprint(raw))
		var b strings.Builder
		for _, r := range cleaned {
			if (r >= '0' && r <= '9') || r == '.' || r == '-' {
				b.WriteRune(r)
			}
		}
		if b.Len() == 0 {
			continue
		}
		if n, err := strconv.ParseFloat(b.String(), 64); err == nil && n >= 0 {
			return &n
		}
	}
	return nil
}

// ExtractMessageLength mirrors extractMessageLength.
func ExtractMessageLength(form map[string]any) *int {
	for _, k := range messageKeys {
		raw, ok := form[k]
		if !ok || raw == nil {
			continue
		}
		s := strings.TrimSpace(fmt.Sprint(raw))
		if s != "" {
			n := runeLen(s)
			return &n
		}
	}
	return nil
}
