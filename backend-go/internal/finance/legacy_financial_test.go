package finance

import "testing"

func TestLegacySubtotalIsSumOfRowBalances(t *testing.T) {
	// Row A debt 100, row B credit 30: subtotal debtBalance must be 100
	// (sum of row balances), NOT 70 (recomputed from debit-credit).
	raw := []LegacyCommonRow{
		{MosFacultyCode: "1", MosFaculty: "الف", EntryCode: "14011",
			LegacyAmounts: LegacyAmounts{Students: 1, Debit: 100, Credit: 0}},
		{MosFacultyCode: "1", MosFaculty: "الف", EntryCode: "14021",
			LegacyAmounts: LegacyAmounts{Students: 1, Debit: 0, Credit: 30}},
		{MosFacultyCode: "2", MosFaculty: "ب", EntryCode: "14011",
			LegacyAmounts: LegacyAmounts{Students: 2, Debit: 50, Credit: 50}},
	}
	rows, subs := GroupFacultyFinancial(raw)
	if len(rows) != 3 || len(subs) != 2 {
		t.Fatalf("rows=%d subs=%d", len(rows), len(subs))
	}
	if subs[0].DebtBalance != 100 || subs[0].CreditBalance != 30 {
		t.Fatalf("faculty subtotal balances = %d/%d, want 100/30 (sum of row balances)",
			subs[0].DebtBalance, subs[0].CreditBalance)
	}
	if subs[0].Debit != 100 || subs[0].Credit != 30 || subs[0].Students != 2 {
		t.Fatalf("faculty subtotal amounts = %+v", subs[0])
	}
	sem, grand := GroupSemesterFinancial(raw)
	if len(sem) != 2 {
		t.Fatalf("semester rows=%d", len(sem))
	}
	// 14011: debit 150 credit 50 -> debt 100; 14021: credit 30.
	if grand.DebtBalance != 100 || grand.CreditBalance != 30 {
		t.Fatalf("grand balances = %d/%d, want 100/30", grand.DebtBalance, grand.CreditBalance)
	}
}
