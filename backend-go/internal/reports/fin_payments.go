// ═══ r-finance.ts port — payments, vouchers, tuition aggregates, Sama forms ═══
package reports

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"backend-go/internal/fa"
	"backend-go/internal/finance"
)

var depositFa = map[string]string{
	"CASH": "نقدی", "ONLINE": "آنلاین", "CARD": "کارت‌خوان", "CHECK": "چک",
	"LOAN": "وام", "SPONSOR": "حامی مالی", "TRANSFER": "انتقال بانکی",
}
var txnFa = map[string]string{
	"PAYMENT": "پرداخت", "POS_PAYMENT": "پرداخت کارت‌خوان",
	"LOAN": "وام", "SPONSORSHIP": "حمایت مالی",
}

func (s *Service) runFinPayments(ctx context.Context, kind string, f Filters) (*Result, error) {
	switch kind {
	case "total-payments":
		return s.finTotalPayments(ctx, f)
	case "student-payments":
		return s.finStudentPayments(ctx, f)
	case "term-payments":
		return s.finTermPayments(ctx, f)
	case "accounting-voucher":
		return s.finAccountingVoucher(ctx, f)
	case "term-financial":
		return s.finTermFinancial(ctx, f)
	case "tuition-overview":
		return s.finTuitionOverview(ctx, f)
	case "tuition-faculty-detail":
		return s.finTuitionFacultyDetail(ctx, f)
	case "faculty-financial":
		return s.finQSumTa(ctx, f, true)
	case "major-financial":
		return s.finQSumTa(ctx, f, false)
	case "semester-detail":
		return s.finSemesterDetail(ctx, f)
	case "semester-major-detail":
		return s.finSemesterMajorDetail(ctx, f)
	case "semester-financial":
		return s.finSemesterFinancial(ctx, f)
	}
	return nil, nil
}

// termJoin / uniCond mirrors the shared fragments in r-finance.ts.
func termJoinSQL(q *qbuild, f Filters) string {
	if f.Term != "" {
		return `JOIN academic_terms t ON t.id = sl."termId" AND t."termCode" = ` + q.add(f.Term)
	}
	return `LEFT JOIN academic_terms t ON t.id = sl."termId"`
}

func uniCondSQL(q *qbuild, f Filters) string {
	p := q.add(f.UniversityID)
	return fmt.Sprintf(`(sl."universityId" = %s OR sl."universityId" IS NULL)`, p)
}

// ── ۱) گزارش کل پرداختی دانشجویان ──
func (s *Service) finTotalPayments(ctx context.Context, f Filters) (*Result, error) {
	cols := []Column{
		{Key: "code", Title: "شماره دانشجو"},
		{Key: "name", Title: "نام و نام خانوادگی"},
		{Key: "major", Title: "رشته"},
		{Key: "balance", Title: "مانده حساب", Format: "MONEY"},
		{Key: "paid", Title: "کل پرداختی", Format: "MONEY"},
		{Key: "unmapped", Title: "طبقه‌بندی‌نشده", Format: "MONEY"},
	}
	extras := resolveExtraColumns("total-payments", f.ExtraCols, cols)
	q := &qbuild{}
	from := `FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ` + extraOrgJoins(extras) + `
      ` + ledgerSumJoin(q, f.Term, f.UniversityID, true)
	conds := append(finStudentWhere(q, f), `sl."txnCount" > 0`)
	base := len(q.args)
	sel := `s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
      m.name AS major, d.title AS degree,
      (sl."charge" - sl."discount" - sl."paid")::bigint AS balance,
      sl."paid"::bigint AS paid,
      sl."unmapped"::bigint AS unmapped` + extraSelectSuffix(extras)
	r, err := s.pagedFin(ctx, append(cols, extraColumnDefs(extras)...), sel, from, conds, "", `ORDER BY paid DESC, s."studentCode"`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	applyExtraLabels(r.Rows, extras)
	agg, err := s.scalarFin(ctx, `SELECT COALESCE(SUM(x.paid), 0)::bigint AS paid FROM (
        SELECT sl."paid"::bigint AS paid `+from+` WHERE `+strings.Join(conds, " AND ")+`) x`, q.args[:base])
	if err != nil {
		return nil, err
	}
	termNote := " — همهٔ نیمسال‌ها"
	if f.Term != "" {
		termNote = " — نیمسال " + f.Term
	}
	r.Summary = fmt.Sprintf("%s دانشجو — جمع پرداختی: %s ریال%s%s",
		faAmount(float64(r.Total)), faAmount(numOf(agg["paid"])), termNote, pagedNote(r))
	return r, nil
}

// ── ۲) گزارش پرداختی دانشجویان (تفصیلی) ──
func (s *Service) finStudentPayments(ctx context.Context, f Filters) (*Result, error) {
	cols := []Column{
		{Key: "code", Title: "شماره دانشجو"},
		{Key: "name", Title: "نام و نام خانوادگی"},
		{Key: "major", Title: "رشته"},
		{Key: "paytype", Title: "نوع پرداخت"},
		{Key: "paydate", Title: "تاریخ", Format: "DATE"},
		{Key: "receipt", Title: "شماره فیش"},
		{Key: "account", Title: "شماره حساب"},
		{Key: "track", Title: "شماره پیگیری"},
		{Key: "bank", Title: "بانک"},
		{Key: "amount", Title: "مبلغ", Format: "MONEY"},
	}
	extras := resolveExtraColumns("student-payments", f.ExtraCols, cols)
	q := &qbuild{}
	// Build FROM first (termJoin param), then conds — count args stay a prefix.
	fromHead := `FROM student_ledger sl
      JOIN students s ON s.id = sl."studentId"
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ` + extraOrgJoins(extras) + `
      `
	from := fromHead + termJoinSQL(q, f)
	conds := append(finStudentWhere(q, f), paidCond, uniCondSQL(q, f))
	if f.Q != "" {
		like := "%" + fa.EscapeLikeChars(f.Q) + "%"
		p := q.add(like)
		nameCond := fullNameCond(q, f.Q)
		if nameCond == "" {
			nameCond = "1 = 0"
		}
		conds = append(conds, fmt.Sprintf(`(s."studentCode" ILIKE %s ESCAPE '\' OR %s OR sl."receiptNo" ILIKE %s ESCAPE '\')`, p, nameCond, p))
	}
	base := len(q.args)
	sel := `s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
      m.name AS major,
      COALESCE(sl."depositType", sl."transactionType") AS paytype,
      COALESCE(sl."depositDate", sl."createdAt") AS paydate,
      sl."receiptNo" AS receipt, sl."accountNo" AS account,
      sl."referenceId"::text AS track, sl."bankName" AS bank,
      sl.amount AS amount` + extraSelectSuffix(extras)
	r, err := s.pagedFin(ctx, append(cols, extraColumnDefs(extras)...), sel, from, conds, "",
		`ORDER BY COALESCE(sl."depositDate", sl."createdAt") DESC, sl.id DESC`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	for _, x := range r.Rows {
		k := strOf(x["paytype"])
		if v, ok := depositFa[k]; ok {
			x["paytype"] = v
		} else if v, ok := txnFa[k]; ok {
			x["paytype"] = v
		} else if k == "" {
			x["paytype"] = "—"
		}
	}
	applyExtraLabels(r.Rows, extras)
	agg, err := s.scalarFin(ctx, `SELECT COALESCE(SUM(sl.amount), 0)::bigint AS amount `+from+
		` WHERE `+strings.Join(conds, " AND "), q.args[:base])
	if err != nil {
		return nil, err
	}
	r.Summary = fmt.Sprintf("%s فیش پرداخت — جمع کل: %s ریال%s",
		faAmount(float64(r.Total)), faAmount(numOf(agg["amount"])), pagedNote(r))
	return r, nil
}

func unitsSubquery(q *qbuild, f Filters) string {
	cond := ""
	if f.Term != "" {
		cond = `AND en."offeringId" IN (SELECT co.id FROM course_offerings co WHERE co."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ` + q.add(f.Term) + ` LIMIT 1))`
	}
	return `(SELECT COUNT(*)::int FROM enrollments en WHERE en."studentId" = s.id ` + cond + `)`
}

func ledgerTermJoin(q *qbuild, f Filters) string {
	join := `LEFT JOIN student_ledger sl ON sl."studentId" = s.id`
	if f.Term != "" {
		join += ` AND sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ` + q.add(f.Term) + ` LIMIT 1)`
	}
	return join
}

// ── ۳) گزارش مبلغ پرداختی نیمسال ──
func (s *Service) finTermPayments(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	from := `FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      ` + ledgerTermJoin(q, f)
	conds := append(finStudentWhere(q, f), uniCondSQL(q, f))
	base := len(q.args)
	units := unitsSubquery(q, f)
	sum := func(cond string) string {
		return `COALESCE(SUM(sl.amount) FILTER (WHERE ` + cond + `), 0)`
	}
	sel := `s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
      m.name AS major, ` + units + ` AS units,
      ` + sum(paidCond) + `::bigint AS paid,
      ` + sum(chargeCond) + `::bigint AS tuition,
      ` + sum(discCond) + `::bigint AS discount,
      (` + sum(chargeCond) + ` - ` + sum(discCond) + ` - ` + sum(paidCond) + `)::bigint AS balance`
	cols := []Column{
		{Key: "code", Title: "شماره دانشجو"},
		{Key: "name", Title: "نام و نام خانوادگی"},
		{Key: "major", Title: "رشته"},
		{Key: "units", Title: "واحد", Format: "NUMBER"},
		{Key: "paid", Title: "پرداختی", Format: "MONEY"},
		{Key: "tuition", Title: "شهریه", Format: "MONEY"},
		{Key: "discount", Title: "تخفیف/معافیت", Format: "MONEY"},
		{Key: "balance", Title: "مانده", Format: "MONEY"},
	}
	r, err := s.pagedFin(ctx, cols, sel, from, conds,
		`s.id, s."studentCode", u."firstName", u."lastName", m.name`,
		`ORDER BY s."studentCode"`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	termNote := ""
	if f.Term != "" {
		termNote = " — نیمسال " + f.Term
	}
	r.Summary = fmt.Sprintf("%s دانشجو%s (پرداختی / شهریه / تخفیف / مانده)%s",
		faAmount(float64(r.Total)), termNote, pagedNote(r))
	return r, nil
}

// ── ۴) سند حسابداری ──
func (s *Service) finAccountingVoucher(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	from := `FROM student_ledger sl
      JOIN students s ON s.id = sl."studentId"
      LEFT JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      ` + termJoinSQL(q, f)
	conds := append(finStudentWhere(q, f), uniCondSQL(q, f))
	if f.VoucherNo != "" {
		like := "%" + fa.EscapeLikeChars(f.VoucherNo) + "%"
		conds = append(conds, fmt.Sprintf(`sl."voucherNo" ILIKE %s ESCAPE '\'`, q.add(like)))
	}
	base := len(q.args)
	sum := func(cond string) string { return `COALESCE(SUM(sl.amount) FILTER (WHERE ` + cond + `), 0)` }
	sel := `COALESCE(sl."voucherNo", '—') AS voucher,
      MIN(sl."description") AS descr,
      COALESCE(MAX(sl."depositDate"), MAX(sl."createdAt")) AS vdate,
      ` + sum(chargeCond) + `::bigint AS debit,
      ` + sum(creditCond) + `::bigint AS credit,
      ` + sum(unmappedCond) + `::bigint AS other,
      COUNT(sl.id)::int AS lines`
	cols := []Column{
		{Key: "voucher", Title: "شماره سند"},
		{Key: "descr", Title: "شرح سند"},
		{Key: "vdate", Title: "تاریخ", Format: "DATE"},
		{Key: "debit", Title: "مبلغ جزء بدهکار", Format: "MONEY"},
		{Key: "credit", Title: "مبلغ جزء بستانکار", Format: "MONEY"},
		{Key: "other", Title: "طبقه‌بندی‌نشده", Format: "MONEY"},
		{Key: "lines", Title: "تعداد ردیف", Format: "NUMBER"},
	}
	r, err := s.pagedFin(ctx, cols, sel, from, conds, `COALESCE(sl."voucherNo", '—')`,
		`ORDER BY COALESCE(MAX(sl."depositDate"), MAX(sl."createdAt")) DESC NULLS LAST, COALESCE(sl."voucherNo", '—')`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	agg, err := s.scalarFin(ctx, `SELECT COALESCE(SUM(x.debit), 0)::bigint AS debit,
             COALESCE(SUM(x.credit), 0)::bigint AS credit,
             COALESCE(SUM(x.other), 0)::bigint AS other
      FROM (SELECT `+sum(chargeCond)+` AS debit, `+sum(creditCond)+` AS credit, `+sum(unmappedCond)+` AS other
        `+from+` WHERE `+strings.Join(conds, " AND ")+`
        GROUP BY COALESCE(sl."voucherNo", '—')) x`, q.args[:base])
	if err != nil {
		return nil, err
	}
	debit, credit, other := numOf(agg["debit"]), numOf(agg["credit"]), numOf(agg["other"])
	for _, x := range r.Rows {
		if strOf(x["voucher"]) == "—" {
			x["voucher"] = "بدون شماره سند"
		}
	}
	r.Summary = fmt.Sprintf("%s سند — جمع بدهکار %s / جمع بستانکار %s · اختلاف (ماندهٔ دفتری) %s ریال",
		faAmount(float64(r.Total)), faAmount(debit), faAmount(credit), faAmount(debit-credit))
	if other != 0 {
		r.Summary += fmt.Sprintf(" · طبقه‌بندی‌نشده %s ریال", faAmount(other))
	}
	r.Summary += " · منبع: دفتر دانشجو (جدولِ سندِ دوطرفه در schema نیست)" + pagedNote(r)
	return r, nil
}

// ── ۵) گزارش مالی نیمسال (تجمیعی) ──
func (s *Service) finTermFinancial(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	join := `LEFT JOIN academic_terms t ON t.id = sl."termId"`
	if f.Term != "" {
		join = `JOIN academic_terms t ON t.id = sl."termId" AND t."termCode" = ` + q.add(f.Term)
	}
	from := `FROM student_ledger sl
      JOIN students s ON s.id = sl."studentId"
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      ` + join
	conds := append(finStudentWhere(q, f), uniCondSQL(q, f))
	base := len(q.args)
	chargeSum := `COALESCE(SUM(sl.amount) FILTER (WHERE ` + chargeCond + `), 0)`
	discSum := `LEAST(COALESCE(SUM(sl.amount) FILTER (WHERE ` + discCond + `), 0), ` + chargeSum + `)`
	paidSum := `COALESCE(SUM(sl.amount) FILTER (WHERE ` + paidCond + `), 0)`
	sel := `COALESCE(t."termCode", '—') AS term, s."studentCode" AS code,
      u."firstName" || ' ' || u."lastName" AS name, m.name AS major,
      ` + discSum + `::bigint AS discount,
      ` + paidSum + `::bigint AS paid,
      ` + chargeSum + `::bigint AS charge,
      (` + chargeSum + ` - ` + discSum + ` - ` + paidSum + `)::bigint AS balance`
	cols := []Column{
		{Key: "term", Title: "ترم"},
		{Key: "code", Title: "شماره دانشجو"},
		{Key: "name", Title: "نام و نام خانوادگی"},
		{Key: "major", Title: "رشته"},
		{Key: "discount", Title: "تخفیفات", Format: "MONEY"},
		{Key: "paid", Title: "پرداختی", Format: "MONEY"},
		{Key: "charge", Title: "شهریه", Format: "MONEY"},
		{Key: "balance", Title: "مانده", Format: "MONEY"},
	}
	r, err := s.pagedFin(ctx, cols, sel, from, conds,
		`t."termCode", s.id, s."studentCode", u."firstName", u."lastName", m.name`,
		`ORDER BY COALESCE(t."termCode", '—') DESC, s."studentCode"`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	termNote := " — همهٔ ترم‌ها"
	if f.Term != "" {
		termNote = " — نیمسال " + f.Term
	}
	r.Summary = fmt.Sprintf("%s ردیف مالی%s%s", faAmount(float64(r.Total)), termNote, pagedNote(r))
	return r, nil
}

// ── بدنهٔ مشترک گزارش‌های مدیریتی شهریه (finBody) ──
func finBodyCols(f Filters) string {
	sum := func(types []string) string {
		return `COALESCE(SUM(sl.amount) FILTER (WHERE ` + inTypes(types) + `), 0)::bigint`
	}
	fixed := sum([]string{"TUITION_FIXED", "TUITION_CHARGE", "CHARGE"})
	variable := sum([]string{"TUITION_VARIABLE", "SUBJECT_ADDITIVE"})
	adjDec := sum([]string{"TUITION_ADJUST_DEC"})
	discMisc := sum([]string{"DISCOUNT_FIXED", "DISCOUNT_VARIABLE", "SUBJECT_DEDUCTIVE", "TUITION_ADJUST_INC"})
	discPay := sum([]string{"TUITION_BATES", "TUITION_BATES_FIXED", "TUITION_BATES_VARIABLE", "TUITION_BATES_AMOUNT"})
	advance := sum([]string{"LOAN"})
	paid := sum([]string{"PAYMENT", "POS_PAYMENT", "SPONSORSHIP", "CREDIT"})
	refund := sum([]string{"POS_REFUND"})
	unmapped := `COALESCE(SUM(sl.amount) FILTER (WHERE ` + unmappedCond + `), 0)::bigint`
	charge := `(` + fixed + ` + ` + variable + ` + ` + adjDec + ` + ` + refund + `)`
	disc := `(` + discMisc + ` + ` + discPay + `)`
	balance := `(` + charge + ` - ` + disc + ` - ` + paid + ` - ` + advance + `)`
	return fixed + ` AS fixed, ` + variable + ` AS variable, ` + adjDec + ` AS adjdec,
        ` + discMisc + ` AS discmisc, ` + discPay + ` AS discpay, ` + disc + `::bigint AS disctotal,
        ` + advance + ` AS advanceamt,
        ` + charge + `::bigint AS charge, ` + paid + ` AS paid,
        ` + unmapped + ` AS unmapped,
        ` + balance + `::bigint AS balance,
        GREATEST(` + balance + `, 0)::bigint AS debtor,
        GREATEST(-(` + balance + `), 0)::bigint AS creditor`
}

func finCols(f Filters, extra []Column) []Column {
	paidTitle := "پرداختی همهٔ نیمسال‌ها"
	if f.Term != "" {
		paidTitle = "پرداختی این نیمسال"
	}
	return append(extra,
		Column{Key: "fixed", Title: "شهریه ثابت", Format: "MONEY"},
		Column{Key: "variable", Title: "شهریه متغیر", Format: "MONEY"},
		Column{Key: "discmisc", Title: "تخفیفات متفرقه", Format: "MONEY"},
		Column{Key: "discpay", Title: "تخفیفات پرداختی‌ها", Format: "MONEY"},
		Column{Key: "disctotal", Title: "جمع تخفیفات", Format: "MONEY"},
		Column{Key: "advanceamt", Title: "مبالغ مساعده", Format: "MONEY"},
		Column{Key: "charge", Title: "جمع بدهکار", Format: "MONEY"},
		Column{Key: "paid", Title: paidTitle, Format: "MONEY"},
		Column{Key: "unmapped", Title: "طبقه‌بندی‌نشده", Format: "MONEY"},
		Column{Key: "debtor", Title: "بدهکار", Format: "MONEY"},
		Column{Key: "creditor", Title: "بستانکار", Format: "MONEY"},
		Column{Key: "balance", Title: "مانده کل", Format: "MONEY"},
	)
}

// ── ۶) مدیریت کلان وضعیت شهریه ──
func (s *Service) finTuitionOverview(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	from := `FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN faculties fc ON fc.id = m."facultyId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ` + ledgerTermJoin(q, f)
	conds := append(finStudentWhere(q, f), uniCondSQL(q, f))
	base := len(q.args)
	sel := `s."studentCode" AS code, fc.name AS faculty, d.title AS degree,
      s."entryYear" AS y, ` + unitsSubquery(q, f) + ` AS units, ` + finBodyCols(f)
	cols := finCols(f, []Column{
		{Key: "code", Title: "کد دانشجو"},
		{Key: "faculty", Title: "دانشکده"},
		{Key: "degree", Title: "مقطع"},
		{Key: "y", Title: "سال ورودی", Format: "YEAR"},
		{Key: "units", Title: "تعداد واحد ثبت‌شده", Format: "NUMBER"},
	})
	r, err := s.pagedFin(ctx, cols, sel, from, conds,
		`s.id, s."studentCode", fc.name, d.title, s."entryYear"`,
		`ORDER BY fc.name NULLS LAST, s."entryYear", s."studentCode"`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	termNote := " — همهٔ ترم‌ها"
	if f.Term != "" {
		termNote = " — نیمسال " + f.Term
	}
	r.Summary = fmt.Sprintf("%s دانشجو%s%s", faAmount(float64(r.Total)), termNote, pagedNote(r))
	return r, nil
}

// ── ۷) تفصیلی مالی (دانشکده × مقطع) ──
func (s *Service) finTuitionFacultyDetail(ctx context.Context, f Filters) (*Result, error) {
	q := &qbuild{}
	from := `FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN faculties fc ON fc.id = m."facultyId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ` + ledgerTermJoin(q, f)
	conds := append(finStudentWhere(q, f), uniCondSQL(q, f))
	base := len(q.args)
	sel := `COALESCE(fc.name, '—') AS faculty, COALESCE(d.title, '—') AS degree,
      COUNT(DISTINCT s.id)::int AS students, ` + finBodyCols(f)
	cols := finCols(f, []Column{
		{Key: "faculty", Title: "دانشکده"},
		{Key: "degree", Title: "مقطع"},
		{Key: "students", Title: "تعداد دانشجو", Format: "NUMBER"},
	})
	r, err := s.pagedFin(ctx, cols, sel, from, conds, `fc.name, d.title`,
		`ORDER BY COALESCE(fc.name, '—'), COALESCE(d.title, '—')`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	termNote := ""
	if f.Term != "" {
		termNote = " — نیمسال " + f.Term
	}
	r.Summary = fmt.Sprintf("%s ردیف (دانشکده × مقطع)%s%s", faAmount(float64(r.Total)), termNote, pagedNote(r))
	return r, nil
}

// ── فرم qSumTa: faculty-financial / major-financial ──

func samaColumns(facultyMode bool) []Column {
	cols := []Column{{Key: "code", Title: "کد"}}
	if facultyMode {
		cols = append(cols, Column{Key: "faculty", Title: "دانشکده"})
	} else {
		cols = append(cols, Column{Key: "major", Title: "رشته"})
	}
	return append(cols,
		Column{Key: "entry", Title: "ورودی", Format: "YEAR"},
		Column{Key: "students", Title: "تعداد دانشجو", Format: "NUMBER"},
		Column{Key: "variable", Title: "شهریه متغیر", Format: "AMOUNT", Pair: "p1", Line: "top"},
		Column{Key: "fixed", Title: "شهریه ثابت", Format: "AMOUNT", Pair: "p1", Line: "bottom"},
		Column{Key: "discVar", Title: "تخفیفات متغیر", Format: "AMOUNT", Pair: "p2", Line: "top"},
		Column{Key: "discFixed", Title: "تخفیفات ثابت", Format: "AMOUNT", Pair: "p2", Line: "bottom"},
		Column{Key: "discAmount", Title: "تخفیفات مبلغی", Format: "AMOUNT", Pair: "p3", Line: "top"},
		Column{Key: "paid", Title: "پرداختی‌ها", Format: "AMOUNT", Pair: "p3", Line: "bottom"},
		Column{Key: "loan", Title: "مساعده", Format: "AMOUNT", Pair: "p4", Line: "top"},
		Column{Key: "subject", Title: "مبالغ موضوعی", Format: "AMOUNT", Pair: "p4", Line: "bottom"},
		Column{Key: "debit", Title: "جمع بدهکار", Format: "AMOUNT", Pair: "p5", Line: "top"},
		Column{Key: "credit", Title: "جمع بستانکار", Format: "AMOUNT", Pair: "p5", Line: "bottom"},
		Column{Key: "debtBalance", Title: "مانده بدهکار", Format: "AMOUNT"},
		Column{Key: "creditBalance", Title: "مانده بستانکار", Format: "AMOUNT"},
	)
}

type qSumGroup struct {
	facultyCode, majorCode             float64
	faculty, major, entry              string
	students, variable, fixed          float64
	discVar, discFixed, discAmount     float64
	paid, loan, subject, debit, credit float64
	debtBalance, creditBalance         float64
}

func (g *qSumGroup) recompute() {
	g.debit = g.fixed + g.variable
	g.credit = g.discVar + g.discFixed + g.discAmount + g.paid + g.loan
	g.debtBalance = maxF(g.debit-g.credit-g.subject, 0)
	g.creditBalance = maxF(g.credit+g.subject-g.debit, 0)
}

func maxF(a, b float64) float64 {
	if a > b {
		return a
	}
	return b
}

func (s *Service) finQSumTa(ctx context.Context, f Filters, facultyMode bool) (*Result, error) {
	cols := samaColumns(facultyMode)
	if f.Term == "" || f.UniversityID == 0 {
		summary := "برای اینreports ابتدا یک نیمسال را در فیلتر‌ها انتخاب کنید."
		if f.UniversityID == 0 {
			summary = "دانشگاه فعال مشخص نیست؛ ابتدا دانشگاه خود را انتخاب کنید."
		}
		return &Result{Columns: cols, Rows: []map[string]any{}, Total: 0, Page: 1, Per: Per, TotalPages: 1, Summary: summary}, nil
	}
	rows, err := s.queryFin(ctx, `
    WITH me AS (
      SELECT "facultyCode", "majorCode", "entryCode", stno
      FROM legacy_moshgel_enrollments
      WHERE "termCode" = $1
    ), fin AS (
      SELECT s."studentCode" AS stno,
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" = 'TUITION_VARIABLE'), 0) AS variable,
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('TUITION_FIXED', 'TUITION_CHARGE')), 0) AS fixed,
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('DISCOUNT_VARIABLE', 'TUITION_BATES_VARIABLE')), 0) AS "discVar",
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('DISCOUNT_FIXED', 'TUITION_BATES_FIXED')), 0) AS "discFixed",
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('TUITION_BATES', 'TUITION_BATES_AMOUNT', 'TUITION_ADJUST_INC')), 0) AS "discAmount",
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('PAYMENT', 'POS_PAYMENT', 'SPONSORSHIP', 'CREDIT')), 0) AS paid,
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" = 'LOAN'), 0) AS loan,
        (
          COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('TUITION_ADJUST_INC', 'SUBJECT_ADDITIVE')), 0)
          - COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('TUITION_ADJUST_DEC', 'SUBJECT_DEDUCTIVE')), 0)
        ) AS subject
      FROM student_ledger sl
      JOIN students s ON s.id = sl."studentId" AND s."universityId" = $2
      WHERE sl."universityId" = $2
        AND sl."termId" = (SELECT id FROM academic_terms
          WHERE "termCode" = $1 AND "universityId" = $2
          ORDER BY id DESC LIMIT 1)
      GROUP BY s."studentCode"
    )
    SELECT me."facultyCode" AS "facultyCode", COALESCE(fc.title, 'نامشخص') AS faculty,
      me."majorCode" AS "majorCode", COALESCE(mj.title, 'نامشخص') AS major,
      me."entryCode" AS entry, COUNT(*)::int AS students,
      COALESCE(SUM(fin.variable), 0)::bigint AS variable,
      COALESCE(SUM(fin.fixed), 0)::bigint AS fixed,
      COALESCE(SUM(fin."discVar"), 0)::bigint AS "discVar",
      COALESCE(SUM(fin."discFixed"), 0)::bigint AS "discFixed",
      COALESCE(SUM(fin."discAmount"), 0)::bigint AS "discAmount",
      COALESCE(SUM(fin.paid), 0)::bigint AS paid,
      COALESCE(SUM(fin.loan), 0)::bigint AS loan,
      COALESCE(SUM(fin.subject), 0)::bigint AS subject
    FROM me
    LEFT JOIN fin ON fin.stno = me.stno
    LEFT JOIN legacy_sama_faculties fc ON fc.code = me."facultyCode"
    LEFT JOIN legacy_sama_majors mj ON mj.code = me."majorCode"
    GROUP BY me."facultyCode", fc.title, me."majorCode", mj.title, me."entryCode"
    ORDER BY me."facultyCode", me."majorCode", me."entryCode"`, f.Term, f.UniversityID)
	if err != nil {
		return nil, err
	}
	groups := make([]qSumGroup, 0, len(rows))
	for _, g := range rows {
		grp := qSumGroup{
			facultyCode: numOf(g["facultyCode"]), faculty: strOrDef(g["faculty"], "نامشخص"),
			majorCode: numOf(g["majorCode"]), major: strOrDef(g["major"], "نامشخص"),
			entry: strOf(g["entry"]), students: numOf(g["students"]),
			variable: numOf(g["variable"]), fixed: numOf(g["fixed"]),
			discVar: numOf(g["discVar"]), discFixed: numOf(g["discFixed"]),
			discAmount: numOf(g["discAmount"]), paid: numOf(g["paid"]),
			loan: numOf(g["loan"]), subject: numOf(g["subject"]),
		}
		grp.recompute()
		groups = append(groups, grp)
	}
	total := qSumGroup{}
	for _, g := range groups {
		total.students += g.students
		total.variable += g.variable
		total.fixed += g.fixed
		total.discVar += g.discVar
		total.discFixed += g.discFixed
		total.discAmount += g.discAmount
		total.paid += g.paid
		total.loan += g.loan
		total.subject += g.subject
		total.debit += g.debit
		total.credit += g.credit
		total.debtBalance += g.debtBalance
		total.creditBalance += g.creditBalance
	}
	total.debtBalance = maxF(total.debit-total.credit-total.subject, 0)
	total.creditBalance = maxF(total.credit+total.subject-total.debit, 0)

	rowGroups := groups
	if facultyMode {
		rowGroups = aggregateQSumFaculty(groups)
	}
	out := make([]map[string]any, 0, len(rowGroups))
	for _, g := range rowGroups {
		out = append(out, qSumRow(g, facultyMode))
	}
	totals := qSumRow(total, facultyMode)
	totals["code"] = ""
	totals["entry"] = ""
	label := "جمع نیمسال " + faDigitsStr(f.Term)
	if facultyMode {
		totals["faculty"] = label
	} else {
		totals["major"] = label
	}
	per := len(out)
	if per == 0 {
		per = 1
	}
	scope := "دانشکده × رشته × نیمسال ورود"
	if facultyMode {
		scope = "دانشکده × ترم ورود"
	}
	r := &Result{Columns: cols, Rows: out, Total: len(rowGroups), Page: 1, Per: per, TotalPages: 1, Totals: totals}
	r.Summary = fmt.Sprintf("%s ردیف (%s) — نیمسال %s · تعداد دانشجو %s · جمع بدهکار %s · جمع بستانکار %s · مانده بدهکار %s · مانده بستانکار %s%s",
		faAmount(float64(len(rowGroups))), scope, faDigitsStr(f.Term),
		faAmount(total.students), faAmount(total.debit), faAmount(total.credit),
		faAmount(total.debtBalance), faAmount(total.creditBalance), pagedNote(r))
	return r, nil
}

func aggregateQSumFaculty(groups []qSumGroup) []qSumGroup {
	order := []string{}
	byKey := map[string]*qSumGroup{}
	for _, g := range groups {
		key := fmt.Sprintf("%v\x00%s", g.facultyCode, g.entry)
		acc, ok := byKey[key]
		if !ok {
			cp := g
			cp.major, cp.majorCode = "", 0
			byKey[key] = &cp
			order = append(order, key)
			continue
		}
		acc.students += g.students
		acc.variable += g.variable
		acc.fixed += g.fixed
		acc.discVar += g.discVar
		acc.discFixed += g.discFixed
		acc.discAmount += g.discAmount
		acc.paid += g.paid
		acc.loan += g.loan
		acc.subject += g.subject
		acc.debit += g.debit
		acc.credit += g.credit
	}
	out := make([]qSumGroup, 0, len(order))
	for _, k := range order {
		acc := byKey[k]
		acc.debtBalance = maxF(acc.debit-acc.credit-acc.subject, 0)
		acc.creditBalance = maxF(acc.credit+acc.subject-acc.debit, 0)
		out = append(out, *acc)
	}
	return out
}

func qSumRow(g qSumGroup, facultyMode bool) map[string]any {
	row := map[string]any{
		"entry": g.entry, "students": g.students,
		"variable": g.variable, "fixed": g.fixed, "discVar": g.discVar,
		"discFixed": g.discFixed, "discAmount": g.discAmount, "paid": g.paid,
		"loan": g.loan, "subject": g.subject, "debit": g.debit, "credit": g.credit,
		"debtBalance": g.debtBalance, "creditBalance": g.creditBalance,
	}
	if facultyMode {
		row["code"] = strconv.FormatInt(int64(g.facultyCode), 10)
		row["faculty"] = g.faculty
	} else {
		row["code"] = strconv.FormatInt(int64(g.majorCode), 10)
		row["major"] = g.major
	}
	return row
}

// ── ۱۰) گزارش تفصیلی مالی دانشجویان در نیمسال (fqTrDaTe2) ──

var (
	canonFacultyRes = []struct {
		re    *regexp.Regexp
		label string
	}{
		{regexp.MustCompile(`کشاورز|کشاورزي`), "کشاورزی ومنابع طبیعی"},
		{regexp.MustCompile(`مهندس`), "فنی و مهندسی"},
		{regexp.MustCompile(`اقتصاد|انساني`), "اقتصاد و علوم انسانی"},
		{regexp.MustCompile(`شمس`), "شمس تبریزی خوی"},
		{regexp.MustCompile(`مهارت`), "مهارت آموزی"},
		{regexp.MustCompile(`زرینه`), "زرینه خوی"},
	}
)

func canonFaculty(v string) string {
	for _, c := range canonFacultyRes {
		if c.re.MatchString(v) {
			return c.label
		}
	}
	return "نامشخص"
}

func canonDegree(v string) string {
	n := strings.NewReplacer("ي", "ی", "ئ", "ی").Replace(v)
	if n == "" || n == "—" {
		return "نامشخص"
	}
	switch {
	case regexp.MustCompile(`دکتر|حرفه`).MatchString(n):
		return "دکتری حرفه ای"
	case strings.Contains(n, "ارشد"):
		return "کارشناسی ارشد"
	case regexp.MustCompile(`ناپیوسته|ناپيوسته`).MatchString(n):
		if regexp.MustCompile(`کاردانی|کارداني`).MatchString(n) {
			return "کاردانی ناپیوسته"
		}
		return "کارشناسی ناپیوسته"
	case regexp.MustCompile(`کاردانی|کارداني`).MatchString(n):
		return "کاردانی پیوسته"
	}
	return "کارشناسی"
}

func (s *Service) finSemesterDetail(ctx context.Context, f Filters) (*Result, error) {
	cols := []Column{
		{Key: "n", Title: "کد"},
		{Key: "faculty", Title: "دانشکده"},
		{Key: "degree", Title: "مقطع"},
		{Key: "students", Title: "تعداد دانشجو", Format: "NUMBER"},
		{Key: "creditOpen", Title: "طلب دانشجو", Format: "MONEY"},
		{Key: "debitOpen", Title: "بدهی دانشجو", Format: "MONEY"},
		{Key: "carry", Title: "نقل از ترم قبل", Format: "MONEY"},
		{Key: "fixed", Title: "شهریه ثبت جاری", Format: "MONEY"},
		{Key: "variable", Title: "شهریه متغیر جاری", Format: "MONEY"},
		{Key: "discount", Title: "تخفیفات جاری", Format: "MONEY"},
		{Key: "termAmount", Title: "مبالغ نیمسال", Format: "MONEY"},
		{Key: "paid", Title: "دریافت جاری در ترم", Format: "MONEY"},
		{Key: "debtBalance", Title: "مانده بدهی", Format: "MONEY"},
		{Key: "creditBalance", Title: "مانده طلب دانشجو", Format: "MONEY"},
	}
	if f.Term == "" || f.UniversityID == 0 {
		summary := "برای این گزارش ابتدا یک نیمسال را در فیلتر‌ها انتخاب کنید."
		if f.UniversityID == 0 {
			summary = "دانشگاه فعال مشخص نیست؛ ابتدا دانشگاه خود را انتخاب کنید."
		}
		return &Result{Columns: cols, Rows: []map[string]any{}, Total: 0, Page: 1, Per: Per, TotalPages: 1, Summary: summary}, nil
	}
	termNum, _ := strconv.ParseInt(fa.ToEnDigits(f.Term), 10, 64)
	q := &qbuild{}
	// Params in FROM (led subquery) come first; studentWhere after.
	uniP := q.add(f.UniversityID)
	termP := q.add(f.Term)
	termNumP := q.add(termNum)
	termID := `(SELECT id FROM academic_terms WHERE "termCode" = ` + termP + ` AND "universityId" = ` + uniP + ` ORDER BY id DESC LIMIT 1)`
	priorTermIDs := `(SELECT id FROM academic_terms WHERE "universityId" = ` + uniP + `
        AND "termCode" ~ '^[0-9]+$' AND "termCode"::int < ` + termNumP + `)`
	led := `LEFT JOIN (
      SELECT per."studentId",
        COUNT(*) FILTER (WHERE per."termId" = ` + termID + `)::int AS "termRows",
        COALESCE(SUM(per."fixed") FILTER (WHERE per."termId" = ` + termID + `), 0)::bigint AS "fixed",
        COALESCE(SUM(per."variable") FILTER (WHERE per."termId" = ` + termID + `), 0)::bigint AS "variable",
        COALESCE(SUM(per."discount") FILTER (WHERE per."termId" = ` + termID + `), 0)::bigint AS "discount",
        COALESCE(SUM(per."charge") FILTER (WHERE per."termId" = ` + termID + `), 0)::bigint AS "termCharge",
        COALESCE(SUM(per."paid") FILTER (WHERE per."termId" = ` + termID + `), 0)::bigint AS "paid",
        COALESCE(SUM(per."charge" - per."credit") FILTER (WHERE per."termId" IN ` + priorTermIDs + `), 0)::bigint AS "opening"
      FROM (
        SELECT sl2."studentId", sl2."termId",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", finance.DebtLedgerTypes) + `), 0) AS "charge",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", finance.CreditLedgerTypes) + `), 0) AS "credit",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", []string{"TUITION_FIXED", "TUITION_CHARGE"}) + `), 0) AS "fixed",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", []string{"TUITION_VARIABLE", "SUBJECT_ADDITIVE"}) + `), 0) AS "variable",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", finance.DiscountLedgerTypes) + `), 0) AS "discount",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ` + typesIn("sl2", finance.PaidLedgerTypes) + `), 0) AS "paid"
        FROM student_ledger sl2
        WHERE sl2."universityId" = ` + uniP + `
        GROUP BY sl2."studentId", sl2."termId"
      ) per
      GROUP BY per."studentId"
    ) led ON led."studentId" = s.id`
	from := `FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN faculties fc ON fc.id = m."facultyId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ` + led
	conds := append(finStudentWhere(q, f), `led."termRows" > 0`)
	base := len(q.args)
	closing := `(led."opening" + led."termCharge" - led."discount" - led."paid")`
	aggCols := `COUNT(*)::int AS students,
      COALESCE(SUM(GREATEST(led."opening", 0)), 0)::bigint AS "debitOpen",
      COALESCE(SUM(GREATEST(-led."opening", 0)), 0)::bigint AS "creditOpen",
      COALESCE(SUM(led."opening"), 0)::bigint AS "carry",
      COALESCE(SUM(led."fixed"), 0)::bigint AS "fixed",
      COALESCE(SUM(led."variable"), 0)::bigint AS "variable",
      COALESCE(SUM(led."discount"), 0)::bigint AS "discount",
      COALESCE(SUM(led."termCharge" - led."discount"), 0)::bigint AS "termAmount",
      COALESCE(SUM(led."paid"), 0)::bigint AS "paid",
      COALESCE(SUM(GREATEST(` + closing + `, 0)), 0)::bigint AS "debtBalance",
      COALESCE(SUM(GREATEST(-(` + closing + `), 0)), 0)::bigint AS "creditBalance"`
	sel := `COALESCE(fc.name, 'نامشخص') AS faculty, COALESCE(d.title, 'نامشخص') AS degree, ` + aggCols
	r, err := s.pagedFin(ctx, cols, sel, from, conds, `fc.id, fc.name, d.id, d.title`,
		`ORDER BY fc.id NULLS FIRST, d.id NULLS FIRST`, q, base, f.Page)
	if err != nil {
		return nil, err
	}
	for i, row := range r.Rows {
		row["n"] = (r.Page-1)*r.Per + i + 1
	}
	legacyRows, err := s.queryFin(ctx, `SELECT faculty, degree, "studentCount" FROM legacy_semester_counts`)
	if err != nil {
		return nil, err
	}
	legacyCount := map[string]float64{}
	for _, x := range legacyRows {
		legacyCount[strOf(x["faculty"])+"|"+strOf(x["degree"])] = numOf(x["studentCount"])
	}
	order := []string{}
	merged := map[string]map[string]any{}
	for _, row := range r.Rows {
		faculty, degree := canonFaculty(strOf(row["faculty"])), canonDegree(strOf(row["degree"]))
		key := faculty + "|" + degree
		prev, ok := merged[key]
		if !ok {
			cp := map[string]any{}
			for k, v := range row {
				cp[k] = v
			}
			cp["faculty"], cp["degree"] = faculty, degree
			if lc, has := legacyCount[key]; has {
				cp["students"] = lc
			}
			merged[key] = cp
			order = append(order, key)
			continue
		}
		for k, v := range row {
			if k == "n" || k == "faculty" || k == "degree" || k == "students" {
				continue
			}
			prev[k] = numOf(prev[k]) + numOf(v)
		}
	}
	r.Rows = make([]map[string]any, 0, len(order))
	for i, k := range order {
		row := merged[k]
		row["n"] = i + 1
		r.Rows = append(r.Rows, row)
	}
	r.Total = len(r.Rows)
	r.TotalPages = 1

	tot, err := s.scalarFin(ctx, `SELECT `+aggCols+` `+from+` WHERE `+strings.Join(conds, " AND "), q.args[:base])
	if err != nil {
		return nil, err
	}
	num := func(k string) float64 { return numOf(tot[k]) }
	r.Totals = map[string]any{
		"n": "", "faculty": "جمع نیمسال " + faDigitsStr(f.Term), "degree": "",
		"students": num("students"), "debitOpen": num("debitOpen"),
		"creditOpen": num("creditOpen"), "carry": num("carry"),
		"fixed": num("fixed"), "variable": num("variable"),
		"discount": num("discount"), "termAmount": num("termAmount"),
		"paid": num("paid"), "debtBalance": num("debtBalance"),
		"creditBalance": num("creditBalance"),
	}
	r.Summary = fmt.Sprintf("%s ردیف (دانشکده × مقطع) — نیمسال %s · مبالغ نیمسال %s · دریافت %s · مانده بدهی %s · مانده طلب %s · کنترل: بدهی − طلب = نقل از ترم قبل (%s اختلاف)%s",
		faAmount(float64(r.Total)), faDigitsStr(f.Term), faAmount(num("termAmount")),
		faAmount(num("paid")), faAmount(num("debtBalance")), faAmount(num("creditBalance")),
		faAmount(num("debitOpen")-num("creditOpen")-num("carry")), pagedNote(r))
	return r, nil
}

// ── ۱۱) گزارش مالی نیمسال (رشته × نیمسال ورود) — fqSumTa via legacy loader ──

type majorDetailGroup struct {
	majorFacultyID          int64
	majorFaculty, majorCode string
	major, entryCode        string
	amounts                 finance.LegacyAmounts
}

// groupSemesterMajorDetail is the pure aggregation (testable).
func groupSemesterMajorDetail(raw []finance.LegacyCommonRow) []majorDetailGroup {
	order := []string{}
	byKey := map[string]*majorDetailGroup{}
	for _, r := range raw {
		key := fmt.Sprintf("%d\x00%s\x00%s", r.MajorFacultyID, r.MajorCode, r.EntryCode)
		g, ok := byKey[key]
		if !ok {
			g = &majorDetailGroup{majorFacultyID: r.MajorFacultyID, majorFaculty: r.MajorFaculty,
				majorCode: r.MajorCode, major: r.Major, entryCode: r.EntryCode}
			byKey[key] = g
			order = append(order, key)
		}
		g.amounts.Add(r.LegacyAmounts)
	}
	out := make([]majorDetailGroup, 0, len(order))
	for _, k := range order {
		out = append(out, *byKey[k])
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].majorFacultyID != out[j].majorFacultyID {
			return out[i].majorFacultyID < out[j].majorFacultyID
		}
		ai, _ := strconv.ParseInt(out[i].majorCode, 10, 64)
		aj, _ := strconv.ParseInt(out[j].majorCode, 10, 64)
		if ai != aj {
			return ai < aj
		}
		ei, _ := strconv.ParseInt(out[i].entryCode, 10, 64)
		ej, _ := strconv.ParseInt(out[j].entryCode, 10, 64)
		if ei != ej {
			return ei < ej
		}
		return out[i].majorCode < out[j].majorCode
	})
	return out
}

func legacyRowMap(code, name, entry string, t finance.LegacyTotals) map[string]any {
	return map[string]any{
		"code": code, "major": name, "entry": entry,
		"students": t.Students, "variable": t.Variable, "fixed": t.Fixed,
		"discVar": t.DiscVar, "discFixed": t.DiscFixed, "discAmount": t.DiscAmount,
		"paid": t.Paid, "loan": t.Loan, "subject": t.Subject,
		"debit": t.Debit, "credit": t.Credit,
		"debtBalance": t.DebtBalance, "creditBalance": t.CreditBalance,
	}
}

func (s *Service) finSemesterMajorDetail(ctx context.Context, f Filters) (*Result, error) {
	cols := samaColumns(false)
	if f.Term == "" || f.UniversityID == 0 {
		summary := "برای این گزارش ابتدا یک نیمسال را در فیلتر‌ها انتخاب کنید."
		if f.UniversityID == 0 {
			summary = "دانشگاه فعال مشخص نیست؛ ابتدا دانشگاه خود را انتخاب کنید."
		}
		return &Result{Columns: []Column{}, Rows: []map[string]any{}, Total: 0, Page: 1, Per: Per, TotalPages: 1, Summary: summary}, nil
	}
	raw, _, err := s.Finance.LoadLegacyFinancial(ctx, f.Term, f.UniversityID)
	if err != nil {
		return nil, err
	}
	groups := groupSemesterMajorDetail(raw)
	rows := []map[string]any{}
	var curFacultyID int64 = -1
	curMajorCode := ""
	var bucket []finance.LegacyTotals
	flush := func() {
		if len(bucket) == 0 {
			return
		}
		sub := finance.SumTotals(bucket)
		row := legacyRowMap("", "جمع رشته", "", sub)
		row["__kind"] = "subtotal"
		row["__label"] = "جمع رشته"
		row["__labelCol"] = "major"
		rows = append(rows, row)
	}
	for _, g := range groups {
		if g.majorFacultyID != curFacultyID {
			flush()
			bucket = nil
			curMajorCode = ""
			rows = append(rows, map[string]any{"__kind": "band", "__label": "دانشکده\n" + g.majorFaculty})
			curFacultyID = g.majorFacultyID
		}
		if g.majorCode != curMajorCode {
			flush()
			bucket = nil
			curMajorCode = g.majorCode
		}
		t := finance.WithBalance(g.amounts)
		rows = append(rows, legacyRowMap(g.majorCode, g.major, g.entryCode, t))
		bucket = append(bucket, t)
	}
	flush()
	all := make([]finance.LegacyTotals, len(groups))
	for i, g := range groups {
		all[i] = finance.WithBalance(g.amounts)
	}
	grand := finance.SumTotals(all)
	per := len(rows)
	if per == 0 {
		per = 1
	}
	r := &Result{Columns: cols, Rows: rows, Total: len(groups), Page: 1, Per: per, TotalPages: 1,
		Totals: legacyRowMap("", "جمع کل", "", grand)}
	r.Summary = fmt.Sprintf("%s گروه (دانشکده × رشته × نیمسال ورود) — نیمسال %s · تعداد دانشجو %s · جمع بدهکار %s · جمع بستانکار %s%s",
		faAmount(float64(len(groups))), faDigitsStr(f.Term), faAmount(float64(grand.Students)),
		faAmount(float64(grand.Debit)), faAmount(float64(grand.Credit)), pagedNote(r))
	return r, nil
}

// ── semester-financial (fqTr) — dedicated page in Next; same legacy model ──
func (s *Service) finSemesterFinancial(ctx context.Context, f Filters) (*Result, error) {
	cols := samaColumns(false)
	cols[1] = Column{Key: "major", Title: "نیمسال ورود"}
	if f.Term == "" || f.UniversityID == 0 {
		summary := "برای این گزارش ابتدا یک نیمسال را در فیلتر‌ها انتخاب کنید."
		if f.UniversityID == 0 {
			summary = "دانشگاه فعال مشخص نیست؛ ابتدا دانشگاه خود را انتخاب کنید."
		}
		return &Result{Columns: cols, Rows: []map[string]any{}, Total: 0, Page: 1, Per: Per, TotalPages: 1, Summary: summary}, nil
	}
	raw, _, err := s.Finance.LoadLegacyFinancial(ctx, f.Term, f.UniversityID)
	if err != nil {
		return nil, err
	}
	grouped, grand := finance.GroupSemesterFinancial(raw)
	rows := make([]map[string]any, 0, len(grouped))
	for _, g := range grouped {
		rows = append(rows, legacyRowMap("", g.EntryCode, g.EntryCode, g.LegacyTotals))
	}
	per := len(rows)
	if per == 0 {
		per = 1
	}
	r := &Result{Columns: cols, Rows: rows, Total: len(rows), Page: 1, Per: per, TotalPages: 1,
		Totals: legacyRowMap("", "جمع نیمسال "+faDigitsStr(f.Term), "", grand)}
	r.Summary = fmt.Sprintf("%s ردیف (نیمسال ورود) — نیمسال %s · تعداد دانشجو %s · جمع بدهکار %s · جمع بستانکار %s · مانده بدهکار %s · مانده بستانکار %s",
		faAmount(float64(len(rows))), faDigitsStr(f.Term), faAmount(float64(grand.Students)),
		faAmount(float64(grand.Debit)), faAmount(float64(grand.Credit)),
		faAmount(float64(grand.DebtBalance)), faAmount(float64(grand.CreditBalance)))
	return r, nil
}
