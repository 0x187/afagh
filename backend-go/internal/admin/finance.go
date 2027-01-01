// ═══ Admin finance dashboard — admin/finance and student-finance port ═══
package admin

import (
	"backend-go/internal/pii"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/fa"
	"backend-go/internal/finance"
	"backend-go/internal/session"
)

// FinanceStudentRow student finance row.
type FinanceStudentRow struct {
	StudentID      int64   `json:"studentId"`
	UserID         int64   `json:"userId"`
	StudentCode    string  `json:"studentCode"`
	FirstName      *string `json:"firstName"`
	LastName       *string `json:"lastName"`
	FullName       string  `json:"fullName"`
	NationalCode   *string `json:"nationalCode"`
	MajorTitle     *string `json:"majorTitle"`
	DegreeTitle    *string `json:"degreeTitle"`
	EntryYear      *int    `json:"entryYear"`
	Status         *string `json:"status"`
	Charges        float64 `json:"charges"`
	Discounts      float64 `json:"discounts"`
	Sponsorships   float64 `json:"sponsorships"`
	Payments       float64 `json:"payments"`
	ChequesCleared float64 `json:"chequesCleared"`
	ChequesPending float64 `json:"chequesPending"`
	Loans          float64 `json:"loans"`
	Balance        float64 `json:"balance"`
}

// FinanceStudentsResponse finance dashboard response. Students is one page
// (Limit/Offset); Totals/Total/DebtorTotal cover the full filtered
// population, exactly like upstream getFinanceWorklist summary+total.
type FinanceStudentsResponse struct {
	Students    []FinanceStudentRow `json:"students"`
	Totals      FinanceTotals       `json:"totals"`
	Total       int                 `json:"total"`
	DebtorTotal int                 `json:"debtorTotal"`
	TermID      *int64              `json:"termId"`
}

// FinanceTotals dashboard totals.
type FinanceTotals struct {
	Charges        float64 `json:"charges"`
	Discounts      float64 `json:"discounts"`
	Sponsorships   float64 `json:"sponsorships"`
	Payments       float64 `json:"payments"`
	ChequesCleared float64 `json:"chequesCleared"`
	ChequesPending float64 `json:"chequesPending"`
	Loans          float64 `json:"loans"`
	Balance        float64 `json:"balance"`
	DebtorCount    int     `json:"debtorCount"`
	StudentCount   int     `json:"studentCount"`
}

// FinanceListFilters finance list filters (aligned with FinanceListFilters in Next).
type FinanceListFilters struct {
	Q             string
	OnlyDebtors   bool
	MajorID       *int64
	DegreeLevelID *int64
	EntryYear     *int
	// Status: "" = no status filter (legacy Go callers), "ALL" = every
	// status, anything else = exact students.status (upstream page passes
	// ACTIVE/ALL). Applied in SQL before pagination, never after.
	Status string
	// TermID: semester scope from the header switcher (afagh_term cookie).
	// nil/<=0 = all terms; a term outside the active university is ignored
	// (all terms), mirroring upstream resolveSelectedTerm.
	TermID *int64
	// Limit is the page size only (upstream clamp 1..2000, default 50);
	// it never caps the population, totals or debtor filtering.
	Limit  int
	Offset int
}

const (
	financeDefaultPageSize = 50
	financeMaxPageSize     = 2000
	// Chunk size for the aggregate queries: bounds each query's id array
	// and result set while streaming the full population (no hard cap).
	financeChunkSize = 1000
)

func normalizeFinancePage(limit, offset int) (int, int) {
	if limit <= 0 {
		limit = financeDefaultPageSize
	}
	if limit > financeMaxPageSize {
		limit = financeMaxPageSize
	}
	if offset < 0 {
		offset = 0
	}
	return limit, offset
}

// financeTermScope: only a positive term id scopes the aggregates.
func financeTermScope(termID *int64) *int64 {
	if termID == nil || *termID <= 0 {
		return nil
	}
	return termID
}

// financeTermCond is the term-scope fragment for one aggregate query whose
// id array is $1; the term id binds as $2. "" when unscoped (all terms).
func financeTermCond(scope *int64) string {
	if scope == nil {
		return ""
	}
	return ` and "termId" = $2`
}

func financeAggArgs(ids []int64, scope *int64) []any {
	if scope == nil {
		return []any{ids}
	}
	return []any{ids, *scope}
}

// applyFinanceWorklist is the upstream order of operations: full population
// balances → debtor filter → sort (balance desc, code asc) → page slice.
// Totals cover the displayed set (debtor-filtered when OnlyDebtors, as in
// upstream summary); DebtorTotal counts debtors in the full population.
func applyFinanceWorklist(rows []FinanceStudentRow, onlyDebtors bool, limit, offset int) (page []FinanceStudentRow, totals FinanceTotals, total, debtorTotal int) {
	limit, offset = normalizeFinancePage(limit, offset)
	displayed := rows
	if onlyDebtors {
		displayed = []FinanceStudentRow{}
		for _, r := range rows {
			if r.Balance > 0 {
				displayed = append(displayed, r)
			}
		}
	}
	for _, r := range rows {
		if r.Balance > 0 {
			debtorTotal++
		}
	}
	sort.SliceStable(displayed, func(i, j int) bool {
		if displayed[i].Balance != displayed[j].Balance {
			return displayed[i].Balance > displayed[j].Balance
		}
		return displayed[i].StudentCode < displayed[j].StudentCode
	})
	total = len(displayed)
	totals.StudentCount = total
	totals.DebtorCount = debtorTotal
	for _, r := range displayed {
		totals.Charges += r.Charges
		totals.Discounts += r.Discounts
		totals.Sponsorships += r.Sponsorships
		totals.Payments += r.Payments
		totals.ChequesCleared += r.ChequesCleared
		totals.ChequesPending += r.ChequesPending
		totals.Loans += r.Loans
		totals.Balance += r.Balance
	}
	page = []FinanceStudentRow{}
	if offset < total {
		end := offset + limit
		if end > total {
			end = total
		}
		page = displayed[offset:end]
	}
	return page, totals, total, debtorTotal
}

// ListFinanceStudents one page of the finance inbox (term-scoped when
// termID is set; nil = all terms).
func (s *Service) ListFinanceStudents(ctx context.Context, user *session.User, uniCookie, q string, onlyDebtors bool, termID *int64, limit, offset int) (*FinanceStudentsResponse, error) {
	return s.ListFinanceStudentsFiltered(ctx, user, uniCookie, FinanceListFilters{
		Q: q, OnlyDebtors: onlyDebtors, TermID: termID, Limit: limit, Offset: offset,
	})
}

// ListFinanceStudentsFiltered listFinanceStudents/getFinanceWorklist port
// (lib/finance-engine/list-students.ts): the full filtered population is
// streamed in chunks, balances are computed for everyone, then the debtor
// filter, sort and page slice run — the 2000 cap is only the page size,
// never the population (the old code limited base rows by student code
// before computing balances, truncating totals and debtor pages).
// Term scope applies to all five aggregates (ledger, discounts,
// sponsorships, cheques, loans); nil = all terms.
func (s *Service) ListFinanceStudentsFiltered(ctx context.Context, user *session.User, uniCookie string, f FinanceListFilters) (*FinanceStudentsResponse, error) {
	resp := &FinanceStudentsResponse{Students: []FinanceStudentRow{}}
	uniID := s.UniversityID(ctx, user, uniCookie)
	// ⚠ No active university ⇒ empty list (fail-closed, matching DENY_UNI).
	if uniID == nil {
		return resp, nil
	}
	scope := financeTermScope(f.TermID)
	if scope != nil {
		// Foreign/stale term ⇒ all terms (upstream resolveSelectedTerm);
		// the university scope on students still applies either way.
		var ok bool
		if err := s.DB.Pool.QueryRow(ctx,
			`select exists(select 1 from academic_terms where id = $1 and "universityId" = $2)`,
			*scope, *uniID).Scan(&ok); err != nil || !ok {
			scope = nil
		}
	}
	resp.TermID = scope

	args := []any{*uniID}
	conds := []string{`st."universityId" = $1`}
	add := func(v any) string {
		args = append(args, v)
		return "$" + strconv.Itoa(len(args))
	}
	if status := strings.TrimSpace(f.Status); status != "" && !strings.EqualFold(status, "ALL") {
		conds = append(conds, `st.status = `+add(status))
	}
	if q := strings.TrimSpace(f.Q); q != "" {
		// Codes are English; Persian digits in input are normalized + wildcard escaping.
		needle := "%" + fa.EscapeLikeChars(fa.ToEnDigits(q)) + "%"
		p := add(needle)
		conds = append(conds, `(u."firstName" ilike `+p+` escape '\' or u."lastName" ilike `+p+` escape '\'
			or u."nationalCodeBlindIndex" = `+add(pii.BlindOrEmpty(q, "users.nationalCode"))+` or st."studentCode" ilike `+p+` escape '\')`)
	}
	if f.MajorID != nil {
		conds = append(conds, `st."majorId" = `+add(*f.MajorID))
	}
	if f.DegreeLevelID != nil {
		conds = append(conds, `st."degreeLevelId" = `+add(*f.DegreeLevelID))
	}
	if f.EntryYear != nil {
		conds = append(conds, `st."entryYear" = `+add(*f.EntryYear))
	}

	// Candidate population: ids + codes only (details/PII are fetched for
	// the final page only). No LIMIT — streamed row by row.
	candidates := []financeCandidate{}
	crows, err := s.DB.Pool.Query(ctx, `
		select st.id, coalesce(st."studentCode",'')
		  from students st
		  join users u on u.id = st."userId"
		 where `+strings.Join(conds, " and ")+`
		 order by st."studentCode" asc`, args...)
	if err != nil {
		return nil, err
	}
	for crows.Next() {
		var cand financeCandidate
		if err := crows.Scan(&cand.ID, &cand.Code); err == nil {
			candidates = append(candidates, cand)
		}
	}
	crows.Close()
	if err := crows.Err(); err != nil {
		return nil, err
	}
	if len(candidates) == 0 {
		return resp, nil
	}

	termCond := financeTermCond(scope)
	computed := make([]FinanceStudentRow, 0, len(candidates))
	for start := 0; start < len(candidates); start += financeChunkSize {
		end := start + financeChunkSize
		if end > len(candidates) {
			end = len(candidates)
		}
		chunk := candidates[start:end]
		ids := make([]int64, len(chunk))
		for i, cand := range chunk {
			ids[i] = cand.ID
		}
		aggArgs := financeAggArgs(ids, scope)
		rows, err := s.financeChunkRows(ctx, chunk, aggArgs, termCond)
		if err != nil {
			return nil, err
		}
		computed = append(computed, rows...)
	}

	page, totals, total, debtorTotal := applyFinanceWorklist(computed, f.OnlyDebtors, f.Limit, f.Offset)
	resp.Totals = totals
	resp.Total = total
	resp.DebtorTotal = debtorTotal
	if len(page) == 0 {
		return resp, nil
	}

	// Display details for the page rows only, preserving page order.
	pageIDs := make([]int64, len(page))
	for i, r := range page {
		pageIDs[i] = r.StudentID
	}
	details := map[int64]*FinanceStudentRow{}
	drows, err := s.DB.Pool.Query(ctx, `
		select st.id, st."userId", u."firstName", u."lastName",
		       coalesce(u."firstName" || ' ' || u."lastName",''),
		       u."nationalCodeEnc", m.name, d.title, st."entryYear", st.status
		  from students st
		  join users u on u.id = st."userId"
		  left join majors m on m.id = st."majorId"
		  left join degree_level_configs d on d.id = st."degreeLevelId"
		 where st.id = any($1) and st."universityId" = $2`, pageIDs, *uniID)
	if err != nil {
		return nil, err
	}
	for drows.Next() {
		var r FinanceStudentRow
		if err := drows.Scan(&r.StudentID, &r.UserID, &r.FirstName, &r.LastName, &r.FullName,
			pii.ScanCode(&r.NationalCode), &r.MajorTitle, &r.DegreeTitle, &r.EntryYear, &r.Status); err == nil {
			r.FullName = strings.TrimSpace(r.FullName)
			cp := r
			details[r.StudentID] = &cp
		}
	}
	drows.Close()
	if err := drows.Err(); err != nil {
		return nil, err
	}
	for i := range page {
		if d := details[page[i].StudentID]; d != nil {
			page[i].UserID = d.UserID
			page[i].FirstName = d.FirstName
			page[i].LastName = d.LastName
			page[i].FullName = d.FullName
			page[i].NationalCode = d.NationalCode
			page[i].MajorTitle = d.MajorTitle
			page[i].DegreeTitle = d.DegreeTitle
			page[i].EntryYear = d.EntryYear
			page[i].Status = d.Status
		}
	}
	resp.Students = page
	return resp, nil
}

// financeChunkRows computes balances for one chunk of candidates from the
// five term-scoped aggregates. Aggregate query failures are returned, not
// swallowed into zero balances.
type financeCandidate struct {
	ID   int64
	Code string
}

func (s *Service) financeChunkRows(ctx context.Context, chunk []financeCandidate, aggArgs []any, termCond string) ([]FinanceStudentRow, error) {
	type ledgerAggRow struct {
		StudentID int64
		TermID    *int64
		Type      *string
		Total     float64
	}
	ledgerAgg := []ledgerAggRow{}
	lrows, err := s.DB.Pool.Query(ctx, `
		select "studentId", "termId", "transactionType", sum(amount)::float8
		  from student_ledger where "studentId" = any($1)`+termCond+`
		 group by "studentId", "termId", "transactionType"`, aggArgs...)
	if err != nil {
		return nil, err
	}
	for lrows.Next() {
		var r ledgerAggRow
		if err := lrows.Scan(&r.StudentID, &r.TermID, &r.Type, &r.Total); err == nil {
			ledgerAgg = append(ledgerAgg, r)
		}
	}
	lrows.Close()
	if err := lrows.Err(); err != nil {
		return nil, err
	}

	type discRow struct {
		ID        int64
		StudentID int64
		TermID    *int64
		Kind      string
		Percent   *float64
		Amount    *float64
	}
	discountRows := []discRow{}
	drows, err := s.DB.Pool.Query(ctx, `
		select id, "studentId", "termId", coalesce(kind,''), percent, amount::float8
		  from student_discounts
		 where status = 'APPROVED' and "studentId" = any($1)`+termCond, aggArgs...)
	if err != nil {
		return nil, err
	}
	for drows.Next() {
		var r discRow
		if err := drows.Scan(&r.ID, &r.StudentID, &r.TermID, &r.Kind, &r.Percent, &r.Amount); err == nil {
			discountRows = append(discountRows, r)
		}
	}
	drows.Close()
	if err := drows.Err(); err != nil {
		return nil, err
	}

	type sponRow struct {
		ID        int64
		StudentID int64
		TermID    *int64
		Kind      string
		Percent   *float64
		Amount    *float64
	}
	sponsorRows := []sponRow{}
	srows, err := s.DB.Pool.Query(ctx, `
		select id, "studentId", "termId", coalesce("coverageKind",''),
		       coalesce(greatest(coalesce("fixed_percent",0), coalesce("variable_percent",0)), percent),
		       amount::float8
		  from student_sponsorships
		 where status in ('CONFIRMED','PAID') and "studentId" = any($1)`+termCond, aggArgs...)
	if err != nil {
		return nil, err
	}
	for srows.Next() {
		var r sponRow
		if err := srows.Scan(&r.ID, &r.StudentID, &r.TermID, &r.Kind, &r.Percent, &r.Amount); err == nil {
			sponsorRows = append(sponsorRows, r)
		}
	}
	srows.Close()
	if err := srows.Err(); err != nil {
		return nil, err
	}

	type chequeAggRow struct {
		StudentID int64
		Status    string
		Total     float64
	}
	chequeAgg := []chequeAggRow{}
	crows, err := s.DB.Pool.Query(ctx, `
		select "studentId", coalesce(status,''), sum(amount)::float8
		  from payment_cheques where "studentId" = any($1)`+termCond+`
		 group by "studentId", status`, aggArgs...)
	if err != nil {
		return nil, err
	}
	for crows.Next() {
		var r chequeAggRow
		if err := crows.Scan(&r.StudentID, &r.Status, &r.Total); err == nil {
			chequeAgg = append(chequeAgg, r)
		}
	}
	crows.Close()
	if err := crows.Err(); err != nil {
		return nil, err
	}

	type loanAggRow struct {
		StudentID int64
		Status    string
		Total     float64
	}
	loanAgg := []loanAggRow{}
	larows, err := s.DB.Pool.Query(ctx, `
		select "studentId", coalesce(status,''), sum(amount)::float8
		  from student_loans where "studentId" = any($1)`+termCond+`
		 group by "studentId", status`, aggArgs...)
	if err != nil {
		return nil, err
	}
	for larows.Next() {
		var r loanAggRow
		if err := larows.Scan(&r.StudentID, &r.Status, &r.Total); err == nil {
			loanAgg = append(loanAgg, r)
		}
	}
	larows.Close()
	if err := larows.Err(); err != nil {
		return nil, err
	}

	// Ledger breakdown using the canonical ledger-balance vocabulary.
	const noTerm = int64(0)
	termChargesByStudent := map[int64][]finance.TermCharge{}
	paymentsByStudent := map[int64]float64{}
	ledgerCreditsByStudent := map[int64]float64{}
	for _, r := range ledgerAgg {
		typ := ""
		if r.Type != nil {
			typ = strings.ToUpper(strings.TrimSpace(*r.Type))
		}
		amount := r.Total
		if finance.IsChargeType(typ) {
			tid := noTerm
			if r.TermID != nil {
				tid = *r.TermID
			}
			termChargesByStudent[r.StudentID] = append(termChargesByStudent[r.StudentID], finance.TermCharge{TermID: tid, Charges: amount})
		} else if typ == "PAYMENT" || typ == "POS_PAYMENT" {
			paymentsByStudent[r.StudentID] += amount
		} else if finance.IsPaymentType(typ) {
			ledgerCreditsByStudent[r.StudentID] += amount
		}
	}

	discountsByStudent := map[int64][]finance.DiscountRowLike{}
	for _, d := range discountRows {
		discountsByStudent[d.StudentID] = append(discountsByStudent[d.StudentID], finance.DiscountRowLike{
			ID: d.ID, TermID: d.TermID, Kind: d.Kind, Percent: d.Percent, Amount: d.Amount,
		})
	}
	sponsorsByStudent := map[int64][]finance.SponsorRowLike{}
	for _, sp := range sponsorRows {
		sponsorsByStudent[sp.StudentID] = append(sponsorsByStudent[sp.StudentID], finance.SponsorRowLike{
			ID: sp.ID, TermID: sp.TermID, CoverageKind: sp.Kind, Percent: sp.Percent, Amount: sp.Amount,
		})
	}
	chequesByStudent := map[int64][2]float64{}
	for _, c := range chequeAgg {
		slot := chequesByStudent[c.StudentID]
		switch strings.ToUpper(c.Status) {
		case "CLEARED":
			slot[0] += c.Total
		case "PENDING":
			slot[1] += c.Total
		}
		chequesByStudent[c.StudentID] = slot
	}
	loansByStudent := map[int64]float64{}
	for _, l := range loanAgg {
		st := strings.ToUpper(l.Status)
		if st != "ACTIVE" && st != "SETTLED" {
			continue
		}
		loansByStudent[l.StudentID] += l.Total
	}

	out := make([]FinanceStudentRow, 0, len(chunk))
	for _, cand := range chunk {
		adjustments := finance.ComputeTermAdjustments(
			termChargesByStudent[cand.ID], discountsByStudent[cand.ID], sponsorsByStudent[cand.ID])
		var charges, discounts, sponsorships float64
		for _, a := range adjustments {
			charges += a.Charges
			discounts += a.Discounts
			sponsorships += a.Sponsorships
		}
		discounts += ledgerCreditsByStudent[cand.ID]
		r := FinanceStudentRow{
			StudentID: cand.ID, StudentCode: cand.Code,
			Charges: charges, Discounts: discounts, Sponsorships: sponsorships,
			Payments:       paymentsByStudent[cand.ID],
			ChequesCleared: chequesByStudent[cand.ID][0],
			ChequesPending: chequesByStudent[cand.ID][1],
			Loans:          loansByStudent[cand.ID],
		}
		r.Balance = charges - discounts - sponsorships - r.Payments - r.Loans
		out = append(out, r)
	}
	return out, nil
}

// LedgerTxn ledger transaction.
type LedgerTxn struct {
	ID              int64   `json:"id"`
	StudentID       int64   `json:"studentId"`
	TransactionType string  `json:"transactionType"`
	Amount          float64 `json:"amount"`
	Description     *string `json:"description"`
	CreatedAt       *string `json:"createdAt"`
}

// ListLedgerTxns ledger line items of one student (admin page table section;
// the official transcript comes from the shared student.GetFinanceByStudentID engine).
func (s *Service) ListLedgerTxns(ctx context.Context, studentID int64) ([]LedgerTxn, error) {
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "studentId", "transactionType", amount::float8, description, "createdAt"
		  from student_ledger where "studentId" = $1 order by "createdAt", id`, studentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LedgerTxn{}
	for rows.Next() {
		var t LedgerTxn
		var createdAt *time.Time
		if err := rows.Scan(&t.ID, &t.StudentID, &t.TransactionType, &t.Amount, &t.Description, &createdAt); err == nil {
			if createdAt != nil {
				v := createdAt.Format("2006-01-02 15:04:05")
				t.CreatedAt = &v
			}
			out = append(out, t)
		}
	}
	return out, nil
}

// AdjustLedger record a manual ledger adjustment.
type AdjustInput struct {
	StudentID       int64   `json:"studentId"`
	TransactionType string  `json:"transactionType"`
	Amount          float64 `json:"amount"`
	Description     string  `json:"description"`
}

// Allowed manual adjustment types — subset of the `ck_student_ledger_txn_type` constraint CHECK
// (any type outside this constraint is rejected by the database on insert, so we filter fail-closed).
var adjustAllowedTypes = map[string]bool{
	"CHARGE": true, "CREDIT": true, "PAYMENT": true, "POS_PAYMENT": true,
	"TUITION_ADJUST_DEC": true, "TUITION_ADJUST_INC": true,
}

// AdjustLedger manual adjustment record port (recordLedgerAction): insert ledger row +
// audit row with hash chain, in one transaction.
func (s *Service) AdjustLedger(ctx context.Context, user *session.User, uniCookie string, in AdjustInput) error {
	uniID := s.UniversityID(ctx, user, uniCookie)
	if uniID == nil {
		return errors.New("دانشگاه فعال مشخص نیست.")
	}
	t := strings.ToUpper(strings.TrimSpace(in.TransactionType))
	if !adjustAllowedTypes[t] {
		return errors.New("نوع تراکنش نامعتبر است.")
	}
	if in.Amount <= 0 {
		return errors.New("مبلغ باید مثبت باشد.")
	}
	desc := strings.TrimSpace(in.Description)
	if desc == "" {
		if t == "PAYMENT" || t == "POS_PAYMENT" {
			desc = "پرداخت شهریه"
		} else {
			desc = "شارژ شهریه"
		}
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var ledgerID int64
	if err := tx.QueryRow(ctx, `
		insert into student_ledger ("studentId","transactionType",amount,description,"universityId")
		values ($1,$2,$3,$4,$5) returning id`,
		in.StudentID, t, in.Amount, desc, *uniID).Scan(&ledgerID); err != nil {
		return err
	}
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte(prev + "|FINANCE_LEDGER_" + t + "|" + strconv.FormatInt(ledgerID, 10) + "|" + iso))
	hash := hex.EncodeToString(h[:])
	details := fmt.Sprintf(`{"studentId":%d,"amount":%s,"type":%q}`, in.StudentID, strconv.FormatFloat(in.Amount, 'f', -1, 64), t)
	if _, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,'student_ledger',$3,$4,$5,$6)`,
		user.ID, "FINANCE_LEDGER_"+t, ledgerID, details, prev, hash); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// CourseFinanceRow course with finance type.
type CourseFinanceRow struct {
	ID             int64    `json:"id"`
	Code           string   `json:"code"`
	Title          string   `json:"title"`
	Units          *float64 `json:"units"`
	CourseType     *string  `json:"courseType"`
	LegacyMaliType *int     `json:"legacyMaliType"`
}

// CourseFinanceResponse course finance type page response.
type CourseFinanceResponse struct {
	Courses []CourseFinanceRow `json:"courses"`
}

// ListCourseFinance admin/course-finance port.
func (s *Service) ListCourseFinance(ctx context.Context, user *session.User, uniCookie string, q string) (*CourseFinanceResponse, error) {
	uniID := s.UniversityID(ctx, user, uniCookie)
	resp := &CourseFinanceResponse{Courses: []CourseFinanceRow{}}
	if uniID == nil {
		return resp, nil
	}
	args := []any{*uniID}
	extra := ""
	if q = strings.TrimSpace(q); q != "" {
		extra = ` and (c.code ilike $2 or c.title ilike $2)`
		args = append(args, "%"+q+"%")
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select c.id, c.code, c.title, c.units, c."courseType", c."legacyMaliType"
		  from courses c
		 where (c."universityId" = $1 or c."universityId" is null)`+extra+`
		 order by (c."legacyMaliType" is null) desc, c.code limit 300`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var c CourseFinanceRow
		if err := rows.Scan(&c.ID, &c.Code, &c.Title, &c.Units, &c.CourseType, &c.LegacyMaliType); err == nil {
			resp.Courses = append(resp.Courses, c)
		}
	}
	return resp, nil
}

// SetCourseFinanceType set the course finance type.
func (s *Service) SetCourseFinanceType(ctx context.Context, user *session.User, courseID int64, maliType int) error {
	if maliType < 0 || maliType > 99 {
		return errors.New("نوع درس مالی نامعتبر است.")
	}
	tag, err := s.DB.Pool.Exec(ctx, `update courses set "legacyMaliType" = $1 where id = $2`, maliType, courseID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("درس یافت نشد.")
	}
	return nil
}
