package objectionaudit

// OBJECTION_AUDIT parity — port of OBJECTION_AUDIT_ACTIONS +
// buildObjectionAuditDetails / buildGradeObjectionAuditDetails in
// afagh-next/src/lib/grade-objection-core.ts. Details are rebuilt from an
// allowlist: student name/code, reason/reply/note text, email and phone
// never enter audit_logs. Nil fields are omitted, exactly like the TS
// builder dropping null/undefined values.

const (
	Create          = "GRADE_OBJECTION_CREATE"
	Answer          = "GRADE_OBJECTION_ANSWER"
	AssignGrader    = "GRADE_OBJECTION_ASSIGN_GRADER"
	Reject          = "GRADE_OBJECTION_REJECT"
	Regrade         = "GRADE_OBJECTION_REGRADE"
	CouncilDecision = "GRADE_OBJECTION_COUNCIL_DECISION"
	LegacyDecide    = "GRADE_OBJECTION_LEGACY_DECIDE"

	// Entity types, verbatim from the Next writeAuditEntry calls.
	EntityReviewRequest  = "online_exam_review_request"
	EntityGradeObjection = "grade_objection"
)

// ObjectionAuditInput mirrors ObjectionAuditInput (allowlisted keys only).
type Input struct {
	RequestID      *int64
	UniversityID   *int64
	Kind           string
	Source         string
	Status         string
	PreviousStatus string
	OldTotal       *float64
	ProposedTotal  *float64
	Decision       string
	GraderPayHours *float64
	GradeChanged   *bool
	HasReply       *bool
}

// BuildObjectionAuditDetails ports buildObjectionAuditDetails.
func BuildDetails(in Input) map[string]any {
	out := map[string]any{}
	if in.RequestID != nil {
		out["requestId"] = *in.RequestID
	}
	if in.UniversityID != nil {
		out["universityId"] = *in.UniversityID
	}
	if in.Kind != "" {
		out["kind"] = in.Kind
	}
	if in.Source != "" {
		out["source"] = in.Source
	}
	if in.Status != "" {
		out["status"] = in.Status
	}
	if in.PreviousStatus != "" {
		out["previousStatus"] = in.PreviousStatus
	}
	if in.OldTotal != nil {
		out["oldTotal"] = *in.OldTotal
	}
	if in.ProposedTotal != nil {
		out["proposedTotal"] = *in.ProposedTotal
	}
	if in.Decision != "" {
		out["decision"] = in.Decision
	}
	if in.GraderPayHours != nil {
		out["graderPayHours"] = *in.GraderPayHours
	}
	if in.GradeChanged != nil {
		out["gradeChanged"] = *in.GradeChanged
	}
	if in.HasReply != nil {
		out["hasReply"] = *in.HasReply
	}
	return out
}

// BuildGradeObjectionAuditDetails ports buildGradeObjectionAuditDetails
// (legacy grade_objections flow: kind OBJECTION, source LEGACY).
func BuildGradeDetails(objectionID int64, universityID *int64, status, previousStatus, decision string, gradeChanged bool, oldGrade, newGrade *float64) map[string]any {
	return BuildDetails(Input{
		RequestID: &objectionID, UniversityID: universityID,
		Kind: "OBJECTION", Source: "LEGACY",
		Status: status, PreviousStatus: previousStatus,
		OldTotal: oldGrade, ProposedTotal: newGrade,
		Decision: decision, GradeChanged: &gradeChanged,
	})
}
