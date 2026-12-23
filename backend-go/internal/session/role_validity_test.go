package session

import (
	"testing"
	"time"
)

func tp(t time.Time) *time.Time { return &t }

// Port of the role-validity-core contract (0182): window validFrom <= now < validUntil.
func TestIsRoleActive(t *testing.T) {
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	hour := time.Hour
	cases := []struct {
		name       string
		from, til  *time.Time
		wantActive bool
		wantStatus string
	}{
		{"no limit", nil, nil, true, "بدون محدودیت"},
		{"inside window", tp(now.Add(-hour)), tp(now.Add(hour)), true, "فعال"},
		{"from exactly now", tp(now), nil, true, "فعال"},
		{"not yet started", tp(now.Add(hour)), nil, false, "شروع‌نشده"},
		{"until exactly now is expired", nil, tp(now), false, "منقضی"},
		{"expired", nil, tp(now.Add(-hour)), false, "منقضی"},
		{"only from in past", tp(now.Add(-hour)), nil, true, "فعال"},
		{"only until in future", nil, tp(now.Add(hour)), true, "فعال"},
		{"invalid range until==from", tp(now), tp(now), false, "منقضی"},
		{"invalid range until<from", tp(now.Add(hour)), tp(now.Add(-hour)), false, "منقضی"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := IsRoleActive(tc.from, tc.til, now); got != tc.wantActive {
				t.Fatalf("IsRoleActive=%v want %v", got, tc.wantActive)
			}
			if got := RoleExpiryStatus(tc.from, tc.til, now); got != tc.wantStatus {
				t.Fatalf("RoleExpiryStatus=%q want %q", got, tc.wantStatus)
			}
		})
	}
	if IsRoleActive(nil, nil, time.Time{}) {
		t.Fatal("zero now must be inactive (NaN guard in TS)")
	}
	if !HasInvalidValidityRange(tp(now), tp(now)) || HasInvalidValidityRange(nil, tp(now)) {
		t.Fatal("HasInvalidValidityRange mismatch")
	}
}
