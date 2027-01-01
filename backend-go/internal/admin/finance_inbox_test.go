package admin

import (
	"fmt"
	"testing"
)

// Term scope: only a positive id scopes; nil/zero/negative = all terms
// (upstream termConds), and the SQL fragment binds the term as $2.
func TestFinanceTermScope(t *testing.T) {
	if financeTermScope(nil) != nil {
		t.Fatal("nil term must be unscoped")
	}
	for _, v := range []int64{0, -3} {
		if financeTermScope(&v) != nil {
			t.Fatalf("term %d must be unscoped", v)
		}
	}
	term := int64(7)
	if got := financeTermScope(&term); got == nil || *got != 7 {
		t.Fatalf("term 7 scope = %v", got)
	}
	if financeTermCond(nil) != "" {
		t.Fatal("unscoped cond must be empty")
	}
	if financeTermCond(&term) != ` and "termId" = $2` {
		t.Fatalf("scoped cond = %q", financeTermCond(&term))
	}
	if args := financeAggArgs([]int64{1, 2}, nil); len(args) != 1 {
		t.Fatalf("unscoped args = %v", args)
	}
	if args := financeAggArgs([]int64{1, 2}, &term); len(args) != 2 || args[1] != int64(7) {
		t.Fatalf("scoped args = %v", args)
	}
}

// Page size clamp is upstream's (default 50, max 2000) and never negative
// offset; it caps the page only, not the population (next test).
func TestNormalizeFinancePage(t *testing.T) {
	for _, tc := range []struct{ limit, offset, wantLimit, wantOffset int }{
		{0, 0, 50, 0}, {-1, -5, 50, 0}, {50, 100, 50, 100}, {99999, 0, 2000, 0},
	} {
		l, o := normalizeFinancePage(tc.limit, tc.offset)
		if l != tc.wantLimit || o != tc.wantOffset {
			t.Fatalf("normalize(%d,%d) = %d,%d want %d,%d", tc.limit, tc.offset, l, o, tc.wantLimit, tc.wantOffset)
		}
	}
}

// No hard 2000-row cap: with 5000 students the totals, debtor count and
// last page all cover the full population, and the debtor filter runs
// before the page slice (upstream order).
func TestApplyFinanceWorklistBeyond2000(t *testing.T) {
	rows := make([]FinanceStudentRow, 0, 5000)
	for i := 0; i < 5000; i++ {
		balance := float64(i) // 0..4999; debtors = 4999
		rows = append(rows, FinanceStudentRow{
			StudentID: int64(i + 1), StudentCode: fmt.Sprintf("%05d", i),
			Charges: balance, Balance: balance,
		})
	}
	page, totals, total, debtorTotal := applyFinanceWorklist(rows, false, 50, 4950)
	if total != 5000 || debtorTotal != 4999 || totals.StudentCount != 5000 || totals.DebtorCount != 4999 {
		t.Fatalf("total=%d debtorTotal=%d totals=%+v", total, debtorTotal, totals)
	}
	if totals.Charges != 4999*5000/2 {
		t.Fatalf("charges total = %v, want full-population sum", totals.Charges)
	}
	if len(page) != 50 || page[0].Balance != 49 || page[49].Balance != 0 {
		t.Fatalf("last page = %d rows, first/last balance %v/%v", len(page), page[0].Balance, page[len(page)-1].Balance)
	}

	// Debtor filter before slicing: first debtor page is the top balances,
	// totals cover all 4999 debtors, not just the page.
	page, totals, total, _ = applyFinanceWorklist(rows, true, 50, 0)
	if total != 4999 || len(page) != 50 || page[0].Balance != 4999 || page[49].Balance != 4950 {
		t.Fatalf("debtor page total=%d len=%d first=%v", total, len(page), page[0].Balance)
	}
	if totals.Charges != 4999*5000/2 {
		t.Fatalf("debtor charges total = %v", totals.Charges)
	}

	// Offset beyond the end: empty page, totals still exact (handler
	// re-requests the last page).
	page, _, total, _ = applyFinanceWorklist(rows, false, 50, 999999)
	if len(page) != 0 || total != 5000 {
		t.Fatalf("beyond-end page len=%d total=%d", len(page), total)
	}
}
