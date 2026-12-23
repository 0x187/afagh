package edu

import "testing"

func TestAttendanceMergedGroupKey(t *testing.T) {
	shared := " abc "
	if key, ok := AttendanceMergedGroupKey(&shared, nil); !ok || key != "K:abc" {
		t.Fatalf("shared key=%q ok=%v", key, ok)
	}
	day, room := 2, int64(7)
	start, end := "8:00:00", "10:00:00"
	key, ok := AttendanceMergedGroupKey(nil, []attendanceSlot{
		{DayOfWeek: &day, StartTime: &start, EndTime: &end, RoomID: &room},
		{DayOfWeek: &day, StartTime: &start, EndTime: &end, RoomID: &room},
	})
	if !ok || key != "S:2|08:00|10:00|7" {
		t.Fatalf("slot key=%q ok=%v", key, ok)
	}
	if _, ok := AttendanceMergedGroupKey(nil, nil); ok {
		t.Fatal("empty slots must not merge")
	}
}

func TestAttendanceJalaliShortAndCodeSort(t *testing.T) {
	if got := AttendanceJalaliShort("۱۴۰۵-۱-۲"); got != "01/02" {
		t.Fatalf("jalaliShort=%q", got)
	}
	if naturalCodeCompare("4012", "40110") >= 0 {
		t.Fatal("numeric code sort should place 4012 before 40110")
	}
}
