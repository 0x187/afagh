// ═══ Wave C: finance ops-health report data layer ═══
// Port of lib/finance-reports/ops-health-data.ts. Student ownership is the
// university boundary; drill-down verifies ownership before any scan and
// returns nil (no disclosure) for a foreign student.
package admin

import (
	"context"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/finance"
	"backend-go/internal/session"
)

const (
	opsHealthMaxScanRows = 5000
	opsHealthMaxContexts = 500
)

// OpsHealthSections mirrors OPS_HEALTH_SECTIONS.
var OpsHealthSections = []string{"all", "cheques", "payments", "formulas"}

// LoadOpsHealthReport returns nil when there is no real university or the
// drill-down student does not belong to it (Next loadOpsHealthReport).
func (s *Service) LoadOpsHealthReport(ctx context.Context, user *session.User, cookie, section string, studentID *int64) (*finance.OpsHealthReport, error) {
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return nil, nil
	}
	uid := *uniID
	if studentID != nil {
		var owned int64
		err := s.DB.Pool.QueryRow(ctx,
			`select id from students where id = $1 and "universityId" = $2`, *studentID, uid).Scan(&owned)
		if err != nil {
			return nil, nil
		}
	}
	wantCheques := section == "all" || section == "cheques"
	wantPayments := section == "all" || section == "payments"
	wantFormulas := section == "all" || section == "formulas"
	scanLimited := false
	input := finance.OpsHealthInput{UniversityID: &uid, StudentID: studentID}

	studentCond := ""
	args := []any{uid}
	if studentID != nil {
		studentCond = ` and st.id = $2`
		args = append(args, *studentID)
	}

	if wantCheques {
		rows, err := s.DB.Pool.Query(ctx, `
			select pc.id, pc."studentId", st."studentCode", u."firstName", u."lastName",
			       pc."chequeNo", pc."bankName", pc."branchCode", pc.amount::text,
			       pc."dueDate", pc.status
			  from payment_cheques pc
			  join students st on st.id = pc."studentId"
			  join users u on u.id = st."userId"
			 where st."universityId" = $1`+studentCond+`
			 order by pc.id desc limit 5000`, args...)
		if err != nil {
			return nil, err
		}
		cheques := []finance.OpsChequeRow{}
		for rows.Next() {
			var r finance.OpsChequeRow
			var first, last, amount *string
			if err := rows.Scan(&r.ID, &r.StudentID, &r.StudentCode, &first, &last,
				&r.ChequeNo, &r.BankName, &r.BranchCode, &amount, &r.DueDate, &r.Status); err != nil {
				rows.Close()
				return nil, err
			}
			r.StudentName = opsStudentName(first, last)
			r.Amount = finance.OpsVal(amount)
			cheques = append(cheques, r)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
		if len(cheques) >= opsHealthMaxScanRows {
			scanLimited = true
		}
		input.Cheques = cheques
	}

	if wantPayments {
		rows, err := s.DB.Pool.Query(ctx, `
			select pt.id, pt."studentId", st."studentCode", u."firstName", u."lastName",
			       pt.amount::text, pt.status, pt.authority, pt.bank_ref_id,
			       pg.title, pt."ledgerTxnId", pt."createdAt", pt.verified_at
			  from payment_transactions pt
			  join students st on st.id = pt."studentId"
			  join users u on u.id = st."userId"
			  left join payment_gateways pg on pg.id = pt."gatewayId"
			 where st."universityId" = $1`+studentCond+`
			 order by pt.id desc limit 5000`, args...)
		if err != nil {
			return nil, err
		}
		txns := []finance.OpsPaymentTxnRow{}
		for rows.Next() {
			var r finance.OpsPaymentTxnRow
			var first, last, amount *string
			if err := rows.Scan(&r.ID, &r.StudentID, &r.StudentCode, &first, &last,
				&amount, &r.Status, &r.Authority, &r.BankRefID, &r.GatewayTitle,
				&r.LedgerTxnID, &r.CreatedAt, &r.VerifiedAt); err != nil {
				rows.Close()
				return nil, err
			}
			r.StudentName = opsStudentName(first, last)
			r.Amount = finance.OpsVal(amount)
			txns = append(txns, r)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
		if len(txns) >= opsHealthMaxScanRows {
			scanLimited = true
		}
		input.PaymentTransactions = txns

		lrows, err := s.DB.Pool.Query(ctx, `
			select sl.id, sl."studentId", st."studentCode", u."firstName", u."lastName",
			       sl.amount::text, sl."transactionType", sl.description, sl."depositType",
			       sl."depositDate", sl."receiptNo", sl."voucherNo", sl."bankName", sl."createdAt"
			  from student_ledger sl
			  join students st on st.id = sl."studentId"
			  join users u on u.id = st."userId"
			 where st."universityId" = $1
			   and sl."transactionType" in ('PAYMENT','POS_PAYMENT')`+studentCond+`
			 order by sl.id desc limit 5000`, args...)
		if err != nil {
			return nil, err
		}
		ledger := []finance.OpsLedgerPaymentRow{}
		for lrows.Next() {
			var r finance.OpsLedgerPaymentRow
			var first, last, amount *string
			if err := lrows.Scan(&r.ID, &r.StudentID, &r.StudentCode, &first, &last,
				&amount, &r.TransactionType, &r.Description, &r.DepositType,
				&r.DepositDate, &r.ReceiptNo, &r.VoucherNo, &r.BankName, &r.CreatedAt); err != nil {
				lrows.Close()
				return nil, err
			}
			r.StudentName = opsStudentName(first, last)
			r.Amount = finance.OpsVal(amount)
			ledger = append(ledger, r)
		}
		lrows.Close()
		if err := lrows.Err(); err != nil {
			return nil, err
		}
		if len(ledger) >= opsHealthMaxScanRows {
			scanLimited = true
		}
		input.LedgerPayments = ledger
	}

	if wantFormulas {
		rows, err := s.DB.Pool.Query(ctx, `
			select id, code, title, "degreeLevelId", "majorId", "facultyId", "termType",
			       "offeringType", "entryYearFrom", "entryYearTo", "termFrom", "termTo",
			       "entryTermId", "currentTermId", "clinicalPhase",
			       "fixedAmount"::text, "perUnitTheory"::text, "perUnitPractical"::text,
			       "perUnitGeneral"::text, "minSummerUnits"::text, "percentUnderMin"::text,
			       priority::text, "isActive", "universityId"
			  from tuition_rules
			 where "universityId" = $1 or "universityId" is null
			 order by priority asc, id asc limit 5000`, uid)
		if err != nil {
			return nil, err
		}
		rules := []finance.OpsTuitionRuleRow{}
		for rows.Next() {
			var r finance.OpsTuitionRuleRow
			var fixed, theory, practical, general, minSummer, percent, priority *string
			if err := rows.Scan(&r.ID, &r.Code, &r.Title, &r.DegreeLevelID, &r.MajorID,
				&r.FacultyID, &r.TermType, &r.OfferingType, &r.EntryYearFrom, &r.EntryYearTo,
				&r.TermFrom, &r.TermTo, &r.EntryTermID, &r.CurrentTermID, &r.ClinicalPhase,
				&fixed, &theory, &practical, &general, &minSummer, &percent, &priority,
				&r.IsActive, &r.UniversityID); err != nil {
				rows.Close()
				return nil, err
			}
			r.FixedAmount = finance.OpsVal(fixed)
			r.PerUnitTheory = finance.OpsVal(theory)
			r.PerUnitPractical = finance.OpsVal(practical)
			r.PerUnitGeneral = finance.OpsVal(general)
			r.MinSummerUnits = finance.OpsVal(minSummer)
			r.PercentUnderMin = finance.OpsVal(percent)
			r.Priority = finance.OpsVal(priority)
			rules = append(rules, r)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
		if len(rules) >= opsHealthMaxScanRows {
			scanLimited = true
		}
		input.TuitionRules = rules

		crows, err := s.DB.Pool.Query(ctx, `
			select st."degreeLevelId", st."majorId", m."facultyId", st."entryYear"
			  from students st
			  left join majors m on m.id = st."majorId"
			 where st."universityId" = $1
			 group by st."degreeLevelId", st."majorId", m."facultyId", st."entryYear"
			 order by st."degreeLevelId" asc, st."majorId" asc, st."entryYear" asc
			 limit 500`, uid)
		if err != nil {
			return nil, err
		}
		contexts := []finance.OpsTuitionContext{}
		for crows.Next() {
			var c finance.OpsTuitionContext
			if err := crows.Scan(&c.DegreeLevelID, &c.MajorID, &c.FacultyID, &c.EntryYear); err != nil {
				crows.Close()
				return nil, err
			}
			c.Label = "مقطع " + opsCtxVal(c.DegreeLevelID) + " / رشته " + opsCtxVal(c.MajorID) +
				" / دانشکده " + opsCtxVal(c.FacultyID) + " / ورود " + opsCtxInt(c.EntryYear)
			contexts = append(contexts, c)
		}
		crows.Close()
		if err := crows.Err(); err != nil {
			return nil, err
		}
		input.Contexts = contexts
	}

	input.ScanLimited = scanLimited
	input.GeneratedAt = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	report := finance.BuildOpsHealthReport(input)
	return &report, nil
}

func opsStudentName(first, last *string) *string {
	name := strings.TrimSpace(deref(first) + " " + deref(last))
	return &name
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func opsCtxVal(v *int64) string {
	if v == nil {
		return "—"
	}
	return strconv.FormatInt(*v, 10)
}

func opsCtxInt(v *int) string {
	if v == nil {
		return "—"
	}
	return strconv.Itoa(*v)
}
