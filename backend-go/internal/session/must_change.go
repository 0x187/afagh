package session

import (
	"context"
	"strings"
)

// Forced password change enforcement — port of mustChangeEnforced in
// afagh-next/src/lib/auth.ts:
//
//   - staff (any role mix that is not student-only) are always enforced;
//   - for a pure student, the STUDENT_FORCE_PASSWORD_CHANGE setting decides
//     (default on = previous behavior);
//   - when the setting cannot be read, enforcement stays on (fail-safe).
//
// Note the two Next call sites differ in the role list they pass:
// getSessionUser passes validity-filtered active roles, issueSessionFor
// passes all of the user's roles. Both are replicated at their call sites.

// BoolSettings is the minimal settings dependency (settings.Store).
type BoolSettings interface {
	Get(ctx context.Context, key string) (string, error)
}

// SetSettings wires the settings store used for STUDENT_FORCE_PASSWORD_CHANGE.
// Without it, enforcement defaults to on (the Next default / error path).
func (s *Store) SetSettings(settings BoolSettings) { s.settings = settings }

// MustChangeEnforced is the pure mustChangeEnforced decision given the
// STUDENT_FORCE_PASSWORD_CHANGE value.
func MustChangeEnforced(roles []string, studentForcePasswordChange bool) bool {
	studentOnly := len(roles) > 0
	for _, r := range roles {
		if r != "STUDENT" {
			studentOnly = false
			break
		}
	}
	if !studentOnly {
		return true
	}
	return studentForcePasswordChange
}

// mustChangeEnforced reads the setting (default/error ⇒ enforced).
func (s *Store) mustChangeEnforced(ctx context.Context, roles []string) bool {
	studentOnly := len(roles) > 0
	for _, r := range roles {
		if r != "STUDENT" {
			studentOnly = false
			break
		}
	}
	if !studentOnly {
		return true
	}
	if s.settings == nil {
		return true
	}
	raw, err := s.settings.Get(ctx, "STUDENT_FORCE_PASSWORD_CHANGE")
	if err != nil {
		return true // getBool(...).catch(() => true)
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}
