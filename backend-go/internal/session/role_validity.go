// ═══ Role validity window — port of afagh-next/src/lib/role-validity-core.ts ═══
//
// Contract (migration 0182_role_validity, user_roles.validFrom/validUntil):
//   - both nil ⇒ no time limit (previous behavior, active)
//   - validFrom in the future (now < validFrom) ⇒ not yet active
//   - validUntil reached/passed (now >= validUntil) ⇒ expired/inactive;
//     the exact validUntil instant itself counts as expired
//   - valid window: validFrom <= now < validUntil
//   - invalid range (validUntil <= validFrom) ⇒ inactive (fail-safe)
package session

import "time"

// IsRoleActive mirrors isRoleActive in role-validity-core.ts.
func IsRoleActive(validFrom, validUntil *time.Time, now time.Time) bool {
	if now.IsZero() {
		return false
	}
	if validFrom != nil && validUntil != nil && !validUntil.After(*validFrom) {
		return false
	}
	if validFrom != nil && now.Before(*validFrom) {
		return false
	}
	if validUntil != nil && !now.Before(*validUntil) {
		return false
	}
	return true
}

// HasInvalidValidityRange mirrors hasInvalidValidityRange (validUntil <= validFrom).
func HasInvalidValidityRange(validFrom, validUntil *time.Time) bool {
	if validFrom == nil || validUntil == nil {
		return false
	}
	return !validUntil.After(*validFrom)
}

// RoleExpiryStatus mirrors roleExpiryInfo's Persian status label.
func RoleExpiryStatus(validFrom, validUntil *time.Time, now time.Time) string {
	if validFrom == nil && validUntil == nil {
		return "بدون محدودیت"
	}
	if HasInvalidValidityRange(validFrom, validUntil) {
		return "منقضی"
	}
	if validFrom != nil && now.Before(*validFrom) {
		return "شروع‌نشده"
	}
	if validUntil != nil && !now.Before(*validUntil) {
		return "منقضی"
	}
	return "فعال"
}
