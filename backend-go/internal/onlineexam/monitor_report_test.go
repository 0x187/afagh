package onlineexam

import (
	"testing"
	"time"
)

func f64(v float64) *float64 { return &v }
func i64(v int64) *int64     { return &v }

func TestBuildMonitorAnalysis(t *testing.T) {
	now := time.Date(2026, 1, 10, 12, 0, 0, 0, time.UTC)
	end := now.Add(-time.Hour)
	exam := MonitorExamInput{
		Status: "PUBLISHED", LockdownLevel: "STRICT", GraceSeconds: 60,
		EndAt: &end, QuestionCount: 0, PoolRuleCount: 0, UniversityID: i64(1),
	}
	expires := now.Add(-2 * time.Hour)
	students := []MonitorStudentInput{
		{StudentID: 1, StudentCode: "100", StudentName: "الف", UniversityID: i64(1)}, // absent
		{StudentID: 2, StudentCode: "101", StudentName: "ب", UniversityID: i64(1),
			Attempt: &MonitorAttemptInput{ID: 9, AttemptNo: 1, Status: "VOIDED", LockdownLevel: "NONE"}},
		{StudentID: 3, StudentCode: "102", StudentName: "ج", UniversityID: i64(2), // other uni: scoped out
			Attempt: &MonitorAttemptInput{ID: 10, AttemptNo: 1, Status: "GRADED"}},
		{StudentID: 4, StudentCode: "103", StudentName: "د", UniversityID: nil,
			Attempt: &MonitorAttemptInput{
				ID: 11, AttemptNo: 2, Status: "IN_PROGRESS", LockdownLevel: "BASIC",
				ExpiresAt: &expires, QuestionCount: 2, AnsweredCount: 3,
				Score: f64(25), MaxScore: f64(20), QuestionMaxSum: 18, QuestionFinalSum: 24,
			}},
		{StudentID: 5, StudentCode: "104", StudentName: "ه", UniversityID: i64(1),
			Attempt: &MonitorAttemptInput{
				ID: 12, AttemptNo: 1, Status: "GRADED", LockdownLevel: "STRICT",
				QuestionCount: 0, AnsweredCount: 0,
			}},
	}
	a := BuildMonitorAnalysis(exam, students, now)
	s := a.Summary
	if s.Enrolled != 4 || s.Present != 2 || s.Absent != 2 || s.NotStarted != 1 ||
		s.Voided != 1 || s.InProgress != 1 || s.Graded != 1 || s.Finished != 1 {
		t.Fatalf("summary mismatch: %+v", s)
	}
	if s.AttendanceRate == nil || *s.AttendanceRate != 0.5 {
		t.Fatalf("attendanceRate = %v", s.AttendanceRate)
	}
	if len(a.Absentees) != 2 || a.Absentees[0].Reason != "NO_ATTEMPT" || a.Absentees[1].Reason != "VOIDED" {
		t.Fatalf("absentees: %+v", a.Absentees)
	}
	// Exam issues: no questions + ended-not-closed.
	if len(a.ExamIssues) != 2 {
		t.Fatalf("examIssues: %+v", a.ExamIssues)
	}
	// Student 4: ANSWER_COUNT_MISMATCH, SCORE_OUT_OF_RANGE, SCORE_SUM_MISMATCH,
	// MAX_SCORE_MISMATCH, LOCK_MISMATCH, OVERDUE_IN_PROGRESS.
	// Student 5: NO_QUESTIONS_LOADED, GRADED_WITHOUT_SCORE, MISSING_SUBMITTED_AT.
	if a.TotalIssueCount != 9 {
		t.Fatalf("totalIssueCount = %d (%+v)", a.TotalIssueCount, a.IssueCounts)
	}
	if s.NoQuestionsLoaded != 1 || s.ScoreMismatch != 2 || s.LockMismatch != 1 ||
		s.OverdueInProgress != 1 || s.StudentsWithIssues != 2 {
		t.Fatalf("issue summary: %+v", s)
	}
	// Severity sort: HIGH first, LOW (MISSING_SUBMITTED_AT) last.
	if a.IssueCounts[0].Severity != "HIGH" ||
		a.IssueCounts[len(a.IssueCounts)-1].Code != "MISSING_SUBMITTED_AT" {
		t.Fatalf("issueCounts order: %+v", a.IssueCounts)
	}
}

// Review-window pure helpers (edu2 port of review-window.ts; the DB-backed
// allowedReviewTermIDs builds on these).
func TestReviewWindowHelpers(t *testing.T) {
	if !isRealSemesterCode("14041") || !isRealSemesterCode("۱۴۰۳۲") {
		t.Fatal("real semester codes (incl. Persian digits) must pass")
	}
	if isRealSemesterCode("14043") || isRealSemesterCode("14034") || isRealSemesterCode("x") {
		t.Fatal("summer/junk codes must not count as real semesters")
	}
	if !isSummerCode("14043") || isSummerCode("14041") {
		t.Fatal("summer code detection")
	}
	d := func(y int, m time.Month) *time.Time {
		tm := time.Date(y, m, 1, 0, 0, 0, 0, time.UTC)
		return &tm
	}
	terms := []reviewTermLite{
		{id: 3, termCode: "14031", startDate: d(2024, 9), endDate: d(2025, 2)},
		{id: 90, termCode: "14041", startDate: d(2025, 9), endDate: d(2026, 2)},
		{id: 7, termCode: "14032", startDate: d(2025, 2), endDate: d(2025, 6)},
	}
	reviewEndsDesc(terms)
	if terms[0].id != 90 || terms[1].id != 7 || terms[2].id != 3 {
		t.Fatalf("terms must order by end date desc: %+v", terms)
	}
}
