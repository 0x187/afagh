// ═══ GL accounting admin — port of admin/accounting page + actions (0142) ═══
package admin

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"backend-go/internal/accounting"
	"backend-go/internal/session"
)

// ── page data ──

type GlAccountRow struct {
	ID         int64  `json:"id"`
	Code       string `json:"code"`
	Name       string `json:"name"`
	Type       string `json:"type"`
	NormalSide string `json:"normalSide"`
	ParentID   *int64 `json:"parentId"`
	Level      int    `json:"level"`
	IsActive   bool   `json:"isActive"`
	IsPostable bool   `json:"isPostable"`
}

type GlPeriodRow struct {
	ID        int64   `json:"id"`
	Title     string  `json:"title"`
	StartDate string  `json:"startDate"`
	EndDate   string  `json:"endDate"`
	Status    string  `json:"status"`
	ClosedAt  *string `json:"closedAt"`
}

type GlVoucherLineRow struct {
	ID           int64   `json:"id"`
	AccountCode  string  `json:"accountCode"`
	AccountName  string  `json:"accountName"`
	Debit        float64 `json:"debit"`
	Credit       float64 `json:"credit"`
	Description  *string `json:"description"`
	StudentLabel *string `json:"studentLabel"`
	TermCode     *string `json:"termCode"`
}

type GlVoucherRow struct {
	ID          int64              `json:"id"`
	VoucherNo   int64              `json:"voucherNo"`
	VoucherDate string             `json:"voucherDate"`
	Description *string            `json:"description"`
	Status      string             `json:"status"`
	Source      string             `json:"source"`
	TotalDebit  float64            `json:"totalDebit"`
	TotalCredit float64            `json:"totalCredit"`
	LineCount   int                `json:"lineCount"`
	Lines       []GlVoucherLineRow `json:"lines"`
}

type GlRuleRow struct {
	EventKey          string  `json:"eventKey"`
	DebitAccountCode  string  `json:"debitAccountCode"`
	CreditAccountCode string  `json:"creditAccountCode"`
	DebitName         *string `json:"debitName"`
	CreditName        *string `json:"creditName"`
	IsActive          bool    `json:"isActive"`
}

type GlTrial struct {
	PeriodTitle  *string               `json:"periodTitle"`
	From         *string               `json:"from"`
	To           *string               `json:"to"`
	Debit        float64               `json:"debit"`
	Credit       float64               `json:"credit"`
	AccountCount int                   `json:"accountCount"`
	Rows         []accounting.TrialRow `json:"rows"`
}

type AccountingPage struct {
	Locked           bool                       `json:"locked"`
	UniversityTitle  string                     `json:"universityTitle"`
	TodayIso         string                     `json:"todayIso"`
	CanReopen        bool                       `json:"canReopen"`
	OpeningThisMonth bool                       `json:"openingThisMonth"`
	Accounts         []GlAccountRow             `json:"accounts"`
	Periods          []GlPeriodRow              `json:"periods"`
	Vouchers         []GlVoucherRow             `json:"vouchers"`
	Rules            []GlRuleRow                `json:"rules"`
	Reconciliation   *accounting.Reconciliation `json:"reconciliation"`
	Trial            GlTrial                    `json:"trial"`
}

// GetAccountingPage ports admin/accounting/page.tsx. Fail-closed: without a
// real university nothing is read or written (Locked=true).
func (s *Service) GetAccountingPage(ctx context.Context, user *session.User, cookie string) (*AccountingPage, error) {
	now := time.Now()
	todayIso := now.Format("2006-01-02")
	page := &AccountingPage{
		TodayIso: todayIso,
		Accounts: []GlAccountRow{}, Periods: []GlPeriodRow{},
		Vouchers: []GlVoucherRow{}, Rules: []GlRuleRow{},
		Trial: GlTrial{Rows: []accounting.TrialRow{}},
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		page.Locked = true
		return page, nil
	}
	uid := *uniID
	page.CanReopen = hasAnyRole(user, []string{"ADMIN"})
	_ = s.DB.Pool.QueryRow(ctx, `select title from universities where id = $1`, uid).Scan(&page.UniversityTitle)
	if page.UniversityTitle == "" {
		page.UniversityTitle = "—"
	}

	// Default chart/rules are idempotent; failure must not 500 the page.
	_ = accounting.EnsureDefaultChart(ctx, s.DB.Pool, uid)
	_ = accounting.EnsureDefaultRules(ctx, s.DB.Pool, uid)

	_, monthStart, monthEnd := monthRangeOf(todayIso)

	// Accounts ordered by code.
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, code, name, type, "normalSide", "parentId", coalesce(level,1),
		       coalesce("isActive",0), coalesce("isPostable",0)
		  from gl_accounts where "universityId" = $1 order by code`, uid); err == nil {
		for rows.Next() {
			var a GlAccountRow
			var isActive, isPostable int
			if err := rows.Scan(&a.ID, &a.Code, &a.Name, &a.Type, &a.NormalSide,
				&a.ParentID, &a.Level, &isActive, &isPostable); err == nil {
				a.IsActive = isActive == 1
				a.IsPostable = isPostable == 1
				page.Accounts = append(page.Accounts, a)
			}
		}
		rows.Close()
	}
	accountByCode := map[string]GlAccountRow{}
	for _, a := range page.Accounts {
		accountByCode[a.Code] = a
	}

	// Periods, latest 36.
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, title, "startDate"::text, "endDate"::text, status,
		       to_char("closedAt" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
		  from gl_periods where "universityId" = $1
		 order by "startDate" desc limit 36`, uid); err == nil {
		for rows.Next() {
			var p GlPeriodRow
			if err := rows.Scan(&p.ID, &p.Title, &p.StartDate, &p.EndDate, &p.Status, &p.ClosedAt); err == nil {
				if p.Status != "CLOSED" {
					p.Status = "OPEN"
				}
				page.Periods = append(page.Periods, p)
			}
		}
		rows.Close()
	}

	// Vouchers, latest 100, with line count; lines joined for detail.
	voucherIndex := map[int64]int{}
	if rows, err := s.DB.Pool.Query(ctx, `
		select v.id, v."voucherNo", v."voucherDate"::text, v.description, v.status, v.source,
		       coalesce(v."totalDebit",0)::float8, coalesce(v."totalCredit",0)::float8,
		       count(l.id)::int
		  from gl_vouchers v
		  left join gl_voucher_lines l on l."voucherId" = v.id
		 where v."universityId" = $1
		 group by v.id
		 order by v."voucherDate" desc, v."voucherNo" desc
		 limit 100`, uid); err == nil {
		for rows.Next() {
			var v GlVoucherRow
			v.Lines = []GlVoucherLineRow{}
			if err := rows.Scan(&v.ID, &v.VoucherNo, &v.VoucherDate, &v.Description, &v.Status,
				&v.Source, &v.TotalDebit, &v.TotalCredit, &v.LineCount); err == nil {
				voucherIndex[v.ID] = len(page.Vouchers)
				page.Vouchers = append(page.Vouchers, v)
			}
		}
		rows.Close()
	}
	if len(page.Vouchers) > 0 {
		ids := make([]int64, 0, len(page.Vouchers))
		for _, v := range page.Vouchers {
			ids = append(ids, v.ID)
		}
		if rows, err := s.DB.Pool.Query(ctx, `
			select l.id, l."voucherId", a.code, a.name,
			       coalesce(l.debit,0)::float8, coalesce(l.credit,0)::float8, l.description,
			       st."studentCode", p."canonicalFirstName", p."canonicalLastName", t."termCode"
			  from gl_voucher_lines l
			  join gl_accounts a on a.id = l."accountId"
			  left join students st on st.id = l."studentId"
			  left join persons p on p.id = st."personId"
			  left join academic_terms t on t.id = l."termId"
			 where l."voucherId" = any($1)
			 order by l."voucherId", l.id`, ids); err == nil {
			for rows.Next() {
				var line GlVoucherLineRow
				var voucherID int64
				var studentCode, firstName, lastName *string
				if err := rows.Scan(&line.ID, &voucherID, &line.AccountCode, &line.AccountName,
					&line.Debit, &line.Credit, &line.Description,
					&studentCode, &firstName, &lastName, &line.TermCode); err == nil {
					if studentCode != nil && *studentCode != "" {
						name := strings.TrimSpace(strVal(firstName) + " " + strVal(lastName))
						if name == "" {
							name = "—"
						}
						label := fmt.Sprintf("%s (%s)", name, *studentCode)
						line.StudentLabel = &label
					}
					if idx, ok := voucherIndex[voucherID]; ok {
						page.Vouchers[idx].Lines = append(page.Vouchers[idx].Lines, line)
					}
				}
			}
			rows.Close()
		}
	}

	// Posting rules ordered by eventKey, with account names.
	if rows, err := s.DB.Pool.Query(ctx, `
		select "eventKey", "debitAccountCode", "creditAccountCode", coalesce("isActive",0)
		  from gl_posting_rules where "universityId" = $1 order by "eventKey"`, uid); err == nil {
		for rows.Next() {
			var r GlRuleRow
			var isActive int
			if err := rows.Scan(&r.EventKey, &r.DebitAccountCode, &r.CreditAccountCode, &isActive); err == nil {
				r.IsActive = isActive == 1
				if a, ok := accountByCode[r.DebitAccountCode]; ok {
					name := a.Name
					r.DebitName = &name
				}
				if a, ok := accountByCode[r.CreditAccountCode]; ok {
					name := a.Name
					r.CreditName = &name
				}
				page.Rules = append(page.Rules, r)
			}
		}
		rows.Close()
	}

	if rec, err := accounting.GlReconciliation(ctx, s.DB.Pool, uid); err == nil {
		page.Reconciliation = rec
	}

	var openingCount int
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from gl_vouchers
		 where "universityId" = $1 and source = 'OPENING' and status <> 'REVERSED'
		   and "voucherDate" >= $2::date and "voucherDate" <= $3::date`,
		uid, monthStart, monthEnd).Scan(&openingCount)
	page.OpeningThisMonth = openingCount > 0

	// Current period = the one containing today, else the latest.
	var current *GlPeriodRow
	for i := range page.Periods {
		p := &page.Periods[i]
		if p.StartDate <= todayIso && p.EndDate >= todayIso {
			current = p
			break
		}
	}
	if current == nil && len(page.Periods) > 0 {
		current = &page.Periods[0]
	}
	if current != nil {
		title, from, to := current.Title, current.StartDate, current.EndDate
		page.Trial.PeriodTitle = &title
		page.Trial.From = &from
		page.Trial.To = &to
		trialRows, err := accounting.TrialBalance(ctx, s.DB.Pool, uid, current.StartDate, current.EndDate)
		if err == nil {
			page.Trial.AccountCount = len(trialRows)
			for _, r := range trialRows {
				page.Trial.Debit += r.Debit
				page.Trial.Credit += r.Credit
			}
			sort.SliceStable(trialRows, func(i, j int) bool {
				return absF(trialRows[i].Balance) > absF(trialRows[j].Balance)
			})
			if len(trialRows) > 8 {
				trialRows = trialRows[:8]
			}
			page.Trial.Rows = trialRows
		}
	}
	return page, nil
}

func strVal(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func absF(v float64) float64 {
	if v < 0 {
		return -v
	}
	return v
}

// ── actions ──

var glAccountTypes = map[string]bool{
	"ASSET": true, "LIABILITY": true, "EQUITY": true, "REVENUE": true, "EXPENSE": true,
}
var glAccountSides = map[string]bool{"DEBIT": true, "CREDIT": true}

var glEventKeys = func() map[string]bool {
	m := map[string]bool{}
	for _, r := range accounting.DefaultRules {
		m[r.EventKey] = true
	}
	return m
}()

type GlCreateAccountInput struct {
	Code       string `json:"code"`
	Name       string `json:"name"`
	Type       string `json:"type"`
	NormalSide string `json:"normalSide"`
	ParentID   *int64 `json:"parentId"`
	IsPostable *bool  `json:"isPostable"`
}

func (s *Service) GlCreateAccount(ctx context.Context, user *session.User, cookie string, in GlCreateAccountInput) (int64, error) {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return 0, err
	}
	code, ok := accountCodeInput(in.Code)
	if !ok {
		return 0, errors.New("کد حساب باید فقط رقم و بین ۱ تا ۲۰ رقم باشد.")
	}
	name := cleanText(in.Name)
	if runeLen(name) < 2 {
		return 0, errors.New("نام حساب باید دست‌کم ۲ نویسه باشد.")
	}
	if runeLen(name) > 120 {
		return 0, errors.New("نام حساب حداکثر ۱۲۰ نویسه است.")
	}
	if !glAccountTypes[in.Type] {
		return 0, errors.New("نوع حساب نامعتبر است.")
	}
	if !glAccountSides[in.NormalSide] {
		return 0, errors.New("طرفِ طبیعیِ حساب نامعتبر است.")
	}
	level := 1
	if in.ParentID != nil && *in.ParentID != 0 {
		if *in.ParentID <= 0 {
			return 0, errors.New("حساب والد نامعتبر است.")
		}
		var parentLevel *int
		err := s.DB.Pool.QueryRow(ctx, `
			select level from gl_accounts where id = $1 and "universityId" = $2 limit 1`,
			*in.ParentID, uid).Scan(&parentLevel)
		if err != nil {
			return 0, errors.New("حساب والد در کدینگِ همین دانشگاه پیدا نشد.")
		}
		pl := 1
		if parentLevel != nil {
			pl = *parentLevel
		}
		level = pl + 1
		if level > 9 {
			level = 9
		}
	} else {
		in.ParentID = nil
	}
	var dupID int64
	if err := s.DB.Pool.QueryRow(ctx, `
		select id from gl_accounts where "universityId" = $1 and code = $2 limit 1`, uid, code).Scan(&dupID); err == nil {
		return 0, fmt.Errorf("کد حساب %s در این دانشگاه قبلاً ثبت شده است.", code)
	}
	isPostable := 1
	if in.IsPostable != nil && !*in.IsPostable {
		isPostable = 0
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return 0, errors.New("ثبتِ حساب ناموفق بود؛ دوباره تلاش کنید.")
	}
	defer tx.Rollback(ctx)
	var id int64
	err = tx.QueryRow(ctx, `
		insert into gl_accounts ("universityId", code, name, type, "normalSide", "parentId", level, "isActive", "isPostable")
		values ($1,$2,$3,$4,$5,$6,$7,1,$8) returning id`,
		uid, code, name, in.Type, in.NormalSide, in.ParentID, level, isPostable).Scan(&id)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return 0, fmt.Errorf("کد حساب %s در این دانشگاه قبلاً ثبت شده است.", code)
		}
		return 0, errors.New("ثبتِ حساب ناموفق بود؛ دوباره تلاش کنید.")
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, "GL_ACCOUNT_CREATE", "gl_accounts", id, auditJSON(map[string]any{
		"code": code, "name": name, "type": in.Type, "normalSide": in.NormalSide,
		"parentId": in.ParentID, "level": level,
	}))
	if err := tx.Commit(ctx); err != nil {
		return 0, errors.New("ثبتِ حساب ناموفق بود؛ دوباره تلاش کنید.")
	}
	return id, nil
}

type GlSetAccountFlagInput struct {
	ID    int64  `json:"id"`
	Field string `json:"field"`
	Value bool   `json:"value"`
}

func (s *Service) GlSetAccountFlag(ctx context.Context, user *session.User, cookie string, in GlSetAccountFlagInput) error {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return err
	}
	if in.ID <= 0 {
		return errors.New("شناسهٔ حساب نامعتبر است.")
	}
	if in.Field != "isActive" && in.Field != "isPostable" {
		return errors.New("فیلدِ درخواستی نامعتبر است.")
	}
	var code, name string
	if err := s.DB.Pool.QueryRow(ctx, `
		select code, name from gl_accounts where id = $1 and "universityId" = $2 limit 1`,
		in.ID, uid).Scan(&code, &name); err != nil {
		return errors.New("حساب در کدینگِ این دانشگاه پیدا نشد.")
	}
	value := 0
	if in.Value {
		value = 1
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return errors.New("تغییرِ وضعیتِ حساب ناموفق بود.")
	}
	defer tx.Rollback(ctx)
	// Field is whitelisted above; never interpolate raw input.
	col := `"isActive"`
	action := "GL_ACCOUNT_SET_ACTIVE"
	if in.Field == "isPostable" {
		col = `"isPostable"`
		action = "GL_ACCOUNT_SET_POSTABLE"
	}
	if _, err := tx.Exec(ctx, `update gl_accounts set `+col+` = $3 where id = $1 and "universityId" = $2`,
		in.ID, uid, value); err != nil {
		return errors.New("تغییرِ وضعیتِ حساب ناموفق بود.")
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, action, "gl_accounts", in.ID, auditJSON(map[string]any{
		"code": code, "name": name, in.Field: in.Value,
	}))
	return tx.Commit(ctx)
}

type GlSaveRuleInput struct {
	EventKey          string `json:"eventKey"`
	DebitAccountCode  string `json:"debitAccountCode"`
	CreditAccountCode string `json:"creditAccountCode"`
	IsActive          *bool  `json:"isActive"`
}

func (s *Service) GlSavePostingRule(ctx context.Context, user *session.User, cookie string, in GlSaveRuleInput) error {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return err
	}
	eventKey := strings.ToUpper(strings.TrimSpace(in.EventKey))
	if !glEventKeys[eventKey] {
		return errors.New("کلیدِ رویداد نامعتبر است؛ فقط انواعِ دفترِ دانشجو پذیرفته می‌شوند.")
	}
	debitCode, ok := accountCodeInput(in.DebitAccountCode)
	if !ok {
		return errors.New("کدِ حسابِ بدهکار نامعتبر است.")
	}
	creditCode, ok := accountCodeInput(in.CreditAccountCode)
	if !ok {
		return errors.New("کدِ حسابِ بستانکار نامعتبر است.")
	}
	if debitCode == creditCode {
		return errors.New("حسابِ بدهکار و بستانکار نباید یکی باشند.")
	}
	type acc struct {
		name     string
		active   int
		postable int
	}
	byCode := map[string]acc{}
	rows, err := s.DB.Pool.Query(ctx, `
		select code, name, coalesce("isActive",0), coalesce("isPostable",0)
		  from gl_accounts where "universityId" = $1 and code = any($2)`,
		uid, []string{debitCode, creditCode})
	if err != nil {
		return errors.New("ذخیرهٔ قاعدهٔ نگاشت ناموفق بود.")
	}
	for rows.Next() {
		var code string
		var a acc
		if err := rows.Scan(&code, &a.name, &a.active, &a.postable); err == nil {
			byCode[code] = a
		}
	}
	rows.Close()
	dr, ok := byCode[debitCode]
	if !ok {
		return fmt.Errorf("حساب بدهکار با کد %s در کدینگِ این دانشگاه نیست.", debitCode)
	}
	cr, ok := byCode[creditCode]
	if !ok {
		return fmt.Errorf("حساب بستانکار با کد %s در کدینگِ این دانشگاه نیست.", creditCode)
	}
	if dr.active != 1 {
		return fmt.Errorf("حساب بدهکار «%s» غیرفعال است.", dr.name)
	}
	if cr.active != 1 {
		return fmt.Errorf("حساب بستانکار «%s» غیرفعال است.", cr.name)
	}
	if dr.postable != 1 {
		return fmt.Errorf("حساب بدهکار «%s» قابلِ سندزنی نیست.", dr.name)
	}
	if cr.postable != 1 {
		return fmt.Errorf("حساب بستانکار «%s» قابلِ سندزنی نیست.", cr.name)
	}
	isActive := 1
	if in.IsActive != nil && !*in.IsActive {
		isActive = 0
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return errors.New("ذخیرهٔ قاعدهٔ نگاشت ناموفق بود.")
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		insert into gl_posting_rules ("universityId", "eventKey", "debitAccountCode", "creditAccountCode", "isActive", "updatedAt")
		values ($1,$2,$3,$4,$5,now())
		on conflict ("universityId", "eventKey") do update set
		  "debitAccountCode" = excluded."debitAccountCode",
		  "creditAccountCode" = excluded."creditAccountCode",
		  "isActive" = excluded."isActive",
		  "updatedAt" = now()`,
		uid, eventKey, debitCode, creditCode, isActive); err != nil {
		return errors.New("ذخیرهٔ قاعدهٔ نگاشت ناموفق بود.")
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, "GL_RULE_UPSERT", "gl_posting_rules", 0, auditJSON(map[string]any{
		"eventKey": eventKey, "debitAccountCode": debitCode, "creditAccountCode": creditCode,
		"isActive": isActive == 1,
	}))
	return tx.Commit(ctx)
}

type GlPeriodActionInput struct {
	PeriodID int64  `json:"periodId"`
	Reason   string `json:"reason"`
}

func (s *Service) GlClosePeriod(ctx context.Context, user *session.User, cookie string, in GlPeriodActionInput) error {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return err
	}
	if in.PeriodID <= 0 {
		return errors.New("شناسهٔ دوره نامعتبر است.")
	}
	reason := strings.TrimSpace(in.Reason)
	if runeLen(reason) < 5 {
		return errors.New("دلیلِ بستنِ دوره اجباری است (دست‌کم ۵ نویسه).")
	}
	var title, status string
	if err := s.DB.Pool.QueryRow(ctx, `
		select title, status from gl_periods where id = $1 and "universityId" = $2 limit 1`,
		in.PeriodID, uid).Scan(&title, &status); err != nil {
		return errors.New("دوره در این دانشگاه پیدا نشد.")
	}
	if status != "OPEN" {
		return errors.New("این دوره از قبل بسته است.")
	}
	var unbalanced int
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from gl_vouchers v
		 where v."universityId" = $1 and v."periodId" = $2
		   and coalesce(v."totalDebit",0) <> coalesce(v."totalCredit",0)`,
		uid, in.PeriodID).Scan(&unbalanced)
	if unbalanced > 0 {
		return errors.New("دوره سندِ ناتراز دارد؛ پیش از بستن، اسنادِ ناتراز را اصلاح یا برگشت بزنید.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return errors.New("بستنِ دوره ناموفق بود.")
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		update gl_periods set status = 'CLOSED', "closedAt" = now()
		 where id = $1 and "universityId" = $2`, in.PeriodID, uid); err != nil {
		return errors.New("بستنِ دوره ناموفق بود.")
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, "GL_PERIOD_CLOSE", "gl_periods", in.PeriodID, auditJSON(map[string]any{
		"title": title, "reason": reason,
	}))
	return tx.Commit(ctx)
}

func (s *Service) GlReopenPeriod(ctx context.Context, user *session.User, cookie string, in GlPeriodActionInput) error {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return err
	}
	if !hasAnyRole(user, []string{"ADMIN"}) {
		return errors.New("بازگشاییِ دوره فقط با نقشِ مدیر سامانه امکان‌پذیر است.")
	}
	if in.PeriodID <= 0 {
		return errors.New("شناسهٔ دوره نامعتبر است.")
	}
	reason := strings.TrimSpace(in.Reason)
	if runeLen(reason) < 5 {
		return errors.New("دلیلِ بازگشایی اجباری است (دست‌کم ۵ نویسه).")
	}
	var title, status string
	if err := s.DB.Pool.QueryRow(ctx, `
		select title, status from gl_periods where id = $1 and "universityId" = $2 limit 1`,
		in.PeriodID, uid).Scan(&title, &status); err != nil {
		return errors.New("دوره در این دانشگاه پیدا نشد.")
	}
	if status != "CLOSED" {
		return errors.New("این دوره بسته نیست.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return errors.New("بازگشاییِ دوره ناموفق بود.")
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		update gl_periods set status = 'OPEN', "closedAt" = null
		 where id = $1 and "universityId" = $2`, in.PeriodID, uid); err != nil {
		return errors.New("بازگشاییِ دوره ناموفق بود.")
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, "GL_PERIOD_REOPEN", "gl_periods", in.PeriodID, auditJSON(map[string]any{
		"title": title, "reason": reason,
	}))
	return tx.Commit(ctx)
}

// ── vouchers ──

type GlVoucherLineInput struct {
	AccountID   *int64    `json:"accountId"`
	Debit       RialInput `json:"debit"`
	Credit      RialInput `json:"credit"`
	Description *string   `json:"description"`
}

type preparedGlLines struct {
	lines  []accounting.PostLine
	debit  int64
	credit int64
}

// prepareGlLines ports prepareLines in accounting/actions.ts.
func (s *Service) prepareGlLines(ctx context.Context, uid int64, raw []GlVoucherLineInput) (*preparedGlLines, error) {
	if len(raw) < 2 {
		return nil, errors.New("سند باید دست‌کم دو ردیف داشته باشد.")
	}
	ids := []int64{}
	seen := map[int64]bool{}
	for _, r := range raw {
		if r.AccountID == nil || *r.AccountID <= 0 {
			return nil, errors.New("برای همهٔ ردیف‌ها حساب انتخاب کنید.")
		}
		if !seen[*r.AccountID] {
			seen[*r.AccountID] = true
			ids = append(ids, *r.AccountID)
		}
	}
	type acc struct {
		code     string
		name     string
		active   int
		postable int
	}
	byID := map[int64]acc{}
	rows, err := s.DB.Pool.Query(ctx, `
		select id, code, name, coalesce("isActive",0), coalesce("isPostable",0)
		  from gl_accounts where "universityId" = $1 and id = any($2)`, uid, ids)
	if err != nil {
		return nil, errors.New("ثبتِ سند ناموفق بود.")
	}
	for rows.Next() {
		var id int64
		var a acc
		if err := rows.Scan(&id, &a.code, &a.name, &a.active, &a.postable); err == nil {
			byID[id] = a
		}
	}
	rows.Close()

	out := &preparedGlLines{}
	for _, row := range raw {
		a, ok := byID[*row.AccountID]
		if !ok {
			return nil, errors.New("یکی از حساب‌های انتخاب‌شده در کدینگِ این دانشگاه نیست.")
		}
		if a.active != 1 {
			return nil, fmt.Errorf("حساب «%s» غیرفعال است.", a.name)
		}
		if a.postable != 1 {
			return nil, fmt.Errorf("حساب «%s» قابلِ سندزنی نیست.", a.name)
		}
		if row.Debit.Invalid || row.Credit.Invalid {
			return nil, fmt.Errorf("مبلغِ ردیفِ «%s» نامعتبر است.", a.name)
		}
		debit, credit := row.Debit.Value, row.Credit.Value
		if (debit > 0 && credit > 0) || (debit == 0 && credit == 0) {
			return nil, fmt.Errorf("ردیفِ «%s» باید دقیقاً یک طرف (بدهکار یا بستانکار) و بزرگ‌تر از صفر داشته باشد.", a.name)
		}
		out.debit += debit
		out.credit += credit
		desc := ""
		if row.Description != nil {
			desc = truncateStr(strings.TrimSpace(*row.Description), 200)
		}
		out.lines = append(out.lines, accounting.PostLine{
			AccountCode: a.code, Debit: debit, Credit: credit, Description: desc,
		})
	}
	if out.debit <= 0 {
		return nil, errors.New("جمعِ بدهکار باید بزرگ‌تر از صفر باشد.")
	}
	if out.debit != out.credit {
		return nil, errors.New("سند تراز نیست؛ جمعِ بدهکار و بستانکار باید برابر باشد.")
	}
	return out, nil
}

type GlManualVoucherInput struct {
	Date        string               `json:"date"`
	Description string               `json:"description"`
	Lines       []GlVoucherLineInput `json:"lines"`
}

type GlVoucherResult struct {
	VoucherID int64 `json:"voucherId,omitempty"`
	VoucherNo int64 `json:"voucherNo,omitempty"`
}

func (s *Service) GlPostManualVoucher(ctx context.Context, user *session.User, cookie string, in GlManualVoucherInput) (*GlVoucherResult, error) {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	date, ok := isoDateInput(in.Date)
	if !ok {
		return nil, errors.New("تاریخِ سند نامعتبر است.")
	}
	description := cleanText(in.Description)
	if runeLen(description) < 3 {
		return nil, errors.New("شرحِ سند اجباری است (دست‌کم ۳ نویسه).")
	}
	prepared, err := s.prepareGlLines(ctx, uid, in.Lines)
	if err != nil {
		return nil, err
	}
	var randBuf [4]byte
	_, _ = rand.Read(randBuf[:])
	sourceRef := fmt.Sprintf("MANUAL:%d:%s", time.Now().UnixMilli(), hex.EncodeToString(randBuf[:])[:6])
	res := accounting.PostVoucher(ctx, s.DB.Pool, accounting.PostVoucherInput{
		UniversityID: uid, VoucherDate: date, Description: truncateStr(description, 300),
		Source: "MANUAL", SourceRef: sourceRef, Lines: prepared.lines,
		CreatedByUserID: &user.ID,
	})
	if !res.OK {
		return nil, errors.New(res.Error)
	}
	_ = s.writeAdminAudit(ctx, user.ID, "GL_VOUCHER_MANUAL_POST", "gl_vouchers", res.VoucherID, auditJSON(map[string]any{
		"voucherNo": res.VoucherNo, "voucherDate": date, "sourceRef": sourceRef,
		"debit": prepared.debit, "credit": prepared.credit, "lines": len(prepared.lines),
	}))
	return &GlVoucherResult{VoucherID: res.VoucherID, VoucherNo: res.VoucherNo}, nil
}

type GlReverseVoucherInput struct {
	VoucherID int64  `json:"voucherId"`
	Reason    string `json:"reason"`
}

func (s *Service) GlReverseVoucher(ctx context.Context, user *session.User, cookie string, in GlReverseVoucherInput) (*GlVoucherResult, error) {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	if in.VoucherID <= 0 {
		return nil, errors.New("شناسهٔ سند نامعتبر است.")
	}
	reason := strings.TrimSpace(in.Reason)
	if runeLen(reason) < 5 {
		return nil, errors.New("دلیلِ برگشت اجباری است (دست‌کم ۵ نویسه).")
	}
	var voucherNo int64
	var status string
	var reversedBy *int64
	if err := s.DB.Pool.QueryRow(ctx, `
		select "voucherNo", status, "reversedByVoucherId" from gl_vouchers
		 where id = $1 and "universityId" = $2 limit 1`,
		in.VoucherID, uid).Scan(&voucherNo, &status, &reversedBy); err != nil {
		return nil, errors.New("سند در این دانشگاه پیدا نشد.")
	}
	if status == "REVERSED" || reversedBy != nil {
		return nil, errors.New("این سند قبلاً برگشت خورده است.")
	}
	if status != "POSTED" {
		return nil, errors.New("فقط سندِ ثبت‌شده (POSTED) قابلِ برگشت است.")
	}
	res := accounting.ReverseVoucher(ctx, s.DB.Pool, in.VoucherID, reason, &user.ID)
	if !res.OK {
		return nil, errors.New(res.Error)
	}
	_ = s.writeAdminAudit(ctx, user.ID, "GL_VOUCHER_REVERSE", "gl_vouchers", res.VoucherID, auditJSON(map[string]any{
		"reversesVoucherId": in.VoucherID, "reversesVoucherNo": voucherNo,
		"reversalVoucherNo": res.VoucherNo, "reason": reason,
	}))
	return &GlVoucherResult{VoucherID: res.VoucherID, VoucherNo: res.VoucherNo}, nil
}

func (s *Service) GlPostOpeningBalance(ctx context.Context, user *session.User, cookie string, in GlManualVoucherInput) (*GlVoucherResult, error) {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	date, ok := isoDateInput(in.Date)
	if !ok {
		return nil, errors.New("تاریخِ سند افتتاحیه نامعتبر است.")
	}
	title, monthStart, monthEnd := monthRangeOf(date)
	description := cleanText(in.Description)
	if description == "" {
		description = "ماندهٔ افتتاحیه — " + title
	}
	var existing int
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from gl_vouchers v
		 where v."universityId" = $1 and v.source = 'OPENING' and v.status <> 'REVERSED'
		   and v."voucherDate" >= $2::date and v."voucherDate" <= $3::date`,
		uid, monthStart, monthEnd).Scan(&existing)
	if existing > 0 {
		return nil, fmt.Errorf("برای دورهٔ %s قبلاً سندِ افتتاحیه ثبت شده است؛ ابتدا آن را برگشت بزنید.", title)
	}
	prepared, err := s.prepareGlLines(ctx, uid, in.Lines)
	if err != nil {
		return nil, err
	}
	res := accounting.PostVoucher(ctx, s.DB.Pool, accounting.PostVoucherInput{
		UniversityID: uid, VoucherDate: date, Description: truncateStr(description, 300),
		Source: "OPENING", SourceRef: "OPENING:" + title, Lines: prepared.lines,
		CreatedByUserID: &user.ID,
	})
	if !res.OK {
		return nil, errors.New(res.Error)
	}
	_ = s.writeAdminAudit(ctx, user.ID, "GL_VOUCHER_OPENING_POST", "gl_vouchers", res.VoucherID, auditJSON(map[string]any{
		"voucherNo": res.VoucherNo, "period": title, "debit": prepared.debit, "lines": len(prepared.lines),
	}))
	return &GlVoucherResult{VoucherID: res.VoucherID, VoucherNo: res.VoucherNo}, nil
}

type GlBackfillInput struct {
	DryRun          *bool  `json:"dryRun"`
	Confirm         bool   `json:"confirm"`
	FromVoucherDate string `json:"fromVoucherDate"`
	ToVoucherDate   string `json:"toVoucherDate"`
	TermCode        string `json:"termCode"`
	MaxRows         *int   `json:"maxRows"`
}

type GlBackfillResponse struct {
	DryRun         bool                       `json:"dryRun"`
	Result         *accounting.BackfillResult `json:"result"`
	Reconciliation *accounting.Reconciliation `json:"reconciliation"`
}

func (s *Service) GlRunBackfill(ctx context.Context, user *session.User, cookie string, in GlBackfillInput) (*GlBackfillResponse, error) {
	uid, err := s.financeUni(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	dryRun := in.DryRun == nil || *in.DryRun
	if !dryRun && !in.Confirm {
		return nil, errors.New("اجرای واقعیِ بازسازی نیازمند تأییدِ صریح است؛ ابتدا اجرای آزمایشی را ببینید.")
	}
	from, to := "", ""
	if strings.TrimSpace(in.FromVoucherDate) != "" {
		v, ok := isoDateInput(in.FromVoucherDate)
		if !ok {
			return nil, errors.New("تاریخِ شروع نامعتبر است.")
		}
		from = v
	}
	if strings.TrimSpace(in.ToVoucherDate) != "" {
		v, ok := isoDateInput(in.ToVoucherDate)
		if !ok {
			return nil, errors.New("تاریخِ پایان نامعتبر است.")
		}
		to = v
	}
	if from != "" && to != "" && from > to {
		return nil, errors.New("تاریخِ شروع نباید بعد از تاریخِ پایان باشد.")
	}
	termCode := digitsOnly(in.TermCode)
	if len(termCode) > 10 {
		termCode = termCode[:10]
	}
	maxRows := 2000
	if in.MaxRows != nil {
		maxRows = *in.MaxRows
		if maxRows < 1 {
			maxRows = 1
		}
		if maxRows > 20000 {
			maxRows = 20000
		}
	}
	result, err := accounting.RebuildGlFromLedger(ctx, s.DB.Pool, accounting.BackfillOptions{
		UniversityID: uid, FromVoucherDate: from, ToVoucherDate: to, TermCode: termCode,
		DryRun: dryRun, BatchSize: 500, MaxRows: maxRows,
	})
	if err != nil {
		return nil, err
	}
	rec, _ := accounting.GlReconciliation(ctx, s.DB.Pool, uid)
	if !dryRun {
		_ = s.writeAdminAudit(ctx, user.ID, "GL_BACKFILL_RUN", "gl_vouchers", 0, auditJSON(map[string]any{
			"scanned": result.Scanned, "posted": result.Posted, "skipped": result.Skipped,
			"failed": result.Failed, "fromVoucherDate": nilIfEmptyStr(from),
			"toVoucherDate": nilIfEmptyStr(to), "termCode": nilIfEmptyStr(termCode), "maxRows": maxRows,
		}))
	}
	return &GlBackfillResponse{DryRun: dryRun, Result: result, Reconciliation: rec}, nil
}

func digitsOnly(v string) string {
	var b strings.Builder
	for _, r := range v {
		switch {
		case r >= '0' && r <= '9':
			b.WriteRune(r)
		case r >= '۰' && r <= '۹':
			b.WriteRune('0' + (r - '۰'))
		case r >= '٠' && r <= '٩':
			b.WriteRune('0' + (r - '٠'))
		}
	}
	return b.String()
}

func nilIfEmptyStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}
