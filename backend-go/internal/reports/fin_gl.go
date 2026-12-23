// ═══ r-gl.ts port — double-entry GL reports ═══
//
// Trial balance, real balance sheet, income statement over gl_* tables.
// Fail-closed university scope; honest empty states before the GL rebuild.
package reports

import (
	"context"
	"fmt"
	"strings"
	"time"
)

const ledgerEmptySummary = "هنوز سندی در دفتر کل ثبت نشده است؛ ابتدا از پنل حسابداری «بازسازی از دفتر دانشجو» را اجرا کنید."

var accountTypeFa = map[string]string{
	"ASSET": "دارایی", "LIABILITY": "بدهی", "EQUITY": "حقوق صاحبان سهام",
	"REVENUE": "درآمد", "EXPENSE": "هزینه",
}

func glTypeFa(t any) string {
	if s, ok := accountTypeFa[strOf(t)]; ok {
		return s
	}
	return "سایر"
}

const (
	tbCap         = 500
	sectionCap    = 60
	badVoucherCap = 20
)

func cappedNote(shown, total int) string {
	if total > shown {
		return fmt.Sprintf(" — نمایش %s از %s", faAmount(float64(shown)), faAmount(float64(total)))
	}
	return ""
}

func glMoney(n float64) string { return faAmount(n) + " ریال" }

type termRange struct {
	kind   string // all | range | missing
	start  string
	end    string
	label  string
	reason string // no-term | no-dates
}

func (s *Service) glResolveTerm(ctx context.Context, uni int64, term string) (termRange, error) {
	code := strings.TrimSpace(term)
	if code == "" {
		return termRange{kind: "all", label: "کل دورهٔ دفتر کل"}, nil
	}
	row, err := s.scalarFin(ctx, `
    SELECT TO_CHAR("startDate", 'YYYY-MM-DD') AS start_date,
           TO_CHAR("endDate", 'YYYY-MM-DD') AS end_date
    FROM academic_terms
    WHERE "termCode" = $1
    ORDER BY ("universityId" = $2) DESC NULLS LAST, id DESC
    LIMIT 1`, []any{code, uni})
	if err != nil {
		return termRange{}, err
	}
	label := "نیمسال " + faDigitsStr(code)
	if len(row) == 0 {
		return termRange{kind: "missing", label: label, reason: "no-term"}, nil
	}
	start, end := strOf(row["start_date"]), strOf(row["end_date"])
	if start == "" || end == "" {
		return termRange{kind: "missing", label: label, reason: "no-dates"}, nil
	}
	return termRange{kind: "range", start: start, end: end, label: label}, nil
}

// glPostedWhere builds the POSTED-voucher condition + args.
func glPostedWhere(q *qbuild, uni int64, r termRange) string {
	where := fmt.Sprintf(`v."universityId" = %s AND v.status = 'POSTED'`, q.add(uni))
	if r.kind == "range" {
		where += fmt.Sprintf(` AND v."voucherDate" >= %s::date AND v."voucherDate" < (%s::date + INTERVAL '1 day')`,
			q.add(r.start), q.add(r.end))
	}
	return where
}

func glPostedUpTo(q *qbuild, uni int64, asOf string) string {
	where := fmt.Sprintf(`v."universityId" = %s AND v.status = 'POSTED'`, q.add(uni))
	if asOf != "" {
		where += fmt.Sprintf(` AND v."voucherDate"::date <= %s::date`, q.add(asOf))
	} else {
		where += ` AND v."voucherDate"::date <= CURRENT_DATE`
	}
	return where
}

func (s *Service) glHasVouchers(ctx context.Context, uni int64) (bool, error) {
	row, err := s.scalarFin(ctx,
		`SELECT EXISTS (SELECT 1 FROM gl_vouchers v WHERE v."universityId" = $1) AS ok`, []any{uni})
	if err != nil {
		return false, err
	}
	ok, _ := row["ok"].(bool)
	return ok, nil
}

func (s *Service) glUndatedPosted(ctx context.Context, uni int64) (float64, error) {
	row, err := s.scalarFin(ctx, `
    SELECT COUNT(*)::int AS n FROM gl_vouchers v
    WHERE v."universityId" = $1 AND v.status = 'POSTED' AND v."voucherDate" IS NULL`, []any{uni})
	if err != nil {
		return 0, err
	}
	return numOf(row["n"]), nil
}

const glSideExpr = `(CASE
  WHEN a."normalSide" IN ('DEBIT', 'CREDIT') THEN a."normalSide"
  WHEN a.type IN ('LIABILITY', 'EQUITY', 'REVENUE') THEN 'CREDIT'
  ELSE 'DEBIT'
END)`

const glSigned = `(CASE WHEN ` + glSideExpr + ` = 'CREDIT' THEN l.credit - l.debit ELSE l.debit - l.credit END)`

func glStatement(rows []stmtRow, summary string) *Result {
	r := statementResult(rows, summary)
	per := len(rows)
	if per == 0 {
		per = 1
	}
	r.Per = per
	return r
}

func glEmptyLedger(title string) *Result {
	return glStatement([]stmtRow{{title + " — دفتر کل خالی است", nil, "ITEM", ledgerEmptySummary}}, ledgerEmptySummary)
}

func glMissingTermMessage(r termRange) string {
	if r.kind != "missing" {
		return ""
	}
	if r.reason == "no-term" {
		return r.label + " در academic_terms پیدا نشد؛ بازهٔ تاریخ نامشخص است و گزارشی تولید نشد."
	}
	return "تاریخِ شروع/پایانِ " + r.label + " در academic_terms ثبت نشده است؛ " +
		"برای این گزارش بازهٔ تاریخ لازم است و گزارشی تولید نشد."
}

func glMissingTermReport(title string, r termRange) *Result {
	msg := glMissingTermMessage(r)
	return glStatement([]stmtRow{{title + " — بازهٔ تاریخ نامشخص", nil, "ITEM", msg}}, msg)
}

func glNoMovement(title, label string) *Result {
	msg := "در " + label + " هیچ سندِ ثبت‌شده (POSTED) وجود ندارد؛ گزارشی برای نمایش نیست."
	return glStatement([]stmtRow{{title + " — بدون گردش", nil, "ITEM", msg}}, msg)
}

func (s *Service) runFinGL(ctx context.Context, kind string, f Filters) (*Result, error) {
	uni := f.UniversityID
	if uni <= 0 {
		return glStatement([]stmtRow{{"دانشگاه فعال مشخص نیست", nil, "ITEM",
			"گزارش‌های دفتر کل فقط با دانشگاهِ فعالِ معتبر اجرا می‌شوند."}},
			"دانشگاه فعال شما مشخص نیست؛ اجرای گزارش ممکن نیست."), nil
	}
	switch kind {
	case "gl-trial-balance":
		return s.glTrialBalance(ctx, uni, f)
	case "gl-balance-sheet":
		return s.glBalanceSheet(ctx, uni, f)
	default:
		return s.glIncomeStatement(ctx, uni, f)
	}
}

// ── ۱) تراز آزمایشی ──
func (s *Service) glTrialBalance(ctx context.Context, uni int64, f Filters) (*Result, error) {
	cols := []Column{
		{Key: "code", Title: "کد حساب"}, {Key: "name", Title: "نام حساب"},
		{Key: "type", Title: "نوع"},
		{Key: "debit", Title: "بدهکار", Format: "MONEY"},
		{Key: "credit", Title: "بستانکار", Format: "MONEY"},
		{Key: "balance", Title: "مانده (بدهکار/بستانکار)"},
	}
	notice := func(label, summary string) *Result {
		return &Result{Columns: cols, Total: 1, Page: 1, Per: 1, TotalPages: 1, Summary: summary,
			Rows: []map[string]any{{"code": "—", "name": label, "type": "—",
				"debit": nil, "credit": nil, "balance": "—"}}}
	}
	rng, err := s.glResolveTerm(ctx, uni, f.Term)
	if err != nil {
		return nil, err
	}
	if rng.kind == "missing" {
		return notice("تراز آزمایشی دفتر کل — بازهٔ تاریخ نامشخص", glMissingTermMessage(rng)), nil
	}
	has, err := s.glHasVouchers(ctx, uni)
	if err != nil {
		return nil, err
	}
	if !has {
		return notice(ledgerEmptySummary, ledgerEmptySummary), nil
	}
	q := &qbuild{}
	where := glPostedWhere(q, uni, rng)
	data, err := s.queryFin(ctx, `
      WITH mv AS (
        SELECT l."accountId" AS account_id,
               COALESCE(SUM(l.debit), 0) AS debit,
               COALESCE(SUM(l.credit), 0) AS credit
        FROM gl_voucher_lines l
        JOIN gl_vouchers v ON v.id = l."voucherId"
        WHERE `+where+`
        GROUP BY l."accountId"
      )
      SELECT a.code AS code, a.name AS name, a.type AS type,
             m.debit::bigint AS debit,
             m.credit::bigint AS credit,
             (m.debit - m.credit)::bigint AS net,
             (COUNT(*) OVER ())::int AS total_rows
      FROM mv m
      JOIN gl_accounts a ON a.id = m.account_id
      WHERE m.debit <> 0 OR m.credit <> 0
      ORDER BY a.code, a.id
      LIMIT `+fmt.Sprint(tbCap), q.args...)
	if err != nil {
		return nil, err
	}
	totals, err := s.scalarFin(ctx, `
      SELECT COALESCE(SUM(l.debit), 0)::bigint AS debit,
             COALESCE(SUM(l.credit), 0)::bigint AS credit,
             COUNT(*)::int AS lines,
             COUNT(DISTINCT v.id)::int AS vouchers
      FROM gl_voucher_lines l
      JOIN gl_vouchers v ON v.id = l."voucherId"
      WHERE `+where, q.args)
	if err != nil {
		return nil, err
	}
	bad, err := s.queryFin(ctx, `
      SELECT v."voucherNo" AS voucher_no,
             TO_CHAR(v."voucherDate", 'YYYY-MM-DD') AS voucher_date,
             (COALESCE(v."totalDebit", 0) - COALESCE(v."totalCredit", 0))::bigint AS diff,
             (COUNT(*) OVER ())::int AS bad_count
      FROM gl_vouchers v
      WHERE `+where+`
        AND COALESCE(v."totalDebit", 0) <> COALESCE(v."totalCredit", 0)
      ORDER BY v."voucherDate", v."voucherNo"
      LIMIT `+fmt.Sprint(badVoucherCap), q.args...)
	if err != nil {
		return nil, err
	}
	totalDebit, totalCredit := numOf(totals["debit"]), numOf(totals["credit"])
	diff := totalDebit - totalCredit
	accountCount, badCount := 0.0, 0.0
	if len(data) > 0 {
		accountCount = numOf(data[0]["total_rows"])
	}
	if len(bad) > 0 {
		badCount = numOf(bad[0]["bad_count"])
	}
	undated, err := s.glUndatedPosted(ctx, uni)
	if err != nil {
		return nil, err
	}
	rows := []map[string]any{}
	for _, a := range data {
		net := numOf(a["net"])
		balance := glMoney(0)
		if net != 0 {
			side := "بستانکار"
			if net > 0 {
				side = "بدهکار"
			}
			balance = glMoney(absF(net)) + " " + side
		}
		rows = append(rows, map[string]any{
			"code": strOf(a["code"]), "name": strOrDef(a["name"], "—"),
			"type": glTypeFa(a["type"]), "debit": numOf(a["debit"]),
			"credit": numOf(a["credit"]), "balance": balance,
		})
	}
	totalBalance := glMoney(0) + " (تراز)"
	if diff != 0 {
		side := "بستانکار"
		if diff > 0 {
			side = "بدهکار"
		}
		totalBalance = glMoney(absF(diff)) + " " + side + " (ناتراز)"
	}
	rows = append(rows, map[string]any{
		"code": "", "name": "جمع کل", "type": "",
		"debit": totalDebit, "credit": totalCredit, "balance": totalBalance,
	})
	if badCount > 0 {
		rows = append(rows, map[string]any{
			"code": "⚠", "name": "سند‌های ناتراز: " + faDigitsStr(fmt.Sprint(int64(badCount))),
			"type": "—", "debit": nil, "credit": nil, "balance": "بدهکار ≠ بستانکار",
		})
		for _, b := range bad {
			d := numOf(b["diff"])
			side := "بستانکار"
			if d > 0 {
				side = "بدهکار"
			}
			name := "سند شمارهٔ " + faDigitsStr(strOrDef(b["voucher_no"], "—"))
			if vd := strOf(b["voucher_date"]); vd != "" {
				name += " — " + jalaliSmart(vd, false)
			}
			rows = append(rows, map[string]any{
				"code": "", "name": name, "type": "—", "debit": nil, "credit": nil,
				"balance": "اختلاف " + glMoney(absF(d)) + " " + side,
			})
		}
		if badCount > float64(len(bad)) {
			rows = append(rows, map[string]any{
				"code": "…",
				"name": fmt.Sprintf("نمایش %s از %s سند ناتراز",
					faDigitsStr(fmt.Sprint(len(bad))), faDigitsStr(fmt.Sprint(int64(badCount)))),
				"type": "—", "debit": nil, "credit": nil, "balance": "—",
			})
		}
	} else if diff != 0 {
		side := "بستانکار"
		if diff > 0 {
			side = "بدهکار"
		}
		rows = append(rows, map[string]any{
			"code": "⚠", "name": "جمع ردیف‌های اسناد با جمع سند‌ها هم‌خوان نیست",
			"type": "—", "debit": nil, "credit": nil,
			"balance": "اختلاف " + glMoney(absF(diff)) + " " + side,
		})
	}
	if len(data) == 0 && totalDebit == 0 && totalCredit == 0 {
		msg := "در " + rng.label + " هیچ سندِ ثبت‌شده (POSTED) وجود ندارد؛ گزارشی برای نمایش نیست."
		return notice("تراز آزمایشی دفتر کل — بدون گردش", msg), nil
	}
	summary := fmt.Sprintf("%s حسابِ دارای گردش — %s — جمع بدهکار %s / جمع بستانکار %s ریال",
		faAmount(accountCount), rng.label, faAmount(totalDebit), faAmount(totalCredit))
	if diff == 0 {
		summary += " · تراز است"
	} else {
		side := "بستانکار"
		if diff > 0 {
			side = "بدهکار"
		}
		summary += fmt.Sprintf(" · ⚠ اختلاف %s ریال (%s)", faAmount(absF(diff)), side)
	}
	if badCount > 0 {
		summary += " · سند‌های ناتراز: " + faDigitsStr(fmt.Sprint(int64(badCount)))
	}
	if undated > 0 {
		summary += fmt.Sprintf(" · %s سند بدون تاریخ کنار گذاشته شد", faDigitsStr(fmt.Sprint(int64(undated))))
	}
	summary += cappedNote(len(data), int(accountCount))
	per := len(rows)
	if per == 0 {
		per = 1
	}
	return &Result{Columns: cols, Rows: rows, Total: len(rows), Page: 1, Per: per,
		TotalPages: 1, Summary: summary}, nil
}

func absF(v float64) float64 {
	if v < 0 {
		return -v
	}
	return v
}

type glAccountRow struct {
	code, name string
	amount     float64
}

func glSection(rows []stmtRow, head string, list []glAccountRow, totalLabel string, total float64) []stmtRow {
	rows = append(rows, stmtRow{"── " + head + " ──", nil, "HEAD", ""})
	shown := list
	if len(shown) > sectionCap {
		shown = shown[:sectionCap]
	}
	for _, a := range shown {
		note := ""
		if a.code != "" {
			note = "کد حساب: " + faDigitsStr(a.code)
		}
		rows = append(rows, stmtRow{a.name, a.amount, "ITEM", note})
	}
	if len(list) > sectionCap {
		rows = append(rows, stmtRow{"… حساب‌های دیگر این بخش", nil, "ITEM",
			fmt.Sprintf("نمایش %s از %s", faAmount(sectionCap), faAmount(float64(len(list))))})
	}
	note := ""
	if len(list) > 0 {
		note = cappedNote(minI(len(list), sectionCap), len(list))
	}
	return append(rows, stmtRow{totalLabel, total, "TOTAL", note})
}

func minI(a, b int) int {
	if a < b {
		return a
	}
	return b
}

// ── ۲) ترازنامهٔ واقعی ──
func (s *Service) glBalanceSheet(ctx context.Context, uni int64, f Filters) (*Result, error) {
	title := "ترازنامه"
	has, err := s.glHasVouchers(ctx, uni)
	if err != nil {
		return nil, err
	}
	if !has {
		return glEmptyLedger(title), nil
	}
	rng, err := s.glResolveTerm(ctx, uni, f.Term)
	if err != nil {
		return nil, err
	}
	asOf := ""
	if rng.kind == "range" {
		asOf = rng.end
	}
	asOfLabel := ""
	if asOf != "" {
		asOfLabel = jalaliSmart(asOf, false)
	} else {
		asOfLabel = "امروز (" + jalaliSmart(time.Now().UTC().Format("2006-01-02"), false) + ")"
	}
	asOfNote := ""
	if rng.kind == "missing" {
		if rng.reason == "no-term" {
			asOfNote = " — " + rng.label + " پیدا نشد؛ تاریخِ امروز مبنا قرار گرفت"
		} else {
			asOfNote = " — تاریخِ پایانِ " + rng.label + " ثبت نشده است؛ تاریخِ امروز مبنا قرار گرفت"
		}
	}
	q := &qbuild{}
	where := glPostedUpTo(q, uni, asOf)
	data, err := s.queryFin(ctx, `
      SELECT a.type AS type, a.code AS code, a.name AS name,
             COALESCE(SUM(`+glSigned+`), 0)::bigint AS amount
      FROM gl_voucher_lines l
      JOIN gl_vouchers v ON v.id = l."voucherId"
      JOIN gl_accounts a ON a.id = l."accountId"
      WHERE `+where+` AND a.type IN ('ASSET', 'LIABILITY', 'EQUITY')
      GROUP BY a.id, a.type, a.code, a.name, `+glSideExpr+`
      HAVING COALESCE(SUM(l.debit), 0) <> 0 OR COALESCE(SUM(l.credit), 0) <> 0
      ORDER BY a.type, a.code, a.id`, q.args...)
	if err != nil {
		return nil, err
	}
	totals, err := s.scalarFin(ctx, `
      SELECT
        COALESCE(SUM(`+glSigned+`) FILTER (WHERE a.type = 'ASSET'), 0)::bigint AS assets,
        COALESCE(SUM(`+glSigned+`) FILTER (WHERE a.type = 'LIABILITY'), 0)::bigint AS liabilities,
        COALESCE(SUM(`+glSigned+`) FILTER (WHERE a.type = 'EQUITY'), 0)::bigint AS equity,
        COALESCE(SUM(`+glSigned+`) FILTER (WHERE a.type = 'REVENUE'), 0)::bigint AS revenue,
        COALESCE(SUM(`+glSigned+`) FILTER (WHERE a.type = 'EXPENSE'), 0)::bigint AS expense
      FROM gl_voucher_lines l
      JOIN gl_vouchers v ON v.id = l."voucherId"
      JOIN gl_accounts a ON a.id = l."accountId"
      WHERE `+where, q.args)
	if err != nil {
		return nil, err
	}
	assets, liabilities := numOf(totals["assets"]), numOf(totals["liabilities"])
	equity, revenue, expense := numOf(totals["equity"]), numOf(totals["revenue"]), numOf(totals["expense"])
	result := revenue - expense
	equityWithResult := equity + result
	rhs := liabilities + equityWithResult
	identityDiff := assets - rhs
	undated, err := s.glUndatedPosted(ctx, uni)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 && assets == 0 && liabilities == 0 && equity == 0 && revenue == 0 && expense == 0 {
		return glNoMovement(title, "بازهٔ منتهی به "+asOfLabel), nil
	}
	byType := map[string][]glAccountRow{}
	for _, a := range data {
		k := strOf(a["type"])
		byType[k] = append(byType[k], glAccountRow{strOf(a["code"]), strOrDef(a["name"], "—"), numOf(a["amount"])})
	}
	rows := []stmtRow{}
	rows = glSection(rows, "دارایی‌ها", byType["ASSET"], "جمع دارایی‌ها", assets)
	rows = glSection(rows, "بدهی‌ها", byType["LIABILITY"], "جمع بدهی‌ها", liabilities)
	rows = append(rows, stmtRow{"── حقوق صاحبان سهام/سرمایه ──", nil, "HEAD", ""})
	equityList := byType["EQUITY"]
	shown := equityList
	if len(shown) > sectionCap {
		shown = shown[:sectionCap]
	}
	for _, a := range shown {
		note := ""
		if a.code != "" {
			note = "کد حساب: " + faDigitsStr(a.code)
		}
		rows = append(rows, stmtRow{a.name, a.amount, "ITEM", note})
	}
	if len(equityList) > sectionCap {
		rows = append(rows, stmtRow{"… حساب‌های دیگر این بخش", nil, "ITEM",
			fmt.Sprintf("نمایش %s از %s", faAmount(sectionCap), faAmount(float64(len(equityList))))})
	}
	rows = append(rows,
		stmtRow{"سود/زیان انباشتهٔ دوره (درآمد − هزینه)", result, "ITEM",
			"درآمد " + glMoney(revenue) + " − هزینه " + glMoney(expense)},
		stmtRow{"جمع حقوق صاحبان سهام (با سود/زیان دوره)", equityWithResult, "TOTAL",
			"سرمایه " + glMoney(equity) + " + سود/زیان دوره " + glMoney(result)},
		stmtRow{"جمع بدهی‌ها و حقوق صاحبان سهام", rhs, "TOTAL", ""},
		stmtRow{"── کنترل این‌همانی ──", nil, "HEAD", ""},
	)
	if identityDiff == 0 {
		rows = append(rows, stmtRow{
			"✓ این‌همانی برقرار است: دارایی = بدهی + حقوق صاحبان سهام + سود/زیان دوره",
			identityDiff, "TOTAL", "اختلاف صفر است"})
	} else {
		rows = append(rows, stmtRow{"✗ اختلاف این‌همانی ترازنامه", identityDiff, "TOTAL",
			"دارایی − (بدهی + حقوق صاحبان سهام + سود/زیان دوره)؛ باید صفر باشد"})
	}
	summary := fmt.Sprintf("تا پایان %s — دارایی %s · بدهی %s · حقوق صاحبان سهام %s · سود/زیان دوره %s ریال",
		asOfLabel, faAmount(assets), faAmount(liabilities), faAmount(equity), faAmount(result))
	if identityDiff == 0 {
		summary += " · ✓ تراز است"
	} else {
		side := "بدهی و سرمایه بیشتر"
		if identityDiff > 0 {
			side = "دارایی بیشتر"
		}
		summary += fmt.Sprintf(" · ✗ اختلاف %s ریال (%s)", faAmount(absF(identityDiff)), side)
	}
	if undated > 0 {
		summary += fmt.Sprintf(" · %s سند بدون تاریخ کنار گذاشته شد", faDigitsStr(fmt.Sprint(int64(undated))))
	}
	summary += asOfNote
	return glStatement(rows, summary), nil
}

// ── ۳) صورت سود و زیان دفتر کل ──
func (s *Service) glIncomeStatement(ctx context.Context, uni int64, f Filters) (*Result, error) {
	title := "صورت سود و زیان"
	has, err := s.glHasVouchers(ctx, uni)
	if err != nil {
		return nil, err
	}
	if !has {
		return glEmptyLedger(title), nil
	}
	rng, err := s.glResolveTerm(ctx, uni, f.Term)
	if err != nil {
		return nil, err
	}
	if rng.kind == "missing" {
		return glMissingTermReport(title, rng), nil
	}
	q := &qbuild{}
	where := glPostedWhere(q, uni, rng)
	data, err := s.queryFin(ctx, `
      SELECT a.type AS type, `+glSideExpr+` AS side, a.code AS code, a.name AS name,
             COALESCE(SUM(`+glSigned+`), 0)::bigint AS amount
      FROM gl_voucher_lines l
      JOIN gl_vouchers v ON v.id = l."voucherId"
      JOIN gl_accounts a ON a.id = l."accountId"
      WHERE `+where+` AND a.type IN ('REVENUE', 'EXPENSE')
      GROUP BY a.id, a.type, a.code, a.name, `+glSideExpr+`
      HAVING COALESCE(SUM(l.debit), 0) <> 0 OR COALESCE(SUM(l.credit), 0) <> 0
      ORDER BY a.type, a.code, a.id`, q.args...)
	if err != nil {
		return nil, err
	}
	totals, err := s.scalarFin(ctx, `
      SELECT
        COALESCE(SUM(`+glSigned+`) FILTER (WHERE a.type = 'REVENUE' AND `+glSideExpr+` = 'CREDIT'), 0)::bigint AS revenue,
        COALESCE(SUM(`+glSigned+`) FILTER (WHERE a.type = 'REVENUE' AND `+glSideExpr+` = 'DEBIT'), 0)::bigint AS contra,
        COALESCE(SUM(`+glSigned+`) FILTER (WHERE a.type = 'EXPENSE'), 0)::bigint AS expense
      FROM gl_voucher_lines l
      JOIN gl_vouchers v ON v.id = l."voucherId"
      JOIN gl_accounts a ON a.id = l."accountId"
      WHERE `+where, q.args)
	if err != nil {
		return nil, err
	}
	revenue, contra, expense := numOf(totals["revenue"]), numOf(totals["contra"]), numOf(totals["expense"])
	result := revenue - contra - expense
	if len(data) == 0 && revenue == 0 && contra == 0 && expense == 0 {
		return glNoMovement(title, rng.label), nil
	}
	var revenueAccounts, contraAccounts, expenseAccounts []glAccountRow
	for _, a := range data {
		row := glAccountRow{strOf(a["code"]), strOrDef(a["name"], "—"), numOf(a["amount"])}
		switch {
		case strOf(a["type"]) == "REVENUE" && strOf(a["side"]) == "CREDIT":
			revenueAccounts = append(revenueAccounts, row)
		case strOf(a["type"]) == "REVENUE":
			contraAccounts = append(contraAccounts, row)
		case strOf(a["type"]) == "EXPENSE":
			expenseAccounts = append(expenseAccounts, row)
		}
	}
	rows := []stmtRow{}
	section := func(head string, list []glAccountRow, emptyLabel, emptyNote, moreLabel string,
		sign float64, contraNote bool, totalLabel string, total float64) {
		rows = append(rows, stmtRow{"── " + head + " ──", nil, "HEAD", ""})
		if len(list) == 0 {
			rows = append(rows, stmtRow{emptyLabel, nil, "ITEM", emptyNote})
		}
		shown := list
		if len(shown) > sectionCap {
			shown = shown[:sectionCap]
		}
		for _, a := range shown {
			note := ""
			if a.code != "" {
				note = "کد حساب: " + faDigitsStr(a.code)
			}
			if contraNote {
				if note != "" {
					note += " · "
				}
				note += "بدهکار در برابر درآمد"
			}
			rows = append(rows, stmtRow{a.name, sign * a.amount, "ITEM", note})
		}
		if len(list) > sectionCap {
			rows = append(rows, stmtRow{moreLabel, nil, "ITEM",
				fmt.Sprintf("نمایش %s از %s", faAmount(sectionCap), faAmount(float64(len(list))))})
		}
		rows = append(rows, stmtRow{totalLabel, total, "TOTAL",
			cappedNote(minI(len(list), sectionCap), len(list))})
	}
	section("درآمد‌ها", revenueAccounts, "درآمدی در این دوره ثبت نشده است", "",
		"… حساب‌های درآمدی دیگر", 1, false, "جمع درآمد‌ها", revenue)
	section("کاهنده‌ها (حساب‌های بدهکارِ درآمد)", contraAccounts,
		"حساب کاهندهٔ درآمد گردشی ندارد",
		"حساب‌های درآمدیِ بدهکار (مانند ۴۱۰۱) در این دوره ردیفی ندارند.",
		"… حساب‌های کاهندهٔ دیگر", -1, true, "جمع کاهنده‌ها", -contra)
	section("هزینه‌ها", expenseAccounts, "هزینه‌ای در این دوره ثبت نشده است", "",
		"… حساب‌های هزینه‌ای دیگر", -1, false, "جمع هزینه‌ها", -expense)
	resultLabel := "سود دوره"
	if result < 0 {
		resultLabel = "زیان دوره"
	}
	rows = append(rows, stmtRow{resultLabel, result, "TOTAL",
		"درآمد " + glMoney(revenue) + " − کاهنده " + glMoney(contra) + " − هزینه " + glMoney(expense)})
	shownCount := minI(len(revenueAccounts), sectionCap) + minI(len(contraAccounts), sectionCap) +
		minI(len(expenseAccounts), sectionCap)
	totalCount := len(revenueAccounts) + len(contraAccounts) + len(expenseAccounts)
	summary := fmt.Sprintf("دورهٔ %s — درآمد %s · کاهنده %s · هزینه %s ریال · %s دوره %s ریال%s",
		rng.label, faAmount(revenue), faAmount(contra), faAmount(expense),
		map[bool]string{true: "سود", false: "زیان"}[result >= 0], faAmount(absF(result)),
		cappedNote(shownCount, totalCount))
	return glStatement(rows, summary), nil
}
