// Commission (کمیسیون موارد خاص) trigger — port of
// checkAndTriggerCommissionEvents (regulations-engine.ts).
//
// In Next this function has no caller; it is NOT auto-wired into
// enrollment here either (that would exceed Next behavior and could
// block students unexpectedly). It is exposed as a manual admin action
// (POST /admin/regulation-check/commission) so COMMISSION_PROCESS_CODE
// has a real consumer with the same semantics: probation/tenure caps →
// BLOCKED_COMMISSION + an auto-created student_request for the process
// named by the setting, atomically; no process definition → no block.
package enroll

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// SettingGetter is the minimal settings dependency.
type SettingGetter interface {
	Get(ctx context.Context, key string) (string, error)
}

// CommissionResult mirrors the Next return shape.
type CommissionResult struct {
	Blocked   bool   `json:"blocked"`
	Reason    string `json:"reason,omitempty"`
	RequestID *int64 `json:"requestId,omitempty"`
	Error     string `json:"error,omitempty"`
}

var maghtaPrefixRe = regexp.MustCompile(`^[A-Za-z]+-`)

// commissionMaghtaGroup ports maghtaGroup (degree level grouping).
func commissionMaghtaGroup(code, title string) string {
	m := strings.ToUpper(strings.TrimSpace(code))
	m = maghtaPrefixRe.ReplaceAllString(m, "")
	switch m {
	case "3", "MS":
		return "MS"
	case "4", "6", "7", "8", "PHD":
		return "PHD"
	case "1", "5", "9", "10", "AD":
		return "SHORT"
	}
	if strings.Contains(title, "دکتر") {
		return "PHD"
	}
	if strings.Contains(title, "ارشد") {
		return "MS"
	}
	if strings.Contains(title, "کاردانی") {
		return "SHORT"
	}
	return "LONG"
}

// legalMaxTotalProbations is the compliance legal default (مادهٔ ۱۶):
// graduate/short = 2, long bachelor = 3. Compliance overrides stored in
// the admin compliance layer are not replicated here.
func legalMaxTotalProbations(level string) int {
	if level == "MS" || level == "PHD" || level == "SHORT" {
		return 2
	}
	return 3
}

// CheckAndTriggerCommissionEvents evaluates the probation/tenure caps
// and, when exceeded, blocks the student and opens (or reuses) the
// commission process request in one transaction.
func CheckAndTriggerCommissionEvents(ctx context.Context, pool *pgxpool.Pool, settings SettingGetter, studentID int64) CommissionResult {
	var (
		regulationID, degreeLevelID  *int64
		extraProbations, extraSemest int
		degreeCode, degreeTitle      string
	)
	err := pool.QueryRow(ctx, `
		select s."regulationId", s."degreeLevelId",
		       coalesce(s."extraAllowedProbations",0), coalesce(s."extraAllowedSemesters",0),
		       coalesce(d.code,''), coalesce(d.title,'')
		  from students s
		  left join degree_level_configs d on d.id = s."degreeLevelId"
		 where s.id = $1`, studentID).
		Scan(&regulationID, &degreeLevelID, &extraProbations, &extraSemest, &degreeCode, &degreeTitle)
	if err != nil {
		return CommissionResult{Blocked: false}
	}
	summary, err := EvaluateStudentRegulationStatus(ctx, pool, studentID, nil)
	if err != nil || summary == nil {
		return CommissionResult{Blocked: false}
	}
	config := LoadRegulationConfig(ctx, pool, regulationID, degreeLevelID)

	// مادهٔ ۱۶ legal default by level group; regulation config is the
	// fallback when the level is unknown (LONG default 3 equals both).
	// complianceFor() in Next resolves to legal defaults + stored
	// overrides; the legal default is used here (overrides not replicated).
	maxProbations := legalMaxTotalProbations(commissionMaghtaGroup(degreeCode, degreeTitle))
	_ = config.MaxTotalProbations
	maxAllowedProbations := maxProbations + extraProbations
	maxAllowedSemesters := config.MaxStudySemesters + extraSemest - summary.EquivalenceSemesters

	var blockReason string
	switch {
	case summary.TotalProbations >= maxAllowedProbations:
		blockReason = fmt.Sprintf(
			"تعداد مشروطی‌های تحصیلی (%s ترم) به سقف مجاز (%s ترم) رسیده است. ادامه تحصیل منوط به تایید کمیسیون موارد خاص در سامانه سجاد می‌باشد.",
			faNum(float64(summary.TotalProbations)), faNum(float64(maxAllowedProbations)))
	case summary.CompletedSemesters >= maxAllowedSemesters:
		equivNote := ""
		if summary.EquivalenceSemesters > 0 {
			equivNote = fmt.Sprintf(" (شامل %s ترم کسرشده بابت %s واحد معادل‌سازی)",
				faNum(float64(summary.EquivalenceSemesters)), faNum(summary.EquivalenceUnits))
		}
		blockReason = fmt.Sprintf(
			"سنوات مجاز تحصیلی (%s ترم از سقف %s ترم%s) به پایان رسیده است. ادامه تحصیل منوط به دریافت سنوات ارفاقی از کمیسیون موارد خاص در سامانه سجاد است.",
			faNum(float64(summary.CompletedSemesters)), faNum(float64(maxAllowedSemesters)), equivNote)
	}
	if blockReason == "" {
		return CommissionResult{Blocked: false}
	}

	// Process definition from COMMISSION_PROCESS_CODE (no hardcoding);
	// fallback: first process definition. None → do not block, so a
	// blocked student without a case file can never exist.
	processCode, sajjadURL := "", ""
	if settings != nil {
		processCode, _ = settings.Get(ctx, "COMMISSION_PROCESS_CODE")
		sajjadURL, _ = settings.Get(ctx, "SAJJAD_PORTAL_URL")
	}
	processCode = strings.TrimSpace(processCode)
	if processCode == "" {
		processCode = "COMMISSION_PERMIT"
	}
	var procID int64
	err = pool.QueryRow(ctx, `select id from process_definitions where code = $1 limit 1`, processCode).Scan(&procID)
	if err != nil {
		err = pool.QueryRow(ctx, `select id from process_definitions order by id asc limit 1`).Scan(&procID)
	}
	if err != nil {
		return CommissionResult{
			Blocked: false, Reason: blockReason,
			Error: "فرایند «کمیسیون موارد خاص» در سامانه تعریف نشده است؛ مسدودسازی انجام نشد.",
		}
	}

	formData, _ := json.Marshal(map[string]any{
		"title":        "مجوز ادامه تحصیل — کمیسیون موارد خاص و سامانه سجاد",
		"blockReason":  blockReason,
		"sajjadUrl":    sajjadURL,
		"instructions": "۱. ورود به سامانهٔ سجاد\n۲. ثبت دادخواست در کمیسیون بررسی موارد خاص دانشگاه\n۳. دریافت کد رهگیری و نامه ابلاغ رای\n۴. درج کد رهگیری و بارگذاری رای کمیسیون در این فرم",
	})

	tx, err := pool.Begin(ctx)
	if err != nil {
		return CommissionResult{Blocked: false, Reason: blockReason, Error: err.Error()}
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `update students set status = 'BLOCKED_COMMISSION' where id = $1`, studentID); err != nil {
		return CommissionResult{Blocked: false, Reason: blockReason, Error: err.Error()}
	}
	var existingID int64
	err = tx.QueryRow(ctx, `
		select id from student_requests
		 where "studentId" = $1 and "processId" = $2 and status in ('SUBMITTED','IN_REVIEW')
		 order by id desc limit 1`, studentID, procID).Scan(&existingID)
	if err == nil {
		if err := tx.Commit(ctx); err != nil {
			return CommissionResult{Blocked: false, Reason: blockReason, Error: err.Error()}
		}
		return CommissionResult{Blocked: true, Reason: blockReason, RequestID: &existingID}
	}
	tracking := fmt.Sprintf("REQ-COMM-%d-%s", studentID,
		strings.ToUpper(strconv.FormatInt(time.Now().UnixMilli(), 36)))
	var requestID int64
	err = tx.QueryRow(ctx, `
		insert into student_requests ("studentId","trackingCode","processId",status,"autoCreated","formData")
		values ($1,$2,$3,'SUBMITTED',1,$4) returning id`,
		studentID, tracking, procID, string(formData)).Scan(&requestID)
	if err != nil {
		return CommissionResult{Blocked: false, Reason: blockReason, Error: err.Error()}
	}
	if err := tx.Commit(ctx); err != nil {
		return CommissionResult{Blocked: false, Reason: blockReason, Error: err.Error()}
	}
	return CommissionResult{Blocked: true, Reason: blockReason, RequestID: &requestID}
}
