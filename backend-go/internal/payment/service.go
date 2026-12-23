// ═══ Payment service — port of api/payment/{start,callback,status} ═══
// Amount is always computed server-side (_lib/amount.ts); the client only
// sends the kind (and optionally a smaller partial amount).
package payment

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/finance"
	"backend-go/internal/settings"
	"backend-go/internal/tuition"
)

// Service is the payment domain service.
type Service struct {
	Pool     *pgxpool.Pool
	Settings *settings.Store
	Tuition  *tuition.Engine
}

func New(pool *pgxpool.Pool, st *settings.Store, tu *tuition.Engine) *Service {
	return &Service{Pool: pool, Settings: st, Tuition: tu}
}

// paymentCallbackURL mirrors getPaymentCallbackUrl.
func (s *Service) paymentCallbackURL(ctx context.Context) string {
	if v, err := s.Settings.Get(ctx, "PAY_CALLBACK_URL"); err == nil && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v)
	}
	base, _ := s.Settings.Get(ctx, "PUBLIC_BASE_URL")
	return strings.TrimRight(strings.TrimSpace(base), "/") + "/api/payment/callback"
}

type resolvedGateway struct {
	adapter   Adapter
	gatewayID int64 // 0 = built from settings
	code      string
}

// resolveGateway mirrors resolveGatewayAdapter: active DB row first, then
// system settings, else a Persian configuration error.
func (s *Service) resolveGateway(ctx context.Context, universityID int64) (*resolvedGateway, string) {
	providerRaw, _ := s.Settings.Get(ctx, "PAY_PROVIDER")
	settingMerchant, _ := s.Settings.Get(ctx, "PAY_MERCHANT_ID")
	settingTerminal, _ := s.Settings.Get(ctx, "PAY_TERMINAL_ID")
	settingCallback := s.paymentCallbackURL(ctx)
	settingSandbox := true
	if v, err := s.Settings.Get(ctx, "PAY_SANDBOX"); err == nil && strings.TrimSpace(v) != "" {
		settingSandbox = s.Settings.GetBool(ctx, "PAY_SANDBOX")
	}

	if universityID > 0 {
		var id int64
		var code, title string
		var isSandbox int
		var configRaw []byte
		err := s.Pool.QueryRow(ctx, `
			select id, code, title, "isSandbox", config from payment_gateways
			 where "universityId" = $1 and "isActive" = 1
			 order by "sortOrder" desc nulls last, id asc limit 1`, universityID).
			Scan(&id, &code, &title, &isSandbox, &configRaw)
		if err == nil {
			cfg := parseGatewayConfig(configRaw)
			rowMerchant, rowTerminal := cfg.MerchantID, cfg.TerminalID
			cfg.MerchantID = firstNonEmpty(rowTerminal, rowMerchant, strings.TrimSpace(settingTerminal), strings.TrimSpace(settingMerchant))
			if cfg.TerminalID == "" {
				cfg.TerminalID = settingTerminal
			}
			if cfg.CallbackURL == "" {
				cfg.CallbackURL = settingCallback
			}
			if cfg.IsSandbox == nil {
				b := isSandbox == 1
				cfg.IsSandbox = &b
			}
			adapter := s.adapterForCode(code, cfg)
			if adapter == nil {
				name := title
				if name == "" {
					name = code
				}
				return nil, fmt.Sprintf("درگاه «%s» در سامانه پشتیبانی نمی‌شود. لطفاً با پشتیبانی سامانه تماس بگیرید.", name)
			}
			return &resolvedGateway{adapter: adapter, gatewayID: id, code: adapter.Code()}, ""
		}
	}

	provider := strings.ToUpper(strings.TrimSpace(providerRaw))
	if provider == "" {
		provider = "ZARINPAL"
	}
	cfg := GatewayConfig{
		MerchantID:  firstNonEmpty(strings.TrimSpace(settingTerminal), strings.TrimSpace(settingMerchant)),
		TerminalID:  settingTerminal,
		CallbackURL: settingCallback,
		IsSandbox:   &settingSandbox,
	}
	if provider != "MOCK" && strings.TrimSpace(cfg.MerchantID) == "" {
		return nil, "درگاه پرداخت پیکربندی نشده است. لطفاً از پنل مدیر ← «تنظیمات ← درگاه پرداخت» شناسهٔ پذیرنده و ترمینال را وارد کنید، یا در بخش «درگاه‌های پرداخت» یک درگاه فعال برای دانشگاه تعریف کنید."
	}
	adapter := s.adapterForCode(provider, cfg)
	if adapter == nil {
		return nil, fmt.Sprintf("درگاه «%s» در سامانه پشتیبانی نمی‌شود. در حال حاضر فقط درگاه‌های «ZARINPAL» و «MOCK» فعال هستند؛ لطفاً با پشتیبانی سامانه تماس بگیرید.", provider)
	}
	return &resolvedGateway{adapter: adapter, gatewayID: 0, code: adapter.Code()}, ""
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

// adapterForTxn mirrors callback resolveAdapter: the txn's gateway row
// code (settings-backed config), else the university's resolved adapter.
func (s *Service) adapterForTxn(ctx context.Context, universityID, gatewayID int64) Adapter {
	if gatewayID > 0 {
		var code string
		if err := s.Pool.QueryRow(ctx, `select code from payment_gateways where id = $1`, gatewayID).Scan(&code); err == nil {
			if a := s.adapterForCode(code, GatewayConfig{}); a != nil {
				return a
			}
		}
	}
	if resolved, errStr := s.resolveGateway(ctx, universityID); errStr == "" {
		return resolved.adapter
	}
	return nil
}

// ── Amount plan (port of _lib/amount.ts) ──

type Plan struct {
	Amount          int64
	Description     string
	TermID          *int64
	FinancialTermID *int64
}

type studentRow struct {
	ID            int64
	UniversityID  *int64
	DegreeLevelID *int64
}

func (s *Service) studentByUser(ctx context.Context, userID int64) (*studentRow, error) {
	var st studentRow
	err := s.Pool.QueryRow(ctx, `
		select id, "universityId", "degreeLevelId" from students
		 where "userId" = $1
		 order by case when status = 'ACTIVE' then 0 else 1 end, id desc limit 1`, userID).
		Scan(&st.ID, &st.UniversityID, &st.DegreeLevelID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &st, err
}

func (s *Service) resolveTargetTerm(ctx context.Context, universityID int64, requested *int64) (id int64, title string, ok bool) {
	if requested != nil {
		var uni *int64
		err := s.Pool.QueryRow(ctx, `select id, title, "universityId" from academic_terms where id = $1`, *requested).
			Scan(&id, &title, &uni)
		if err != nil || (uni != nil && *uni != universityID) {
			return 0, "", false
		}
		return id, title, true
	}
	err := s.Pool.QueryRow(ctx, `
		select id, title from academic_terms
		 where "isCurrent" = 1 and ("universityId" = $1 or "universityId" is null)
		 order by "sortOrder" desc nulls last, id desc limit 1`, universityID).Scan(&id, &title)
	if err == nil {
		return id, title, true
	}
	err = s.Pool.QueryRow(ctx, `
		select id, title from academic_terms
		 where ("universityId" = $1 or "universityId" is null)
		 order by id desc limit 1`, universityID).Scan(&id, &title)
	return id, title, err == nil
}

func (s *Service) resolveFinancialTermID(ctx context.Context, universityID int64, requested *int64) *int64 {
	if requested != nil {
		var id int64
		if err := s.Pool.QueryRow(ctx,
			`select id from financial_terms where id = $1 and "universityId" = $2`, *requested, universityID).Scan(&id); err == nil {
			return &id
		}
	}
	var id int64
	if err := s.Pool.QueryRow(ctx, `
		select id from financial_terms where "universityId" = $1 and "isActive" = 1
		 order by "sortOrder" asc nulls last limit 1`, universityID).Scan(&id); err == nil {
		return &id
	}
	return nil
}

func (s *Service) advanceRequired(ctx context.Context, degreeLevelID *int64, universityID int64) int64 {
	if degreeLevelID == nil {
		return 0
	}
	var raw *string
	err := s.Pool.QueryRow(ctx, `
		select "advanceAmount"::text from degree_level_configs
		 where id = $1 and ("universityId" = $2 or "universityId" is null)
		 order by ("universityId" is null) asc limit 1`, *degreeLevelID, universityID).Scan(&raw)
	if err != nil || raw == nil {
		return 0 // fail-closed, like Next pre-migration behavior
	}
	n, err := strconv.ParseFloat(strings.TrimSpace(*raw), 64)
	if err != nil || n <= 0 {
		return 0
	}
	return int64(math.Round(n))
}

// ComputePlan mirrors computePaymentPlan. Returns (plan, errorMessage).
func (s *Service) ComputePlan(ctx context.Context, st *studentRow, kind string, termReq, finTermReq *int64) (*Plan, string) {
	universityID := *st.UniversityID
	termID, termTitle, termOK := s.resolveTargetTerm(ctx, universityID, termReq)
	if termReq != nil && !termOK {
		return nil, "نیمسال انتخابی معتبر نیست یا متعلق به دانشگاه شما نیست."
	}
	finTermID := s.resolveFinancialTermID(ctx, universityID, finTermReq)
	var termPtr *int64
	if termOK {
		termPtr = &termID
	}

	rows, err := s.Pool.Query(ctx,
		`select "termId", "transactionType", amount::text from student_ledger where "studentId" = $1 limit 5000`, st.ID)
	if err != nil {
		return nil, "خواندن وضعیت مالی شما ممکن نشد؛ لطفاً کمی بعد دوباره تلاش کنید."
	}
	type ledgerRow struct {
		termID *int64
		typ    string
		amount float64
	}
	var ledger []ledgerRow
	creditSet := map[string]bool{}
	for _, t := range finance.CreditLedgerTypes {
		creditSet[t] = true
	}
	for rows.Next() {
		var r ledgerRow
		var typ, amt *string
		if err := rows.Scan(&r.termID, &typ, &amt); err != nil {
			rows.Close()
			return nil, "خواندن وضعیت مالی شما ممکن نشد؛ لطفاً کمی بعد دوباره تلاش کنید."
		}
		if typ != nil {
			r.typ = strings.ToUpper(strings.TrimSpace(*typ))
		}
		if amt != nil {
			r.amount, _ = strconv.ParseFloat(*amt, 64)
		}
		ledger = append(ledger, r)
	}
	rows.Close()
	if rows.Err() != nil {
		return nil, "خواندن وضعیت مالی شما ممکن نشد؛ لطفاً کمی بعد دوباره تلاش کنید."
	}
	paidForTerm := func(t int64) float64 {
		sum := 0.0
		for _, r := range ledger {
			if r.termID != nil && *r.termID == t && creditSet[r.typ] {
				sum += r.amount
			}
		}
		return sum
	}

	if kind == "BALANCE" {
		var balanceRows []finance.LedgerBalanceRow
		for _, r := range ledger {
			if termOK && r.termID != nil && *r.termID == termID {
				continue
			}
			typ := r.typ
			balanceRows = append(balanceRows, finance.LedgerBalanceRow{TransactionType: &typ, Amount: r.amount})
		}
		debt := int64(math.Max(0, math.Round(finance.LedgerBalance(balanceRows))))
		if debt <= 0 {
			return nil, "بدهیِ تسویه‌نشده‌ای برای نیمسال‌های قبل ثبت نشده است."
		}
		return &Plan{Amount: debt, Description: "پرداخت آنلاین ماندهٔ بدهی نیمسال‌های قبل",
			TermID: termPtr, FinancialTermID: finTermID}, ""
	}
	if !termOK {
		return nil, "نیمسال جاری برای شما مشخص نیست؛ مبلغ پرداخت قابل محاسبه نیست."
	}
	tuitionRes, err := s.Tuition.ComputeTermTuition(ctx, st.ID, termID, true)
	if err != nil {
		return nil, "محاسبهٔ شهریهٔ نیمسال ممکن نشد؛ لطفاً کمی بعد دوباره تلاش کنید."
	}
	fixedTuition := int64(math.Max(0, math.Round(tuitionRes.FixedTuitionAfterCoeff)))
	paid := paidForTerm(termID)
	title := termTitle
	if title == "" {
		title = strconv.FormatInt(termID, 10)
	}
	if kind == "FIXED" {
		if fixedTuition <= 0 {
			return nil, "شهریهٔ ثابت برای نیمسال انتخاب‌شده تعیین نشده است؛ لطفاً با مدیر مالی تماس بگیرید."
		}
		amount := fixedTuition - int64(math.Round(paid))
		if amount <= 0 {
			return nil, "شهریهٔ ثابت نیمسال انتخاب‌شده قبلاً پرداخت شده است؛ مبلغی برای پرداخت باقی نمانده است."
		}
		return &Plan{Amount: amount, TermID: termPtr, FinancialTermID: finTermID,
			Description: fmt.Sprintf("پرداخت آنلاین شهریهٔ ثابت نیمسال «%s»", title)}, ""
	}
	// ADVANCE
	advanceReq := s.advanceRequired(ctx, st.DegreeLevelID, universityID)
	if advanceReq <= 0 {
		return nil, "مبلغ علیالحسابِ مقطع در سامانه پیکربندی نشده است؛ لطفاً به مدیر سامانه اطلاع دهید."
	}
	advancePaid := int64(math.Max(0, paid-float64(fixedTuition)))
	amount := advanceReq - advancePaid
	if amount <= 0 {
		return nil, "علیالحسابِ مقطع شما قبلاً پرداخت شده است؛ مبلغی برای پرداخت باقی نمانده است."
	}
	return &Plan{Amount: amount, TermID: termPtr, FinancialTermID: finTermID,
		Description: fmt.Sprintf("پرداخت آنلاین علیالحسابِ مقطع (نیمسال «%s»)", title)}, ""
}

// ── Start ──

type StartInput struct {
	Kind            string
	TermID          *int64
	FinancialTermID *int64
	Amount          *int64 // optional partial amount, capped at plan amount
	PayerName       string
	PayerMobile     string
	PayerEmail      string
	ClientIP        string
	UserAgent       string
	CallbackBase    string // request origin fallback for callback URL
}

type StartOutput struct {
	RedirectURL string
	Ref         int64
	Amount      int64
	Description string
}

// StartPayment mirrors POST /api/payment/start. Error string is
// client-facing Persian; status is the HTTP status to return.
func (s *Service) StartPayment(ctx context.Context, userID int64, in StartInput) (*StartOutput, string, int) {
	st, err := s.studentByUser(ctx, userID)
	if err != nil {
		return nil, "ثبت تراکنش پرداخت با خطا مواجه شد. لطفاً دوباره تلاش کنید.", 500
	}
	if st == nil {
		return nil, "پروندهٔ دانشجویی برای این حساب یافت نشد؛ امکان پرداخت آنلاین وجود ندارد.", 403
	}
	if st.UniversityID == nil {
		return nil, "دانشگاهِ دانشجو مشخص نیست؛ امکان پرداخت آنلاین وجود ندارد.", 400
	}
	plan, errStr := s.ComputePlan(ctx, st, in.Kind, in.TermID, in.FinancialTermID)
	if errStr != "" {
		return nil, errStr, 400
	}
	amount := plan.Amount
	if in.Amount != nil {
		amount = *in.Amount
	}
	if amount <= 0 || amount > MaxRials {
		return nil, "مبلغ پرداخت نامعتبر است؛ لطفاً دوباره تلاش کنید.", 400
	}
	if amount > plan.Amount {
		return nil, fmt.Sprintf("مبلغ واردشده از سقفِ قابل پرداخت (%d ریال) بیشتر است.", plan.Amount), 400
	}
	isPartial := amount < plan.Amount
	description := plan.Description
	if isPartial {
		description += " — پرداخت جزئی"
	}

	resolved, resolveErr := s.resolveGateway(ctx, *st.UniversityID)
	if resolveErr != "" {
		return nil, resolveErr, 400
	}
	if !resolved.adapter.IsConfigured(ctx) {
		return nil, "درگاه پرداخت پیکربندی نشده است؛ لطفاً به مدیر سامانه اطلاع دهید.", 400
	}
	gatewayRowID := resolved.gatewayID
	if gatewayRowID == 0 {
		gatewayRowID = s.resolveGatewayRowID(ctx, *st.UniversityID, resolved.code)
	}
	if gatewayRowID == 0 {
		return nil, "درگاه پرداخت پیکربندی نشده است؛ لطفاً به مدیر سامانه اطلاع دهید.", 400
	}

	placeholder := fmt.Sprintf("PEND-%d-%s", time.Now().UnixMilli(), randomHex(4))
	var txnID int64
	err = s.Pool.QueryRow(ctx, `
		insert into payment_transactions
		  ("universityId","studentId","termId","financialTermId","gatewayId",authority,amount,description,
		   status,payer_name,payer_mobile,payer_email,client_ip,user_agent)
		values ($1,$2,$3,$4,$5,$6,$7,$8,'INITIATED',$9,$10,$11,$12,$13) returning id`,
		*st.UniversityID, st.ID, plan.TermID, plan.FinancialTermID, gatewayRowID,
		placeholder, amount, description,
		nilIfEmpty(in.PayerName), nilIfEmpty(in.PayerMobile), nilIfEmpty(in.PayerEmail),
		nilIfEmpty(in.ClientIP), nilIfEmpty(truncate(in.UserAgent, 300))).Scan(&txnID)
	if err != nil {
		return nil, "ثبت تراکنش پرداخت با خطا مواجه شد. لطفاً دوباره تلاش کنید.", 500
	}

	callbackURL := s.paymentCallbackURL(ctx)
	if strings.TrimSpace(callbackURL) == "/api/payment/callback" && in.CallbackBase != "" {
		callbackURL = strings.TrimRight(in.CallbackBase, "/") + "/api/payment/callback"
	}
	startRes := resolved.adapter.Start(ctx, StartRequest{
		Amount: amount, Description: description, OrderID: strconv.FormatInt(txnID, 10),
		CallbackURL: callbackURL, Mobile: in.PayerMobile, Email: in.PayerEmail,
	})
	if !startRes.OK {
		_, _ = s.Pool.Exec(ctx,
			`update payment_transactions set status='FAILED', gateway_status='START_FAILED', "updatedAt"=now() where id=$1`, txnID)
		s.audit(ctx, &userID, "PAYMENT_START_FAILED", txnID,
			fmt.Sprintf(`{"amount":%d,"planAmount":%d,"isPartial":%v,"kind":%q,"gatewayCode":%q}`,
				amount, plan.Amount, isPartial, in.Kind, resolved.code))
		return nil, startRes.Error, 400
	}
	if _, err := s.Pool.Exec(ctx,
		`update payment_transactions set status='REDIRECTED', authority=$2, "updatedAt"=now() where id=$1`,
		txnID, startRes.Authority); err != nil {
		_, _ = s.Pool.Exec(ctx, `update payment_transactions set status='FAILED', "updatedAt"=now() where id=$1`, txnID)
		return nil, "ثبت مرجع پرداخت در سامانه با خطا مواجه شد. لطفاً دوباره تلاش کنید.", 500
	}
	s.audit(ctx, &userID, "PAYMENT_STARTED", txnID,
		fmt.Sprintf(`{"amount":%d,"planAmount":%d,"isPartial":%v,"kind":%q,"gatewayCode":%q}`,
			amount, plan.Amount, isPartial, in.Kind, resolved.code))
	return &StartOutput{RedirectURL: startRes.RedirectURL, Ref: txnID, Amount: amount, Description: description}, "", 200
}

func (s *Service) resolveGatewayRowID(ctx context.Context, universityID int64, code string) int64 {
	var id int64
	find := func() int64 {
		if err := s.Pool.QueryRow(ctx,
			`select id from payment_gateways where "universityId"=$1 and code=$2 limit 1`, universityID, code).Scan(&id); err == nil {
			return id
		}
		return 0
	}
	if existing := find(); existing > 0 {
		return existing
	}
	_ = s.Pool.QueryRow(ctx, `
		insert into payment_gateways ("universityId",code,title,"isActive","isSandbox",config)
		values ($1,$2,$2,1,1,'{}'::jsonb)
		on conflict ("universityId",code) do nothing returning id`, universityID, code).Scan(&id)
	if id > 0 {
		return id
	}
	return find()
}

// ── Callback ──

var cancelStatuses = map[string]bool{
	"NOK": true, "CANCEL": true, "CANCELLED": true, "CANCELED": true,
	"FAILED": true, "FAIL": true, "ERROR": true, "DECLINED": true,
}

// Callback mirrors GET /api/payment/callback; returns pay status + ref.
func (s *Service) Callback(ctx context.Context, authority, gwStatus string) (string, int64) {
	authority = strings.TrimSpace(authority)
	gwStatus = strings.TrimSpace(gwStatus)
	if authority == "" {
		return "failed", 0
	}
	var txn struct {
		ID              int64
		UniversityID    int64
		StudentID       int64
		TermID          *int64
		FinancialTermID *int64
		GatewayID       int64
		Amount          string
		Description     *string
		Status          string
	}
	err := s.Pool.QueryRow(ctx, `
		select id,"universityId","studentId","termId","financialTermId","gatewayId",
		       amount::text,description,status
		  from payment_transactions where authority=$1 limit 1`, authority).
		Scan(&txn.ID, &txn.UniversityID, &txn.StudentID, &txn.TermID, &txn.FinancialTermID,
			&txn.GatewayID, &txn.Amount, &txn.Description, &txn.Status)
	if err != nil {
		return "failed", 0
	}
	if gwStatus != "" && cancelStatuses[strings.ToUpper(gwStatus)] {
		if txn.Status != "VERIFIED" {
			_, _ = s.Pool.Exec(ctx,
				`update payment_transactions set status='CANCELLED', gateway_status=$2, "updatedAt"=now() where id=$1`,
				txn.ID, truncate(gwStatus, 50))
		}
		return "cancelled", txn.ID
	}
	if txn.Status == "VERIFIED" {
		return "success", txn.ID
	}
	adapter := s.adapterForTxn(ctx, txn.UniversityID, txn.GatewayID)
	if adapter == nil {
		_, _ = s.Pool.Exec(ctx, `update payment_transactions set status='FAILED', "updatedAt"=now() where id=$1`, txn.ID)
		return "failed", txn.ID
	}
	amountF, _ := strconv.ParseFloat(txn.Amount, 64)
	amount := int64(math.Round(amountF))
	verify := adapter.Verify(ctx, authority, amount, gwStatus)
	if !verify.OK {
		_, _ = s.Pool.Exec(ctx,
			`update payment_transactions set status='FAILED', gateway_status=$2, "updatedAt"=now() where id=$1`,
			txn.ID, nilIfEmpty(truncate(verify.Status, 50)))
		s.audit(ctx, nil, "PAYMENT_VERIFY_FAILED", txn.ID,
			fmt.Sprintf(`{"amount":%d,"gatewayStatus":%q}`, amount, verify.Status))
		return "failed", txn.ID
	}

	// Idempotent ledger write + verify, atomically (same as Next).
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return "failed", txn.ID
	}
	defer tx.Rollback(ctx)
	var lockedStatus string
	var lockedDesc *string
	var lockedTerm, lockedFin *int64
	var lockedStudent, lockedUni int64
	err = tx.QueryRow(ctx, `
		select status,description,"termId","financialTermId","studentId","universityId"
		  from payment_transactions where id=$1 for update`, txn.ID).
		Scan(&lockedStatus, &lockedDesc, &lockedTerm, &lockedFin, &lockedStudent, &lockedUni)
	if err != nil {
		return "failed", txn.ID
	}
	if lockedStatus == "VERIFIED" {
		return "success", txn.ID
	}
	var existingLedger int64
	err = tx.QueryRow(ctx, `
		select id from student_ledger
		 where "referenceId"=$1 and "studentId"=$2 and "transactionType"='PAYMENT' limit 1`,
		txn.ID, lockedStudent).Scan(&existingLedger)
	if err == nil {
		_, _ = tx.Exec(ctx, `
			update payment_transactions set status='VERIFIED', "ledgerTxnId"=$2,
			       verified_at=coalesce(verified_at,now()), "updatedAt"=now() where id=$1`,
			txn.ID, existingLedger)
		if tx.Commit(ctx) != nil {
			return "failed", txn.ID
		}
		return "success", txn.ID
	}
	desc := "شهریه"
	if lockedDesc != nil && *lockedDesc != "" {
		desc = *lockedDesc
	}
	var ledgerID int64
	err = tx.QueryRow(ctx, `
		insert into student_ledger
		  ("universityId","studentId","termId","financialTermId","transactionType",amount,description,"referenceId","depositType","depositDate")
		values ($1,$2,$3,$4,'PAYMENT',$5,$6,$7,'ONLINE',now()) returning id`,
		lockedUni, lockedStudent, lockedTerm, lockedFin, amount,
		fmt.Sprintf("پرداخت آنلاین — %s (تراکنش #%d)", desc, txn.ID), txn.ID).Scan(&ledgerID)
	if err != nil {
		return "failed", txn.ID
	}
	_, err = tx.Exec(ctx, `
		update payment_transactions set status='VERIFIED', bank_ref_id=$2, card_pan=$3,
		       gateway_status=$4, verified_at=now(), "ledgerTxnId"=$5, "updatedAt"=now()
		 where id=$1`, txn.ID, nilIfEmpty(truncate(verify.RefID, 50)), maskPan(verify.CardPan),
		nilIfEmpty(truncate(verify.Status, 50)), ledgerID)
	if err != nil {
		return "failed", txn.ID
	}
	// Audit inside the same tx (hash chain, best effort like Next).
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1 for update`).Scan(&prev)
	wage := s.wageSplit(ctx, amount)
	details := fmt.Sprintf(`{"studentId":%d,"amount":%d,"ledgerTxnId":%d,"gatewayStatus":%q,"wagePercent":%v,"wageAmount":%d,"netAmount":%d}`,
		lockedStudent, amount, ledgerID, verify.Status, wage.Percent, wage.Wage, wage.Net)
	h := sha256.Sum256([]byte(prev + "|PAYMENT_VERIFIED|payment_transactions|" + strconv.FormatInt(txn.ID, 10) + "|" + details))
	_, _ = tx.Exec(ctx, `
		insert into audit_logs ("actorUserId",action,"entityType","entityId",details,"prevHash",hash)
		values (null,'PAYMENT_VERIFIED','payment_transactions',$1,$2,$3,$4)`,
		txn.ID, details, prev, hex.EncodeToString(h[:]))
	if tx.Commit(ctx) != nil {
		return "failed", txn.ID
	}
	return "success", txn.ID
}

// ── Status ──

type TxnStatus struct {
	Status        string  `json:"status"`
	Amount        int64   `json:"amount"`
	GatewayStatus *string `json:"gatewayStatus"`
	CreatedAt     *string `json:"createdAt"`
}

// Status mirrors GET /api/payment/status (own transactions only).
func (s *Service) Status(ctx context.Context, userID, ref int64) (*TxnStatus, string, int) {
	rows, err := s.Pool.Query(ctx, `select id from students where "userId"=$1`, userID)
	if err != nil {
		return nil, "بررسی وضعیت پرداخت در حال حاضر ممکن نیست.", 500
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	if len(ids) == 0 {
		return nil, "پروندهٔ دانشجویی شما پیدا نشد.", 404
	}
	var out TxnStatus
	var amount string
	err = s.Pool.QueryRow(ctx, `
		select status, amount::text, gateway_status, "createdAt"::text
		  from payment_transactions where id=$1 and "studentId" = any($2) limit 1`, ref, ids).
		Scan(&out.Status, &amount, &out.GatewayStatus, &out.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, "تراکنش موردنظر پیدا نشد.", 404
	}
	if err != nil {
		return nil, "بررسی وضعیت پرداخت در حال حاضر ممکن نیست.", 500
	}
	f, _ := strconv.ParseFloat(amount, 64)
	out.Amount = int64(math.Round(f))
	return &out, "", 200
}

// ── helpers ──

func (s *Service) audit(ctx context.Context, actorID *int64, action string, entityID int64, details string) {
	var prev string
	_ = s.Pool.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	h := sha256.Sum256([]byte(prev + "|" + action + "|payment_transactions|" + strconv.FormatInt(entityID, 10) + "|" + details))
	_, _ = s.Pool.Exec(ctx, `
		insert into audit_logs ("actorUserId",action,"entityType","entityId",details,"prevHash",hash)
		values ($1,$2,'payment_transactions',$3,$4,$5,$6)`,
		actorID, action, entityID, details, prev, hex.EncodeToString(h[:]))
}

func maskPan(pan string) *string {
	digits := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, pan)
	if digits == "" {
		return nil
	}
	if len(digits) < 10 {
		s := "****"
		return &s
	}
	s := digits[:6] + "******" + digits[len(digits)-4:]
	return &s
}

func nilIfEmpty(s string) *string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return &s
}

func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
