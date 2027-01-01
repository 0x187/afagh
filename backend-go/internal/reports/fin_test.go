package reports

import (
	"context"
	"strings"
	"testing"

	"backend-go/internal/finance"
)

func TestBuildIncomeStatement(t *testing.T) {
	st := buildIncomeStatement(1000, 200, 50, 0, 300, 100)
	if st.tuitionNet != 800 || st.revenueTotal != 850 || st.costTotal != 400 || st.operatingResult != 450 {
		t.Fatalf("income: %+v", st)
	}
}

func TestBuildCosting(t *testing.T) {
	c := buildCosting(800, 300, 100, 40, 20)
	if c.totalCost != 400 || c.grossMargin != 400 {
		t.Fatalf("costing totals: %+v", c)
	}
	if c.grossMarginPercent == nil || *c.grossMarginPercent != 50 {
		t.Fatalf("margin pct: %v", c.grossMarginPercent)
	}
	if *c.costPerUnit != 10 || *c.revenuePerUnit != 20 || *c.costPerStudent != 20 {
		t.Fatalf("per-unit: %+v", c)
	}
	z := buildCosting(0, 10, 0, 0, 0)
	if z.grossMarginPercent != nil || z.costPerUnit != nil || z.costPerStudent != nil {
		t.Fatalf("zero denominators must be nil: %+v", z)
	}
}

func TestBuildBudgetVariance(t *testing.T) {
	rev := buildBudgetVariance(100, 130, true)
	if rev.variance != 30 || rev.status != "OVER" || *rev.variancePercent != 30 {
		t.Fatalf("revenue over: %+v", rev)
	}
	exp := buildBudgetVariance(100, 130, false)
	if exp.variance != -30 || exp.status != "OVER" {
		t.Fatalf("expense over: %+v", exp)
	}
	under := buildBudgetVariance(100, 70, false)
	if under.variance != 30 || under.status != "UNDER" {
		t.Fatalf("expense under: %+v", under)
	}
	on := buildBudgetVariance(100, 100.5, true)
	if on.status != "ON_TARGET" {
		t.Fatalf("on target: %+v", on)
	}
	if buildBudgetVariance(0, 5, true).variancePercent != nil {
		t.Fatal("zero budget percent must be nil")
	}
}

func TestAllocate(t *testing.T) {
	shares := allocate(1000, []allocShare{{unit: "a", weight: 3}, {unit: "b", weight: 1}})
	if shares[0].share != 750 || shares[1].share != 250 || shares[0].percent != 75 {
		t.Fatalf("allocate: %+v", shares)
	}
	zero := allocate(1000, []allocShare{{unit: "a", weight: 0}})
	if zero[0].share != 0 || zero[0].percent != 0 {
		t.Fatalf("zero weight: %+v", zero)
	}
}

func TestQSumGroupBalance(t *testing.T) {
	g := qSumGroup{variable: 100, fixed: 200, discVar: 10, discFixed: 20,
		discAmount: 30, paid: 150, loan: 10, subject: 40}
	g.recompute()
	// debit=300 credit=220 subject=40 → debt=max(300-220-40)=40
	if g.debit != 300 || g.credit != 220 || g.debtBalance != 40 || g.creditBalance != 0 {
		t.Fatalf("qsum: %+v", g)
	}
	g2 := qSumGroup{fixed: 100, paid: 180, subject: -20}
	g2.recompute()
	if g2.creditBalance != 60 || g2.debtBalance != 0 {
		t.Fatalf("qsum credit: %+v", g2)
	}
}

func TestAggregateQSumFaculty(t *testing.T) {
	groups := []qSumGroup{
		{facultyCode: 1, faculty: "الف", majorCode: 10, entry: "14021", students: 5, fixed: 100, paid: 40},
		{facultyCode: 1, faculty: "الف", majorCode: 11, entry: "14021", students: 3, fixed: 50, paid: 90},
		{facultyCode: 1, faculty: "الف", majorCode: 10, entry: "14022", students: 2, fixed: 20, paid: 20},
	}
	for i := range groups {
		groups[i].recompute()
	}
	out := aggregateQSumFaculty(groups)
	if len(out) != 2 {
		t.Fatalf("want 2 faculty×entry rows, got %d", len(out))
	}
	if out[0].students != 8 || out[0].debit != 150 || out[0].credit != 130 || out[0].debtBalance != 20 {
		t.Fatalf("faculty agg: %+v", out[0])
	}
}

func TestGroupSemesterMajorDetail(t *testing.T) {
	raw := []finance.LegacyCommonRow{
		{MajorFacultyID: 2, MajorFaculty: "ب", MajorCode: "20", Major: "رشته ب", EntryCode: "14021",
			LegacyAmounts: finance.LegacyAmounts{Students: 1, Debit: 10, Credit: 4}},
		{MajorFacultyID: 1, MajorFaculty: "الف", MajorCode: "10", Major: "رشته الف", EntryCode: "14022",
			LegacyAmounts: finance.LegacyAmounts{Students: 2, Debit: 30, Credit: 30}},
		{MajorFacultyID: 1, MajorFaculty: "الف", MajorCode: "10", Major: "رشته الف", EntryCode: "14022",
			LegacyAmounts: finance.LegacyAmounts{Students: 3, Debit: 5, Credit: 9}},
	}
	groups := groupSemesterMajorDetail(raw)
	if len(groups) != 2 || groups[0].majorFacultyID != 1 || groups[0].amounts.Students != 5 ||
		groups[0].amounts.Debit != 35 || groups[0].amounts.Credit != 39 {
		t.Fatalf("groups: %+v", groups)
	}
	// Sum of row balances, not recomputed from grand debit/credit.
	totals := finance.SumTotals([]finance.LegacyTotals{
		finance.WithBalance(groups[0].amounts), finance.WithBalance(groups[1].amounts)})
	if totals.DebtBalance != 6 || totals.CreditBalance != 4 {
		t.Fatalf("sum-of-balances: %+v", totals)
	}
}

func TestCanonFacultyDegree(t *testing.T) {
	if canonFaculty("دانشکده فنی و مهندسی") != "فنی و مهندسی" {
		t.Fatal("faculty canon")
	}
	if canonFaculty("نامعلوم") != "نامشخص" {
		t.Fatal("faculty unknown")
	}
	if canonDegree("کارشناسی ارشد") != "کارشناسی ارشد" ||
		canonDegree("کارداني ناپيوسته") != "کاردانی ناپیوسته" ||
		canonDegree("") != "نامشخص" || canonDegree("کارشناسی") != "کارشناسی" {
		t.Fatal("degree canon")
	}
}

func TestParseCodeList(t *testing.T) {
	codes := parseCodeList("4021370010-4021370012, 9211311005-2؛ کد 123")
	want := map[string]bool{"4021370010": true, "4021370011": true, "4021370012": true, "9211311005-2": true}
	if len(codes) != len(want) {
		t.Fatalf("codes: %v", codes)
	}
	for _, c := range codes {
		if !want[c] {
			t.Fatalf("unexpected code %q in %v", c, codes)
		}
	}
	if got := parseCodeList("بدون کد معتبر"); len(got) != 0 {
		t.Fatalf("invalid list must be empty: %v", got)
	}
}

func TestFinDispatchCovers32Kinds(t *testing.T) {
	kinds := []string{
		"total-payments", "student-payments", "term-payments", "accounting-voucher",
		"term-financial", "tuition-overview", "tuition-faculty-detail",
		"faculty-financial", "major-financial", "semester-financial",
		"semester-detail", "semester-major-detail",
		"sales-report", "income-statement", "costing-report", "budget-variance",
		"balance-sheet", "cash-flow", "contractor-report", "contractor-settlement",
		"insurance-report", "legal-report", "vat-report", "general-ledger",
		"daily-journal", "inventory-report", "company-expenses",
		"allocation-report", "revenue-hierarchy",
		"gl-trial-balance", "gl-balance-sheet", "gl-income-statement",
	}
	if len(kinds) != 32 {
		t.Fatalf("want 32 kinds, listed %d", len(kinds))
	}
	for _, k := range kinds {
		if !IsReportKind(k) {
			t.Fatalf("kind %s not in catalog", k)
		}
	}
	// Unknown kind → nil (falls through to the not-ported summary).
	s := &Service{}
	res, err := s.runFinanceReports(context.Background(), "active-term", Filters{})
	if res != nil || err != nil {
		t.Fatalf("unknown kind must fall through: %v %v", res, err)
	}
}

func TestStatementResultKindFa(t *testing.T) {
	r := statementResult([]stmtRow{{"قلم", 5.0, "TOTAL", ""}, {"سر", nil, "HEAD", ""}}, "خلاصه")
	if r.Rows[0]["kind"] != "جمع" || r.Rows[1]["kind"] != "سرفصل" || r.Rows[1]["value"] != nil {
		t.Fatalf("statement rows: %v", r.Rows)
	}
	if !strings.Contains(FormatCell(1234567.0, "AMOUNT"), "۱") ||
		strings.Contains(FormatCell(1234567.0, "AMOUNT"), "ریال") {
		t.Fatalf("AMOUNT format: %s", FormatCell(1234567.0, "AMOUNT"))
	}
}

func TestJalaliMonthLabel(t *testing.T) {
	// 2025-04-15 → فروردین ۱۴۰۴
	if got := jalaliMonthLabel("2025-04"); got != "فروردین ۱۴۰۴" {
		t.Fatalf("jalali month: %s", got)
	}
	if got := jalaliMonthLabel("bad"); got != "bad" {
		t.Fatalf("bad key passthrough: %s", got)
	}
}

func TestLedgerBucketsDisjoint(t *testing.T) {
	// Canonical vocabulary: debt ∩ credit = ∅, union = known types.
	seen := map[string]bool{}
	for _, typ := range finance.DebtLedgerTypes {
		seen[typ] = true
	}
	for _, typ := range finance.CreditLedgerTypes {
		if seen[typ] {
			t.Fatalf("type %s in both debt and credit", typ)
		}
		seen[typ] = true
	}
	if len(seen) != len(knownTxnTypes) {
		t.Fatalf("known=%d union=%d", len(knownTxnTypes), len(seen))
	}
}

func TestParseTermSelection(t *testing.T) {
	got := parseTermSelection("14031-14033، ۱۴۰۳۵؛ abc 12")
	want := []string{"14031", "14032", "14033", "14035"}
	if len(got) != len(want) {
		t.Fatalf("terms: %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("terms: %v", got)
		}
	}
	if got := parseTermSelection("14035 تا 14031"); len(got) != 5 || got[0] != "14031" {
		t.Fatalf("reversed range: %v", got)
	}
	if got := parseTermSelection("10000-99999"); len(got) != 0 {
		t.Fatalf("huge range must be rejected: %v", got)
	}
}

func TestResolveExtraColumns(t *testing.T) {
	existing := []Column{{Key: "code"}, {Key: "y"}}
	extras := resolveExtraColumns("total-payments", "nc,gender,y,unknown,nc,faculty", existing)
	keys := []string{}
	for _, e := range extras {
		keys = append(keys, e.key)
	}
	if strings.Join(keys, ",") != "nc,gender,faculty" {
		t.Fatalf("extras: %v", keys)
	}
	if resolveExtraColumns("sales-report", "nc", existing) != nil {
		t.Fatal("non-roster kind must get no extras")
	}
	rows := []map[string]any{{"gender": "FEMALE", "st": "ACTIVE", "quotaType": ""}}
	applyExtraLabels(rows, []extraColDef{
		{key: "gender", label: "gender"}, {key: "st", label: "status"}, {key: "quotaType", label: "quota"}})
	if rows[0]["gender"] != "زن" || rows[0]["st"] != "در حال تحصیل" || rows[0]["quotaType"] != "عادی" {
		t.Fatalf("labels: %v", rows[0])
	}
}
