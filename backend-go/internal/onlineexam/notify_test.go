package onlineexam

import "testing"

// Notification texts mirror the Next engines verbatim (0184).
func TestPublishNotificationText(t *testing.T) {
	pct := 85.5
	if got := publishNotificationText("ریاضی", &pct); got != "نمرات آزمون «ریاضی» منتشر شد: 85.5٪." {
		t.Fatalf("got %q", got)
	}
	if got := publishNotificationText("ریاضی", nil); got != "نمرات آزمون «ریاضی» منتشر شد." {
		t.Fatalf("got %q", got)
	}
	whole := 100.0
	if got := publishNotificationText("ریاضی", &whole); got != "نمرات آزمون «ریاضی» منتشر شد: 100٪." {
		t.Fatalf("JS number formatting: got %q", got)
	}
}

func TestExamNumber(t *testing.T) {
	if examNumber(18) != "18" || examNumber(17.25) != "17.25" || examNumber(0) != "0" {
		t.Fatal("examNumber must match JS template interpolation")
	}
}
