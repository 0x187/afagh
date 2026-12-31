// ═══ finance-only service-fee settlement (stamp + alumni) ═══
//
// Port of admin/finance/actions/service-fees.ts: the student can never
// confirm their own payment; only the finance unit (ADMIN/FINANCE_EXPERT/
// FINANCE, enforced in httpapi) settles, inside the active university
// boundary, atomically with a ledger PAYMENT row and an audit entry.
// SettleStampFee itself already existed in workflow.go but had no route and
// no tenant guard — SettleStampFeeForUniversity adds assertDossierTenant.
package graduation

import (
	"context"
	"errors"
	"fmt"

	"backend-go/internal/money"
)

// assertDossierTenant ports assertDossierTenant: the dossier's student must
// belong to the active university; unknown university fails closed.
func (s *Service) assertDossierTenant(ctx context.Context, auditID int64, universityID *int64) error {
	if auditID <= 0 {
		return errors.New("شناسهٔ پرونده نامعتبر است.")
	}
	if universityID == nil || *universityID <= 0 {
		return errors.New("دانشگاه فعال نامشخص است — دسترسی رد شد.")
	}
	var owner *int64
	err := s.Pool.QueryRow(ctx, `
		select st."universityId" from graduation_audits ga
		  join students st on st.id = ga."studentId"
		 where ga.id = $1 limit 1`, auditID).Scan(&owner)
	if err != nil {
		return errors.New("پرونده یافت نشد.")
	}
	if owner == nil || *owner != *universityID {
		return errors.New("این پرونده متعلق به دانشگاه دیگری است.")
	}
	return nil
}

// SettleStampFeeForUniversity is settleStampFeeAction: tenant guard, then the
// existing atomic SettleStampFee.
func (s *Service) SettleStampFeeForUniversity(ctx context.Context, auditID, actorUserID int64, universityID *int64) (int64, float64, error) {
	if err := s.assertDossierTenant(ctx, auditID, universityID); err != nil {
		return 0, 0, err
	}
	return s.SettleStampFee(ctx, auditID, actorUserID)
}

// ConfirmAlumniFeeByFinance ports confirmAlumniFeeByFinance (lib/alumni.ts):
// university boundary, row lock, AWAITING_PAYMENT only, ledger PAYMENT,
// status → IN_REVIEW, ALUMNI_FEE_SETTLED audit — one transaction.
func (s *Service) ConfirmAlumniFeeByFinance(ctx context.Context, requestID, actorUserID int64, universityID *int64) (int64, float64, error) {
	if requestID <= 0 {
		return 0, 0, errors.New("شناسهٔ درخواست نامعتبر است.")
	}
	if universityID == nil || *universityID <= 0 {
		return 0, 0, errors.New("دانشگاه فعال نامشخص است — دسترسی رد شد.")
	}
	var owner *int64
	err := s.Pool.QueryRow(ctx, `
		select st."universityId" from alumni_requests ar
		  join students st on st.id = ar."studentId"
		 where ar.id = $1 limit 1`, requestID).Scan(&owner)
	if err != nil {
		return 0, 0, errors.New("درخواست یافت نشد.")
	}
	if owner == nil || *owner != *universityID {
		return 0, 0, errors.New("این درخواست متعلق به دانشگاه دیگری است.")
	}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback(ctx)
	var studentID int64
	var feeText, trackingCode, status string
	err = tx.QueryRow(ctx, `
		select "studentId", coalesce(fee,0)::text, coalesce("trackingCode",''), coalesce(status,'')
		  from alumni_requests where id = $1 for update`, requestID).
		Scan(&studentID, &feeText, &trackingCode, &status)
	if err != nil {
		return 0, 0, errors.New("درخواست یافت نشد.")
	}
	if status != "AWAITING_PAYMENT" {
		return 0, 0, errors.New("این درخواست در وضعیت «در انتظار پرداخت» نیست.")
	}
	fee := money.SafeRials(feeText)
	if fee == nil || *fee <= 0 {
		return 0, 0, errors.New("مبلغ هزینه نامعتبر یا صفر است.")
	}
	var stuUni *int64
	_ = tx.QueryRow(ctx, `select "universityId" from students where id = $1`, studentID).Scan(&stuUni)
	var ledgerID int64
	if err := tx.QueryRow(ctx, `
		insert into student_ledger ("studentId","transactionType",amount,description,"universityId")
		values ($1,'PAYMENT',$2,$3,$4) returning id`,
		studentID, fmt.Sprintf("%d", *fee),
		fmt.Sprintf("پرداخت هزینهٔ خدمت دانش‌آموختگان — %s (تأیید واحد مالی)", trackingCode),
		stuUni).Scan(&ledgerID); err != nil {
		return 0, 0, err
	}
	tag, err := tx.Exec(ctx, `
		update alumni_requests
		   set status = 'IN_REVIEW', "paidAt" = now(), "ledgerId" = $2, "updatedAt" = now()
		 where id = $1 and status = 'AWAITING_PAYMENT'`, requestID, ledgerID)
	if err != nil {
		return 0, 0, err
	}
	if tag.RowsAffected() != 1 {
		return 0, 0, errors.New("وضعیت درخواست در همین لحظه تغییر کرد؛ دوباره تلاش کنید.")
	}
	details := fmt.Sprintf(`{"studentId":%d,"ledgerTxnId":%d,"amount":%d}`, studentID, ledgerID, *fee)
	if err := writeAuditTx(ctx, tx, &actorUserID, "ALUMNI_FEE_SETTLED", "alumni_requests", requestID, details); err != nil {
		return 0, 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, 0, err
	}
	return ledgerID, float64(*fee), nil
}
