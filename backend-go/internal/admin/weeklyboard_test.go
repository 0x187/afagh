package admin

import "testing"

func TestBoardWeekType(t *testing.T) {
	str := func(s string) *string { return &s }
	cases := []struct {
		wp, st *string
		want   string
	}{
		{str("EVERY"), str("CLASS"), "ALL"},
		{str("ODD"), str("CLASS"), "ODD"},
		{str("even"), nil, "EVEN"},
		{str("BOTH"), nil, "BOTH"},
		{nil, str("ODD"), "ODD"},
		{str(""), str("EVEN"), "EVEN"},
		{nil, str("CLASS"), "ALL"},
		{nil, nil, "ALL"},
	}
	for _, c := range cases {
		if got := boardWeekType(c.wp, c.st); got != c.want {
			t.Errorf("boardWeekType(%v,%v)=%s want %s", c.wp, c.st, got, c.want)
		}
	}
}
