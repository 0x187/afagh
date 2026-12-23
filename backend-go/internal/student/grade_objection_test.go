package student

import (
	"testing"
	"time"
)

func TestGradeObjectionDeadline(t *testing.T) {
	loc := time.UTC
	announced := time.Date(2026, 1, 10, 15, 0, 0, 0, loc)
	d := gradeObjectionDeadline("", &announced, 10, loc)
	if d == nil || d.Day() != 20 || d.Hour() != 23 || d.Minute() != 59 {
		t.Fatalf("window deadline: %v", d)
	}
	d = gradeObjectionDeadline("2026-02-01", &announced, 10, loc)
	if d == nil || d.Month() != 2 || d.Day() != 1 {
		t.Fatalf("explicit deadline: %v", d)
	}
	if gradeObjectionDeadline("", nil, 10, loc) != nil {
		t.Fatal("no announcedAt must be nil")
	}
	if objectionWindowDays("2", "کارشناسی") != 10 || objectionWindowDays("3", "کارشناسی ارشد") != 20 ||
		objectionWindowDays("PHD", "") != 20 || objectionWindowDays("", "دکتری") != 20 {
		t.Fatal("window days by level")
	}
}
