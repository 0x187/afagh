package admin

import (
	"encoding/json"
	"testing"
)

func curriculumEditStrPtr(value string) *string { return &value }

func TestCurriculumEditRoleMappingAndExplicitRoleGuard(t *testing.T) {
	cases := map[string]string{
		"درس عمومی":  "GENERAL",
		"پایه":       "CORE",
		"درس تخصصی":  "SPECIALIZED",
		"اصلی":       "MAJOR",
		"اختیاری":    "ELECTIVE",
		"جبرانی":     "COMPENSATORY",
		"پایان‌نامه": "THESIS",
		"کارآموزی":   "INTERNSHIP",
		"کارگاه":     "WORKSHOP",
		"GENERAL":    "GENERAL",
		"ناشناخته":   "CORE",
	}
	for input, want := range cases {
		if got := curriculumEditRoleFromBankType(curriculumEditStrPtr(input)); got != want {
			t.Errorf("role(%q) = %s, want %s", input, got, want)
		}
	}
	prepared, err := curriculumEditPrepareCourse(
		CurriculumAddCourse{CourseID: 1}, curriculumEditStrPtr("درس تخصصی"), "101", "درس")
	if err != nil || prepared.roleType != "SPECIALIZED" || prepared.isRequired != 1 {
		t.Fatalf("prepared = %+v err=%v", prepared, err)
	}
	if _, err := curriculumEditPrepareCourse(
		CurriculumAddCourse{CourseID: 1, RoleType: "WRONG"}, curriculumEditStrPtr("پایه"), "101", "درس"); err == nil {
		t.Fatal("invalid explicit role silently accepted")
	}
}

func TestCurriculumEditMetaPatchPresenceAndDates(t *testing.T) {
	patch := map[string]json.RawMessage{
		"entryYearTo": json.RawMessage("null"),
		"title":       json.RawMessage(`" عنوان "`),
	}
	value, present, err := curriculumEditPatchInt(patch, "entryYearTo")
	if err != nil || !present || value != nil {
		t.Fatalf("explicit null = %v present=%v err=%v", value, present, err)
	}
	if _, present, err := curriculumEditPatchInt(patch, "maxUnitsPerTerm"); err != nil || present {
		t.Fatalf("absent field present=%v err=%v", present, err)
	}
	title, present, err := curriculumEditPatchString(patch, "title")
	if err != nil || !present || title == nil || *title != "عنوان" {
		t.Fatalf("title patch = %v present=%v err=%v", title, present, err)
	}

	normalized, _, err := curriculumEditEffectiveDate(curriculumEditStrPtr("۱۴۰۵-۷-۱"))
	if err != nil || normalized == nil || *normalized != "1405/07/01" {
		t.Fatalf("jalali effective = %v err=%v", normalized, err)
	}
	normalized, _, err = curriculumEditEffectiveDate(curriculumEditStrPtr("2026-09-23"))
	if err != nil || normalized == nil || *normalized != "2026-09-23" {
		t.Fatalf("gregorian effective = %v err=%v", normalized, err)
	}
	if _, _, err := curriculumEditEffectiveDate(curriculumEditStrPtr("1405/07/31")); err == nil {
		t.Fatal("invalid Jalali effective date accepted")
	}

	minRole, present, err := curriculumEditPatchMinRoleUnits(map[string]json.RawMessage{
		"minRoleUnits": json.RawMessage(`{"core":12,"SPECIALIZED":40}`),
	})
	if err != nil || !present || minRole["CORE"] != 12 || minRole["SPECIALIZED"] != 40 {
		t.Fatalf("minRoleUnits = %v present=%v err=%v", minRole, present, err)
	}
	if _, _, err := curriculumEditPatchMinRoleUnits(map[string]json.RawMessage{
		"minRoleUnits": json.RawMessage(`{"UNKNOWN":1}`),
	}); err == nil {
		t.Fatal("unknown min-role key silently dropped")
	}
}

func TestCurriculumEditDeleteState(t *testing.T) {
	for _, status := range []string{"DRAFT", "REVIEW", "APPROVED"} {
		v := &curriculumEditVersion{}
		v.Status = status
		curriculumEditDeleteState(v)
		if !v.CanDelete {
			t.Errorf("%s should be deletable: %s", status, v.DeleteBlockReason)
		}
	}
	for _, status := range []string{"PUBLISHED", "ARCHIVED"} {
		v := &curriculumEditVersion{}
		v.Status = status
		curriculumEditDeleteState(v)
		if v.CanDelete {
			t.Errorf("%s must never be deletable", status)
		}
	}
	v := &curriculumEditVersion{}
	v.Status = "DRAFT"
	v.StudentGrantCount = 2
	curriculumEditDeleteState(v)
	if v.CanDelete || v.DeleteBlockReason == "" {
		t.Fatal("student grants must block deletion")
	}
}

func TestCurriculumEditNormalizeTreePreservesMinSemesterAndNesting(t *testing.T) {
	raw := map[string]any{
		"operator": "AND",
		"conditions": []any{
			map[string]any{"course": "101", "minGrade": 12.0},
			map[string]any{
				"operator": "OR",
				"conditions": []any{
					map[string]any{"course": "102"},
					map[string]any{"minSemester": 5.0, "unitsPassed": 60.0},
				},
			},
		},
	}
	node, err := curriculumEditNormalizeTree(raw, map[string]bool{"101": true, "102": true}, "103")
	if err != nil {
		t.Fatal(err)
	}
	if node.Operator != "AND" || len(node.Conditions) != 2 {
		t.Fatalf("node = %+v", node)
	}
	nested := node.Conditions[1]
	if nested.Operator != "OR" || len(nested.Conditions) != 2 ||
		nested.Conditions[1].MinSemester == nil || *nested.Conditions[1].MinSemester != 5 {
		t.Fatalf("nested/minSemester lost: %+v", nested)
	}

	onlySemester, err := curriculumEditNormalizeTree(
		map[string]any{"minSemester": 3.0}, nil, "103")
	if err != nil || onlySemester.Conditions[0].MinSemester == nil {
		t.Fatalf("minSemester-only leaf = %+v err=%v", onlySemester, err)
	}
	if _, err := curriculumEditNormalizeTree(map[string]any{
		"operator": "AND",
		"conditions": []any{
			map[string]any{"course": "101"},
			map[string]any{"course": "101"},
		},
	}, map[string]bool{"101": true}, "103"); err == nil {
		t.Fatal("duplicate course accepted")
	}
	if _, err := curriculumEditNormalizeTree(
		map[string]any{"course": "103"}, map[string]bool{"103": true}, "103"); err == nil {
		t.Fatal("self prerequisite accepted")
	}
	if _, err := curriculumEditNormalizeTree(
		map[string]any{"course": "999"}, map[string]bool{"101": true}, "103"); err == nil {
		t.Fatal("course outside version accepted")
	}
}

func TestCurriculumEditParseRequisiteText(t *testing.T) {
	node := curriculumEditParseRequisiteText("پیش‌نیاز: ۱۰۱ و (102 یا 103)")
	if node == nil || node.Operator != "AND" || len(node.Conditions) != 2 {
		t.Fatalf("parsed = %+v", node)
	}
	if node.Conditions[0].Course != "101" {
		t.Fatalf("first condition = %+v", node.Conditions[0])
	}
	nested := node.Conditions[1]
	if nested.Operator != "OR" || len(nested.Conditions) != 2 {
		t.Fatalf("nested parsed = %+v", nested)
	}
	single := curriculumEditParseRequisiteText("101")
	if single == nil || single.Operator != "AND" || single.Conditions[0].Course != "101" {
		t.Fatalf("single parsed = %+v", single)
	}
	unknown := map[string]bool{}
	filtered := curriculumEditFilterRuleCodes(node, map[string]bool{"101": true, "102": true}, "104", unknown)
	if filtered == nil || !unknown["103"] {
		t.Fatalf("filtered = %+v unknown=%v", filtered, unknown)
	}
}
