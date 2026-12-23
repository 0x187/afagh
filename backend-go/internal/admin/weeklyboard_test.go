package admin

import "testing"

func TestResolveHourAxis(t *testing.T) {
	cases := []struct {
		from, to, df, dt string
		wf, wt           int
	}{
		{"", "", "8", "20", 8, 20},
		{"7", "16", "8", "20", 7, 16},
		{"", "", "", "", 8, 20},
		{"0", "24", "8", "18", 8, 18}, // span >18 → settings axis
		{"x", "y", "9", "17", 9, 17},
		{"10", "10", "8", "20", 8, 20}, // span <1 → settings axis
	}
	for _, c := range cases {
		if f, to := resolveHourAxis(c.from, c.to, c.df, c.dt); f != c.wf || to != c.wt {
			t.Fatalf("%+v → %d,%d want %d,%d", c, f, to, c.wf, c.wt)
		}
	}
}

func TestProfDisplay(t *testing.T) {
	// defaults: title on, firstname on, short honor, gender honor off
	if got := profDisplay("مرضیه", "میکی", "استادیار", "FEMALE", "", true, true, true, true, false); got != "دکتر مرضیه میکی" {
		t.Fatalf("got %q", got)
	}
	if got := profDisplay("مرضیه", "میکی", "استادیار", "FEMALE", "", true, false, true, true, false); got != "دکتر میکی" {
		t.Fatalf("got %q", got)
	}
	if got := profDisplay("علی", "رضایی", "مربی", "MALE", "", true, true, true, true, true); got != "آقای مهندس علی رضایی" {
		t.Fatalf("got %q", got)
	}
	if got := profDisplay("علی", "رضایی", "مربی", "MALE", "", true, true, false, false, true); got != "جناب آقای علی رضایی" {
		t.Fatalf("got %q", got)
	}
	if got := profDisplay("سارا", "احمدی", "دانشیار", "", "سرکار خانم", true, true, false, true, true); got != "سرکار خانم دکتر سارا احمدی" {
		t.Fatalf("got %q", got)
	}
	if got := profDisplay("سارا", "احمدی", "دانشیار", "FEMALE", "", false, true, true, true, true); got != "سارا احمدی" {
		t.Fatalf("got %q", got)
	}
}
