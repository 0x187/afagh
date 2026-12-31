// ═══ Finance-only service-fee settlement endpoints ═══
//
// Port of admin/finance/actions/service-fees.ts (PAYMENT_ROLES =
// ADMIN/FINANCE_EXPERT/FINANCE): settle the diploma stamp fee and confirm an
// alumni service fee after receiving the money. The student-side route
// (POST /student/graduation/pay-stamp) only returns guidance.
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

var serviceFeePaymentRoles = []string{"ADMIN", "FINANCE_EXPERT", "FINANCE"}

func (a *AdminAPI) financeSettleStampFee(c *gin.Context) {
	user := a.requireRoles(c, serviceFeePaymentRoles)
	if user == nil {
		return
	}
	var in struct {
		AuditID int64 `json:"auditId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.AuditID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ پرونده نامعتبر است."})
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	ledgerID, amount, err := a.Graduation.SettleStampFeeForUniversity(c.Request.Context(), in.AuditID, user.ID, uniID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"ledgerTxnId": ledgerID, "amount": amount}})
}

func (a *AdminAPI) financeConfirmAlumniFee(c *gin.Context) {
	user := a.requireRoles(c, serviceFeePaymentRoles)
	if user == nil {
		return
	}
	var in struct {
		RequestID int64 `json:"requestId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.RequestID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ درخواست نامعتبر است."})
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	ledgerID, amount, err := a.Graduation.ConfirmAlumniFeeByFinance(c.Request.Context(), in.RequestID, user.ID, uniID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"ledgerTxnId": ledgerID, "amount": amount}})
}
