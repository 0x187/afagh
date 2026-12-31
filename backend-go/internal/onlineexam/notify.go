// ═══ Online-exam notifications — port of notifyExamSubmit /
// notifyGradePublished / notifyReviewEvent / sendObjectionInboxMessage ═══
//
// Wording comes from internal/examnotify (exam-notification-templates.ts):
// course, student (name + code), exam title and the system link in every
// text. Every exam-event notification consults the user's examEvents
// preference (user_notification_prefs, comms.ExamEventsEnabled — default
// enabled, only an explicit 0 opts out; migration 0186 aligned the schema
// and the read tolerates a missing row/column by defaulting to enabled).
// Delivery mirrors notifyUserMultichannel: an in-app notifications row
// {text} plus external channels via messaging. Notification failure never
// fails the exam operation (fire-and-forget in Next; here synchronous but
// error-swallowing, after commit).
package onlineexam

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"backend-go/internal/comms"
	"backend-go/internal/examnotify"
	"backend-go/internal/messaging"
)

// examNumber formats a score like JS template interpolation (`${score}`).
func examNumber(v float64) string { return examnotify.Number(v) }

// examSystemURL mirrors examSystemUrl (PUBLIC_BASE_URL + path, ” on error).
func (s *Service) examSystemURL(ctx context.Context, path string) string {
	if s.Settings == nil {
		return ""
	}
	return examnotify.SystemURL(ctx, s.Settings, path)
}

// courseTitleOfOffering mirrors courseTitleOfOffering ('—' when unknown).
func (s *Service) courseTitleOfOffering(ctx context.Context, offeringID int64) string {
	if offeringID == 0 {
		return "—"
	}
	var title string
	if err := s.Pool.QueryRow(ctx, `
		select c.title from course_offerings o
		  join courses c on c.id = o."courseId"
		 where o.id = $1`, offeringID).Scan(&title); err != nil || title == "" {
		return "—"
	}
	return title
}

// courseTitleOfExam resolves the course title through the exam's offering.
func (s *Service) courseTitleOfExam(ctx context.Context, examID int64) string {
	var title string
	if err := s.Pool.QueryRow(ctx, `
		select c.title from online_exam_defs e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e.id = $1`, examID).Scan(&title); err != nil || title == "" {
		return "—"
	}
	return title
}

// studentLabelByUserID: «نام (شمارهٔ دانشجویی)» for a student user (” if none).
func (s *Service) studentLabelByUserID(ctx context.Context, userID int64) string {
	var name, code string
	if err := s.Pool.QueryRow(ctx, `
		select coalesce(trim(u."firstName" || ' ' || u."lastName"),''), coalesce(st."studentCode",'')
		  from students st join users u on u.id = st."userId"
		 where st."userId" = $1 limit 1`, userID).Scan(&name, &code); err != nil || name == "" {
		return ""
	}
	return examnotify.StudentLabel(name, code)
}

// notifyExamEvent sends one exam-event notification if the pref allows it
// (notifyReviewEvent / the pref-gated notifyUserMultichannel callers).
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

// sendObjectionInboxMessage delivers the objection/answer as a direct
// message-center message (createMessageCenterMessage, audience USER) —
// separate from the bell notification. Failure never fails the objection.
func (s *Service) sendObjectionInboxMessage(ctx context.Context, actorUserID, targetUserID int64, universityID *int64, title, body string) {
	if universityID == nil || *universityID <= 0 || targetUserID <= 0 {
		return
	}
	// Title/body caps of sendObjectionInboxMessage (200/5000, JS slice).
	title = truncateRunes(title, 200)
	body = truncateRunes(body, 5000)
	// resolveAudienceRecipientIds USER: active user of this university
	// (users.universityId, or a student/staff row in it).
	var uni int64 = *universityID
	var ok bool
	if err := s.Pool.QueryRow(ctx, `
		select exists(
		  select 1 from users u
		   where u.id = $1 and coalesce(u."isActive",1) = 1
		     and (u."universityId" = $2
		          or exists(select 1 from students st where st."userId" = u.id and st."universityId" = $2)
		          or exists(select 1 from staff sf where sf."userId" = u.id and sf."universityId" = $2))
		)`, targetUserID, uni).Scan(&ok); err != nil || !ok {
		return
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx)
	var messageID int64
	if err := tx.QueryRow(ctx, `
		insert into message_center_messages ("universityId","senderUserId",title,body,audience,"targetUserId")
		values ($1,$2,$3,$4,'USER',$5) returning id`,
		uni, actorUserID, title, body, targetUserID).Scan(&messageID); err != nil {
		return
	}
	if _, err := tx.Exec(ctx, `
		insert into message_center_recipients ("messageId","userId","universityId","isRead")
		values ($1,$2,$3,0)`, messageID, targetUserID, uni); err != nil {
		return
	}
	auditTx(ctx, tx, &actorUserID, "MESSAGE_CENTER_SEND", "message_center_message", messageID,
		map[string]any{
			"universityId": uni, "messageId": messageID, "audience": "USER",
			"recipientCount": 1, "targetUserId": targetUserID,
		})
	if err := tx.Commit(ctx); err != nil {
		return
	}
	// In-app delivery row (notifyUserMultichannel INAPP only).
	payload, _ := json.Marshal(map[string]string{"text": title + "\n\n" + body})
	_, _ = s.Pool.Exec(ctx, `
		insert into notifications ("userId","eventCode",payload,"universityId") values ($1,$2,$3,$4)`,
		targetUserID, fmt.Sprintf("MSGCENTER_%d", messageID), string(payload), uni)
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

// notifyExamSubmit mirrors notifyExamSubmit: EXAM_SUBMITTED always, plus
// EXAM_GRADE_PUBLISHED when the result is immediately visible — full
// template text (course, student, exam, system link).
func (s *Service) notifyExamSubmit(ctx context.Context, userID, attemptID, examID int64, examTitle, reason string, resultVisible bool, score, maxScore float64) {
	how := "پاسخ‌های شما با موفقیت ثبت شد."
	switch reason {
	case "TIMEOUT":
		how = "زمان آزمون به پایان رسید و پاسخ‌ها به‌صورت خودکار ثبت شد."
	case "NETWORK":
		how = "پاسخ‌های شما پس از قطعی شبکه ثبت شد."
	}
	courseTitle := s.courseTitleOfExam(ctx, examID)
	studentLabel := s.studentLabelByUserID(ctx, userID)
	pageURL := s.examSystemURL(ctx, "/student/online-exams")
	s.notifyExamEvent(ctx, userID, "EXAM_SUBMITTED", examnotify.ExamSubmittedText(examnotify.ExamSubmittedVars{
		Course: courseTitle, Exam: examTitle, Student: studentLabel,
		How: how, AttemptID: &attemptID, PageURL: pageURL,
	}))
	if resultVisible && maxScore > 0 {
		s.notifyExamEvent(ctx, userID, "EXAM_GRADE_PUBLISHED", examnotify.GradeFinalizedText(examnotify.GradeFinalizedVars{
			Course: courseTitle, Exam: examTitle, Student: studentLabel,
			Score: score, Max: maxScore, AttemptID: &attemptID, PageURL: pageURL,
		}))
	}
}

// notifyGradePublished mirrors notifyGradePublished (manual grading done,
// including an online regrade after an objection).
func (s *Service) notifyGradePublished(ctx context.Context, userID, attemptID int64, examTitle, courseTitle, studentLabel string, score, maxScore float64) {
	if strings.TrimSpace(courseTitle) == "" {
		courseTitle = "—"
	}
	if strings.TrimSpace(studentLabel) == "" {
		studentLabel = "—"
	}
	s.notifyExamEvent(ctx, userID, "EXAM_GRADE_PUBLISHED", examnotify.GradeFinalizedText(examnotify.GradeFinalizedVars{
		Course: courseTitle, Exam: examTitle, Student: studentLabel,
		Score: score, Max: maxScore, AttemptID: &attemptID,
		PageURL: s.examSystemURL(ctx, "/student/online-exams"),
	}))
}

// publishNotificationText mirrors the publishResults text (resultsPublishedText).
func publishNotificationText(examTitle, courseTitle, studentLabel string, percentage *float64, pageURL string) string {
	return examnotify.ResultsPublishedText(examnotify.ResultsPublishedVars{
		Course: courseTitle, Exam: examTitle, Student: studentLabel,
		Percentage: percentage, PageURL: pageURL,
	})
}
