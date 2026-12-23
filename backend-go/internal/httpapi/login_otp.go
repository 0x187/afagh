package httpapi

// ═══ OTP login endpoints — port of login/actions.ts OTP actions ═══
//
//	POST /auth/login-otp/request {identifier, mobile?} → {ok, message?|error?}
//	POST /auth/login-otp         {identifier, otp, remember?}
//	                             → {ok, mustChange} | {ok:false, needChoice, token, candidates} | {ok:false, error}

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/logger"
)

type loginOTPRequestBody struct {
	Identifier string `json:"identifier"`
	Mobile     string `json:"mobile"`
}

func (a *AuthAPI) loginOTPRequest(c *gin.Context) {
	var body loginOTPRequestBody
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	res, err := a.Svc.RequestLoginOTP(c.Request.Context(), body.Identifier, body.Mobile, a.clientIP(c))
	if err != nil {
		logger.For("httpapi").Error("login_otp_request_failed", logger.Fields{"error": err.Error()})
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خطای داخلی سرور."})
		return
	}
	if !res.OK {
		c.JSON(http.StatusOK, gin.H{"ok": false, "error": res.Error})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": res.Message})
}

type loginOTPBody struct {
	Identifier string `json:"identifier"`
	OTP        string `json:"otp"`
	Remember   bool   `json:"remember"`
}

func (a *AuthAPI) loginOTP(c *gin.Context) {
	var body loginOTPBody
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	res, err := a.Svc.LoginWithOTP(c.Request.Context(), c.Writer, body.Identifier, body.OTP, body.Remember, a.clientIP(c))
	if err != nil {
		logger.For("httpapi").Error("login_otp_failed", logger.Fields{"error": err.Error()})
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خطای داخلی سرور."})
		return
	}
	if res.NeedChoice {
		c.JSON(http.StatusOK, gin.H{
			"ok": false, "needChoice": true,
			"token": res.Token, "candidates": res.Candidates,
		})
		return
	}
	if !res.OK {
		c.JSON(http.StatusOK, gin.H{"ok": false, "error": res.Error})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "mustChange": res.MustChange})
}
