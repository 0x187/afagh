// ═══ Payment gateway configuration probe (student UI gating) ═══
// Reports only whether a usable gateway is configured for the student's
// university — never any merchant/terminal secret. The React finance page
// uses this to hide/disable the pay action with a clear message instead of
// rendering a dead button when no gateway is configured.
package payment

import "context"

// GatewayConfigured mirrors the resolution StartPayment performs:
// student → university → active DB gateway row or system settings →
// adapter.IsConfigured. Any failure means "not configured" (fail-closed),
// with the same Persian guidance StartPayment would return.
func (s *Service) GatewayConfigured(ctx context.Context, userID int64) (bool, string) {
	st, err := s.studentByUser(ctx, userID)
	if err != nil || st == nil {
		return false, "پروندهٔ دانشجویی برای این حساب یافت نشد؛ امکان پرداخت آنلاین وجود ندارد."
	}
	if st.UniversityID == nil {
		return false, "دانشگاهِ دانشجو مشخص نیست؛ امکان پرداخت آنلاین وجود ندارد."
	}
	resolved, resolveErr := s.resolveGateway(ctx, *st.UniversityID)
	if resolveErr != "" {
		return false, resolveErr
	}
	if !resolved.adapter.IsConfigured(ctx) {
		return false, "درگاه پرداخت پیکربندی نشده است؛ لطفاً به مدیر سامانه اطلاع دهید."
	}
	return true, ""
}
