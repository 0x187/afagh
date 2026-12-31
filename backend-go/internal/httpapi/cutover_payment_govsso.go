// ═══ Cutover endpoints: gov SSO + online payment (port of Next routes) ═══
//
// cutover module — canonical routes under /api/v2/* plus the legacy
// /api/payment/* and /api/auth/gov-sso/* paths already registered with
// the gateway/provider (edge passes those prefixes unstripped).
package httpapi

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/authn"
	"backend-go/internal/payment"
	"backend-go/internal/session"
)

// CutoverAPI bundles gov SSO (authn) + payment handlers.
type CutoverAPI struct {
	Auth    *authn.Service
	Payment *payment.Service
	Store   *session.Store
}

func (a *CutoverAPI) Register(r gin.IRouter) {
	// Gov SSO
	r.GET("/auth/gov-sso/status", a.govStatus)
	r.GET("/auth/gov-sso/start", a.govStart)
	r.GET("/auth/gov-sso/callback", a.govCallback)
	r.GET("/auth/gov-sso/choice", a.govChoice)
	r.GET("/api/auth/gov-sso/start", a.govStart)
	r.GET("/api/auth/gov-sso/callback", a.govCallback)
	// Payment
	r.GET("/payment/config", a.paymentConfig)
	r.POST("/payment/start", a.paymentStart)
	r.GET("/payment/callback", a.paymentCallback)
	r.GET("/payment/status", a.paymentStatus)
	r.GET("/api/payment/config", a.paymentConfig)
	r.POST("/api/payment/start", a.paymentStart)
	r.GET("/api/payment/callback", a.paymentCallback)
	r.GET("/api/payment/status", a.paymentStatus)
}

// ── Gov SSO ──

func (a *CutoverAPI) govStatus(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"ok": true, "enabled": a.Auth.GovSsoEnabled()})
}

func (a *CutoverAPI) govStart(c *gin.Context) {
	url, err := a.Auth.BeginGovSso(c.Request.Context(), c.Query("next"))
	if err != nil || url == "" {
		c.Redirect(http.StatusFound, "/login")
		return
	}
	c.Redirect(http.StatusFound, url)
}

func (a *CutoverAPI) govCallback(c *gin.Context) {
	code, state := c.Query("code"), c.Query("state")
	if c.Query("error") != "" || code == "" || state == "" {
		c.Redirect(http.StatusFound, "/login?e=govsso")
		return
	}
	out, err := a.Auth.FinishGovSso(c.Request.Context(), c.Writer, code, state, OpsClientIP(c))
	if err != nil {
		c.Redirect(http.StatusFound, "/login?e=govsso")
		return
	}
	switch out.Status {
	case "unconfigured":
		c.Redirect(http.StatusFound, "/login")
	case "single":
		c.Redirect(http.StatusFound, out.Next)
	case "choice":
		secure := c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")
		http.SetCookie(c.Writer, &http.Cookie{
			Name: authn.GovChoiceCookie, Value: out.Token, Path: "/",
			MaxAge: 5 * 60, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: secure,
		})
		c.Redirect(http.StatusFound, "/login")
	default: // bad_state / rate_limited / exchange_failed / no_account
		c.Redirect(http.StatusFound, "/login?e=govsso")
	}
}

func (a *CutoverAPI) govChoice(c *gin.Context) {
	token, _ := c.Cookie(authn.GovChoiceCookie)
	cands, ok := a.Auth.GovChoiceCandidates(c.Request.Context(), token)
	if !ok {
		c.JSON(http.StatusOK, gin.H{"ok": true, "choice": nil})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "choice": gin.H{"token": token, "candidates": cands}})
}

// ── Payment ──

var (
	paymentMobileRe = regexp.MustCompile(`^09\d{9}$`)
	paymentEmailRe  = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`)
)

func (a *CutoverAPI) currentUser(c *gin.Context) *session.User {
	token := session.ReadToken(parseCookies(c.Request))
	if token == "" {
		return nil
	}
	u, _ := a.Store.Get(c.Request.Context(), token, false)
	return u
}

func paymentFail(c *gin.Context, status int, msg string) {
	c.JSON(status, gin.H{"ok": false, "error": msg})
}

// guardStudent: session + STUDENT role (ADMIN does not count here —
// Next requireRole(['STUDENT']) semantics for payment routes).
func (a *CutoverAPI) guardStudent(c *gin.Context) *session.User {
	u := a.currentUser(c)
	if u == nil {
		return nil
	}
	for _, r := range u.Roles {
		if r == "STUDENT" {
			return u
		}
	}
	return nil
}

func (a *CutoverAPI) paymentStart(c *gin.Context) {
	user := a.guardStudent(c)
	if user == nil {
		if a.currentUser(c) != nil {
			paymentFail(c, http.StatusForbidden, "این بخش فقط برای دانشجویان در دسترس است.")
		} else {
			paymentFail(c, http.StatusUnauthorized, "برای آغاز پرداخت آنلاین باید وارد سامانه شوید.")
		}
		return
	}
	var body struct {
		Kind            string `json:"kind"`
		TermID          *int64 `json:"termId"`
		FinancialTermID *int64 `json:"financialTermId"`
		Amount          *int64 `json:"amount"`
		PayerName       string `json:"payerName"`
		PayerMobile     string `json:"payerMobile"`
		PayerEmail      string `json:"payerEmail"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		paymentFail(c, http.StatusBadRequest, "بدنهٔ درخواست نامعتبر است.")
		return
	}
	kind := strings.ToUpper(strings.TrimSpace(body.Kind))
	if kind != "FIXED" && kind != "ADVANCE" && kind != "BALANCE" {
		paymentFail(c, http.StatusBadRequest, "نوع پرداخت نامعتبر است؛ یکی از «شهریهٔ ثابت»، «علیالحساب مقطع» یا «ماندهٔ بدهی» را انتخاب کنید.")
		return
	}
	for _, id := range []*int64{body.TermID, body.FinancialTermID} {
		if id != nil && *id <= 0 {
			paymentFail(c, http.StatusBadRequest, "شناسهٔ نیمسال نامعتبر است.")
			return
		}
	}
	if body.Amount != nil && *body.Amount <= 0 {
		paymentFail(c, http.StatusBadRequest, "مبلغ پرداخت نامعتبر است؛ یک عددِ مثبت وارد کنید.")
		return
	}
	mobile := ""
	if raw := strings.TrimSpace(body.PayerMobile); raw != "" {
		mobile = strings.NewReplacer(" ", "", "-", "").Replace(authn.ToEnDigits(raw))
		if !paymentMobileRe.MatchString(mobile) {
			paymentFail(c, http.StatusBadRequest, "شمارهٔ موبایل پرداخت‌کننده معتبر نیست؛ مثال: ۰۹۱۲۰۰۰۰۰۰۰")
			return
		}
	}
	email := strings.TrimSpace(body.PayerEmail)
	if email != "" && !paymentEmailRe.MatchString(email) {
		paymentFail(c, http.StatusBadRequest, "نشانی ایمیل پرداخت‌کننده معتبر نیست.")
		return
	}
	scheme := "http"
	if c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	out, errStr, status := a.Payment.StartPayment(c.Request.Context(), user.ID, payment.StartInput{
		Kind: kind, TermID: body.TermID, FinancialTermID: body.FinancialTermID,
		Amount: body.Amount, PayerName: truncateRunes(strings.TrimSpace(body.PayerName), 100),
		PayerMobile: mobile, PayerEmail: truncateRunes(email, 100),
		ClientIP: OpsClientIP(c), UserAgent: c.GetHeader("User-Agent"),
		CallbackBase: scheme + "://" + c.Request.Host,
	})
	if errStr != "" {
		paymentFail(c, status, errStr)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok": true, "redirectUrl": out.RedirectURL, "ref": out.Ref,
		"amount": out.Amount, "description": out.Description,
	})
}

func (a *CutoverAPI) paymentCallback(c *gin.Context) {
	authority := c.Query("Authority")
	if authority == "" {
		authority = c.Query("authority")
	}
	gwStatus := c.Query("Status")
	if gwStatus == "" {
		gwStatus = c.Query("status")
	}
	pay, ref := a.Payment.Callback(c.Request.Context(), authority, gwStatus)
	target := "/student/finance?pay=" + pay
	if ref > 0 {
		target += "&ref=" + strconv.FormatInt(ref, 10)
	}
	c.Redirect(http.StatusFound, target)
}

func (a *CutoverAPI) paymentStatus(c *gin.Context) {
	user := a.guardStudent(c)
	if user == nil {
		if a.currentUser(c) != nil {
			paymentFail(c, http.StatusForbidden, "شما دسترسی لازم برای مشاهدهٔ این تراکنش را ندارید.")
		} else {
			paymentFail(c, http.StatusUnauthorized, "برای مشاهدهٔ وضعیت پرداخت باید وارد حساب کاربری شوید.")
		}
		return
	}
	ref, err := strconv.ParseInt(c.Query("ref"), 10, 64)
	if err != nil || ref <= 0 {
		paymentFail(c, http.StatusBadRequest, "شناسهٔ تراکنش نامعتبر است.")
		return
	}
	st, errStr, status := a.Payment.Status(c.Request.Context(), user.ID, ref)
	if errStr != "" {
		paymentFail(c, status, errStr)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok": true, "status": st.Status, "amount": st.Amount,
		"gatewayStatus": st.GatewayStatus, "createdAt": st.CreatedAt,
	})
}

func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

// paymentConfig tells the student finance page whether online payment is
// usable, so it can disable the pay action with a clear message when no
// gateway is configured. No gateway secrets are exposed.
func (a *CutoverAPI) paymentConfig(c *gin.Context) {
	user := a.guardStudent(c)
	if user == nil {
		if a.currentUser(c) != nil {
			paymentFail(c, http.StatusForbidden, "این بخش فقط برای دانشجویان در دسترس است.")
		} else {
			paymentFail(c, http.StatusUnauthorized, "برای پرداخت آنلاین باید وارد سامانه شوید.")
		}
		return
	}
	configured, msg := a.Payment.GatewayConfigured(c.Request.Context(), user.ID)
	c.JSON(http.StatusOK, gin.H{"ok": true, "configured": configured, "message": msg})
}
