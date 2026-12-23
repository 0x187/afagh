package authn

import (
	"context"
	"math"
	"strings"
	"testing"
)

type fakeSettings struct{ v float64 }

func (f fakeSettings) GetNumber(_ context.Context, _ string, _ float64) float64 { return f.v }

// SESSION_REMEMBER_DAYS contract: 0 = option hidden, cap 365, floor.
func TestClampRememberDays(t *testing.T) {
	cases := []struct {
		in   float64
		want int
	}{
		{30, 30}, {0, 0}, {-5, 0}, {0.9, 0}, {1.9, 1},
		{365, 365}, {366, 365}, {10000, 365},
		{math.NaN(), 0}, {math.Inf(1), 0},
	}
	for _, tc := range cases {
		if got := ClampRememberDays(tc.in); got != tc.want {
			t.Fatalf("ClampRememberDays(%v)=%d want %d", tc.in, got, tc.want)
		}
	}
}

func TestRememberDeviceDaysSetting(t *testing.T) {
	s := &Service{}
	if got := s.RememberDeviceDays(context.Background()); got != 30 {
		t.Fatalf("no settings store ⇒ Next default 30, got %d", got)
	}
	s.Settings = fakeSettings{v: 0}
	if got := s.RememberDeviceDays(context.Background()); got != 0 {
		t.Fatalf("SESSION_REMEMBER_DAYS=0 ⇒ off, got %d", got)
	}
	s.Settings = fakeSettings{v: 90}
	if got := s.RememberDeviceDays(context.Background()); got != 90 {
		t.Fatalf("got %d want 90", got)
	}
}

// Remembered TTL only when asked AND allowed; otherwise the 4h absolute cap.
func TestSessionTTL(t *testing.T) {
	if ttl, eff := sessionTTL(true, 30, 4); ttl != 30*86400 || !eff {
		t.Fatalf("remembered: ttl=%d eff=%v", ttl, eff)
	}
	if ttl, eff := sessionTTL(true, 0, 4); ttl != 4*3600 || eff {
		t.Fatalf("setting off must ignore the checkbox: ttl=%d eff=%v", ttl, eff)
	}
	if ttl, eff := sessionTTL(false, 30, 4); ttl != 4*3600 || eff {
		t.Fatalf("not asked: ttl=%d eff=%v", ttl, eff)
	}
}

// A login must never delete remembered sessions (another device's personal
// session survives); only ordinary sessions are rotated.
func TestDeleteOtherSessionsPreservesRemembered(t *testing.T) {
	if !strings.Contains(deleteOtherSessionsSQL, `"rememberDevice"`) ||
		!strings.Contains(deleteOtherSessionsSQL, "= 0") {
		t.Fatalf("cleanup must be scoped to rememberDevice=0: %s", deleteOtherSessionsSQL)
	}
}
