// ═══ /forgot-password endpoints ═══
//
//	POST /auth/forgot-password/request  {identifier, mobile?}
//	POST /auth/forgot-password/confirm  {identifier, otp, newPassword}
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// RegisterForgotPassword registers the reset endpoints on AuthAPI.
func (a *AuthAPI) RegisterForgotPassword(r gin.IRouter) {
	r.POST("/auth/forgot-password/request", a.forgotPasswordRequest)
	r.POST("/auth/forgot-password/confirm", a.forgotPasswordConfirm)
}

func (a *AuthAPI) forgotPasswordRequest(c *gin.Context) {
	var body struct {
		Identifier string `json:"identifier"`
		Mobile     string `json:"mobile"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	res, err := a.Svc.RequestPasswordReset(
		c.Request.Context(), body.Identifier, body.Mobile, a.clientIP(c))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"ok": false, "error": "ارسال کد بازیابی انجام نشد.",
			"nextStep": "چند لحظه بعد دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.",
		})
		return
	}
	if !res.OK {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": res.Error})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": res.Message})
}

func (a *AuthAPI) forgotPasswordConfirm(c *gin.Context) {
	var body struct {
		Identifier  string `json:"identifier"`
		OTP         string `json:"otp"`
		NewPassword string `json:"newPassword"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	res, err := a.Svc.ConfirmPasswordReset(
		c.Request.Context(), body.Identifier, body.OTP, body.NewPassword, a.clientIP(c))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"ok": false, "error": "تغییر رمز انجام نشد.",
			"nextStep": "کد تأیید و اطلاعات واردشده را بررسی کنید و دوباره تلاش کنید.",
		})
		return
	}
	if !res.OK {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": res.Error})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
