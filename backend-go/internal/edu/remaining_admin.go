// ═══ Wave E remaining admin pages: ministry status, audit history,
// issued-degree print. Ports of admin/ministry-status, admin/audit and
// admin/graduation/degree-print/[id] (+ docx route). ═══
package edu

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

// ── Ministry adapter status (config presence only; values never leave env) ──

type MinistryStatus struct {
	Enabled     bool   `json:"enabled"`
	Reason      string `json:"reason"`
	Label       string `json:"label"`
	ReasonLabel string `json:"reasonLabel"`
	BasePresent bool   `json:"basePresent"`
	KeyPresent  bool   `json:"keyPresent"`
}

// ResolveMinistryStatus mirrors resolveAdapterConfig + the two label helpers
// in lib/ministry-adapter-core.ts. Presence = trimmed non-empty.
func ResolveMinistryStatus(base, key string) MinistryStatus {
	basePresent := strings.TrimSpace(base) != ""
	keyPresent := strings.TrimSpace(key) != ""
	st := MinistryStatus{BasePresent: basePresent, KeyPresent: keyPresent}
	switch {
	case !basePresent && !keyPresent:
		st.Reason = "DISABLED_MISSING_CONFIG"
		st.Label = "تعریف‌نشده — غیرفعال"
		st.ReasonLabel = "پیکربندی ناقص (آدرس و کلید تعریف نشده)"
	case !basePresent:
		st.Reason = "DISABLED_MISSING_BASE"
		st.Label = "آدرس سرویس تعریف نشده — غیرفعال"
		st.ReasonLabel = "پیکربندی ناقص (آدرس تعریف نشده)"
	case !keyPresent:
		st.Reason = "DISABLED_MISSING_KEY"
		st.Label = "کلید دسترسی تعریف نشده — غیرفعال"
		st.ReasonLabel = "پیکربندی ناقص (کلید تعریف نشده)"
	default:
		st.Enabled = true
		st.Reason = "READY"
		st.Label = "پیکربندی‌شده (آمادهٔ تماس در صورت فراخوانی صریح)"
		st.ReasonLabel = "پیکربندی کامل"
	}
	return st
}

// MinistryAdapterStatus reads env presence only; values are never returned,
// logged or stored, and no network request is made.
func MinistryAdapterStatus() MinistryStatus {
	return ResolveMinistryStatus(os.Getenv("MINISTRY_API_BASE"), os.Getenv("MINISTRY_API_KEY"))
}

// ── Print issuer (lib/print-issuer.ts) ──

type PrintIssuer struct {
	Name string `json:"name"`
	Role string `json:"role"`
}

var printRoleLabels = map[string]string{
	"ADMIN":             "مدیر سامانه",
	"EDU_EXPERT":        "کارشناس آموزش",
	"FINANCE_EXPERT":    "کارشناس مالی",
	"FINANCE":           "مالی",
	"ARCHIVE_EXPERT":    "کارشناس بایگانی",
	"MILITARY_OFFICER":  "کارشناس نظام وظیفه",
	"VAULT_MANAGER":     "مدیر صندوق",
	"VICE_EDU":          "معاون آموزشی",
	"GRADUATION_EXPERT": "کارشناس فارغ‌التحصیلی",
	"DEP_HEAD":          "مدیر گروه",
	"PROFESSOR":         "استاد",
	"STUDENT":           "دانشجو",
	"PROCTOR":           "مراقب آزمون",
}

// PrintIssuerOf mirrors getPrintIssuer: first non-STUDENT role label
// (unknown roles fall back to the raw code), else «کارتابل سامانه».
func PrintIssuerOf(user *session.User) *PrintIssuer {
	if user == nil {
		return nil
	}
	role := "کارتابل سامانه"
	for _, r := range user.Roles {
		if r == "STUDENT" || r == "" {
			continue
		}
		if label, ok := printRoleLabels[r]; ok {
			role = label
		} else {
			role = r
		}
		break
	}
	return &PrintIssuer{Name: user.Name, Role: role}
}

// ── Audit history (admin/audit) ──

var AuditActionLabels = map[string]string{
	"ONLINE_EXAM_CREATE":               "ایجاد آزمون آنلاین",
	"ONLINE_EXAM_SETTINGS":             "تغییر تنظیمات آزمون",
	"ONLINE_EXAM_PUBLISH":              "انتشار آزمون",
	"ONLINE_EXAM_UNPUBLISH":            "لغو انتشار آزمون",
	"ONLINE_EXAM_APPROVE":              "تایید آزمون",
	"ONLINE_EXAM_CLOSE":                "بستن آزمون",
	"ONLINE_EXAM_ATTEMPT_EXTEND":       "تمدید زمان تلاش",
	"ONLINE_EXAM_EXTEND_ALL":           "تمدید کل آزمون",
	"ONLINE_EXAM_ATTEMPT_VOID":         "ابطال تلاش",
	"ONLINE_EXAM_INCIDENT_CREATE":      "ثبت تخلف",
	"ONLINE_EXAM_INCIDENT_RESOLVE":     "بستن گزارش تخلف",
	"ONLINE_EXAM_SEB_QUIT_ROTATE":      "نوسازی پسورد خروج",
	"ONLINE_EXAM_ATTEMPT_SUBMIT":       "ارسال آزمون",
	"ONLINE_EXAM_ANSWER_UPLOAD":        "بارگذاری فایل پاسخ",
	"ONLINE_EXAM_MANUAL_GRADE":         "تصحیح دستی سوال",
	"ONLINE_EXAM_RESULTS_PUBLISH":      "انتشار نتایج آزمون",
	"ONLINE_EXAM_ADD_QUESTIONS":        "افزودن سوال به آزمون",
	"ONLINE_EXAM_BANK_CREATE":          "ساخت سوال در بانک",
	"REQUEST_POLICY_CREATE":            "ایجاد قاعده درخواست",
	"REQUEST_POLICY_UPDATE":            "ویرایش قاعده درخواست",
	"ANNOUNCEMENT_CREATE":              "ایجاد اعلان زمان‌بندی‌شده",
	"ANNOUNCEMENT_UPDATE":              "ویرایش اعلان زمان‌بندی‌شده",
	"ANNOUNCEMENT_DELETE":              "حذف اعلان زمان‌بندی‌شده",
	"GRADE_OBJECTION_CREATE":           "ثبت اعتراض/درخواست بازبینی نمره",
	"GRADE_OBJECTION_ANSWER":           "پاسخ استاد به اعتراض نمره",
	"GRADE_OBJECTION_ASSIGN_GRADER":    "تخصیص مصحح دوم",
	"GRADE_OBJECTION_REJECT":           "رد درخواست بازبینی نمره",
	"GRADE_OBJECTION_REGRADE":          "ثبت بازبینی مصحح دوم",
	"GRADE_OBJECTION_COUNCIL_DECISION": "حکم شورای آموزشی درباره نمره",
	"GRADE_OBJECTION_LEGACY_DECIDE":    "تعیین تکلیف اعتراض نمره (مسیر قدیمی)",
	"GRADE_APPEAL_RESOLVE":             "پاسخ استاد به اعتراض نمره (کارنامه)",
	"REPORT_EXPORT":                    "خروجی گرفتن از گزارش",
	"MESSAGE_CENTER_SEND":              "ارسال پیام از مرکز پیام",
	"MESSAGE_CENTER_READ":              "خواندن پیام مرکز پیام",
	"SMS_BULK_SEND":                    "ارسال گروهی پیامک",
	"SMS_BULK_QUEUED":                  "ثبت صف ارسال گروهی پیامک",
	"VIRTUAL_CLASS_JOIN":               "ورود به کلاس مجازی",
	"VIRTUAL_CLASS_RECORDING_VIEW":     "مشاهده ضبط کلاس مجازی",
	"PRINT_FORM_GENERATED":             "تولید فرم نامی دانشجو یا داوطلب",
	"APPLICANT_ACCESS_REQUESTED":       "درخواست کد دسترسی داوطلب",
	"APPLICANT_ACCESS_VERIFIED":        "تایید ورود داوطلب با کد یک‌بارمصرف",
	"APPLICANT_STEP_SAVED":             "ذخیره مرحله پرونده داوطلب",
	"APPLICANT_SUBMITTED":              "ثبت نهایی پرونده داوطلب",
	"APPLICANT_OTP_DISPATCH_STARTED":   "شروع ارسال کد تایید داوطلب",
	"APPLICANT_OTP_DISPATCH_FINISHED":  "پایان ارسال کد تایید داوطلب",
	"APPLICANT_REVIEW_APPROVED":        "تایید پرونده داوطلب توسط آموزش",
	"APPLICANT_REVIEW_REJECTED":        "رد پرونده داوطلب توسط آموزش",
}

type AuditFilters struct {
	Action     string
	Actor      string
	EntityType string
	EntityID   string
	From       string
	To         string
	Page       string
	Limit      string
}

type AuditRow struct {
	ID          int64   `json:"id"`
	ActorUserID *int64  `json:"actorUserId"`
	ActorName   string  `json:"actorName"`
	Action      string  `json:"action"`
	ActionLabel string  `json:"actionLabel"`
	EntityType  *string `json:"entityType"`
	EntityID    *int64  `json:"entityId"`
	CreatedAt   *string `json:"createdAt"`
}

type AuditPage struct {
	Rows       []AuditRow `json:"rows"`
	Total      int        `json:"total"`
	Page       int        `json:"page"`
	TotalPages int        `json:"totalPages"`
	Limit      int        `json:"limit"`
}

func auditToInt(v string, fallback int) int {
	n, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) || n <= 0 {
		return fallback
	}
	return int(math.Floor(n))
}

// NormalizeAuditLimit mirrors the reference clamp (10..200, default 50).
func NormalizeAuditLimit(v string) int {
	limit := auditToInt(v, 50)
	if limit < 10 {
		limit = 10
	}
	if limit > 200 {
		limit = 200
	}
	return limit
}

func truncRunes(s string, max int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) > max {
		r = r[:max]
	}
	return string(r)
}

// AuditHistory mirrors admin/audit/page.tsx filtering, ordering and paging.
func (s *Service) AuditHistory(ctx context.Context, f AuditFilters) (*AuditPage, error) {
	actionQ := truncRunes(f.Action, 80)
	actorQ := truncRunes(f.Actor, 60)
	entityTypeQ := truncRunes(f.EntityType, 60)
	entityIDQ := truncRunes(f.EntityID, 40)
	fromQ := truncRunes(f.From, 10)
	toQ := truncRunes(f.To, 10)
	limit := NormalizeAuditLimit(f.Limit)
	page := auditToInt(f.Page, 1)
	if page < 1 {
		page = 1
	}

	var conds []string
	var args []any
	add := func(cond string, arg any) {
		args = append(args, arg)
		conds = append(conds, fmt.Sprintf(cond, len(args)))
	}
	if actionQ != "" {
		add(`a.action ilike '%%' || $%d || '%%'`, actionQ)
	}
	if entityTypeQ != "" {
		add(`a."entityType" ilike '%%' || $%d || '%%'`, entityTypeQ)
	}
	if entityIDQ != "" {
		// Reference applies ILIKE to the integer column; cast to text.
		add(`a."entityId"::text ilike '%%' || $%d || '%%'`, entityIDQ)
	}
	if fromQ != "" {
		if d, err := time.ParseInLocation("2006-01-02T15:04:05", fromQ+"T00:00:00", time.Local); err == nil {
			add(`a."createdAt" >= $%d`, d)
		}
	}
	if toQ != "" {
		if d, err := time.ParseInLocation("2006-01-02T15:04:05.999", toQ+"T23:59:59.999", time.Local); err == nil {
			add(`a."createdAt" <= $%d`, d)
		}
	}
	if actorQ != "" {
		args = append(args, actorQ)
		n := len(args)
		cond := fmt.Sprintf(`(u."firstName" ilike '%%' || $%d || '%%' or u."lastName" ilike '%%' || $%d || '%%' or concat_ws(' ', u."firstName", u."lastName") ilike '%%' || $%d || '%%'`, n, n, n)
		if num, err := strconv.ParseFloat(actorQ, 64); err == nil && !math.IsNaN(num) && !math.IsInf(num, 0) && num > 0 {
			args = append(args, int64(math.Floor(num)))
			cond += fmt.Sprintf(` or a."actorUserId" = $%d`, len(args))
		}
		cond += ")"
		conds = append(conds, cond)
	}
	where := ""
	if len(conds) > 0 {
		where = " where " + strings.Join(conds, " and ")
	}
	from := ` from audit_logs a left join users u on u.id = a."actorUserId"` + where

	var total int
	if err := s.Pool.QueryRow(ctx, `select count(*)::int`+from, args...).Scan(&total); err != nil {
		return nil, err
	}
	totalPages := int(math.Ceil(float64(total) / float64(limit)))
	if totalPages < 1 {
		totalPages = 1
	}
	safePage := page
	if safePage > totalPages {
		safePage = totalPages
	}
	offset := (safePage - 1) * limit

	rows, err := s.Pool.Query(ctx, `
		select a.id, a."actorUserId", a.action, a."entityType", a."entityId",
		       a."createdAt", u."firstName", u."lastName"`+from+`
		 order by a.id desc limit $`+strconv.Itoa(len(args)+1)+` offset $`+strconv.Itoa(len(args)+2),
		append(append([]any{}, args...), limit, offset)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := &AuditPage{Rows: []AuditRow{}, Total: total, Page: safePage, TotalPages: totalPages, Limit: limit}
	for rows.Next() {
		var r AuditRow
		var created *time.Time
		var first, last *string
		if err := rows.Scan(&r.ID, &r.ActorUserID, &r.Action, &r.EntityType, &r.EntityID, &created, &first, &last); err != nil {
			return nil, err
		}
		r.ActionLabel = AuditActionLabels[r.Action]
		if r.ActionLabel == "" {
			r.ActionLabel = r.Action
		}
		var parts []string
		for _, p := range []*string{first, last} {
			if p != nil && strings.TrimSpace(*p) != "" {
				parts = append(parts, strings.TrimSpace(*p))
			}
		}
		r.ActorName = strings.Join(parts, " ")
		r.CreatedAt = timeISO(created)
		out.Rows = append(out.Rows, r)
	}
	return out, rows.Err()
}

// ── Issued-degree print (admin/graduation/degree-print/[id]) ──

var degreeTypeLabels = map[string]string{
	"TEMPORARY":  "گواهینامهٔ موقت پایان تحصیلات",
	"PERMANENT":  "دانشنامهٔ رسمی",
	"TRANSCRIPT": "ریزنمرات رسمی",
}

// DegreeTypeLabel mirrors DEGREE_TYPE_LABELS with raw-code fallback.
func DegreeTypeLabel(t string) string {
	if label, ok := degreeTypeLabels[t]; ok {
		return label
	}
	return t
}

type DegreePrint struct {
	ID           int64             `json:"id"`
	Kind         string            `json:"kind"`
	DegreeType   string            `json:"degreeType"`
	DegreeLabel  string            `json:"degreeLabel"`
	SerialNo     string            `json:"serialNo"`
	HTML         string            `json:"html"`
	IsDocx       bool              `json:"isDocx"`
	Orientation  string            `json:"orientation"`
	Source       string            `json:"source"`
	QrURL        string            `json:"qrUrl"`
	Vars         map[string]string `json:"vars"`
	RevokedAt    *string           `json:"revokedAt"`
	RevokeReason *string           `json:"revokeReason"`
	Issuer       *PrintIssuer      `json:"issuer"`
}

// DegreePrintData returns nil,nil when the degree is missing or belongs to
// another university (reference notFound()).
func (s *Service) DegreePrintData(ctx context.Context, user *session.User, uniCookie string, degreeID int64) (*DegreePrint, error) {
	if degreeID <= 0 {
		return nil, nil
	}
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	degree, err := s.LoadIssuedDegree(ctx, degreeID, uniID)
	if err != nil || degree == nil {
		return nil, err
	}
	kind := DegreeTypeToKind(degree.DegreeType)
	if !IsDocKind(kind) {
		return nil, nil
	}
	built, err := s.BuildDocVars(ctx, kind, uniID, degree, 0, "")
	if err != nil {
		return nil, err
	}
	out := &DegreePrint{
		ID: degree.ID, Kind: kind, DegreeType: degree.DegreeType,
		DegreeLabel: DegreeTypeLabel(degree.DegreeType), SerialNo: degree.SerialNo,
		IsDocx:      built.Def.Kind == "DOCX" && built.Def.HasDocx,
		Orientation: built.Def.Orientation, Source: built.Def.Source,
		QrURL: built.QrURL, Vars: built.Vars, RevokeReason: degree.RevokeReason,
		Issuer: PrintIssuerOf(user),
	}
	if degree.RevokedAt != nil {
		// Reference prints faDigits(String(revokedAt)) — raw timestamp, no
		// Jalali conversion. Keep the same shape (JS Date string is not
		// reproducible; ISO text with Persian digits is the closest port).
		v := jalali.FaDigits(degree.RevokedAt.UTC().Format("2006-01-02 15:04:05"))
		out.RevokedAt = &v
	}
	if !out.IsDocx {
		out.HTML = RenderDocTemplate(built.Def.Template, built.Vars)
	}
	return out, nil
}

var degreeFileBaseRe = regexp.MustCompile(`[^\w.-]+`)

// DegreeDocxFileName mirrors the docx route filename rule.
func DegreeDocxFileName(serial string, degreeID int64, kind string, sample bool) string {
	if sample {
		return "sample-" + kind + ".docx"
	}
	base := serial
	if base == "" {
		base = fmt.Sprintf("degree-%d", degreeID)
	}
	return degreeFileBaseRe.ReplaceAllString(base, "-") + ".docx"
}

var (
	ErrDegreeNotFound    = errors.New("مدرک یافت نشد.")
	ErrDegreeDocxMissing = errors.New("برای این نوع مدرک قالب وردی تعریف نشده است؛ از صفحهٔ «قالب اسناد» آپلود کنید.")
	ErrDegreeKindInvalid = errors.New("نوع مدرک نامعتبر است.")
	ErrDegreeIDInvalid   = errors.New("شناسهٔ مدرک نامعتبر است.")
)

// DegreeDocx renders the filled Word file for an issued degree.
func (s *Service) DegreeDocx(ctx context.Context, user *session.User, uniCookie string, degreeID int64, sample bool) ([]byte, string, error) {
	if degreeID <= 0 {
		return nil, "", ErrDegreeIDInvalid
	}
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	degree, err := s.LoadIssuedDegree(ctx, degreeID, uniID)
	if err != nil {
		return nil, "", err
	}
	if degree == nil {
		return nil, "", ErrDegreeNotFound
	}
	kind := DegreeTypeToKind(degree.DegreeType)
	if !IsDocKind(kind) {
		return nil, "", ErrDegreeKindInvalid
	}
	docx, err := s.LoadDocxTemplate(ctx, user, uniCookie, kind)
	if err != nil {
		return nil, "", err
	}
	if docx == nil {
		return nil, "", ErrDegreeDocxMissing
	}
	var vars map[string]string
	var qrURL string
	if sample {
		vars = SampleDocVars(kind)
		qrURL = vars["qrUrl"]
	} else {
		built, err := s.BuildDocVars(ctx, kind, uniID, degree, 0, "")
		if err != nil {
			return nil, "", err
		}
		vars, qrURL = built.Vars, built.QrURL
	}
	filled, err := RenderDocxTemplate(docx.Buffer, vars, QrPNG(qrURL))
	if err != nil {
		return nil, "", err
	}
	return filled, DegreeDocxFileName(degree.SerialNo, degree.ID, kind, sample), nil
}
