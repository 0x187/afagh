// ═══ GL double-entry accounting — port of afagh-next/src/lib/accounting/*
// (migration 0142). Money is integer rials (numeric(18,0)); posting is
// idempotent on (universityId, source, sourceRef); voucher numbers are
// sequential per university under an advisory xact lock.
package accounting

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/finance"
)

// Querier is satisfied by *pgxpool.Pool and pgx.Tx.
type Querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// ── Default chart (17 level-1 accounts; identical to migration 0142 seed) ──

type ChartAccount struct {
	Code       string
	Name       string
	Type       string
	NormalSide string
}

var DefaultChart = []ChartAccount{
	{"1001", "صندوق", "ASSET", "DEBIT"},
	{"1002", "بانک و حساب‌های نقدی", "ASSET", "DEBIT"},
	{"1101", "حساب‌های دریافتنی دانشجویان", "ASSET", "DEBIT"},
	{"1201", "وام‌های پرداختی به دانشجویان", "ASSET", "DEBIT"},
	{"1301", "اموال و تجهیزات", "ASSET", "DEBIT"},
	{"2001", "حساب‌های پرداختنی", "LIABILITY", "CREDIT"},
	{"2101", "پیش‌دریافت‌ها", "LIABILITY", "CREDIT"},
	{"2201", "وام‌های دریافتی", "LIABILITY", "CREDIT"},
	{"3001", "سرمایه و مانده انتظامی", "EQUITY", "CREDIT"},
	{"4001", "درآمد شهریه", "REVENUE", "CREDIT"},
	{"4002", "درآمد خدمات آموزشی", "REVENUE", "CREDIT"},
	{"4003", "کمک‌های خیرین و حامیان", "REVENUE", "CREDIT"},
	{"4101", "تخفیفات و بخشودگی", "REVENUE", "DEBIT"},
	{"5001", "هزینهٔ حقوق و دستمزد", "EXPENSE", "DEBIT"},
	{"5002", "هزینه‌های عملیاتی", "EXPENSE", "DEBIT"},
	{"5003", "هزینهٔ پیمانکاران", "EXPENSE", "DEBIT"},
	{"5004", "برگشت وجه و اصلاحات", "EXPENSE", "DEBIT"},
}

var defaultCodes = func() map[string]bool {
	m := map[string]bool{}
	for _, a := range DefaultChart {
		m[a.Code] = true
	}
	return m
}()

// ── Default posting rules (20; eventKey = student_ledger transactionType) ──

type PostingRule struct {
	EventKey          string
	DebitAccountCode  string
	CreditAccountCode string
}

var DefaultRules = []PostingRule{
	{"TUITION_FIXED", "1101", "4001"},
	{"TUITION_VARIABLE", "1101", "4001"},
	{"TUITION_CHARGE", "1101", "4001"},
	{"CHARGE", "1101", "4001"},
	{"SUBJECT_ADDITIVE", "1101", "4001"},
	{"DISCOUNT_FIXED", "4101", "1101"},
	{"DISCOUNT_VARIABLE", "4101", "1101"},
	{"SUBJECT_DEDUCTIVE", "4101", "1101"},
	{"TUITION_BATES", "4101", "1101"},
	{"TUITION_BATES_FIXED", "4101", "1101"},
	{"TUITION_BATES_VARIABLE", "4101", "1101"},
	{"TUITION_BATES_AMOUNT", "4101", "1101"},
	{"TUITION_ADJUST_INC", "4101", "1101"},
	{"PAYMENT", "1002", "1101"},
	{"POS_PAYMENT", "1002", "1101"},
	{"CREDIT", "1002", "1101"},
	{"SPONSORSHIP", "1002", "4003"},
	{"LOAN", "1201", "1002"},
	{"POS_REFUND", "1101", "1002"},
	{"TUITION_ADJUST_DEC", "4001", "1101"},
}

// ── small helpers (pure) ──

var faDigits = []rune("۰۱۲۳۴۵۶۷۸۹")

func faNum(v int64) string {
	s := strconv.FormatInt(v, 10)
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(faDigits[r-'0'])
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// FaMoney formats rials with Persian digits and ٬ grouping (posting.ts money()).
func FaMoney(amount int64) string {
	neg := amount < 0
	if neg {
		amount = -amount
	}
	s := strconv.FormatInt(amount, 10)
	var parts []string
	for len(s) > 3 {
		parts = append([]string{s[len(s)-3:]}, parts...)
		s = s[:len(s)-3]
	}
	parts = append([]string{s}, parts...)
	out := faNumStr(strings.Join(parts, "٬"))
	if neg {
		return "-" + out
	}
	return out
}

func faNumStr(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(faDigits[r-'0'])
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}

var isoDateRe = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})`)

// NormalizeISODate validates a Gregorian YYYY-MM-DD (round-trip; posting.ts
// normalizeDateValue for string input). Returns "" when invalid.
func NormalizeISODate(input string) string {
	s := strings.TrimSpace(input)
	m := isoDateRe.FindStringSubmatch(s)
	if m == nil {
		return ""
	}
	y, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	d, _ := strconv.Atoi(m[3])
	probe := time.Date(y, time.Month(mo), d, 0, 0, 0, 0, time.UTC)
	if probe.Year() != y || int(probe.Month()) != mo || probe.Day() != d {
		return ""
	}
	return m[1] + "-" + m[2] + "-" + m[3]
}

// MonthTitleOf returns the YYYY-MM period title for an ISO date/datetime string.
func MonthTitleOf(input string) string {
	iso := NormalizeISODate(input)
	if iso == "" {
		return ""
	}
	return iso[:7]
}

func optionalID(v *int64) *int64 {
	if v == nil || *v <= 0 {
		return nil
	}
	return v
}

// ── chart / rules / period infrastructure ──

func EnsureDefaultChart(ctx context.Context, q Querier, universityID int64) error {
	if universityID <= 0 {
		return errors.New("شناسهٔ دانشگاه نامعتبر است.")
	}
	var sb strings.Builder
	sb.WriteString(`INSERT INTO gl_accounts ("universityId", code, name, type, "normalSide", level) VALUES `)
	args := []any{}
	for i, a := range DefaultChart {
		if i > 0 {
			sb.WriteString(", ")
		}
		base := len(args)
		fmt.Fprintf(&sb, "($%d::integer, $%d::varchar, $%d::varchar, $%d::varchar, $%d::varchar, 1)",
			base+1, base+2, base+3, base+4, base+5)
		args = append(args, universityID, a.Code, a.Name, a.Type, a.NormalSide)
	}
	sb.WriteString(` ON CONFLICT ("universityId", code) DO NOTHING`)
	_, err := q.Exec(ctx, sb.String(), args...)
	return err
}

func EnsureDefaultRules(ctx context.Context, q Querier, universityID int64) error {
	if universityID <= 0 {
		return errors.New("شناسهٔ دانشگاه نامعتبر است.")
	}
	var sb strings.Builder
	sb.WriteString(`INSERT INTO gl_posting_rules ("universityId", "eventKey", "debitAccountCode", "creditAccountCode") VALUES `)
	args := []any{}
	for i, r := range DefaultRules {
		if i > 0 {
			sb.WriteString(", ")
		}
		base := len(args)
		fmt.Fprintf(&sb, "($%d::integer, $%d::varchar, $%d::varchar, $%d::varchar)", base+1, base+2, base+3, base+4)
		args = append(args, universityID, r.EventKey, r.DebitAccountCode, r.CreditAccountCode)
	}
	sb.WriteString(` ON CONFLICT ("universityId", "eventKey") DO NOTHING`)
	_, err := q.Exec(ctx, sb.String(), args...)
	return err
}

// ResolveAccountID maps account code → id, seeding the default chart on demand
// for standard codes (accounts.ts resolveAccountId). nil = unknown code.
func ResolveAccountID(ctx context.Context, q Querier, universityID int64, code string) (*int64, error) {
	wanted := strings.TrimSpace(code)
	if wanted == "" || universityID <= 0 {
		return nil, nil
	}
	find := func() (*int64, error) {
		var id int64
		err := q.QueryRow(ctx, `SELECT id FROM gl_accounts WHERE "universityId" = $1 AND code = $2 LIMIT 1`,
			universityID, wanted).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		return &id, nil
	}
	found, err := find()
	if err != nil || found != nil || !defaultCodes[wanted] {
		return found, err
	}
	if err := EnsureDefaultChart(ctx, q, universityID); err != nil {
		return nil, err
	}
	return find()
}

// EnsurePeriod returns (creating if needed) the monthly period id for a date.
func EnsurePeriod(ctx context.Context, q Querier, universityID int64, isoDate string) (int64, error) {
	iso := NormalizeISODate(isoDate)
	if iso == "" {
		return 0, errors.New("تاریخ نامعتبر است.")
	}
	var id int64
	err := q.QueryRow(ctx, `
		WITH p AS (
		  SELECT to_char(date_trunc('month', $2::date), 'YYYY-MM') AS title,
		         date_trunc('month', $2::date)::date AS start_date,
		         (date_trunc('month', $2::date) + interval '1 month - 1 day')::date AS end_date
		)
		INSERT INTO gl_periods ("universityId", title, "startDate", "endDate")
		SELECT $1::integer, p.title, p.start_date, p.end_date FROM p
		ON CONFLICT ("universityId", title) DO UPDATE SET title = EXCLUDED.title
		RETURNING id`, universityID, iso).Scan(&id)
	if err != nil {
		return 0, errors.New("ساختِ دورهٔ مالی ناموفق بود.")
	}
	return id, nil
}

func readPeriod(ctx context.Context, q Querier, periodID int64) (status, title string) {
	var st, ti *string
	err := q.QueryRow(ctx, `SELECT status, title FROM gl_periods WHERE id = $1 LIMIT 1`, periodID).Scan(&st, &ti)
	if err != nil {
		return "", ""
	}
	if st != nil {
		s := strings.ToUpper(strings.TrimSpace(*st))
		if s == "OPEN" || s == "CLOSED" {
			status = s
		}
	}
	if ti != nil {
		title = *ti
	}
	return status, title
}

// GetRule returns the active posting rule for an event key, or nil.
func GetRule(ctx context.Context, q Querier, universityID int64, eventKey string) (*PostingRule, error) {
	key := strings.ToUpper(strings.TrimSpace(eventKey))
	if key == "" || universityID <= 0 {
		return nil, nil
	}
	var dr, cr string
	err := q.QueryRow(ctx, `
		SELECT "debitAccountCode", "creditAccountCode" FROM gl_posting_rules
		 WHERE "universityId" = $1 AND "eventKey" = $2 AND "isActive" = 1 LIMIT 1`,
		universityID, key).Scan(&dr, &cr)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &PostingRule{EventKey: key, DebitAccountCode: dr, CreditAccountCode: cr}, nil
}

// ── posting engine ──

type PostLine struct {
	AccountCode string
	Debit       int64
	Credit      int64
	Description string
	StudentID   *int64
	TermID      *int64
}

type PostVoucherInput struct {
	UniversityID    int64
	VoucherDate     string // ISO YYYY-MM-DD
	Description     string
	Source          string
	SourceRef       string
	Lines           []PostLine
	CreatedByUserID *int64
}

type PostResult struct {
	OK        bool
	VoucherID int64
	VoucherNo int64
	Error     string
	Code      string // INVALID | UNBALANCED | PERIOD_CLOSED | DUPLICATE | NO_ACCOUNT
}

func failResult(code, msg string) PostResult { return PostResult{OK: false, Error: msg, Code: code} }

var sourceValues = map[string]bool{
	"LEDGER": true, "MANUAL": true, "OPENING": true, "PAYROLL": true,
	"EXPENSE": true, "CONTRACTOR": true, "BACKFILL": true,
}

type normalizedLine struct {
	accountCode string
	debit       int64
	credit      int64
	description *string
	studentID   *int64
	termID      *int64
}

// NormalizeLines validates voucher lines exactly like posting.ts normalizeLines.
func NormalizeLines(raw []PostLine) ([]normalizedLine, int64, int64, *PostResult) {
	if len(raw) < 2 {
		r := failResult("INVALID", "سند باید دست‌کم دو ردیف داشته باشد.")
		return nil, 0, 0, &r
	}
	lines := make([]normalizedLine, 0, len(raw))
	var totalDebit, totalCredit int64
	for i, item := range raw {
		label := faNum(int64(i + 1))
		code := strings.TrimSpace(item.AccountCode)
		if code == "" {
			r := failResult("INVALID", fmt.Sprintf("ردیفِ %s کدِ حساب ندارد.", label))
			return nil, 0, 0, &r
		}
		if item.Debit < 0 || item.Credit < 0 {
			r := failResult("INVALID", fmt.Sprintf("مبلغِ ردیفِ %s باید عددِ صحیحِ نامنفی (ریال) باشد.", label))
			return nil, 0, 0, &r
		}
		if (item.Debit > 0) == (item.Credit > 0) {
			r := failResult("INVALID", fmt.Sprintf("ردیفِ %s باید دقیقاً یک طرف (بدهکار یا بستانکار) و بزرگ‌تر از صفر داشته باشد.", label))
			return nil, 0, 0, &r
		}
		totalDebit += item.Debit
		totalCredit += item.Credit
		desc := truncateRunes(strings.TrimSpace(item.Description), 200)
		var descPtr *string
		if desc != "" {
			descPtr = &desc
		}
		lines = append(lines, normalizedLine{
			accountCode: code, debit: item.Debit, credit: item.Credit,
			description: descPtr, studentID: optionalID(item.StudentID), termID: optionalID(item.TermID),
		})
	}
	if totalDebit != totalCredit {
		r := failResult("UNBALANCED", fmt.Sprintf("سند تراز نیست: جمعِ بدهکار %s ریال و جمعِ بستانکار %s ریال است.",
			FaMoney(totalDebit), FaMoney(totalCredit)))
		return nil, 0, 0, &r
	}
	return lines, totalDebit, totalCredit, nil
}

// PostVoucher posts a balanced voucher in its own transaction.
func PostVoucher(ctx context.Context, pool *pgxpool.Pool, input PostVoucherInput) PostResult {
	// Validation first (no writes) — same order as posting.ts.
	if input.UniversityID <= 0 {
		return failResult("INVALID", "شناسهٔ دانشگاه نامعتبر است.")
	}
	iso := NormalizeISODate(input.VoucherDate)
	if iso == "" {
		return failResult("INVALID", "تاریخِ سند نامعتبر است.")
	}
	source := strings.ToUpper(strings.TrimSpace(input.Source))
	if !sourceValues[source] {
		return failResult("INVALID", "منبعِ سند نامعتبر است.")
	}
	sourceRef := strings.TrimSpace(input.SourceRef)
	if sourceRef == "" {
		return failResult("INVALID", "مرجعِ سند خالی است.")
	}
	if len([]rune(sourceRef)) > 80 {
		return failResult("INVALID", "مرجعِ سند بیش از ۸۰ نویسه است و ثبت نشد.")
	}
	headerDesc := truncateRunes(strings.TrimSpace(input.Description), 300)
	if headerDesc == "" {
		headerDesc = "سندِ حسابداری"
	}
	lines, totalDebit, totalCredit, bad := NormalizeLines(input.Lines)
	if bad != nil {
		return *bad
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return PostResult{OK: false, Error: "خطای داخلی در ثبتِ سند رخ داد؛ هیچ تغییری ذخیره نشد. لطفاً با مدیرِ سامانه تماس بگیرید."}
	}
	defer tx.Rollback(ctx)

	res, err := postVoucherTx(ctx, tx, input.UniversityID, iso, source, sourceRef, headerDesc,
		optionalID(input.CreatedByUserID), lines, totalDebit, totalCredit)
	if err != nil {
		if isDuplicateSourceRefErr(err) {
			return failResult("DUPLICATE", fmt.Sprintf("سندی با همین منبع و مرجع («%s») قبلاً ثبت شده است؛ ثبتِ دوباره انجام نشد.", sourceRef))
		}
		return PostResult{OK: false, Error: "خطای داخلی در ثبتِ سند رخ داد؛ هیچ تغییری ذخیره نشد. لطفاً با مدیرِ سامانه تماس بگیرید."}
	}
	if !res.OK {
		return res
	}
	if err := tx.Commit(ctx); err != nil {
		if isDuplicateSourceRefErr(err) {
			return failResult("DUPLICATE", fmt.Sprintf("سندی با همین منبع و مرجع («%s») قبلاً ثبت شده است؛ ثبتِ دوباره انجام نشد.", sourceRef))
		}
		return PostResult{OK: false, Error: "خطای داخلی در ثبتِ سند رخ داد؛ هیچ تغییری ذخیره نشد. لطفاً با مدیرِ سامانه تماس بگیرید."}
	}
	return res
}

func isDuplicateSourceRefErr(err error) bool {
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23505" {
		return false
	}
	where := strings.ToLower(pgErr.ConstraintName + " " + pgErr.Detail)
	return strings.Contains(where, "source_ref")
}

func postVoucherTx(ctx context.Context, tx pgx.Tx, uid int64, iso, source, sourceRef, headerDesc string,
	createdBy *int64, lines []normalizedLine, totalDebit, totalCredit int64) (PostResult, error) {
	if err := EnsureDefaultChart(ctx, tx, uid); err != nil {
		return PostResult{}, err
	}
	if err := EnsureDefaultRules(ctx, tx, uid); err != nil {
		return PostResult{}, err
	}
	accountIDs := map[string]int64{}
	var missing []string
	seen := map[string]bool{}
	for _, l := range lines {
		if seen[l.accountCode] {
			continue
		}
		seen[l.accountCode] = true
		id, err := ResolveAccountID(ctx, tx, uid, l.accountCode)
		if err != nil {
			return PostResult{}, err
		}
		if id == nil {
			missing = append(missing, l.accountCode)
		} else {
			accountIDs[l.accountCode] = *id
		}
	}
	if len(missing) > 0 {
		return failResult("NO_ACCOUNT", fmt.Sprintf("حسابِ با کدِ «%s» در کدینگِ این دانشگاه وجود ندارد؛ سند ثبت نشد.",
			strings.Join(missing, "»، «"))), nil
	}

	periodID, err := EnsurePeriod(ctx, tx, uid, iso)
	if err != nil {
		return PostResult{}, err
	}
	status, title := readPeriod(ctx, tx, periodID)
	if status == "CLOSED" {
		if title == "" {
			title = "#" + faNum(periodID)
		}
		return failResult("PERIOD_CLOSED", fmt.Sprintf("دورهٔ مالی «%s» بسته است؛ سند در این دوره ثبت نمی‌شود.", title)), nil
	}

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`,
		fmt.Sprintf("gl_voucher:%d", uid)); err != nil {
		return PostResult{}, err
	}
	var voucherNo int64
	if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX("voucherNo"), 0) + 1 FROM gl_vouchers WHERE "universityId" = $1`,
		uid).Scan(&voucherNo); err != nil {
		return PostResult{}, err
	}
	if voucherNo <= 0 {
		return PostResult{}, errors.New("محاسبهٔ شمارهٔ سند نامعتبر بود.")
	}

	var voucherID, insertedNo int64
	err = tx.QueryRow(ctx, `
		INSERT INTO gl_vouchers (
		  "universityId", "voucherNo", "voucherDate", "periodId", source, "sourceRef",
		  description, status, "totalDebit", "totalCredit", "createdByUserId", "postedAt")
		VALUES ($1::integer, $2::bigint, $3::date, $4::integer, $5::varchar, $6::varchar,
		        $7::varchar, 'POSTED', $8::numeric, $9::numeric, $10::integer, now())
		ON CONFLICT ("universityId", source, "sourceRef") DO NOTHING
		RETURNING id, "voucherNo"`,
		uid, voucherNo, iso, periodID, source, sourceRef, headerDesc,
		strconv.FormatInt(totalDebit, 10), strconv.FormatInt(totalCredit, 10), createdBy).
		Scan(&voucherID, &insertedNo)
	if errors.Is(err, pgx.ErrNoRows) {
		return failResult("DUPLICATE", fmt.Sprintf("سندی با همین منبع و مرجع («%s») قبلاً ثبت شده است؛ ثبتِ دوباره انجام نشد.", sourceRef)), nil
	}
	if err != nil {
		return PostResult{}, err
	}

	var sb strings.Builder
	sb.WriteString(`INSERT INTO gl_voucher_lines ("voucherId", "accountId", debit, credit, description, "studentId", "termId") VALUES `)
	args := []any{}
	for i, l := range lines {
		if i > 0 {
			sb.WriteString(", ")
		}
		base := len(args)
		fmt.Fprintf(&sb, "($%d::integer, $%d::integer, $%d::numeric, $%d::numeric, $%d::varchar, $%d::integer, $%d::integer)",
			base+1, base+2, base+3, base+4, base+5, base+6, base+7)
		args = append(args, voucherID, accountIDs[l.accountCode],
			strconv.FormatInt(l.debit, 10), strconv.FormatInt(l.credit, 10),
			l.description, l.studentID, l.termID)
	}
	if _, err := tx.Exec(ctx, sb.String(), args...); err != nil {
		return PostResult{}, err
	}
	return PostResult{OK: true, VoucherID: voucherID, VoucherNo: insertedNo}, nil
}

// LedgerSides resolves debit/credit account codes for a ledger row type:
// active rule first, then canonical-group fallback (posting.ts postLedgerRow).
// ok=false → unknown type (NO_ACCOUNT, no write).
func LedgerSides(typ string, rule *PostingRule, negative bool) (debitCode, creditCode string, ok bool) {
	t := strings.ToUpper(strings.TrimSpace(typ))
	switch {
	case rule != nil:
		debitCode, creditCode = rule.DebitAccountCode, rule.CreditAccountCode
	case contains(finance.DebtLedgerTypes, t):
		debitCode, creditCode = "1101", "4001"
	case contains(finance.DiscountLedgerTypes, t):
		debitCode, creditCode = "4101", "1101"
	case contains(finance.PaidLedgerTypes, t):
		debitCode, creditCode = "1002", "1101"
	default:
		return "", "", false
	}
	if negative {
		debitCode, creditCode = creditCode, debitCode
	}
	return debitCode, creditCode, true
}

func contains(list []string, v string) bool {
	for _, s := range list {
		if s == v {
			return true
		}
	}
	return false
}

type LedgerRowInput struct {
	ID              int64
	UniversityID    int64
	StudentID       *int64
	TermID          *int64
	TransactionType string
	Amount          int64 // signed integer rials; negative = reversal row
	CreatedAtISO    string
	Description     *string
	Source          string // LEDGER (default) | BACKFILL
	CreatedByUserID *int64
}

// PostLedgerRow converts one student_ledger row into a double-entry voucher.
func PostLedgerRow(ctx context.Context, pool *pgxpool.Pool, row LedgerRowInput) PostResult {
	if row.UniversityID <= 0 {
		return failResult("INVALID", "شناسهٔ دانشگاه نامعتبر است.")
	}
	if row.ID <= 0 {
		return failResult("INVALID", "شناسهٔ ردیفِ دفتر مالی نامعتبر است.")
	}
	typ := strings.ToUpper(strings.TrimSpace(row.TransactionType))
	if typ == "" {
		return failResult("INVALID", "نوعِ تراکنشِ ردیفِ دفتر مالی خالی است.")
	}
	if row.Amount == 0 {
		return failResult("INVALID", fmt.Sprintf("ردیفِ شمارهٔ %s مبلغِ صفر دارد؛ سندی برای آن ساخته نشد.", faNum(row.ID)))
	}
	amount := row.Amount
	swap := amount < 0
	if swap {
		amount = -amount
	}
	if err := EnsureDefaultRules(ctx, pool, row.UniversityID); err != nil {
		return PostResult{OK: false, Error: "آماده‌سازیِ قواعدِ ثبتِ سند ناموفق بود؛ سندی ثبت نشد."}
	}
	rule, err := GetRule(ctx, pool, row.UniversityID, typ)
	if err != nil {
		return PostResult{OK: false, Error: "آماده‌سازیِ قواعدِ ثبتِ سند ناموفق بود؛ سندی ثبت نشد."}
	}
	debitCode, creditCode, ok := LedgerSides(typ, rule, swap)
	if !ok {
		return failResult("NO_ACCOUNT", fmt.Sprintf("نوعِ تراکنشِ «%s» در قواعدِ ثبتِ این دانشگاه شناخته نشده است؛ ردیفِ شمارهٔ %s ثبت نشد.",
			typ, faNum(row.ID)))
	}
	source := "LEDGER"
	if row.Source == "BACKFILL" {
		source = "BACKFILL"
	}
	lineDesc := ""
	if row.Description != nil {
		lineDesc = truncateRunes(strings.TrimSpace(*row.Description), 200)
	}
	if lineDesc == "" {
		lineDesc = "ثبتِ خودکار از دفتر مالی — " + typ
	}
	return PostVoucher(ctx, pool, PostVoucherInput{
		UniversityID:    row.UniversityID,
		VoucherDate:     row.CreatedAtISO,
		Description:     lineDesc,
		Source:          source,
		SourceRef:       fmt.Sprintf("ledger:%d", row.ID),
		CreatedByUserID: row.CreatedByUserID,
		Lines: []PostLine{
			{AccountCode: debitCode, Debit: amount, Description: lineDesc, StudentID: row.StudentID, TermID: row.TermID},
			{AccountCode: creditCode, Credit: amount, Description: lineDesc, StudentID: row.StudentID, TermID: row.TermID},
		},
	})
}

// ReverseVoucher mirrors a POSTED voucher and marks the original REVERSED,
// in one transaction with the original row locked FOR UPDATE. The caller
// (admin action) must already have university-scoped the voucher.
func ReverseVoucher(ctx context.Context, pool *pgxpool.Pool, voucherID int64, reason string, actorUserID *int64) PostResult {
	if voucherID <= 0 {
		return failResult("INVALID", "شمارهٔ سند نامعتبر است.")
	}
	why := truncateRunes(strings.TrimSpace(reason), 200)
	if why == "" {
		return failResult("INVALID", "دلیلِ برگشتِ سند الزامی است.")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return PostResult{OK: false, Error: "برگشتِ سند به دلیلِ خطای داخلی انجام نشد؛ هیچ تغییری ذخیره نشد."}
	}
	defer tx.Rollback(ctx)

	var uid, voucherNo int64
	var voucherDate, status string
	var periodID *int64
	err = tx.QueryRow(ctx, `
		SELECT id, "universityId", "voucherNo", TO_CHAR("voucherDate", 'YYYY-MM-DD'), "periodId", status
		  FROM gl_vouchers WHERE id = $1 FOR UPDATE`, voucherID).
		Scan(new(int64), &uid, &voucherNo, &voucherDate, &periodID, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return failResult("INVALID", fmt.Sprintf("سندِ شمارهٔ %s یافت نشد.", faNum(voucherID)))
	}
	if err != nil {
		return PostResult{OK: false, Error: "برگشتِ سند به دلیلِ خطای داخلی انجام نشد؛ هیچ تغییری ذخیره نشد."}
	}
	st := strings.ToUpper(strings.TrimSpace(status))
	if st == "REVERSED" {
		return failResult("INVALID", fmt.Sprintf("سندِ شمارهٔ %s قبلاً برگشت خورده است.", faNum(voucherNo)))
	}
	if st != "POSTED" {
		return failResult("INVALID", fmt.Sprintf("فقط اسنادِ ثبت‌شده قابلِ برگشت هستند؛ سندِ شمارهٔ %s ثبت‌شده نیست.", faNum(voucherNo)))
	}
	iso := NormalizeISODate(voucherDate)
	if iso == "" {
		return failResult("INVALID", fmt.Sprintf("تاریخِ سندِ شمارهٔ %s نامعتبر است.", faNum(voucherNo)))
	}
	pid := int64(0)
	if periodID != nil {
		pid = *periodID
	}
	if pid <= 0 {
		pid, err = EnsurePeriod(ctx, tx, uid, iso)
		if err != nil {
			return PostResult{OK: false, Error: "برگشتِ سند به دلیلِ خطای داخلی انجام نشد؛ هیچ تغییری ذخیره نشد."}
		}
	}
	pStatus, pTitle := readPeriod(ctx, tx, pid)
	if pStatus == "CLOSED" {
		if pTitle == "" {
			pTitle = "#" + faNum(pid)
		}
		return failResult("PERIOD_CLOSED", fmt.Sprintf("دورهٔ مالی «%s» بسته است؛ سند در این دوره ثبت نمی‌شود.", pTitle))
	}

	rows, err := tx.Query(ctx, `
		SELECT l.debit::text, l.credit::text, l.description, l."studentId", l."termId", a.code
		  FROM gl_voucher_lines l JOIN gl_accounts a ON a.id = l."accountId"
		 WHERE l."voucherId" = $1 ORDER BY l.id`, voucherID)
	if err != nil {
		return PostResult{OK: false, Error: "برگشتِ سند به دلیلِ خطای داخلی انجام نشد؛ هیچ تغییری ذخیره نشد."}
	}
	var mirror []PostLine
	for rows.Next() {
		var debitS, creditS, code string
		var desc *string
		var studentID, termID *int64
		if err := rows.Scan(&debitS, &creditS, &desc, &studentID, &termID, &code); err != nil {
			rows.Close()
			return PostResult{OK: false, Error: "برگشتِ سند به دلیلِ خطای داخلی انجام نشد؛ هیچ تغییری ذخیره نشد."}
		}
		debit := parseRialText(creditS)
		credit := parseRialText(debitS)
		if debit == 0 && credit == 0 {
			continue
		}
		d := ""
		if desc != nil {
			d = *desc
		}
		mirror = append(mirror, PostLine{
			AccountCode: code, Debit: debit, Credit: credit, Description: d,
			StudentID: studentID, TermID: termID,
		})
	}
	rows.Close()
	if len(mirror) < 2 {
		return failResult("INVALID", fmt.Sprintf("سندِ شمارهٔ %s ردیفِ کافی برای برگشت ندارد.", faNum(voucherNo)))
	}

	lines, totalDebit, totalCredit, bad := NormalizeLines(mirror)
	if bad != nil {
		return *bad
	}
	res, err := postVoucherTx(ctx, tx, uid, iso, "MANUAL", fmt.Sprintf("reverse:%d", voucherID),
		truncateRunes(fmt.Sprintf("برگشتِ سندِ شمارهٔ %s — %s", faNum(voucherNo), why), 300),
		optionalID(actorUserID), lines, totalDebit, totalCredit)
	if err != nil || !res.OK {
		if err != nil {
			return PostResult{OK: false, Error: "برگشتِ سند به دلیلِ خطای داخلی انجام نشد؛ هیچ تغییری ذخیره نشد."}
		}
		return res
	}
	if _, err := tx.Exec(ctx, `UPDATE gl_vouchers SET status = 'REVERSED', "reversedByVoucherId" = $2::integer WHERE id = $1`,
		voucherID, res.VoucherID); err != nil {
		return PostResult{OK: false, Error: "برگشتِ سند به دلیلِ خطای داخلی انجام نشد؛ هیچ تغییری ذخیره نشد."}
	}
	if err := tx.Commit(ctx); err != nil {
		return PostResult{OK: false, Error: "برگشتِ سند به دلیلِ خطای داخلی انجام نشد؛ هیچ تغییری ذخیره نشد."}
	}
	return res
}

func parseRialText(s string) int64 {
	f, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) || f != math.Trunc(f) || f < 0 {
		return 0
	}
	return int64(f)
}

// ── trial balance ──

type TrialRow struct {
	Code    string  `json:"code"`
	Name    string  `json:"name"`
	Type    string  `json:"type"`
	Debit   float64 `json:"debit"`
	Credit  float64 `json:"credit"`
	Balance float64 `json:"balance"`
}

func TrialBalance(ctx context.Context, pool *pgxpool.Pool, universityID int64, from, to string) ([]TrialRow, error) {
	out := []TrialRow{}
	if universityID <= 0 {
		return out, nil
	}
	conds := []string{`v."universityId" = $1`, `v.status = 'POSTED'`}
	args := []any{universityID}
	if f := NormalizeISODate(from); f != "" {
		args = append(args, f)
		conds = append(conds, fmt.Sprintf(`v."voucherDate" >= $%d::date`, len(args)))
	}
	if t := NormalizeISODate(to); t != "" {
		args = append(args, t)
		conds = append(conds, fmt.Sprintf(`v."voucherDate" <= $%d::date`, len(args)))
	}
	rows, err := pool.Query(ctx, `
		SELECT a.code, a.name, a.type,
		       COALESCE(SUM(l.debit), 0)::float8,
		       COALESCE(SUM(l.credit), 0)::float8,
		       (COALESCE(SUM(l.debit), 0) - COALESCE(SUM(l.credit), 0))::float8
		  FROM gl_voucher_lines l
		  JOIN gl_vouchers v ON v.id = l."voucherId"
		  JOIN gl_accounts a ON a.id = l."accountId"
		 WHERE `+strings.Join(conds, " AND ")+`
		 GROUP BY a.id, a.code, a.name, a.type
		 ORDER BY a.code, a.id`, args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var r TrialRow
		if err := rows.Scan(&r.Code, &r.Name, &r.Type, &r.Debit, &r.Credit, &r.Balance); err == nil {
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

// ── backfill + reconciliation ──

type BackfillOptions struct {
	UniversityID    int64
	FromVoucherDate string
	ToVoucherDate   string
	TermCode        string
	DryRun          bool
	BatchSize       int
	MaxRows         int
}

type BackfillSample struct {
	LedgerID int64  `json:"ledgerId"`
	Error    string `json:"error"`
}

type UnmatchedType struct {
	TransactionType string `json:"transactionType"`
	Rows            int    `json:"rows"`
}

type BackfillResult struct {
	Scanned        int              `json:"scanned"`
	Posted         int              `json:"posted"`
	Skipped        int              `json:"skipped"`
	Failed         int              `json:"failed"`
	UnmatchedTypes []UnmatchedType  `json:"unmatchedTypes"`
	Samples        []BackfillSample `json:"samples"`
	DurationMs     int64            `json:"durationMs"`
}

type Reconciliation struct {
	LedgerRows             int64 `json:"ledgerRows"`
	PostedVouchers         int64 `json:"postedVouchers"`
	UnmatchedLedgerRows    int64 `json:"unmatchedLedgerRows"`
	UnbalancedVouchers     int64 `json:"unbalancedVouchers"`
	ClosedPeriodViolations int64 `json:"closedPeriodViolations"`
	DuplicateSourceRefs    int64 `json:"duplicateSourceRefs"`
}

func clampPositive(value, max, fallback int) int {
	if value <= 0 {
		return fallback
	}
	if value > max {
		return max
	}
	return value
}

type backfillRow struct {
	id              int64
	studentID       *int64
	termID          *int64
	transactionType string
	amount          *int64 // truncated like Next toAmount; nil = null/invalid
	createdAtISO    string
	description     *string
}

type backfillStats struct {
	mu            sync.Mutex
	scanned       int
	posted        int
	skipped       int
	failed        int
	zeroAmount    int
	duplicates    int
	closedPeriods int
	unbalanced    int
	debitSum      int64
	creditSum     int64
	unmatched     map[string]int
	samples       []BackfillSample
}

func (s *backfillStats) sample(id int64, msg string) {
	if len(s.samples) >= 20 {
		return
	}
	if msg == "" {
		msg = "خطای نامشخص در ثبت سند."
	}
	s.samples = append(s.samples, BackfillSample{LedgerID: id, Error: msg})
}

func (s *backfillStats) recordUnmatched(txn string) {
	label := strings.TrimSpace(txn)
	if label == "" {
		label = "(بدون نوع)"
	}
	s.unmatched[label]++
}

func ledgerWhereSQL(from, to, termCode string, args *[]any) string {
	conds := []string{`sl."universityId" = $1`, `sl.id > $2`}
	if from != "" {
		*args = append(*args, from)
		conds = append(conds, fmt.Sprintf(`sl."createdAt"::date >= $%d::date`, len(*args)))
	}
	if to != "" {
		*args = append(*args, to)
		conds = append(conds, fmt.Sprintf(`sl."createdAt"::date <= $%d::date`, len(*args)))
	}
	if termCode != "" {
		*args = append(*args, termCode)
		conds = append(conds, fmt.Sprintf(`sl."termId" IN (
			SELECT t.id FROM academic_terms t
			 WHERE t."universityId" = $1 AND t."termCode" = $%d)`, len(*args)))
	}
	return strings.Join(conds, " AND ")
}

// RebuildGlFromLedger ports rebuildGlFromLedger (keyset pagination, dry-run
// writes nothing and does not seed the chart).
func RebuildGlFromLedger(ctx context.Context, pool *pgxpool.Pool, opts BackfillOptions) (*BackfillResult, error) {
	started := time.Now()
	uid := opts.UniversityID
	if uid <= 0 {
		return nil, errors.New("شناسهٔ دانشگاه نامعتبر است.")
	}
	batchSize := clampPositive(opts.BatchSize, 5000, 1000)
	maxRows := clampPositive(opts.MaxRows, 5000000, 200000)
	from, to := "", ""
	if strings.TrimSpace(opts.FromVoucherDate) != "" {
		from = NormalizeISODate(opts.FromVoucherDate)
		if from == "" || len(strings.TrimSpace(opts.FromVoucherDate)) != 10 {
			return nil, errors.New("تاریخِ شروع یک تاریخِ معتبر نیست.")
		}
	}
	if strings.TrimSpace(opts.ToVoucherDate) != "" {
		to = NormalizeISODate(opts.ToVoucherDate)
		if to == "" || len(strings.TrimSpace(opts.ToVoucherDate)) != 10 {
			return nil, errors.New("تاریخِ پایان یک تاریخِ معتبر نیست.")
		}
	}
	if from != "" && to != "" && from > to {
		return nil, errors.New("بازهٔ تاریخ نامعتبر است: تاریخِ شروع بعد از تاریخِ پایان است.")
	}
	termCode := strings.TrimSpace(opts.TermCode)

	stats := &backfillStats{unmatched: map[string]int{}, samples: []BackfillSample{}}

	if !opts.DryRun {
		if err := EnsureDefaultChart(ctx, pool, uid); err != nil {
			return nil, errors.New("آماده‌سازیِ کدینگِ حساب‌ها ناموفق بود؛ بازسازیِ دفتر کل انجام نشد.")
		}
	}

	// Active rules + chart snapshot (one query each).
	rules := map[string]PostingRule{}
	{
		rows, err := pool.Query(ctx, `
			SELECT "eventKey", "debitAccountCode", "creditAccountCode" FROM gl_posting_rules
			 WHERE "universityId" = $1 AND "isActive" = 1`, uid)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var r PostingRule
			if err := rows.Scan(&r.EventKey, &r.DebitAccountCode, &r.CreditAccountCode); err == nil {
				rules[r.EventKey] = r
			}
		}
		rows.Close()
	}
	type accountInfo struct{ active, postable bool }
	accounts := map[string]accountInfo{}
	{
		rows, err := pool.Query(ctx, `
			SELECT code, "isActive", "isPostable" FROM gl_accounts WHERE "universityId" = $1`, uid)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var code string
			var isActive, isPostable *int
			if err := rows.Scan(&code, &isActive, &isPostable); err == nil {
				accounts[code] = accountInfo{
					active:   isActive != nil && *isActive == 1,
					postable: isPostable != nil && *isPostable == 1,
				}
			}
		}
		rows.Close()
	}
	closedTitles := map[string]bool{}
	if opts.DryRun {
		rows, err := pool.Query(ctx, `
			SELECT title FROM gl_periods WHERE "universityId" = $1 AND status = 'CLOSED'`, uid)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var title string
			if err := rows.Scan(&title); err == nil {
				closedTitles[title] = true
			}
		}
		rows.Close()
	}

	concurrency := 1
	if !opts.DryRun {
		if raw, err := strconv.Atoi(os.Getenv("GL_BACKFILL_CONCURRENCY")); err == nil && raw >= 1 {
			concurrency = raw
			if concurrency > 8 {
				concurrency = 8
			}
		}
	}

	var lastID int64
	if from != "" || termCode != "" {
		args := []any{uid, int64(0)}
		where := ledgerWhereSQL(from, to, termCode, &args)
		var first int64
		err := pool.QueryRow(ctx, `SELECT sl.id FROM student_ledger sl WHERE `+where+` ORDER BY sl.id LIMIT 1`, args...).Scan(&first)
		if err == nil {
			lastID = first - 1
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
	}

	for stats.scanned < maxRows {
		limit := batchSize
		if rem := maxRows - stats.scanned; rem < limit {
			limit = rem
		}
		args := []any{uid, lastID}
		where := ledgerWhereSQL(from, to, termCode, &args)
		args = append(args, limit)
		rows, err := pool.Query(ctx, `
			SELECT sl.id, sl."studentId", sl."termId", sl."transactionType",
			       sl.amount::text, sl."createdAt"::text, sl.description
			  FROM student_ledger sl WHERE `+where+`
			 ORDER BY sl.id LIMIT $`+strconv.Itoa(len(args)), args...)
		if err != nil {
			return nil, err
		}
		var batch []backfillRow
		for rows.Next() {
			var r backfillRow
			var amountText, createdText *string
			var txn *string
			if err := rows.Scan(&r.id, &r.studentID, &r.termID, &txn, &amountText, &createdText, &r.description); err != nil {
				continue
			}
			if txn != nil {
				r.transactionType = *txn
			}
			if amountText != nil {
				if f, err := strconv.ParseFloat(strings.TrimSpace(*amountText), 64); err == nil &&
					!math.IsNaN(f) && !math.IsInf(f, 0) {
					v := int64(math.Trunc(f))
					r.amount = &v
				}
			}
			if createdText != nil {
				r.createdAtISO = *createdText
			}
			batch = append(batch, r)
		}
		rows.Close()
		if len(batch) == 0 {
			break
		}
		lastID = batch[len(batch)-1].id
		stats.scanned += len(batch)

		if opts.DryRun {
			existing := map[string]bool{}
			erows, err := pool.Query(ctx, `
				SELECT "sourceRef" FROM gl_vouchers
				 WHERE "universityId" = $1 AND source IN ('LEDGER', 'BACKFILL')
				   AND "sourceRef" LIKE 'ledger:%'
				   AND "sourceRef" ~ '^ledger:[0-9]+$'
				   AND substring("sourceRef" from 8)::bigint BETWEEN $2 AND $3`,
				uid, batch[0].id, batch[len(batch)-1].id)
			if err != nil {
				return nil, err
			}
			for erows.Next() {
				var ref string
				if err := erows.Scan(&ref); err == nil {
					existing[ref] = true
				}
			}
			erows.Close()

			for _, row := range batch {
				txn := strings.TrimSpace(row.transactionType)
				if row.amount == nil || *row.amount == 0 {
					stats.skipped++
					stats.zeroAmount++
					continue
				}
				if existing[fmt.Sprintf("ledger:%d", row.id)] {
					stats.skipped++
					stats.duplicates++
					continue
				}
				rule, ok := rules[txn]
				if !ok {
					stats.failed++
					stats.recordUnmatched(txn)
					stats.sample(row.id, "قاعدهٔ ثبت برای این نوع تراکنش تعریف نشده است.")
					continue
				}
				debit, dok := accounts[rule.DebitAccountCode]
				credit, cok := accounts[rule.CreditAccountCode]
				if !dok || !cok || !debit.active || !credit.active || !debit.postable || !credit.postable {
					stats.failed++
					stats.recordUnmatched(txn)
					stats.sample(row.id, "حسابِ بدهکار یا بستانکارِ این قاعده در کدینگ یافت نشد یا غیرفعال است.")
					continue
				}
				if title := MonthTitleOf(row.createdAtISO); title != "" && closedTitles[title] {
					stats.skipped++
					stats.closedPeriods++
					continue
				}
				stats.debitSum += *row.amount
				stats.creditSum += *row.amount
				stats.posted++
			}
		} else {
			process := func(row backfillRow) {
				txn := strings.TrimSpace(row.transactionType)
				stats.mu.Lock()
				if row.amount == nil || *row.amount == 0 {
					stats.skipped++
					stats.zeroAmount++
					stats.mu.Unlock()
					return
				}
				if len(rules) > 0 {
					if _, ok := rules[txn]; !ok {
						stats.failed++
						stats.recordUnmatched(txn)
						stats.sample(row.id, "قاعدهٔ ثبت برای این نوع تراکنش تعریف نشده است.")
						stats.mu.Unlock()
						return
					}
				}
				amount := *row.amount
				stats.mu.Unlock()

				res := PostLedgerRow(ctx, pool, LedgerRowInput{
					ID: row.id, UniversityID: uid, StudentID: row.studentID, TermID: row.termID,
					TransactionType: txn, Amount: amount, CreatedAtISO: row.createdAtISO,
					Description: row.description, Source: "BACKFILL",
				})
				stats.mu.Lock()
				defer stats.mu.Unlock()
				switch {
				case res.OK:
					stats.posted++
					stats.debitSum += amount
					stats.creditSum += amount
				case res.Code == "DUPLICATE":
					stats.skipped++
					stats.duplicates++
				case res.Code == "PERIOD_CLOSED":
					stats.skipped++
					stats.closedPeriods++
				case res.Code == "NO_ACCOUNT":
					stats.failed++
					stats.recordUnmatched(txn)
					msg := res.Error
					if msg == "" {
						msg = "حسابِ متناظر در کدینگ یافت نشد."
					}
					stats.sample(row.id, msg)
				default:
					stats.failed++
					msg := res.Error
					if msg == "" {
						msg = "ثبتِ سند ناموفق بود."
					}
					stats.sample(row.id, msg)
				}
			}
			if concurrency <= 1 {
				for _, row := range batch {
					process(row)
				}
			} else {
				var wg sync.WaitGroup
				sem := make(chan struct{}, concurrency)
				for _, row := range batch {
					wg.Add(1)
					sem <- struct{}{}
					go func(r backfillRow) {
						defer wg.Done()
						defer func() { <-sem }()
						process(r)
					}(row)
				}
				wg.Wait()
			}
		}
		if len(batch) < limit {
			break
		}
	}

	unmatched := []UnmatchedType{}
	for t, n := range stats.unmatched {
		unmatched = append(unmatched, UnmatchedType{TransactionType: t, Rows: n})
	}
	sort.Slice(unmatched, func(i, j int) bool {
		if unmatched[i].Rows != unmatched[j].Rows {
			return unmatched[i].Rows > unmatched[j].Rows
		}
		return unmatched[i].TransactionType < unmatched[j].TransactionType
	})
	samples := stats.samples
	if len(samples) > 20 {
		samples = samples[:20]
	}
	return &BackfillResult{
		Scanned: stats.scanned, Posted: stats.posted, Skipped: stats.skipped, Failed: stats.failed,
		UnmatchedTypes: unmatched, Samples: samples,
		DurationMs: time.Since(started).Milliseconds(),
	}, nil
}

// GlReconciliation ports glReconciliation — six independent counts.
func GlReconciliation(ctx context.Context, pool *pgxpool.Pool, universityID int64) (*Reconciliation, error) {
	if universityID <= 0 {
		return nil, errors.New("شناسهٔ دانشگاه نامعتبر است.")
	}
	count := func(sql string) (int64, error) {
		var c int64
		err := pool.QueryRow(ctx, sql, universityID).Scan(&c)
		return c, err
	}
	var r Reconciliation
	var err error
	if r.LedgerRows, err = count(`SELECT count(*)::bigint FROM student_ledger sl WHERE sl."universityId" = $1`); err != nil {
		return nil, err
	}
	if r.PostedVouchers, err = count(`SELECT count(*)::bigint FROM gl_vouchers v
		WHERE v."universityId" = $1 AND v.source IN ('LEDGER', 'BACKFILL')`); err != nil {
		return nil, err
	}
	if r.UnmatchedLedgerRows, err = count(`SELECT count(*)::bigint FROM student_ledger sl
		WHERE sl."universityId" = $1 AND NOT EXISTS (
		  SELECT 1 FROM gl_vouchers v
		   WHERE v."universityId" = sl."universityId"
		     AND v.source IN ('LEDGER', 'BACKFILL')
		     AND v."sourceRef" = 'ledger:' || sl.id::text)`); err != nil {
		return nil, err
	}
	if r.UnbalancedVouchers, err = count(`SELECT count(*)::bigint FROM gl_vouchers v
		WHERE v."universityId" = $1 AND v.status = 'POSTED' AND v."totalDebit" <> v."totalCredit"`); err != nil {
		return nil, err
	}
	if r.ClosedPeriodViolations, err = count(`SELECT count(*)::bigint FROM gl_vouchers v
		JOIN gl_periods p ON p.id = v."periodId"
		WHERE v."universityId" = $1 AND v.status = 'POSTED'
		  AND p."universityId" = v."universityId" AND p.status = 'CLOSED'`); err != nil {
		return nil, err
	}
	if r.DuplicateSourceRefs, err = count(`SELECT count(*)::bigint FROM (
		SELECT 1 FROM gl_vouchers v WHERE v."universityId" = $1
		 GROUP BY v.source, v."sourceRef" HAVING count(*) > 1) d`); err != nil {
		return nil, err
	}
	return &r, nil
}
