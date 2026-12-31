// ═══ Student-request actions (parity cluster 5) ═══
//
// Wiring (one line in app/http.go, next to studentAPI.Register):
//
//	studentAPI.RegisterStudentRequests(g)
package httpapi

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/student"
)

// RegisterStudentRequests registers cancel / approved-doc QR+render /
// finance-expert statement issuance.
func (a *StudentAPI) RegisterStudentRequests(r gin.IRouter) {
	r.POST("/student/requests/cancel", a.requestCancel)
	r.POST("/student/requests/transcript-token", a.requestTranscriptToken)
	r.POST("/student/requests/certificate-qr", a.requestCertificateQR)
	r.POST("/student/requests/certificate-doc", a.requestCertificateDoc)
	// Finance expert: official statement link for one student (reference:
	// GET api/admin/finance/statement?studentId=). POST here so issuing a
	// bearer token is never a cacheable/prefetchable GET.
	r.POST("/admin/finance/statement-token", a.financeStatementToken)
}

func (a *StudentAPI) requestActionFail(c *gin.Context, err error) {
	status := http.StatusBadRequest
	switch {
	case errors.Is(err, student.ErrRequestNotFound):
		status = http.StatusNotFound
	case errors.Is(err, student.ErrRequestNotOwn), errors.Is(err, student.ErrFinanceStatementForbidden):
		status = http.StatusForbidden
	case errors.Is(err, student.ErrRequestClosed), errors.Is(err, student.ErrRequestNotApproved):
		status = http.StatusConflict
	}
	c.JSON(status, gin.H{"ok": false, "error": err.Error()})
}

func bindRequestID(c *gin.Context) (int64, bool) {
	var body struct {
		RequestID int64 `json:"requestId"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.RequestID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return 0, false
	}
	return body.RequestID, true
}

// requestCancel — لغو درخواست توسط خودِ دانشجو (فقط پروندهٔ در جریانِ خودش).
func (a *StudentAPI) requestCancel(c *gin.Context) {
	user := a.requireStudent(c)
	if user == nil {
		return
	}
	requestID, ok := bindRequestID(c)
	if !ok {
		return
	}
	if err := a.Svc.CancelOwnRequest(c.Request.Context(), user.ID, requestID); err != nil {
		a.requestActionFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// requestTranscriptToken — QR کارنامهٔ معتبر پس از تأیید درخواست VALID_TRANSCRIPT.
func (a *StudentAPI) requestTranscriptToken(c *gin.Context) {
	user := a.requireStudent(c)
	if user == nil {
		return
	}
	requestID, ok := bindRequestID(c)
	if !ok {
		return
	}
	issued, err := a.Svc.IssueApprovedTranscriptToken(c.Request.Context(), user.ID, requestID, a.publicBaseURL(c))
	if err != nil {
		a.requestActionFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "url": issued.URL, "qr": issued.QR, "expiresAt": issued.ExpiresAt})
}

// requestCertificateQR — QR استعلام گواهی اشتغال تأییدشده.
func (a *StudentAPI) requestCertificateQR(c *gin.Context) {
	user := a.requireStudent(c)
	if user == nil {
		return
	}
	requestID, ok := bindRequestID(c)
	if !ok {
		return
	}
	issued, err := a.Svc.IssueEnrollmentCertificateQR(c.Request.Context(), user.ID, requestID, a.publicBaseURL(c))
	if err != nil {
		a.requestActionFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "url": issued.URL, "qr": issued.QR, "code": issued.Code})
}

// requestCertificateDoc — سند تأییدشده از قالب تعریف‌شدهٔ اسناد.
func (a *StudentAPI) requestCertificateDoc(c *gin.Context) {
	user := a.requireStudent(c)
	if user == nil {
		return
	}
	requestID, ok := bindRequestID(c)
	if !ok {
		return
	}
	doc, err := a.Svc.RenderApprovedCertificateDoc(c.Request.Context(), user.ID, requestID)
	if err != nil {
		a.requestActionFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "kind": doc.Kind, "html": doc.HTML})
}

// financeStatementToken — صدور توکن/لینک کارنامهٔ مالی توسط کارشناس مالی.
// Body {studentId} (query ?studentId= also accepted, as in the reference).
func (a *StudentAPI) financeStatementToken(c *gin.Context) {
	user := a.currentUser(c)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return
	}
	allowed := false
	for _, role := range user.Roles {
		for _, want := range student.FinanceStatementRoles {
			if role == want {
				allowed = true
			}
		}
	}
	if !allowed {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی غیرمجاز"})
		return
	}
	var body struct {
		StudentID int64 `json:"studentId"`
	}
	_ = c.ShouldBindJSON(&body)
	studentID := body.StudentID
	if studentID <= 0 {
		studentID, _ = strconv.ParseInt(c.Query("studentId"), 10, 64)
	}
	if studentID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ دانشجو نامعتبر است."})
		return
	}
	issued, err := a.Svc.IssueFinanceStatementForExpert(c.Request.Context(), user, studentID, a.publicBaseURL(c))
	if err != nil {
		a.requestActionFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok": true, "token": issued.Token, "verifyUrl": issued.VerifyURL, "expiresAt": issued.ExpiresAt,
	})
}
