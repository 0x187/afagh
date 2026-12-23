package objectionaudit

import "testing"

func TestBuildDetailsAllowlist(t *testing.T) {
	id, uni := int64(7), int64(3)
	old, proposed, pay := 12.5, 14.0, 2.0
	changed, reply := true, true
	d := BuildDetails(Input{
		RequestID: &id, UniversityID: &uni, Kind: "REVIEW", Source: "ONLINE",
		Status: "RESOLVED", PreviousStatus: "COUNCIL", OldTotal: &old,
		ProposedTotal: &proposed, Decision: "APPLY_CHANGE",
		GraderPayHours: &pay, GradeChanged: &changed, HasReply: &reply,
	})
	if len(d) != 12 || d["requestId"] != int64(7) || d["decision"] != "APPLY_CHANGE" {
		t.Fatalf("unexpected details: %v", d)
	}
	// Nil/empty fields are omitted (TS drops null/undefined).
	d = BuildDetails(Input{Kind: "OBJECTION", Status: "OBJECTION_PENDING"})
	if len(d) != 2 {
		t.Fatalf("expected 2 keys, got %v", d)
	}
}

func TestBuildGradeDetailsLegacyShape(t *testing.T) {
	uni := int64(1)
	old := 10.0
	d := BuildGradeDetails(9, &uni, "REJECTED", "PENDING", "REJECTED", false, &old, &old)
	if d["kind"] != "OBJECTION" || d["source"] != "LEGACY" || d["gradeChanged"] != false {
		t.Fatalf("unexpected legacy details: %v", d)
	}
	if Create != "GRADE_OBJECTION_CREATE" || LegacyDecide != "GRADE_OBJECTION_LEGACY_DECIDE" ||
		EntityReviewRequest != "online_exam_review_request" || EntityGradeObjection != "grade_objection" {
		t.Fatal("audit constants drifted from OBJECTION_AUDIT_ACTIONS")
	}
}
