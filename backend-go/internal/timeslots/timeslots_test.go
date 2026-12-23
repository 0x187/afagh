package timeslots

import "testing"

func TestBuildDefault(t *testing.T) {
	slots := Build(DefaultConfig)
	want := []struct {
		start, end string
		brk        bool
	}{
		{"08:00", "10:00", false}, {"10:00", "12:00", false},
		{"12:00", "13:30", true}, {"13:30", "15:30", false},
		{"15:30", "17:30", false}, {"17:30", "19:30", false},
	}
	if len(slots) != len(want) {
		t.Fatalf("slots=%v", slots)
	}
	for i, w := range want {
		if slots[i].ID != i+1 || slots[i].StartTime != w.start || slots[i].EndTime != w.end || slots[i].IsBreak != w.brk {
			t.Fatalf("slot %d = %+v want %v", i, slots[i], w)
		}
	}
	if slots[2].Label != "۱۲:۰۰ الی ۱۳:۳۰ (نماز و ناهار)" {
		t.Fatalf("break label %q", slots[2].Label)
	}
	if len(Teaching(slots)) != 5 {
		t.Fatal("teaching count")
	}
}

func TestBuildCustomGapNoBreak(t *testing.T) {
	cfg := FromSettings(map[string]string{
		"SCHEDULE_DAY_START": "07:00", "SCHEDULE_DAY_END": "12:00",
		"SCHEDULE_SLOT_MINUTES": "90", "SCHEDULE_GAP_MINUTES": "15",
		"SCHEDULE_BREAK_START": "", "SCHEDULE_BREAK_END": "",
	})
	slots := Build(cfg)
	want := [][2]string{{"07:00", "08:30"}, {"08:45", "10:15"}, {"10:30", "12:00"}}
	if len(slots) != len(want) {
		t.Fatalf("slots=%v", slots)
	}
	for i, w := range want {
		if slots[i].StartTime != w[0] || slots[i].EndTime != w[1] || slots[i].IsBreak {
			t.Fatalf("slot %d=%+v want %v", i, slots[i], w)
		}
	}
}

func TestBuildTruncatesAtBreakAndInvalidFallsBack(t *testing.T) {
	slots := Build(Config{DayStart: "08:00", DayEnd: "16:00", SlotMinutes: 150,
		BreakStart: "12:00", BreakEnd: "13:00", BreakLabel: "ناهار"})
	// 08:00-10:30, 10:30-12:00 (truncated), break, 13:00-15:30, tail 30m slot 15:30-16:00
	if len(slots) != 5 || slots[1].EndTime != "12:00" || !slots[2].IsBreak || slots[4].StartTime != "15:30" {
		t.Fatalf("slots=%v", slots)
	}
	bad := Build(Config{DayStart: "xx", DayEnd: "yy", SlotMinutes: 120})
	if len(bad) != 6 || bad[0].StartTime != "08:00" {
		t.Fatalf("fallback=%v", bad)
	}
	if errs := Validate(Config{DayStart: "25:00", DayEnd: "19:30", SlotMinutes: 10, GapMinutes: 99, BreakStart: "12:00"}); len(errs) != 4 {
		t.Fatalf("validate=%v", errs)
	}
}
