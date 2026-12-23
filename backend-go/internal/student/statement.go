// ═══ Student statement/finance transcript — port of api/admin/finance/reports/student-statement ═══
package student

import (
	"context"
	"strings"

	"backend-go/internal/finance"
)

// StatementCourse is one course's variable-tuition detail in the official document.
// StatementCourse is the canonical FinanceCourse row (same allocation and
// educational metadata as the finance transcript).
type StatementCourse = FinanceCourse

// StatementRow is a term row in the statement: the SAMA display split + canonical numbers.
type StatementRow struct {
	TermID      int64   `json:"termId"`
	TermCode    string  `json:"termCode"`
	TermTitle   string  `json:"termTitle"`
	StatusTitle *string `json:"statusTitle"`
	StatusCode  *string `json:"statusCode,omitempty"`

	TuitionFixed     float64 `json:"tuitionFixed"`
	TuitionVariable  float64 `json:"tuitionVariable"`
	DiscountFixed    float64 `json:"discountFixed"`
	DiscountVariable float64 `json:"discountVariable"`
	SubjectAdditive  float64 `json:"subjectAdditive"`
	SubjectDeductive float64 `json:"subjectDeductive"`
	Sponsorship      float64 `json:"sponsorship"`
	Payments         float64 `json:"payments"`
	POSPayments      float64 `json:"posPayments"`
	Loans            float64 `json:"loans"`

	Charges                  float64                         `json:"charges"`
	Discounts                float64                         `json:"discounts"`
	DiscountBreakdown        []finance.DiscountBreakdownItem `json:"discountBreakdown"`
	Sponsorships             float64                         `json:"sponsorships"`
	SponsorshipsFromDeposits float64                         `json:"sponsorshipsFromDeposits"`
	CharityCoverage          float64                         `json:"charityCoverage"`
	CanonicalPayments        float64                         `json:"canonicalPayments"`
	ChequesCleared           float64                         `json:"chequesCleared"`
	ChequesPending           float64                         `json:"chequesPending"`
	ChequesBounced           float64                         `json:"chequesBounced"`
	CanonicalLoans           float64                         `json:"canonicalLoans"`
	NetPayable               float64                         `json:"netPayable"`
	Balance                  float64                         `json:"balance"`

	Events                   []FinanceEvent    `json:"events"`
	Courses                  []StatementCourse `json:"courses"`
	CoursesBasis             string            `json:"coursesBasis"`
	TariffGroupCode          *string           `json:"tariffGroupCode"`
	FixedPriceCode           *string           `json:"fixedPriceCode"`
	InitialFixedPriceCode    *string           `json:"initialFixedPriceCode"`
	VariablePriceCode        *string           `json:"variablePriceCode"`
	InitialVariablePriceCode *string           `json:"initialVariablePriceCode"`
}

// StatementStudent is the document identity. Name/Code are retained for the
// existing picker/CSV UI; Finance carries the full transcript identity.
type StatementStudent struct {
	Name    string         `json:"name"`
	Code    string         `json:"code"`
	Finance FinanceStudent `json:"finance"`
}

// StudentStatement is the full statement response.
type StudentStatement struct {
	Rows       []StatementRow   `json:"rows"`
	Totals     FinanceTotals    `json:"totals"`
	Balance    float64          `json:"balance"`
	Student    StatementStudent `json:"student"`
	University UniversityInfo   `json:"university"`
	IssuedAt   string           `json:"issuedAt"`
	Cheques    []FinanceCheque  `json:"cheques"`
	Loans      []FinanceLoan    `json:"loans"`
}

// GetStudentStatement builds the official statement from the canonical path:
//   - rows and totals come from buildFinance (the same finance-statement engine).
//   - the overall balance comes from finance.LedgerBalance over the whole ledger (all terms).
//   - the SAMA column split is display-only (a 1:1 mapping from the raw transaction type).
//   - course details: weights from the official yearly tariff, totals from the ledger's "variable tuition".
func (s *Service) GetStudentStatement(ctx context.Context, studentID int64) (*StudentStatement, error) {
	fin, err := s.GetFinanceByStudentID(ctx, studentID, nil)
	if err != nil {
		return nil, err
	}

	// The whole ledger (all terms) — the 5000-row cap is an exhaustion guard.
	type ledgerRow struct {
		TermID *int64
		Type   *string
		Amount float64
	}
	rows := []ledgerRow{}
	lrows, err := s.Pool.Query(ctx, `
		select "termId", "transactionType", amount::float8
		  from student_ledger where "studentId" = $1 limit 5000`, studentID)
	if err != nil {
		return nil, err
	}
	for lrows.Next() {
		var r ledgerRow
		if err := lrows.Scan(&r.TermID, &r.Type, &r.Amount); err == nil {
			rows = append(rows, r)
		}
	}
	lrows.Close()

	const noTerm = int64(0)
	byTermType := map[int64]map[string]float64{}
	balanceRows := make([]finance.LedgerBalanceRow, 0, len(rows))
	for _, r := range rows {
		key := noTerm
		if r.TermID != nil {
			key = *r.TermID
		}
		t := ""
		if r.Type != nil {
			t = strings.ToUpper(strings.TrimSpace(*r.Type))
		}
		slot := byTermType[key]
		if slot == nil {
			slot = map[string]float64{}
			byTermType[key] = slot
		}
		slot[t] += r.Amount
		balanceRows = append(balanceRows, finance.LedgerBalanceRow{TransactionType: r.Type, Amount: r.Amount})
	}
	balance := finance.LedgerBalance(balanceRows)

	out := &StudentStatement{
		Rows: []StatementRow{}, Totals: fin.Totals, Balance: balance,
		Student: StatementStudent{
			Name: fin.Student.FullName, Code: fin.Student.StudentCode, Finance: fin.Student,
		},
		University: fin.University, IssuedAt: fin.IssuedAt,
		Cheques: fin.Cheques, Loans: fin.Loans,
	}
	for _, st := range fin.Terms {
		byType := byTermType[st.TermID]
		get := func(t string) float64 {
			if byType == nil {
				return 0
			}
			return byType[t]
		}
		termCode := ""
		if st.TermCode != nil {
			termCode = *st.TermCode
		}
		courses := st.Courses
		if courses == nil {
			courses = []StatementCourse{}
		}
		basis := st.CoursesBasis
		if basis == "" {
			basis = "LEDGER"
		}
		out.Rows = append(out.Rows, StatementRow{
			TermID: st.TermID, TermCode: termCode, TermTitle: st.TermTitle,
			StatusTitle: st.StatusTitle, StatusCode: st.StatusCode,
			TuitionFixed: get("TUITION_FIXED"), TuitionVariable: get("TUITION_VARIABLE"),
			DiscountFixed: get("DISCOUNT_FIXED"), DiscountVariable: get("DISCOUNT_VARIABLE"),
			SubjectAdditive: get("SUBJECT_ADDITIVE"), SubjectDeductive: get("SUBJECT_DEDUCTIVE"),
			Sponsorship: get("SPONSORSHIP"), Payments: get("PAYMENT"), POSPayments: get("POS_PAYMENT"),
			Loans:   get("LOAN"),
			Charges: st.Charges, Discounts: st.Discounts, DiscountBreakdown: st.DiscountBreakdown,
			Sponsorships: st.Sponsorships, SponsorshipsFromDeposits: st.SponsorshipsFromDeposits,
			CharityCoverage:   st.CharityCoverage,
			CanonicalPayments: st.Payments, ChequesCleared: st.ChequesCleared,
			ChequesPending: st.ChequesPending, ChequesBounced: st.ChequesBounced,
			CanonicalLoans: st.Loans, NetPayable: st.NetPayable, Balance: st.Balance,
			Events: st.Events, Courses: courses, CoursesBasis: basis,
			TariffGroupCode: st.TariffGroupCode, FixedPriceCode: st.FixedPriceCode,
			InitialFixedPriceCode:    st.InitialFixedPriceCode,
			VariablePriceCode:        st.VariablePriceCode,
			InitialVariablePriceCode: st.InitialVariablePriceCode,
		})
	}
	return out, nil
}
