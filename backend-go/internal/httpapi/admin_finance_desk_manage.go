// ═══ Finance desk embedded editing endpoints ═══
// GET  /admin/finance/desk/manage?studentId=  — FinanceStudentClient payload
// POST /admin/finance/desk/{discount,sponsorship,cheque,loan}/… actions
// POST /admin/finance/desk/charge-formula
// Roles: Next FINANCE = ADMIN, FINANCE_EXPERT, FINANCE.
package httpapi

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
)

func (a *AdminAPI) registerFinanceDeskManage(r gin.IRouter) {
	r.GET("/admin/finance/desk/manage", a.deskManage)
	r.POST("/admin/finance/desk/discount", a.deskAddDiscount)
	r.POST("/admin/finance/desk/discount/status", a.deskDiscountStatus)
	r.POST("/admin/finance/desk/discount/delete", a.deskDiscountDelete)
	r.POST("/admin/finance/desk/sponsorship", a.deskAddSponsorship)
	r.POST("/admin/finance/desk/sponsorship/status", a.deskSponsorshipStatus)
	r.POST("/admin/finance/desk/sponsorship/delete", a.deskSponsorshipDelete)
	r.POST("/admin/finance/desk/cheque", a.deskAddCheque)
	r.POST("/admin/finance/desk/cheque/clear", a.deskChequeClear)
	r.POST("/admin/finance/desk/cheque/status", a.deskChequeStatus)
	r.POST("/admin/finance/desk/cheque/delete", a.deskChequeDelete)
	r.POST("/admin/finance/desk/loan", a.deskAddLoan)
	r.POST("/admin/finance/desk/loan/status", a.deskLoanStatus)
	r.POST("/admin/finance/desk/loan/review", a.deskLoanReview)
	r.POST("/admin/finance/desk/loan/delete", a.deskLoanDelete)
	r.POST("/admin/finance/desk/charge-formula", a.deskChargeFormula)
	r.POST("/admin/finance/desk/special-term/preview", a.deskSpecialPreview)
	r.POST("/admin/finance/desk/special-term/charge", a.deskSpecialCharge)
}

func (a *AdminAPI) deskManage(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	studentID, _ := strconv.ParseInt(c.Query("studentId"), 10, 64)
	if studentID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشجو نامعتبر است."})
		return
	}
	resp, err := a.Svc.GetDeskManage(c.Request.Context(), user, a.uniCookie(c), studentID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

func (a *AdminAPI) deskOK(c *gin.Context, err error) {
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) deskAddDiscount(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.AddDiscountInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.AddDiscount(c.Request.Context(), user, a.uniCookie(c), *body))
}

func (a *AdminAPI) deskDiscountStatus(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.SetDiscountStatus(c.Request.Context(), user, a.uniCookie(c), *body))
}

func (a *AdminAPI) deskDiscountDelete(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.DeleteDiscount(c.Request.Context(), user, a.uniCookie(c), body.ID))
}

func (a *AdminAPI) deskAddSponsorship(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.AddSponsorshipInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.AddSponsorship(c.Request.Context(), user, a.uniCookie(c), *body))
}

func (a *AdminAPI) deskSponsorshipStatus(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.SetSponsorshipStatus(c.Request.Context(), user, a.uniCookie(c), *body))
}

func (a *AdminAPI) deskSponsorshipDelete(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.DeleteSponsorship(c.Request.Context(), user, a.uniCookie(c), body.ID))
}

func (a *AdminAPI) deskAddCheque(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.AddChequeInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.AddCheque(c.Request.Context(), user, a.uniCookie(c), *body))
}

func (a *AdminAPI) deskChequeClear(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.ClearCheque(c.Request.Context(), user, a.uniCookie(c), body.ID))
}

func (a *AdminAPI) deskChequeStatus(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.SetChequeStatus(c.Request.Context(), user, a.uniCookie(c), *body))
}

func (a *AdminAPI) deskChequeDelete(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.DeleteCheque(c.Request.Context(), user, a.uniCookie(c), body.ID))
}

func (a *AdminAPI) deskAddLoan(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.AddLoanInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.AddLoan(c.Request.Context(), user, a.uniCookie(c), *body))
}

func (a *AdminAPI) deskLoanStatus(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.SetLoanStatus(c.Request.Context(), user, a.uniCookie(c), *body))
}

func (a *AdminAPI) deskLoanReview(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	var body struct {
		ID   int64  `json:"id"`
		Note string `json:"note"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	a.deskOK(c, a.Svc.ReviewLoan(c.Request.Context(), user, a.uniCookie(c), body.ID, body.Note))
}

func (a *AdminAPI) deskLoanDelete(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.IDStatusInput](a, c)
	if !ok {
		return
	}
	a.deskOK(c, a.Svc.DeleteLoan(c.Request.Context(), user, a.uniCookie(c), body.ID))
}

func (a *AdminAPI) deskChargeFormula(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.ChargeByFormulaInput](a, c)
	if !ok {
		return
	}
	amount, err := a.Svc.ChargeByFormula(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "amount": amount})
}

func (a *AdminAPI) deskSpecialPreview(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.ChargeByFormulaInput](a, c)
	if !ok {
		return
	}
	res, err := a.Svc.PreviewSpecialTermCharge(c.Request.Context(), user, a.uniCookie(c), body.StudentID, body.TermID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "preview": res})
}

func (a *AdminAPI) deskSpecialCharge(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.ChargeByFormulaInput](a, c)
	if !ok {
		return
	}
	amount, exempt, err := a.Svc.ChargeSpecialTerm(c.Request.Context(), user, a.uniCookie(c), body.StudentID, body.TermID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "amount": amount, "exempt": exempt})
}
