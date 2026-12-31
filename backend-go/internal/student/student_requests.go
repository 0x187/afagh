// ═══ Student-request actions (parity cluster 5) ═══
//
// Ports of the remaining student/requests server actions and the finance
// expert statement issuance:
//   - cancelStudentRequestAction      → CancelOwnRequest
//   - issueApprovedTranscriptTokenAction → IssueApprovedTranscriptToken
//   - issueEnrollmentCertificateQrAction → IssueEnrollmentCertificateQR
//   - renderRequestDocAction          → RenderApprovedCertificateDoc
//   - api/admin/finance/statement     → IssueFinanceStatementForExpert
//
// Ownership is always locked to the caller's own student record (anti-IDOR);
// the finance-expert path is additionally university-scoped fail-closed.
package student

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/edu"
	"backend-go/internal/qr"
	"backend-go/internal/session"
)

// CancelableRequestStatuses mirrors OPEN_STATUSES in the reference action:
// only an in-flight file can be cancelled by the student; a closed file
// (APPROVED/REJECTED/CANCELLED/EXPIRED/…) stays untouched.
var CancelableRequestStatuses = []string{"SUBMITTED", "IN_REVIEW", "RETURNED"}

// IsCancelableRequestStatus reports whether a request status is student-cancelable.
func IsCancelableRequestStatus(status string) bool {
	for _, s := range CancelableRequestStatuses {
		if status == s {
			return true
		}
	}
	return false
}

var (
	ErrRequestNotFound    = errors.New("درخواست یافت نشد.")
	ErrRequestNotOwn      = errors.New("این درخواست متعلق به شما نیست.")
	ErrRequestClosed      = errors.New("این درخواست مختومه است و دیگر قابل لغو نیست.")
	ErrRequestNotApproved = errors.New("درخواست هنوز تأیید نهایی نشده است.")
)

// auditRequestTx writes a hash-chained audit_logs row inside tx (same shape
// as the other modules' audit writers).
func auditRequestTx(ctx context.Context, tx pgx.Tx, actorUserID int64, action, entityType string, entityID int64, details any) error {
	raw, _ := json.Marshal(details)
	iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte("|" + action + "|" + fmt.Sprintf("%d", entityID) + "|" + iso))
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	_, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,$3,$4,$5,$6,$7)`,
		actorUserID, action, entityType, entityID, string(raw), prev, hex.EncodeToString(h[:]))
	return err
}

// CancelOwnRequest ports cancelStudentRequestAction: ownership + open-status
// guard, CANCEL step log and STUDENT_REQUEST_CANCELLED audit, one transaction.
// The UPDATE repeats both guards so a concurrent approval cannot be cancelled.
func (s *Service) CancelOwnRequest(ctx context.Context, userID, requestID int64) error {
	me, err := s.Resolve(ctx, userID)
	if err != nil {
		return err
	}
	if me == nil {
		return errNoStudent
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return errors.New("لغو درخواست انجام نشد. لطفاً دوباره تلاش کنید.")
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var status, trackingCode string
	var processID int64
	var currentStepID *int64
	err = tx.QueryRow(ctx, `
		select status, "processId", "currentStepId", "trackingCode"
		  from student_requests
		 where id = $1 and "studentId" = $2
		 for update`, requestID, me.ID).
		Scan(&status, &processID, &currentStepID, &trackingCode)
	if err != nil {
		return ErrRequestNotFound
	}
	if !IsCancelableRequestStatus(status) {
		return ErrRequestClosed
	}

	// request_step_logs.stepId is NOT NULL; fall back to the process' first step.
	stepID := currentStepID
	if stepID == nil {
		var fallback *int64
		_ = tx.QueryRow(ctx, `
			select id from process_steps where "processId" = $1 order by "stepOrder" limit 1`,
			processID).Scan(&fallback)
		stepID = fallback
	}

	tag, err := tx.Exec(ctx, `
		update student_requests set status = 'CANCELLED', "updatedAt" = now()
		 where id = $1 and "studentId" = $2 and status = any($3)`,
		requestID, me.ID, CancelableRequestStatuses)
	if err != nil {
		return errors.New("لغو درخواست انجام نشد. لطفاً دوباره تلاش کنید.")
	}
	if tag.RowsAffected() == 0 {
		return ErrRequestClosed
	}
	if stepID != nil {
		if _, err := tx.Exec(ctx, `
			insert into request_step_logs
				("requestId","stepId","assignedAt","completedAt","actorRole",action,note,"slaStatus")
			values ($1,$2,now(),now(),'STUDENT','CANCEL','درخواست توسط دانشجو لغو شد.','ON_TIME')`,
			requestID, *stepID); err != nil {
			return errors.New("لغو درخواست انجام نشد. لطفاً دوباره تلاش کنید.")
		}
	}
	if err := auditRequestTx(ctx, tx, userID, "STUDENT_REQUEST_CANCELLED", "student_request", requestID,
		map[string]any{"trackingCode": trackingCode, "from": status, "to": "CANCELLED"}); err != nil {
		return errors.New("لغو درخواست انجام نشد. لطفاً دوباره تلاش کنید.")
	}
	if err := tx.Commit(ctx); err != nil {
		return errors.New("لغو درخواست انجام نشد. لطفاً دوباره تلاش کنید.")
	}
	return nil
}

// approvedOwnRequest loads a request and enforces ownership + APPROVED +
// expected process code (the shared guard of the three approved-doc actions).
type approvedOwnRequest struct {
	ID                int64
	StudentID         int64
	TrackingCode      string
	CertificateNumber *string
	FormData          map[string]any
}

func (s *Service) approvedOwnRequest(ctx context.Context, me *Record, requestID int64, processCode, wrongKindMsg string) (*approvedOwnRequest, error) {
	var r approvedOwnRequest
	var status, code, formRaw string
	err := s.Pool.QueryRow(ctx, `
		select r.id, r."studentId", r.status, r."trackingCode", r."certificateNumber",
		       coalesce(r."formData",'{}'), p.code
		  from student_requests r
		  join process_definitions p on p.id = r."processId"
		 where r.id = $1`, requestID).
		Scan(&r.ID, &r.StudentID, &status, &r.TrackingCode, &r.CertificateNumber, &formRaw, &code)
	if err != nil {
		return nil, ErrRequestNotFound
	}
	if r.StudentID != me.ID {
		return nil, ErrRequestNotOwn
	}
	if status != "APPROVED" {
		return nil, ErrRequestNotApproved
	}
	if code != processCode {
		return nil, errors.New(wrongKindMsg)
	}
	r.FormData = map[string]any{}
	_ = json.Unmarshal([]byte(formRaw), &r.FormData)
	return &r, nil
}

// ApprovedTranscriptToken is the issued QR payload for a VALID_TRANSCRIPT request.
type ApprovedTranscriptToken struct {
	URL       string `json:"url"`
	QR        string `json:"qr"`
	ExpiresAt string `json:"expiresAt"`
}

// IssueApprovedTranscriptToken ports issueApprovedTranscriptTokenAction.
// A formData.recordId (multi-record student) is honoured only when that
// record belongs to the same user — never an arbitrary record.
func (s *Service) IssueApprovedTranscriptToken(ctx context.Context, userID, requestID int64, publicBaseURL string) (*ApprovedTranscriptToken, error) {
	me, err := s.Resolve(ctx, userID)
	if err != nil {
		return nil, err
	}
	if me == nil {
		return nil, errNoStudent
	}
	req, err := s.approvedOwnRequest(ctx, me, requestID, "VALID_TRANSCRIPT", "این درخواست از نوع کارنامهٔ معتبر نیست.")
	if err != nil {
		return nil, err
	}
	record := me
	if raw, ok := req.FormData["recordId"]; ok {
		if rid := int64FromAny(raw); rid > 0 && rid != me.ID {
			var rec Record
			err := s.Pool.QueryRow(ctx, `
				select id, "userId", coalesce("studentCode",''), "universityId"
				  from students where id = $1 and "userId" = $2`, rid, userID).
				Scan(&rec.ID, &rec.UserID, &rec.StudentCode, &rec.UniversityID)
			if err != nil {
				return nil, ErrRequestNotOwn
			}
			record = &rec
		}
	}
	if s.Signer == nil {
		return nil, errors.New("صدور رمز تأیید انجام نشد. لطفاً دوباره تلاش کنید.")
	}
	issuedBy := s.issuerUserIDOfRequest(ctx, req.ID)
	token, expiresAt, err := s.issueTranscriptToken(ctx, userID, record, issuedBy)
	if err != nil {
		return nil, err
	}
	verifyURL := strings.TrimRight(publicBaseURL, "/") + "/verify-transcript/" + url.PathEscape(token)
	svg, err := qr.SVG(verifyURL, qr.Options{Level: "Q", Size: 160, Margin: 4})
	if err != nil {
		return nil, errors.New("صدور رمز تأیید انجام نشد. لطفاً دوباره تلاش کنید.")
	}
	return &ApprovedTranscriptToken{URL: verifyURL, QR: svg, ExpiresAt: expiresAt}, nil
}

// EnrollmentCertificateQR is the verify QR payload of an approved certificate.
type EnrollmentCertificateQR struct {
	URL  string `json:"url"`
	QR   string `json:"qr"`
	Code string `json:"code"`
}

// certificateCodeOf picks the certificate number: the issued column first,
// then the form value (reference behaviour), then the tracking code.
func certificateCodeOf(column *string, formData map[string]any, trackingCode string) string {
	if column != nil && strings.TrimSpace(*column) != "" {
		return strings.TrimSpace(*column)
	}
	if v, ok := formData["certificateNumber"].(string); ok && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v)
	}
	return strings.TrimSpace(trackingCode)
}

// IssueEnrollmentCertificateQR ports issueEnrollmentCertificateQrAction.
func (s *Service) IssueEnrollmentCertificateQR(ctx context.Context, userID, requestID int64, publicBaseURL string) (*EnrollmentCertificateQR, error) {
	me, err := s.Resolve(ctx, userID)
	if err != nil {
		return nil, err
	}
	if me == nil {
		return nil, errNoStudent
	}
	req, err := s.approvedOwnRequest(ctx, me, requestID, "ENROLLMENT_CERT", "این درخواست گواهی اشتغال به تحصیل نیست.")
	if err != nil {
		return nil, err
	}
	code := certificateCodeOf(req.CertificateNumber, req.FormData, req.TrackingCode)
	if code == "" {
		return nil, errors.New("شماره گواهی یافت نشد.")
	}
	verifyURL := strings.TrimRight(publicBaseURL, "/") + "/verify-certificate/" + url.PathEscape(code)
	svg, err := qr.SVG(verifyURL, qr.Options{Level: "Q", Size: 160, Margin: 4})
	if err != nil {
		return nil, errors.New("خطا در صدور QR گواهی.")
	}
	return &EnrollmentCertificateQR{URL: verifyURL, QR: svg, Code: code}, nil
}

// ApprovedCertificateDoc is the rendered approved enrollment certificate.
// Kind: HTML (template rendered) | DOCX (Word template — client falls back
// to its default view) | FALLBACK (empty render — same fallback).
type ApprovedCertificateDoc struct {
	Kind string `json:"kind"`
	HTML string `json:"html,omitempty"`
}

// RenderApprovedCertificateDoc ports renderRequestDocAction: the defined
// document template (تعاریف اسناد) is the single source for the certificate.
func (s *Service) RenderApprovedCertificateDoc(ctx context.Context, userID, requestID int64) (*ApprovedCertificateDoc, error) {
	me, err := s.Resolve(ctx, userID)
	if err != nil {
		return nil, err
	}
	if me == nil {
		return nil, errNoStudent
	}
	req, err := s.approvedOwnRequest(ctx, me, requestID, "ENROLLMENT_CERT", "این درخواست گواهی اشتغال به تحصیل نیست.")
	if err != nil {
		return nil, err
	}
	code := certificateCodeOf(req.CertificateNumber, req.FormData, req.TrackingCode)
	docs := edu.New(s.Pool, s.Scope)
	built, err := docs.BuildDocVars(ctx, "ENROLLMENT_CERT", me.UniversityID, nil, me.ID, code)
	if err != nil {
		return nil, errors.New("خطا در رندر گواهی.")
	}
	if !strings.EqualFold(built.Def.Kind, "HTML") {
		return &ApprovedCertificateDoc{Kind: "DOCX"}, nil
	}
	vars := make(map[string]string, len(built.Vars)+1)
	for k, v := range built.Vars {
		vars[k] = v
	}
	if v, ok := req.FormData["recipientOrg"].(string); ok {
		vars["recipientOrg"] = v
	} else if _, ok := vars["recipientOrg"]; !ok {
		vars["recipientOrg"] = ""
	}
	html := edu.RenderDocTemplate(built.Def.Template, vars)
	if strings.TrimSpace(html) == "" {
		return &ApprovedCertificateDoc{Kind: "FALLBACK"}, nil
	}
	return &ApprovedCertificateDoc{Kind: "HTML", HTML: html}, nil
}

// ── Finance statement token issued by the finance expert ──

// FinanceStatementRoles mirrors ALLOWED in api/admin/finance/statement.
var FinanceStatementRoles = []string{"ADMIN", "FINANCE_EXPERT", "FINANCE"}

// FinanceStatementTTLMinutes validates/caps FINANCE_STMT_TTL_MINUTES
// (reference: default 10080 = 7 days, hard cap 525600 = 1 year, ≤0 invalid).
func FinanceStatementTTLMinutes(configured float64) (int, error) {
	if !(configured > 0) {
		return 0, errors.New("مدت اعتبار کارنامهٔ مالی (FINANCE_STMT_TTL_MINUTES) باید عددی بزرگ‌تر از صفر باشد.")
	}
	if configured > 525600 {
		configured = 525600
	}
	return int(configured), nil
}

// FinanceStatementIssued is the expert-issued official statement link.
type FinanceStatementIssued struct {
	Token     string `json:"token"`
	VerifyURL string `json:"verifyUrl"`
	ExpiresAt string `json:"expiresAt"`
}

var ErrFinanceStatementForbidden = errors.New("این دانشجو در دانشگاه شما نیست — دسترسی رد شد.")

// IssueFinanceStatementForExpert ports GET api/admin/finance/statement:
// role-gated by the handler, university boundary fail-closed here, signed
// FINANCE_STMT token (uid = the student's own user, as in the reference),
// FINANCE_STMT_ISSUED audit without the token itself.
func (s *Service) IssueFinanceStatementForExpert(ctx context.Context, actor *session.User, studentID int64, publicBaseURL string) (*FinanceStatementIssued, error) {
	if studentID <= 0 {
		return nil, errors.New("شناسهٔ دانشجو نامعتبر است.")
	}
	var stuUserID int64
	var studentCode string
	var universityID *int64
	err := s.Pool.QueryRow(ctx, `
		select "userId", coalesce("studentCode",''), "universityId" from students where id = $1`,
		studentID).Scan(&stuUserID, &studentCode, &universityID)
	if err != nil || stuUserID <= 0 {
		return nil, errors.New("دانشجو یافت نشد.")
	}
	// University boundary (fail-closed): unknown university or out of scope.
	if universityID == nil {
		return nil, errors.New("دانشگاه این دانشجو مشخص نیست — دسترسی رد شد (fail-closed).")
	}
	if s.Scope == nil || !s.Scope.CanActOnUniversity(ctx, actor, universityID) {
		return nil, ErrFinanceStatementForbidden
	}
	if s.Signer == nil {
		return nil, errors.New("صدور لینک استعلام انجام نشد.")
	}
	ttlMin := 10080.0
	if s.Settings != nil {
		ttlMin = s.Settings.GetNumber(ctx, "FINANCE_STMT_TTL_MINUTES", 10080)
	}
	ttl, err := FinanceStatementTTLMinutes(ttlMin)
	if err != nil {
		return nil, err
	}
	token, err := s.Signer.Sign(ctx, map[string]any{
		"uid": stuUserID, "sid": studentID, "sc": studentCode,
		"uni": *universityID, "kind": "FINANCE_STMT",
	}, ttl*60)
	if err != nil {
		return nil, errors.New("صدور لینک استعلام انجام نشد.")
	}
	expiresAt := expiresAtISO(ttl * 60)
	// Audit is best-effort in the reference (warn-only); never store the token.
	if tx, err := s.Pool.Begin(ctx); err == nil {
		_ = auditRequestTx(ctx, tx, actor.ID, "FINANCE_STMT_ISSUED", "student", studentID,
			map[string]any{"expiresAt": expiresAt})
		_ = tx.Commit(ctx)
	}
	return &FinanceStatementIssued{
		Token:     token,
		VerifyURL: strings.TrimRight(publicBaseURL, "/") + "/verify-finance/" + url.PathEscape(token),
		ExpiresAt: expiresAt,
	}, nil
}

func int64FromAny(v any) int64 {
	switch t := v.(type) {
	case float64:
		return int64(t)
	case string:
		var n int64
		_, _ = fmt.Sscan(strings.TrimSpace(t), &n)
		return n
	case json.Number:
		n, _ := t.Int64()
		return n
	}
	return 0
}
