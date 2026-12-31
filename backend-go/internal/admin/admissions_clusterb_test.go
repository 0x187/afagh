package admin

import (
	"strings"
	"testing"
)

func TestIsEntryMethod(t *testing.T) {
	for _, m := range EntryMethods {
		if !IsEntryMethod(m) {
			t.Errorf("entry method %q rejected", m)
		}
	}
	for _, bad := range []string{"", "NORMAL", "کنکور", "انتقالي"} {
		if IsEntryMethod(bad) {
			t.Errorf("entry method %q accepted", bad)
		}
	}
}

func TestValidateStudentIDFormula(t *testing.T) {
	if errs := ValidateStudentIDFormula("4051{Year:2}{MajorCode:3}{Seq:3}"); len(errs) != 0 {
		t.Errorf("valid formula rejected: %v", errs)
	}
	for _, bad := range []string{
		"{Foo:2}{Seq:3}", "{Seq}{Year:2}", "{Seq:0}", "{Year:2", "Year:2}",
	} {
		if errs := ValidateStudentIDFormula(bad); len(errs) == 0 {
			t.Errorf("formula %q accepted", bad)
		}
	}
}

func TestApplyStudentIDFormula(t *testing.T) {
	code, errs := RenderStudentCode("4051{Year:2}{DegreeCode:1}{MajorCode:3}{Seq:3}",
		1405, "MS", "412", 15, 1, nil)
	if len(errs) != 0 || code != "4051052412015" {
		t.Errorf("code = %q errs = %v, want 4051052412015", code, errs)
	}
	// Year truncates from the left; other tokens must not.
	code, errs = RenderStudentCode("{Year:4}{Seq:2}", 1405, "BS", "412", 7, 1, nil)
	if len(errs) != 0 || code != "140507" {
		t.Errorf("year4 code = %q errs = %v", code, errs)
	}
	if _, errs := RenderStudentCode("{MajorCode:2}{Seq:3}", 1405, "BS", "412", 1, 1, nil); len(errs) == 0 {
		t.Error("over-wide MajorCode must error, not truncate")
	}
	// Missing extra value is an explicit error, never a fabricated zero.
	if _, errs := RenderStudentCode("{Gender:1}{Seq:3}", 1405, "BS", "412", 1, 1, map[string]string{"Gender": ""}); len(errs) == 0 {
		t.Error("missing Gender must error")
	}
	code, errs = RenderStudentCode("{Gender:1}{Seq:3}", 1405, "BS", "412", 1, 1, map[string]string{"Gender": "2"})
	if len(errs) != 0 || code != "2001" {
		t.Errorf("gender code = %q errs = %v", code, errs)
	}
	if SeqWidth("{Year:2}{Seq:4}") != 4 || SeqWidth("{Year:2}") != 0 {
		t.Error("SeqWidth wrong")
	}
	if DegreeCodeFor("BS") != "1" || DegreeCodeFor("MS") != "2" || DegreeCodeFor("PHD") != "3" || DegreeCodeFor("") != "1" {
		t.Error("DegreeCodeFor wrong")
	}
}

func TestPickExistingProfile(t *testing.T) {
	majorA, majorB := int64(10), int64(20)
	nameA, nameB := "حسابداری", "مدیریت"
	candidates := []ExistingProfileCandidate{
		{ID: 1, StudentCode: "001", MajorID: &majorB, MajorName: &nameA}, // same name, other id
		{ID: 2, StudentCode: "002", MajorID: &majorA, MajorName: &nameB},
	}
	match, reason := PickExistingProfile(candidates, &majorA, nameA)
	if match == nil || match.ID != 2 || reason != "same-major-id" {
		t.Errorf("id match must win: %+v %q", match, reason)
	}
	other := int64(99)
	match, reason = PickExistingProfile(candidates, &other, "حسابداري") // Arabic ي
	if match == nil || match.ID != 1 || reason != "same-major-name" {
		t.Errorf("name match: %+v %q", match, reason)
	}
	if match, _ := PickExistingProfile(candidates, &other, "حقوق"); match != nil {
		t.Errorf("unrelated major matched: %+v", match)
	}
	if match, _ := PickExistingProfile(nil, &majorA, nameA); match != nil {
		t.Error("empty candidates matched")
	}
}

func TestStagingDecisionTarget(t *testing.T) {
	mapped := int64(5)
	status, note, err := StagingDecisionTarget("ALLOW_DUPLICATE", &mapped)
	if err != nil || status != "RESOLVED" || note == nil || *note != "ALLOW_DUPLICATE" {
		t.Errorf("allow: %q %v %v", status, note, err)
	}
	// Unmapped rows must not become RESOLVED.
	status, _, err = StagingDecisionTarget("CLEAR", nil)
	if err != nil || status != "PENDING_MAPPING" {
		t.Errorf("clear unmapped: %q %v", status, err)
	}
	status, note, err = StagingDecisionTarget("REJECT", &mapped)
	if err != nil || status != "REJECTED" || note == nil || *note != "REJECTED_BY_ADMIN" {
		t.Errorf("reject: %q %v %v", status, note, err)
	}
	if _, _, err := StagingDecisionTarget("MAYBE", &mapped); err == nil {
		t.Error("unknown decision accepted")
	}
}

func TestAdmissionsMapsAndJalali(t *testing.T) {
	if g := mapAdmissionsGender("1"); g == nil || *g != "FEMALE" {
		t.Errorf("gender 1 = %v", g)
	}
	if g := mapAdmissionsGender("مرد"); g == nil || *g != "MALE" {
		t.Errorf("gender مرد = %v", g)
	}
	if g := mapAdmissionsGender(""); g != nil {
		t.Errorf("gender empty = %v", g)
	}
	if mapAdmissionsQuota("سهمیه ایثارگران") != "SHAHED" ||
		mapAdmissionsQuota("کارمند دانشگاه") != "STAFF" ||
		mapAdmissionsQuota("منطقه ۱") != "NORMAL" {
		t.Error("quota mapping wrong")
	}
	iso := jalaliDateToISO("1380/01/01")
	if iso == nil || !strings.HasPrefix(*iso, "2001-03-") {
		t.Errorf("jalali 1380/01/01 = %v", iso)
	}
	if jalaliDateToISO("not-a-date") != nil || jalaliDateToISO("1200/01/01") != nil {
		t.Error("invalid jalali date accepted")
	}
}

func TestCleanStagingIDsAndHistoryGuard(t *testing.T) {
	got := cleanStagingIDs([]int64{3, 3, 0, -1, 5})
	if len(got) != 2 || got[0] != 3 || got[1] != 5 {
		t.Errorf("clean = %v", got)
	}
	if studentHasHistory(0, 0, 0) {
		t.Error("no history reported as history")
	}
	if !studentHasHistory(1, 0, 0) || !studentHasHistory(0, 1, 0) || !studentHasHistory(0, 0, 1) {
		t.Error("history guard missed a source")
	}
	// Purge whitelist sanity: no duplicates, student_subject_fees uses student_id.
	seen := map[string]bool{}
	for _, c := range purgeChildTables {
		if seen[c.table] {
			t.Errorf("duplicate purge table %s", c.table)
		}
		seen[c.table] = true
		if c.table == "student_subject_fees" && c.col != "student_id" {
			t.Error("student_subject_fees column wrong")
		}
	}
}

func TestValidateFormulaModelInput(t *testing.T) {
	title, formula, note, err := validateFormulaModelInput(" مدل ", "4051{Seq:3}", strings.Repeat("ن", 250))
	if err != nil || title != "مدل" || formula != "4051{Seq:3}" || note == nil || len([]rune(*note)) != 200 {
		t.Errorf("valid model: %q %q %v %v", title, formula, note, err)
	}
	if _, _, _, err := validateFormulaModelInput("", "4051{Seq:3}", ""); err == nil {
		t.Error("empty title accepted")
	}
	if _, _, _, err := validateFormulaModelInput("مدل", "{Foo:1}", ""); err == nil {
		t.Error("invalid formula accepted")
	}
}
