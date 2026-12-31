// ═══ stamp fee — student side (fail-closed guidance) ═══
//
// Port of payStampAction: settling the stamp fee from the student side is
// impossible by design — no ledger row is ever written here. The action only
// verifies the dossier belongs to the student and returns the guidance to
// visit the finance unit (settleStampFeeByFinance).
package student

import (
	"context"
	"errors"
)

// StampFeeGuidance is the exact upstream guidance message.
const StampFeeGuidance = "پرداخت هزینهٔ تمبر باید از طریق واحد مالی (یا درگاه بانکی) انجام و تأیید شود. لطفاً به واحد مالی مراجعه کنید."

// PayStampGuidance verifies ownership (ownAudit) and always returns the
// guidance error; it never writes to the ledger.
func (s *Service) PayStampGuidance(ctx context.Context, studentID, auditID int64) error {
	if auditID <= 0 {
		return errors.New("شناسهٔ پرونده نامعتبر است.")
	}
	var owner int64
	if err := s.Pool.QueryRow(ctx,
		`select "studentId" from graduation_audits where id = $1`, auditID).Scan(&owner); err != nil || owner != studentID {
		return errors.New("دسترسی به این پرونده مجاز نیست.")
	}
	return errors.New(StampFeeGuidance)
}
