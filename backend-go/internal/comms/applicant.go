package comms

// Applicant portal pure rules — port of applicant-portal-core.ts (0172/0173)
// and print-forms-core.ts (applicant print forms).

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/fa"
)

const (
	ApplicantPortalVersion  = "1.1"
	ApplicantConsentVersion = "applicant-registration-v1"
	ApplicantDpiaVersion    = "applicant-dpia-v1"
	ApplicantPrivacyVersion = "applicant-privacy-v1"
	ApplicantOtpTarget      = "APPLICANT_PORTAL_LOGIN"
	ApplicantCookieName     = "afagh_applicant_session"
)

var ApplicantSteps = []string{"IDENTITY", "EDUCATION", "SUPPLEMENTARY", "FOREIGN", "CONFIRM"}

func digitsOnly(raw string) string {
	s := fa.ToEnDigits(raw)
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func truncRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

func normalizeText(raw string, max int) string {
	s := strings.NewReplacer("\u200c", "", "\u200f", "", "\u200e", "").Replace(raw)
	return truncRunes(collapseWS(s), max)
}

func cleanUpper(raw string, max int) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return truncRunes(b.String(), max)
}

func NormalizeNationalCode(raw string) string { return truncRunes(digitsOnly(raw), 10) }
func NormalizeMobile(raw string) string       { return truncRunes(digitsOnly(raw), 11) }
func ValidNationalCodeShape(c string) bool    { return regexp.MustCompile(`^\d{10}$`).MatchString(c) }
func NormalizePortalCode(raw string) string   { return cleanUpper(raw, 20) }
func ValidPortalCodeShape(c string) bool {
	return regexp.MustCompile(`^[A-Z0-9]{8,20}$`).MatchString(c)
}
func NormalizeOtp(raw string) string { return truncRunes(fa.ToEnDigits(raw), 6) }

func BuildPortalCode(random string) string {
	clean := cleanUpper(random, 10)
	for len(clean) < 10 {
		clean += "0"
	}
	return "AP-" + clean
}

func BuildTrackingCode(entryYear, universityCode, random string) string {
	year := truncRunes(digitsOnly(entryYear), 4)
	for len(year) < 4 {
		year = "0" + year
	}
	uni := cleanUpper(universityCode, 6)
	for len(uni) < 3 {
		uni += "X"
	}
	rnd := cleanUpper(random, 8)
	for len(rnd) < 8 {
		rnd += "0"
	}
	return fmt.Sprintf("APF-%s-%s-%s", year, uni, rnd)
}

func CanEditApplicant(status string) bool {
	return strings.ToUpper(normalizeText(status, 20)) == "DRAFT"
}

func NormalizeReviewStatus(raw string) string {
	k := strings.ToUpper(normalizeText(raw, 30))
	switch k {
	case "NOT_SUBMITTED", "PENDING_REVIEW", "APPROVED", "REJECTED":
		return k
	}
	return "NOT_SUBMITTED"
}

func IsForeignSnapshot(snap map[string]any) bool {
	v, _ := snap["isForeignNational"].(bool)
	return v
}

func RequiredApplicantSteps(snap map[string]any) []string {
	if IsForeignSnapshot(snap) {
		return ApplicantSteps
	}
	out := []string{}
	for _, s := range ApplicantSteps {
		if s != "FOREIGN" {
			out = append(out, s)
		}
	}
	return out
}

func NextApplicantStep(completed []string, snap map[string]any) string {
	done := map[string]bool{}
	for _, s := range completed {
		done[strings.ToUpper(normalizeText(s, 20))] = true
	}
	for _, s := range RequiredApplicantSteps(snap) {
		if !done[s] {
			return s
		}
	}
	return ""
}

type PublicStage struct {
	Label       string `json:"label"`
	Description string `json:"description"`
	Step        int    `json:"step,omitempty"`
	TotalSteps  int    `json:"totalSteps,omitempty"`
	CanAssign   bool   `json:"canAssignStudentNumber"`
}

func ReviewPublicStage(reviewStatus string) PublicStage {
	switch NormalizeReviewStatus(reviewStatus) {
	case "PENDING_REVIEW":
		return PublicStage{Label: "در انتظار تأیید آموزش", Description: "اطلاعات ثبت نهایی شده و در صف بازبینی آموزش است؛ شمارهٔ دانشجویی تنها پس از تأیید آموزش صادر می‌شود."}
	case "APPROVED":
		return PublicStage{Label: "تأییدشده توسط آموزش", Description: "بازبینی آموزش انجام شده و پرونده آمادهٔ صدور شمارهٔ دانشجویی است.", CanAssign: true}
	case "REJECTED":
		return PublicStage{Label: "ردشده در بازبینی آموزش", Description: "درخواست در بازبینی آموزش رد شده است؛ برای پیگیری با آموزش تماس بگیرید."}
	default:
		return PublicStage{Label: "پیش از ثبت نهایی", Description: "پرونده هنوز ثبت نهایی نشده است."}
	}
}

func StatusPublicStage(status string) PublicStage {
	if strings.ToUpper(normalizeText(status, 20)) == "SUBMITTED" {
		return PublicStage{Label: "ثبت نهایی شده", Step: 5, TotalSteps: 5, Description: "اطلاعات قفل شده و کد رهگیری صادر شده است."}
	}
	return PublicStage{Label: "در حال تکمیل", Step: 1, TotalSteps: 5, Description: "فرمها قابل ویرایشاند و هنوز کد رهگیری صادر نشده است."}
}

// ExpectedFields are the locked Sanjesh values for IDENTITY/EDUCATION steps.
type ExpectedFields struct {
	NationalCode  string
	FullName      string
	Mobile        string
	MajorID       *int64
	EntryYear     *int64
	DegreeLevelID *int64
}

func snapStr(m map[string]any, k string) string {
	if v, ok := m[k]; ok && v != nil {
		if s, ok := v.(string); ok {
			return s
		}
		return fmt.Sprint(v)
	}
	return ""
}

func snapBool(m map[string]any, k string) bool {
	v, _ := m[k].(bool)
	return v
}

func asPositiveInt(raw any) *int64 {
	if raw == nil {
		return nil
	}
	s := fa.ToEnDigits(fmt.Sprint(raw))
	// JSON numbers arrive as float64 ("123" via %v may be "123"); trim ".0".
	s = strings.TrimSuffix(s, ".0")
	if !regexp.MustCompile(`^\d{1,6}$`).MatchString(s) {
		return nil
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n <= 0 {
		return nil
	}
	return &n
}

var mobileRe = regexp.MustCompile(`^09\d{9}$`)

// ValidateApplicantStep mirrors validateApplicantStep.
func ValidateApplicantStep(step string, payload map[string]any, expected ExpectedFields, snapshot map[string]any) []string {
	var errs []string
	switch step {
	case "IDENTITY":
		nc := NormalizeNationalCode(snapStr(payload, "nationalCode"))
		expNc := NormalizeNationalCode(expected.NationalCode)
		if !ValidNationalCodeShape(nc) {
			errs = append(errs, "کد ملی باید ۱۰ رقم باشد.")
		}
		if expNc != "" && nc != expNc {
			errs = append(errs, "کد ملی با اطلاعات سنجش مطابقت ندارد.")
		}
		fullName := normalizeText(snapStr(payload, "fullName"), 150)
		expName := normalizeText(expected.FullName, 150)
		if runeLen(fullName) < 3 {
			errs = append(errs, "نام و نام خانوادگی را کامل وارد کنید.")
		}
		if expName != "" && fullName != expName {
			errs = append(errs, "نام و نام خانوادگی با اطلاعات سنجش مطابقت ندارد.")
		}
		mobile := NormalizeMobile(snapStr(payload, "mobile"))
		expMobile := NormalizeMobile(expected.Mobile)
		if !mobileRe.MatchString(mobile) {
			errs = append(errs, "شمارهٔ موبایل معتبر نیست.")
		}
		if expMobile != "" && mobile != expMobile {
			errs = append(errs, "شمارهٔ موبایل با اطلاعات سنجش مطابقت ندارد.")
		}
	case "EDUCATION":
		fields := []struct {
			name string
			want *int64
		}{{"majorId", expected.MajorID}, {"entryYear", expected.EntryYear}, {"degreeLevelId", expected.DegreeLevelID}}
		for _, f := range fields {
			got := asPositiveInt(payload[f.name])
			if f.want == nil {
				errs = append(errs, fmt.Sprintf("اطلاعات %s در پروندهٔ سنجش موجود نیست.", f.name))
			} else if got == nil || *got != *f.want {
				errs = append(errs, fmt.Sprintf("اطلاعات %s قابل تغییر توسط داوطلب نیست.", f.name))
			}
		}
	case "SUPPLEMENTARY":
		if runeLen(normalizeText(snapStr(payload, "address"), 300)) < 5 {
			errs = append(errs, "نشانی محل سکونت را کامل وارد کنید.")
		}
		if !regexp.MustCompile(`^\d{10}$`).MatchString(digitsOnly(snapStr(payload, "postalCode"))) {
			errs = append(errs, "کد پستی باید ۱۰ رقم باشد.")
		}
		if runeLen(normalizeText(snapStr(payload, "fatherName"), 100)) < 2 {
			errs = append(errs, "نام پدر را وارد کنید.")
		}
		if runeLen(normalizeText(snapStr(payload, "motherName"), 100)) < 2 {
			errs = append(errs, "نام مادر را وارد کنید.")
		}
		if runeLen(normalizeText(snapStr(payload, "emergencyContactName"), 100)) < 2 {
			errs = append(errs, "نام تماس اضطراری را وارد کنید.")
		}
		if !mobileRe.MatchString(NormalizeMobile(snapStr(payload, "emergencyContactPhone"))) {
			errs = append(errs, "شمارهٔ موبایل تماس اضطراری معتبر نیست.")
		}
	case "FOREIGN":
		if !IsForeignSnapshot(snapshot) {
			return nil
		}
		if runeLen(normalizeText(snapStr(payload, "nationality"), 60)) < 2 {
			errs = append(errs, "تابعیت را وارد کنید.")
		}
		if len(cleanUpper(snapStr(payload, "passportNo"), 30)) < 5 {
			errs = append(errs, "شمارهٔ پاسپورت معتبر نیست.")
		}
		if len(cleanUpper(snapStr(payload, "permitNo"), 30)) < 3 {
			errs = append(errs, "شمارهٔ مجوز اقامت/تحصیل معتبر نیست.")
		}
		if runeLen(normalizeText(snapStr(payload, "residenceCountry"), 60)) < 2 {
			errs = append(errs, "کشور محل اقامت را وارد کنید.")
		}
	case "CONFIRM":
		if !snapBool(payload, "accepted") {
			errs = append(errs, "تأیید صحت اطلاعات الزامی است.")
		}
		if !snapBool(payload, "ackLock") {
			errs = append(errs, "باید قفل شدن اطلاعات پس از ثبت نهایی را بپذیرید.")
		}
		if normalizeText(snapStr(payload, "consentVersion"), 80) != ApplicantConsentVersion {
			errs = append(errs, "نسخهٔ رضایت نامعتبر است.")
		}
		if !snapBool(payload, "dpiaAccepted") {
			errs = append(errs, "مطالعه و پذیرش ارزیابی اثر حفاظت داده (DPIA) الزامی است.")
		}
		if !snapBool(payload, "privacyAccepted") {
			errs = append(errs, "پذیرش سیاست حفظ حریم خصوصی الزامی است.")
		}
		if normalizeText(snapStr(payload, "dpiaVersion"), 60) != ApplicantDpiaVersion {
			errs = append(errs, "نسخهٔ DPIA نامعتبر است.")
		}
		if normalizeText(snapStr(payload, "privacyVersion"), 60) != ApplicantPrivacyVersion {
			errs = append(errs, "نسخهٔ سیاست حریم خصوصی نامعتبر است.")
		}
	default:
		errs = append(errs, "مرحلۀ نامعتبر است.")
	}
	return errs
}

// MergeApplicantSnapshot mirrors mergeApplicantSnapshot (allow-listed fields).
func MergeApplicantSnapshot(snapshot map[string]any, step string, payload map[string]any, expected ExpectedFields) map[string]any {
	next := map[string]any{}
	for k, v := range snapshot {
		next[k] = v
	}
	switch step {
	case "IDENTITY":
		nc := snapStr(payload, "nationalCode")
		if nc == "" {
			nc = expected.NationalCode
		}
		name := snapStr(payload, "fullName")
		if name == "" {
			name = expected.FullName
		}
		mobile := snapStr(payload, "mobile")
		if mobile == "" {
			mobile = expected.Mobile
		}
		next["nationalCode"] = NormalizeNationalCode(nc)
		next["fullName"] = normalizeText(name, 150)
		next["mobile"] = NormalizeMobile(mobile)
	case "EDUCATION":
		put := func(k string, want *int64) {
			v := asPositiveInt(payload[k])
			if v == nil {
				v = want
			}
			if v == nil {
				next[k] = nil
			} else {
				next[k] = *v
			}
		}
		put("majorId", expected.MajorID)
		put("entryYear", expected.EntryYear)
		put("degreeLevelId", expected.DegreeLevelID)
	case "SUPPLEMENTARY":
		next["address"] = normalizeText(snapStr(payload, "address"), 300)
		next["postalCode"] = truncRunes(digitsOnly(snapStr(payload, "postalCode")), 10)
		next["fatherName"] = normalizeText(snapStr(payload, "fatherName"), 100)
		next["motherName"] = normalizeText(snapStr(payload, "motherName"), 100)
		next["emergencyContactName"] = normalizeText(snapStr(payload, "emergencyContactName"), 100)
		next["emergencyContactPhone"] = NormalizeMobile(snapStr(payload, "emergencyContactPhone"))
		next["emergencyContactRelation"] = normalizeText(snapStr(payload, "emergencyContactRelation"), 50)
		next["isForeignNational"] = snapBool(payload, "isForeignNational")
	case "FOREIGN":
		if IsForeignSnapshot(next) {
			next["nationality"] = normalizeText(snapStr(payload, "nationality"), 60)
			next["passportNo"] = cleanUpper(snapStr(payload, "passportNo"), 30)
			next["permitNo"] = cleanUpper(snapStr(payload, "permitNo"), 30)
			next["residenceCountry"] = normalizeText(snapStr(payload, "residenceCountry"), 60)
		}
	case "CONFIRM":
		next["accepted"] = snapBool(payload, "accepted")
		next["ackLock"] = snapBool(payload, "ackLock")
		next["consentVersion"] = normalizeText(snapStr(payload, "consentVersion"), 80)
		next["dpiaAccepted"] = snapBool(payload, "dpiaAccepted")
		next["privacyAccepted"] = snapBool(payload, "privacyAccepted")
		next["dpiaVersion"] = normalizeText(snapStr(payload, "dpiaVersion"), 60)
		next["privacyVersion"] = normalizeText(snapStr(payload, "privacyVersion"), 60)
	}
	return next
}

// CanSubmitApplicant mirrors canSubmitApplicant.
func CanSubmitApplicant(status string, completed []string, snap map[string]any) []string {
	var errs []string
	if !CanEditApplicant(status) {
		errs = append(errs, "اطلاعات قبلاً ثبت نهایی شده و قفل است.")
	}
	if NextApplicantStep(completed, snap) != "" {
		errs = append(errs, "همۀ مراحل فرم باید تکمیل شوند.")
	}
	if !snapBool(snap, "accepted") || !snapBool(snap, "ackLock") {
		errs = append(errs, "تأیید نهایی و پذیرش قفل اطلاعات الزامی است.")
	}
	if normalizeText(snapStr(snap, "consentVersion"), 80) != ApplicantConsentVersion {
		errs = append(errs, "نسخۀ رضایت معتبر نیست.")
	}
	if !snapBool(snap, "dpiaAccepted") || normalizeText(snapStr(snap, "dpiaVersion"), 60) != ApplicantDpiaVersion {
		errs = append(errs, "پذیرش DPIA با نسخهٔ معتبر الزامی است.")
	}
	if !snapBool(snap, "privacyAccepted") || normalizeText(snapStr(snap, "privacyVersion"), 60) != ApplicantPrivacyVersion {
		errs = append(errs, "پذیرش سیاست حریم خصوصی با نسخهٔ معتبر الزامی است.")
	}
	return errs
}

func MaskNationalCode(raw string) string {
	nc := NormalizeNationalCode(raw)
	if !ValidNationalCodeShape(nc) {
		return "—"
	}
	return nc[:3] + "****" + nc[len(nc)-2:]
}

func MaskMobile(raw string) string {
	m := NormalizeMobile(raw)
	if !mobileRe.MatchString(m) {
		return "—"
	}
	return m[:4] + "****" + m[len(m)-3:]
}

func MaskName(raw string) string {
	name := normalizeText(raw, 150)
	if name == "" {
		return "—"
	}
	parts := strings.Split(name, " ")
	for i, w := range parts {
		r := []rune(w)
		if len(r) <= 1 {
			parts[i] = "***"
		} else {
			parts[i] = string(r[0]) + "***"
		}
	}
	return strings.Join(parts, " ")
}

func MaskSensitiveText(raw string) string {
	text := normalizeText(raw, 300)
	if text == "" {
		return "—"
	}
	r := []rune(text)
	if len(r) <= 2 {
		return "***"
	}
	return string(r[:2]) + "****"
}

type MaskedField struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Value string `json:"value"`
}

// MaskedReviewFields mirrors buildApplicantMaskedReviewFields.
func MaskedReviewFields(fullName, nationalCode, mobile string, form map[string]any) []MaskedField {
	if form == nil {
		form = map[string]any{}
	}
	pick := func(v, k string) string {
		if v != "" {
			return v
		}
		return snapStr(form, k)
	}
	fields := []MaskedField{
		{"fullName", "نام و نام خانوادگی", MaskName(pick(fullName, "fullName"))},
		{"nationalCode", "کد ملی", MaskNationalCode(pick(nationalCode, "nationalCode"))},
		{"mobile", "موبایل", MaskMobile(pick(mobile, "mobile"))},
	}
	push := func(key, label string, masker func(string) string) {
		v := snapStr(form, key)
		if strings.TrimSpace(v) == "" {
			return
		}
		fields = append(fields, MaskedField{key, label, masker(v)})
	}
	push("address", "نشانی", MaskSensitiveText)
	push("postalCode", "کد پستی", MaskSensitiveText)
	push("fatherName", "نام پدر", MaskSensitiveText)
	push("motherName", "نام مادر", MaskSensitiveText)
	push("emergencyContactName", "نام تماس اضطراری", MaskSensitiveText)
	push("emergencyContactPhone", "موبایل تماس اضطراری", MaskMobile)
	push("emergencyContactRelation", "نسبت تماس اضطراری", MaskSensitiveText)
	if v, ok := form["isForeignNational"].(bool); ok {
		val := "خیر"
		if v {
			val = "بله"
		}
		fields = append(fields, MaskedField{"isForeignNational", "تابعیت غیرایرانی", val})
	}
	if IsForeignSnapshot(form) {
		push("nationality", "تابعیت", MaskSensitiveText)
		push("passportNo", "شمارهٔ پاسپورت", MaskSensitiveText)
		push("permitNo", "شمارهٔ مجوز اقامت/تحصیل", MaskSensitiveText)
		push("residenceCountry", "کشور محل اقامت", MaskSensitiveText)
	}
	return fields
}

// ApplicantAuditDetails mirrors buildApplicantAuditDetails (no PII).
func ApplicantAuditDetails(submissionID, universityID int64, action, status, step, trackingCode, result string) string {
	safe := func(v int64) any {
		if v > 0 {
			return v
		}
		return nil
	}
	orNil := func(s string) any {
		if s == "" {
			return nil
		}
		return s
	}
	raw, _ := json.Marshal(map[string]any{
		"module": "applicant-portal", "version": ApplicantPortalVersion,
		"action":       orNil(normalizeText(action, 60)),
		"submissionId": safe(submissionID), "universityId": safe(universityID),
		"status":       orNil(strings.ToUpper(normalizeText(status, 20))),
		"step":         orNil(strings.ToUpper(normalizeText(step, 20))),
		"trackingCode": orNil(strings.ToUpper(normalizeText(trackingCode, 30))),
		"result":       orNil(strings.ToUpper(normalizeText(result, 20))),
	})
	if normalizeText(action, 60) == "" {
		raw, _ = json.Marshal(map[string]any{"module": "applicant-portal", "version": ApplicantPortalVersion, "action": "UNKNOWN"})
	}
	return string(raw)
}

// ── Applicant session token (HMAC, same wire format as Next) ────────────────

type ApplicantSession struct {
	SubmissionID int64 `json:"submissionId"`
	UniversityID int64 `json:"universityId"`
	Exp          int64 `json:"exp"` // unix millis
}

func signToken(body, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(body))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func BuildApplicantToken(p ApplicantSession, secret string) string {
	raw, _ := json.Marshal(p)
	body := base64.RawURLEncoding.EncodeToString(raw)
	return body + "." + signToken(body, secret)
}

func VerifyApplicantToken(token, secret string, now time.Time) (ApplicantSession, bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return ApplicantSession{}, false
	}
	if !hmac.Equal([]byte(parts[1]), []byte(signToken(parts[0], secret))) {
		return ApplicantSession{}, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return ApplicantSession{}, false
	}
	var p ApplicantSession
	if json.Unmarshal(raw, &p) != nil {
		return ApplicantSession{}, false
	}
	if p.SubmissionID <= 0 || p.UniversityID <= 0 || p.Exp <= now.UnixMilli() {
		return ApplicantSession{}, false
	}
	return p, true
}
