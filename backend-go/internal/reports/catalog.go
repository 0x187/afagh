// ═══ Report catalog, permission gate and print brand ═══
//
// Port of ALL_REPORT_KINDS (report-helpers.ts), FINANCE_KINDS /
// reportCenter / assertReportPermission / allowedReportKinds
// (admin/reports/actions.ts), getReportPrintBrand
// (lib/report-print-brand.ts) and getFormSigners (lib/settings.ts).
package reports

import (
	"context"
	"errors"
	"os"
	"strings"

	"backend-go/internal/session"
)

// AllReportKinds is the canonical catalog — verbatim ALL_REPORT_KINDS.
var AllReportKinds = []string{
	"active-term", "status-summary", "by-faculty", "by-major", "grade-status", "probation",
	"top", "incomplete", "graduates", "entries", "noshow", "transfers", "tuition",
	"payesh", "jame", "docs", "third-attempt",
	"probation-violations", "probation-chains", "unit-cap-violations", "repeated-courses",
	"student-weekly-conflicts", "student-exam-conflicts", "prereq-violations", "course-grade-status",
	"enrollment-pick", "offered-course-roster", "top-students", "no-photo", "graduates-info",
	"status-report", "major-change-report", "status-change-report", "gpa-refresh-preview",
	"profile-refresh", "portal-export", "exam-session-sheet", "seat-numbers", "final-exam-schedule",
	"grade-entry-report", "grade-deadline", "empty-rooms", "weekly-timetable", "room-conflicts",
	"low-enrollment", "makeup-courses", "staff-list", "staff-courses", "staff-timetable",
	"attendance-list", "tuition-tariff", "tuition-statement", "pending-requests", "defenses",
	"proposals", "council-edu", "letter-templates", "transcript-card", "exam-entry-card",
	"student-card", "study-cert", "edu-confirm", "grad-cert", "military-defer",
	"finance-worklist", "payroll-overview", "bi-teaching-quality", "bi-facilities",
	"graduation-dossiers", "grade-audit-log",
	// تشکیل کلاس استادان (r-prof-class)
	"prof-formation-summary", "prof-formation-detail", "prof-formation-none", "prof-sessions-unformed",
	// گزارش‌های پرداختی/مالی هم‌ریخت با اسناد سما (r-finance)
	"total-payments", "student-payments", "term-payments", "accounting-voucher", "term-financial",
	// گزارش‌های مدیریتی تجمیعی شهریه (دانشکده/مقطع/رشته/ورودی)
	"tuition-overview", "tuition-faculty-detail", "faculty-financial", "major-financial", "semester-financial",
	// فرمِ رسمیِ «گزارش تفصیلی مالی دانشجویان در نیمسال» (fqTrDaTe2)
	"semester-detail",
	// فرمِ رسمیِ «گزارش مالی نیمسال به تفکیک رشته تحصیلی و نیمسال ورود» (fqSumTa)
	"semester-major-detail",
	// گزارش‌های مالیِ کلان (r-finance-statements)
	"sales-report", "income-statement", "costing-report", "budget-variance",
	"balance-sheet", "cash-flow",
	"contractor-report", "contractor-settlement",
	"insurance-report", "legal-report", "vat-report",
	"general-ledger", "daily-journal", "inventory-report", "company-expenses",
	"allocation-report", "revenue-hierarchy",
	// دفتر کل دوطرفه (r-gl) — تراز آزمایشی، ترازنامهٔ واقعی، صورت سود و زیان
	"gl-trial-balance", "gl-balance-sheet", "gl-income-statement",
}

var allKindsSet = func() map[string]bool {
	m := make(map[string]bool, len(AllReportKinds))
	for _, k := range AllReportKinds {
		m[k] = true
	}
	return m
}()

// IsReportKind reports whether kind is in the canonical catalog
// (the [id] page 404s otherwise).
func IsReportKind(kind string) bool { return allKindsSet[kind] }

// financeKinds is FINANCE_KINDS verbatim — kinds of the finance center,
// for center-level grants (reports:finance) without per-kind grants.
var financeKinds = map[string]bool{
	"tuition": true, "tuition-tariff": true, "tuition-statement": true,
	"finance-worklist": true, "payroll-overview": true,
	"bi-teaching-quality": true, "bi-facilities": true,
	"total-payments": true, "student-payments": true, "term-payments": true,
	"accounting-voucher": true, "term-financial": true,
	"tuition-overview": true, "tuition-faculty-detail": true,
	"semester-detail": true, "semester-major-detail": true,
	"faculty-financial": true, "semester-financial": true, "major-financial": true,
	"sales-report": true, "income-statement": true, "costing-report": true,
	"budget-variance": true, "balance-sheet": true, "cash-flow": true,
	"contractor-report": true, "contractor-settlement": true,
	"insurance-report": true, "legal-report": true, "vat-report": true,
	"general-ledger": true, "daily-journal": true, "inventory-report": true,
	"company-expenses": true, "allocation-report": true, "revenue-hierarchy": true,
	"gl-trial-balance": true, "gl-balance-sheet": true, "gl-income-statement": true,
}

// ReportCenter maps kind → center; only finance is split out, the rest edu.
func ReportCenter(kind string) string {
	if financeKinds[kind] {
		return "finance"
	}
	return "edu"
}

func isAdmin(user *session.User) bool {
	for _, r := range user.Roles {
		if r == "ADMIN" {
			return true
		}
	}
	return false
}

// userPermissions ports getUserPermissions (permissions-enforcer.ts):
// every role (system + custom) of the user → permission codes.
func (s *Service) userPermissions(ctx context.Context, userID int64) map[string]bool {
	out := map[string]bool{}
	rows, err := s.Pool.Query(ctx, `
		select p.code from user_roles ur
		  join role_permissions rp on rp."roleId" = ur."roleId"
		  join permissions p on p.id = rp."permissionId"
		 where ur."userId" = $1`, userID)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var code string
		if err := rows.Scan(&code); err == nil {
			out[code] = true
		}
	}
	return out
}

// AssertPermission ports assertReportPermission: ADMIN free; others need
// reports:<kind> or the center grant reports:finance / reports:edu.
func (s *Service) AssertPermission(ctx context.Context, user *session.User, kind string) error {
	if isAdmin(user) {
		return nil
	}
	perms := s.userPermissions(ctx, user.ID)
	ok := perms["reports:"+kind] ||
		(ReportCenter(kind) == "finance" && perms["reports:finance"]) ||
		(ReportCenter(kind) == "edu" && perms["reports:edu"])
	if !ok {
		return errors.New("دسترسی به این گزارش در ماتریس دسترسی‌ها داده نشده است.")
	}
	return nil
}

// AllowedKinds ports allowedReportKinds over the full catalog:
// nil means ADMIN (all); otherwise the filtered list (GL kinds are
// already part of the catalog here).
func (s *Service) AllowedKinds(ctx context.Context, user *session.User) []string {
	if isAdmin(user) {
		return nil
	}
	perms := s.userPermissions(ctx, user.ID)
	hasEdu := perms["reports:edu"]
	hasFinance := perms["reports:finance"]
	out := []string{}
	for _, k := range AllReportKinds {
		if perms["reports:"+k] ||
			(ReportCenter(k) == "finance" && hasFinance) ||
			(ReportCenter(k) == "edu" && hasEdu) {
			out = append(out, k)
		}
	}
	return out
}

// ─────────────────── print brand / signers ───────────────────

// signerKeys is SIGNER_KEYS (settings.ts): form code → setting key.
var signerKeys = map[string]string{
	"finance-report": "SIGNERS_FINANCE_REPORTS",
	"edu-report":     "SIGNERS_EDU_REPORTS",
	"custom-report":  "SIGNERS_CUSTOM_REPORTS",
	"transcript":     "SIGNERS_TRANSCRIPT",
	"certificate":    "SIGNERS_CERTIFICATES",
	"card":           "SIGNERS_CARDS",
}

// signerDefaults are the SettingDef defaults for the signer keys.
var signerDefaults = map[string]string{
	"SIGNERS_FINANCE_REPORTS": "تهیهکنندهٔ گزارش | تأیید حسابدار | مدیر مالی",
	"SIGNERS_EDU_REPORTS":     "تهیهکنندهٔ گزارش | کارشناس آموزش | معاون آموزشی",
	"SIGNERS_CUSTOM_REPORTS":  "تهیهکنندهٔ گزارش | تأیید کارشناس | مدیر واحد",
	"SIGNERS_TRANSCRIPT":      "مسئول ثبت نمرات | کارشناس آموزش | معاون آموزشی",
	"SIGNERS_CERTIFICATES":    "کارشناس صدور مدرک | مدیر امور دانشجویی",
	"SIGNERS_CARDS":           "مسئول صدور کارت | مدیر امور دانشجویی",
}

// settingValue mirrors settings.ts getSetting order: DB → ENV → default.
func (s *Service) settingValue(ctx context.Context, key, def string) string {
	var v *string
	if err := s.Pool.QueryRow(ctx, `select value from system_settings where "key" = $1`, key).Scan(&v); err == nil && v != nil && *v != "" {
		return *v
	}
	if env := os.Getenv("AFAGH_" + key); env != "" {
		return env
	}
	if env := os.Getenv(key); env != "" {
		return env
	}
	return def
}

// formSigners ports getFormSigners: split on | newline comma ،, max 6.
func (s *Service) formSigners(ctx context.Context, form string) []string {
	key, ok := signerKeys[form]
	if !ok {
		return []string{}
	}
	raw := s.settingValue(ctx, key, signerDefaults[key])
	parts := strings.FieldsFunc(raw, func(r rune) bool {
		switch r {
		case '|', '\n', '\r', ',', '،':
			return true
		}
		return false
	})
	out := []string{}
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
		if len(out) == 6 {
			break
		}
	}
	return out
}

// printBrand ports getReportPrintBrand: active university profile first,
// global system settings as fallback; signers per form code.
func (s *Service) printBrand(ctx context.Context, form string, uid int64) (title, logo string, signers []string) {
	if uid > 0 {
		var t, l *string
		if err := s.Pool.QueryRow(ctx, `select title, "logoUrl" from universities where id = $1`, uid).Scan(&t, &l); err == nil {
			if t != nil {
				title = strings.TrimSpace(*t)
			}
			if l != nil {
				logo = strings.TrimSpace(*l)
			}
		}
	}
	if title == "" {
		title = strings.TrimSpace(s.settingValue(ctx, "UNIVERSITY_NAME", "دانشگاه آفاق"))
	}
	if title == "" {
		title = "سامانه جامع آفاق"
	}
	if logo == "" {
		logo = strings.TrimSpace(s.settingValue(ctx, "UNIVERSITY_LOGO", ""))
	}
	return title, logo, s.formSigners(ctx, form)
}
