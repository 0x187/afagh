// ═══ Finance report engines — shared helpers ═══
//
// Port of r-finance.ts / r-finance-statements.ts / r-gl.ts (wave 3):
// the 32 catalog kinds that previously returned «موتور اجرا منتقل نشده».
// Money math is verbatim: canonical ledger vocabulary
// (internal/finance), discount capped per (student × term) where the
// reference caps it, totals over the whole filtered set (never the page).
package reports

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"backend-go/internal/fa"
	"backend-go/internal/finance"
	"backend-go/internal/jalali"
)

// faAmount mirrors faAmount in r-finance.ts (faNum of en-US grouped int).
func faAmount(n float64) string { return faNumInt(int64(roundHalf(n))) }

func roundHalf(n float64) int64 {
	if n < 0 {
		return -roundHalf(-n)
	}
	return int64(n + 0.5)
}

// pagedNote mirrors pagedNote: «— نمایش N از M» when the page is partial.
func pagedNote(r *Result) string {
	if len(r.Rows) < r.Total {
		return fmt.Sprintf(" — نمایش %s از %s", faAmount(float64(len(r.Rows))), faAmount(float64(r.Total)))
	}
	return ""
}

// typesIn builds `"alias"."transactionType" IN ('A','B')` — type lists come
// only from code constants, never user input (same contract as typesIn).
func typesIn(alias string, types []string) string {
	quoted := make([]string, len(types))
	for i, t := range types {
		quoted[i] = "'" + t + "'"
	}
	return fmt.Sprintf(`"%s"."transactionType" IN (%s)`, alias, strings.Join(quoted, ","))
}

func inTypes(types []string) string { return typesIn("sl", types) }

// Canonical buckets (ledger-balance.ts via internal/finance).
var (
	chargeCond     = inTypes(finance.DebtLedgerTypes)
	discCond       = inTypes(finance.DiscountLedgerTypes)
	paidCond       = inTypes(finance.PaidLedgerTypes)
	creditCond     = inTypes(finance.CreditLedgerTypes) // discount + paid
	knownTxnTypes  = dedupe(append(append(append([]string{}, finance.DebtLedgerTypes...), finance.DiscountLedgerTypes...), finance.PaidLedgerTypes...))
	unmappedCond   = unmappedIn("sl")
	knownTxnCSV    = csvTypes(knownTxnTypes)
	statementCred  = creditCond
	ledgerSideExpr = `CASE WHEN ` + chargeCond + ` THEN 'بدهکار (بدهی دانشجو)' WHEN ` + creditCond +
		` THEN 'بستانکار (کاهش بدهی)' ELSE 'طبقه‌بندی‌نشده (خارج از واژگان)' END`
)

func dedupe(in []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, s := range in {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

func csvTypes(types []string) string {
	quoted := make([]string, len(types))
	for i, t := range types {
		quoted[i] = "'" + t + "'"
	}
	return strings.Join(quoted, ",")
}

func unmappedIn(alias string) string {
	return fmt.Sprintf(`("%s"."transactionType" IS NULL OR "%s"."transactionType" NOT IN (%s))`, alias, alias, knownTxnCSV)
}

// qbuild accumulates positional args; placeholder numbering is by append
// order, so build FROM/WHERE before SELECT-only params to keep the count
// query's args a prefix (see pagedQueryArgs).
type qbuild struct{ args []any }

func (q *qbuild) add(v any) string {
	q.args = append(q.args, v)
	return "$" + strconv.Itoa(len(q.args))
}

// ledgerSumJoin ports ledgerSumJoin: per-student ledger sums with the
// discount capped per (student × term) BEFORE the whole-period sum.
// Output alias sl: charge, discount, paid, unmapped, txnCount.
func ledgerSumJoin(q *qbuild, term string, uni int64, useUni bool) string {
	termCond, uniCond := "", ""
	if term != "" {
		termCond = `AND sl2."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ` + q.add(term) + ` LIMIT 1)`
	}
	if useUni {
		p := q.add(uni)
		uniCond = fmt.Sprintf(`AND (sl2."universityId" = %s OR sl2."universityId" IS NULL)`, p)
	}
	return `LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(t."charge"), 0)::bigint AS "charge",
        COALESCE(SUM(LEAST(t."discount", t."charge")), 0)::bigint AS "discount",
        COALESCE(SUM(t."paid"), 0)::bigint AS "paid",
        COALESCE(SUM(t."unmapped"), 0)::bigint AS "unmapped",
        COALESCE(SUM(t."txnCount"), 0)::int AS "txnCount"
      FROM (
        SELECT sl2."termId",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", finance.DebtLedgerTypes) + `), 0) AS "charge",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", finance.DiscountLedgerTypes) + `), 0) AS "discount",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", finance.PaidLedgerTypes) + `), 0) AS "paid",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + unmappedIn("sl2") + `), 0) AS "unmapped",
          COUNT(sl2.id)::int AS "txnCount"
        FROM student_ledger sl2
        WHERE sl2."studentId" = s.id ` + termCond + ` ` + uniCond + `
        GROUP BY sl2."termId"
      ) t
    ) sl ON TRUE`
}

// ── studentWhere (faithful port of report-helpers.ts) ──
// Unlike the older Go studentWhere: university scope is strict (=, no
// OR IS NULL), plus status / scope / studentCodes / full-name search.

var normColReplacer = strings.NewReplacer(
	"ي", "ی", "ك", "ک", "ة", "ه", "ؤ", "و", "ئ", "ی", "أ", "ا", "إ", "ا", "آ", "ا",
)

func normalizeFa(s string) string {
	s = normColReplacer.Replace(s)
	s = strings.ReplaceAll(s, "ـ", "")
	s = strings.ReplaceAll(s, "‌", " ")
	return strings.Join(strings.Fields(s), " ")
}

// normColSQL mirrors normCol (nested REPLACE incl. ZWNJ → space).
func normColSQL(col string) string {
	expr := col
	for _, p := range [][2]string{{"ي", "ی"}, {"ك", "ک"}, {"ة", "ه"}, {"ؤ", "و"}, {"ئ", "ی"}, {"أ", "ا"}, {"إ", "ا"}, {"آ", "ا"}} {
		expr = fmt.Sprintf("REPLACE(%s, '%s', '%s')", expr, p[0], p[1])
	}
	return fmt.Sprintf("REPLACE(%s, chr(8204), ' ')", expr)
}

// fullNameCond mirrors fullNameCond: every token must appear in the
// normalized full name; "" when no tokens.
func fullNameCond(q *qbuild, raw string) string {
	toks := strings.Fields(normalizeFa(raw))
	if len(toks) > 6 {
		toks = toks[:6]
	}
	if len(toks) == 0 {
		return ""
	}
	full := normColSQL(`COALESCE(u."firstName", '') || ' ' || COALESCE(u."lastName", '')`)
	parts := make([]string, len(toks))
	for i, t := range toks {
		parts[i] = fmt.Sprintf(`%s ILIKE %s ESCAPE '\'`, full, q.add("%"+fa.EscapeLikeChars(t)+"%"))
	}
	return "(" + strings.Join(parts, " AND ") + ")"
}

var (
	digitCodeRe = regexp.MustCompile(`^\d{4,20}$`)
	rangeCodeRe = regexp.MustCompile(`^(\d{4,20})[-–—](\d{4,20})$`)
	literalRe   = regexp.MustCompile(`^[0-9][0-9-]*[0-9]$`)
)

// parseCodeList ports code-list.ts parseCodeList (min 4, max 20, limit).
func parseCodeList(raw string) []string {
	const limit = 2000
	text := fa.ToEnDigits(raw)
	text = strings.NewReplacer("؛", ",", ";", ",", "،", ",").Replace(text)
	text = regexp.MustCompile(`(\d)\s*(?:تا|to)\s*(\d)`).ReplaceAllString(text, "$1-$2")
	collected := []string{}
	for _, token := range regexp.MustCompile(`[,\s]+`).Split(text, -1) {
		if token == "" {
			continue
		}
		if digitCodeRe.MatchString(token) {
			collected = append(collected, token)
			continue
		}
		if m := rangeCodeRe.FindStringSubmatch(token); m != nil && len(m[1]) == len(m[2]) {
			a, _ := strconv.ParseInt(m[1], 10, 64)
			b, _ := strconv.ParseInt(m[2], 10, 64)
			lo, hi := a, b
			if lo > hi {
				lo, hi = hi, lo
			}
			if hi-lo <= limit {
				for i := lo; i <= hi; i++ {
					collected = append(collected, fmt.Sprintf("%0*d", len(m[1]), i))
				}
				continue
			}
		}
		if len(token) >= 4 && literalRe.MatchString(token) {
			collected = append(collected, token)
		}
	}
	uniq := dedupe(collected)
	// sort by (length, lexical) like the reference, cap at limit
	for i := 1; i < len(uniq); i++ {
		for j := i; j > 0 && (len(uniq[j]) < len(uniq[j-1]) || (len(uniq[j]) == len(uniq[j-1]) && uniq[j] < uniq[j-1])); j-- {
			uniq[j], uniq[j-1] = uniq[j-1], uniq[j]
		}
	}
	if len(uniq) > limit {
		uniq = uniq[:limit]
	}
	return uniq
}

// studentCodeCond mirrors studentCodeCond: "" = no filter.
func studentCodeCond(q *qbuild, f Filters) string {
	if strings.TrimSpace(f.StudentCodes) == "" {
		return ""
	}
	picked := parseCodeList(f.StudentCodes)
	if len(picked) == 0 {
		return "1 = 0"
	}
	parts := make([]string, len(picked))
	for i, c := range picked {
		parts[i] = q.add(c)
	}
	return `s."studentCode" IN (` + strings.Join(parts, ", ") + `)`
}

func finStudentWhere(q *qbuild, f Filters) []string {
	c := []string{}
	if f.UniversityID > 0 {
		c = append(c, `s."universityId" = `+q.add(f.UniversityID))
	} else {
		c = append(c, "1 = 0")
	}
	if f.DegreeID > 0 {
		c = append(c, fmt.Sprintf(`s."degreeLevelId" IN (SELECT id FROM degree_level_configs WHERE title = (SELECT title FROM degree_level_configs WHERE id = %s))`, q.add(f.DegreeID)))
	}
	if f.FacultyID > 0 {
		c = append(c, `m."facultyId" = `+q.add(f.FacultyID))
	}
	if f.DepartmentID > 0 {
		c = append(c, `m."departmentId" = `+q.add(f.DepartmentID))
	}
	if f.MajorID > 0 {
		c = append(c, `s."majorId" = `+q.add(f.MajorID))
	}
	if f.EntryYear > 0 {
		c = append(c, `s."entryYear" = `+q.add(f.EntryYear))
	}
	if cond := studentCodeCond(q, f); cond != "" {
		c = append(c, cond)
	}
	if f.EntryYearFrom > 0 {
		c = append(c, `s."entryYear" >= `+q.add(f.EntryYearFrom))
	}
	if f.EntryYearTo > 0 {
		c = append(c, `s."entryYear" <= `+q.add(f.EntryYearTo))
	}
	if f.EntryTerm > 0 {
		c = append(c, `s."entryTerm" = `+q.add(f.EntryTerm))
	}
	if f.Gender == "MALE" || f.Gender == "FEMALE" {
		c = append(c, `u."gender" = `+q.add(f.Gender))
	}
	if f.QuotaType != "" {
		c = append(c, `s."quotaType" = `+q.add(f.QuotaType))
	}
	if f.StatusScope == "ACTIVE" {
		c = append(c, `s."status" = 'ACTIVE'`)
	} else if f.StatusScope == "INACTIVE" {
		c = append(c, `s."status" <> 'ACTIVE'`)
	}
	if f.Status != "" && f.Status != "ALL" {
		c = append(c, `s."status" = `+q.add(f.Status))
	}
	if f.Scope == "term" && f.Term != "" {
		p := q.add(f.Term)
		c = append(c, fmt.Sprintf(`(EXISTS (SELECT 1 FROM enrollments en JOIN course_offerings co ON co.id = en."offeringId" JOIN academic_terms t2 ON t2.id = co."termId" WHERE en."studentId" = s.id AND t2."termCode" = %s) OR EXISTS (SELECT 1 FROM student_ledger sl2 JOIN academic_terms t3 ON t3.id = sl2."termId" WHERE sl2."studentId" = s.id AND t3."termCode" = %s))`, p, p))
	}
	if f.NationalCode != "" {
		like := "%" + fa.EscapeLikeChars(fa.ToEnDigits(f.NationalCode)) + "%"
		c = append(c, fmt.Sprintf(`u."nationalCode" ILIKE %s ESCAPE '\'`, q.add(like)))
	}
	if f.Q != "" {
		like := "%" + fa.EscapeLikeChars(fa.ToEnDigits(f.Q)) + "%"
		p := q.add(like)
		nameCond := fullNameCond(q, f.Q)
		if nameCond == "" {
			nameCond = "1 = 0"
		}
		c = append(c, fmt.Sprintf(`(s."studentCode" ILIKE %s ESCAPE '\' OR %s OR u."nationalCode" ILIKE %s ESCAPE '\')`, p, nameCond, p))
	}
	return c
}

// pagedFin runs a paged query where FROM/WHERE args are q.args[:base]
// and SELECT-only args were appended after.
func (s *Service) pagedFin(ctx context.Context, cols []Column, selectCols, from string, conds []string, groupBy, orderBy string, q *qbuild, base int, page int) (*Result, error) {
	where := strings.Join(conds, " AND ")
	rows, total, totalPages, err := s.pagedQueryArgs(ctx, selectCols, from, where, groupBy, orderBy,
		append([]any{}, q.args[:base]...), append([]any{}, q.args...), page)
	if err != nil {
		return nil, err
	}
	if rows == nil {
		rows = []map[string]any{}
	}
	return &Result{Columns: cols, Rows: rows, Total: total, Page: clampPage(page, totalPages), Per: Per, TotalPages: totalPages}, nil
}

// scalarFin runs an aggregate query returning one row of numeric columns.
func (s *Service) scalarFin(ctx context.Context, sqlText string, args []any) (map[string]any, error) {
	rows, err := s.Pool.Query(ctx, sqlText, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := scanRows(rows)
	if len(out) == 0 {
		return map[string]any{}, nil
	}
	return out[0], nil
}

func (s *Service) queryFin(ctx context.Context, sqlText string, args ...any) ([]map[string]any, error) {
	rows, err := s.Pool.Query(ctx, sqlText, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanRows(rows), nil
}

func strOrDef(v any, def string) string {
	if s := strOf(v); s != "" {
		return s
	}
	return def
}

func strOf(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprint(v)
}

// ── statement output (قلم/مبلغ/نوع/توضیح) ──

type stmtRow struct {
	Label string
	Value any    // float64 or nil
	Kind  string // HEAD | ITEM | TOTAL
	Note  string
}

var stmtKindFa = map[string]string{"HEAD": "سرفصل", "ITEM": "قلم", "TOTAL": "جمع"}

func statementResult(rows []stmtRow, summary string) *Result {
	out := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		kind := stmtKindFa[r.Kind]
		if kind == "" {
			kind = stmtKindFa["ITEM"]
		}
		out = append(out, map[string]any{"label": r.Label, "value": r.Value, "kind": kind, "note": r.Note})
	}
	return &Result{
		Columns: []Column{
			{Key: "label", Title: "قلم"},
			{Key: "value", Title: "مبلغ (ریال)", Format: "MONEY"},
			{Key: "kind", Title: "نوع"},
			{Key: "note", Title: "توضیح"},
		},
		Rows: out, Total: len(out), Page: 1, Per: Per, TotalPages: 1, Summary: summary,
	}
}

// faEnum mirrors faEnum: unknown → «—» (never raw English).
func faEnum(m map[string]string, v any) string {
	if s, ok := m[strOf(v)]; ok {
		return s
	}
	return "—"
}

var (
	contractStatusFa = map[string]string{"DRAFT": "پیش‌نویس", "ACTIVE": "فعال", "SETTLED": "تسویه‌شده", "TERMINATED": "فسخ‌شده"}
	payrollStatusFa  = map[string]string{"DRAFT": "پیش‌نویس", "MID_TERM_PAID": "میان‌ترم پرداخت‌شده", "DEPT_HEAD_APPROVED": "تأییدشدهٔ مدیر گروه", "DEAN_APPROVED": "تأییدشدهٔ مدیر دانشکده", "FINAL_SETTLED": "تسویهٔ نهایی", "REJECTED": "ردشده"}
	legalStatusFa    = map[string]string{"OPEN": "در جریان", "IN_PROGRESS": "در دست پیگیری", "CLOSED": "مختومه", "SUSPENDED": "معلق"}
	vatSourceFa      = map[string]string{"INVOICE": "فاکتور فروش", "CONTRACT": "صورت‌حساب پیمانکار", "EXPENSE": "هزینهٔ شرکت"}
	ledgerTypeFa     = map[string]string{
		"TUITION_FIXED": "شهریهٔ ثابت", "TUITION_VARIABLE": "شهریهٔ متغیر",
		"TUITION_CHARGE": "شهریه (موتور یکپارچه)", "CHARGE": "شارژ دستی",
		"SUBJECT_ADDITIVE": "افزایش موضوعی", "SUBJECT_DEDUCTIVE": "کاهش موضوعی",
		"TUITION_ADJUST_DEC": "تعدیل کاهشی", "TUITION_ADJUST_INC": "تعدیل افزایشی",
		"TUITION_BATES": "تخفیف سما", "TUITION_BATES_FIXED": "تخفیف شهریهٔ ثابت",
		"TUITION_BATES_VARIABLE": "تخفیف شهریهٔ متغیر", "TUITION_BATES_AMOUNT": "تخفیف مبلغی",
		"DISCOUNT_FIXED": "تخفیف ثابت", "DISCOUNT_VARIABLE": "تخفیف متغیر",
		"SPONSORSHIP": "پوشش بنیاد", "PAYMENT": "پرداخت", "POS_PAYMENT": "پرداخت کارت‌خوان",
		"POS_REFUND": "برگشت کارت‌خوان", "LOAN": "وام", "CREDIT": "بستانکاری",
	}
)

// faDigitsStr mirrors faNum(String(x)) for term codes etc.
func faDigitsStr(s string) string { return jalali.FaDigits(s) }

// runFinanceReports dispatches the 32 wave-3 kinds; nil = not ours.
func (s *Service) runFinanceReports(ctx context.Context, kind string, f Filters) (*Result, error) {
	switch kind {
	case "total-payments", "student-payments", "term-payments", "accounting-voucher",
		"term-financial", "tuition-overview", "tuition-faculty-detail",
		"faculty-financial", "major-financial", "semester-financial",
		"semester-detail", "semester-major-detail":
		return s.runFinPayments(ctx, kind, f)
	case "sales-report", "income-statement", "costing-report", "budget-variance",
		"balance-sheet", "cash-flow", "contractor-report", "contractor-settlement",
		"insurance-report", "legal-report", "vat-report", "general-ledger",
		"daily-journal", "inventory-report", "company-expenses",
		"allocation-report", "revenue-hierarchy":
		return s.runFinStatements(ctx, kind, f)
	case "gl-trial-balance", "gl-balance-sheet", "gl-income-statement":
		return s.runFinGL(ctx, kind, f)
	}
	return nil, nil
}
