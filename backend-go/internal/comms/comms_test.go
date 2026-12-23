package comms

import (
	"strings"
	"testing"
	"time"
)

func TestAnnouncementValidationAndVisibility(t *testing.T) {
	v, errs := ValidateAnnouncement(AnnouncementInput{
		Title: "حذف و اضافه", Body: "متن", Audience: "STUDENT",
		StartsAt: "2026-01-01T00:00:00Z", EndsAt: "2026-01-10T00:00:00Z",
	})
	if len(errs) != 0 || v.Audience != "STUDENT" || v.IsActive != 1 {
		t.Fatalf("valid announcement rejected: %v %+v", errs, v)
	}
	if _, errs := ValidateAnnouncement(AnnouncementInput{StartsAt: "x"}); len(errs) < 3 {
		t.Fatalf("expected multiple errors, got %v", errs)
	}
	now := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	if !IsAnnouncementVisible(1, "ALL", &v.StartsAt, &v.EndsAt, "PROFESSOR", now) {
		t.Fatal("ALL announcement should be visible to professor")
	}
	if IsAnnouncementVisible(1, "STUDENT", &v.StartsAt, &v.EndsAt, "PROFESSOR", now) {
		t.Fatal("STUDENT announcement leaked to professor")
	}
	if IsAnnouncementVisible(0, "ALL", &v.StartsAt, &v.EndsAt, "STUDENT", now) {
		t.Fatal("inactive announcement visible")
	}
}

func TestMessageValidationAndStatus(t *testing.T) {
	if _, errs := ValidateMessage(MessageInput{Title: "t", Body: "b", Audience: "USER"}); len(errs) != 1 {
		t.Fatalf("USER without target must fail: %v", errs)
	}
	if got := DeriveMessageStatus(0, 0); got.Status != "EMPTY" {
		t.Fatalf("empty status: %+v", got)
	}
	if got := DeriveMessageStatus(4, 1); got.Status != "PARTIALLY_READ" || got.ReadPercent != 25 || got.Unread != 3 {
		t.Fatalf("partial status: %+v", got)
	}
	if got := DeriveMessageStatus(2, 5); got.Status != "ALL_READ" || got.Read != 2 {
		t.Fatalf("clamp read: %+v", got)
	}
}

func TestPollRules(t *testing.T) {
	v, errs := ValidatePoll(PollInput{
		Title: "انتخابات", Options: []string{"الف", "ب", "الف"},
		StartsAt: "2026-01-01T00:00:00Z", EndsAt: "2026-01-02T00:00:00Z",
	})
	if len(errs) == 0 || v.Title != "" {
		t.Fatalf("duplicate option must fail: %v", errs)
	}
	v, errs = ValidatePoll(PollInput{
		Title: "انتخابات", Options: []string{"الف", "ب"}, MaxChoices: 2,
		StartsAt: "2026-01-01T00:00:00Z", EndsAt: "2026-01-02T00:00:00Z",
	})
	if len(errs) != 0 || v.Audience != "STUDENT" || v.ShowResults != "AFTER_CLOSE" {
		t.Fatalf("valid poll rejected: %v %+v", errs, v)
	}
	if CanTransitionPoll("OPEN", "DRAFT") || !CanTransitionPoll("DRAFT", "OPEN") || !CanTransitionPoll("CLOSED", "OPEN") {
		t.Fatal("poll transitions wrong")
	}
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	if msg := EvaluateVote("OPEN", "STUDENT", 1, &v.StartsAt, &v.EndsAt, []string{"PROFESSOR"}, now, []int64{1}, []int64{1, 2}, 0); msg == "" {
		t.Fatal("professor must not vote in student poll")
	}
	if msg := EvaluateVote("OPEN", "STUDENT", 1, &v.StartsAt, &v.EndsAt, []string{"STUDENT"}, now, []int64{1, 2}, []int64{1, 2}, 0); !strings.Contains(msg, "حداکثر") {
		t.Fatalf("max choices denial: %q", msg)
	}
	if msg := EvaluateVote("OPEN", "ALL", 2, &v.StartsAt, &v.EndsAt, []string{"STUDENT"}, now, []int64{1, 1}, []int64{1, 2}, 0); msg != "" {
		t.Fatalf("valid vote denied: %q", msg)
	}
	if CanViewPollResults("OPEN", "NEVER", &v.EndsAt, now.Add(48*time.Hour)) {
		t.Fatal("NEVER results visible")
	}
	if !CanViewPollResults("CLOSED", "AFTER_CLOSE", &v.EndsAt, now) {
		t.Fatal("closed poll results hidden")
	}
}

func TestOrgPostAndAssignment(t *testing.T) {
	if _, _, errs := ValidateOrgPost(OrgPostInput{Code: "bad code!", Title: "x"}); len(errs) != 1 {
		t.Fatalf("bad code: %v", errs)
	}
	in, active, errs := ValidateOrgPost(OrgPostInput{Code: " dep_head ", Title: "مدیر گروه"})
	if len(errs) != 0 || in.Code != "DEP_HEAD" || active != 1 {
		t.Fatalf("org post: %v %+v", errs, in)
	}
	now := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	end := now.Add(time.Hour)
	if !IsAssignmentActiveAt(1, now.Add(-time.Hour), &end, now) {
		t.Fatal("active assignment not active")
	}
	if IsAssignmentActiveAt(1, now.Add(-2*time.Hour), &now, now) {
		t.Fatal("assignment active at exclusive end")
	}
}

func TestTermWindowGateAndOverlap(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	w := TermWindow{ID: 1, Kind: "ENROLL", Audience: "STUDENT",
		StartsAt: now.Add(-time.Hour), EndsAt: now.Add(time.Hour), IsActive: 1}
	if got := EvaluateTermWindowGate(nil, "ENROLL", "STUDENT", now); !got.Open || got.Reason != "NO_WINDOW" {
		t.Fatalf("no window must be open: %+v", got)
	}
	if got := EvaluateTermWindowGate([]TermWindow{w}, "ENROLL", "STUDENT", now); !got.Open || got.Reason != "OPEN" {
		t.Fatalf("open window: %+v", got)
	}
	if got := EvaluateTermWindowGate([]TermWindow{w}, "ENROLL", "STAFF", now); !got.Open || got.Reason != "NO_WINDOW" {
		t.Fatalf("staff not covered by student window: %+v", got)
	}
	closed := EvaluateTermWindowGate([]TermWindow{w}, "ENROLL", "STUDENT", now.Add(2*time.Hour))
	if closed.Open || closed.Reason != "CLOSED" || !strings.Contains(closed.Message, "بسته است") {
		t.Fatalf("closed window: %+v", closed)
	}
	cand := TermWindow{Kind: "ENROLL", Audience: "ALL", StartsAt: now, EndsAt: now.Add(2 * time.Hour), IsActive: 1}
	if TermWindowOverlapError([]TermWindow{w}, cand, 0) == "" {
		t.Fatal("overlap not detected")
	}
	if TermWindowOverlapError([]TermWindow{w}, cand, 1) != "" {
		t.Fatal("ignoreId not honoured")
	}
}

func TestSupervisorAndWelfareTransitions(t *testing.T) {
	if !CanTransitionSupervisor("SUBMITTED", "APPROVED") || CanTransitionSupervisor("APPROVED", "REJECTED") {
		t.Fatal("supervisor transitions wrong")
	}
	if _, err := ValidateSupervisorComment("", "REJECTED"); err == "" {
		t.Fatal("rejected without comment accepted")
	}
	if v, err := ValidateSupervisorComment(" ok ", "APPROVED"); err != "" || v == nil || *v != "ok" {
		t.Fatalf("comment: %v %v", v, err)
	}
	if _, _, _, err := ValidateWelfareInput("LOAN", " وام ", ""); err != "" {
		t.Fatalf("welfare input: %q", err)
	}
	if _, _, err := ValidateWelfareDecision("SUBMITTED", "DONE", "x"); err == "" {
		t.Fatal("SUBMITTED->DONE accepted")
	}
	if _, _, err := ValidateWelfareDecision("UNDER_REVIEW", "ACCEPTED", ""); err == "" {
		t.Fatal("accept without comment accepted")
	}
	if _, closeNow, err := ValidateWelfareDecision("ACCEPTED", "DONE", ""); err != "" || !closeNow {
		t.Fatalf("done decision: %v %q", closeNow, err)
	}
}

func TestRequestPolicyValidationAndExtract(t *testing.T) {
	bad := 0
	if _, errs := ValidateRequestPolicy(RequestPolicyInput{MaxUnits: &bad}); len(errs) != 1 {
		t.Fatalf("zero maxUnits: %v", errs)
	}
	code := "bad-code"
	if _, errs := ValidateRequestPolicy(RequestPolicyInput{PrereqProcessCode: &code}); len(errs) != 1 {
		t.Fatalf("bad prereq code: %v", errs)
	}
	units := ExtractRequestedUnits(map[string]any{"units": "۱۲"})
	if units == nil || *units != 12 {
		t.Fatalf("extract units: %v", units)
	}
	n := ExtractMessageLength(map[string]any{"note": "سلام"})
	if n == nil || *n != 4 {
		t.Fatalf("extract message length: %v", n)
	}
}

func TestApplicantFlow(t *testing.T) {
	if NormalizeNationalCode("۱۲۳۴۵۶۷۸۹۰") != "1234567890" {
		t.Fatal("national code normalize")
	}
	if got := BuildPortalCode("ab12cd34ef99"); got != "AP-AB12CD34EF" {
		t.Fatalf("portal code %q", got)
	}
	if got := BuildTrackingCode("1404", "afq", "ab12cd34"); got != "APF-1404-AFQ-AB12CD34" {
		t.Fatalf("tracking code %q", got)
	}
	exp := ExpectedFields{NationalCode: "1234567890", FullName: "علی رضایی", Mobile: "09123456789"}
	if errs := ValidateApplicantStep("IDENTITY", map[string]any{
		"nationalCode": "1234567890", "fullName": "علی رضایی", "mobile": "09123456789",
	}, exp, nil); len(errs) != 0 {
		t.Fatalf("identity step: %v", errs)
	}
	snap := MergeApplicantSnapshot(map[string]any{}, "SUPPLEMENTARY", map[string]any{
		"address": "تهران خیابان آزادی", "postalCode": "1234567890", "fatherName": "رضا",
		"motherName": "مریم", "emergencyContactName": "سارا", "emergencyContactPhone": "09120000000",
		"isForeignNational": false,
	}, exp)
	if NextApplicantStep([]string{"IDENTITY", "EDUCATION"}, snap) != "SUPPLEMENTARY" {
		t.Fatal("next step wrong")
	}
	confirm := map[string]any{"accepted": true, "ackLock": true, "consentVersion": ApplicantConsentVersion,
		"dpiaAccepted": true, "privacyAccepted": true, "dpiaVersion": ApplicantDpiaVersion, "privacyVersion": ApplicantPrivacyVersion}
	snap = MergeApplicantSnapshot(snap, "CONFIRM", confirm, exp)
	done := []string{"IDENTITY", "EDUCATION", "SUPPLEMENTARY", "CONFIRM"}
	if errs := CanSubmitApplicant("DRAFT", done, snap); len(errs) != 0 {
		t.Fatalf("can submit: %v", errs)
	}
	if errs := CanSubmitApplicant("SUBMITTED", done, snap); len(errs) == 0 {
		t.Fatal("submitted must be locked")
	}
	if MaskNationalCode("1234567890") != "123****90" || MaskMobile("09123456789") != "0912****789" {
		t.Fatal("masks wrong")
	}
	now := time.Now()
	tok := BuildApplicantToken(ApplicantSession{SubmissionID: 7, UniversityID: 3, Exp: now.Add(time.Minute).UnixMilli()}, "s3cret")
	p, ok := VerifyApplicantToken(tok, "s3cret", now)
	if !ok || p.SubmissionID != 7 {
		t.Fatalf("token verify: %+v %v", p, ok)
	}
	if _, ok := VerifyApplicantToken(tok, "wrong", now); ok {
		t.Fatal("token verified with wrong secret")
	}
	if _, ok := VerifyApplicantToken(tok, "s3cret", now.Add(2*time.Minute)); ok {
		t.Fatal("expired token verified")
	}
}

func TestDocumentQuality(t *testing.T) {
	// Tiny file => FAIL (size) regardless of type.
	if got := AnalyzeDocumentQuality([]byte("%PDF-1.4 tiny"), "application/pdf", nil); got.Status != "FAIL" {
		t.Fatalf("tiny pdf: %+v", got)
	}
	// PNG header 1000x800, 100KB => PASS.
	buf := make([]byte, 100*1024)
	copy(buf[1:4], "PNG")
	buf[18], buf[19] = 0x03, 0xe8 // width 1000
	buf[22], buf[23] = 0x03, 0x20 // height 800
	if got := AnalyzeDocumentQuality(buf, "image/png", nil); got.Status != "PASS" || got.Score != 100 {
		t.Fatalf("good png: %+v", got)
	}
	sharp := 10.0
	if got := AnalyzeDocumentQuality(buf, "image/png", &ClientQuality{Sharpness: &sharp}); got.Status != "FAIL" {
		t.Fatalf("blurry png must fail: %+v", got)
	}
	if got := AnalyzeDocumentQuality(buf, "text/plain", nil); got.Status != "FAIL" {
		t.Fatalf("unsupported type: %+v", got)
	}
}

func TestPrintForms(t *testing.T) {
	student := PrintStudent{"fullName": "علی رضایی", "nationalCode": "1234567890",
		"mobile": "09123456789", "studentCode": "APF-1404-AFQ-AB12CD34", "major": "کامپیوتر"}
	if _, _, errs := ValidatePrintInput("REGISTRATION", "OFFICIAL", student); len(errs) != 0 {
		t.Fatalf("print validate: %v", errs)
	}
	rows := BuildPrintRows("CONFIRMATION", "UNOFFICIAL", student)
	for _, r := range rows {
		if r.Key == "nationalCode" && r.Value != "******7890" {
			t.Fatalf("unofficial mask: %q", r.Value)
		}
		if r.Key == "studentCode" && r.Value != student["studentCode"] {
			t.Fatalf("tracking code row: %q", r.Value)
		}
	}
	meta := BuildPrintMeta("REGISTRATION", "OFFICIAL", "", time.Now(), "")
	if meta.UniversityTitle != "دانشگاه" || meta.Version != PrintFormVersion {
		t.Fatalf("meta: %+v", meta)
	}
}
