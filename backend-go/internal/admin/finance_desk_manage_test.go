package admin

import (
	"testing"

	"backend-go/internal/finance"
)

func sp(s string) *string { return &s }
func ip(i int) *int       { return &i }

func TestFormulaTermPool(t *testing.T) {
	base := finance.FormulaLike{ID: 1}
	rangedIn := finance.FormulaLike{ID: 2}
	rangedOut := finance.FormulaLike{ID: 3}
	ranged := map[int64][2]*string{
		2: {sp("14051"), sp("14052")},
		3: {sp("14061"), nil},
	}
	pool := formulaTermPool([]finance.FormulaLike{base, rangedIn, rangedOut},
		ranged, nil, nil, nil, sp("14051"))
	if len(pool) != 1 || pool[0].ID != 2 {
		t.Fatalf("ranged in-window must win, got %+v", pool)
	}
	pool = formulaTermPool([]finance.FormulaLike{base, rangedOut},
		ranged, nil, nil, nil, sp("14051"))
	if len(pool) != 1 || pool[0].ID != 1 {
		t.Fatalf("out-of-window ranged excluded, base used, got %+v", pool)
	}
	pool = formulaTermPool([]finance.FormulaLike{base, rangedIn},
		ranged, nil, nil, nil, nil)
	if len(pool) != 1 || pool[0].ID != 1 {
		t.Fatalf("unknown term code excludes ranged, got %+v", pool)
	}
	// Entry-year mismatch removes ranged from matched set.
	rangedIn.EntryYearFrom = ip(1405)
	pool = formulaTermPool([]finance.FormulaLike{base, rangedIn},
		ranged, nil, nil, ip(1403), sp("14051"))
	if len(pool) != 1 || pool[0].ID != 1 {
		t.Fatalf("entry mismatch must not prefer ranged, got %+v", pool)
	}
}

func TestDeskManageHelpers(t *testing.T) {
	if clampPercent(-5) != 0 || clampPercent(150) != 100 || clampPercent(42.5) != 42.5 {
		t.Fatal("clampPercent")
	}
	if !fixedCapExceeded(1000, 900, 200) || fixedCapExceeded(1000, 800, 200) {
		t.Fatal("fixedCapExceeded")
	}
	if !sponsorshipStatusAllowed("PENDING", "CONFIRMED") ||
		!sponsorshipStatusAllowed("CONFIRMED", "PAID") ||
		sponsorshipStatusAllowed("PAID", "CONFIRMED") ||
		sponsorshipStatusAllowed("CONFIRMED", "REJECTED") {
		t.Fatal("sponsorshipStatusAllowed")
	}
}
