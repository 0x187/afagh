// THESIS_SUPERVISOR_DECISION_SLA_DAYS / THESIS_SUPERVISOR_ESCALATION_DAYS /
// THESIS_REQUIRED_DOCUMENTS consumers.
//
// In Next these keys exist only as definitions + constants
// (THESIS_SETTING_KEYS, parseRequiredDocumentCodes) with no consumer: no
// reminder/escalation job exists there either. Here the SLA/escalation
// thresholds are wired as a computed waiting status on every supervision
// request row (student/professor/admin lists + badges), and the required
// documents are enforced on request create/revise through attachment
// labels (the document code, or its Persian label).
package edu

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"
)

// ThesisDocumentLabels ports THESIS_DOCUMENT_LABELS.
var ThesisDocumentLabels = map[string]string{
	"PROPOSAL":       "پروپوزال",
	"SUPPORT_LETTER": "نامهٔ حمایت سازمانی",
	"IP_ASSIGNMENT":  "فرم واگذاری حقوق",
	"SIMILARITY":     "گزارش همانندجویی",
	"FINAL_THESIS":   "فایل نهایی پایان‌نامه",
}

var requiredDocSplit = regexp.MustCompile(`[,\x{060C}\s]+`)

// ParseRequiredDocumentCodes ports parseRequiredDocumentCodes.
func ParseRequiredDocumentCodes(raw string) []string {
	out := []string{}
	if strings.TrimSpace(raw) == "" {
		return out
	}
	seen := map[string]bool{}
	for _, part := range requiredDocSplit.Split(raw, -1) {
		code := strings.ToUpper(strings.TrimSpace(part))
		if code == "" || ThesisDocumentLabels[code] == "" || seen[code] {
			continue
		}
		seen[code] = true
		out = append(out, code)
	}
	return out
}

// RequiredDocument is one required attachment type for the UI.
type RequiredDocument struct {
	Code  string `json:"code"`
	Label string `json:"label"`
}

func (s *Service) requiredDocuments(ctx context.Context) []RequiredDocument {
	raw := s.setting(ctx, "THESIS_REQUIRED_DOCUMENTS", "PROPOSAL,SUPPORT_LETTER")
	out := []RequiredDocument{}
	for _, code := range ParseRequiredDocumentCodes(raw) {
		out = append(out, RequiredDocument{Code: code, Label: ThesisDocumentLabels[code]})
	}
	return out
}

// validateRequiredDocuments enforces THESIS_REQUIRED_DOCUMENTS against the
// attachment labels (code or Persian label). Empty setting = no requirement.
func (s *Service) validateRequiredDocuments(ctx context.Context, attachments []RequestAttachment) error {
	required := s.requiredDocuments(ctx)
	if len(required) == 0 {
		return nil
	}
	present := map[string]bool{}
	for _, a := range attachments {
		if a.Label == nil {
			continue
		}
		label := strings.TrimSpace(*a.Label)
		present[strings.ToUpper(label)] = true
		for code, fa := range ThesisDocumentLabels {
			if label == fa {
				present[code] = true
			}
		}
	}
	missing := []string{}
	for _, doc := range required {
		if !present[doc.Code] {
			missing = append(missing, "«"+doc.Label+"»")
		}
	}
	if len(missing) > 0 {
		return errors.New("مدارک الزامی هنگام ثبت عنوان ناقص است: " + strings.Join(missing, "، ") +
			" — هر مدرک را با نوع خودش بارگذاری کنید.")
	}
	return nil
}

// ThesisSLA is the computed waiting status of a supervision request.
type ThesisSLA struct {
	WaitingDays     int `json:"waitingDays"`
	DecisionSLADays int `json:"decisionSlaDays"`
	EscalationDays  int `json:"escalationDays"`
	// WITHIN_SLA | SLA_BREACHED | ESCALATED | NOT_WAITING
	SLAStatus string `json:"slaStatus"`
}

func (s *Service) thesisSLADays(ctx context.Context) (slaDays, escalationDays int) {
	slaDays = int(s.settingNumber(ctx, "THESIS_SUPERVISOR_DECISION_SLA_DAYS", 7))
	if slaDays < 0 {
		slaDays = 0
	}
	escalationDays = int(s.settingNumber(ctx, "THESIS_SUPERVISOR_ESCALATION_DAYS", 14))
	if escalationDays < 0 {
		escalationDays = 0
	}
	return slaDays, escalationDays
}

// thesisSLAFor classifies a request: only SUBMITTED (awaiting the
// supervisor's decision) accrues waiting time. "پس از این مدت" (after the
// period) means strictly more than the configured days have elapsed.
func thesisSLAFor(status string, createdAt *time.Time, now time.Time, slaDays, escalationDays int) ThesisSLA {
	out := ThesisSLA{DecisionSLADays: slaDays, EscalationDays: escalationDays, SLAStatus: "NOT_WAITING"}
	if status != "SUBMITTED" || createdAt == nil {
		return out
	}
	elapsed := now.Sub(*createdAt)
	if elapsed < 0 {
		elapsed = 0
	}
	out.WaitingDays = int(elapsed / (24 * time.Hour))
	switch {
	case elapsed > time.Duration(escalationDays)*24*time.Hour:
		out.SLAStatus = "ESCALATED"
	case elapsed > time.Duration(slaDays)*24*time.Hour:
		out.SLAStatus = "SLA_BREACHED"
	default:
		out.SLAStatus = "WITHIN_SLA"
	}
	return out
}
