package session

import (
	"context"
	"errors"
	"testing"
)

type fakeSettings struct {
	v   string
	err error
}

func (f fakeSettings) Get(context.Context, string) (string, error) { return f.v, f.err }

func TestMustChangeEnforced(t *testing.T) {
	cases := []struct {
		roles []string
		force bool
		want  bool
	}{
		{[]string{"STUDENT"}, true, true},
		{[]string{"STUDENT"}, false, false},
		{[]string{"STUDENT", "STUDENT"}, false, false},
		{[]string{"STUDENT", "PROFESSOR"}, false, true},
		{[]string{"ADMIN"}, false, true},
		{nil, false, true},
		{[]string{}, false, true},
	}
	for _, c := range cases {
		if got := MustChangeEnforced(c.roles, c.force); got != c.want {
			t.Errorf("roles=%v force=%v: got %v want %v", c.roles, c.force, got, c.want)
		}
	}
}

func TestMustChangeEnforcedSettingRead(t *testing.T) {
	ctx := context.Background()
	student := []string{"STUDENT"}
	if !(&Store{}).mustChangeEnforced(ctx, student) {
		t.Error("no settings store must enforce (Next default)")
	}
	if (&Store{settings: fakeSettings{v: "false"}}).mustChangeEnforced(ctx, student) {
		t.Error("setting off must exempt pure students")
	}
	if !(&Store{settings: fakeSettings{err: errors.New("x")}}).mustChangeEnforced(ctx, student) {
		t.Error("setting read error must enforce (catch => true)")
	}
	if !(&Store{settings: fakeSettings{v: "false"}}).mustChangeEnforced(ctx, []string{"PROFESSOR"}) {
		t.Error("staff always enforced")
	}
}
