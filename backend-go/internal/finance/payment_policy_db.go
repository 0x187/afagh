// ═══ Enrollment payment policy — DB layer + financial gate ═══
// Port of evaluateEnrollmentPaymentPolicy (enrollment-payment-policy.ts)
// and enrollment-financial-gate.ts (assertFinancialClearance /
// clearedStudentIds). Migration 0144: degree_level_configs.advanceAmount.
package finance

import (
	"context"
	"math"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/money"
	"backend-go/internal/tuition"
)

// PolicySettings is the minimal settings dependency.
type PolicySettings interface {
	Get(ctx context.Context, key string) (string, error)
}

// PolicyEvaluator evaluates the enrollment payment policy against the DB.
type PolicyEvaluator struct {
	Pool     *pgxpool.Pool
	Settings PolicySettings
	Tuition  *tuition.Engine
}

// NewPolicyEvaluator builds an evaluator; tuition engine is created from
// the same pool/settings when not supplied.
func NewPolicyEvaluator(pool *pgxpool.Pool, settings PolicySettings) *PolicyEvaluator {
	return &PolicyEvaluator{Pool: pool, Settings: settings,
		Tuition: tuition.New(pool, settings)}
}

func (e *PolicyEvaluator) setting(ctx context.Context, key string) string {
	if e.Settings == nil {
		return ""
	}
	v, err := e.Settings.Get(ctx, key)
	if err != nil {
		return ""
	}
	return v
}

// Policy returns the active policy (unknown/empty → NONE).
func (e *PolicyEvaluator) Policy(ctx context.Context) PaymentPolicy {
	return NormalizePaymentPolicy(e.setting(ctx, "ENROLLMENT_PAYMENT_POLICY"))
}

func (e *PolicyEvaluator) debtThreshold(ctx context.Context) float64 {
	n, err := strconv.ParseFloat(strings.TrimSpace(e.setting(ctx, "ENROLLMENT_DEBT_THRESHOLD")), 64)
	if err != nil || math.IsNaN(n) {
		return 0
	}
	return math.Max(0, n)
}

// resolveAdvanceRequired: same-university row preferred, else global;
// missing column/error → 0 (no advance lock).
func (e *PolicyEvaluator) resolveAdvanceRequired(ctx context.Context, degreeLevelID, universityID *int64) float64 {
	if degreeLevelID == nil {
		return 0
	}
	uniArg := int64(-1)
	if universityID != nil {
		uniArg = *universityID
	}
	var raw *string
	err := e.Pool.QueryRow(ctx, `
		select "advanceAmount"::text from degree_level_configs
		 where id = $1 and ("universityId" = $2 or "universityId" is null)
		 order by ("universityId" is null) asc limit 1`, *degreeLevelID, uniArg).Scan(&raw)
	if err != nil || raw == nil {
		return 0
	}
	n, err := strconv.ParseFloat(strings.TrimSpace(*raw), 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) || n <= 0 {
		return 0
	}
	return math.Round(n)
}

// Evaluate ports evaluateEnrollmentPaymentPolicy.
func (e *PolicyEvaluator) Evaluate(ctx context.Context, studentID, termID int64, universityID *int64) (PaymentPolicyState, error) {
	policy := e.Policy(ctx)
	var degreeLevelID, stuUniversity *int64
	_ = e.Pool.QueryRow(ctx,
		`select "degreeLevelId", "universityId" from students where id = $1 limit 1`,
		studentID).Scan(&degreeLevelID, &stuUniversity)
	uni := stuUniversity
	if uni == nil {
		uni = universityID
	}
	threshold := e.debtThreshold(ctx)

	rows, err := e.Pool.Query(ctx, `
		select "termId", "transactionType", coalesce(amount,0)::float8
		  from student_ledger where "studentId" = $1 limit 5000`, studentID)
	if err != nil {
		return PaymentPolicyState{}, err
	}
	var ledger []PolicyLedgerRow
	for rows.Next() {
		var r PolicyLedgerRow
		if rows.Scan(&r.TermID, &r.TransactionType, &r.Amount) == nil {
			ledger = append(ledger, r)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return PaymentPolicyState{}, err
	}

	termTuition, err := e.Tuition.ComputeTermTuition(ctx, studentID, termID, true)
	if err != nil {
		return PaymentPolicyState{}, err
	}
	currentFixed := math.Max(0, math.Round(termTuition.FixedTuitionAfterCoeff))
	previousDebt, fixedPaid, advancePaid := DerivePolicyInputs(ledger, termID, currentFixed)
	advanceRequired := e.resolveAdvanceRequired(ctx, degreeLevelID, uni)

	state := EvaluatePaymentPolicy(policy, previousDebt, currentFixed,
		advanceRequired, fixedPaid, advancePaid, threshold)
	state.UniversityID = uni
	return state, nil
}

// ResolveCurrentTermID ports resolveCurrentTermId.
func (e *PolicyEvaluator) ResolveCurrentTermID(ctx context.Context, universityID *int64) *int64 {
	var id int64
	err := e.Pool.QueryRow(ctx, `
		select id from academic_terms
		 where "isCurrent" = 1
		   and (($1::bigint is null and "universityId" is null)
		        or "universityId" = $1 or "universityId" is null)
		 order by "sortOrder" desc nulls last, id desc limit 1`, universityID).Scan(&id)
	if err == nil {
		return &id
	}
	err = e.Pool.QueryRow(ctx, `
		select id from academic_terms
		 where (($1::bigint is null and "universityId" is null)
		        or "universityId" = $1 or "universityId" is null)
		 order by id desc limit 1`, universityID).Scan(&id)
	if err != nil {
		return nil
	}
	return &id
}

// resolveClearanceTermID: active financial term's academicTermId, else the
// offering term (never financial_terms.id itself).
func (e *PolicyEvaluator) resolveClearanceTermID(ctx context.Context, termID int64, universityID *int64) int64 {
	uniArg := int64(0)
	if universityID != nil {
		uniArg = *universityID
	}
	var academicTermID *int64
	err := e.Pool.QueryRow(ctx, `
		select "academicTermId" from financial_terms
		 where "universityId" = $1 and "isActive" = 1
		 order by "sortOrder" asc nulls last limit 1`, uniArg).Scan(&academicTermID)
	if err == nil && academicTermID != nil {
		return *academicTermID
	}
	return termID
}

// AssertFinancialClearance ports assertFinancialClearance: non-NONE policy
// → policy only; NONE → manual clearance + total-balance threshold.
// Returns "" when allowed, else the Persian error.
func (e *PolicyEvaluator) AssertFinancialClearance(ctx context.Context, studentID, termID int64, universityID *int64) string {
	if e.Policy(ctx) != PolicyNone {
		state, err := e.Evaluate(ctx, studentID, termID, universityID)
		if err != nil || !state.Allowed {
			if err == nil && state.Error != nil {
				return *state.Error
			}
			return "شرایط مالی انتخاب واحد برقرار نیست."
		}
		return ""
	}
	clearanceTermID := e.resolveClearanceTermID(ctx, termID, universityID)
	var isCleared *int
	err := e.Pool.QueryRow(ctx, `
		select "isCleared" from financial_clearances
		 where "studentId" = $1 and "termId" = $2 limit 1`,
		studentID, clearanceTermID).Scan(&isCleared)
	if err != nil || isCleared == nil || *isCleared == 0 {
		return "تسویه‌حساب مالی این ترم ثبت نشده است. برای انتخاب واحد باید بدهکاری‌تان تسویه شود."
	}
	threshold := e.debtThreshold(ctx)
	balance := e.ledgerBalance(ctx, studentID)
	if balance > threshold {
		return "مانده بدهکاری (" + money.GroupThousands(balance) +
			" ریال) بیش از حد مجاز (" + money.GroupThousands(threshold) +
			" ریال) است. ابتدا بدهکاری را کاهش دهید."
	}
	return ""
}

func (e *PolicyEvaluator) ledgerBalance(ctx context.Context, studentID int64) float64 {
	rows, err := e.Pool.Query(ctx, `
		select "transactionType", coalesce(amount,0)::float8
		  from student_ledger where "studentId" = $1`, studentID)
	if err != nil {
		return 0
	}
	defer rows.Close()
	var ledger []LedgerBalanceRow
	for rows.Next() {
		var r LedgerBalanceRow
		if rows.Scan(&r.TransactionType, &r.Amount) == nil {
			ledger = append(ledger, r)
		}
	}
	return LedgerBalance(ledger)
}

// ClearedStudentIDs ports clearedStudentIds (bulk gate). Non-NONE policy
// evaluates each student fail-closed.
func (e *PolicyEvaluator) ClearedStudentIDs(ctx context.Context, studentIDs []int64, termID int64, universityID *int64) map[int64]bool {
	out := map[int64]bool{}
	if len(studentIDs) == 0 {
		return out
	}
	if e.Policy(ctx) != PolicyNone {
		for _, sid := range studentIDs {
			state, err := e.Evaluate(ctx, sid, termID, universityID)
			if err == nil && state.Allowed {
				out[sid] = true
			}
		}
		return out
	}
	clearanceTermID := e.resolveClearanceTermID(ctx, termID, universityID)
	rows, err := e.Pool.Query(ctx, `
		select "studentId" from financial_clearances
		 where "termId" = $1 and "isCleared" = 1 and "studentId" = any($2)`,
		clearanceTermID, studentIDs)
	if err != nil {
		return out
	}
	var cleared []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			cleared = append(cleared, id)
		}
	}
	rows.Close()
	if len(cleared) == 0 {
		return out
	}
	threshold := e.debtThreshold(ctx)
	lrows, err := e.Pool.Query(ctx, `
		select "studentId", "transactionType", coalesce(amount,0)::float8
		  from student_ledger where "studentId" = any($1)`, cleared)
	if err != nil {
		return out
	}
	defer lrows.Close()
	byStudent := map[int64][]LedgerBalanceRow{}
	for lrows.Next() {
		var sid int64
		var r LedgerBalanceRow
		if lrows.Scan(&sid, &r.TransactionType, &r.Amount) == nil {
			byStudent[sid] = append(byStudent[sid], r)
		}
	}
	for _, sid := range cleared {
		if LedgerBalance(byStudent[sid]) <= threshold {
			out[sid] = true
		}
	}
	return out
}
