package professor

import "testing"

func TestCoTaughtRatiosFromShares(t *testing.T) {
	// Not co-taught: fewer than two instructors → nil ratios (sheet falls
	// back to the upstream 60/40 default only in this case).
	for _, shares := range [][]float64{nil, {}, {70}} {
		if th, lab := coTaughtRatiosFromShares(shares); th != nil || lab != nil {
			t.Errorf("shares %v → (%v,%v), want nil,nil", shares, th, lab)
		}
	}
	// Real ratio: lead share is theory, remainder is lab (upstream
	// coTaughtDetails), regardless of row order.
	th, lab := coTaughtRatiosFromShares([]float64{30, 70})
	if th == nil || lab == nil || *th != 0.7 || *lab < 0.299 || *lab > 0.301 {
		t.Fatalf("70/30 → (%v,%v)", th, lab)
	}
	th, lab = coTaughtRatiosFromShares([]float64{75, 25, 10})
	if *th != 0.75 || *lab != 0.25 {
		t.Fatalf("75 lead → (%v,%v)", *th, *lab)
	}
	// Out-of-range shares clamp to 0..1.
	th, lab = coTaughtRatiosFromShares([]float64{120, 10})
	if *th != 1 || *lab != 0 {
		t.Fatalf("clamp high → (%v,%v)", *th, *lab)
	}
	th, lab = coTaughtRatiosFromShares([]float64{-5, -10})
	if *th != 0 || *lab != 1 {
		t.Fatalf("clamp low → (%v,%v)", *th, *lab)
	}
}
