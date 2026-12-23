// ═══ Wave C: payments, reconciliation, course-tuition ═══
// Port of admin/finance/payments, reconciliation, course-tuition in Next.
// Money stays integer rials; manual verification is idempotent under a row
// lock exactly like the Next server action.
package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/fa"
	"backend-go/internal/finance"
	"backend-go/internal/session"
)

func (s *Service) settingValue(ctx context.Context, key string) string {
	if s.Store == nil {
		return ""
	}
	v, err := s.Store.Get(ctx, key)
	if err != nil {
		return ""
	}
	return v
}

// ── Payments ────────────────────────────────────────────────────────────────

type PaymentRow struct {
	ID            int64   `json:"id"`
	Amount        string  `json:"amount"`
	Status        *string `json:"status"`
	GatewayStatus *string `json:"gatewayStatus"`
	BankRefID     *string `json:"bankRefId"`
	Authority     *string `json:"authority"`
	Description   *string `json:"description"`
	CreatedAt     *string `json:"createdAt"`
	PayerName     *string `json:"payerName"`
	StudentID     int64   `json:"studentId"`
	StudentCode   *string `json:"studentCode"`
	StudentName   string  `json:"studentName"`
}

type GatewayRow struct {
	ID        int64  `json:"id"`
	Code      string `json:"code"`
	Title     string `json:"title"`
	IsActive  bool   `json:"isActive"`
	IsSandbox bool   `json:"isSandbox"`
	Config    string `json:"config"`
}

type PaymentsPage struct {
	Locked      bool         `json:"locked"`
	Rows        []PaymentRow `json:"rows"`
	Gateways    []GatewayRow `json:"gateways"`
	Policy      string       `json:"policy"`
	PolicyLabel string       `json:"policyLabel"`
	Provider    string       `json:"provider"`
}

func (s *Service) GetPaymentsPage(ctx context.Context, user *session.User, cookie string) (*PaymentsPage, error) {
	policy := finance.NormalizePaymentPolicy(s.settingValue(ctx, "ENROLLMENT_PAYMENT_POLICY"))
	page := &PaymentsPage{
		Rows: []PaymentRow{}, Gateways: []GatewayRow{},
		Policy: string(policy), PolicyLabel: finance.PaymentPolicyLabels[policy],
		Provider: strings.TrimSpace(s.settingValue(ctx, "PAY_PROVIDER")),
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		page.Locked = true
		return page, nil
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select pt.id, pt.amount::text, pt.status, pt.gateway_status, pt.bank_ref_id,
		       pt.authority, pt.description, pt."createdAt", pt.payer_name,
		       pt."studentId", st."studentCode", u."firstName", u."lastName"
		from payment_transactions pt
		left join students st on st.id = pt."studentId"
		left join users u on u.id = st."userId"
		where pt."universityId" = $1
		order by pt.id desc
		limit 200`, *uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r PaymentRow
		var created *time.Time
		var first, last *string
		if err := rows.Scan(&r.ID, &r.Amount, &r.Status, &r.GatewayStatus, &r.BankRefID,
			&r.Authority, &r.Description, &created, &r.PayerName, &r.StudentID,
			&r.StudentCode, &first, &last); err != nil {
			return nil, err
		}
		if created != nil {
			v := created.UTC().Format(time.RFC3339)
			r.CreatedAt = &v
		}
		r.StudentName = strings.TrimSpace(strVal(first) + " " + strVal(last))
		if r.StudentName == "" {
			r.StudentName = "—"
		}
		page.Rows = append(page.Rows, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	grows, err := s.DB.Pool.Query(ctx, `
		select id, code, title, "isActive", "isSandbox", coalesce(config, '{}'::jsonb)::text
		from payment_gateways
		where "universityId" = $1
		order by "sortOrder" desc nulls last, id`, *uniID)
	if err != nil {
		return nil, err
	}
	defer grows.Close()
	for grows.Next() {
		var g GatewayRow
		var active, sandbox int
		if err := grows.Scan(&g.ID, &g.Code, &g.Title, &active, &sandbox, &g.Config); err != nil {
			return nil, err
		}
		g.IsActive = active != 0
		g.IsSandbox = sandbox != 0
		page.Gateways = append(page.Gateways, g)
	}
	return page, grows.Err()
}

type PaymentActionInput struct {
	PaymentID int64 `json:"paymentId"`
}

type VerifyPaymentResult struct {
	Already  bool  `json:"already"`
	LedgerID int64 `json:"ledgerId,omitempty"`
}

// VerifyPaymentManually mirrors verifyPaymentManually: row lock, already
// verified is a no-op, cancelled/failed rejected, one positive PAYMENT
// ledger row keyed by referenceId = transaction id. Stricter than Next:
// the transaction must belong to the active university.
func (s *Service) VerifyPaymentManually(ctx context.Context, user *session.User, cookie string, paymentID int64) (*VerifyPaymentResult, error) {
	if paymentID <= 0 {
		return nil, errors.New("شناسهٔ تراکنش معتبر نیست.")
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return nil, errors.New("دانشگاه جاری مشخص نیست.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var studentID, txnUni int64
	var termID, finTermID *int64
	var amountText, status string
	var description *string
	err = tx.QueryRow(ctx, `
		select "studentId", "universityId", "termId", "financialTermId",
		       amount::text, status, description
		from payment_transactions where id = $1 for update`, paymentID).
		Scan(&studentID, &txnUni, &termID, &finTermID, &amountText, &status, &description)
	if err == pgx.ErrNoRows || (err == nil && txnUni != *uniID) {
		return nil, errors.New("تراکنش یافت نشد.")
	}
	if err != nil {
		return nil, err
	}
	if status == "VERIFIED" {
		return &VerifyPaymentResult{Already: true}, tx.Commit(ctx)
	}
	if status == "CANCELLED" || status == "FAILED" {
		return nil, errors.New("تراکنش لغو/ناموفق را نمیتوان تأیید کرد.")
	}
	amountFloat, _ := strconv.ParseFloat(amountText, 64)
	amount := int64(math.Round(amountFloat))
	if amount <= 0 {
		return nil, errors.New("مبلغ تراکنش معتبر نیست.")
	}
	var ledgerID int64
	err = tx.QueryRow(ctx, `
		select id from student_ledger
		where "referenceId" = $1 and "transactionType" = 'PAYMENT'
		order by id limit 1`, paymentID).Scan(&ledgerID)
	if err == pgx.ErrNoRows {
		desc := "پرداخت آنلاین شهریه"
		if description != nil {
			desc = *description
		}
		desc = fmt.Sprintf("%s — تأیید دستی تراکنش #%d", desc, paymentID)
		err = tx.QueryRow(ctx, `
			insert into student_ledger
			  ("studentId", "universityId", "termId", "financialTermId",
			   "transactionType", amount, description, "referenceId",
			   "depositType", "depositDate")
			values ($1,$2,$3,$4,'PAYMENT',$5,$6,$7,'ONLINE',now())
			returning id`, studentID, txnUni, termID, finTermID, amount, desc, paymentID).Scan(&ledgerID)
	}
	if err != nil || ledgerID <= 0 {
		if err != nil {
			return nil, err
		}
		return nil, errors.New("ثبت در دفتر مالی ممکن نشد.")
	}
	if _, err := tx.Exec(ctx, `
		update payment_transactions
		set status = 'VERIFIED', verified_at = now(), "ledgerTxnId" = $2,
		    gateway_status = 'MANUAL_VERIFY', "updatedAt" = now()
		where id = $1`, paymentID, ledgerID); err != nil {
		return nil, err
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_PAYMENT_MANUAL_VERIFY",
		"payment_transactions", paymentID,
		auditJSON(map[string]any{"studentId": studentID, "amount": amount, "ledgerId": ledgerID}))
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &VerifyPaymentResult{LedgerID: ledgerID}, nil
}

func (s *Service) CancelPayment(ctx context.Context, user *session.User, cookie string, paymentID int64) error {
	if paymentID <= 0 {
		return errors.New("شناسهٔ تراکنش معتبر نیست.")
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return errors.New("دانشگاه جاری مشخص نیست.")
	}
	var status string
	err := s.DB.Pool.QueryRow(ctx,
		`select status from payment_transactions where id = $1 and "universityId" = $2`,
		paymentID, *uniID).Scan(&status)
	if err == pgx.ErrNoRows {
		return errors.New("تراکنش یافت نشد.")
	}
	if err != nil {
		return err
	}
	if status != "INITIATED" && status != "REDIRECTED" {
		return errors.New("فقط تراکنش معلق قابل ابطال است.")
	}
	tag, err := s.DB.Pool.Exec(ctx, `
		update payment_transactions
		set status = 'CANCELLED', gateway_status = 'MANUAL_CANCEL', "updatedAt" = now()
		where id = $1 and "universityId" = $2 and status in ('INITIATED','REDIRECTED')`,
		paymentID, *uniID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("فقط تراکنش معلق قابل ابطال است.")
	}
	_ = s.writeAdminAudit(ctx, user.ID, "FINANCE_PAYMENT_MANUAL_CANCEL",
		"payment_transactions", paymentID, auditJSON(map[string]any{"paymentId": paymentID}))
	return nil
}

type SaveGatewayInput struct {
	ID        int64  `json:"id"`
	Code      string `json:"code"`
	Title     string `json:"title"`
	IsActive  bool   `json:"isActive"`
	IsSandbox bool   `json:"isSandbox"`
	Config    string `json:"config"`
}

var gatewayCodeRe = regexp.MustCompile(`^[A-Z0-9_]{2,40}$`)

func (s *Service) SaveGateway(ctx context.Context, user *session.User, cookie string, in SaveGatewayInput) error {
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return errors.New("دانشگاه جاری مشخص نیست.")
	}
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	title := strings.TrimSpace(in.Title)
	if !gatewayCodeRe.MatchString(code) {
		return errors.New("کد درگاه فقط حروف لاتین، عدد و زیرخط (۲ تا ۴۰ کاراکتر) مجاز است.")
	}
	if title == "" {
		return errors.New("عنوان درگاه الزامی است.")
	}
	rawConfig := strings.TrimSpace(in.Config)
	if rawConfig == "" {
		rawConfig = "{}"
	}
	var config map[string]any
	if err := json.Unmarshal([]byte(rawConfig), &config); err != nil || config == nil {
		return errors.New("تنظیمات درگاه باید JSON معتبر باشد.")
	}
	active, sandbox := 0, 0
	if in.IsActive {
		active = 1
	}
	if in.IsSandbox {
		sandbox = 1
	}
	if in.ID > 0 {
		tag, err := s.DB.Pool.Exec(ctx, `
			update payment_gateways
			set code = $3, title = $4, "isActive" = $5, "isSandbox" = $6,
			    config = $7::jsonb, "updatedAt" = now()
			where id = $1 and "universityId" = $2`,
			in.ID, *uniID, code, title, active, sandbox, rawConfig)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return errors.New("درگاه یافت نشد.")
		}
	} else {
		if _, err := s.DB.Pool.Exec(ctx, `
			insert into payment_gateways
			  ("universityId", code, title, "isActive", "isSandbox", config, "createdAt", "updatedAt")
			values ($1,$2,$3,$4,$5,$6::jsonb,now(),now())
			on conflict ("universityId", code) do update set
			  title = excluded.title, "isActive" = excluded."isActive",
			  "isSandbox" = excluded."isSandbox", config = excluded.config,
			  "updatedAt" = now()`,
			*uniID, code, title, active, sandbox, rawConfig); err != nil {
			return err
		}
	}
	// Audit deliberately excludes config (may contain gateway secrets).
	_ = s.writeAdminAudit(ctx, user.ID, "FINANCE_GATEWAY_SAVE", "payment_gateways", in.ID,
		auditJSON(map[string]any{"code": code, "universityId": *uniID}))
	return nil
}

// ── Reconciliation (read-only) ──────────────────────────────────────────────

type ReconRow struct {
	StudentID   int64   `json:"studentId"`
	Student     *string `json:"student"`
	Code        *string `json:"code"`
	CourseCode  *string `json:"courseCode,omitempty"`
	CourseTitle *string `json:"courseTitle,omitempty"`
	TermID      *int64  `json:"termId,omitempty"`
	Count       *int64  `json:"count,omitempty"`
	Amount      *string `json:"amount,omitempty"`
	Date        *string `json:"date,omitempty"`
	Type        *string `json:"type,omitempty"`
}

type ReconSection struct {
	Key   string     `json:"key"`
	Title string     `json:"title"`
	Hint  string     `json:"hint"`
	Total int64      `json:"total"`
	Rows  []ReconRow `json:"rows"`
}

type ReconciliationPage struct {
	Sections []ReconSection `json:"sections"`
}

func (s *Service) GetReconciliation(ctx context.Context, user *session.User, cookie string) (*ReconciliationPage, error) {
	sections := []ReconSection{
		{Key: "dupes", Title: "ثبت تکراریِ یک درس در یک نیمسال",
			Hint: "باید یک ردیف باشد؛ ردیف‌های اضافی در کارنامه ادغام می‌شوند ولی دادهٔ دفتر هنوز تکراری است.", Rows: []ReconRow{}},
		{Key: "noReceipt", Title: "پرداختِ بدون شمارهٔ فیش",
			Hint: "برای استعلام بانکی و تطبیق، شمارهٔ فیش لازم است.", Rows: []ReconRow{}},
		{Key: "badAmount", Title: "تراکنش با مبلغ صفر یا منفی",
			Hint: "معمولاً خطای ورود داده است و مانده را منحرف می‌کند.", Rows: []ReconRow{}},
		{Key: "noTuition", Title: "ثبت‌نامِ فعال بدون رکورد شهریه در همان ترم",
			Hint: "یعنی شهریه‌ای برای این ترم صادر نشده؛ ممکن است تعرفه یا انتقال ناقص باشد.", Rows: []ReconRow{}},
	}
	page := &ReconciliationPage{Sections: sections}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return page, nil
	}
	uni := *uniID
	// Each section fails soft to empty, like Next q().
	scan := func(idx int, query string, fill func(*ReconRow, pgx.Rows) error) {
		rows, err := s.DB.Pool.Query(ctx, query, uni)
		if err != nil {
			return
		}
		defer rows.Close()
		for rows.Next() {
			var r ReconRow
			if fill(&r, rows) == nil {
				page.Sections[idx].Rows = append(page.Sections[idx].Rows, r)
			}
		}
	}
	total := func(idx int, query string) {
		var n int64
		if err := s.DB.Pool.QueryRow(ctx, query, uni).Scan(&n); err == nil {
			page.Sections[idx].Total = n
		} else {
			page.Sections[idx].Total = int64(len(page.Sections[idx].Rows))
		}
	}
	scan(0, `
		select s.id, u."firstName" || ' ' || u."lastName", s."studentCode",
		       c.code, c.title, co."termId", count(*)
		from enrollments e
		join course_offerings co on co.id = e."offeringId"
		join courses c on c.id = co."courseId"
		join students s on s.id = e."studentId"
		left join users u on u.id = s."userId"
		where e.status <> 'DROPPED' and s."universityId" = $1
		group by s.id, u."firstName", u."lastName", s."studentCode", c.code, c.title, co."termId"
		having count(*) > 1
		order by count(*) desc
		limit 25`, func(r *ReconRow, rows pgx.Rows) error {
		return rows.Scan(&r.StudentID, &r.Student, &r.Code, &r.CourseCode, &r.CourseTitle, &r.TermID, &r.Count)
	})
	scan(1, `
		select s.id, u."firstName" || ' ' || u."lastName", s."studentCode",
		       l.amount::text, l."depositDate"::text
		from student_ledger l
		join students s on s.id = l."studentId"
		left join users u on u.id = s."userId"
		where l."transactionType" = 'PAYMENT'
		  and (l."receiptNo" is null or btrim(l."receiptNo") = '')
		  and s."universityId" = $1
		order by l.id desc
		limit 25`, func(r *ReconRow, rows pgx.Rows) error {
		return rows.Scan(&r.StudentID, &r.Student, &r.Code, &r.Amount, &r.Date)
	})
	scan(2, `
		select s.id, u."firstName" || ' ' || u."lastName", s."studentCode",
		       l."transactionType", l.amount::text
		from student_ledger l
		join students s on s.id = l."studentId"
		left join users u on u.id = s."userId"
		where (l.amount is null or l.amount <= 0)
		  and s."universityId" = $1
		order by l.id desc
		limit 25`, func(r *ReconRow, rows pgx.Rows) error {
		return rows.Scan(&r.StudentID, &r.Student, &r.Code, &r.Type, &r.Amount)
	})
	scan(3, `
		select s.id, u."firstName" || ' ' || u."lastName", s."studentCode",
		       co."termId", count(*)
		from enrollments e
		join course_offerings co on co.id = e."offeringId"
		join students s on s.id = e."studentId"
		left join users u on u.id = s."userId"
		where e.status <> 'DROPPED' and s."universityId" = $1
		  and not exists (
		    select 1 from student_ledger l
		    where l."studentId" = e."studentId"
		      and l."termId" = co."termId"
		      and l."transactionType" in ('TUITION_FIXED','TUITION_VARIABLE'))
		group by s.id, u."firstName", u."lastName", s."studentCode", co."termId"
		order by count(*) desc
		limit 25`, func(r *ReconRow, rows pgx.Rows) error {
		return rows.Scan(&r.StudentID, &r.Student, &r.Code, &r.TermID, &r.Count)
	})
	total(0, `select count(*) from (select 1 from enrollments e
		join course_offerings co on co.id=e."offeringId"
		join students s on s.id=e."studentId"
		where e.status <> 'DROPPED' and s."universityId"=$1
		group by s.id, co."courseId", co."termId" having count(*)>1) t`)
	total(1, `select count(*) from student_ledger l join students s on s.id=l."studentId"
		where l."transactionType"='PAYMENT'
		  and (l."receiptNo" is null or btrim(l."receiptNo")='')
		  and s."universityId"=$1`)
	total(2, `select count(*) from student_ledger l join students s on s.id=l."studentId"
		where (l.amount is null or l.amount <= 0) and s."universityId"=$1`)
	total(3, `select count(*) from (select 1 from enrollments e
		join course_offerings co on co.id=e."offeringId"
		join students s on s.id=e."studentId"
		where e.status <> 'DROPPED' and s."universityId"=$1
		  and not exists (select 1 from student_ledger l
		    where l."studentId"=e."studentId" and l."termId"=co."termId"
		      and l."transactionType" in ('TUITION_FIXED','TUITION_VARIABLE'))
		group by s.id, co."termId") t`)
	return page, nil
}

// ── Course tuition overrides ────────────────────────────────────────────────

type CourseTuitionRow struct {
	ID          int64   `json:"id"`
	StudentCode *string `json:"studentCode"`
	Student     string  `json:"student"`
	CourseCode  string  `json:"courseCode"`
	CourseTitle string  `json:"courseTitle"`
	TermID      *int64  `json:"termId"`
	TermTitle   *string `json:"termTitle"`
	PerUnit     string  `json:"perUnitAmount"`
	Reason      *string `json:"reason"`
}

type CourseTuitionPage struct {
	Rows  []CourseTuitionRow `json:"rows"`
	Terms []struct {
		ID    int64  `json:"id"`
		Title string `json:"title"`
	} `json:"terms"`
}

func (s *Service) GetCourseTuition(ctx context.Context, user *session.User, cookie string) (*CourseTuitionPage, error) {
	page := &CourseTuitionPage{Rows: []CourseTuitionRow{}}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID != nil {
		rows, err := s.DB.Pool.Query(ctx, `
			select o.id, st."studentCode",
			       coalesce(u."firstName" || ' ' || u."lastName", '—'),
			       c.code, c.title, o."termId", t.title,
			       o."perUnitAmount"::text, o.reason
			from student_course_tuition_overrides o
			join students st on st.id = o."studentId"
			left join users u on u.id = st."userId"
			join courses c on c.id = o."courseId"
			left join academic_terms t on t.id = o."termId"
			where o."isActive" = 1 and st."universityId" = $1
			order by o.id desc
			limit 200`, *uniID)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var r CourseTuitionRow
				if rows.Scan(&r.ID, &r.StudentCode, &r.Student, &r.CourseCode,
					&r.CourseTitle, &r.TermID, &r.TermTitle, &r.PerUnit, &r.Reason) == nil {
					page.Rows = append(page.Rows, r)
				}
			}
		}
	}
	// Terms scoped to the active university (Next lists all; stricter here).
	var trows pgx.Rows
	var err error
	if uniID != nil {
		trows, err = s.DB.Pool.Query(ctx, `
			select id, title from academic_terms
			where "universityId" = $1 or "universityId" is null
			order by id desc limit 60`, *uniID)
	} else {
		trows, err = s.DB.Pool.Query(ctx, `
			select id, title from academic_terms
			where "universityId" is null order by id desc limit 60`)
	}
	if err == nil {
		defer trows.Close()
		for trows.Next() {
			var term struct {
				ID    int64  `json:"id"`
				Title string `json:"title"`
			}
			if trows.Scan(&term.ID, &term.Title) == nil {
				page.Terms = append(page.Terms, term)
			}
		}
	}
	if page.Terms == nil {
		page.Terms = []struct {
			ID    int64  `json:"id"`
			Title string `json:"title"`
		}{}
	}
	return page, nil
}

type SaveCourseTuitionInput struct {
	StudentCode   string    `json:"studentCode"`
	CourseCode    string    `json:"courseCode"`
	TermID        *int64    `json:"termId"`
	PerUnitAmount RialInput `json:"perUnitAmount"`
	Reason        string    `json:"reason"`
}

func (s *Service) SaveCourseTuition(ctx context.Context, user *session.User, cookie string, in SaveCourseTuitionInput) (int64, error) {
	studentCode := strings.TrimSpace(fa.ToEnDigits(in.StudentCode))
	courseCode := strings.TrimSpace(fa.ToEnDigits(in.CourseCode))
	if studentCode == "" || courseCode == "" || in.PerUnitAmount.Invalid || in.PerUnitAmount.Value <= 0 {
		return 0, errors.New("شمارهٔ دانشجویی، کد درس و مبلغِ هر واحد الزامی است (مبلغ باید بزرگ‌تر از صفر باشد).")
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return 0, errors.New("دانشگاه جاری مشخص نیست.")
	}
	var studentID int64
	err := s.DB.Pool.QueryRow(ctx, `
		select id from students
		where "studentCode" = $1 and "universityId" = $2
		order by id limit 1`, studentCode, *uniID).Scan(&studentID)
	if err == pgx.ErrNoRows {
		return 0, errors.New("دانشجویی با این شماره پیدا نشد.")
	}
	if err != nil {
		return 0, err
	}
	var courseID int64
	err = s.DB.Pool.QueryRow(ctx, `
		select id from courses
		where code = $1 and ("universityId" = $2 or "universityId" is null)
		order by ("universityId" is null), id limit 1`, courseCode, *uniID).Scan(&courseID)
	if err == pgx.ErrNoRows {
		return 0, errors.New("درسی با این کد پیدا نشد.")
	}
	if err != nil {
		return 0, err
	}
	if in.TermID != nil && *in.TermID <= 0 {
		in.TermID = nil
	}
	var reason *string
	if v := strings.TrimSpace(in.Reason); v != "" {
		reason = &v
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		update student_course_tuition_overrides set "isActive" = 0
		where "studentId" = $1 and "courseId" = $2
		  and (("termId" is null and $3::bigint is null) or "termId" = $3)`,
		studentID, courseID, in.TermID); err != nil {
		return 0, err
	}
	var id int64
	if err := tx.QueryRow(ctx, `
		insert into student_course_tuition_overrides
		  ("studentId", "courseId", "termId", "perUnitAmount", reason,
		   "isActive", "createdBy", "universityId")
		values ($1,$2,$3,$4,$5,1,$6,$7)
		returning id`, studentID, courseID, in.TermID, in.PerUnitAmount.Value,
		reason, user.ID, *uniID).Scan(&id); err != nil {
		return 0, err
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_COURSE_TUITION_SAVE",
		"student_course_tuition_overrides", id,
		auditJSON(map[string]any{
			"studentId": studentID, "courseId": courseID, "termId": in.TermID,
			"perUnitAmount": in.PerUnitAmount.Value,
		}))
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return id, nil
}

func (s *Service) DeactivateCourseTuition(ctx context.Context, user *session.User, cookie string, id int64) error {
	if id <= 0 {
		return errors.New("شناسهٔ رکورد معتبر نیست.")
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return errors.New("دانشگاه جاری مشخص نیست.")
	}
	tag, err := s.DB.Pool.Exec(ctx, `
		update student_course_tuition_overrides o set "isActive" = 0
		from students st
		where o.id = $1 and st.id = o."studentId" and st."universityId" = $2`,
		id, *uniID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("رکورد یافت نشد.")
	}
	_ = s.writeAdminAudit(ctx, user.ID, "FINANCE_COURSE_TUITION_DEACTIVATE",
		"student_course_tuition_overrides", id, auditJSON(map[string]any{"id": id}))
	return nil
}
