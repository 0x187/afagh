// Leave/withdrawal charge wiring — port of lib/leave-tuition-charge.ts.
package tuition

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

type SpecialTermStatus struct {
	Kind        string `json:"kind"` // LEAVE | WITHDRAWAL
	StatusTitle string `json:"statusTitle"`
}

var (
	reLeave    = regexp.MustCompile(`(?i)leave`)
	reWithdraw = regexp.MustCompile(`(?i)withdraw`)
)

// GetSpecialTermStatus detects leave/withdrawal term state.
func (e *Engine) GetSpecialTermStatus(ctx context.Context, studentID, termID int64) *SpecialTermStatus {
	var title, normTitle, srcTitle, code, normCode, srcCode *string
	err := e.Pool.QueryRow(ctx, `
		select "statusTitle", "normalizedStatusTitle", "sourceStatusTitle",
		       "statusCode", "normalizedStatusCode", "sourceStatusCode"
		  from student_term_states where "studentId" = $1 and "termId" = $2 limit 1`,
		studentID, termID).Scan(&title, &normTitle, &srcTitle, &code, &normCode, &srcCode)
	if err != nil {
		return nil
	}
	pick := func(vals ...*string) string {
		for _, v := range vals {
			if v != nil && *v != "" {
				return *v
			}
		}
		return ""
	}
	t := pick(title, normTitle, srcTitle, normCode, code, srcCode)
	statusText := strings.Join([]string{t, pick(code), pick(normCode), pick(srcCode)}, " ")
	if strings.Contains(t, "مرخص") || reLeave.MatchString(statusText) {
		return &SpecialTermStatus{Kind: "LEAVE", StatusTitle: t}
	}
	if strings.Contains(t, "انصراف") || reWithdraw.MatchString(statusText) {
		return &SpecialTermStatus{Kind: "WITHDRAWAL", StatusTitle: t}
	}
	return nil
}

type SpecialTermCharge struct {
	Kind        string           `json:"kind"`
	StatusTitle string           `json:"statusTitle"`
	Rates       Rates            `json:"rates"`
	Charge      Charge           `json:"charge"`
	Units       *WithdrawalUnits `json:"units,omitempty"`
	Note        string           `json:"note"`
}

// ResolveSpecialTermCharge computes the special charge; nil when not special
// or withdrawal has no rule (caller must not fall back to normal charge).
func (e *Engine) ResolveSpecialTermCharge(ctx context.Context, studentID, termID int64) *SpecialTermCharge {
	status := e.GetSpecialTermStatus(ctx, studentID, termID)
	if status == nil {
		return nil
	}
	var degreeID, majorID, uniID *int64
	var entryYear *int
	if err := e.Pool.QueryRow(ctx, `
		select "degreeLevelId", "majorId", "entryYear", "universityId" from students where id = $1`,
		studentID).Scan(&degreeID, &majorID, &entryYear, &uniID); err != nil {
		return nil
	}
	var termCode *string
	var termTypeRaw *string
	var isSummer *int
	if err := e.Pool.QueryRow(ctx, `
		select "termCode", "termType", "isSummer" from academic_terms where id = $1`,
		termID).Scan(&termCode, &termTypeRaw, &isSummer); err != nil {
		return nil
	}
	termType := string(TermTypeOf(TermInput{TermType: termTypeRaw, TermCode: termCode, IsSummer: isSummer}))
	rules, err := e.loadActiveFeeRules(ctx)
	if err != nil {
		return nil
	}
	rule := Resolve(rules, Context{
		DegreeLevelID: degreeID, MajorID: majorID, EntryYear: entryYear,
		TermType: &termType, TermLevelOnly: true, UniversityID: uniID,
	})
	rates := Rates{}
	if rule != nil {
		rates = RatesOf(*rule)
	}
	leaveRaw, withdrawalRaw := "", ""
	if e.Settings != nil {
		leaveRaw, _ = e.Settings.Get(ctx, "TUITION_LEAVE_RULE")
		withdrawalRaw, _ = e.Settings.Get(ctx, "TUITION_WITHDRAWAL_RULES")
	}
	if status.Kind == "LEAVE" {
		leaveRule := ParseLeaveRule(leaveRaw)
		charge := ComputeLeaveCharge(rates.Fixed, rates.Theory, &leaveRule)
		return &SpecialTermCharge{
			Kind: status.Kind, StatusTitle: status.StatusTitle, Rates: rates,
			Charge: charge, Note: fmt.Sprintf("وضعیت «%s» — %s", status.StatusTitle, charge.Formula),
		}
	}
	wc := ComputeWithdrawalCharge(degreeID, rates.Fixed,
		PerUnitRates{Theory: rates.Theory, Practical: rates.Practical, General: rates.General},
		ParseWithdrawalRules(withdrawalRaw))
	if wc == nil {
		return nil
	}
	return &SpecialTermCharge{
		Kind: status.Kind, StatusTitle: status.StatusTitle, Rates: rates,
		Charge: wc.Charge, Units: &wc.Units,
		Note: fmt.Sprintf("وضعیت «%s» — %s", status.StatusTitle, wc.Charge.Formula),
	}
}

// ChargeLeaveWithdrawalTuition issues/updates the special-term invoice.
func (e *Engine) ChargeLeaveWithdrawalTuition(ctx context.Context, studentID, termID int64, actorUserID *int64) (charged float64, special *SpecialTermCharge, exempt bool, err error) {
	special = e.ResolveSpecialTermCharge(ctx, studentID, termID)
	if special == nil {
		return 0, nil, false, errors.New("این نیمسال وضعیت مرخصی/انصرافِ قابلِ شارژ ندارد (یا قاعدهٔ انصراف تعریف نشده است).")
	}
	var termTitle string
	_ = e.Pool.QueryRow(ctx, `select title from academic_terms where id = $1`, termID).Scan(&termTitle)
	if termTitle == "" {
		termTitle = fmt.Sprintf("%d", termID)
	}
	amount := special.Charge.Total
	desc := fmt.Sprintf("شهریهٔ وضعیت «%s» در ترم «%s» — %s", special.StatusTitle, termTitle, special.Charge.Formula)
	charged, _, err = e.ChargeTermTuitionWithOptions(ctx, studentID, termID, true, ChargeOptions{
		ActorUserID:         actorUserID,
		AuditAction:         "FINANCE_LEAVE_WITHDRAWAL_CHARGED",
		AmountOverride:      &amount,
		DescriptionOverride: desc,
	})
	if err != nil {
		return 0, special, false, err
	}
	// Exempt course mode zeroes the charge inside the shared path.
	exempt = charged == 0 && amount > 0
	return charged, special, exempt, nil
}
