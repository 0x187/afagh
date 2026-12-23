// ═══ Wave C finance/accounting endpoints ═══
// GL accounting (0142), finance base data (0138), payments, reconciliation,
// finance desk, course-tuition (0136), faculty/semester/ops-health reports.
// Role checks mirror the Next pages exactly (stricter than requireAdmin);
// CASHIER is admitted only where the Next report pages admit it.
package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/session"
)

// registerFinanceWaveC is called from one appended line in AdminAPI.Register.
func (a *AdminAPI) registerFinanceWaveC(r gin.IRouter) {
	// ── GL accounting (migration 0142) ──
	r.GET("/admin/accounting", a.glAccountingPage)
	r.POST("/admin/accounting/accounts", a.glCreateAccount)
	r.POST("/admin/accounting/accounts/flag", a.glSetAccountFlag)
	r.POST("/admin/accounting/rules", a.glSaveRule)
	r.POST("/admin/accounting/periods/close", a.glClosePeriod)
	r.POST("/admin/accounting/periods/reopen", a.glReopenPeriod)
	r.POST("/admin/accounting/vouchers/manual", a.glManualVoucher)
	r.POST("/admin/accounting/vouchers/reverse", a.glReverseVoucher)
	r.POST("/admin/accounting/vouchers/opening", a.glOpeningBalance)
	r.POST("/admin/accounting/backfill", a.glBackfill)
	// ── Finance base data (migration 0138 + course_modes 0150) ──
	r.GET("/admin/finance/base-data", a.baseDataList)
	r.POST("/admin/finance/base-data", a.baseDataCreate)
	r.PATCH("/admin/finance/base-data", a.baseDataUpdate)
	r.DELETE("/admin/finance/base-data", a.baseDataDelete)
}

// requireFinanceRoles enforces the exact Next role list for an endpoint.
func (a *AdminAPI) requireFinanceRoles(c *gin.Context, roles ...string) *session.User {
	token := session.ReadToken(parseCookies(c.Request))
	if token == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	user, _ := a.Store.Get(c.Request.Context(), token, false)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	for _, r := range user.Roles {
		for _, want := range roles {
			if r == want {
				return user
			}
		}
	}
	c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی به این بخش مالی مجاز نیست."})
	return nil
}

func (a *AdminAPI) requireFinance(c *gin.Context) *session.User {
	return a.requireFinanceRoles(c, admin.FinanceWaveCRoles...)
}

func bindWaveC[T any](a *AdminAPI, c *gin.Context) (*T, bool) {
	var body T
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return nil, false
	}
	return &body, true
}

// ── GL accounting handlers ──

func (a *AdminAPI) glAccountingPage(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	resp, err := a.Svc.GetAccountingPage(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

func (a *AdminAPI) glCreateAccount(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlCreateAccountInput](a, c)
	if !ok {
		return
	}
	id, err := a.Svc.GlCreateAccount(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *AdminAPI) glSetAccountFlag(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlSetAccountFlagInput](a, c)
	if !ok {
		return
	}
	if err := a.Svc.GlSetAccountFlag(c.Request.Context(), user, a.uniCookie(c), *body); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) glSaveRule(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlSaveRuleInput](a, c)
	if !ok {
		return
	}
	if err := a.Svc.GlSavePostingRule(c.Request.Context(), user, a.uniCookie(c), *body); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) glClosePeriod(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlPeriodActionInput](a, c)
	if !ok {
		return
	}
	if err := a.Svc.GlClosePeriod(c.Request.Context(), user, a.uniCookie(c), *body); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) glReopenPeriod(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlPeriodActionInput](a, c)
	if !ok {
		return
	}
	if err := a.Svc.GlReopenPeriod(c.Request.Context(), user, a.uniCookie(c), *body); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) glManualVoucher(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlManualVoucherInput](a, c)
	if !ok {
		return
	}
	res, err := a.Svc.GlPostManualVoucher(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "voucherId": res.VoucherID, "voucherNo": res.VoucherNo})
}

func (a *AdminAPI) glReverseVoucher(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlReverseVoucherInput](a, c)
	if !ok {
		return
	}
	res, err := a.Svc.GlReverseVoucher(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "voucherId": res.VoucherID, "voucherNo": res.VoucherNo})
}

func (a *AdminAPI) glOpeningBalance(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlManualVoucherInput](a, c)
	if !ok {
		return
	}
	res, err := a.Svc.GlPostOpeningBalance(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "voucherId": res.VoucherID, "voucherNo": res.VoucherNo})
}

func (a *AdminAPI) glBackfill(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.GlBackfillInput](a, c)
	if !ok {
		return
	}
	res, err := a.Svc.GlRunBackfill(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

// ── Finance base data handlers ──

func (a *AdminAPI) baseDataFail(c *gin.Context, err error) {
	var be *admin.BaseDataError
	if errors.As(err, &be) {
		body := gin.H{"ok": false, "error": be.Error(), "code": be.Code}
		if len(be.Errors) > 0 {
			body["errors"] = be.Errors
		}
		if len(be.Allowed) > 0 {
			body["allowed"] = be.Allowed
		}
		c.JSON(be.Status, body)
		return
	}
	a.fail(c, err)
}

func (a *AdminAPI) baseDataList(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	page, _ := strconv.Atoi(c.Query("page"))
	resp, err := a.Svc.ListBaseData(c.Request.Context(), user, a.uniCookie(c), c.Query("entity"), page)
	if err != nil {
		a.baseDataFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok": true, "rows": resp.Rows, "total": resp.Total, "page": resp.Page,
		"pageSize": resp.PageSize, "refs": resp.Refs, "terms": resp.Terms,
	})
}

func (a *AdminAPI) baseDataCreate(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	var body map[string]json.RawMessage
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	id, err := a.Svc.CreateBaseData(c.Request.Context(), user, a.uniCookie(c), c.Query("entity"), body)
	if err != nil {
		a.baseDataFail(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"ok": true, "id": id})
}

func (a *AdminAPI) baseDataUpdate(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	id, _ := strconv.ParseInt(c.Query("id"), 10, 64)
	var body map[string]json.RawMessage
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	if err := a.Svc.UpdateBaseData(c.Request.Context(), user, a.uniCookie(c), c.Query("entity"), id, body); err != nil {
		a.baseDataFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *AdminAPI) baseDataDelete(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	id, _ := strconv.ParseInt(c.Query("id"), 10, 64)
	if err := a.Svc.DeleteBaseData(c.Request.Context(), user, a.uniCookie(c), c.Query("entity"), id); err != nil {
		a.baseDataFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
