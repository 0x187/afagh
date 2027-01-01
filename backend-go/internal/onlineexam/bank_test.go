package onlineexam

import (
	"strings"
	"testing"
)

// Question banks (upstream 5fbdcee3): name rules + bank course authority.
func TestValidateBankName(t *testing.T) {
	if _, msg := ValidateBankName("  "); msg == "" {
		t.Fatal("empty bank name accepted")
	}
	if _, msg := ValidateBankName("ب"); msg == "" {
		t.Fatal("one-rune bank name accepted")
	}
	name, msg := ValidateBankName("  بانک میان‌ترم ریاضی ۱  ")
	if msg != "" || name != "بانک میان‌ترم ریاضی ۱" {
		t.Fatalf("valid name rejected/trimmed wrong: %q %q", name, msg)
	}
	if _, msg := ValidateBankName(strings.Repeat("ب", 200)); msg != "" {
		t.Fatalf("200-rune name rejected: %s", msg)
	}
	if _, msg := ValidateBankName(strings.Repeat("ب", 201)); msg == "" {
		t.Fatal("201-rune bank name accepted")
	}
}

func TestBankCourseOverride(t *testing.T) {
	bankCourse := int64(7)
	inputCourse := int64(9)
	if got := BankCourseOverride(&bankCourse, &inputCourse, true); got == nil || *got != 7 {
		t.Fatalf("bank course must win, got %v", got)
	}
	if got := BankCourseOverride(nil, &inputCourse, true); got != nil {
		t.Fatalf("general bank clears course, got %v", got)
	}
	if got := BankCourseOverride(&bankCourse, &inputCourse, false); got == nil || *got != 9 {
		t.Fatalf("no bank keeps input course, got %v", got)
	}
	if got := BankCourseOverride(nil, nil, false); got != nil {
		t.Fatalf("no bank/course stays nil, got %v", got)
	}
}
