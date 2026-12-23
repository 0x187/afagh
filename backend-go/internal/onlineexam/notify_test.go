package onlineexam

import "testing"

// Notification texts mirror exam-notification-templates.ts verbatim.
func TestPublishNotificationText(t *testing.T) {
	pct := 85.5
	want := "نمرات آزمون «میان‌ترم» منتشر شد: 85.5٪\nدرس: «ریاضی»\nدانشجو: علی (40101)"
	if got := publishNotificationText("میان‌ترم", "ریاضی", "علی (40101)", &pct, ""); got != want {
		t.Fatalf("got %q", got)
	}
	if got := publishNotificationText("میان‌ترم", "ریاضی", "علی (40101)", nil, ""); got != "نمرات آزمون «میان‌ترم» منتشر شد\nدرس: «ریاضی»\nدانشجو: علی (40101)" {
		t.Fatalf("got %q", got)
	}
}

func TestExamNumber(t *testing.T) {
	if examNumber(18) != "18" || examNumber(17.25) != "17.25" || examNumber(0) != "0" {
		t.Fatal("examNumber must match JS template interpolation")
	}
}
