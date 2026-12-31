// ═══ Finance desk embedded editing (FinanceStudentClient port) ═══
// Port of afagh-next admin/finance/student/[id]/FinanceStudentClient +
// admin/finance/actions/{discounts,sponsorships,cheques,loans,ledger}.ts
// (chargeByFormula) and the current-term formula/enhanced-tuition display
// of student/[id]/page.tsx. Money is safe-integer rials only; status is
// always decided server-side; segregation of duties and the fixed-amount
// cap (≤ charged tuition of the term) mirror Next exactly.
package admin

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/finance"
	"backend-go/internal/money"
	"backend-go/internal/session"
	"backend-go/internal/tuition"
)

// ── Pure helpers (unit-tested) ──

func clampPercent(v float64) float64 {
	if math.IsNaN(v) || v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

// fixedCapExceeded mirrors discountSponsorshipCapTx usage: approved fixed
// discounts+sponsorships + candidate must not exceed charged tuition.
func fixedCapExceeded(charges, fixedApproved, candidate float64) bool {
	return fixedApproved+candidate > charges
}

func sponsorshipStatusAllowed(current, next string) bool {
	if next == "REJECTED" {
		return current == "PENDING"
	}
	return current == "PENDING" || current == "CONFIRMED"
}

const loanTwoStepThreshold = 100_000_000

// ── Manage payload ──

type ManageDiscount struct {
	ID        int64   `json:"id"`
	TypeTitle *string `json:"typeTitle"`
	Kind      string  `json:"kind"`
	Percent   float64 `json:"percent"`
	Amount    float64 `json:"amount"`
	AppliesTo string  `json:"appliesTo"`
	Status    string  `json:"status"`
	TermID    *int64  `json:"termId"`
	Reason    *string `json:"reason"`
}

type ManageSponsorship struct {
	ID              int64   `json:"id"`
	SponsorTitle    *string `json:"sponsorTitle"`
	CoverageKind    string  `json:"coverageKind"`
	Percent         float64 `json:"percent"`
	FixedPercent    float64 `json:"fixedPercent"`
	VariablePercent float64 `json:"variablePercent"`
	Amount          float64 `json:"amount"`
	AppliesTo       string  `json:"appliesTo"`
	Status          string  `json:"status"`
	TermID          *int64  `json:"termId"`
	ReferenceNo     *string `json:"referenceNo"`
}

type ManageCheque struct {
	ID         int64   `json:"id"`
	TermID     *int64  `json:"termId"`
	ChequeNo   *string `json:"chequeNo"`
	BankName   *string `json:"bankName"`
	BranchCode *string `json:"branchCode"`
	Amount     float64 `json:"amount"`
	Status     string  `json:"status"`
	DueDate    *string `json:"dueDate"`
	RemindedAt *string `json:"remindedAt"`
	ClearedAt  *string `json:"clearedAt"`
	Note       *string `json:"note"`
}

type ManageLoan struct {
	ID               int64   `json:"id"`
	TermID           *int64  `json:"termId"`
	Lender           string  `json:"lender"`
	LoanCode         *string `json:"loanCode"`
	Amount           float64 `json:"amount"`
	Installments     *int    `json:"installments"`
	FirstDueDate     *string `json:"firstDueDate"`
	Status           string  `json:"status"`
	ProductTitle     *string `json:"productTitle"`
	WelfareFundID    *int64  `json:"welfareFundId"`
	WelfareFundTitle *string `json:"welfareFundTitle"`
	Note             *string `json:"note"`
}

// ManageEnhanced is the React-facing enhanced-tuition display shape.
type ManageEnhanced struct {
	TermTitle                string  `json:"termTitle"`
	Fixed                    float64 `json:"fixed"`
	Variable                 float64 `json:"variable"`
	FixedCoefficient         float64 `json:"fixedCoefficient"`
	VariableCoefficient      float64 `json:"variableCoefficient"`
	FixedAfterCoefficient    float64 `json:"fixedAfterCoefficient"`
	VariableAfterCoefficient float64 `json:"variableAfterCoefficient"`
	SubjectAdditive          float64 `json:"subjectAdditive"`
	SubjectDeductive         float64 `json:"subjectDeductive"`
	SubjectFeesTotal         float64 `json:"subjectFeesTotal"`
	Total                    float64 `json:"total"`
	OverrideReason           *string `json:"overrideReason"`
}

type ManageFormula struct {
	TermTitle      string  `json:"termTitle"`
	FormulaID      *int64  `json:"formulaId"`
	Title          *string `json:"title"`
	Mode           string  `json:"mode"`
	TheoryUnits    float64 `json:"theoryUnits"`
	PracticalUnits float64 `json:"practicalUnits"`
	GeneralUnits   float64 `json:"generalUnits"`
	TheoryRate     float64 `json:"theoryRate"`
	PracticalRate  float64 `json:"practicalRate"`
	GeneralRate    float64 `json:"generalRate"`
	FixedAmount    float64 `json:"fixedAmount"`
	VariableAmount float64 `json:"variableAmount"`
	FormulaTitle   *string `json:"formulaTitle"`
	Buckets        struct {
		Theory    float64 `json:"theory"`
		Practical float64 `json:"practical"`
		General   float64 `json:"general"`
	} `json:"buckets"`
	Fixed    float64 `json:"fixed"`
	Variable float64 `json:"variable"`
	Total    float64 `json:"total"`
	TermID   *int64  `json:"termId"`
}

type DeskManage struct {
	StudentID       int64               `json:"studentId"`
	Terms           []DeskTerm          `json:"terms"`
	DiscountTypes   []DiscountType      `json:"discountTypes"`
	Sponsors        []Sponsor           `json:"sponsors"`
	Discounts       []ManageDiscount    `json:"discounts"`
	Sponsorships    []ManageSponsorship `json:"sponsorships"`
	Cheques         []ManageCheque      `json:"cheques"`
	Loans           []ManageLoan        `json:"loans"`
	LoanProducts    []LoanProduct       `json:"loanProducts"`
	WelfareFunds    []OptionItem        `json:"welfareFunds"`
	Formula         *ManageFormula      `json:"formula"`
	EnhancedTuition *ManageEnhanced     `json:"enhanced"`
}

// formulaTermPool ports the termCode window of finance-rules/formulas.ts
// pickFormula: rules whose termFrom/termTo window contains the term code
// (and that otherwise match the student) take precedence over base rules;
// out-of-window ranged rules are excluded. Pure; unit-tested.
func formulaTermPool(formulas []finance.FormulaLike, ranged map[int64][2]*string,
	degreeID, majorID *int64, entryYear *int, termCode *string) []finance.FormulaLike {
	code := math.NaN()
	if termCode != nil {
		if v, err := strconv.ParseFloat(strings.TrimSpace(*termCode), 64); err == nil {
			code = v
		}
	}
	matches := func(f finance.FormulaLike) bool {
		if f.DegreeLevelID != nil && (degreeID == nil || *f.DegreeLevelID != *degreeID) {
			return false
		}
		if f.MajorID != nil && (majorID == nil || *f.MajorID != *majorID) {
			return false
		}
		if f.EntryYearFrom != nil && (entryYear == nil || *entryYear < *f.EntryYearFrom) {
			return false
		}
		if f.EntryYearTo != nil && (entryYear == nil || *entryYear > *f.EntryYearTo) {
			return false
		}
		r := ranged[f.ID]
		if r[0] != nil && *r[0] != "" {
			from, err := strconv.ParseFloat(strings.TrimSpace(*r[0]), 64)
			if err != nil || math.IsNaN(code) || code < from {
				return false
			}
		}
		if r[1] != nil && *r[1] != "" {
			to, err := strconv.ParseFloat(strings.TrimSpace(*r[1]), 64)
			if err != nil || math.IsNaN(code) || code > to {
				return false
			}
		}
		return true
	}
	matched := []finance.FormulaLike{}
	rangedMatched := []finance.FormulaLike{}
	for _, f := range formulas {
		if !matches(f) {
			continue
		}
		matched = append(matched, f)
		r := ranged[f.ID]
		if (r[0] != nil && *r[0] != "") || (r[1] != nil && *r[1] != "") {
			rangedMatched = append(rangedMatched, f)
		}
	}
	if len(rangedMatched) > 0 {
		return rangedMatched
	}
	return matched
}

// computeFormulaTuition ports finance-engine/formulas.ts computeFormulaTuition
// using the existing Go finance.PickFormula/BucketCourseUnits ports, with the
// termFrom/termTo window applied via formulaTermPool.
func (s *Service) computeFormulaTuition(ctx context.Context, studentID, termID int64) (*ManageFormula, int64) {
	var degreeID, majorID *int64
	var entryYear *int
	if err := s.DB.Pool.QueryRow(ctx,
		`select "degreeLevelId", "majorId", "entryYear" from students where id = $1`, studentID).
		Scan(&degreeID, &majorID, &entryYear); err != nil {
		return nil, 0
	}
	out := &ManageFormula{TermID: &termID}
	var termCode *string
	_ = s.DB.Pool.QueryRow(ctx, `select title, "termCode" from academic_terms where id = $1`, termID).
		Scan(&out.TermTitle, &termCode)
	rows, err := s.DB.Pool.Query(ctx, `
		select id, code, title, "degreeLevelId", "majorId", "entryYearFrom", "entryYearTo",
		       "fixedAmount"::float8, "perUnitTheory"::float8, "perUnitPractical"::float8,
		       "perUnitGeneral"::float8, priority, "isActive", "termFrom", "termTo"
		  from tuition_rules where "isActive" = 1`)
	if err != nil {
		return out, 0
	}
	formulas := []finance.FormulaLike{}
	ranged := map[int64][2]*string{}
	for rows.Next() {
		var f finance.FormulaLike
		var fixed, theory, practical, general float64
		var priority *int
		var termFrom, termTo *string
		if rows.Scan(&f.ID, &f.Code, &f.Title, &f.DegreeLevelID, &f.MajorID,
			&f.EntryYearFrom, &f.EntryYearTo, &fixed, &theory, &practical, &general,
			&priority, &f.IsActive, &termFrom, &termTo) == nil {
			f.FixedAmount, f.PerUnitTheory, f.PerUnitPractical, f.PerUnitGeneral = fixed, theory, practical, general
			if priority != nil {
				f.Priority = *priority
			}
			formulas = append(formulas, f)
			ranged[f.ID] = [2]*string{termFrom, termTo}
		}
	}
	rows.Close()
	pool := formulaTermPool(formulas, ranged, degreeID, majorID, entryYear, termCode)
	picked := finance.PickFormula(pool, finance.FormulaContext{
		DegreeLevelID: degreeID, MajorID: majorID, EntryYear: entryYear,
	})
	if picked == nil {
		return out, 0
	}
	out.FormulaTitle = picked.Title
	out.Title = picked.Title
	out.FormulaID = &picked.ID
	out.Mode = "formula"
	out.TheoryRate = finance.ToNum(picked.PerUnitTheory)
	out.PracticalRate = finance.ToNum(picked.PerUnitPractical)
	out.GeneralRate = finance.ToNum(picked.PerUnitGeneral)
	orows, err := s.DB.Pool.Query(ctx, `
		select c.units, c."theoreticalUnits", c."practicalUnits", c."courseType"
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1 and o."termId" = $2 and e."sourceUniversityId" is null`,
		studentID, termID)
	if err == nil {
		buckets := []finance.UnitBuckets{}
		for orows.Next() {
			var units, theo, prac any
			var ctype *string
			if orows.Scan(&units, &theo, &prac, &ctype) == nil {
				buckets = append(buckets, finance.BucketCourseUnits(units, theo, prac, ctype))
			}
		}
		orows.Close()
		total := finance.TotalBuckets(buckets)
		out.Buckets.Theory, out.Buckets.Practical, out.Buckets.General = total.Theory, total.Practical, total.General
		out.TheoryUnits, out.PracticalUnits, out.GeneralUnits = total.Theory, total.Practical, total.General
		breakdown := finance.TuitionFromFormula(finance.FormulaRates{
			FixedAmount: picked.FixedAmount, PerUnitTheory: picked.PerUnitTheory,
			PerUnitPractical: picked.PerUnitPractical, PerUnitGeneral: picked.PerUnitGeneral,
		}, total)
		out.Fixed, out.Variable, out.Total = breakdown.Fixed, breakdown.Variable, breakdown.Total
		out.FixedAmount, out.VariableAmount = breakdown.Fixed, breakdown.Variable
	}
	return out, picked.ID
}

// GetDeskManage returns everything FinanceStudentClient needs for one student.
func (s *Service) GetDeskManage(ctx context.Context, user *session.User, cookie string, studentID int64) (*DeskManage, error) {
	uniID, err := s.requireStudentUni(ctx, user, cookie, studentID)
	if err != nil {
		return nil, err
	}
	out := &DeskManage{
		StudentID: studentID, Terms: []DeskTerm{}, DiscountTypes: []DiscountType{},
		Sponsors: []Sponsor{}, Discounts: []ManageDiscount{}, Sponsorships: []ManageSponsorship{},
		Cheques: []ManageCheque{}, Loans: []ManageLoan{}, LoanProducts: []LoanProduct{},
		WelfareFunds: []OptionItem{},
	}
	// Terms (uni-scoped, newest first — Next page order).
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, "termCode", title, "isCurrent" from academic_terms
		 where ("universityId" = $1 or "universityId" is null) order by id desc`, uniID); err == nil {
		for rows.Next() {
			var t DeskTerm
			if rows.Scan(&t.ID, &t.TermCode, &t.TermTitle, &t.IsCurrent) == nil {
				out.Terms = append(out.Terms, t)
			}
		}
		rows.Close()
	}
	// Active catalogs (uni-scoped).
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, coalesce(code,''), coalesce(title,''), coalesce(kind,'PERCENT'),
		       "defaultPercent"::float8, "defaultAmount"::float8, "maxPercent"::float8,
		       coalesce("requiresApproval",0)
		  from tuition_discount_types
		 where "isActive" = 1 and ("universityId" = $1 or "universityId" is null) order by title`, uniID); err == nil {
		for rows.Next() {
			var d DiscountType
			var reqApproval int
			if rows.Scan(&d.ID, &d.Code, &d.Title, &d.Kind, &d.DefaultPercent, &d.DefaultAmount, &d.MaxPercent, &reqApproval) == nil {
				d.IsActive = true
				d.RequiresApproval = reqApproval != 0
				out.DiscountTypes = append(out.DiscountTypes, d)
			}
		}
		rows.Close()
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, coalesce(code,''), coalesce(title,'') from tuition_sponsors
		 where "isActive" = 1 and ("universityId" = $1 or "universityId" is null) order by title`, uniID); err == nil {
		for rows.Next() {
			var sp Sponsor
			if rows.Scan(&sp.ID, &sp.Code, &sp.Title) == nil {
				sp.IsActive = true
				out.Sponsors = append(out.Sponsors, sp)
			}
		}
		rows.Close()
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, coalesce(code,''), coalesce(title,''), coalesce(lender,''),
		       "maxAmount"::float8, "defaultAmount"::float8, coalesce("defaultInstallments",1)
		  from loan_products
		 where "isActive" = 1 and ("universityId" = $1 or "universityId" is null) order by title`, uniID); err == nil {
		for rows.Next() {
			var l LoanProduct
			if rows.Scan(&l.ID, &l.Code, &l.Title, &l.Lender, &l.MaxAmount, &l.DefaultAmount, &l.DefaultInstallments) == nil {
				l.IsActive = true
				out.LoanProducts = append(out.LoanProducts, l)
			}
		}
		rows.Close()
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, title from welfare_funds
		 where "isActive" = 1 and ("universityId" = $1 or "universityId" is null) order by title`, uniID); err == nil {
		for rows.Next() {
			var w OptionItem
			if rows.Scan(&w.ID, &w.Title) == nil {
				out.WelfareFunds = append(out.WelfareFunds, w)
			}
		}
		rows.Close()
	}
	// Student rows.
	if rows, err := s.DB.Pool.Query(ctx, `
		select d.id, t.title, d.kind, coalesce(d.percent,0)::float8, coalesce(d.amount,0)::float8,
		       coalesce(d."appliesTo",'BOTH'), d.status, d."termId", d.reason
		  from student_discounts d
		  left join tuition_discount_types t on t.id = d."discountTypeId"
		 where d."studentId" = $1 order by d.id desc`, studentID); err == nil {
		for rows.Next() {
			var d ManageDiscount
			if rows.Scan(&d.ID, &d.TypeTitle, &d.Kind, &d.Percent, &d.Amount, &d.AppliesTo, &d.Status, &d.TermID, &d.Reason) == nil {
				out.Discounts = append(out.Discounts, d)
			}
		}
		rows.Close()
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select sp.id, t.title, sp."coverageKind",
		       greatest(coalesce(sp.fixed_percent,0), coalesce(sp.variable_percent,0))::float8,
		       coalesce(sp.fixed_percent,0)::float8, coalesce(sp.variable_percent,0)::float8,
		       coalesce(sp.amount,0)::float8, coalesce(sp."appliesTo",'BOTH'),
		       sp.status, sp."termId", sp."referenceNo"
		  from student_sponsorships sp
		  left join tuition_sponsors t on t.id = sp."sponsorId"
		 where sp."studentId" = $1 order by sp.id desc`, studentID); err == nil {
		for rows.Next() {
			var sp ManageSponsorship
			if rows.Scan(&sp.ID, &sp.SponsorTitle, &sp.CoverageKind, &sp.Percent, &sp.FixedPercent, &sp.VariablePercent, &sp.Amount, &sp.AppliesTo, &sp.Status, &sp.TermID, &sp.ReferenceNo) == nil {
				out.Sponsorships = append(out.Sponsorships, sp)
			}
		}
		rows.Close()
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, "termId", "chequeNo", "bankName", "branchCode", amount::float8, status,
		       "dueDate", "remindedAt", "clearedAt", note
		  from payment_cheques where "studentId" = $1 order by "dueDate" desc`, studentID); err == nil {
		for rows.Next() {
			var c ManageCheque
			var due, reminded, cleared *time.Time
			if rows.Scan(&c.ID, &c.TermID, &c.ChequeNo, &c.BankName, &c.BranchCode, &c.Amount, &c.Status, &due, &reminded, &cleared, &c.Note) == nil {
				if due != nil {
					v := due.UTC().Format("2006-01-02")
					c.DueDate = &v
				}
				if reminded != nil {
					v := reminded.UTC().Format("2006-01-02")
					c.RemindedAt = &v
				}
				if cleared != nil {
					v := cleared.UTC().Format("2006-01-02")
					c.ClearedAt = &v
				}
				out.Cheques = append(out.Cheques, c)
			}
		}
		rows.Close()
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select l.id, l."termId", l.lender, l."loanCode", l.amount::float8, l.installments,
		       l."firstDueDate", l.status, p.title, l."welfareFundId", w.title, l.note
		  from student_loans l
		  left join loan_products p on p.id = l."loanProductId"
		  left join welfare_funds w on w.id = l."welfareFundId"
		 where l."studentId" = $1 order by l.id desc`, studentID); err == nil {
		for rows.Next() {
			var l ManageLoan
			var firstDue *time.Time
			if rows.Scan(&l.ID, &l.TermID, &l.Lender, &l.LoanCode, &l.Amount, &l.Installments, &firstDue, &l.Status, &l.ProductTitle, &l.WelfareFundID, &l.WelfareFundTitle, &l.Note) == nil {
				if firstDue != nil {
					v := firstDue.UTC().Format("2006-01-02")
					l.FirstDueDate = &v
				}
				out.Loans = append(out.Loans, l)
			}
		}
		rows.Close()
	}
	// Current-term formula + enhanced tuition (Next: current term, else first).
	var currentTerm *DeskTerm
	for i := range out.Terms {
		if out.Terms[i].IsCurrent != nil && *out.Terms[i].IsCurrent == 1 {
			currentTerm = &out.Terms[i]
			break
		}
	}
	if currentTerm == nil && len(out.Terms) > 0 {
		currentTerm = &out.Terms[0]
	}
	if currentTerm != nil {
		out.Formula, _ = s.computeFormulaTuition(ctx, studentID, currentTerm.ID)
		var settings tuition.Settings
		if s.Store != nil {
			settings = s.Store
		}
		if enhanced, err := tuition.New(s.DB.Pool, settings).ComputeTermTuition(ctx, studentID, currentTerm.ID, true); err == nil && enhanced != nil {
			me := &ManageEnhanced{
				TermTitle: currentTerm.TermTitle,
				Fixed:     enhanced.FixedTuition, Variable: enhanced.VariableTuition,
				FixedCoefficient:         enhanced.FixedCoefficient,
				VariableCoefficient:      enhanced.VariableCoefficient,
				FixedAfterCoefficient:    enhanced.FixedTuitionAfterCoeff,
				VariableAfterCoefficient: enhanced.VariableTuitionAfterCoeff,
				SubjectFeesTotal:         enhanced.SubjectFeesTotal,
				Total:                    enhanced.TotalTuition, OverrideReason: enhanced.OverrideReason,
			}
			for _, fee := range enhanced.SubjectFees {
				if fee.Amount >= 0 {
					me.SubjectAdditive += fee.Amount
				} else {
					me.SubjectDeductive += -fee.Amount
				}
			}
			out.EnhancedTuition = me
		}
	}
	return out, nil
}

// ── Shared tx helpers ──

func creatorOfTx(ctx context.Context, tx pgx.Tx, entityType string, entityID int64) *int64 {
	var creator *int64
	_ = tx.QueryRow(ctx, `
		select "actorUserId" from audit_logs
		 where "entityType" = $1 and "entityId" = $2 order by id limit 1`,
		entityType, entityID).Scan(&creator)
	return creator
}

// fixedCapTx mirrors discountSponsorshipCapTx (charges + approved fixed sum).
func fixedCapTx(ctx context.Context, tx pgx.Tx, studentID, termID int64, excludeSponsorshipID int64) (charges, fixedApproved float64) {
	_ = tx.QueryRow(ctx, `
		select coalesce(sum(amount),0)::float8 from student_ledger
		 where "studentId" = $1 and "termId" = $2
		   and "transactionType" = any($3) and amount > 0`,
		studentID, termID, finance.DebtLedgerTypes).Scan(&charges)
	var d, sp float64
	_ = tx.QueryRow(ctx, `
		select coalesce(sum(amount),0)::float8 from student_discounts
		 where "studentId" = $1 and "termId" = $2 and status = 'APPROVED' and kind = 'FIXED'`,
		studentID, termID).Scan(&d)
	_ = tx.QueryRow(ctx, `
		select coalesce(sum(amount),0)::float8 from student_sponsorships
		 where "studentId" = $1 and "termId" = $2 and status in ('CONFIRMED','PAID')
		   and "coverageKind" = 'FIXED' and id <> $3`,
		studentID, termID, excludeSponsorshipID).Scan(&sp)
	return charges, d + sp
}

func capError(charges float64) error {
	return fmt.Errorf("سقف اثر مالی: جمع تخفیف/پوشش از شهریهٔ شارژشدهٔ ترم (%s ریال) بیشتر می‌شود",
		money.GroupThousands(charges))
}

func appliesToOrBoth(v string) string {
	if v == "FIXED" || v == "VARIABLE" {
		return v
	}
	return "BOTH"
}

// ── Discount ──

type AddDiscountInput struct {
	StudentID      int64     `json:"studentId"`
	TermID         *int64    `json:"termId"`
	DiscountTypeID int64     `json:"discountTypeId"`
	Percent        float64   `json:"percent"`
	Amount         RialInput `json:"amount"`
	AppliesTo      string    `json:"appliesTo"`
	Reason         string    `json:"reason"`
}

func (s *Service) AddDiscount(ctx context.Context, user *session.User, cookie string, in AddDiscountInput) error {
	uniID, err := s.requireStudentUni(ctx, user, cookie, in.StudentID)
	if err != nil {
		return err
	}
	var kind string
	var maxPercent *float64
	var requiresApproval *int
	var typeUni *int64
	err = s.DB.Pool.QueryRow(ctx, `
		select kind, "maxPercent"::float8, "requiresApproval", "universityId"
		  from tuition_discount_types where id = $1`, in.DiscountTypeID).
		Scan(&kind, &maxPercent, &requiresApproval, &typeUni)
	if err != nil {
		return errors.New("نوع تخفیف یافت نشد")
	}
	if typeUni != nil && *typeUni != uniID {
		return errors.New("نوع تخفیف متعلق به دانشگاه دیگری است")
	}
	percent := clampPercent(in.Percent)
	if maxPercent != nil && percent > *maxPercent {
		return fmt.Errorf("درصد تخفیف از سقف مجاز (%s٪) بیشتر است", strconv.FormatFloat(*maxPercent, 'f', -1, 64))
	}
	status := "APPROVED"
	if requiresApproval != nil && *requiresApproval == 1 {
		status = "PENDING"
	}
	if kind == "FIXED" {
		if in.TermID == nil {
			return errors.New("تخفیف مبلغ ثابت باید به یک نیمسال مشخص تعلق داشته باشد")
		}
		if in.Amount.Invalid || in.Amount.Value <= 0 {
			return errors.New("مبلغ تخفیف ثابت باید عدد صحیح مثبت (ریال) باشد")
		}
	} else if in.Amount.Invalid {
		return errors.New("مبلغ نامعتبر است (می‌بایست عدد صحیح ریال باشد).")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if status == "APPROVED" && kind == "FIXED" && in.TermID != nil {
		charges, fixedApproved := fixedCapTx(ctx, tx, in.StudentID, *in.TermID, 0)
		if fixedCapExceeded(charges, fixedApproved, float64(in.Amount.Value)) {
			return capError(charges)
		}
	}
	var approvedBy *int64
	var approvedAt *time.Time
	if status == "APPROVED" {
		approvedBy = &user.ID
		now := time.Now()
		approvedAt = &now
	}
	var id int64
	if err := tx.QueryRow(ctx, `
		insert into student_discounts
		  ("universityId","studentId","termId","discountTypeId",kind,percent,amount,"appliesTo",status,reason,"approvedBy","approvedAt")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
		uniID, in.StudentID, in.TermID, in.DiscountTypeID, kind,
		strconv.FormatFloat(percent, 'f', -1, 64), in.Amount.Value,
		appliesToOrBoth(in.AppliesTo), status, cleanOpt(in.Reason), approvedBy, approvedAt).Scan(&id); err != nil {
		return err
	}
	action := "FINANCE_DISCOUNT_ADDED_PENDING"
	if status == "APPROVED" {
		action = "FINANCE_DISCOUNT_ADDED_APPROVED"
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, action, "student_discounts", id,
		auditJSON(map[string]any{"studentId": in.StudentID, "discountTypeId": in.DiscountTypeID, "percent": percent, "status": status})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

type IDStatusInput struct {
	ID     int64  `json:"id"`
	Status string `json:"status"`
}

func (s *Service) SetDiscountStatus(ctx context.Context, user *session.User, cookie string, in IDStatusInput) error {
	if in.Status != "APPROVED" && in.Status != "REJECTED" {
		return errors.New("وضعیت نامعتبر است.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var termID *int64
	var kind, status string
	var amount float64
	err = tx.QueryRow(ctx, `
		select "studentId", "termId", kind, status, amount::float8
		  from student_discounts where id = $1 for update`, in.ID).
		Scan(&studentID, &termID, &kind, &status, &amount)
	if err != nil {
		return errors.New("تخفیف یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if status != "PENDING" {
		return errors.New("این تخفیف قبلاً تصمیم‌گیری شده است (فقط «در انتظار» قابل تأیید/رد است).")
	}
	if creator := creatorOfTx(ctx, tx, "student_discounts", in.ID); creator != nil && *creator == user.ID {
		return errors.New("تأییدکنندهٔ تخفیف باید با ثبت‌کننده متفاوت باشد (تفکیک وظایف)")
	}
	if in.Status == "APPROVED" && termID != nil && kind == "FIXED" {
		charges, fixedApproved := fixedCapTx(ctx, tx, studentID, *termID, 0)
		if fixedCapExceeded(charges, fixedApproved, amount) {
			return capError(charges)
		}
	}
	var approvedAt *time.Time
	if in.Status == "APPROVED" {
		now := time.Now()
		approvedAt = &now
	}
	tag, err := tx.Exec(ctx, `
		update student_discounts set status = $2, "approvedBy" = $3, "approvedAt" = $4
		 where id = $1 and status = 'PENDING'`, in.ID, in.Status, user.ID, approvedAt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("تغییر همزمان — دوباره تلاش کنید.")
	}
	action := "FINANCE_DISCOUNT_REJECTED"
	if in.Status == "APPROVED" {
		action = "FINANCE_DISCOUNT_APPROVED"
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, action, "student_discounts", in.ID,
		auditJSON(map[string]any{"studentId": studentID})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) DeleteDiscount(ctx context.Context, user *session.User, cookie string, id int64) error {
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var status string
	if err := tx.QueryRow(ctx, `select "studentId", status from student_discounts where id = $1 for update`, id).
		Scan(&studentID, &status); err != nil {
		return errors.New("تخفیف یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if status == "APPROVED" {
		return errors.New("تخفیف تأییدشده در محاسبهٔ شهریه اثر دارد — قابل حذف نیست؛ ابتدا ردش کنید (REJECTED).")
	}
	if _, err := tx.Exec(ctx, `delete from student_discounts where id = $1`, id); err != nil {
		return err
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_DISCOUNT_DELETED", "student_discounts", id,
		auditJSON(map[string]any{"studentId": studentID, "wasStatus": status})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ── Sponsorship ──

type AddSponsorshipInput struct {
	StudentID    int64     `json:"studentId"`
	TermID       *int64    `json:"termId"`
	SponsorID    int64     `json:"sponsorId"`
	CoverageKind string    `json:"coverageKind"`
	Percent      float64   `json:"percent"`
	Amount       RialInput `json:"amount"`
	AppliesTo    string    `json:"appliesTo"`
	ReferenceNo  string    `json:"referenceNo"`
}

func (s *Service) AddSponsorship(ctx context.Context, user *session.User, cookie string, in AddSponsorshipInput) error {
	uniID, err := s.requireStudentUni(ctx, user, cookie, in.StudentID)
	if err != nil {
		return err
	}
	var sponsorUni *int64
	if err := s.DB.Pool.QueryRow(ctx, `select "universityId" from tuition_sponsors where id = $1`, in.SponsorID).
		Scan(&sponsorUni); err != nil {
		return errors.New("بنیاد یافت نشد")
	}
	if sponsorUni != nil && *sponsorUni != uniID {
		return errors.New("بنیاد متعلق به دانشگاه دیگری است")
	}
	if in.Amount.Invalid {
		return errors.New("مبلغ نامعتبر است (می‌بایست عدد صحیح ریال باشد).")
	}
	pct := clampPercent(in.Percent)
	appliesTo := appliesToOrBoth(in.AppliesTo)
	fixedPct, variablePct := pct, pct
	if appliesTo == "VARIABLE" {
		fixedPct = 0
	}
	if appliesTo == "FIXED" {
		variablePct = 0
	}
	coverageKind := "PERCENT"
	if in.CoverageKind == "FIXED" {
		coverageKind = "FIXED"
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id int64
	if err := tx.QueryRow(ctx, `
		insert into student_sponsorships
		  ("universityId","studentId","termId","sponsorId","coverageKind",fixed_percent,variable_percent,amount,"appliesTo","referenceNo",status)
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PENDING') returning id`,
		uniID, in.StudentID, in.TermID, in.SponsorID, coverageKind,
		strconv.FormatFloat(fixedPct, 'f', -1, 64), strconv.FormatFloat(variablePct, 'f', -1, 64),
		in.Amount.Value, appliesTo, cleanOpt(in.ReferenceNo)).Scan(&id); err != nil {
		return err
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_SPONSORSHIP_ADDED_PENDING", "student_sponsorships", id,
		auditJSON(map[string]any{"studentId": in.StudentID, "sponsorId": in.SponsorID})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) SetSponsorshipStatus(ctx context.Context, user *session.User, cookie string, in IDStatusInput) error {
	if in.Status != "CONFIRMED" && in.Status != "PAID" && in.Status != "REJECTED" {
		return errors.New("وضعیت نامعتبر است.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var termID *int64
	var coverageKind, status string
	var amount float64
	err = tx.QueryRow(ctx, `
		select "studentId", "termId", "coverageKind", status, amount::float8
		  from student_sponsorships where id = $1 for update`, in.ID).
		Scan(&studentID, &termID, &coverageKind, &status, &amount)
	if err != nil {
		return errors.New("پوشش یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if !sponsorshipStatusAllowed(status, in.Status) {
		return errors.New("انتقال نامعتبر: پوشش فقط از «در انتظار» تأیید/پرداخت می‌شود؛ «ردشده» پایانی است.")
	}
	if creator := creatorOfTx(ctx, tx, "student_sponsorships", in.ID); creator != nil && *creator == user.ID {
		return errors.New("تأییدکنندهٔ پوشش باید با ثبت‌کننده متفاوت باشد (تفکیک وظایف)")
	}
	if (in.Status == "CONFIRMED" || in.Status == "PAID") && termID != nil && coverageKind == "FIXED" {
		charges, fixedApproved := fixedCapTx(ctx, tx, studentID, *termID, in.ID)
		if fixedCapExceeded(charges, fixedApproved, amount) {
			return capError(charges)
		}
	}
	tag, err := tx.Exec(ctx, `update student_sponsorships set status = $2 where id = $1 and status = $3`,
		in.ID, in.Status, status)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("تغییر همزمان — دوباره تلاش کنید.")
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_SPONSORSHIP_"+in.Status, "student_sponsorships", in.ID,
		auditJSON(map[string]any{"studentId": studentID, "from": status})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) DeleteSponsorship(ctx context.Context, user *session.User, cookie string, id int64) error {
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var status string
	if err := tx.QueryRow(ctx, `select "studentId", status from student_sponsorships where id = $1 for update`, id).
		Scan(&studentID, &status); err != nil {
		return errors.New("پوشش یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if status == "CONFIRMED" || status == "PAID" {
		return errors.New("پوشش تأییدشده/پرداخت‌شده در شهریه اثر دارد — قابل حذف نیست؛ ابتدا ردش کنید.")
	}
	if _, err := tx.Exec(ctx, `delete from student_sponsorships where id = $1`, id); err != nil {
		return err
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_SPONSORSHIP_DELETED", "student_sponsorships", id,
		auditJSON(map[string]any{"studentId": studentID, "wasStatus": status})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ── Cheque ──

type AddChequeInput struct {
	StudentID  int64     `json:"studentId"`
	TermID     *int64    `json:"termId"`
	ChequeNo   string    `json:"chequeNo"`
	BankName   string    `json:"bankName"`
	BranchCode string    `json:"branchCode"`
	Amount     RialInput `json:"amount"`
	DueDate    string    `json:"dueDate"`
	Note       string    `json:"note"`
}

func parseDateOpt(v string) (*time.Time, bool) {
	s := strings.TrimSpace(v)
	if s == "" {
		return nil, true
	}
	for _, layout := range []string{time.RFC3339, "2006-01-02T15:04", "2006-01-02"} {
		if parsed, err := time.Parse(layout, s); err == nil {
			return &parsed, true
		}
	}
	return nil, false
}

func (s *Service) AddCheque(ctx context.Context, user *session.User, cookie string, in AddChequeInput) error {
	if in.Amount.Invalid || in.Amount.Value <= 0 {
		return errors.New("مبلغ چک باید عدد صحیح و بزرگ‌تر از صفر باشد")
	}
	uniID, err := s.requireStudentUni(ctx, user, cookie, in.StudentID)
	if err != nil {
		return err
	}
	due, ok := parseDateOpt(in.DueDate)
	if strings.TrimSpace(in.DueDate) == "" {
		return errors.New("تاریخ سررسید الزامی است — بدون آن یادآوری ممکن نیست")
	}
	if !ok || due == nil {
		return errors.New("تاریخ سررسید معتبر نیست")
	}
	chequeNo := cleanOpt(in.ChequeNo)
	if chequeNo == nil {
		return errors.New("شمارهٔ چک الزامی است")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id int64
	if err := tx.QueryRow(ctx, `
		insert into payment_cheques
		  ("universityId","studentId","termId","chequeNo","bankName","branchCode",amount,"dueDate",status,note)
		values ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING',$9) returning id`,
		uniID, in.StudentID, in.TermID, *chequeNo, cleanOpt(in.BankName), cleanOpt(in.BranchCode),
		in.Amount.Value, due, cleanOpt(in.Note)).Scan(&id); err != nil {
		return err
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_CHEQUE_ADDED", "payment_cheques", id,
		auditJSON(map[string]any{"studentId": in.StudentID, "chequeNo": *chequeNo, "amount": in.Amount.Value, "dueDate": in.DueDate})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ClearCheque ports finance-engine/payments.ts clearCheque (row lock,
// DB amount revalidated, ledger PAYMENT + audit in one tx).
func (s *Service) ClearCheque(ctx context.Context, user *session.User, cookie string, id int64) error {
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var termID, chequeUni *int64
	var amountRaw string
	var chequeNo *string
	var status string
	err = tx.QueryRow(ctx, `
		select "studentId", "termId", "universityId", amount::text, "chequeNo", status
		  from payment_cheques where id = $1 for update`, id).
		Scan(&studentID, &termID, &chequeUni, &amountRaw, &chequeNo, &status)
	if err != nil {
		return errors.New("چک یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	switch status {
	case "CLEARED":
		return errors.New("این چک پیش‌تر وصول شده است")
	case "CANCELLED":
		return errors.New("چک باطل‌شده قابل وصول نیست")
	case "BOUNCED":
		return errors.New("چک برگشتی قابل وصول نیست؛ ابتدا وضعیت را به «در انتظار» برگردانید")
	}
	amount, perr := strconv.ParseInt(strings.TrimSpace(amountRaw), 10, 64)
	if perr != nil || amount <= 0 || amount > money.MaxRials {
		return errors.New("مبلغ ثبت‌شدهٔ چک در دیتابیس نامعتبر است؛ وصول ممکن نیست")
	}
	desc := "وصول چک"
	if chequeNo != nil && *chequeNo != "" {
		desc += " " + *chequeNo
	}
	var ledgerID int64
	if err := tx.QueryRow(ctx, `
		insert into student_ledger ("studentId","termId","transactionType",amount,description,"universityId")
		values ($1,$2,'PAYMENT',$3,$4,$5) returning id`,
		studentID, termID, amount, desc, chequeUni).Scan(&ledgerID); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `
		update payment_cheques set status = 'CLEARED', "clearedAt" = now(), "ledgerTxnId" = $2
		 where id = $1 and status = 'PENDING'`, id, ledgerID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("وضعیت چک در همین لحظه تغییر کرده است؛ صبر کنید و دوباره تلاش کنید.")
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_CHEQUE_CLEARED", "payment_cheques", id,
		auditJSON(map[string]any{"studentId": studentID, "ledgerTxnId": ledgerID, "amount": amount})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) SetChequeStatus(ctx context.Context, user *session.User, cookie string, in IDStatusInput) error {
	if in.Status != "BOUNCED" && in.Status != "CANCELLED" && in.Status != "PENDING" {
		return errors.New("وضعیت نامعتبر است.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var status string
	if err := tx.QueryRow(ctx, `select "studentId", status from payment_cheques where id = $1 for update`, in.ID).
		Scan(&studentID, &status); err != nil {
		return errors.New("چک یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if status == "CLEARED" {
		return errors.New("چک وصول‌شده قابل تغییر وضعیت نیست")
	}
	tag, err := tx.Exec(ctx, `
		update payment_cheques
		   set status = $2, "remindedAt" = case when $2 = 'PENDING' then null else "remindedAt" end
		 where id = $1 and status = $3`, in.ID, in.Status, status)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("تغییر همزمان: وضعیت چک توسط کاربر دیگری عوض شده است.")
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_CHEQUE_"+in.Status, "payment_cheques", in.ID,
		auditJSON(map[string]any{"studentId": studentID, "from": status})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) DeleteCheque(ctx context.Context, user *session.User, cookie string, id int64) error {
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var status string
	var chequeNo *string
	if err := tx.QueryRow(ctx, `select "studentId", status, "chequeNo" from payment_cheques where id = $1 for update`, id).
		Scan(&studentID, &status, &chequeNo); err != nil {
		return errors.New("چک یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if status == "CLEARED" {
		return errors.New("چک وصول‌شده حذف نمی‌شود؛ در دفتر مالی ثبت شده است")
	}
	if _, err := tx.Exec(ctx, `delete from payment_cheques where id = $1`, id); err != nil {
		return err
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_CHEQUE_DELETED", "payment_cheques", id,
		auditJSON(map[string]any{"studentId": studentID, "chequeNo": chequeNo, "wasStatus": status})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ── Loan ──

type AddLoanInput struct {
	StudentID     int64     `json:"studentId"`
	TermID        *int64    `json:"termId"`
	LoanProductID *int64    `json:"loanProductId"`
	WelfareFundID *int64    `json:"welfareFundId"`
	Lender        string    `json:"lender"`
	LoanCode      string    `json:"loanCode"`
	Amount        RialInput `json:"amount"`
	Installments  int       `json:"installments"`
	FirstDueDate  string    `json:"firstDueDate"`
	Note          string    `json:"note"`
}

func (s *Service) AddLoan(ctx context.Context, user *session.User, cookie string, in AddLoanInput) error {
	if in.Amount.Invalid || in.Amount.Value <= 0 {
		return errors.New("مبلغ وام باید عدد صحیح و بزرگ‌تر از صفر باشد")
	}
	uniID, err := s.requireStudentUni(ctx, user, cookie, in.StudentID)
	if err != nil {
		return err
	}
	lender := cleanOpt(in.Lender)
	if lender == nil {
		return errors.New("نام پرداخت‌کنندهٔ وام الزامی است")
	}
	if in.LoanProductID != nil && *in.LoanProductID > 0 {
		var maxAmount *float64
		var productUni *int64
		if err := s.DB.Pool.QueryRow(ctx, `select "maxAmount"::float8, "universityId" from loan_products where id = $1`,
			*in.LoanProductID).Scan(&maxAmount, &productUni); err != nil {
			return errors.New("نوع وام یافت نشد")
		}
		if productUni != nil && *productUni != uniID {
			return errors.New("نوع وام متعلق به دانشگاه دیگری است")
		}
		if maxAmount != nil && float64(in.Amount.Value) > *maxAmount {
			return fmt.Errorf("مبلغ از سقف مجاز این وام (%s ریال) بیشتر است", money.GroupThousands(*maxAmount))
		}
	} else {
		in.LoanProductID = nil
	}
	var welfareFundID *int64
	if in.WelfareFundID != nil && *in.WelfareFundID > 0 {
		var fundUni *int64
		if err := s.DB.Pool.QueryRow(ctx, `select "universityId" from welfare_funds where id = $1`,
			*in.WelfareFundID).Scan(&fundUni); err != nil {
			return errors.New("صندوق رفاه یافت نشد")
		}
		if fundUni != nil && *fundUni != uniID {
			return errors.New("صندوق متعلق به دانشگاه دیگری است")
		}
		welfareFundID = in.WelfareFundID
	}
	firstDue, _ := parseDateOpt(in.FirstDueDate)
	installments := in.Installments
	if installments < 1 {
		installments = 1
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id int64
	if err := tx.QueryRow(ctx, `
		insert into student_loans
		  ("universityId","studentId","termId","loanProductId","welfareFundId",lender,"loanCode",amount,installments,"firstDueDate",status,note)
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ACTIVE',$11) returning id`,
		uniID, in.StudentID, in.TermID, in.LoanProductID, welfareFundID, *lender,
		cleanOpt(in.LoanCode), in.Amount.Value, installments, firstDue, cleanOpt(in.Note)).Scan(&id); err != nil {
		return err
	}
	needsSecond := in.Amount.Value > loanTwoStepThreshold
	action := "FINANCE_LOAN_ADDED"
	if needsSecond {
		action = "FINANCE_LOAN_ADDED_NEEDS_REVIEW"
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, action, "student_loans", id,
		auditJSON(map[string]any{"studentId": in.StudentID, "lender": *lender, "amount": in.Amount.Value,
			"installments": installments, "needsSecondApproval": needsSecond})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) SetLoanStatus(ctx context.Context, user *session.User, cookie string, in IDStatusInput) error {
	if in.Status != "ACTIVE" && in.Status != "SETTLED" && in.Status != "CANCELLED" {
		return errors.New("وضعیت نامعتبر است.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var status string
	var amount float64
	if err := tx.QueryRow(ctx, `select "studentId", status, amount::float8 from student_loans where id = $1 for update`, in.ID).
		Scan(&studentID, &status, &amount); err != nil {
		return errors.New("وام یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if status == "SETTLED" || status == "CANCELLED" {
		return errors.New("وام تسویه/ابطال‌شده قابل تغییر نیست.")
	}
	creator := creatorOfTx(ctx, tx, "student_loans", in.ID)
	if creator != nil && *creator == user.ID {
		return errors.New("تغییر وضعیت وام باید توسط کاربری متفاوت از ثبت‌کننده انجام شود (تفکیک وظایف)")
	}
	if in.Status == "SETTLED" && amount > loanTwoStepThreshold {
		rows, err := tx.Query(ctx, `
			select "actorUserId" from audit_logs
			 where "entityType" = 'student_loans' and "entityId" = $1 and action = 'FINANCE_LOAN_REVIEWED'
			 order by id`, in.ID)
		if err != nil {
			return err
		}
		okReview := false
		for rows.Next() {
			var reviewer *int64
			if rows.Scan(&reviewer) == nil && reviewer != nil &&
				(creator == nil || *reviewer != *creator) && *reviewer != user.ID {
				okReview = true
			}
		}
		rows.Close()
		if !okReview {
			return errors.New("وام بالای سقف دومرحله‌ای است: نخست یک کارشناسِ دیگر (متفاوت از ثبت‌کننده و تسویه‌کننده) باید آن را «بررسی» کند")
		}
	}
	tag, err := tx.Exec(ctx, `update student_loans set status = $2 where id = $1 and status = $3`, in.ID, in.Status, status)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("تغییر همزمان: وضعیت وام توسط کاربر دیگری عوض شده است.")
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_LOAN_"+in.Status, "student_loans", in.ID,
		auditJSON(map[string]any{"studentId": studentID, "from": status})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ReviewLoan is step one of the two-step approval for large loans.
func (s *Service) ReviewLoan(ctx context.Context, user *session.User, cookie string, id int64, note string) error {
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var status string
	var amount float64
	if err := tx.QueryRow(ctx, `select "studentId", status, amount::float8 from student_loans where id = $1 for update`, id).
		Scan(&studentID, &status, &amount); err != nil {
		return errors.New("وام یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if status == "SETTLED" || status == "CANCELLED" {
		return errors.New("وام تسویه/ابطال‌شده قابل بررسی نیست.")
	}
	if creator := creatorOfTx(ctx, tx, "student_loans", id); creator != nil && *creator == user.ID {
		return errors.New("بررسی وام باید توسط کاربری متفاوت از ثبت‌کننده انجام شود (تفکیک وظایف)")
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_LOAN_REVIEWED", "student_loans", id,
		auditJSON(map[string]any{"studentId": studentID, "amount": amount, "note": cleanOpt(note)})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) DeleteLoan(ctx context.Context, user *session.User, cookie string, id int64) error {
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var studentID int64
	var status string
	if err := tx.QueryRow(ctx, `select "studentId", status from student_loans where id = $1 for update`, id).
		Scan(&studentID, &status); err != nil {
		return errors.New("وام یافت نشد")
	}
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return err
	}
	if status == "SETTLED" {
		return errors.New("وام تسویه‌شده حذف نمی‌شود (سابقهٔ مالی است).")
	}
	if _, err := tx.Exec(ctx, `delete from student_loans where id = $1`, id); err != nil {
		return err
	}
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_LOAN_DELETED", "student_loans", id,
		auditJSON(map[string]any{"studentId": studentID, "wasStatus": status})); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ── Charge by formula ──

type ChargeByFormulaInput struct {
	StudentID int64 `json:"studentId"`
	TermID    int64 `json:"termId"`
}

func (s *Service) ChargeByFormula(ctx context.Context, user *session.User, cookie string, in ChargeByFormulaInput) (int64, error) {
	uniID, err := s.requireStudentUni(ctx, user, cookie, in.StudentID)
	if err != nil {
		return 0, err
	}
	// Tuition-exempt course mode gate (Next tuitionAppliesForStudent).
	var studyingMode *string
	_ = s.DB.Pool.QueryRow(ctx, `select "studyingMode" from students where id = $1`, in.StudentID).Scan(&studyingMode)
	modes := []tuition.CourseModeRow{}
	if rows, err := s.DB.Pool.Query(ctx, `
		select code, "appliesTuition"::float8 from course_modes
		 where ("universityId" = $1 or "universityId" is null)`, uniID); err == nil {
		for rows.Next() {
			var m tuition.CourseModeRow
			if rows.Scan(&m.Code, &m.AppliesTuition) == nil {
				modes = append(modes, m)
			}
		}
		rows.Close()
	}
	if !tuition.TuitionAppliesForMode(studyingMode, modes) {
		mode := "—"
		if studyingMode != nil && *studyingMode != "" {
			mode = *studyingMode
		}
		return 0, fmt.Errorf("کد دوره «%s» معاف از سیستم شهریه است؛ شارژ فرمولی انجام نشد.", mode)
	}
	calc, formulaID := s.computeFormulaTuition(ctx, in.StudentID, in.TermID)
	if calc == nil || calc.FormulaTitle == nil {
		return 0, errors.New("هیچ فرمول تخصیصی با مقطع/رشته/ورودی این دانشجو نمی‌خواند")
	}
	if calc.Total <= 0 {
		return 0, errors.New("مبلغ محاسبه‌شده صفر است")
	}
	amount := int64(math.Round(calc.Total))
	if amount <= 0 || amount > money.MaxRials || float64(amount) != calc.Total {
		return 0, errors.New("مبلغ محاسبه‌شده نامعتبر است")
	}
	var settings tuition.Settings
	if s.Store != nil {
		settings = s.Store
	}
	charged, _, err := tuition.New(s.DB.Pool, settings).ChargeTermTuitionWithOptions(ctx, in.StudentID, in.TermID, true, tuition.ChargeOptions{
		ReferenceID:  &formulaID,
		FormulaTitle: *calc.FormulaTitle,
		ActorUserID:  &user.ID,
		AuditAction:  "FINANCE_TUITION_CHARGED_BY_FORMULA",
	})
	if err != nil {
		return 0, err
	}
	amount = int64(math.Round(charged))
	return amount, nil
}

// ── Leave/withdrawal special-term charge ──

type SpecialTermPreview struct {
	Special *tuition.SpecialTermCharge `json:"special"`
	Exempt  bool                       `json:"exempt"`
}

func (s *Service) tuitionEngine() *tuition.Engine {
	var settings tuition.Settings
	if s.Store != nil {
		settings = s.Store
	}
	return tuition.New(s.DB.Pool, settings)
}

func (s *Service) PreviewSpecialTermCharge(ctx context.Context, user *session.User, cookie string, studentID, termID int64) (*SpecialTermPreview, error) {
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return nil, err
	}
	eng := s.tuitionEngine()
	special := eng.ResolveSpecialTermCharge(ctx, studentID, termID)
	exempt := false
	if special != nil {
		var mode *string
		_ = s.DB.Pool.QueryRow(ctx, `select "studyingMode" from students where id = $1`, studentID).Scan(&mode)
		modes := []tuition.CourseModeRow{}
		if rows, err := s.DB.Pool.Query(ctx, `select code, "appliesTuition"::float8 from course_modes`); err == nil {
			for rows.Next() {
				var m tuition.CourseModeRow
				if rows.Scan(&m.Code, &m.AppliesTuition) == nil {
					modes = append(modes, m)
				}
			}
			rows.Close()
		}
		exempt = !tuition.TuitionAppliesForMode(mode, modes)
	}
	return &SpecialTermPreview{Special: special, Exempt: exempt}, nil
}

func (s *Service) ChargeSpecialTerm(ctx context.Context, user *session.User, cookie string, studentID, termID int64) (float64, bool, error) {
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return 0, false, err
	}
	charged, _, exempt, err := s.tuitionEngine().ChargeLeaveWithdrawalTuition(ctx, studentID, termID, &user.ID)
	return charged, exempt, err
}
