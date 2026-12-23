// ═══ r-finance-statements.ts port — macro financial statements ═══
//
// Discount is always capped per (student × term); university scope is
// fail-closed (Run guarantees a university). Pure builders mirror
// lib/finance-reports/statements.ts.
package reports

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"backend-go/internal/fa"
	"backend-go/internal/finance"
	"backend-go/internal/jalali"
)

// ── pure builders (statements.ts) ──

type incomeStmt struct {
	tuitionGross, discount, tuitionNet, sponsorship, other, revenueTotal float64
	teaching, otherCosts, costTotal, operatingResult                     float64
}

func buildIncomeStatement(gross, discount, sponsor, other, teaching, otherExp float64) incomeStmt {
	net := gross - discount
	rev := net + sponsor + other
	cost := teaching + otherExp
	return incomeStmt{gross, discount, net, sponsor, other, rev, teaching, otherExp, cost, rev - cost}
}

type costing struct {
	revenue, directCost, allocatedCost, totalCost, grossMargin float64
	grossMarginPercent, costPerUnit, revenuePerUnit            *float64
	costPerStudent                                             *float64
	units, students                                            float64
}

func buildCosting(revenue, direct, allocated, units, students float64) costing {
	total := direct + allocated
	margin := revenue - total
	c := costing{revenue: revenue, directCost: direct, allocatedCost: allocated,
		totalCost: total, grossMargin: margin, units: units, students: students}
	if revenue != 0 {
		v := margin / revenue * 100
		c.grossMarginPercent = &v
	}
	if units != 0 {
		v, w := total/units, revenue/units
		c.costPerUnit, c.revenuePerUnit = &v, &w
	}
	if students != 0 {
		v := total / students
		c.costPerStudent = &v
	}
	return c
}

type budgetVariance struct {
	budget, actual, variance float64
	variancePercent          *float64
	status                   string // UNDER | ON_TARGET | OVER
}

func buildBudgetVariance(budget, actual float64, revenue bool) budgetVariance {
	raw := actual - budget
	signed := raw
	if !revenue {
		signed = -raw
	}
	v := budgetVariance{budget: budget, actual: actual, variance: signed}
	if budget != 0 {
		p := raw / math.Abs(budget) * 100
		v.variancePercent = &p
	}
	switch {
	case math.Abs(raw) <= 1:
		v.status = "ON_TARGET"
	case signed > 0:
		if revenue {
			v.status = "OVER"
		} else {
			v.status = "UNDER"
		}
	default:
		if revenue {
			v.status = "UNDER"
		} else {
			v.status = "OVER"
		}
	}
	return v
}

type allocShare struct {
	unit    string
	weight  float64
	share   float64
	percent float64
}

func allocate(amount float64, items []allocShare) []allocShare {
	total := 0.0
	for _, x := range items {
		total += x.weight
	}
	out := make([]allocShare, len(items))
	for i, x := range items {
		out[i] = x
		if total > 0 {
			out[i].share = amount * x.weight / total
			out[i].percent = x.weight / total * 100
		}
	}
	return out
}

func pct1(v *float64) string {
	if v == nil {
		return "—"
	}
	return strconv.FormatFloat(*v, 'f', 1, 64) + "٪"
}

// ── shared SQL fragments ──

var (
	payOnlyTypes  = []string{"PAYMENT", "POS_PAYMENT"} // PAID minus LOAN/SPONSORSHIP/CREDIT
	receivedCond  = `sl."transactionType" IN ('PAYMENT','POS_PAYMENT','CREDIT')`
	sponsorCond   = `sl."transactionType" IN ('SPONSORSHIP')`
	cashBucketSQL = `CASE
  WHEN sl."transactionType" IN ('PAYMENT','POS_PAYMENT','CREDIT') THEN 'TUITION'
  WHEN sl."transactionType" = 'SPONSORSHIP' THEN 'SPONSOR'
  WHEN sl."transactionType" = 'LOAN' THEN 'LOAN'
  WHEN sl."transactionType" IN ('POS_REFUND') THEN 'REFUND'
  WHEN sl."transactionType" IN (` + csvTypes(nonCashChargeTypes()) + `) THEN 'NONCASH_CHARGE'
  WHEN sl."transactionType" IN (` + csvTypes(finance.DiscountLedgerTypes) + `) THEN 'NONCASH_DISCOUNT'
  ELSE 'OTHER'
END`
)

func nonCashChargeTypes() []string {
	out := []string{}
	for _, t := range finance.DebtLedgerTypes {
		if t != "POS_REFUND" {
			out = append(out, t)
		}
	}
	return out
}

// ledgerConds mirrors ledgerConds: university + optional term on alias sl.
func ledgerConds(q *qbuild, f Filters) []string {
	c := []string{`sl."universityId" = ` + q.add(f.UniversityID)}
	if f.Term != "" {
		c = append(c, `sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = `+q.add(f.Term)+` LIMIT 1)`)
	}
	return c
}

type unmappedType struct {
	typ    string
	count  float64
	amount float64
}

func (s *Service) unmappedTxnTypes(ctx context.Context, f Filters) ([]unmappedType, error) {
	q := &qbuild{}
	conds := ledgerConds(q, f)
	rows, err := s.queryFin(ctx, `
    SELECT COALESCE(sl."transactionType", '—') AS type,
      COUNT(*)::int AS cnt,
      COALESCE(SUM(sl.amount), 0)::text AS amount
    FROM student_ledger sl
    WHERE `+strings.Join(conds, " AND ")+`
      AND `+unmappedCond+`
    GROUP BY 1
    ORDER BY 3 DESC, 1`, q.args...)
	if err != nil {
		return nil, err
	}
	out := []unmappedType{}
	for _, r := range rows {
		out = append(out, unmappedType{strOrDef(r["type"], "—"), numOf(r["cnt"]), numOf(r["amount"])})
	}
	return out, nil
}

type ledgerPeriod struct {
	key, label                            string
	gross, discount, sponsor, other, paid float64
	students                              float64
}

func (s *Service) ledgerPeriods(ctx context.Context, f Filters) ([]ledgerPeriod, error) {
	q := &qbuild{}
	uniP := q.add(f.UniversityID)
	termFilter := ""
	if f.Term != "" {
		termFilter = `AND sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ` + q.add(f.Term) + ` LIMIT 1)`
	}
	rows, err := s.queryFin(ctx, `
    WITH led AS (
      SELECT sl."studentId", sl."termId", sl."transactionType", sl.amount,
        SUM(CASE WHEN `+chargeCond+` THEN sl.amount ELSE 0 END)
          OVER (PARTITION BY sl."studentId", sl."termId") AS t_charges,
        SUM(CASE WHEN `+discCond+` THEN sl.amount ELSE 0 END)
          OVER (PARTITION BY sl."studentId", sl."termId") AS t_discs
      FROM student_ledger sl
      WHERE sl."universityId" = `+uniP+` `+termFilter+`
    ), st AS (
      SELECT "studentId", "termId",
        SUM(amount) FILTER (WHERE `+typesIn("led", finance.DebtLedgerTypes)+`) AS chg,
        LEAST(
          COALESCE(SUM(amount) FILTER (WHERE `+typesIn("led", finance.DiscountLedgerTypes)+`), 0),
          COALESCE(SUM(amount) FILTER (WHERE `+typesIn("led", finance.DebtLedgerTypes)+`), 0)
        ) AS dsc,
        SUM(amount) FILTER (WHERE `+typesIn("led", []string{"SPONSORSHIP"})+`) AS spo,
        SUM(amount) FILTER (WHERE `+typesIn("led", payOnlyTypes)+`) AS pay,
        SUM(amount) FILTER (WHERE `+typesIn("led", []string{"LOAN"})+`) AS ln,
        SUM(amount) FILTER (WHERE `+typesIn("led", []string{"CREDIT"})+`) AS cr
      FROM led GROUP BY "studentId", "termId"
    )
    SELECT at."termCode" AS term, at.title AS label,
      COALESCE(SUM(st.chg), 0)::text AS gross,
      COALESCE(SUM(st.dsc), 0)::text AS discount,
      COALESCE(SUM(st.spo), 0)::text AS sponsor,
      0::text AS other,
      COALESCE(SUM(COALESCE(st.pay, 0) + COALESCE(st.cr, 0)), 0)::text AS paid,
      COUNT(DISTINCT st."studentId")::text AS students
    FROM st
    LEFT JOIN academic_terms at ON at.id = st."termId"
    GROUP BY at."termCode", at.title, at."sortOrder"
    ORDER BY at."sortOrder" NULLS LAST, at."termCode"`, q.args...)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		label := "کل دوره"
		if f.Term != "" {
			label = "نیمسال " + f.Term
		}
		return []ledgerPeriod{{key: "ALL", label: label}}, nil
	}
	out := make([]ledgerPeriod, 0, len(rows))
	for _, r := range rows {
		term := strOf(r["term"])
		key, label := term, strOf(r["label"])
		if term == "" {
			key, label = "ALL", "بدون ترم"
		}
		out = append(out, ledgerPeriod{key: key, label: label,
			gross: numOf(r["gross"]), discount: numOf(r["discount"]),
			sponsor: numOf(r["sponsor"]), other: numOf(r["other"]),
			paid: numOf(r["paid"]), students: numOf(r["students"])})
	}
	return out, nil
}

// termAmountMap runs a (term, amount) grouped query into a map keyed by
// termCode ('ALL' when null), mirroring payrollByTerm & friends.
func (s *Service) termAmountMap(ctx context.Context, sqlText string, args ...any) (map[string]float64, error) {
	rows, err := s.queryFin(ctx, sqlText, args...)
	if err != nil {
		return nil, err
	}
	m := map[string]float64{}
	for _, r := range rows {
		key := strOf(r["term"])
		if key == "" {
			key = "ALL"
		}
		m[key] = numOf(r["amount"])
	}
	return m, nil
}

func (s *Service) payrollByTerm(ctx context.Context, f Filters) (map[string]float64, error) {
	q := &qbuild{}
	uniP := q.add(f.UniversityID)
	termCond := ""
	if f.Term != "" {
		termCond = `AND at."termCode" = ` + q.add(f.Term)
	}
	return s.termAmountMap(ctx, `
    SELECT c."termId", at."termCode" AS term,
      COALESCE(SUM(ps."grossAmount"), 0)::text AS amount
    FROM payroll_statements ps
    JOIN professor_term_contracts c ON c.id = ps."contractId"
    LEFT JOIN academic_terms at ON at.id = c."termId"
    WHERE ps."universityId" = `+uniP+` `+termCond+`
    GROUP BY c."termId", at."termCode"`, q.args...)
}

func (s *Service) expenseByTerm(ctx context.Context, f Filters) (map[string]float64, error) {
	q := &qbuild{}
	uniP := q.add(f.UniversityID)
	termCond := ""
	if f.Term != "" {
		termCond = `AND at."termCode" = ` + q.add(f.Term)
	}
	return s.termAmountMap(ctx, `
    SELECT e."termId", at."termCode" AS term,
      COALESCE(SUM(e."netAmount" + COALESCE(e."vatAmount", 0)), 0)::text AS amount
    FROM financial_expenses e
    LEFT JOIN academic_terms at ON at.id = e."termId"
    WHERE e."universityId" = `+uniP+` `+termCond+`
    GROUP BY e."termId", at."termCode"`, q.args...)
}

func (s *Service) allocationPoolByTerm(ctx context.Context, f Filters) (map[string]float64, error) {
	// NOTE: the reference does not apply the term filter here (pool spans
	// all terms); replicated faithfully.
	return s.termAmountMap(ctx, `
    SELECT x."termId", at."termCode" AS term, COALESCE(SUM(x.amount), 0)::text AS amount
    FROM (
      SELECT e."termId", (e."netAmount" + COALESCE(e."vatAmount", 0)) AS amount
      FROM financial_expenses e WHERE e."universityId" = $1
      UNION ALL
      SELECT c."termId", (i."grossAmount" + COALESCE(i."vatAmount", 0)) AS amount
      FROM financial_contract_invoices i
      JOIN financial_contracts c ON c.id = i."contractId"
      WHERE i."universityId" = $1
    ) x
    LEFT JOIN academic_terms at ON at.id = x."termId"
    GROUP BY x."termId", at."termCode"`, f.UniversityID)
}

func (s *Service) allocationWeightsByTerm(ctx context.Context, f Filters) (map[string][]allocShare, error) {
	q := &qbuild{}
	uniP := q.add(f.UniversityID)
	termCond := ""
	if f.Term != "" {
		termCond = `AND at."termCode" = ` + q.add(f.Term)
	}
	rows, err := s.queryFin(ctx, `
    SELECT co."termId", at."termCode" AS term,
      COALESCE(fc.name, 'بدون دانشکده') AS unit,
      COALESCE(SUM(cr.units), 0)::text AS weight
    FROM course_offerings co
    JOIN courses cr ON cr.id = co."courseId"
    LEFT JOIN academic_terms at ON at.id = co."termId"
    LEFT JOIN majors m ON m.id = co."targetMajorId"
    LEFT JOIN faculties fc ON fc.id = m."facultyId"
    WHERE co."universityId" = `+uniP+` AND co."isActive" = 1 `+termCond+`
    GROUP BY co."termId", at."termCode", fc.name
    ORDER BY at."sortOrder" NULLS LAST`, q.args...)
	if err != nil {
		return nil, err
	}
	m := map[string][]allocShare{}
	for _, r := range rows {
		key := strOf(r["term"])
		if key == "" {
			key = "ALL"
		}
		m[key] = append(m[key], allocShare{unit: strOf(r["unit"]), weight: numOf(r["weight"])})
	}
	return m, nil
}

func (s *Service) unitsByTerm(ctx context.Context, f Filters) (map[string]float64, error) {
	q := &qbuild{}
	uniP := q.add(f.UniversityID)
	termCond := ""
	if f.Term != "" {
		termCond = `AND at."termCode" = ` + q.add(f.Term)
	}
	return s.termAmountMap(ctx, `
    SELECT co."termId", at."termCode" AS term,
      COALESCE(SUM(cr.units), 0)::text AS amount
    FROM course_offerings co
    JOIN courses cr ON cr.id = co."courseId"
    LEFT JOIN academic_terms at ON at.id = co."termId"
    WHERE co."universityId" = `+uniP+` AND co."isActive" = 1 `+termCond+`
    GROUP BY co."termId", at."termCode"`, q.args...)
}

func (s *Service) runFinStatements(ctx context.Context, kind string, f Filters) (*Result, error) {
	switch kind {
	case "sales-report":
		return s.finSalesReport(ctx, f)
	case "income-statement":
		return s.finIncomeStatement(ctx, f)
	case "costing-report":
		return s.finCostingReport(ctx, f)
	case "budget-variance":
		return s.finBudgetVariance(ctx, f)
	case "balance-sheet":
		return s.finBalanceSheet(ctx, f)
	case "cash-flow":
		return s.finCashFlow(ctx, f)
	case "allocation-report":
		return s.finAllocationReport(ctx, f)
	case "revenue-hierarchy":
		return s.finRevenueHierarchy(ctx, f)
	default:
		return s.finStatementList(ctx, kind, f)
	}
}

// ── B) فروش مالی ──
func (s *Service) finSalesReport(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	from := `FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN faculties fc ON fc.id = m."facultyId"
      ` + ledgerTermJoin(q, f) + `
      LEFT JOIN academic_terms at ON at.id = sl."termId"`
	conds := []string{`s."universityId" = ` + q.add(f.UniversityID)}
	if c := studentCodeCond(q, f); c != "" {
		conds = append(conds, c)
	}
	if f.FacultyID > 0 {
		conds = append(conds, `fc.id = `+q.add(f.FacultyID))
	}
	if f.MajorID > 0 {
		conds = append(conds, `m.id = `+q.add(f.MajorID))
	}
	if f.DegreeID > 0 {
		conds = append(conds, fmt.Sprintf(`s."degreeLevelId" IN (SELECT id FROM degree_level_configs WHERE title = (SELECT title FROM degree_level_configs WHERE id = %s))`, q.add(f.DegreeID)))
	}
	base := len(q.args)
	sum := func(cond string) string { return `COALESCE(SUM(sl.amount) FILTER (WHERE ` + cond + `), 0)::bigint` }
	sel := `COALESCE(at."termCode", '—') AS term,
      COALESCE(fc.name, 'بدون دانشکده') AS faculty,
      COALESCE(m.name, '—') AS major,
      COUNT(DISTINCT s.id) AS students,
      ` + sum(chargeCond) + ` AS gross,
      ` + sum(discCond) + ` AS discount,
      ` + sum(sponsorCond) + ` AS sponsor,
      ` + sum(receivedCond) + ` AS received`
	cols := []Column{
		{Key: "term", Title: "نیمسال"}, {Key: "faculty", Title: "دانشکده"},
		{Key: "major", Title: "رشته"}, {Key: "students", Title: "دانشجو", Format: "NUMBER"},
		{Key: "gross", Title: "فروش ناخالص", Format: "MONEY"},
		{Key: "discount", Title: "تخفیف", Format: "MONEY"},
		{Key: "net", Title: "فروش خالص", Format: "MONEY"},
		{Key: "sponsor", Title: "پوشش بنیاد/خیرین", Format: "MONEY"},
		{Key: "received", Title: "دریافت‌شده", Format: "MONEY"},
		{Key: "avg", Title: "سرانهٔ فروش خالص", Format: "MONEY"},
	}
	r, err := s.pagedFin(ctx, cols, sel, from, conds, `at."id", fc."id", m."id"`,
		`ORDER BY at."sortOrder" NULLS LAST, fc.name, m.name`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	for _, x := range r.Rows {
		gross, discount := numOf(x["gross"]), numOf(x["discount"])
		students := numOf(x["students"])
		if students == 0 {
			students = 1
		}
		x["net"] = gross - discount
		x["avg"] = math.Round((gross - discount) / students)
	}
	r.Summary = "فروش خالص = فروش ناخالص − تخفیف‌ها (به ریال)" + pagedNote(r)
	return r, nil
}

// ── C-1) صورت سود و زیان ──
func (s *Service) finIncomeStatement(ctx context.Context, f Filters) (*Result, error) {
	periods, err := s.ledgerPeriods(ctx, f)
	if err != nil {
		return nil, err
	}
	payroll, err := s.payrollByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	otherExp, err := s.expenseByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	rows := []stmtRow{}
	var sumRev, sumCost float64
	for _, p := range periods {
		st := buildIncomeStatement(p.gross, p.discount, p.sponsor, p.other, payroll[p.key], otherExp[p.key])
		sumRev += st.revenueTotal
		sumCost += st.costTotal
		resultLabel := "سود عملیاتی"
		if st.operatingResult < 0 {
			resultLabel = "زیان عملیاتی"
		}
		rows = append(rows,
			stmtRow{"── " + p.label + " ──", 0.0, "HEAD", ""},
			stmtRow{"فروش خدمات آموزشی (ناخالص)", st.tuitionGross, "ITEM", ""},
			stmtRow{"کسر: تخفیف‌ها", -st.discount, "ITEM", ""},
			stmtRow{"فروش خالص", st.tuitionNet, "ITEM", "جمع دو ردیف بالا"},
			stmtRow{"درآمد پوشش بنیاد/خیرین", st.sponsorship, "ITEM", ""},
			stmtRow{"سایر درآمد", st.other, "ITEM", "بستانکاری و سایر واریز‌ها"},
			stmtRow{"جمع درآمد‌ها", st.revenueTotal, "TOTAL", ""},
			stmtRow{"هزینهٔ حق‌التدریس", -st.teaching, "ITEM", ""},
			stmtRow{"سایر هزینه‌ها (شرکت/پیمانکاری)", -st.otherCosts, "ITEM", ""},
			stmtRow{"جمع هزینه‌ها", -st.costTotal, "TOTAL", ""},
			stmtRow{resultLabel, st.operatingResult, "TOTAL", "درآمد − هزینه"},
		)
	}
	netLabel := "سود خالص دوره"
	if sumRev-sumCost < 0 {
		netLabel = "زیان خالص دوره"
	}
	rows = append(rows,
		stmtRow{"══ جمع کل دوره ══", 0.0, "HEAD", ""},
		stmtRow{"جمع درآمد‌ها", sumRev, "TOTAL", ""},
		stmtRow{"جمع هزینه‌ها", -sumCost, "TOTAL", ""},
		stmtRow{netLabel, sumRev - sumCost, "TOTAL", ""},
	)
	return statementResult(rows, fmt.Sprintf("درآمد: %s — هزینه: %s ریال", faAmount(sumRev), faAmount(sumCost))), nil
}

// ── C-2) بهای تمام‌شده و حاشیه ──
func (s *Service) finCostingReport(ctx context.Context, f Filters) (*Result, error) {
	periods, err := s.ledgerPeriods(ctx, f)
	if err != nil {
		return nil, err
	}
	payroll, err := s.payrollByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	alloc, err := s.allocationPoolByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	units, err := s.unitsByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	rows := []stmtRow{}
	for _, p := range periods {
		c := buildCosting(p.gross-p.discount, payroll[p.key], alloc[p.key], units[p.key], p.students)
		marginNote := ""
		if c.grossMarginPercent != nil {
			marginNote = strconv.FormatFloat(*c.grossMarginPercent, 'f', 1, 64) + "٪"
		}
		deref := func(v *float64) float64 {
			if v == nil {
				return 0
			}
			return math.Round(*v)
		}
		rows = append(rows,
			stmtRow{"── " + p.label + " ──", 0.0, "HEAD", ""},
			stmtRow{"درآمد خالص آموزشی", c.revenue, "ITEM", ""},
			stmtRow{"بهای مستقیم (حق‌التدریس)", c.directCost, "ITEM", ""},
			stmtRow{"هزینهٔ تخصیص‌یافته (سربار)", c.allocatedCost, "ITEM", ""},
			stmtRow{"بهای تمام‌شده", c.totalCost, "TOTAL", ""},
			stmtRow{"حاشیهٔ ناخالص", c.grossMargin, "TOTAL", marginNote},
			stmtRow{"بهای هر واحد (ریال)", deref(c.costPerUnit), "ITEM", faAmount(c.units) + " واحد"},
			stmtRow{"درآمد هر واحد (ریال)", deref(c.revenuePerUnit), "ITEM", ""},
			stmtRow{"بهای هر دانشجو (ریال)", deref(c.costPerStudent), "ITEM", faAmount(c.students) + " دانشجو"},
		)
	}
	return statementResult(rows, "بهای تمام‌شده = حق‌التدریس + هزینهٔ تخصیص‌یافته"), nil
}

// ── C-3) انحراف بودجه ──
func (s *Service) finBudgetVariance(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	uniP := q.add(f.UniversityID)
	termCond := ""
	if f.Term != "" {
		termCond = `AND (b."termCode" IS NULL OR b."termCode" = ` + q.add(f.Term) + `)`
	}
	rows, err := s.queryFin(ctx, `
      SELECT b."lineItem" AS line, b.category, b.direction, b.amount::text AS budget,
             b."termCode" AS period, COALESCE(a.actual, 0)::text AS actual
      FROM financial_budgets b
      LEFT JOIN LATERAL (
        SELECT
          CASE WHEN b.direction = 'REVENUE' THEN
            COALESCE((SELECT SUM(sl.amount) FROM student_ledger sl
              WHERE sl."universityId" = b."universityId"
                AND `+chargeCond+`
                AND (b."termCode" IS NULL OR sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = b."termCode" LIMIT 1))), 0)
          ELSE
            COALESCE((SELECT SUM(ps."grossAmount") FROM payroll_statements ps
              JOIN professor_term_contracts c ON c.id = ps."contractId"
              WHERE ps."universityId" = b."universityId"
                AND (b."termCode" IS NULL OR c."termId" = (SELECT id FROM academic_terms WHERE "termCode" = b."termCode" LIMIT 1))), 0)
          END AS actual
      ) a ON TRUE
      WHERE b."universityId" = `+uniP+` `+termCond+`
      ORDER BY b.category, b."lineItem"`, q.args...)
	if err != nil {
		return nil, err
	}
	out := []stmtRow{}
	for _, d := range rows {
		v := buildBudgetVariance(numOf(d["budget"]), numOf(d["actual"]), strOf(d["direction"]) == "REVENUE")
		statusFa := "مطابق بودجه"
		if v.status == "UNDER" {
			statusFa = "کمتر از بودجه"
		} else if v.status == "OVER" {
			statusFa = "بیشتر از بودجه"
		}
		out = append(out, stmtRow{
			Label: strOf(d["category"]) + " — " + strOf(d["line"]),
			Value: v.variance, Kind: "ITEM",
			Note: fmt.Sprintf("بودجه %s · واقعی %s · %s · %s",
				faAmount(v.budget), faAmount(v.actual), pct1(v.variancePercent), statusFa),
		})
	}
	if len(out) == 0 {
		return statementResult([]stmtRow{{"بودجه‌ای ثبت نشده است", 0.0, "ITEM",
			"برای محاسبهٔ انحراف، ردیف بودجه (مبلغ مصوب، دوره و جهت) ثبت کنید."}}, "انحراف بودجه"), nil
	}
	return statementResult(out, "انحراف بودجه"), nil
}

// ── D) ترکیب مطالبات و تعهدات ──
func (s *Service) finBalanceSheet(ctx context.Context, f Filters) (*Result, error) {
	period := f.Term
	if period == "" {
		period = "همهٔ دوره"
	}
	q := &qbuild{}
	uniP := q.add(f.UniversityID)
	termFilter := ""
	if f.Term != "" {
		termFilter = `AND sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ` + q.add(f.Term) + ` LIMIT 1)`
	}
	data, err := s.scalarFin(ctx, `
    WITH led AS (
      SELECT sl."studentId", sl."termId", sl."transactionType", sl.amount,
        sl."depositDate",
        SUM(CASE WHEN `+chargeCond+` THEN sl.amount ELSE 0 END)
          OVER (PARTITION BY sl."studentId", sl."termId") AS t_charges,
        SUM(CASE WHEN `+discCond+` THEN sl.amount ELSE 0 END)
          OVER (PARTITION BY sl."studentId", sl."termId") AS t_discs
      FROM student_ledger sl
      WHERE sl."universityId" = `+uniP+` `+termFilter+`
    ), st AS (
      SELECT "studentId", "termId",
        SUM(amount) FILTER (WHERE `+typesIn("led", finance.DebtLedgerTypes)+`) AS chg,
        LEAST(
          COALESCE(SUM(amount) FILTER (WHERE `+typesIn("led", finance.DiscountLedgerTypes)+`), 0),
          COALESCE(SUM(amount) FILTER (WHERE `+typesIn("led", finance.DebtLedgerTypes)+`), 0)
        ) AS dsc,
        SUM(amount) FILTER (WHERE `+typesIn("led", []string{"SPONSORSHIP"})+`) AS spo,
        SUM(amount) FILTER (WHERE `+typesIn("led", payOnlyTypes)+`) AS pay,
        SUM(amount) FILTER (WHERE `+typesIn("led", []string{"LOAN"})+`) AS ln,
        SUM(amount) FILTER (WHERE `+typesIn("led", []string{"CREDIT"})+`) AS cr
      FROM led GROUP BY "studentId", "termId"
    ), per_student AS (
      SELECT "studentId",
        SUM(chg) AS chg, SUM(dsc) AS dsc, SUM(spo) AS spo,
        SUM(pay) AS pay, SUM(ln) AS ln, SUM(cr) AS cr
      FROM st GROUP BY "studentId"
    )
    SELECT
      COALESCE(SUM(GREATEST(chg - dsc - spo - pay - ln - cr, 0)), 0)::text AS recv,
      COALESCE(SUM(ln), 0)::text AS loans,
      COALESCE(SUM(GREATEST(-(chg - dsc - spo - pay - ln - cr), 0)), 0)::text AS payables
    FROM per_student`, q.args)
	if err != nil {
		return nil, err
	}
	termIDCond := func(col string) string {
		if f.Term == "" {
			return ""
		}
		return `AND ` + col + ` = (SELECT id FROM academic_terms WHERE "termCode" = $2 LIMIT 1)`
	}
	args := []any{f.UniversityID}
	if f.Term != "" {
		args = append(args, f.Term)
	}
	payrollRow, err := s.scalarFin(ctx, `
    SELECT COALESCE(SUM(GREATEST(ps."grossAmount" - COALESCE(ps."midtermPaidAmount", 0) - COALESCE(ps."finalPaidAmount", 0), 0)), 0)::text AS payable
    FROM payroll_statements ps
    JOIN professor_term_contracts c ON c.id = ps."contractId"
    WHERE ps."universityId" = $1 `+termIDCond(`c."termId"`), args)
	if err != nil {
		return nil, err
	}
	supplierRow, err := s.scalarFin(ctx, `
    SELECT COALESCE(SUM(GREATEST(i."grossAmount" + COALESCE(i."vatAmount", 0) - COALESCE(i."paidAmount", 0), 0)), 0)::text AS payable
    FROM financial_contract_invoices i
    JOIN financial_contracts c ON c.id = i."contractId"
    WHERE i."universityId" = $1 `+termIDCond(`c."termId"`), args)
	if err != nil {
		return nil, err
	}
	periods, err := s.ledgerPeriods(ctx, f)
	if err != nil {
		return nil, err
	}
	payrollByT, err := s.payrollByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	expenseByT, err := s.expenseByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	var revenue, cost float64
	for _, p := range periods {
		revenue += p.gross - p.discount + p.sponsor
		cost += payrollByT[p.key] + expenseByT[p.key]
	}
	receivables := numOf(data["recv"])
	loans := numOf(data["loans"])
	studentPayables := numOf(data["payables"])
	payrollPayable := numOf(payrollRow["payable"])
	supplierPayable := numOf(supplierRow["payable"])
	liabilitiesTotal := studentPayables + payrollPayable + supplierPayable
	retained := revenue - cost
	netBook := receivables - studentPayables
	rows := []stmtRow{
		{"── مطالبات ──", 0.0, "HEAD", ""},
		{"مطالبات از دانشجویان (ماندهٔ بدهی)", receivables, "ITEM", "جمعِ ماندهٔ مثبتِ هر دانشجو در دفتر"},
		{"جمع مطالبات", receivables, "TOTAL", ""},
		{"── وام‌ها (اطلاعاتی) ──", 0.0, "HEAD", ""},
		{"وامِ ثبت‌شده در دفتر دانشجو (کل)", loans, "ITEM", "نوع LOAN — در ماندهٔ دانشجو لحاظ شده، نه داراییِ جدا"},
		{"بازپرداخت وام", 0.0, "ITEM", "واژگان دفتر نوعِ بازپرداخت وام ندارد؛ بازپرداخت در این schema ثبت نمی‌شود"},
		{"── تعهدات ──", 0.0, "HEAD", ""},
		{"بستانکاری دانشجویان (ماندهٔ اعتبار)", studentPayables, "ITEM", "جمعِ ماندهٔ منفیِ هر دانشجو"},
		{"تعهداتِ حق‌التدریسِ پرداخت‌نشده", payrollPayable, "ITEM", ""},
		{"بدهی به پیمانکاران/تأمین‌کنندگان", supplierPayable, "ITEM", ""},
		{"جمع تعهدات", liabilitiesTotal, "TOTAL", ""},
		{"── یادآوری ──", 0.0, "HEAD", ""},
		{"ماندهٔ خالص دفتری (مطالبات − بستانکاری دانشجو)", netBook, "TOTAL", "برابر با جمعِ خالصِ ردیف‌های دفتر؛ نه یک معادلهٔ ترازنامه"},
		{"سود/زیان عملیاتیِ انباشته (یادآوری)", retained, "ITEM", "درآمد − هزینهٔ ثبت‌شده؛ جزءِ حقوق/سرمایهٔ حسابداری نیست"},
	}
	unmapped, err := s.unmappedTxnTypes(ctx, f)
	if err != nil {
		return nil, err
	}
	if len(unmapped) > 0 {
		rows = append(rows, stmtRow{"── سایر (طبقه‌بندی‌نشده) ──", 0.0, "HEAD", "خارج از واژگان کانونیِ دفتر"})
		for _, u := range unmapped {
			rows = append(rows, stmtRow{"سایر (طبقه‌بندی‌نشده)", u.amount, "ITEM",
				fmt.Sprintf("کد نوع: %s · %s ردیف — در هیچ سبدِ نام‌دارِ صورت نیامده است", u.typ, faAmount(u.count))})
		}
	}
	return statementResult(rows,
		"تا پایان "+period+" — این گزارش ترازنامهٔ حسابداری نیست: schema فقط دفتر یک‌طرفهٔ دانشجو دارد "+
			"(بدون حساب نقد/بانک، دارایی ثابت و سرمایه)؛ بنابراین «دارایی = بدهی + حقوق» قابل محاسبه نیست."), nil
}

// ── E) صورت جریان نقدی ──

var jalaliMonthFa = []string{"فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
	"مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"}

func jalaliMonthLabel(gregKey string) string {
	m := regexpMonth.FindStringSubmatch(gregKey)
	if m == nil {
		return gregKey
	}
	y, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	j := jalali.ToJalali(y, mo, 15)
	name := ""
	if j.M >= 1 && j.M <= 12 {
		name = jalaliMonthFa[j.M-1]
	}
	return name + " " + jalali.FaDigits(strconv.Itoa(j.Y))
}

var regexpMonth = regexp.MustCompile(`^(\d{4})-(\d{2})$`)

func (s *Service) finCashFlow(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	uniP := q.add(f.UniversityID)
	termFilter, termIDFilter := "", ""
	if f.Term != "" {
		p := q.add(f.Term)
		termFilter = `AND sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ` + p + ` LIMIT 1)`
		termIDFilter = `(SELECT id FROM academic_terms WHERE "termCode" = ` + p + ` LIMIT 1)`
	}
	data, err := s.queryFin(ctx, `
    WITH b AS (
      SELECT TO_CHAR(COALESCE(sl."depositDate", sl."createdAt")::date, 'YYYY-MM') AS month,
        `+cashBucketSQL+` AS bucket,
        sl.amount
      FROM student_ledger sl
      WHERE sl."universityId" = `+uniP+` `+termFilter+`
        AND COALESCE(sl."depositDate", sl."createdAt") IS NOT NULL
    )
    SELECT month,
      COALESCE(SUM(amount) FILTER (WHERE bucket = 'TUITION'), 0)::text AS tuition,
      COALESCE(SUM(amount) FILTER (WHERE bucket = 'SPONSOR'), 0)::text AS sponsor,
      COALESCE(SUM(amount) FILTER (WHERE bucket = 'LOAN'), 0)::text AS loan,
      COALESCE(SUM(amount) FILTER (WHERE bucket = 'OTHER'), 0)::text AS other,
      COALESCE(SUM(amount) FILTER (WHERE bucket = 'REFUND'), 0)::text AS refund,
      COALESCE(SUM(amount) FILTER (WHERE bucket = 'NONCASH_CHARGE'), 0)::text AS noncash_charge,
      COALESCE(SUM(amount) FILTER (WHERE bucket = 'NONCASH_DISCOUNT'), 0)::text AS noncash_discount
    FROM b
    GROUP BY month
    ORDER BY month DESC`, q.args...)
	if err != nil {
		return nil, err
	}
	monthMap := func(sqlText string) (map[string]float64, error) {
		rows, err := s.queryFin(ctx, sqlText, q.args...)
		if err != nil {
			return nil, err
		}
		m := map[string]float64{}
		for _, r := range rows {
			m[strOf(r["month"])] = numOf(r["amount"])
		}
		return m, nil
	}
	termCondC := ""
	if termIDFilter != "" {
		termCondC = `AND c."termId" = ` + termIDFilter
	}
	payMap, err := monthMap(`
    SELECT TO_CHAR(x.paid_at, 'YYYY-MM') AS month,
      COALESCE(SUM(x.amount), 0)::text AS amount
    FROM (
      SELECT ps."midtermPaidAmount" AS amount, ps."midtermPaidAt" AS paid_at
      FROM payroll_statements ps
      JOIN professor_term_contracts c ON c.id = ps."contractId"
      WHERE ps."universityId" = ` + uniP + ` ` + termCondC + `
      UNION ALL
      SELECT ps."finalPaidAmount", ps."finalPaidAt"
      FROM payroll_statements ps
      JOIN professor_term_contracts c ON c.id = ps."contractId"
      WHERE ps."universityId" = ` + uniP + ` ` + termCondC + `
    ) x
    WHERE x.paid_at IS NOT NULL AND COALESCE(x.amount, 0) <> 0
    GROUP BY 1`)
	if err != nil {
		return nil, err
	}
	termCondE := ""
	if termIDFilter != "" {
		termCondE = `AND e."termId" = ` + termIDFilter
	}
	expMap, err := monthMap(`
    SELECT TO_CHAR(e."expenseDate", 'YYYY-MM') AS month,
      COALESCE(SUM(e."paidAmount"), 0)::text AS amount
    FROM financial_expenses e
    WHERE e."universityId" = ` + uniP + ` ` + termCondE + `
      AND e."expenseDate" IS NOT NULL
    GROUP BY 1`)
	if err != nil {
		return nil, err
	}
	invMap, err := monthMap(`
    SELECT TO_CHAR(i."invoiceDate", 'YYYY-MM') AS month,
      COALESCE(SUM(i."paidAmount"), 0)::text AS amount
    FROM financial_contract_invoices i
    JOIN financial_contracts c ON c.id = i."contractId"
    WHERE i."universityId" = ` + uniP + ` ` + termCondC + `
      AND i."invoiceDate" IS NOT NULL
    GROUP BY 1`)
	if err != nil {
		return nil, err
	}
	unmapped, err := s.unmappedTxnTypes(ctx, f)
	if err != nil {
		return nil, err
	}
	unmappedAmount := 0.0
	for _, u := range unmapped {
		unmappedAmount += u.amount
	}
	byMonth := map[string]map[string]any{}
	keySet := map[string]bool{}
	for _, x := range data {
		m := strOf(x["month"])
		byMonth[m] = x
		if m != "" {
			keySet[m] = true
		}
	}
	for m := range payMap {
		keySet[m] = true
	}
	for m := range expMap {
		keySet[m] = true
	}
	for m := range invMap {
		keySet[m] = true
	}
	months := make([]string, 0, len(keySet))
	for m := range keySet {
		months = append(months, m)
	}
	sort.Strings(months)
	rows := []stmtRow{}
	cumulative := 0.0
	for _, m := range months {
		d := byMonth[m]
		faMonth := jalaliMonthLabel(m)
		tuition, sponsor := numOf(d["tuition"]), numOf(d["sponsor"])
		loan, other := numOf(d["loan"]), numOf(d["other"])
		refund := numOf(d["refund"])
		teaching, expenses, contractors := payMap[m], expMap[m], invMap[m]
		noncash := numOf(d["noncash_charge"]) + numOf(d["noncash_discount"])
		receipts := tuition + sponsor + loan + other
		payments := teaching + expenses + contractors + refund
		net := receipts - payments
		cumulative += net
		otherNote := ""
		if other != 0 || unmappedAmount != 0 {
			otherNote = "شامل انواعِ خارج از واژگانِ دفتر (بدون حذف)"
		}
		rows = append(rows,
			stmtRow{"── " + faMonth + " ──", 0.0, "HEAD", ""},
			stmtRow{"دریافت از شهریه", tuition, "ITEM", "پرداخت/کارت‌خوان + بستانکاریِ مهاجرت"},
			stmtRow{"دریافت از بنیاد/خیرین", sponsor, "ITEM", ""},
			stmtRow{"دریافت وام", loan, "ITEM", "وامِ تأمین‌شده برای شهریه (نوع LOAN)"},
			stmtRow{"سایر دریافت‌های طبقه‌بندی‌نشده", other, "ITEM", otherNote},
			stmtRow{"جمع دریافت‌ها", receipts, "TOTAL", ""},
			stmtRow{"پرداخت حق‌التدریس (واقعی)", -teaching, "ITEM", "میان‌ترم + پایان‌ترمِ پرداخت‌شده"},
			stmtRow{"پرداخت هزینه‌های شرکت", -expenses, "ITEM", "بر پایهٔ مبلغ پرداخت‌شده"},
			stmtRow{"پرداخت به پیمانکاران", -contractors, "ITEM", "بر پایهٔ مبلغ پرداخت‌شدهٔ صورت‌حساب"},
			stmtRow{"برگشت وجه به دانشجو", -refund, "ITEM", "نوع POS_REFUND — خروج نقد"},
			stmtRow{"جمع پرداخت‌ها", -payments, "TOTAL", ""},
			stmtRow{"خالص حرکت نقد", net, "TOTAL", "جمع دریافت‌ها − جمع پرداخت‌ها"},
			stmtRow{"ماندهٔ انباشتهٔ نقد", cumulative, "TOTAL", ""},
		)
		if noncash != 0 {
			rows = append(rows, stmtRow{"یادآوری: اقلام غیرنقدی (شهریه/تخفیف)", noncash, "ITEM",
				"در جمع دریافت/پرداخت نیامده است — فقط برای شفافیتِ پوششِ واژگان"})
		}
	}
	if len(rows) == 0 {
		return statementResult([]stmtRow{{"گردش نقدی ثبت نشده است", 0.0, "ITEM",
			"واریز‌ها باید تاریخِ واریز (depositDate) داشته باشند."}}, "صورت جریان نقدی"), nil
	}
	unmappedNote := ""
	if len(unmapped) > 0 {
		names := []string{}
		for i, u := range unmapped {
			if i == 5 {
				break
			}
			names = append(names, u.typ)
		}
		extra := ""
		if len(unmapped) > 5 {
			extra = "، …"
		}
		unmappedNote = fmt.Sprintf(" — %s نوعِ خارج از واژگان (%s%s) در «سایر دریافت‌های طبقه‌بندی‌نشده» آمده است.",
			faAmount(float64(len(unmapped))), strings.Join(names, "، "), extra)
	}
	return statementResult(rows,
		"بر پایهٔ تاریخِ واقعیِ دریافت/پرداخت؛ اقلام غیرنقدی (شهریه و تخفیف) در گردش نقد نیامده‌اند"+unmappedNote), nil
}

// ── H-5) تخصیص هزینه‌های مشترک ──
func (s *Service) finAllocationReport(ctx context.Context, f Filters) (*Result, error) {
	periods, err := s.ledgerPeriods(ctx, f)
	if err != nil {
		return nil, err
	}
	pool, err := s.allocationPoolByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	weights, err := s.allocationWeightsByTerm(ctx, f)
	if err != nil {
		return nil, err
	}
	rows := []stmtRow{}
	for _, p := range periods {
		amount := pool[p.key]
		items := weights[p.key]
		if len(items) == 0 {
			continue
		}
		shares := allocate(amount, items)
		rows = append(rows, stmtRow{"── " + p.label + " ──", 0.0, "HEAD",
			"استخر هزینه: " + faAmount(amount) + " ریال"})
		total := 0.0
		for _, sh := range shares {
			rows = append(rows, stmtRow{sh.unit, sh.share, "ITEM",
				fmt.Sprintf("وزن %s · %s٪", faAmount(sh.weight), strconv.FormatFloat(sh.percent, 'f', 1, 64))})
			total += sh.share
		}
		rows = append(rows, stmtRow{"جمع تخصیص‌یافته", total, "TOTAL", ""})
	}
	if len(rows) == 0 {
		return statementResult([]stmtRow{{"دادهٔ تخصیص موجود نیست", 0.0, "ITEM",
			"مبنای تخصیص: واحد‌های اخذشده به تفکیک دانشکده؛ استخر هزینه: هزینه‌های شرکت و پیمانکاری."}},
			"تخصیص هزینه‌های مشترک"), nil
	}
	return statementResult(rows, "تخصیص به نسبت واحد‌های اخذشده"), nil
}

// ── I) درآمد سلسله‌مراتبی ──
func (s *Service) finRevenueHierarchy(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	from := `FROM students s
        JOIN users u ON u.id = s."userId"
        LEFT JOIN majors m ON m.id = s."majorId"
        LEFT JOIN faculties fc ON fc.id = m."facultyId"
        LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
        ` + ledgerTermJoin(q, f) + `
        LEFT JOIN academic_terms at ON at.id = sl."termId"`
	conds := []string{`s."universityId" = ` + q.add(f.UniversityID)}
	if c := studentCodeCond(q, f); c != "" {
		conds = append(conds, c)
	}
	if f.FacultyID > 0 {
		conds = append(conds, `fc.id = `+q.add(f.FacultyID))
	}
	if f.MajorID > 0 {
		conds = append(conds, `m.id = `+q.add(f.MajorID))
	}
	base := len(q.args)
	sum := func(cond string) string { return `COALESCE(SUM(sl.amount) FILTER (WHERE ` + cond + `), 0)::bigint` }
	sel := `CASE WHEN fc.id IS NULL THEN 'بدون دانشکده' ELSE 'دانشکده' END AS level,
        COALESCE(fc.name, m.name, d.title, '—') AS name,
        COALESCE(at."termCode", '—') AS term,
        COUNT(DISTINCT s.id) AS students,
        ` + sum(chargeCond) + ` AS gross,
        ` + sum(discCond) + ` AS discount,
        ` + sum(receivedCond) + ` AS received`
	cols := []Column{
		{Key: "level", Title: "سطح"}, {Key: "name", Title: "نام"},
		{Key: "term", Title: "نیمسال"}, {Key: "students", Title: "دانشجو", Format: "NUMBER"},
		{Key: "gross", Title: "درآمد ناخالص", Format: "MONEY"},
		{Key: "discount", Title: "تخفیف", Format: "MONEY"},
		{Key: "net", Title: "درآمد خالص", Format: "MONEY"},
		{Key: "received", Title: "وصول‌شده", Format: "MONEY"},
		{Key: "balance", Title: "مانده", Format: "MONEY"},
		{Key: "percent", Title: "سهم (٪)", Format: "NUMBER"},
	}
	r, err := s.pagedFin(ctx, cols, sel, from, conds,
		`CASE WHEN fc.id IS NULL THEN 'بدون دانشکده' ELSE 'دانشکده' END,
        COALESCE(fc.name, m.name, d.title, '—'), COALESCE(at."termCode", '—'), at."id"`,
		`ORDER BY level, name, at."sortOrder" NULLS LAST`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	agg, err := s.scalarFin(ctx, `SELECT (
        COALESCE(SUM(sl.amount) FILTER (WHERE `+chargeCond+`), 0)
        - COALESCE(SUM(sl.amount) FILTER (WHERE `+discCond+`), 0)
      )::text AS net `+from+` WHERE `+strings.Join(conds, " AND "), q.args[:base])
	if err != nil {
		return nil, err
	}
	totalNet := numOf(agg["net"])
	for _, x := range r.Rows {
		net := numOf(x["gross"]) - numOf(x["discount"])
		x["net"] = net
		x["balance"] = net - numOf(x["received"])
		if totalNet == 0 {
			x["percent"] = 0.0
		} else {
			x["percent"] = math.Round(net/totalNet*100*100) / 100
		}
	}
	r.Summary = fmt.Sprintf("درآمد خالص = ناخالص − تخفیف · سهم بر پایهٔ درآمد خالصِ کلِ مجموعهٔ فیلترشده (%s ریال)%s",
		faAmount(totalNet), pagedNote(r))
	return r, nil
}

// ── list kinds: contractor / insurance / legal / vat / GL detail /
//
//	daily journal / inventory / company expenses ──
func (s *Service) finStatementList(ctx context.Context, kind string, f Filters) (*Result, error) {
	q := &qbuild{}
	uni := f.UniversityID
	likeQ := func(col string) string {
		return fmt.Sprintf(`%s ILIKE %s ESCAPE '\'`, col, q.add("%"+fa.EscapeLikeChars(f.Q)+"%"))
	}
	switch kind {
	case "contractor-report":
		from := `FROM financial_contracts c
        LEFT JOIN financial_contractors pc ON pc.id = c."contractorId"
        LEFT JOIN academic_terms at ON at.id = c."termId"`
		conds := []string{`c."universityId" = ` + q.add(uni)}
		if f.Term != "" {
			conds = append(conds, `(c."termId" IS NULL OR at."termCode" = `+q.add(f.Term)+`)`)
		}
		if f.Q != "" {
			conds = append(conds, likeQ("pc.name"))
		}
		base := len(q.args)
		cols := []Column{
			{Key: "name", Title: "پیمانکار"}, {Key: "contractNo", Title: "شمارهٔ قرارداد"},
			{Key: "subject", Title: "موضوع"}, {Key: "term", Title: "نیمسال"},
			{Key: "signedAt", Title: "تاریخ عقد", Format: "DATE"},
			{Key: "amount", Title: "مبلغ قرارداد", Format: "MONEY"},
			{Key: "paid", Title: "پرداخت‌شده", Format: "MONEY"},
			{Key: "balance", Title: "مانده", Format: "MONEY"},
			{Key: "status", Title: "وضعیت"},
		}
		r, err := s.pagedFin(ctx, cols,
			`pc.name, c."contractNo", c.subject, at."termCode" AS term, c."signedAt",
        c.amount, COALESCE(c."paidAmount", 0)::bigint AS paid,
        (c.amount - COALESCE(c."paidAmount", 0))::bigint AS balance, c.status`,
			from, conds, "", `ORDER BY c."signedAt" DESC NULLS LAST, pc.name`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		for _, x := range r.Rows {
			x["status"] = faEnum(contractStatusFa, x["status"])
		}
		r.Summary = "مانده = مبلغ قرارداد − پرداخت‌شده" + pagedNote(r)
		return r, nil

	case "contractor-settlement":
		from := `FROM financial_contract_invoices i
        JOIN financial_contracts c ON c.id = i."contractId"
        LEFT JOIN financial_contractors pc ON pc.id = c."contractorId"
        LEFT JOIN academic_terms at ON at.id = c."termId"`
		conds := []string{`i."universityId" = ` + q.add(uni)}
		if f.Term != "" {
			conds = append(conds, `(c."termId" IS NULL OR at."termCode" = `+q.add(f.Term)+`)`)
		}
		base := len(q.args)
		cols := []Column{
			{Key: "name", Title: "پیمانکار"}, {Key: "invoiceNo", Title: "شمارهٔ صورت‌حساب"},
			{Key: "date", Title: "تاریخ", Format: "DATE"}, {Key: "term", Title: "نیمسال"},
			{Key: "gross", Title: "مبلغ ناخالص", Format: "MONEY"},
			{Key: "vat", Title: "مالیات ارزش افزوده", Format: "MONEY"},
			{Key: "net", Title: "قابل پرداخت", Format: "MONEY"},
			{Key: "paid", Title: "پرداخت‌شده", Format: "MONEY"},
			{Key: "balance", Title: "مانده", Format: "MONEY"},
		}
		r, err := s.pagedFin(ctx, cols,
			`pc.name, i."invoiceNo", i."invoiceDate" AS date, at."termCode" AS term,
        i."grossAmount" AS gross, COALESCE(i."vatAmount", 0)::bigint AS vat,
        (i."grossAmount" + COALESCE(i."vatAmount", 0))::bigint AS net,
        COALESCE(i."paidAmount", 0)::bigint AS paid,
        (i."grossAmount" + COALESCE(i."vatAmount", 0) - COALESCE(i."paidAmount", 0))::bigint AS balance`,
			from, conds, "", `ORDER BY i."invoiceDate" DESC NULLS LAST`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		r.Summary = "ماه‌حساب = صورت‌حساب − پرداخت‌شده (با احتساب مالیات ارزش افزوده)" + pagedNote(r)
		return r, nil

	case "insurance-report":
		from := `FROM payroll_statements ps
        JOIN professor_term_contracts c ON c.id = ps."contractId"
        JOIN staff st ON st.id = c."staffId"
        JOIN users u ON u.id = st."userId"
        LEFT JOIN academic_terms at ON at.id = c."termId"`
		conds := []string{`ps."universityId" = ` + q.add(uni)}
		if f.Term != "" {
			conds = append(conds, `at."termCode" = `+q.add(f.Term))
		}
		base := len(q.args)
		cols := []Column{
			{Key: "term", Title: "نیمسال"}, {Key: "staff", Title: "استاد"},
			{Key: "gross", Title: "حق‌التدریس ناخالص", Format: "MONEY"},
			{Key: "deductions", Title: "کسورات (بیمه و …)", Format: "MONEY"},
			{Key: "net", Title: "خالص پرداختی", Format: "MONEY"},
			{Key: "status", Title: "وضعیت"},
		}
		r, err := s.pagedFin(ctx, cols,
			`at."termCode" AS term, u."firstName" || ' ' || u."lastName" AS staff,
        ps."grossAmount" AS gross, ps.deductions, ps."netAmount" AS net, ps.status`,
			from, conds, "", `ORDER BY at."sortOrder" NULLS LAST, staff`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		for _, x := range r.Rows {
			x["status"] = faEnum(payrollStatusFa, x["status"])
		}
		r.Summary = "کسورات = بیمهٔ پیش‌پرداخت و کسوراتِ قانونیِ حق‌التدریس" + pagedNote(r)
		return r, nil

	case "legal-report":
		conds := []string{`lc."universityId" = ` + q.add(uni)}
		if f.Q != "" {
			conds = append(conds, likeQ("lc.subject"))
		}
		base := len(q.args)
		cols := []Column{
			{Key: "caseNo", Title: "شمارهٔ پرونده"}, {Key: "subject", Title: "موضوع"},
			{Key: "type", Title: "نوع"}, {Key: "party", Title: "طرف پرونده"},
			{Key: "status", Title: "وضعیت"}, {Key: "amount", Title: "مبلغ", Format: "MONEY"},
			{Key: "openedAt", Title: "تاریخ ثبت", Format: "DATE"},
			{Key: "closedAt", Title: "تاریخ خاتمه", Format: "DATE"},
		}
		r, err := s.pagedFin(ctx, cols,
			`lc."caseNo", lc.subject, lc."caseType" AS type, lc."partyName" AS party,
        lc.status, lc.amount, lc."openedAt", lc."closedAt"`,
			`FROM legal_cases lc`, conds, "", `ORDER BY lc."openedAt" DESC NULLS LAST`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		for _, x := range r.Rows {
			x["status"] = faEnum(legalStatusFa, x["status"])
		}
		r.Summary = "پرونده‌های حقوقیِ در جریان و مختومه" + pagedNote(r)
		return r, nil

	case "vat-report":
		from := `FROM financial_vat_entries v
        LEFT JOIN academic_terms at ON at.id = v."termId"`
		conds := []string{`v."universityId" = ` + q.add(uni)}
		if f.Term != "" {
			conds = append(conds, `at."termCode" = `+q.add(f.Term))
		}
		base := len(q.args)
		cols := []Column{
			{Key: "source", Title: "منبع"}, {Key: "docNo", Title: "شمارهٔ سند"},
			{Key: "date", Title: "تاریخ", Format: "DATE"}, {Key: "term", Title: "نیمسال"},
			{Key: "net", Title: "مبلغ بدون مالیات", Format: "MONEY"},
			{Key: "rate", Title: "نرخ (٪)", Format: "NUMBER"},
			{Key: "vat", Title: "مالیات ارزش افزوده", Format: "MONEY"},
			{Key: "gross", Title: "مبلغ با مالیات", Format: "MONEY"},
		}
		r, err := s.pagedFin(ctx, cols,
			`v.source, v."documentNo" AS "docNo", v."entryDate" AS date, at."termCode" AS term,
        v."netAmount" AS net, v.rate, v."vatAmount" AS vat,
        (v."netAmount" + v."vatAmount")::bigint AS gross`,
			from, conds, "", `ORDER BY v."entryDate" DESC NULLS LAST`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		for _, x := range r.Rows {
			x["source"] = faEnum(vatSourceFa, x["source"])
		}
		r.Summary = "مالیات بر ارزش افزودهٔ اسناد (فاکتور‌ها و صورت‌حساب پیمانکاران)" + pagedNote(r)
		return r, nil

	case "general-ledger":
		conds := ledgerConds(q, f)
		base := len(q.args)
		cols := []Column{
			{Key: "type", Title: "نوع تراکنش"}, {Key: "side", Title: "طرف حساب"},
			{Key: "count", Title: "تعداد", Format: "NUMBER"},
			{Key: "amount", Title: "مبلغ", Format: "MONEY"},
		}
		r, err := s.pagedFin(ctx, cols,
			`sl."transactionType" AS type, `+ledgerSideExpr+` AS side,
        COUNT(*)::int AS count, COALESCE(SUM(sl.amount), 0)::bigint AS amount`,
			`FROM student_ledger sl`, conds,
			`sl."transactionType", `+ledgerSideExpr,
			`ORDER BY side, SUM(sl.amount) DESC`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		for _, x := range r.Rows {
			if faLabel, ok := ledgerTypeFa[strOf(x["type"])]; ok {
				x["type"] = faLabel
			}
		}
		gc, err := s.scalarFin(ctx, `
      SELECT
        COALESCE(SUM(sl.amount) FILTER (WHERE `+chargeCond+`), 0)::text AS debit,
        COALESCE(SUM(sl.amount) FILTER (WHERE `+statementCred+`), 0)::text AS credit,
        COALESCE(SUM(sl.amount) FILTER (WHERE NOT (`+chargeCond+`) AND NOT (`+statementCred+`)), 0)::text AS other
      FROM student_ledger sl
      WHERE `+strings.Join(conds, " AND "), q.args[:base])
		if err != nil {
			return nil, err
		}
		debit, credit, other := numOf(gc["debit"]), numOf(gc["credit"]), numOf(gc["other"])
		r.Summary = fmt.Sprintf("جمع بدهکار %s / جمع بستانکار %s — ماندهٔ دفتری %s ریال (دفتر یک‌طرفه است؛ برابریِ دو طرف الزامی نیست)",
			faAmount(debit), faAmount(credit), faAmount(debit-credit))
		if other != 0 {
			r.Summary += fmt.Sprintf(" · طبقه‌بندی‌نشده: %s ریال", faAmount(other))
		}
		r.Summary += pagedNote(r)
		return r, nil

	case "daily-journal":
		conds := ledgerConds(q, f)
		base := len(q.args)
		cols := []Column{
			{Key: "day", Title: "تاریخ", Format: "DATE"},
			{Key: "type", Title: "نوع تراکنش"},
			{Key: "count", Title: "تعداد", Format: "NUMBER"},
			{Key: "debit", Title: "بدهکار", Format: "MONEY"},
			{Key: "credit", Title: "بستانکار", Format: "MONEY"},
			{Key: "other", Title: "طبقه‌بندی‌نشده", Format: "MONEY"},
			{Key: "net", Title: "جمع گردش", Format: "MONEY"},
		}
		r, err := s.pagedFin(ctx, cols,
			`TO_CHAR(COALESCE(sl."depositDate", sl."createdAt")::date, 'YYYY-MM-DD') AS day,
        sl."transactionType" AS type,
        COUNT(*)::int AS count,
        COALESCE(SUM(sl.amount) FILTER (WHERE `+chargeCond+`), 0)::bigint AS debit,
        COALESCE(SUM(sl.amount) FILTER (WHERE `+statementCred+`), 0)::bigint AS credit,
        COALESCE(SUM(sl.amount) FILTER (WHERE NOT (`+chargeCond+`) AND NOT (`+statementCred+`)), 0)::bigint AS other,
        COALESCE(SUM(sl.amount), 0)::bigint AS net`,
			`FROM student_ledger sl`, conds,
			`TO_CHAR(COALESCE(sl."depositDate", sl."createdAt")::date, 'YYYY-MM-DD'), sl."transactionType"`,
			`ORDER BY day DESC, SUM(sl.amount) DESC`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		for _, x := range r.Rows {
			if faLabel, ok := ledgerTypeFa[strOf(x["type"])]; ok {
				x["type"] = faLabel
			}
		}
		r.Summary = "دفتر روزنامه به تفکیک روز و نوع تراکنش — هر ردیف دقیقاً در یک طرف؛ انواعِ خارج از واژگان در ستون «طبقه‌بندی‌نشده»" + pagedNote(r)
		return r, nil

	case "inventory-report":
		conds := []string{`it."universityId" = ` + q.add(uni)}
		if f.Q != "" {
			conds = append(conds, likeQ("it.name"))
		}
		base := len(q.args)
		cols := []Column{
			{Key: "code", Title: "کد کالا"}, {Key: "name", Title: "نام کالا"},
			{Key: "category", Title: "گروه"}, {Key: "unit", Title: "واحد"},
			{Key: "inQty", Title: "ورودی", Format: "NUMBER"},
			{Key: "outQty", Title: "خروجی", Format: "NUMBER"},
			{Key: "balance", Title: "موجودی", Format: "NUMBER"},
			{Key: "value", Title: "ارزش (ریال)", Format: "MONEY"},
		}
		r, err := s.pagedFin(ctx, cols,
			`it.code, it.name, it.category, it."unitName" AS unit,
        COALESCE((SELECT SUM(m.quantity) FROM inventory_movements m WHERE m."itemId" = it.id AND m.direction = 'IN'), 0)::bigint AS "inQty",
        COALESCE((SELECT SUM(m.quantity) FROM inventory_movements m WHERE m."itemId" = it.id AND m.direction = 'OUT'), 0)::bigint AS "outQty",
        COALESCE((SELECT SUM(CASE WHEN m.direction = 'IN' THEN m.quantity ELSE -m.quantity END) FROM inventory_movements m WHERE m."itemId" = it.id), 0)::bigint AS balance,
        COALESCE((SELECT SUM(CASE WHEN m.direction = 'IN' THEN m.quantity ELSE -m.quantity END) * it."unitPrice" FROM inventory_movements m WHERE m."itemId" = it.id), 0)::bigint AS value`,
			`FROM inventory_items it`, conds, "", `ORDER BY it.name`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		r.Summary = "موجودی = ورودی − خروجی · ارزش = موجودی × بهای واحد" + pagedNote(r)
		return r, nil

	case "company-expenses":
		from := `FROM financial_expenses e
        LEFT JOIN academic_terms at ON at.id = e."termId"`
		conds := []string{`e."universityId" = ` + q.add(uni)}
		if f.Term != "" {
			conds = append(conds, `at."termCode" = `+q.add(f.Term))
		}
		base := len(q.args)
		cols := []Column{
			{Key: "date", Title: "تاریخ", Format: "DATE"},
			{Key: "category", Title: "گروه هزینه"}, {Key: "title", Title: "شرح"},
			{Key: "term", Title: "نیمسال"},
			{Key: "net", Title: "مبلغ بدون مالیات", Format: "MONEY"},
			{Key: "vat", Title: "مالیات ارزش افزوده", Format: "MONEY"},
			{Key: "gross", Title: "مبلغ کل", Format: "MONEY"},
			{Key: "paid", Title: "پرداخت‌شده", Format: "MONEY"},
		}
		r, err := s.pagedFin(ctx, cols,
			`e."expenseDate" AS date, e.category, e.title, at."termCode" AS term,
        e."netAmount" AS net, COALESCE(e."vatAmount", 0)::bigint AS vat,
        (e."netAmount" + COALESCE(e."vatAmount", 0))::bigint AS gross,
        COALESCE(e."paidAmount", 0)::bigint AS paid`,
			from, conds, "", `ORDER BY e."expenseDate" DESC NULLS LAST`, q, base, f.Page)
		if err != nil {
			return nil, err
		}
		r.Summary = "هزینه‌های عمومی/شرکتی به تفکیک گروه و نیمسال" + pagedNote(r)
		return r, nil
	}
	return nil, nil
}
