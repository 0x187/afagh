package edu

import (
	"testing"
	"time"
)

func TestExamDayJalaliKeyAndStart(t *testing.T) {
	key, ok := ExamDayJalaliKey("۱۴۰۵/۱/۲")
	if !ok || key != "1405-01-02" {
		t.Fatalf("key=%q ok=%v", key, ok)
	}
	if _, ok := ExamDayJalaliKey("1405.01.02"); ok {
		t.Fatal("dot date must not produce a hall key, matching the reference")
	}
	start, ok := ParseExamDayStart("1405.01.02")
	if !ok {
		t.Fatal("dot date should parse for the online range")
	}
	// 1405/01/02 Jalali = 2026-03-22 Gregorian; Tehran midnight = 20:30 UTC prior day.
	want := time.Date(2026, 3, 21, 20, 30, 0, 0, time.UTC)
	if !start.Equal(want) {
		t.Fatalf("start=%s want %s", start, want)
	}
	if _, ok := ParseExamDayStart("1405/13/01"); ok {
		t.Fatal("month 13 must be invalid")
	}
}

func TestExamDayFiltersAndSlots(t *testing.T) {
	f := normalizeExamDayFilters(" ریاضی ", "08:00", "hall", "empty")
	if f.Q != "ریاضی" || f.Only != "HALL" || f.Load != "EMPTY" {
		t.Fatalf("filters=%+v", f)
	}
	slots := examDaySlots([]string{"10:00", "08:00", "10:00", ""})
	if len(slots) != 2 || slots[0] != "08:00" || slots[1] != "10:00" {
		t.Fatalf("slots=%v", slots)
	}
}
