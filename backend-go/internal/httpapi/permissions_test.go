package httpapi

import (
	"context"
	"testing"

	"backend-go/internal/session"
)

// requireRoleOrPermission decision: ADMIN always, listed role as before,
// permission additive only.
func TestRoleOrPermissionAllowed(t *testing.T) {
	finance := []string{"ADMIN", "FINANCE", "FINANCE_EXPERT"}
	cases := []struct {
		name string
		user *session.User
		perm bool
		want bool
	}{
		{"admin always", &session.User{Roles: []string{"ADMIN"}}, false, true},
		{"listed role unchanged", &session.User{Roles: []string{"FINANCE_EXPERT"}}, false, true},
		{"unlisted role no perm", &session.User{Roles: []string{"EDU_EXPERT"}}, false, false},
		{"unlisted role with perm", &session.User{Roles: []string{"EDU_EXPERT"}}, true, true},
		{"no roles with perm", &session.User{Roles: []string{}}, true, true},
		{"no roles no perm", &session.User{Roles: []string{}}, false, false},
		{"nil user", nil, true, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := roleOrPermissionAllowed(tc.user, finance, tc.perm); got != tc.want {
				t.Fatalf("got %v want %v", got, tc.want)
			}
		})
	}
	// ADMIN passes even when not in the allowed list (Next hasRole).
	if !roleOrPermissionAllowed(&session.User{Roles: []string{"ADMIN"}}, []string{"EDU_EXPERT"}, false) {
		t.Fatal("ADMIN must always pass requireRoleOrPermission")
	}
}

// Permission lookup fails closed without a pool / codes.
func TestUserHasAnyPermissionFailClosed(t *testing.T) {
	ctx := context.Background()
	if userHasAnyPermission(ctx, nil, 1, permFinancePayments) {
		t.Fatal("nil pool must deny the permission path")
	}
	if userHasAnyPermission(ctx, nil, 0, permFinancePayments) {
		t.Fatal("invalid user must deny")
	}
	if userHasAnyPermission(ctx, nil, 1, nil) {
		t.Fatal("no codes must deny")
	}
}
