package reports

import "testing"

func TestCatalog(t *testing.T) {
	if len(AllReportKinds) != 106 {
		t.Fatalf("catalog size = %d, want 106", len(AllReportKinds))
	}
	seen := map[string]bool{}
	for _, k := range AllReportKinds {
		if seen[k] {
			t.Fatalf("duplicate kind %s", k)
		}
		seen[k] = true
		if !IsReportKind(k) {
			t.Fatalf("IsReportKind(%s) = false", k)
		}
	}
	if IsReportKind("proposal-cap") || IsReportKind("") {
		t.Fatal("non-catalog kind accepted")
	}
	for _, k := range []string{"tuition", "gl-balance-sheet", "semester-detail", "sales-report"} {
		if ReportCenter(k) != "finance" {
			t.Fatalf("ReportCenter(%s) != finance", k)
		}
	}
	for _, k := range []string{"active-term", "prof-formation-summary", "defenses"} {
		if ReportCenter(k) != "edu" {
			t.Fatalf("ReportCenter(%s) != edu", k)
		}
	}
	// Every finance kind must be in the catalog.
	for k := range financeKinds {
		if !seen[k] {
			t.Fatalf("finance kind %s not in catalog", k)
		}
	}
}
