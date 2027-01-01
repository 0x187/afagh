package admin

import (
	"archive/zip"
	"bytes"
	"fmt"
	"strings"
	"testing"
)

func TestMigEntitiesComplete(t *testing.T) {
	if len(MigEntities) != 11 {
		t.Fatalf("entities = %d, want 11", len(MigEntities))
	}
	for _, e := range MigEntities {
		if len(MigFieldSpecs[e.ID]) == 0 {
			t.Errorf("entity %s has no field specs", e.ID)
		}
	}
	for _, kind := range []string{"codes", "tuition-formula", "legacy-financial", "grades"} {
		if len(MigFieldSpecs[kind]) == 0 {
			t.Errorf("staging kind %s has no field specs", kind)
		}
	}
}

func TestMigParseCSVAndInspect(t *testing.T) {
	csv := "کد دانشکده,نام دانشکده\n01,فنی و مهندسی\n02,علوم پایه\n"
	tables, err := MigEngineParse("faculties.csv", []byte(csv))
	if err != nil {
		t.Fatal(err)
	}
	if len(tables) != 1 || len(tables[0].Rows) != 2 {
		t.Fatalf("tables=%d rows=%v", len(tables), tables)
	}
	res := MigEngineInspect("faculty", "faculties.csv", tables)
	if len(res.Sheets) != 1 || res.Best == "" {
		t.Fatalf("inspect: %+v", res)
	}
	if len(res.Sheets[0].MissingRequired) != 0 {
		t.Errorf("missing required: %v", res.Sheets[0].MissingRequired)
	}
}

func TestMigParseXLSXRoundTrip(t *testing.T) {
	data, name, err := MigBuildTemplate("student")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(name, ".xlsx") {
		t.Fatalf("template name %q", name)
	}
	tables, err := MigEngineParse(name, data)
	if err != nil {
		t.Fatal(err)
	}
	if len(tables) == 0 || len(tables[0].Headers) == 0 {
		t.Fatalf("template parse: %+v", tables)
	}
}

func TestMigTemplatesAllKinds(t *testing.T) {
	for _, k := range MigTemplateKinds() {
		data, _, err := MigBuildTemplate(k.ID)
		if err != nil {
			t.Errorf("template %s: %v", k.ID, err)
			continue
		}
		if len(data) < 100 || data[0] != 'P' || data[1] != 'K' {
			t.Errorf("template %s not a zip/xlsx", k.ID)
		}
	}
	if _, _, err := MigBuildTemplate("nope"); err == nil {
		t.Error("unknown template kind accepted")
	}
}

func TestMigPrepareStudentRedactsSample(t *testing.T) {
	table := MigEngineTable{
		Sheet:   "Sheet1",
		Headers: []string{"کد ملی", "نام", "نام خانوادگی", "شماره دانشجویی", "سال ورود", "موبایل"},
		Rows:    [][]string{{"0012345679", "علی", "رضایی", "40012345", "1400", "09123456789"}},
	}
	prep := MigEnginePrepare("student", table, "students.csv")
	if len(prep.rows) != 1 {
		t.Fatalf("rows=%d report=%+v", len(prep.rows), prep.report)
	}
	for _, sample := range prep.report.Sample {
		for k, v := range sample {
			s, _ := v.(string)
			if strings.Contains(s, "0012345679") || strings.Contains(s, "09123456789") {
				t.Errorf("sample leaks %s=%q", k, s)
			}
		}
	}
}

func TestMigPrepareInvalidNationalCode(t *testing.T) {
	table := MigEngineTable{
		Sheet:   "Sheet1",
		Headers: []string{"کد ملی", "نام", "نام خانوادگی", "شماره دانشجویی"},
		Rows:    [][]string{{"123", "علی", "رضایی", "40012345"}},
	}
	prep := MigEnginePrepare("student", table, "students.csv")
	if prep.report.Invalid == 0 && len(prep.rows) != 0 {
		t.Fatalf("invalid national code accepted: %+v rows=%d", prep.report, len(prep.rows))
	}
}

func TestMigPrepareAllEntitiesSmoke(t *testing.T) {
	cases := map[string]MigEngineTable{
		"faculty":    {Headers: []string{"کد دانشکده", "نام دانشکده"}, Rows: [][]string{{"01", "فنی"}}},
		"department": {Headers: []string{"کد گروه", "نام گروه"}, Rows: [][]string{{"10", "کامپیوتر"}}},
		"major":      {Headers: []string{"کد رشته", "نام رشته"}, Rows: [][]string{{"101", "مهندسی کامپیوتر"}}},
		"professor":  {Headers: []string{"کد استادی", "نام", "نام خانوادگی"}, Rows: [][]string{{"P1", "مریم", "احمدی"}}},
		"student":    {Headers: []string{"کد ملی", "نام", "نام خانوادگی", "شماره دانشجویی"}, Rows: [][]string{{"0012345679", "علی", "رضایی", "40012345"}}},
		"course":     {Headers: []string{"کد درس", "نام درس", "واحد"}, Rows: [][]string{{"C1", "ریاضی ۱", "3"}}},
		"term":       {Headers: []string{"کد ترم", "عنوان ترم"}, Rows: [][]string{{"14031", "نیمسال اول ۱۴۰۳"}}},
		"enrollment": {Headers: []string{"شماره دانشجویی", "کد درس", "کد ترم", "نمره"}, Rows: [][]string{{"40012345", "C1", "14031", "18.5"}}},
		"ledger":     {Headers: []string{"شماره دانشجویی", "کد ترم", "مبلغ"}, Rows: [][]string{{"40012345", "14031", "1000000"}}},
		"clearance":  {Headers: []string{"شماره دانشجویی", "کد ترم", "تسویه"}, Rows: [][]string{{"40012345", "14031", "بله"}}},
		"curriculum": {Headers: []string{"کد رشته", "کد درس"}, Rows: [][]string{{"101", "C1"}}},
	}
	for entity, table := range cases {
		table.Sheet = "Sheet1"
		prep := MigEnginePrepare(entity, table, "x.csv")
		if prep.report.Total != 1 {
			t.Errorf("%s total=%d", entity, prep.report.Total)
		}
		if len(prep.rows) == 0 && prep.report.Invalid == 0 {
			t.Errorf("%s: no rows and no invalid: %+v", entity, prep.report)
		}
	}
}

func TestMigPhotoPlanAmbiguity(t *testing.T) {
	people := []MigPhotoPerson{
		{UserID: 1, NationalCode: "0012345679", Codes: []string{"P1"}, PhotoFileName: "ali.jpg"},
		{UserID: 2, NationalCode: "0023456781", Codes: []string{"P2"}, PhotoFileName: "ali.jpg"},
		{UserID: 3, NationalCode: "0034567893", Codes: []string{"40012345"}},
	}
	entries := []MigPhotoEntry{
		{Path: "ali.jpg", Size: 100},        // ambiguous declared name
		{Path: "0034567893.png", Size: 100}, // national code
		{Path: "P2.jpg", Size: 100},         // internal code
		{Path: "unknown.jpg", Size: 100},    // orphan
		{Path: "notes.txt", Size: 10},       // skipped
	}
	plan := MigPlanPhotoImport(entries, people)
	matched := map[int64]bool{}
	for _, m := range plan.Matches {
		matched[m.UserID] = true
	}
	if matched[1] {
		t.Error("ambiguous declared name matched user 1")
	}
	if !matched[3] {
		t.Error("national-code photo not matched")
	}
	if !matched[2] {
		t.Error("internal-code photo not matched")
	}
}

func TestMigImageMagic(t *testing.T) {
	jpeg := []byte{0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0}
	if !migImageMagicOK("jpg", jpeg) {
		t.Error("jpeg magic rejected")
	}
	if migImageMagicOK("jpg", []byte("<svg onload=alert(1)>")) {
		t.Error("svg accepted as jpg")
	}
	if migImageMagicOK("svg", jpeg) {
		t.Error("svg extension accepted")
	}
}

func TestMigCurriculumPatch(t *testing.T) {
	role := "GENERAL"
	req := 1
	sem := 2
	patch := MigCurriculumCoursePatch(&role, &req, &sem, "GENERAL", true, &sem)
	if len(patch) != 0 {
		t.Errorf("no-op patch not empty: %v", patch)
	}
	patch = MigCurriculumCoursePatch(&role, &req, &sem, "SPECIALIZED", false, nil)
	if len(patch) == 0 {
		t.Error("changed patch empty")
	}
}

func TestMigCodeLists(t *testing.T) {
	if got := migParseEquivalentCodes("C1, C2; C1", "C2"); strings.Contains(got, "C2") && strings.Count(got, "C1") > 1 {
		t.Errorf("equivalent codes not deduped/self-removed: %q", got)
	}
	_ = migParseCodeList("C1 و C2")
}

func TestMigXLSXWriterEscapesAndGuardsFormulas(t *testing.T) {
	data, err := migWriteXLSX([]migSheet{{Name: "s", Rows: [][]string{{"=SUM(A1:A2)", "<b>&"}}}})
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, f := range zr.File {
		if strings.HasSuffix(f.Name, "sheet1.xml") {
			rc, _ := f.Open()
			var buf bytes.Buffer
			_, _ = buf.ReadFrom(rc)
			_ = rc.Close()
			if strings.Contains(buf.String(), "'=SUM") && strings.Contains(buf.String(), "&lt;b&gt;&amp;") {
				found = true
			}
		}
	}
	if !found {
		t.Error("formula guard / escaping missing in sheet xml")
	}
}

func TestMigPlanRequisiteSync(t *testing.T) {
	bank := []migBankCourse{
		{ID: 1, Code: "Ce-101"},
		{ID: 2, Code: "CE-102"},
		// OR group + unknown code + self reference: unknown/self are
		// dropped and reported, leaf casing canonicalised to bank code.
		{ID: 3, Code: "CE-201", PrereqText: "ce-101 یا CE-102 و CE-999 و CE-201", CoRequisites: "CE-101,CE-102"},
		{ID: 4, Code: "CE-301", PrereqText: "CE-888"}, // unknown only → no rule
	}
	scope := []migRequisiteScope{
		{VersionID: 10, CourseID: 3},
		{VersionID: 10, CourseID: 3}, // duplicate scope row deduped
		{VersionID: 11, CourseID: 3},
		{VersionID: 10, CourseID: 4},
		{VersionID: 10, CourseID: 99}, // not in bank
	}
	existing := map[string]bool{"11|3|PREREQ": true} // manual rule preserved

	inserts, stats := migPlanRequisiteSync(bank, scope, existing)
	// v10: PREREQ+COREQ for course 3; v11: COREQ only (PREREQ exists).
	if len(inserts) != 3 || stats.PrereqRules != 1 || stats.CoreqRules != 2 {
		t.Fatalf("inserts=%d stats=%+v", len(inserts), stats)
	}
	if stats.SkippedExisting != 1 || stats.Versions != 2 {
		t.Fatalf("skipped/versions: %+v", stats)
	}
	if stats.CoursesWithPre != 1 || stats.CoursesWithCo != 1 {
		t.Fatalf("coursesWith: %+v", stats)
	}
	joined := strings.Join(stats.UnresolvedCodes, ",")
	for _, code := range []string{"CE-999", "CE-201", "CE-888"} {
		if !strings.Contains(joined, code) {
			t.Errorf("unresolved missing %s: %v", code, stats.UnresolvedCodes)
		}
	}
	var prereq string
	for _, ins := range inserts {
		if ins.RuleType == "PREREQ" {
			prereq = ins.LogicTree
		}
		if strings.Contains(ins.LogicTree, "CE-999") || strings.Contains(ins.LogicTree, "CE-201") {
			t.Errorf("broken leaf written: %s", ins.LogicTree)
		}
	}
	// (Ce-101 OR CE-102): OR preserved, canonical casing from the bank.
	if !strings.Contains(prereq, `"operator":"OR"`) || !strings.Contains(prereq, `"course":"Ce-101"`) {
		t.Errorf("prereq tree = %s", prereq)
	}

	// Idempotent: planning again with the inserted rules present inserts
	// nothing and reports every rule as already existing.
	for _, ins := range inserts {
		existing[fmt.Sprintf("%d|%d|%s", ins.VersionID, ins.CourseID, ins.RuleType)] = true
	}
	again, stats2 := migPlanRequisiteSync(bank, scope, existing)
	if len(again) != 0 || stats2.SkippedExisting != 4 {
		t.Fatalf("second plan inserts=%d stats=%+v", len(again), stats2)
	}
}

func TestMigPlanRequisiteSyncNoChart(t *testing.T) {
	bank := []migBankCourse{
		{ID: 1, Code: "CE-101"},
		{ID: 2, Code: "CE-201", PrereqText: "CE-101"},
	}
	inserts, stats := migPlanRequisiteSync(bank, nil, nil)
	if len(inserts) != 0 || stats.Versions != 0 || stats.CoursesWithPre != 1 {
		t.Fatalf("inserts=%d stats=%+v", len(inserts), stats)
	}
	rep := &MigEngineReport{}
	migReportRequisiteSync(rep, stats, nil, true)
	if len(rep.Warnings) != 1 || !strings.Contains(rep.Warnings[0].Msg, "هیچ چارتی") {
		t.Fatalf("warnings=%+v", rep.Warnings)
	}
}

func TestMigChooseTableColumnMapBounds(t *testing.T) {
	tables := []MigEngineTable{{Sheet: "a", Headers: []string{"x"}, Rows: [][]string{{"1"}}}}
	if _, err := migChooseTable(tables, "faculty", "missing-sheet", nil); err == nil {
		t.Error("missing sheet accepted")
	}
	if _, err := migChooseTable(tables, "faculty", "", map[string]int{"code": 99}); err == nil {
		t.Error("out-of-range column map accepted")
	}
}
