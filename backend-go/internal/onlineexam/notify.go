// ═══ Online-exam notifications (0184) — port of notifyExamSubmit /
// notifyGradePublished in the Next online-exam engines ═══
//
// Every exam-event notification consults the user's examEvents preference
// (user_notification_prefs, comms.ExamEventsEnabled — default enabled, only
// an explicit 0 opts out). Delivery mirrors notifyUserMultichannel: an
// in-app notifications row {text} plus external channels via messaging.
// Notification failure never fails the exam operation (fire-and-forget in
// Next; here synchronous but error-swallowing, after commit).
package onlineexam

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"

	"backend-go/internal/comms"
	"backend-go/internal/messaging"
)

// examNumber formats a score like JS template interpolation (`${score}`):
// integers without a decimal tail.
func examNumber(v float64) string {
	return strconv.FormatFloat(v, 'f', -1, 64)
}

// notifyExamEvent sends one exam-event notification if the pref allows it.
func (s *Service) notifyExamEvent(ctx context.Context, userID int64, eventCode, text string) {
	if userID <= 0 || !comms.ExamEventsEnabled(ctx, s.Pool, userID) {
		return
	}
	payload, _ := json.Marshal(map[string]string{"text": text})
	if _, err := s.Pool.Exec(ctx,
		`insert into notifications ("userId","eventCode",payload) values ($1,$2,$3)`,
		userID, eventCode, string(payload)); err != nil {
		return
	}
	messaging.NotifyExternalDefault(ctx, userID, eventCode, text)
}

// notifyExamSubmit mirrors notifyExamSubmit: EXAM_SUBMITTED always, plus
// EXAM_GRADE_PUBLISHED when the result is immediately visible.
func (s *Service) notifyExamSubmit(ctx context.Context, userID, attemptID int64, examTitle, reason string, resultVisible bool, score, maxScore float64) {
	how := "پاسخ‌های شما با موفقیت ثبت شد."
	switch reason {
	case "TIMEOUT":
		how = "زمان آزمون به پایان رسید و پاسخ‌ها به‌صورت خودکار ثبت شد."
	case "NETWORK":
		how = "پاسخ‌های شما پس از قطعی شبکه ثبت شد."
	}
	s.notifyExamEvent(ctx, userID, "EXAM_SUBMITTED",
		fmt.Sprintf("آزمون «%s» — %s کد تلاش: #%d", examTitle, how, attemptID))
	if resultVisible && maxScore > 0 {
		s.notifyExamEvent(ctx, userID, "EXAM_GRADE_PUBLISHED",
			fmt.Sprintf("نمرهٔ آزمون «%s» اعلام شد: %s از %s.", examTitle, examNumber(score), examNumber(maxScore)))
	}
}

// notifyGradePublished mirrors notifyGradePublished (manual grading done).
func (s *Service) notifyGradePublished(ctx context.Context, userID, attemptID int64, examTitle string, score, maxScore float64) {
	s.notifyExamEvent(ctx, userID, "EXAM_GRADE_PUBLISHED",
		fmt.Sprintf("نمرهٔ آزمون «%s» نهایی شد: %s از %s. کد تلاش: #%d",
			examTitle, examNumber(score), examNumber(maxScore), attemptID))
}

// publishNotificationText mirrors the publishResults in-app text.
func publishNotificationText(examTitle string, percentage *float64) string {
	text := fmt.Sprintf("نمرات آزمون «%s» منتشر شد", examTitle)
	if percentage != nil {
		text += fmt.Sprintf(": %s٪", examNumber(*percentage))
	}
	return text + "."
}
