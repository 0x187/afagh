// ═══ Wave D applicant portal (0172/0173) — public OTP auth + admin review ═══
// Port of applicant-portal-server.ts. Deviation (necessary): the session
// cookie path is /api/v2/applicant instead of Next's /applicant, because the
// Go API lives under /api/v2 and the browser would not send the cookie.
// Also the portal-code lookup is hyphen-insensitive: Next stores "AP-…"
// but normalizes the entered code by stripping the hyphen before comparing,
// so its verify could never match; here the SMS'd code works as intended.
package httpapi

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"backend-go/internal/comms"
	"backend-go/internal/jalali"
	"backend-go/internal/otp"
	"backend-go/internal/pii"
)

const (
	applicantGenericMsg = "اگر کد ملی در فهرست پذیرفتگان باشد، کد دسترسی و کد تأیید به شمارهٔ موبایل ثبت‌شده ارسال می‌شود."
	applicantInvalidMsg = "کد دسترسی یا کد تأیید نامعتبر است یا منقضی شده است. دوباره کد بگیرید."
	applicantLockedMsg  = "اطلاعات پس از ثبت نهایی قفل شده و قابل ویرایش نیست."
	applicantCookiePath = "/api/v2/applicant"
	stagingNCContext    = "sanjesh_file_rows.nationalCode"
	submissionNCContext = "applicant_submissions.nationalCode"
)

func (a *CommsAPI) applicantSecret() (string, bool) {
	if s := strings.TrimSpace(os.Getenv("AFAGH_APPLICANT_PORTAL_SECRET")); s != "" {
		return s, true
	}
	if a.Production {
		return "", false // fail-closed, as in Next
	}
	return "afagh-dev-applicant-portal-secret", true
}

func hashedRLKey(prefix, value string) string {
	h := sha256.Sum256([]byte(value))
	return prefix + ":" + hex.EncodeToString(h[:])[:24]
}

// applicantRateLimited mirrors rateLimited: IP limit + half limit per id.
func (a *CommsAPI) applicantRateLimited(c *gin.Context, prefix, value string, limit int) bool {
	if a.Limiter == nil {
		return false
	}
	ctx := c.Request.Context()
	if ok, _, err := a.Limiter.Allow(ctx, hashedRLKey(prefix, OpsClientIP(c)), limit, 15*60); err == nil && !ok {
		return true
	}
	if value == "" {
		return false
	}
	idLimit := (limit + 1) / 2
	ok, _, err := a.Limiter.Allow(ctx, hashedRLKey(prefix+"-id", value), idLimit, 15*60)
	return err == nil && !ok
}

func (a *CommsAPI) activeUniversityIDs(ctx context.Context) []int64 {
	rows, err := a.Pool.Query(ctx, `
		select id from universities where "isActive"=1 and status='ACTIVE' order by id`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			out = append(out, id)
		}
	}
	return out
}

type applicantSubmission struct {
	ID              int64
	UniversityID    int64
	StagingID       *int64
	PortalCode      string
	TrackingCode    *string
	NationalCodeEnc *string
	MobileEnc       *string
	FullName        *string
	Form            map[string]any
	Completed       []string
	Status          string
	ReviewStatus    string
	SubmittedAt     *time.Time
	PrivacyConsent  *time.Time
}

const applicantSelect = `
	select id, "universityId", "stagingId", "portalCode", "trackingCode",
	       "nationalCodeEnc", "mobileEnc", "fullName", "formJson"::text, "completedSteps"::text,
	       coalesce(status,'DRAFT'), coalesce("reviewStatus",'NOT_SUBMITTED'),
	       "submittedAt", "privacyConsentAt"
	  from applicant_submissions`

func scanApplicant(row interface{ Scan(...any) error }) (applicantSubmission, error) {
	var s applicantSubmission
	var formRaw, completedRaw string
	err := row.Scan(&s.ID, &s.UniversityID, &s.StagingID, &s.PortalCode, &s.TrackingCode,
		&s.NationalCodeEnc, &s.MobileEnc, &s.FullName, &formRaw, &completedRaw,
		&s.Status, &s.ReviewStatus, &s.SubmittedAt, &s.PrivacyConsent)
	if err != nil {
		return s, err
	}
	s.Form = map[string]any{}
	_ = json.Unmarshal([]byte(formRaw), &s.Form)
	var completed []any
	_ = json.Unmarshal([]byte(completedRaw), &completed)
	for _, v := range completed {
		s.Completed = append(s.Completed, strings.ToUpper(fmt.Sprint(v)))
	}
	return s, nil
}

func derefStr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func safeDecrypt(enc *string) string {
	if enc == nil || *enc == "" {
		return ""
	}
	plain, err := pii.DecryptPii(*enc)
	if err != nil {
		return ""
	}
	return plain
}

// expectedFields mirrors expectedFieldsFor (locked Sanjesh values).
func (a *CommsAPI) expectedFields(ctx context.Context, sub applicantSubmission) comms.ExpectedFields {
	var out comms.ExpectedFields
	if sub.StagingID == nil {
		return out
	}
	var fullName, mobile, nationalCode, nationalCodeEnc *string
	var majorID, entryYear, degreeLevelID *int64
	err := a.Pool.QueryRow(ctx, `
		select "fullName", "mobileEnc", "nationalCodeEnc", "nationalCodeEnc",
		       "mappedMajorId", "entryYear", "degreeLevelId"
		  from admissions_staging where id=$1 and "universityId"=$2`,
		*sub.StagingID, sub.UniversityID).
		Scan(&fullName, pii.ScanCode(&mobile), pii.ScanCode(&nationalCode), &nationalCodeEnc, &majorID, &entryYear, &degreeLevelID)
	if err != nil {
		return out
	}
	out.NationalCode = safeDecrypt(sub.NationalCodeEnc)
	if out.NationalCode == "" {
		out.NationalCode = safeDecrypt(nationalCodeEnc)
	}
	if out.NationalCode == "" {
		out.NationalCode = derefStr(nationalCode)
	}
	out.FullName = derefStr(fullName)
	if out.FullName == "" {
		out.FullName = derefStr(sub.FullName)
	}
	out.Mobile = safeDecrypt(sub.MobileEnc)
	if out.Mobile == "" {
		out.Mobile = derefStr(mobile)
	}
	out.MajorID, out.EntryYear, out.DegreeLevelID = majorID, entryYear, degreeLevelID
	return out
}

// applicantSession resolves the signed cookie to its submission, or nil.
func (a *CommsAPI) applicantSession(c *gin.Context) (comms.ApplicantSession, *applicantSubmission) {
	secret, ok := a.applicantSecret()
	if !ok {
		return comms.ApplicantSession{}, nil
	}
	token, err := c.Cookie(comms.ApplicantCookieName)
	if err != nil || token == "" {
		return comms.ApplicantSession{}, nil
	}
	sess, valid := comms.VerifyApplicantToken(token, secret, time.Now())
	if !valid {
		return comms.ApplicantSession{}, nil
	}
	sub, err := scanApplicant(a.Pool.QueryRow(c.Request.Context(),
		applicantSelect+` where id=$1 and "universityId"=$2`, sess.SubmissionID, sess.UniversityID))
	if err != nil {
		return comms.ApplicantSession{}, nil
	}
	return sess, &sub
}

func normalizeSmsRecipient(raw string) string {
	s := strings.NewReplacer(" ", "", "-", "", "(", "", ")", "", ".", "").Replace(strings.TrimSpace(raw))
	if strings.HasPrefix(s, "+98") {
		s = "0" + s[3:]
	} else if strings.HasPrefix(s, "98") && len(s) > 2 && s[2] == '9' {
		s = "0" + s[2:]
	}
	if regexp.MustCompile(`^09\d{9}$`).MatchString(s) {
		return s
	}
	return ""
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return strings.Repeat("0", n*2)
	}
	return hex.EncodeToString(b)
}

// applicantAccess: step 1 — request portal code + OTP (generic response).
func (a *CommsAPI) applicantAccess(c *gin.Context) {
	var in struct {
		NationalCode string `json:"nationalCode"`
	}
	if !bindJSON(c, &in) {
		return
	}
	nc := comms.NormalizeNationalCode(in.NationalCode)
	if !comms.ValidNationalCodeShape(nc) {
		commsFail(c, http.StatusBadRequest, "کد ملی معتبر نیست.")
		return
	}
	if a.applicantRateLimited(c, "applicant-access", nc, 8) {
		commsFail(c, http.StatusTooManyRequests, "تعداد درخواست‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.")
		return
	}
	generic := func() { commsOK(c, gin.H{"message": applicantGenericMsg}) }
	ctx := c.Request.Context()
	blind, err := pii.BlindIndex(nc, stagingNCContext)
	if err != nil {
		generic()
		return
	}
	uniIDs := a.activeUniversityIDs(ctx)
	if len(uniIDs) == 0 {
		generic()
		return
	}
	rows, err := a.Pool.Query(ctx, `
		select id, "universityId", "fullName", "mobileEnc" from admissions_staging
		 where "universityId" = any($1)
		   and "nationalCodeBlindIndex" = $2
		 order by id limit 3`, uniIDs, blind)
	if err != nil {
		generic()
		return
	}
	type staging struct {
		id     int64
		uni    *int64
		name   *string
		mobile *string
	}
	var candidates []staging
	for rows.Next() {
		var s staging
		if rows.Scan(&s.id, &s.uni, &s.name, &s.mobile) == nil {
			candidates = append(candidates, s)
		}
	}
	rows.Close()
	if len(candidates) != 1 {
		generic()
		return
	}
	st := candidates[0]
	if st.uni == nil || st.mobile == nil || strings.TrimSpace(*st.mobile) == "" {
		generic()
		return
	}
	ncBlind, err := pii.BlindIndex(nc, submissionNCContext)
	if err != nil {
		generic()
		return
	}
	var existingID *int64
	var existingPortal, existingStatus *string
	_ = a.Pool.QueryRow(ctx, `
		select id, "portalCode", status from applicant_submissions
		 where "stagingId"=$1 and "universityId"=$2 order by id desc limit 1`,
		st.id, *st.uni).Scan(&existingID, &existingPortal, &existingStatus)
	portalCode := derefStr(existingPortal)
	if portalCode == "" {
		portalCode = comms.BuildPortalCode(randomHex(8))
	}
	code, err := otp.NewCode()
	if err != nil {
		generic()
		return
	}
	pepper, err := otp.Pepper(a.Production)
	if err != nil {
		generic() // fail-closed: no OTP issued without pepper in production
		return
	}
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		generic()
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var submissionID int64
	if existingID != nil {
		submissionID = *existingID
	} else {
		ncEnc, e1 := pii.EncryptPii(nc)
		mobileEnc, e2 := pii.EncryptPii(*st.mobile)
		if e1 != nil || e2 != nil {
			generic()
			return
		}
		if err := tx.QueryRow(ctx, `
			insert into applicant_submissions
			  ("universityId","stagingId","portalCode","nationalCodeEnc","nationalCodeBlindIndex",
			   "mobileEnc","fullName","formJson","completedSteps",status)
			values ($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb,'[]'::jsonb,'DRAFT') returning id`,
			*st.uni, st.id, portalCode, ncEnc, ncBlind, mobileEnc, st.name).Scan(&submissionID); err != nil {
			generic()
			return
		}
	}
	if _, err := tx.Exec(ctx, `
		update verification_otps set "isUsed"=1
		 where "targetId"=$1 and "targetType"=$2 and "isUsed"=0`,
		submissionID, comms.ApplicantOtpTarget); err != nil {
		generic()
		return
	}
	if _, err := tx.Exec(ctx, `
		insert into verification_otps ("targetId","targetType","otpHash","expiresAt","isUsed")
		values ($1,$2,$3, now() + interval '10 minutes', 0)`,
		submissionID, comms.ApplicantOtpTarget,
		otp.Digest(pepper, code, fmt.Sprintf("applicant:%d", submissionID))); err != nil {
		generic()
		return
	}
	status := derefStr(existingStatus)
	if status == "" {
		status = "DRAFT"
	}
	a.auditTx(ctx, tx, nil, "APPLICANT_ACCESS_REQUESTED", "applicant_submission", submissionID,
		comms.ApplicantAuditDetails(submissionID, *st.uni, "ACCESS_REQUESTED", status, "", "", ""))
	if err := tx.Commit(ctx); err != nil {
		generic()
		return
	}
	recipient := normalizeSmsRecipient(*st.mobile)
	if recipient == "" || a.Messaging == nil {
		generic()
		return
	}
	// Pre-dispatch audit must succeed before the SMS is sent (Next rule).
	a.audit(ctx, nil, "APPLICANT_OTP_DISPATCH_STARTED", "applicant_submission", submissionID,
		comms.ApplicantAuditDetails(submissionID, *st.uni, "APPLICANT_OTP_DISPATCH_STARTED", status, "", "", "STARTED"))
	text := fmt.Sprintf("آفاق — کد دسترسی داوطلب: %s\nکد تأیید: %s\nاین کدها تا ۱۰ دقیقه معتبراند.", portalCode, code)
	delivery := a.Messaging.SendSMS(ctx, recipient, text)
	result := delivery.Status
	if result == "" {
		result = "ERROR"
	}
	a.audit(ctx, nil, "APPLICANT_OTP_DISPATCH_FINISHED", "applicant_submission", submissionID,
		comms.ApplicantAuditDetails(submissionID, *st.uni, "APPLICANT_OTP_DISPATCH_FINISHED", status, "", "", result))
	generic()
}

// applicantVerify: step 2 — OTP check + signed session cookie.
func (a *CommsAPI) applicantVerify(c *gin.Context) {
	var in struct {
		NationalCode string `json:"nationalCode"`
		PortalCode   string `json:"portalCode"`
		Otp          string `json:"otp"`
	}
	if !bindJSON(c, &in) {
		return
	}
	nc := comms.NormalizeNationalCode(in.NationalCode)
	portal := comms.NormalizePortalCode(in.PortalCode)
	code := comms.NormalizeOtp(in.Otp)
	if !comms.ValidNationalCodeShape(nc) || !comms.ValidPortalCodeShape(portal) ||
		!regexp.MustCompile(`^\d{6}$`).MatchString(code) {
		commsFail(c, http.StatusBadRequest, applicantInvalidMsg)
		return
	}
	if a.applicantRateLimited(c, "applicant-verify", nc, 12) {
		commsFail(c, http.StatusTooManyRequests, "تعداد تلاش‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.")
		return
	}
	secret, ok := a.applicantSecret()
	if !ok {
		commsFail(c, http.StatusInternalServerError, "پیکربندی پرتال داوطلب کامل نیست.")
		return
	}
	ctx := c.Request.Context()
	uniIDs := a.activeUniversityIDs(ctx)
	blind, err := pii.BlindIndex(nc, submissionNCContext)
	if err != nil || len(uniIDs) == 0 {
		commsFail(c, http.StatusBadRequest, applicantInvalidMsg)
		return
	}
	// Hyphen-insensitive portal-code match (see file header note).
	sub, err := scanApplicant(a.Pool.QueryRow(ctx, applicantSelect+`
		 where regexp_replace("portalCode", '[^A-Z0-9]', '', 'g') = $1
		   and "nationalCodeBlindIndex" = $2 and "universityId" = any($3) limit 1`,
		portal, blind, uniIDs))
	if err != nil {
		commsFail(c, http.StatusBadRequest, applicantInvalidMsg)
		return
	}
	var otpID int64
	var otpHash string
	if err := a.Pool.QueryRow(ctx, `
		select id, "otpHash" from verification_otps
		 where "targetId"=$1 and "targetType"=$2 and "isUsed"=0 and "expiresAt" > now()
		 order by id desc limit 1`, sub.ID, comms.ApplicantOtpTarget).Scan(&otpID, &otpHash); err != nil {
		commsFail(c, http.StatusBadRequest, applicantInvalidMsg)
		return
	}
	pepper, err := otp.Pepper(a.Production)
	if err != nil || !otp.Equal(otpHash, otp.Digest(pepper, code, fmt.Sprintf("applicant:%d", sub.ID))) {
		commsFail(c, http.StatusBadRequest, applicantInvalidMsg)
		return
	}
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ورود انجام نشد؛ دوباره تلاش کنید.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `update verification_otps set "isUsed"=1 where id=$1`, otpID); err != nil {
		commsFail(c, http.StatusInternalServerError, "ورود انجام نشد؛ دوباره تلاش کنید.")
		return
	}
	a.auditTx(ctx, tx, nil, "APPLICANT_ACCESS_VERIFIED", "applicant_submission", sub.ID,
		comms.ApplicantAuditDetails(sub.ID, sub.UniversityID, "ACCESS_VERIFIED", sub.Status, "", "", ""))
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ورود انجام نشد؛ دوباره تلاش کنید.")
		return
	}
	token := comms.BuildApplicantToken(comms.ApplicantSession{
		SubmissionID: sub.ID, UniversityID: sub.UniversityID,
		Exp: time.Now().Add(30 * time.Minute).UnixMilli(),
	}, secret)
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(comms.ApplicantCookieName, token, 1800, applicantCookiePath, "", a.Production, true)
	commsOK(c, nil)
}

func (a *CommsAPI) applicantLogout(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(comms.ApplicantCookieName, "", -1, applicantCookiePath, "", a.Production, true)
	commsOK(c, nil)
}

func snapFormStr(form map[string]any, k string) string {
	if v, ok := form[k]; ok && v != nil {
		if s, ok := v.(string); ok {
			return s
		}
		return fmt.Sprint(v)
	}
	return ""
}

func (a *CommsAPI) applicantSessionView(c *gin.Context) {
	_, sub := a.applicantSession(c)
	if sub == nil {
		commsFail(c, http.StatusUnauthorized, "نشست داوطلب معتبر نیست؛ دوباره وارد شوید.")
		return
	}
	expected := a.expectedFields(c.Request.Context(), *sub)
	form := sub.Form
	isForeign, _ := form["isForeignNational"].(bool)
	commsOK(c, gin.H{
		"maskedNationalCode": comms.MaskNationalCode(expected.NationalCode),
		"maskedMobile":       comms.MaskMobile(expected.Mobile),
		"fullName":           expected.FullName,
		"stage":              comms.StatusPublicStage(sub.Status),
		"reviewStatus":       comms.NormalizeReviewStatus(sub.ReviewStatus),
		"reviewStage":        comms.ReviewPublicStage(sub.ReviewStatus),
		"next":               comms.NextApplicantStep(sub.Completed, form),
		"completed":          sub.Completed,
		"isLocked":           !comms.CanEditApplicant(sub.Status),
		"trackingCode":       sub.TrackingCode,
		"form": gin.H{
			"address":                  snapFormStr(form, "address"),
			"postalCode":               snapFormStr(form, "postalCode"),
			"fatherName":               snapFormStr(form, "fatherName"),
			"motherName":               snapFormStr(form, "motherName"),
			"emergencyContactName":     snapFormStr(form, "emergencyContactName"),
			"emergencyContactPhone":    snapFormStr(form, "emergencyContactPhone"),
			"emergencyContactRelation": snapFormStr(form, "emergencyContactRelation"),
			"isForeignNational":        isForeign,
			"nationality":              snapFormStr(form, "nationality"),
			"passportNo":               snapFormStr(form, "passportNo"),
			"permitNo":                 snapFormStr(form, "permitNo"),
			"residenceCountry":         snapFormStr(form, "residenceCountry"),
		},
	})
}

func (a *CommsAPI) applicantSaveStep(c *gin.Context) {
	sess, sub := a.applicantSession(c)
	if sub == nil {
		commsFail(c, http.StatusUnauthorized, "نشست داوطلب معتبر نیست؛ دوباره وارد شوید.")
		return
	}
	var in struct {
		Step    string         `json:"step"`
		Payload map[string]any `json:"payload"`
	}
	if !bindJSON(c, &in) {
		return
	}
	step := strings.ToUpper(strings.TrimSpace(in.Step))
	valid := false
	for _, s := range comms.ApplicantSteps {
		if s == step {
			valid = true
		}
	}
	if !valid {
		commsFail(c, http.StatusBadRequest, "مرحلهٔ نامعتبر است.")
		return
	}
	if !comms.CanEditApplicant(sub.Status) {
		commsFail(c, http.StatusConflict, applicantLockedMsg)
		return
	}
	if in.Payload == nil {
		in.Payload = map[string]any{}
	}
	ctx := c.Request.Context()
	expected := a.expectedFields(ctx, *sub)
	// Locked fields are built server-side (Next saveApplicantStepAction):
	// the client never supplies national code / education ids / versions.
	switch step {
	case "IDENTITY":
		mobile := snapFormStr(in.Payload, "mobile")
		if strings.TrimSpace(mobile) == "" {
			mobile = expected.Mobile
		}
		in.Payload = map[string]any{
			"nationalCode": comms.NormalizeNationalCode(expected.NationalCode),
			"fullName":     expected.FullName,
			"mobile":       mobile,
		}
	case "EDUCATION":
		deref := func(p *int64) int64 {
			if p == nil {
				return 0
			}
			return *p
		}
		in.Payload = map[string]any{
			"majorId": deref(expected.MajorID), "entryYear": deref(expected.EntryYear),
			"degreeLevelId": deref(expected.DegreeLevelID),
		}
	case "CONFIRM":
		in.Payload["consentVersion"] = comms.ApplicantConsentVersion
		in.Payload["dpiaVersion"] = comms.ApplicantDpiaVersion
		in.Payload["privacyVersion"] = comms.ApplicantPrivacyVersion
	}
	if step == "FOREIGN" && !comms.IsForeignSnapshot(sub.Form) {
		commsFail(c, http.StatusBadRequest, "مرحلهٔ اطلاعات اتباع خارجی برای این پرونده کاربرد ندارد.")
		return
	}
	if errs := comms.ValidateApplicantStep(step, in.Payload, expected, sub.Form); len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	snapshot := comms.MergeApplicantSnapshot(sub.Form, step, in.Payload, expected)
	completed := []string{}
	seen := map[string]bool{}
	for _, s := range append(append([]string{}, sub.Completed...), step) {
		if !seen[s] {
			seen[s] = true
			completed = append(completed, s)
		}
	}
	formRaw, _ := json.Marshal(snapshot)
	completedRaw, _ := json.Marshal(completed)
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ مرحله انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var updatedID int64
	if step == "CONFIRM" {
		dpia := snapFormStr(snapshot, "dpiaVersion")
		if dpia == "" {
			dpia = comms.ApplicantDpiaVersion
		}
		err = tx.QueryRow(ctx, `
			update applicant_submissions
			   set "formJson"=$3::jsonb, "completedSteps"=$4::jsonb, "dpiaVersion"=$5,
			       "privacyConsentAt"=now(), "updatedAt"=now()
			 where id=$1 and "universityId"=$2 and status='DRAFT' returning id`,
			sub.ID, sess.UniversityID, string(formRaw), string(completedRaw), dpia).Scan(&updatedID)
	} else {
		err = tx.QueryRow(ctx, `
			update applicant_submissions
			   set "formJson"=$3::jsonb, "completedSteps"=$4::jsonb, "updatedAt"=now()
			 where id=$1 and "universityId"=$2 and status='DRAFT' returning id`,
			sub.ID, sess.UniversityID, string(formRaw), string(completedRaw)).Scan(&updatedID)
	}
	if err != nil {
		commsFail(c, http.StatusConflict, applicantLockedMsg)
		return
	}
	a.auditTx(ctx, tx, nil, "APPLICANT_STEP_SAVED", "applicant_submission", sub.ID,
		comms.ApplicantAuditDetails(sub.ID, sess.UniversityID, "STEP_SAVED", "DRAFT", step, "", ""))
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ مرحله انجام نشد.")
		return
	}
	commsOK(c, gin.H{"next": comms.NextApplicantStep(completed, snapshot)})
}

func (a *CommsAPI) applicantSubmit(c *gin.Context) {
	sess, sub := a.applicantSession(c)
	if sub == nil {
		commsFail(c, http.StatusUnauthorized, "نشست داوطلب معتبر نیست؛ دوباره وارد شوید.")
		return
	}
	if !comms.CanEditApplicant(sub.Status) {
		commsFail(c, http.StatusConflict, applicantLockedMsg)
		return
	}
	if errs := comms.CanSubmitApplicant(sub.Status, sub.Completed, sub.Form); len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	ctx := c.Request.Context()
	var uniCode *string
	_ = a.Pool.QueryRow(ctx, `select code from universities where id=$1`, sess.UniversityID).Scan(&uniCode)
	code := derefStr(uniCode)
	if code == "" {
		code = "AFQ"
	}
	entryYear := snapFormStr(sub.Form, "entryYear")
	if entryYear == "" {
		entryYear = "0"
	}
	var tracking string
	for attempt := 0; attempt < 5; attempt++ {
		candidate := comms.BuildTrackingCode(entryYear, code, randomHex(6)[:8])
		var dup int
		_ = a.Pool.QueryRow(ctx, `select count(*) from applicant_submissions where "trackingCode"=$1`, candidate).Scan(&dup)
		if dup == 0 {
			tracking = candidate
			break
		}
	}
	if tracking == "" {
		commsFail(c, http.StatusInternalServerError, "صدور کد رهگیری ناموفق بود. دوباره تلاش کنید.")
		return
	}
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت نهایی انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var updatedID int64
	if err := tx.QueryRow(ctx, `
		update applicant_submissions
		   set status='SUBMITTED', "reviewStatus"='PENDING_REVIEW', "trackingCode"=$3,
		       "submittedAt"=now(), "privacyConsentAt"=coalesce("privacyConsentAt", now()),
		       "updatedAt"=now()
		 where id=$1 and "universityId"=$2 and status='DRAFT' returning id`,
		sub.ID, sess.UniversityID, tracking).Scan(&updatedID); err != nil {
		commsFail(c, http.StatusConflict, applicantLockedMsg)
		return
	}
	a.auditTx(ctx, tx, nil, "APPLICANT_SUBMITTED", "applicant_submission", sub.ID,
		comms.ApplicantAuditDetails(sub.ID, sess.UniversityID, "SUBMITTED", "SUBMITTED", "", tracking, "PENDING_REVIEW"))
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت نهایی انجام نشد.")
		return
	}
	commsOK(c, gin.H{"trackingCode": tracking})
}

var faWeekdays = []string{"یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"}
var faMonths = []string{"فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"}

// jalaliFullDateTime mirrors Intl fa-IR full date + short time (Asia/Tehran).
func jalaliFullDateTime(t time.Time) string {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		loc = time.FixedZone("IRST", 3*3600+1800)
	}
	lt := t.In(loc)
	j := jalali.ToJalaliFromTime(lt)
	month := ""
	if j.M >= 1 && j.M <= 12 {
		month = faMonths[j.M-1]
	}
	s := fmt.Sprintf("%s %d %s %d ساعت %02d:%02d",
		faWeekdays[int(lt.Weekday())], j.D, month, j.Y, lt.Hour(), lt.Minute())
	return jalali.FaDigits(s)
}

func (a *CommsAPI) applicantReceipt(c *gin.Context) {
	sess, sub := a.applicantSession(c)
	if sub == nil {
		commsFail(c, http.StatusUnauthorized, "نشست داوطلب معتبر نیست؛ دوباره وارد شوید.")
		return
	}
	if sub.TrackingCode == nil || strings.TrimSpace(*sub.TrackingCode) == "" {
		commsFail(c, http.StatusNotFound, "رسید ثبت اطلاعات یافت نشد.")
		return
	}
	ctx := c.Request.Context()
	var uniTitle *string
	_ = a.Pool.QueryRow(ctx, `select title from universities where id=$1`, sess.UniversityID).Scan(&uniTitle)
	title := strings.TrimSpace(derefStr(uniTitle))
	if title == "" {
		title = "دانشگاه"
	}
	expected := a.expectedFields(ctx, *sub)
	done := map[string]bool{}
	for _, s := range sub.Completed {
		done[s] = true
	}
	applicable := map[string]bool{}
	for _, s := range comms.RequiredApplicantSteps(sub.Form) {
		applicable[s] = true
	}
	steps := []gin.H{}
	for _, s := range comms.ApplicantSteps {
		steps = append(steps, gin.H{"key": s, "done": done[s], "applicable": applicable[s]})
	}
	generatedAt := time.Now()
	if sub.SubmittedAt != nil {
		generatedAt = *sub.SubmittedAt
	}
	commsOK(c, gin.H{
		"meta": gin.H{
			"title":           "رسید ثبت اطلاعات داوطلب",
			"trackingCode":    *sub.TrackingCode,
			"universityTitle": title,
			"generatedAt":     generatedAt.UTC().Format("2006-01-02T15:04:05.000Z"),
			"jalali":          jalaliFullDateTime(generatedAt),
			"studentCode":     nil,
			"version":         comms.ApplicantPortalVersion,
		},
		"maskedNationalCode": comms.MaskNationalCode(expected.NationalCode),
		"maskedMobile":       comms.MaskMobile(expected.Mobile),
		"fullName":           expected.FullName,
		"stage":              comms.StatusPublicStage(sub.Status),
		"reviewStatus":       comms.NormalizeReviewStatus(sub.ReviewStatus),
		"reviewStage":        comms.ReviewPublicStage(sub.ReviewStatus),
		"steps":              steps,
	})
}

func (a *CommsAPI) applicantPrintForm(c *gin.Context) {
	sess, sub := a.applicantSession(c)
	if sub == nil {
		commsFail(c, http.StatusUnauthorized, "نشست داوطلب معتبر نیست؛ دوباره وارد شوید.")
		return
	}
	var in struct {
		Kind string `json:"kind"`
		Copy string `json:"copy"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if sub.TrackingCode == nil || strings.TrimSpace(*sub.TrackingCode) == "" {
		commsFail(c, http.StatusNotFound, "اطلاعات ثبت‌نام داوطلب یافت نشد.")
		return
	}
	ctx := c.Request.Context()
	expected := a.expectedFields(ctx, *sub)
	// Fall back to snapshot ids when staging values are missing (Next loader).
	majorID := expected.MajorID
	if majorID == nil {
		if v := snapFormStr(sub.Form, "majorId"); v != "" {
			var n int64
			if _, err := fmt.Sscan(v, &n); err == nil && n > 0 {
				majorID = &n
			}
		}
	}
	degreeID := expected.DegreeLevelID
	if degreeID == nil {
		if v := snapFormStr(sub.Form, "degreeLevelId"); v != "" {
			var n int64
			if _, err := fmt.Sscan(v, &n); err == nil && n > 0 {
				degreeID = &n
			}
		}
	}
	entryYear := ""
	if expected.EntryYear != nil {
		entryYear = fmt.Sprint(*expected.EntryYear)
	} else {
		entryYear = snapFormStr(sub.Form, "entryYear")
	}
	var majorName, degreeTitle *string
	if majorID != nil {
		_ = a.Pool.QueryRow(ctx, `select name from majors where id=$1`, *majorID).Scan(&majorName)
	}
	if degreeID != nil {
		_ = a.Pool.QueryRow(ctx, `select title from degree_level_configs where id=$1`, *degreeID).Scan(&degreeTitle)
	}
	fullName := expected.FullName
	if fullName == "" {
		fullName = snapFormStr(sub.Form, "fullName")
	}
	nc := expected.NationalCode
	if nc == "" {
		nc = snapFormStr(sub.Form, "nationalCode")
	}
	mobile := expected.Mobile
	if mobile == "" {
		mobile = snapFormStr(sub.Form, "mobile")
	}
	statusTitle := "در حال تکمیل"
	if sub.Status == "SUBMITTED" {
		statusTitle = "ثبت نهایی شده"
	}
	student := comms.PrintStudent{
		"fullName": fullName, "fatherName": "", "nationalCode": nc,
		"birthCertNo": "", "birthCertSeries": "", "mobile": mobile,
		"email": "", "address": "", "postalCode": "",
		"studentCode": *sub.TrackingCode, "major": derefStr(majorName),
		"degree": derefStr(degreeTitle), "entryYear": entryYear,
		"termTitle": "", "statusTitle": statusTitle,
	}
	kind := strings.ToUpper(strings.TrimSpace(in.Kind))
	if kind == "" {
		kind = "REGISTRATION"
	}
	copyKind := strings.ToUpper(strings.TrimSpace(in.Copy))
	kind, copyKind, errs := comms.ValidatePrintInput(kind, copyKind, student)
	if len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	now := time.Now()
	details, _ := json.Marshal(map[string]any{
		"universityId": sess.UniversityID, "kind": kind, "copy": copyKind,
		"studentId": nil, "version": comms.PrintFormVersion,
		"generatedAtIso":        now.UTC().Format("2006-01-02T15:04:05.000Z"),
		"applicantSubmissionId": sub.ID,
	})
	a.audit(ctx, nil, "PRINT_FORM_GENERATED", "applicant_print_form", sub.ID, string(details))
	rows := comms.BuildPrintRows(kind, copyKind, student)
	// Applicant page relabels the student-code row as the tracking code.
	for i := range rows {
		if rows[i].Key == "studentCode" {
			rows[i].Label = "کد رهگیری"
		}
	}
	commsOK(c, gin.H{
		"meta": comms.BuildPrintMeta(kind, copyKind, "", now, ""),
		"rows": rows,
	})
}

// ── Admin applicants review ─────────────────────────────────────────────────

var applicantAdminRoles = []string{"ADMIN", "EDU_EXPERT"}

func (a *CommsAPI) applicantsAdminList(c *gin.Context) {
	user := a.requireRoles(c, applicantAdminRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامشخص است.")
	if uni == nil {
		return
	}
	ctx := c.Request.Context()
	rows, err := a.Pool.Query(ctx, `
		select s.id, s."stagingId", s."portalCode", s."trackingCode", s."fullName",
		       s."nationalCodeEnc", s."mobileEnc", s."formJson"::text,
		       coalesce(s.status,'DRAFT'), coalesce(s."reviewStatus",'NOT_SUBMITTED'),
		       s."submittedAt", s."reviewedAt", s."reviewNote",
		       st."fullName", st."nationalCodeEnc", st."nationalCodeEnc", st."mobileEnc"
		  from applicant_submissions s
		  left join admissions_staging st
		    on st.id = s."stagingId" and st."universityId" = s."universityId"
		 where s."universityId" = $1
		 order by s.id desc limit 200`, *uni)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن پرونده‌های داوطلبان انجام نشد.")
		return
	}
	defer rows.Close()
	items := []map[string]any{}
	pending := 0
	for rows.Next() {
		var id int64
		var stagingID *int64
		var portal, tracking, fullName, ncEnc, mobileEnc, formRaw *string
		var status, reviewStatus string
		var submittedAt, reviewedAt *time.Time
		var reviewNote, stName, stNC, stNCEnc, stMobile *string
		if rows.Scan(&id, &stagingID, &portal, &tracking, &fullName, &ncEnc, &mobileEnc, &formRaw,
			&status, &reviewStatus, &submittedAt, &reviewedAt, &reviewNote,
			&stName, pii.ScanCode(&stNC), &stNCEnc, pii.ScanCode(&stMobile)) != nil {
			continue
		}
		form := map[string]any{}
		_ = json.Unmarshal([]byte(derefStr(formRaw)), &form)
		name := derefStr(stName)
		if name == "" {
			name = derefStr(fullName)
		}
		nc := safeDecrypt(ncEnc)
		if nc == "" {
			nc = safeDecrypt(stNCEnc)
		}
		if nc == "" {
			nc = derefStr(stNC)
		}
		mobile := safeDecrypt(mobileEnc)
		if mobile == "" {
			mobile = derefStr(stMobile)
		}
		review := comms.NormalizeReviewStatus(reviewStatus)
		if review == "PENDING_REVIEW" {
			pending++
		}
		items = append(items, map[string]any{
			"id": id, "stagingId": stagingID, "portalCode": derefStr(portal),
			"trackingCode": tracking, "maskedName": comms.MaskName(name),
			"maskedNationalCode": comms.MaskNationalCode(nc),
			"maskedMobile":       comms.MaskMobile(mobile),
			"status":             status, "stage": comms.StatusPublicStage(status),
			"reviewStatus": review, "reviewStage": comms.ReviewPublicStage(reviewStatus),
			"submittedAt": submittedAt, "reviewedAt": reviewedAt, "reviewNote": reviewNote,
			"fields": comms.MaskedReviewFields(name, nc, mobile, form),
		})
	}
	commsOK(c, gin.H{"items": items, "pendingCount": pending})
}

func (a *CommsAPI) applicantsAdminReview(c *gin.Context) {
	user := a.requireRoles(c, applicantAdminRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامشخص است.")
	if uni == nil {
		return
	}
	var in struct {
		ID       int64  `json:"id"`
		Decision string `json:"decision"`
		Note     string `json:"note"`
	}
	if !bindJSON(c, &in) {
		return
	}
	decision := strings.ToUpper(strings.TrimSpace(in.Decision))
	note := strings.TrimSpace(in.Note)
	if in.ID <= 0 || (decision != "APPROVED" && decision != "REJECTED") || len([]rune(note)) > 500 {
		commsFail(c, http.StatusBadRequest, "ورودی بازبینی نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت بازبینی انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var status, reviewStatus string
	if err := tx.QueryRow(ctx, `
		select coalesce(status,'DRAFT'), coalesce("reviewStatus",'NOT_SUBMITTED')
		  from applicant_submissions where id=$1 and "universityId"=$2`,
		in.ID, *uni).Scan(&status, &reviewStatus); err != nil {
		commsFail(c, http.StatusNotFound, "پروندهٔ داوطلب یافت نشد یا به دانشگاه دیگری تعلق دارد.")
		return
	}
	if status != "SUBMITTED" {
		commsFail(c, http.StatusConflict, "فقط پروندهٔ ثبت‌نهایی‌شده قابل بازبینی است.")
		return
	}
	if comms.NormalizeReviewStatus(reviewStatus) != "PENDING_REVIEW" {
		commsFail(c, http.StatusConflict, "این پرونده قبلاً بازبینی شده است.")
		return
	}
	var noteArg any
	if note != "" {
		noteArg = note
	}
	if _, err := tx.Exec(ctx, `
		update applicant_submissions
		   set "reviewStatus"=$3, "reviewedByUserId"=$4, "reviewedAt"=now(), "reviewNote"=$5, "updatedAt"=now()
		 where id=$1 and "universityId"=$2`, in.ID, *uni, decision, user.ID, noteArg); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت بازبینی انجام نشد.")
		return
	}
	action := "APPLICANT_REVIEW_APPROVED"
	if decision == "REJECTED" {
		action = "APPLICANT_REVIEW_REJECTED"
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), action, "applicant_submission", in.ID,
		comms.ApplicantAuditDetails(in.ID, *uni, "REVIEW_"+decision, status, "", "", decision))
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت بازبینی انجام نشد.")
		return
	}
	msg := "پروندهٔ داوطلب رد شد."
	if decision == "APPROVED" {
		msg = "پروندهٔ داوطلب تأیید شد و اکنون مجاز به صدور شمارهٔ دانشجویی است."
	}
	commsOK(c, gin.H{"message": msg})
}
