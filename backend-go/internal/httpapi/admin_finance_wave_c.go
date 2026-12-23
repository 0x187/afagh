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
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/finance"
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
	// ── Payments / reconciliation / course-tuition ──
	r.GET("/admin/finance/payments", a.paymentsPage)
	r.POST("/admin/finance/payments/verify", a.paymentVerify)
	r.POST("/admin/finance/payments/cancel", a.paymentCancel)
	r.POST("/admin/finance/payments/gateways", a.gatewaySave)
	r.GET("/admin/finance/reconciliation", a.reconciliationPage)
	r.GET("/admin/finance/course-tuition", a.courseTuitionPage)
	r.POST("/admin/finance/course-tuition", a.courseTuitionSave)
	r.POST("/admin/finance/course-tuition/deactivate", a.courseTuitionDeactivate)
	// ── Finance desk ──
	r.GET("/admin/finance/desk/search", a.deskSearch)
	r.GET("/admin/finance/desk/extra", a.deskExtra)
	r.POST("/admin/finance/desk/clearance", a.deskClearance)
	r.POST("/admin/finance/desk/ledger", a.deskRecordLedger)
	r.POST("/admin/finance/desk/reversal", a.deskReversal)
	// Wave 2 leftovers: desk embedded editing (FinanceStudentClient)
	a.registerFinanceDeskManage(r)
	// ── Legacy faculty/semester financial reports ──
	r.GET("/admin/finance/reports/faculty-financial", a.facultyFinancial)
	r.GET("/admin/finance/reports/semester-financial", a.semesterFinancial)
	r.GET("/admin/finance/reports/ops-health", a.opsHealth)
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

// ── Payments / reconciliation / course-tuition handlers ──

func (a *AdminAPI) paymentsPage(c *gin.Context) {
	user := a.requireFinanceOrPermission(c)
	if user == nil {
		return
	}
	resp, err := a.Svc.GetPaymentsPage(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

func (a *AdminAPI) paymentVerify(c *gin.Context) {
	user := a.requireFinanceOrPermission(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.PaymentActionInput](a, c)
	if !ok {
		return
	}
	res, err := a.Svc.VerifyPaymentManually(c.Request.Context(), user, a.uniCookie(c), body.PaymentID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "already": res.Already, "ledgerId": res.LedgerID})
}

func (a *AdminAPI) paymentCancel(c *gin.Context) {
	user := a.requireFinanceOrPermission(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.PaymentActionInput](a, c)
	if !ok {
		return
	}
	if err := a.Svc.CancelPayment(c.Request.Context(), user, a.uniCookie(c), body.PaymentID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) gatewaySave(c *gin.Context) {
	user := a.requireFinanceOrPermission(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.SaveGatewayInput](a, c)
	if !ok {
		return
	}
	if err := a.Svc.SaveGateway(c.Request.Context(), user, a.uniCookie(c), *body); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) reconciliationPage(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	resp, err := a.Svc.GetReconciliation(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

func (a *AdminAPI) courseTuitionPage(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	resp, err := a.Svc.GetCourseTuition(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

func (a *AdminAPI) courseTuitionSave(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.SaveCourseTuitionInput](a, c)
	if !ok {
		return
	}
	id, err := a.Svc.SaveCourseTuition(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *AdminAPI) courseTuitionDeactivate(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	var body struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	if err := a.Svc.DeactivateCourseTuition(c.Request.Context(), user, a.uniCookie(c), body.ID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ── Finance desk handlers ──

func (a *AdminAPI) deskSearch(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	results, err := a.Svc.SearchDeskStudents(c.Request.Context(), user, a.uniCookie(c), c.Query("q"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "results": results})
}

func (a *AdminAPI) deskExtra(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	studentID, _ := strconv.ParseInt(c.Query("studentId"), 10, 64)
	if studentID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشجو نامعتبر است."})
		return
	}
	resp, err := a.Svc.GetDeskExtra(c.Request.Context(), user, a.uniCookie(c), studentID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

func (a *AdminAPI) deskClearance(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.SetClearanceInput](a, c)
	if !ok {
		return
	}
	if err := a.Svc.SetTermClearance(c.Request.Context(), user, a.uniCookie(c), *body); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) deskRecordLedger(c *gin.Context) {
	user := a.requireFinance(c)
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.RecordLedgerInput](a, c)
	if !ok {
		return
	}
	id, err := a.Svc.RecordLedger(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "ledgerId": id})
}

func (a *AdminAPI) deskReversal(c *gin.Context) {
	user := a.requireFinanceRoles(c, "ADMIN", "FINANCE_EXPERT", "FINANCE", "CASHIER")
	if user == nil {
		return
	}
	body, ok := bindWaveC[admin.RecordReversalInput](a, c)
	if !ok {
		return
	}
	id, err := a.Svc.RecordReversal(c.Request.Context(), user, a.uniCookie(c), *body)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "ledgerId": id})
}

// ── Legacy financial report handlers ──

var legacyReportRoles = []string{"ADMIN", "EDU_EXPERT", "FINANCE_EXPERT", "FINANCE", "CASHIER"}

func (a *AdminAPI) facultyFinancial(c *gin.Context) {
	user := a.requireFinanceRoles(c, legacyReportRoles...)
	if user == nil {
		return
	}
	resp, err := a.Svc.GetFacultyFinancial(c.Request.Context(), user, a.uniCookie(c),
		c.Query("term"), c.Query("facultyCode"), c.Query("run") == "1")
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

func (a *AdminAPI) semesterFinancial(c *gin.Context) {
	user := a.requireFinanceRoles(c, legacyReportRoles...)
	if user == nil {
		return
	}
	resp, err := a.Svc.GetSemesterFinancial(c.Request.Context(), user, a.uniCookie(c),
		c.Query("term"), c.Query("run") == "1")
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": resp})
}

// ── Ops-health report handler ──

var opsHealthRoles = []string{"ADMIN", "FINANCE_EXPERT", "FINANCE", "CASHIER"}

// opsHealth mirrors GET /api/admin/finance/reports/ops-health (section /
// format / studentId whitelists, CSV BOM + attachment, no-store).
func (a *AdminAPI) opsHealth(c *gin.Context) {
	user := a.requireFinanceRoles(c, opsHealthRoles...)
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	if a.Svc.UniversityID(ctx, user, a.uniCookie(c)) == nil {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دانشگاه فعال یافت نشد"})
		return
	}
	section := strings.TrimSpace(c.Query("section"))
	if section == "" {
		section = "all"
	}
	validSection := false
	for _, sec := range admin.OpsHealthSections {
		if sec == section {
			validSection = true
		}
	}
	if !validSection {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false,
			"error": "بخش گزارش نامعتبر است (all، cheques، payments یا formulas)"})
		return
	}
	format := strings.ToLower(strings.TrimSpace(c.Query("format")))
	if format == "" {
		format = "json"
	}
	if format != "json" && format != "csv" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false,
			"error": "فرمت خروجی نامعتبر است (json یا csv)"})
		return
	}
	var studentID *int64
	if raw := strings.TrimSpace(c.Query("studentId")); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		digitsOnly := true
		for _, r := range raw {
			if r < '0' || r > '9' {
				digitsOnly = false
			}
		}
		if err != nil || n <= 0 || !digitsOnly {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسه دانشجو نامعتبر است"})
			return
		}
		studentID = &n
	}
	report, err := a.Svc.LoadOpsHealthReport(ctx, user, a.uniCookie(c), section, studentID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خطای داخلی سرور"})
		return
	}
	if report == nil {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "دانشجو یافت نشد"})
		return
	}
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	if format == "csv" {
		stamp := time.Now().Format("20060102-150405")
		filename := "finance-ops-health-" + section + "_" + stamp + ".csv"
		c.Header("Content-Type", "text/csv;charset=utf-8; charset=utf-8")
		c.Header("Content-Disposition",
			"attachment; filename*=UTF-8''"+url.PathEscape(filename))
		c.String(http.StatusOK, "\ufeff"+finance.BuildOpsHealthCSV(*report))
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": report})
}
