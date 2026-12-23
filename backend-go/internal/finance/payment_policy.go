// ═══ Enrollment payment policy — pure port of enrollment-payment-policy.ts
// (migration 0144: degree_level_configs.advanceAmount) ═══
package finance

import (
	"fmt"
	"math"
	"strings"

	"backend-go/internal/money"
)

type PaymentPolicy string

const (
	PolicyNone               PaymentPolicy = "NONE"
	PolicyFixedTuition       PaymentPolicy = "FIXED_TUITION"
	PolicyAdvanceByDegree    PaymentPolicy = "ADVANCE_BY_DEGREE"
	PolicyPreviousDebtAndNew PaymentPolicy = "PREVIOUS_DEBT_AND_NEW"
)

// PaymentPolicyLabels — PAYMENT_POLICY_LABELS.
var PaymentPolicyLabels = map[PaymentPolicy]string{
	PolicyNone:               "بدون قفل مالی (تسویه‌حساب دستی)",
	PolicyFixedTuition:       "پرداخت شهریهٔ ثابت همان ترم",
	PolicyAdvanceByDegree:    "پرداخت علیالحسابِ مقطع",
	PolicyPreviousDebtAndNew: "تسویهٔ بدهی قبلی + شهریهٔ ثابت یا علیالحسابِ جدید",
}

// NormalizePaymentPolicy: unknown/empty → NONE (current behavior preserved).
func NormalizePaymentPolicy(raw string) PaymentPolicy {
	switch PaymentPolicy(strings.ToUpper(strings.TrimSpace(raw))) {
	case PolicyFixedTuition, PolicyAdvanceByDegree, PolicyPreviousDebtAndNew:
		return PaymentPolicy(strings.ToUpper(strings.TrimSpace(raw)))
	default:
		return PolicyNone
	}
}

type PaymentPolicyState struct {
	Policy              PaymentPolicy `json:"policy"`
	Allowed             bool          `json:"allowed"`
	Error               *string       `json:"error"`
	PreviousDebt        int64         `json:"previousDebt"`
	CurrentFixedTuition int64         `json:"currentFixedTuition"`
	AdvanceRequired     int64         `json:"advanceRequired"`
	AdvancePaid         int64         `json:"advancePaid"`
	FixedPaid           int64         `json:"fixedPaid"`
	RequiredAmount      int64         `json:"requiredAmount"`
	UniversityID        *int64        `json:"universityId"`
}

func clampRound(v float64) int64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	r := int64(math.Round(v))
	if r < 0 {
		return 0
	}
	return r
}

func faGrouped(v int64) string { return money.GroupThousands(float64(v)) }

// EvaluatePaymentPolicy ports evaluatePaymentPolicy exactly, including the
// branch where FIXED_TUITION/ADVANCE with a zero requirement blocks on
// previous debt with a null error.
func EvaluatePaymentPolicy(policy PaymentPolicy, previousDebt, currentFixedTuition,
	advanceRequired, fixedPaid, advancePaid, debtThreshold float64) PaymentPolicyState {
	base := PaymentPolicyState{
		Policy:              policy,
		Allowed:             true,
		PreviousDebt:        clampRound(previousDebt),
		CurrentFixedTuition: clampRound(currentFixedTuition),
		AdvanceRequired:     clampRound(advanceRequired),
		AdvancePaid:         clampRound(advancePaid),
		FixedPaid:           clampRound(fixedPaid),
	}
	if policy == PolicyNone {
		return base
	}
	threshold := clampRound(debtThreshold)
	debtOk := base.PreviousDebt <= threshold
	fixedOk := base.CurrentFixedTuition > 0 && base.FixedPaid >= base.CurrentFixedTuition
	advanceOk := base.AdvanceRequired > 0 && base.AdvancePaid >= base.AdvanceRequired
	debtError := fmt.Sprintf(
		"ماندهٔ بدهیِ نیمسال‌های قبل شما (%s ریال) بیش از حدِ مجاز (%s ریال) است. ابتدا آن را تسویه کنید.",
		faGrouped(base.PreviousDebt), faGrouped(clampRound(debtThreshold)))

	switch policy {
	case PolicyFixedTuition:
		if base.CurrentFixedTuition <= 0 {
			base.Allowed = debtOk
			base.RequiredAmount = 0
			return base
		}
		base.RequiredAmount = base.CurrentFixedTuition - base.FixedPaid
		if base.RequiredAmount < 0 {
			base.RequiredAmount = 0
		}
		if !debtOk {
			base.Allowed = false
			base.Error = &debtError
		} else if !fixedOk {
			base.Allowed = false
			msg := fmt.Sprintf(
				"برای فعال شدن انتخاب واحد باید %s ریال از شهریهٔ ثابتِ این ترم را پرداخت کنید (پرداخت‌شده: %s از %s ریال). از کارتابل «امور مالی و شهریه» پرداخت آنلاین را انجام دهید.",
				faGrouped(base.RequiredAmount), faGrouped(base.FixedPaid), faGrouped(base.CurrentFixedTuition))
			base.Error = &msg
		}
		return base
	case PolicyAdvanceByDegree:
		if base.AdvanceRequired <= 0 {
			base.Allowed = debtOk
			base.RequiredAmount = 0
			return base
		}
		base.RequiredAmount = base.AdvanceRequired - base.AdvancePaid
		if base.RequiredAmount < 0 {
			base.RequiredAmount = 0
		}
		if !debtOk {
			base.Allowed = false
			base.Error = &debtError
		} else if !advanceOk {
			base.Allowed = false
			msg := fmt.Sprintf(
				"برای فعال شدن انتخاب واحد باید مبلغِ علیالحسابِ مقطع شما (%s ریال) پرداخت شود (پرداخت‌شده: %s ریال). از کارتابل «امور مالی و شهریه» پرداخت آنلاین را انجام دهید.",
				faGrouped(base.AdvanceRequired), faGrouped(base.AdvancePaid))
			base.Error = &msg
		}
		return base
	default: // PREVIOUS_DEBT_AND_NEW
		required := base.AdvanceRequired - base.AdvancePaid
		if v := base.CurrentFixedTuition - base.FixedPaid; v > required {
			required = v
		}
		if required < 0 {
			required = 0
		}
		base.RequiredAmount = required
		if !debtOk {
			base.Allowed = false
			base.Error = &debtError
			return base
		}
		if !fixedOk && !advanceOk {
			base.Allowed = false
			var parts []string
			if base.CurrentFixedTuition > 0 {
				parts = append(parts, fmt.Sprintf("شهریهٔ ثابتِ این ترم (%s ریال)", faGrouped(base.CurrentFixedTuition)))
			}
			if base.AdvanceRequired > 0 {
				parts = append(parts, fmt.Sprintf("علیالحسابِ مقطع (%s ریال)", faGrouped(base.AdvanceRequired)))
			}
			what := strings.Join(parts, " یا ")
			if what == "" {
				what = "شهریهٔ ترم"
			}
			msg := fmt.Sprintf(
				"برای فعال شدن انتخاب واحد باید %s را پرداخت کنید. از کارتابل «امور مالی و شهریه» پرداخت آنلاین را انجام دهید.", what)
			base.Error = &msg
		}
		return base
	}
}

// PolicyLedgerRow is one student_ledger row for policy derivation.
type PolicyLedgerRow struct {
	TermID          *int64
	TransactionType *string
	Amount          float64
}

// DerivePolicyInputs computes previousDebt / fixedPaid / advancePaid from
// ledger rows exactly like evaluateEnrollmentPaymentPolicy.
func DerivePolicyInputs(rows []PolicyLedgerRow, termID int64, currentFixedTuition float64) (
	previousDebt, fixedPaid, advancePaid float64) {
	previous := make([]LedgerBalanceRow, 0, len(rows))
	creditSet := toSet(CreditLedgerTypes)
	for _, r := range rows {
		if r.TermID == nil || *r.TermID != termID {
			previous = append(previous, LedgerBalanceRow{
				TransactionType: r.TransactionType, Amount: r.Amount,
			})
			continue
		}
		t := ""
		if r.TransactionType != nil {
			t = strings.ToUpper(strings.TrimSpace(*r.TransactionType))
		}
		if creditSet[t] {
			fixedPaid += r.Amount
		}
	}
	previousDebt = math.Max(0, math.Round(LedgerBalance(previous)))
	advancePaid = math.Max(0, math.Round(fixedPaid-currentFixedTuition))
	return previousDebt, fixedPaid, advancePaid
}
