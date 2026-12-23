// ═══ «این دستگاه را به خاطر بسپار» — port of rememberDeviceDays in auth.ts ═══
//
// Migration 0166 (sessions.rememberDevice): a remembered session lives for
// SESSION_REMEMBER_DAYS days instead of the absolute 4-hour cap, is exempt
// from the idle lock and long-absence expiry, and is not invalidated by a
// login on another device. SESSION_REMEMBER_DAYS = 0 removes the option
// from the login page entirely; the cap is 365 days so a session never
// becomes effectively eternal.
package authn

import (
	"context"
	"math"
)

// SettingsReader is the minimal settings dependency (SESSION_REMEMBER_DAYS).
type SettingsReader interface {
	GetNumber(ctx context.Context, key string, fallback float64) float64
}

// ClampRememberDays mirrors rememberDeviceDays' numeric contract:
// non-finite or <= 0 ⇒ 0 (option hidden); otherwise floor, capped at 365.
func ClampRememberDays(n float64) int {
	if math.IsNaN(n) || math.IsInf(n, 0) || n <= 0 {
		return 0
	}
	days := int(math.Floor(n))
	if days > 365 {
		return 365
	}
	return days
}

// RememberDeviceDays reads SESSION_REMEMBER_DAYS (default 30, same as
// settings.ts). Without a settings store the Next default applies.
func (s *Service) RememberDeviceDays(ctx context.Context) int {
	if s.Settings == nil {
		return ClampRememberDays(30)
	}
	return ClampRememberDays(s.Settings.GetNumber(ctx, "SESSION_REMEMBER_DAYS", 30))
}

// sessionTTL resolves the effective session lifetime: remembered only when
// the user asked AND the setting allows it (days > 0); otherwise the normal
// absolute cap. Returns (ttlSeconds, rememberEffective).
func sessionTTL(remember bool, rememberDays, sessionMaxHours int) (int, bool) {
	if remember && rememberDays > 0 {
		return rememberDays * 86400, true
	}
	return sessionMaxHours * 3600, false
}

// deleteOtherSessionsSQL is the anti-fixation cleanup at issue time. Only
// ordinary sessions are deleted: a remembered session (personal phone/PC)
// must survive a login on another device — the documented contract in
// schema.ts/settings.ts ("ورود روی دستگاه دیگر آن را نمی‌بندد"). Note the
// literal Next issueSessionFor deletes ALL sessions when the new login does
// not itself check "remember"; that contradicts its own documented contract,
// so the Go port follows the contract.
const deleteOtherSessionsSQL = `delete from sessions where "userId" = $1 and coalesce("rememberDevice",0) = 0`
