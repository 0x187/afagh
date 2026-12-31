// ═══ Wave C: finance desk (میز کار مالی) ═══
// Port of admin/finance/desk + actions/ledger.ts record/reversal and
// desk/actions.ts search/clearance. Money is safe integer rials only;
// negative rows are created solely by the reversal path (row lock +
// remaining cap + segregation of duties), exactly like Next.
package admin

import (
	"backend-go/internal/pii"
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/fa"
	"backend-go/internal/money"
	"backend-go/internal/session"
)

// RequireStudentUni is the exported object-level finance read/write guard.
func (s *Service) RequireStudentUni(ctx context.Context, user *session.User, cookie string, studentID int64) (int64, error) {
	return s.requireStudentUni(ctx, user, cookie, studentID)
}

// requireStudentUni mirrors actions/shared.ts requireStudentUni.
func (s *Service) requireStudentUni(ctx context.Context, user *session.User, cookie string, studentID int64) (int64, error) {
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return 0, errors.New("دانشگاه فعال نامشخص است.")
	}
	var stuUni *int64
	err := s.DB.Pool.QueryRow(ctx,
		`select "universityId" from students where id = $1`, studentID).Scan(&stuUni)
	if err == pgx.ErrNoRows {
		return 0, errors.New("دانشجو یافت نشد.")
	}
	if err != nil {
		return 0, err
	}
	if stuUni != nil && *stuUni != *uniID {
		return 0, errors.New("دانشجو متعلق به دانشگاه دیگری است.")
	}
	return *uniID, nil
}

func cleanOpt(v string) *string {
	s := strings.TrimSpace(v)
	if s == "" || s == "null" || s == "undefined" {
		return nil
	}
	return &s
}

// ── Search ──────────────────────────────────────────────────────────────────

type DeskCandidate struct {
	ID           int64   `json:"id"`
	StudentCode  *string `json:"studentCode"`
	FullName     string  `json:"fullName"`
	NationalCode *string `json:"nationalCode"`
	MajorTitle   *string `json:"majorTitle"`
	DegreeTitle  *string `json:"degreeTitle"`
	EntryYear    *int    `json:"entryYear"`
	Status       *string `json:"status"`
}

func (s *Service) SearchDeskStudents(ctx context.Context, user *session.User, cookie, q string) ([]DeskCandidate, error) {
	needleRaw := strings.TrimSpace(q)
	if len([]rune(needleRaw)) < 2 {
		return nil, errors.New("عبارت جستجو باید دست‌کم ۲ کاراکتر باشد.")
	}
	pat := fa.FaLikePattern(fa.ToEnDigits(needleRaw))
	codePat := "%" + fa.EscapeLikeChars(fa.ToEnDigits(needleRaw)) + "%"
	uniID := s.UniversityID(ctx, user, cookie)
	rows, err := s.DB.Pool.Query(ctx, `
		select st.id, st."studentCode", u."firstName", u."lastName", u."nationalCodeEnc",
		       m.name, d.title, st."entryYear", st.status
		  from students st
		  join users u on u.id = st."userId"
		  left join majors m on m.id = st."majorId"
		  left join degree_level_configs d on d.id = st."degreeLevelId"
		 where (`+faNormCol(`u."firstName" || ' ' || u."lastName"`)+` ilike $1 escape '\'
				        or st."studentCode" ilike $2 escape '\')
		   and ($3::bigint is null or st."universityId" = $3 or st."universityId" is null)
		 order by st.id desc
		 limit 10`, pat, codePat, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DeskCandidate{}
	for rows.Next() {
		var c DeskCandidate
		var first, last *string
		if err := rows.Scan(&c.ID, &c.StudentCode, &first, &last, pii.ScanCode(&c.NationalCode),
			&c.MajorTitle, &c.DegreeTitle, &c.EntryYear, &c.Status); err != nil {
			return nil, err
		}
		c.FullName = strings.TrimSpace(strVal(first) + " " + strVal(last))
		out = append(out, c)
	}
	return out, rows.Err()
}

// ── Desk extra data (terms, clearances, recent ledger, identity extras) ────

type DeskTerm struct {
	ID        int64   `json:"id"`
	TermCode  *string `json:"termCode"`
	TermTitle string  `json:"termTitle"`
	IsCurrent *int    `json:"isCurrent"`
}

type DeskLedgerRow struct {
	ID              int64   `json:"id"`
	StudentID       int64   `json:"studentId"`
	TermID          *int64  `json:"termId"`
	TransactionType string  `json:"transactionType"`
	CreatedAt       *string `json:"createdAt"`
	DepositDate     *string `json:"depositDate"`
	DepositType     *string `json:"depositType"`
	Amount          float64 `json:"amount"`
	Description     *string `json:"description"`
	ReceiptNo       *string `json:"receiptNo"`
	BankName        *string `json:"bankName"`
}

type DeskExtra struct {
	Terms          []DeskTerm      `json:"terms"`
	ClearedTermIDs map[int64]bool  `json:"clearedTermIds"`
	RecentLedger   []DeskLedgerRow `json:"recentLedger"`
	ParvandehNo    *string         `json:"parvandehNo"`
	SettlementDate *string         `json:"settlementDate"`
	PhotoURL       *string         `json:"photoUrl"`
}

func (s *Service) GetDeskExtra(ctx context.Context, user *session.User, cookie string, studentID int64) (*DeskExtra, error) {
	if _, err := s.requireStudentUni(ctx, user, cookie, studentID); err != nil {
		return nil, err
	}
	uniID := s.UniversityID(ctx, user, cookie)
	extra := &DeskExtra{
		Terms: []DeskTerm{}, ClearedTermIDs: map[int64]bool{}, RecentLedger: []DeskLedgerRow{},
	}
	var userID int64
	var photoKey *string
	if err := s.DB.Pool.QueryRow(ctx, `
		select st."parvandehNo", st."userId", u."photoKey"
		  from students st join users u on u.id = st."userId"
		 where st.id = $1`, studentID).Scan(&extra.ParvandehNo, &userID, &photoKey); err != nil {
		return nil, err
	}
	if photoKey != nil && *photoKey != "" {
		v := fmt.Sprintf("/api/photo/%d", userID)
		extra.PhotoURL = &v
	}
	var settled *time.Time
	_ = s.DB.Pool.QueryRow(ctx, `
		select "clearedAt" from financial_clearances
		 where "studentId" = $1 and "isCleared" = 1
		 order by "clearedAt" desc nulls last limit 1`, studentID).Scan(&settled)
	if settled != nil {
		v := settled.UTC().Format(time.RFC3339)
		extra.SettlementDate = &v
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, "termCode", title, "isCurrent" from academic_terms
		 where ($1::bigint is null or "universityId" = $1 or "universityId" is null)
		 order by id desc`, uniID); err == nil {
		for rows.Next() {
			var t DeskTerm
			if rows.Scan(&t.ID, &t.TermCode, &t.TermTitle, &t.IsCurrent) == nil {
				extra.Terms = append(extra.Terms, t)
			}
		}
		rows.Close()
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select "termId", "isCleared" from financial_clearances where "studentId" = $1`,
		studentID); err == nil {
		for rows.Next() {
			var termID int64
			var cleared *int
			if rows.Scan(&termID, &cleared) == nil {
				extra.ClearedTermIDs[termID] = cleared != nil && *cleared == 1
			}
		}
		rows.Close()
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select id, "studentId", "termId", "transactionType", "createdAt", "depositDate",
		       "depositType", amount::float8, description, "receiptNo", "bankName"
		  from student_ledger where "studentId" = $1
		 order by id desc limit 30`, studentID); err == nil {
		for rows.Next() {
			var r DeskLedgerRow
			var created, deposit *time.Time
			if rows.Scan(&r.ID, &r.StudentID, &r.TermID, &r.TransactionType, &created,
				&deposit, &r.DepositType, &r.Amount, &r.Description, &r.ReceiptNo,
				&r.BankName) == nil {
				if created != nil {
					v := created.UTC().Format(time.RFC3339)
					r.CreatedAt = &v
				}
				if deposit != nil {
					v := deposit.UTC().Format(time.RFC3339)
					r.DepositDate = &v
				}
				extra.RecentLedger = append(extra.RecentLedger, r)
			}
		}
		rows.Close()
	}
	return extra, nil
}

// ── Clearance ───────────────────────────────────────────────────────────────

type SetClearanceInput struct {
	StudentID int64  `json:"studentId"`
	TermID    int64  `json:"termId"`
	Cleared   bool   `json:"cleared"`
	Note      string `json:"note"`
}

func (s *Service) SetTermClearance(ctx context.Context, user *session.User, cookie string, in SetClearanceInput) error {
	if in.StudentID <= 0 {
		return errors.New("دانشجو نامعتبر است.")
	}
	if in.TermID <= 0 {
		return errors.New("نیمسال نامعتبر است.")
	}
	uniID, err := s.requireStudentUni(ctx, user, cookie, in.StudentID)
	if err != nil {
		return err
	}
	cleared := 0
	action := "FINANCE_TERM_CLEARANCE_REVOKED"
	if in.Cleared {
		cleared = 1
		action = "FINANCE_TERM_CLEARED"
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		insert into financial_clearances ("studentId", "termId", "isCleared", "clearedAt", "universityId")
		values ($1,$2,$3,now(),$4)
		on conflict ("studentId", "termId") do update
		  set "isCleared" = excluded."isCleared", "clearedAt" = now()`,
		in.StudentID, in.TermID, cleared, uniID); err != nil {
		return err
	}
	var note *string
	if v := strings.TrimSpace(in.Note); v != "" {
		note = &v
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, action, "financial_clearances", in.StudentID,
		auditJSON(map[string]any{
			"studentId": in.StudentID, "termId": in.TermID,
			"cleared": in.Cleared, "note": note,
		}))
	return tx.Commit(ctx)
}

// ── Record ledger (fish payment) ────────────────────────────────────────────

type DepositInput struct {
	Type              string `json:"type"`
	Date              string `json:"date"`
	ReceiptNo         string `json:"receiptNo"`
	VoucherNo         string `json:"voucherNo"`
	PayerName         string `json:"payerName"`
	PayerNationalCode string `json:"payerNationalCode"`
	BankName          string `json:"bankName"`
	BranchName        string `json:"branchName"`
	AccountNo         string `json:"accountNo"`
	CardNo            string `json:"cardNo"`
}

type RecordLedgerInput struct {
	StudentID       int64        `json:"studentId"`
	TermID          *int64       `json:"termId"`
	TransactionType string       `json:"transactionType"`
	Amount          RialInput    `json:"amount"`
	Description     string       `json:"description"`
	FinancialTermID *int64       `json:"financialTermId"`
	ReferenceID     *int64       `json:"referenceId"`
	Deposit         DepositInput `json:"deposit"`
}

func (s *Service) RecordLedger(ctx context.Context, user *session.User, cookie string, in RecordLedgerInput) (int64, error) {
	if in.TransactionType != "PAYMENT" && in.TransactionType != "CHARGE" && in.TransactionType != "POS_PAYMENT" {
		return 0, errors.New("نوع تراکنش نامعتبر است.")
	}
	if in.Amount.Invalid || in.Amount.Value <= 0 {
		return 0, errors.New("مبلغ باید عدد صحیح و بزرگ‌تر از صفر باشد")
	}
	uniID, err := s.requireStudentUni(ctx, user, cookie, in.StudentID)
	if err != nil {
		return 0, err
	}
	description := cleanOpt(in.Description)
	desc := ""
	if description != nil {
		desc = *description
	} else if in.TransactionType == "PAYMENT" {
		desc = "پرداخت شهریه"
	} else {
		desc = "شارژ شهریه"
	}
	var depDate *time.Time
	if d := cleanOpt(in.Deposit.Date); d != nil {
		for _, layout := range []string{time.RFC3339, "2006-01-02T15:04", "2006-01-02"} {
			if parsed, perr := time.Parse(layout, *d); perr == nil {
				depDate = &parsed
				break
			}
		}
	}
	deposit := map[string]any{
		"depositType": cleanOpt(in.Deposit.Type), "depositDate": depDate,
		"receiptNo": cleanOpt(in.Deposit.ReceiptNo), "voucherNo": cleanOpt(in.Deposit.VoucherNo),
		"payerName":         cleanOpt(in.Deposit.PayerName),
		"payerNationalCode": cleanOpt(in.Deposit.PayerNationalCode),
		"bankName":          cleanOpt(in.Deposit.BankName), "branchName": cleanOpt(in.Deposit.BranchName),
		"accountNo": cleanOpt(in.Deposit.AccountNo), "cardNo": cleanOpt(in.Deposit.CardNo),
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var ledgerID int64
	if err := tx.QueryRow(ctx, `
		insert into student_ledger
		  ("universityId", "studentId", "termId", "financialTermId", "transactionType",
		   amount, description, "referenceId", "depositType", "depositDate", "receiptNo",
		   "voucherNo", "payerName", "payerNationalCode", "bankName", "branchName",
		   "accountNo", "cardNo")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
		returning id`,
		uniID, in.StudentID, in.TermID, in.FinancialTermID, in.TransactionType,
		in.Amount.Value, desc, in.ReferenceID,
		deposit["depositType"], depDate, deposit["receiptNo"], deposit["voucherNo"],
		deposit["payerName"], deposit["payerNationalCode"], deposit["bankName"],
		deposit["branchName"], deposit["accountNo"], deposit["cardNo"]).Scan(&ledgerID); err != nil {
		return 0, err
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_LEDGER_"+in.TransactionType,
		"student_ledger", ledgerID, auditJSON(map[string]any{
			"studentId": in.StudentID, "amount": in.Amount.Value, "termId": in.TermID,
			"referenceId": in.ReferenceID, "actorRoles": user.Roles, "deposit": deposit,
		}))
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return ledgerID, nil
}

// ── Reversal ────────────────────────────────────────────────────────────────

type RecordReversalInput struct {
	StudentID        int64     `json:"studentId"`
	TermID           *int64    `json:"termId"`
	FinancialTermID  *int64    `json:"financialTermId"`
	OriginalLedgerID int64     `json:"originalLedgerId"`
	TransactionType  string    `json:"transactionType"`
	Amount           RialInput `json:"amount"`
	Reason           string    `json:"reason"`
}

func (s *Service) RecordReversal(ctx context.Context, user *session.User, cookie string, in RecordReversalInput) (int64, error) {
	if in.OriginalLedgerID <= 0 {
		return 0, errors.New("شناسهٔ ردیف اصلی دفتر مالی الزامی است؛ برگشتی بدون پیوند به اصل مجاز نیست")
	}
	if in.TransactionType != "PAYMENT" && in.TransactionType != "CHARGE" && in.TransactionType != "POS_PAYMENT" {
		return 0, errors.New("نوع تراکنش برگشتی با ردیف اصلی نمی‌خواند")
	}
	if in.Amount.Invalid || in.Amount.Value <= 0 {
		return 0, errors.New("مبلغ برگشتی باید عدد صحیح و بزرگ‌تر از صفر باشد")
	}
	reason := cleanOpt(in.Reason)
	if reason == nil {
		return 0, errors.New("دلیل برگشتی الزامی است")
	}
	uniID, err := s.requireStudentUni(ctx, user, cookie, in.StudentID)
	if err != nil {
		return 0, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var origType string
	var origAmount float64
	var origUni *int64
	err = tx.QueryRow(ctx, `
		select "transactionType", amount::float8, "universityId"
		  from student_ledger
		 where id = $1 and "studentId" = $2
		 for update`, in.OriginalLedgerID, in.StudentID).
		Scan(&origType, &origAmount, &origUni)
	if err == pgx.ErrNoRows {
		return 0, errors.New("ردیف اصلی دفتر مالی یافت نشد؛ برگشتی ممکن نیست")
	}
	if err != nil {
		return 0, err
	}
	if origType != in.TransactionType {
		return 0, errors.New("نوع تراکنش برگشتی با ردیف اصلی نمی‌خواند")
	}
	if math.IsNaN(origAmount) || math.IsInf(origAmount, 0) || origAmount <= 0 {
		return 0, errors.New("مبلغ ردیف اصلی نامعتبر است؛ برگشتی ممکن نیست")
	}
	var alreadyReversed float64
	if err := tx.QueryRow(ctx, `
		select coalesce(sum(-amount), 0)::float8 from student_ledger
		 where "referenceId" = $1 and amount < 0`, in.OriginalLedgerID).
		Scan(&alreadyReversed); err != nil {
		return 0, err
	}
	remaining := origAmount - alreadyReversed
	if float64(in.Amount.Value) > remaining {
		return 0, fmt.Errorf("مبلغ برگشتی از ماندهٔ قابل‌برگشت (%s ریال) بیشتر است",
			money.GroupThousands(math.Max(0, remaining)))
	}
	var creatorID *int64
	_ = tx.QueryRow(ctx, `
		select "actorUserId" from audit_logs
		 where "entityType" = 'student_ledger' and "entityId" = $1
		 order by id limit 1`, in.OriginalLedgerID).Scan(&creatorID)
	if creatorID != nil && *creatorID == user.ID {
		return 0, errors.New("برگشتی باید توسط کاربری متفاوت از ثبت‌کنندهٔ تراکنش اصلی انجام شود (تفکیک وظایف)")
	}
	rowUni := uniID
	if origUni != nil {
		rowUni = *origUni
	}
	desc := fmt.Sprintf("برگشتی %s — ردیف اصلی #%d — %s",
		in.TransactionType, in.OriginalLedgerID, *reason)
	var ledgerID int64
	if err := tx.QueryRow(ctx, `
		insert into student_ledger
		  ("universityId", "studentId", "termId", "financialTermId", "transactionType",
		   amount, description, "referenceId")
		values ($1,$2,$3,$4,$5,$6,$7,$8)
		returning id`,
		rowUni, in.StudentID, in.TermID, in.FinancialTermID, in.TransactionType,
		-in.Amount.Value, desc, in.OriginalLedgerID).Scan(&ledgerID); err != nil {
		return 0, err
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, "FINANCE_LEDGER_"+in.TransactionType+"_REVERSAL",
		"student_ledger", ledgerID, auditJSON(map[string]any{
			"studentId": in.StudentID, "amount": -in.Amount.Value, "termId": in.TermID,
			"originalLedgerId": in.OriginalLedgerID, "alreadyReversed": alreadyReversed,
			"creatorId": creatorID, "actorRoles": user.Roles,
		}))
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return ledgerID, nil
}
