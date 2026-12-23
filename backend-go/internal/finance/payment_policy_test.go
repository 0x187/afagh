package finance

import "testing"

func TestEvaluatePaymentPolicy(t *testing.T) {
	// NONE always allowed, required 0.
	st := EvaluatePaymentPolicy(PolicyNone, 10_000_000, 5_000_000, 1_000_000, 0, 0, 0)
	if !st.Allowed || st.RequiredAmount != 0 || st.Error != nil {
		t.Fatalf("NONE = %+v", st)
	}
	// FIXED_TUITION: unpaid fixed blocks with required = remainder.
	st = EvaluatePaymentPolicy(PolicyFixedTuition, 0, 5_000_000, 0, 2_000_000, 0, 0)
	if st.Allowed || st.RequiredAmount != 3_000_000 || st.Error == nil {
		t.Fatalf("FIXED unpaid = %+v", st)
	}
	// FIXED_TUITION: paid in full allows.
	st = EvaluatePaymentPolicy(PolicyFixedTuition, 0, 5_000_000, 0, 5_000_000, 0, 0)
	if !st.Allowed || st.RequiredAmount != 0 {
		t.Fatalf("FIXED paid = %+v", st)
	}
	// FIXED_TUITION zero fixed + previous debt over threshold: blocked, null error (Next quirk).
	st = EvaluatePaymentPolicy(PolicyFixedTuition, 100, 0, 0, 0, 0, 0)
	if st.Allowed || st.Error != nil || st.RequiredAmount != 0 {
		t.Fatalf("FIXED zero+debt = %+v", st)
	}
	// Debt error takes precedence over fixed error.
	st = EvaluatePaymentPolicy(PolicyFixedTuition, 100, 5_000_000, 0, 0, 0, 50)
	if st.Allowed || st.Error == nil {
		t.Fatalf("FIXED debt-first = %+v", st)
	}
	// ADVANCE: required remainder; zero advance → debt gate only.
	st = EvaluatePaymentPolicy(PolicyAdvanceByDegree, 0, 0, 1_000_000, 0, 400_000, 0)
	if st.Allowed || st.RequiredAmount != 600_000 {
		t.Fatalf("ADVANCE = %+v", st)
	}
	st = EvaluatePaymentPolicy(PolicyAdvanceByDegree, 0, 0, 0, 0, 0, 0)
	if !st.Allowed {
		t.Fatalf("ADVANCE zero = %+v", st)
	}
	// PREVIOUS_DEBT_AND_NEW: either fixed or advance satisfies; required = max gap.
	st = EvaluatePaymentPolicy(PolicyPreviousDebtAndNew, 0, 5_000_000, 1_000_000, 0, 1_000_000, 0)
	if !st.Allowed {
		t.Fatalf("PREV advance satisfied = %+v", st)
	}
	if st.RequiredAmount != 5_000_000 {
		t.Fatalf("PREV required = %d, want 5000000 (max gap, Next formula)", st.RequiredAmount)
	}
	st = EvaluatePaymentPolicy(PolicyPreviousDebtAndNew, 0, 0, 0, 0, 0, 0)
	if st.Allowed || st.Error == nil {
		t.Fatalf("PREV neither defined still blocks = %+v", st)
	}
	// Rounding/clamping: negative inputs clamp to 0, fractions round.
	st = EvaluatePaymentPolicy(PolicyFixedTuition, -5, 100.6, 0, 50.4, 0, -1)
	if st.PreviousDebt != 0 || st.CurrentFixedTuition != 101 || st.FixedPaid != 50 {
		t.Fatalf("clamp/round = %+v", st)
	}
}

func TestDerivePolicyInputs(t *testing.T) {
	term := int64(7)
	other := int64(6)
	str := func(s string) *string { return &s }
	rows := []PolicyLedgerRow{
		{TermID: &other, TransactionType: str("TUITION_FIXED"), Amount: 1_000_000},
		{TermID: &other, TransactionType: str("PAYMENT"), Amount: 400_000},
		{TermID: nil, TransactionType: str("CHARGE"), Amount: 100_000},
		{TermID: &term, TransactionType: str("TUITION_FIXED"), Amount: 2_000_000},
		{TermID: &term, TransactionType: str("PAYMENT"), Amount: 2_500_000},
		{TermID: &term, TransactionType: str("TUITION_BATES_FIXED"), Amount: 100_000},
		{TermID: &term, TransactionType: str("PAYMENT"), Amount: -50_000}, // reversal subtracts
	}
	prev, fixedPaid, advancePaid := DerivePolicyInputs(rows, term, 2_000_000)
	if prev != 700_000 {
		t.Fatalf("previousDebt = %v, want 700000", prev)
	}
	if fixedPaid != 2_550_000 {
		t.Fatalf("fixedPaid = %v, want 2550000 (discounts count as credit)", fixedPaid)
	}
	if advancePaid != 550_000 {
		t.Fatalf("advancePaid = %v, want 550000", advancePaid)
	}
}
