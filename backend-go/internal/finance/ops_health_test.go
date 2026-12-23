package finance

import (
	"strings"
	"testing"
	"time"
)

func ip64(i int64) *int64 { return &i }

func TestOpsNormalizeReference(t *testing.T) {
	if got := NormalizeOpsReference(" ۱۲۳-۴۵/۶ "); got != "123456" {
		t.Fatalf("got %q", got)
	}
	if got := NormalizeOpsReference("AB_c.d\\e"); got != "abcde" {
		t.Fatalf("got %q", got)
	}
}

func TestOpsChequeDetectors(t *testing.T) {
	due := time.Date(2026, 3, 20, 21, 0, 0, 0, time.UTC) // Tehran next day
	rows := []OpsChequeRow{
		{ID: 2, StudentID: 7, ChequeNo: sp("۱۲۳-۴"), Amount: OpsValText("1000"), DueDate: &due, Status: sp("PENDING")},
		{ID: 1, StudentID: 7, ChequeNo: sp("1234"), Amount: OpsValText("1000"), DueDate: &due, Status: sp("PENDING")},
		{ID: 3, StudentID: 7, ChequeNo: sp("999"), Amount: OpsValText("0"), DueDate: &due, Status: sp("PENDING")},
		{ID: 4, StudentID: 7, ChequeNo: sp("1234"), Amount: OpsValText("-5"), DueDate: &due, Status: sp("CANCELLED")},
	}
	findings := DetectSuspiciousCheques(rows, 0)
	if len(findings) != 2 {
		t.Fatalf("want 2 findings, got %d: %+v", len(findings), findings)
	}
	if findings[0].Code != "DUPLICATE_CHEQUE_REFERENCE" || *findings[0].Amount != 2000 {
		t.Fatalf("dup ref wrong: %+v", findings[0])
	}
	// amount+due group fully covered by ref group → suppressed; invalid remains.
	if findings[1].Code != "INVALID_CHEQUE_AMOUNT" {
		t.Fatalf("want invalid amount, got %+v", findings[1])
	}
	if findings[0].OccurredOn == nil || *findings[0].OccurredOn != "2026-03-21" {
		t.Fatalf("Tehran day wrong: %v", findings[0].OccurredOn)
	}
}

func TestOpsPaymentDetectors(t *testing.T) {
	now := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	rows := []OpsPaymentTxnRow{
		{ID: 1, StudentID: 5, Amount: OpsValText("500"), Status: sp("VERIFIED"), BankRefID: sp("R-1"), LedgerTxnID: ip64(10), VerifiedAt: &now},
		{ID: 2, StudentID: 5, Amount: OpsValText("500"), Status: sp("VERIFIED"), BankRefID: sp("r1"), LedgerTxnID: ip64(10), VerifiedAt: &now},
		{ID: 3, StudentID: 6, Amount: OpsValText("700"), Status: sp("VERIFIED"), Authority: sp("A3"), VerifiedAt: &now},
		{ID: 4, StudentID: 6, Amount: OpsValText("0"), Status: sp("FAILED"), CreatedAt: &now},
		{ID: 5, StudentID: 6, Amount: OpsValText("abc"), Status: sp("INITIATED"), CreatedAt: &now},
	}
	findings := DetectSuspiciousPaymentTransactions(rows, 0)
	codes := map[string]bool{}
	for _, f := range findings {
		codes[f.Code] = true
	}
	for _, want := range []string{"DUPLICATE_PAYMENT_BANK_REF", "SHARED_PAYMENT_LEDGER_TXN",
		"VERIFIED_WITHOUT_LEDGER", "INVALID_PAYMENT_AMOUNT"} {
		if !codes[want] {
			t.Fatalf("missing %s in %+v", want, findings)
		}
	}
	if codes["DUPLICATE_PAYMENT_SAME_DAY"] {
		t.Fatal("same-day should be covered by bank ref")
	}
}

func TestOpsLedgerDetectors(t *testing.T) {
	now := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	rows := []OpsLedgerPaymentRow{
		{ID: 1, StudentID: 5, Amount: OpsValText("500"), TransactionType: sp("PAYMENT"), ReceiptNo: sp("F-1"), DepositType: sp("CASH"), DepositDate: &now},
		{ID: 2, StudentID: 5, Amount: OpsValText("500"), TransactionType: sp("PAYMENT"), ReceiptNo: sp("f1"), DepositType: sp("CASH"), DepositDate: &now},
		{ID: 3, StudentID: 5, Amount: OpsValText("-500"), TransactionType: sp("PAYMENT"), DepositDate: &now},
		{ID: 4, StudentID: 5, Amount: OpsValText("-500"), TransactionType: sp("CHARGE"), DepositDate: &now},
	}
	findings := DetectSuspiciousLedgerPayments(rows, 0)
	if len(findings) != 2 || findings[0].Code != "DUPLICATE_LEDGER_RECEIPT" ||
		findings[1].Code != "INVALID_LEDGER_PAYMENT_AMOUNT" {
		t.Fatalf("unexpected: %+v", findings)
	}
}

func TestOpsFormulaHealth(t *testing.T) {
	if got := CheckTuitionFormulaHealth(nil, nil, nil, 0); len(got) != 1 || got[0].Code != "NO_ACTIVE_RULES" {
		t.Fatalf("no active: %+v", got)
	}
	deg := int64(1)
	yFrom, yTo := 1405, 1400
	rules := []OpsTuitionRuleRow{
		{ID: 1, Code: sp("A"), DegreeLevelID: &deg, EntryYearFrom: &yFrom, EntryYearTo: &yTo,
			FixedAmount: OpsValText("0"), PerUnitTheory: OpsValText("0"),
			PerUnitPractical: OpsValText("0"), PerUnitGeneral: OpsValText("0"),
			MinSummerUnits: OpsValText("6")},
		{ID: 2, Code: sp("a"), DegreeLevelID: &deg, FixedAmount: OpsValText("-1")},
	}
	ctxDeg := int64(99)
	contexts := []OpsTuitionContext{{Label: "ctx", DegreeLevelID: &ctxDeg}}
	findings := CheckTuitionFormulaHealth(rules, contexts, nil, 0)
	codes := map[string]bool{}
	for _, f := range findings {
		codes[f.Code] = true
	}
	for _, want := range []string{"INVALID_YEAR_RANGE", "MISSING_RULE_RATES",
		"INCOMPLETE_SUMMER_PARAMS", "INVALID_RULE_RATE", "DUPLICATE_RULE_CODE",
		"MISSING_RULE_FOR_CONTEXT"} {
		if !codes[want] {
			t.Fatalf("missing %s in %+v", want, findings)
		}
	}
}

func TestOpsReportSortAndCSV(t *testing.T) {
	now := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	uid := int64(3)
	report := BuildOpsHealthReport(OpsHealthInput{
		UniversityID: &uid,
		Cheques: []OpsChequeRow{
			{ID: 1, StudentID: 5, ChequeNo: sp("123"), StudentName: sp("=cmd"), Amount: OpsValText("0"), DueDate: &now, Status: sp("PENDING")},
		},
		TuitionRules: []OpsTuitionRuleRow{},
	})
	if report.Summary.Total != 2 || report.Summary.Cheque != 1 || report.Summary.Formula != 1 {
		t.Fatalf("summary: %+v", report.Summary)
	}
	// high severity first: NO_ACTIVE_RULES before medium cheque finding.
	if report.Findings[0].Code != "NO_ACTIVE_RULES" {
		t.Fatalf("sort: %+v", report.Findings)
	}
	csv := BuildOpsHealthCSV(report)
	if !strings.Contains(csv, "\r\n") || !strings.Contains(csv, "'=cmd") {
		t.Fatalf("csv guard missing: %q", csv)
	}
	if !strings.HasPrefix(csv, `"دسته","شدت","کد یافته"`) {
		t.Fatalf("csv header: %q", csv[:80])
	}
}
