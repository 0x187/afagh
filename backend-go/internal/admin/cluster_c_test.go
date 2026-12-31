package admin

import (
	"strings"
	"testing"
	"time"
)

func TestNormalizeDeptKindAndValidate(t *testing.T) {
	if normalizeDeptKind("GENERAL") != "GENERAL" || normalizeDeptKind("x") != "ACADEMIC" || normalizeDeptKind("") != "ACADEMIC" {
		t.Fatal("kind coercion wrong")
	}
	if _, err := validateDepartmentInput("  ", 1); err == nil {
		t.Fatal("empty department name accepted")
	}
	if _, err := validateDepartmentInput("گروه", 0); err == nil {
		t.Fatal("missing faculty accepted")
	}
	if name, err := validateDepartmentInput(" گروه ریاضی ", 2); err != nil || name != "گروه ریاضی" {
		t.Fatalf("valid department rejected: %q %v", name, err)
	}
}

func TestOrphanPaging(t *testing.T) {
	if p, n := orphanPaging(0, 0); p != 1 || n != 20 {
		t.Fatalf("defaults wrong: %d %d", p, n)
	}
	if p, n := orphanPaging(3, 500); p != 3 || n != 100 {
		t.Fatalf("clamp wrong: %d %d", p, n)
	}
}

func TestParseJalaliDateInput(t *testing.T) {
	if v, err := parseJalaliDateInput(nil); v != nil || err != nil {
		t.Fatal("nil must mean no limit")
	}
	empty := "  "
	if v, err := parseJalaliDateInput(&empty); v != nil || err != nil {
		t.Fatal("empty must mean no limit")
	}
	// 1405/01/01 = 2026-03-21
	in := "۱۴۰۵/۰۱/۰۱"
	v, err := parseJalaliDateInput(&in)
	if err != nil || v == nil {
		t.Fatalf("jalali parse failed: %v", err)
	}
	if v.Year() != 2026 || v.Month() != time.March || v.Day() != 21 {
		t.Fatalf("jalali conversion wrong: %v", v)
	}
	bad := "1405/13/01"
	if _, err := parseJalaliDateInput(&bad); err == nil {
		t.Fatal("month 13 accepted")
	}
	badDay := "1404/12/30" // 1404 is not a leap year → Esfand has 29 days
	if _, err := parseJalaliDateInput(&badDay); err == nil {
		t.Fatal("Esfand 30 in a non-leap year accepted")
	}
	garbage := "فردا"
	if _, err := parseJalaliDateInput(&garbage); err == nil {
		t.Fatal("garbage date accepted")
	}
}

func TestValidityWindow(t *testing.T) {
	fromIn, untilIn := "1405/01/01", "1405/01/01"
	from, until, err := validityWindow(&fromIn, &untilIn)
	if err != nil {
		t.Fatalf("same-day window rejected: %v", err)
	}
	if from.Hour() != 0 || until.Hour() != 23 || until.Minute() != 59 {
		t.Fatalf("start/end of day wrong: %v → %v", from, until)
	}
	revFrom, revUntil := "1405/02/01", "1405/01/01"
	if _, _, err := validityWindow(&revFrom, &revUntil); err == nil {
		t.Fatal("reversed window accepted")
	}
	if from, until, err := validityWindow(nil, nil); from != nil || until != nil || err != nil {
		t.Fatal("unbounded window must stay nil")
	}
}

func TestValidateTermStateInput(t *testing.T) {
	if _, err := validateTermStateInput(SetStudentTermStateInput{StudentID: 1, TermCode: "14051", Reason: "اب"}); err == nil {
		t.Fatal("short reason accepted")
	}
	if _, err := validateTermStateInput(SetStudentTermStateInput{StudentID: 0, TermCode: "14051", Reason: "دلیل کافی"}); err == nil {
		t.Fatal("missing student accepted")
	}
	in, err := validateTermStateInput(SetStudentTermStateInput{StudentID: 1, TermCode: " 14051 ", Reason: " فعال‌سازی ترم "})
	if err != nil || in.TermCode != "14051" || in.Reason != "فعال‌سازی ترم" {
		t.Fatalf("valid input rejected/unnormalized: %+v %v", in, err)
	}
	if !isLeaveStatus("مرخصی تحصیلی") || isLeaveStatus("در حال تحصیل") {
		t.Fatal("leave detection wrong")
	}
}

func TestDeleteBlockersAndBackupTables(t *testing.T) {
	if deleteBlockers(0, 0, 0) != "" {
		t.Fatal("no blockers must allow deletion")
	}
	msg := deleteBlockers(2, 1, 0)
	if !strings.Contains(msg, "ثبت‌نام درس") || !strings.Contains(msg, "سابقهٔ مالی") || strings.Contains(msg, "وضعیت ترم") {
		t.Fatalf("blocker message wrong: %s", msg)
	}
	for _, tbl := range []string{"students", "backup_students", "students_bak", "x_backup_2026"} {
		if !isBackupTable(tbl) {
			t.Fatalf("%s must be skipped in FK scan", tbl)
		}
	}
	if isBackupTable("enrollments") {
		t.Fatal("enrollments must not be skipped")
	}
}
