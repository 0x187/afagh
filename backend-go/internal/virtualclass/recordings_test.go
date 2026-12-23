package virtualclass

import "testing"

func TestCanViewRecording(t *testing.T) {
	one, two := int64(1), int64(2)
	cases := []struct {
		role            string
		userUni, clsUni *int64
		prof, student   bool
		want            bool
	}{
		{"ADMIN", &one, &one, false, false, true},
		{"ADMIN", &one, &two, false, false, false},
		{"ADMIN", &one, nil, false, false, false},
		{"ADMIN", nil, &one, false, false, false},
		{"PROFESSOR", &one, &one, true, false, true},
		{"PROFESSOR", &one, &one, false, false, false},
		{"STUDENT", &one, &one, false, true, true},
		{"STUDENT", &one, &one, true, false, false},
		{"OTHER", &one, &one, true, true, false},
	}
	for i, c := range cases {
		if got := CanViewRecording(c.role, c.userUni, c.clsUni, c.prof, c.student); got != c.want {
			t.Fatalf("case %d: got %v want %v", i, got, c.want)
		}
	}
}
