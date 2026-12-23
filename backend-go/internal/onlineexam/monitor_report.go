package onlineexam

// Monitor report aggregations — faithful port of the pure engine in
// afagh-next/src/lib/online-exam-monitor-report.ts (736 lines) +
// online-exam-monitor-report-server.ts roster/attempt loading semantics.
// The pre-existing Go report only carried integrity/incident chips; this
// adds the reference sections: attendance summary (present/absent/
// not-started/voided/in-progress/submitted/graded/published/finished +
// attendance rate), absentee list with reasons, per-attempt issue analysis
// (no questions/answers, score/question mismatches, lock mismatch, overdue,
// open-on-closed, missing submittedAt), issue counts sorted by severity,
// and exam-level issues. Pure and unit-tested; ExamReport feeds it.

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

const monitorTol = 0.01

func monitorRound2(n float64) float64 { return math.Round((n+math.Nextafter(0, 1))*100) / 100 }
func monitorRound3(n float64) float64 { return math.Round((n+math.Nextafter(0, 1))*1000) / 1000 }

var monitorIssueLabels = map[string]string{
	"NO_QUESTIONS_LOADED":         "بدون بارگذاری سؤال",
	"NO_ANSWERS":                  "بدون پاسخ (تلاش پایان‌یافته)",
	"SCORE_WITHOUT_QUESTIONS":     "نمره بدون سؤال",
	"SCORE_SUM_MISMATCH":          "مغایرت جمع نمرهٔ سؤال‌ها با نمرهٔ تلاش",
	"MAX_SCORE_MISMATCH":          "مغایرت مجموع بارم سؤال‌ها با حداکثر نمره",
	"SCORE_OUT_OF_RANGE":          "نمره خارج از بازهٔ مجاز",
	"ANSWER_COUNT_MISMATCH":       "تعداد پاسخ بیشتر از تعداد سؤال",
	"GRADED_WITHOUT_SCORE":        "تلاش تصحیح‌شده بدون نمره",
	"OVERDUE_IN_PROGRESS":         "تلاش در جریان با مهلت گذشته",
	"OPEN_ATTEMPT_ON_CLOSED_EXAM": "تلاش باز روی آزمون بسته‌شده",
	"MISSING_SUBMITTED_AT":        "تلاش پایان‌یافته بدون زمان ارسال",
	"LOCK_MISMATCH":               "قفل نظارتی کمتر از سیاست آزمون",
}

var monitorIssueSeverity = map[string]string{
	"NO_QUESTIONS_LOADED": "HIGH", "NO_ANSWERS": "MEDIUM",
	"SCORE_WITHOUT_QUESTIONS": "HIGH", "SCORE_SUM_MISMATCH": "HIGH",
	"MAX_SCORE_MISMATCH": "MEDIUM", "SCORE_OUT_OF_RANGE": "HIGH",
	"ANSWER_COUNT_MISMATCH": "HIGH", "GRADED_WITHOUT_SCORE": "MEDIUM",
	"OVERDUE_IN_PROGRESS": "MEDIUM", "OPEN_ATTEMPT_ON_CLOSED_EXAM": "HIGH",
	"MISSING_SUBMITTED_AT": "LOW", "LOCK_MISMATCH": "MEDIUM",
}

// Canonical order (MONITOR_ISSUE_CODES) — tie-break for issue counts.
var monitorIssueCodes = []string{
	"NO_QUESTIONS_LOADED", "NO_ANSWERS", "SCORE_WITHOUT_QUESTIONS",
	"SCORE_SUM_MISMATCH", "MAX_SCORE_MISMATCH", "SCORE_OUT_OF_RANGE",
	"ANSWER_COUNT_MISMATCH", "GRADED_WITHOUT_SCORE", "LOCK_MISMATCH",
	"OVERDUE_IN_PROGRESS", "OPEN_ATTEMPT_ON_CLOSED_EXAM", "MISSING_SUBMITTED_AT",
}

var monitorExamIssueLabels = map[string]string{
	"EXAM_WITHOUT_QUESTIONS": "آزمون هیچ سؤالی ندارد",
	"EXAM_ENDED_NOT_CLOSED":  "زمان آزمون تمام شده ولی وضعیت هنوز بسته نشده است",
}

var monitorAbsentReasonLabels = map[string]string{
	"NO_ATTEMPT": "هیچ تلاشی شروع نکرده",
	"VOIDED":     "تنها تلاش او ابطال شده است",
}

func lockdownRank(level string) int {
	switch strings.ToUpper(strings.TrimSpace(level)) {
	case "BASIC":
		return 1
	case "STRICT":
		return 2
	default:
		return 0
	}
}

func isExamFinishedStatus(s string) bool { return s == "CLOSED" || s == "ARCHIVED" }
func isAttemptFinishedStatus(s string) bool {
	return s == "SUBMITTED" || s == "GRADING" || s == "GRADED" || s == "PUBLISHED"
}
func isAttemptGradedStatus(s string) bool { return s == "GRADED" || s == "PUBLISHED" }

// MonitorAttemptInput is the latest attempt of one roster student.
type MonitorAttemptInput struct {
	ID               int64
	AttemptNo        int
	Status           string
	LockdownLevel    string
	StartedAt        *time.Time
	ExpiresAt        *time.Time
	SubmittedAt      *time.Time
	Score            *float64
	MaxScore         *float64
	Percentage       *float64
	Passed           *bool
	VoidReason       *string
	QuestionCount    int
	AnsweredCount    int
	QuestionMaxSum   float64
	QuestionFinalSum float64
}

// MonitorStudentInput is one roster row (attempt nil = never started).
type MonitorStudentInput struct {
	StudentID    int64
	StudentCode  string
	StudentName  string
	UniversityID *int64
	Attempt      *MonitorAttemptInput
}

// MonitorExamInput carries exam-level policy for the analysis.
type MonitorExamInput struct {
	Status        string
	LockdownLevel string
	GraceSeconds  int
	EndAt         *time.Time
	QuestionCount int
	PoolRuleCount int
	UniversityID  *int64
}

// MonitorSummary mirrors MonitorReportSummary.
type MonitorSummary struct {
	Enrolled           int      `json:"enrolled"`
	Present            int      `json:"present"`
	Absent             int      `json:"absent"`
	NotStarted         int      `json:"notStarted"`
	Voided             int      `json:"voided"`
	InProgress         int      `json:"inProgress"`
	Submitted          int      `json:"submitted"`
	Graded             int      `json:"graded"`
	Published          int      `json:"published"`
	Finished           int      `json:"finished"`
	AttendanceRate     *float64 `json:"attendanceRate"`
	NoQuestionsLoaded  int      `json:"noQuestionsLoaded"`
	NoAnswers          int      `json:"noAnswers"`
	ScoreMismatch      int      `json:"scoreMismatch"`
	LockMismatch       int      `json:"lockMismatch"`
	OverdueInProgress  int      `json:"overdueInProgress"`
	StudentsWithIssues int      `json:"studentsWithIssues"`
}

// MonitorIssueCount mirrors MonitorReportIssueCount.
type MonitorIssueCount struct {
	Code     string `json:"code"`
	Label    string `json:"label"`
	Severity string `json:"severity"`
	Count    int    `json:"count"`
}

// MonitorAbsentee mirrors MonitorAbsentee (+ reason label for the UI).
type MonitorAbsentee struct {
	StudentID   int64   `json:"studentId"`
	StudentCode string  `json:"studentCode"`
	StudentName string  `json:"studentName"`
	Reason      string  `json:"reason"`
	ReasonLabel string  `json:"reasonLabel"`
	VoidReason  *string `json:"voidReason"`
}

// MonitorRowAnalysis is the per-student derived state.
type MonitorRowAnalysis struct {
	StudentID    int64
	Status       string // NOT_STARTED when no attempt
	Present      bool
	AbsentReason string
	LockMismatch bool
	Overdue      bool
	Issues       []AttemptIssue
}

// MonitorAnalysis is the full aggregation result.
type MonitorAnalysis struct {
	Summary         MonitorSummary
	IssueCounts     []MonitorIssueCount
	TotalIssueCount int
	ExamIssues      []AttemptIssue
	Absentees       []MonitorAbsentee
	Rows            []MonitorRowAnalysis // aligned with scoped students order
	Scoped          []MonitorStudentInput
	WindowEnded     bool
	ExamFinished    bool
}

func analyzeAttemptIssues(a *MonitorAttemptInput, exam MonitorExamInput, now time.Time) []AttemptIssue {
	status := strings.ToUpper(a.Status)
	if status == "VOIDED" {
		return nil
	}
	issues := []AttemptIssue{}
	add := func(code, detail string) {
		issues = append(issues, AttemptIssue{
			Code: code, Label: monitorIssueLabels[code],
			Severity: monitorIssueSeverity[code], Detail: detail,
		})
	}
	total := max(0, a.QuestionCount)
	answered := max(0, a.AnsweredCount)
	finished := isAttemptFinishedStatus(status)
	graded := isAttemptGradedStatus(status)

	if total == 0 {
		add("NO_QUESTIONS_LOADED", "")
	} else {
		if answered > total {
			add("ANSWER_COUNT_MISMATCH", fmt.Sprintf("%d پاسخ برای %d سؤال", answered, total))
		}
		if finished && answered == 0 {
			add("NO_ANSWERS", "")
		}
	}
	if graded && a.Score == nil {
		add("GRADED_WITHOUT_SCORE", "")
	}
	if a.Score != nil && total == 0 {
		add("SCORE_WITHOUT_QUESTIONS", fmt.Sprintf("نمرهٔ %v بدون هیچ سؤالی", monitorRound2(*a.Score)))
	}
	outOfRange := a.Score != nil && (*a.Score < -monitorTol ||
		(a.MaxScore != nil && *a.Score > *a.MaxScore+monitorTol))
	pctOut := a.Percentage != nil && (*a.Percentage < -monitorTol || *a.Percentage > 100+monitorTol)
	if outOfRange || pctOut {
		detail := ""
		if outOfRange {
			detail = fmt.Sprintf("نمرهٔ %v", monitorRound2(*a.Score))
			if a.MaxScore != nil {
				detail += fmt.Sprintf(" در برابر حداکثر %v", monitorRound2(*a.MaxScore))
			}
		} else {
			detail = fmt.Sprintf("درصد %v", monitorRound2(*a.Percentage))
		}
		add("SCORE_OUT_OF_RANGE", detail)
	}
	if a.Score != nil && total > 0 && math.Abs(a.QuestionFinalSum-*a.Score) > monitorTol {
		add("SCORE_SUM_MISMATCH", fmt.Sprintf("جمع نمرهٔ سؤال‌ها %v در برابر نمرهٔ تلاش %v",
			monitorRound2(a.QuestionFinalSum), monitorRound2(*a.Score)))
	}
	if a.MaxScore != nil && total > 0 && math.Abs(a.QuestionMaxSum-*a.MaxScore) > monitorTol {
		add("MAX_SCORE_MISMATCH", fmt.Sprintf("جمع بارم سؤال‌ها %v در برابر حداکثر نمرهٔ تلاش %v",
			monitorRound2(a.QuestionMaxSum), monitorRound2(*a.MaxScore)))
	}
	if lockdownRank(a.LockdownLevel) < lockdownRank(exam.LockdownLevel) {
		attemptLevel := strings.ToUpper(strings.TrimSpace(a.LockdownLevel))
		if attemptLevel == "" {
			attemptLevel = "NONE"
		}
		examLevel := strings.ToUpper(strings.TrimSpace(exam.LockdownLevel))
		if examLevel == "" {
			examLevel = "NONE"
		}
		add("LOCK_MISMATCH", fmt.Sprintf("قفل تلاش %s کمتر از سیاست آزمون %s", attemptLevel, examLevel))
	}
	if status == "IN_PROGRESS" {
		if a.ExpiresAt != nil {
			grace := time.Duration(max(0, exam.GraceSeconds)) * time.Second
			if now.After(a.ExpiresAt.Add(grace)) {
				add("OVERDUE_IN_PROGRESS", "")
			}
		}
		if isExamFinishedStatus(strings.ToUpper(exam.Status)) {
			add("OPEN_ATTEMPT_ON_CLOSED_EXAM", "")
		}
	}
	if finished && a.SubmittedAt == nil {
		add("MISSING_SUBMITTED_AT", "")
	}
	return issues
}

var scoreIssueCodes = map[string]bool{
	"SCORE_WITHOUT_QUESTIONS": true, "SCORE_SUM_MISMATCH": true,
	"MAX_SCORE_MISMATCH": true, "SCORE_OUT_OF_RANGE": true,
	"GRADED_WITHOUT_SCORE": true, "ANSWER_COUNT_MISMATCH": true,
}

// BuildMonitorAnalysis ports buildMonitorReport (scope + sort + summary +
// absentees + issue counts + exam issues). Scope: only a definite
// university mismatch is dropped (NULL-tolerant, online-exam-scope policy);
// students are de-duplicated by id.
func BuildMonitorAnalysis(exam MonitorExamInput, students []MonitorStudentInput, now time.Time) MonitorAnalysis {
	examStatus := strings.ToUpper(exam.Status)
	windowEnded := exam.EndAt != nil && now.After(*exam.EndAt)

	out := MonitorAnalysis{
		IssueCounts: []MonitorIssueCount{}, ExamIssues: []AttemptIssue{},
		Absentees: []MonitorAbsentee{}, WindowEnded: windowEnded,
		ExamFinished: isExamFinishedStatus(examStatus),
	}
	if exam.QuestionCount == 0 && exam.PoolRuleCount == 0 {
		out.ExamIssues = append(out.ExamIssues, AttemptIssue{
			Code: "EXAM_WITHOUT_QUESTIONS", Label: monitorExamIssueLabels["EXAM_WITHOUT_QUESTIONS"],
			Severity: "HIGH",
		})
	}
	if windowEnded && (examStatus == "PUBLISHED" || examStatus == "RUNNING") {
		out.ExamIssues = append(out.ExamIssues, AttemptIssue{
			Code: "EXAM_ENDED_NOT_CLOSED", Label: monitorExamIssueLabels["EXAM_ENDED_NOT_CLOSED"],
			Severity: "MEDIUM",
		})
	}

	seen := map[int64]bool{}
	for _, s := range students {
		if s.UniversityID != nil && exam.UniversityID != nil && *s.UniversityID != *exam.UniversityID {
			continue
		}
		if seen[s.StudentID] {
			continue
		}
		seen[s.StudentID] = true
		out.Scoped = append(out.Scoped, s)
	}
	sort.SliceStable(out.Scoped, func(i, j int) bool {
		a, b := out.Scoped[i], out.Scoped[j]
		if a.StudentCode != b.StudentCode {
			return a.StudentCode < b.StudentCode
		}
		if a.StudentName != b.StudentName {
			return a.StudentName < b.StudentName
		}
		return a.StudentID < b.StudentID
	})

	counts := map[string]int{}
	sum := &out.Summary
	for _, s := range out.Scoped {
		row := MonitorRowAnalysis{StudentID: s.StudentID, Issues: []AttemptIssue{}}
		if s.Attempt == nil {
			row.Status = "NOT_STARTED"
			row.AbsentReason = "NO_ATTEMPT"
		} else {
			row.Status = strings.ToUpper(s.Attempt.Status)
			if row.Status == "" {
				row.Status = "IN_PROGRESS"
			}
			row.Present = row.Status != "VOIDED"
			if !row.Present {
				row.AbsentReason = "VOIDED"
			}
			row.Issues = analyzeAttemptIssues(s.Attempt, exam, now)
			for _, is := range row.Issues {
				counts[is.Code]++
				out.TotalIssueCount++
				if is.Code == "LOCK_MISMATCH" {
					row.LockMismatch = true
				}
				if is.Code == "OVERDUE_IN_PROGRESS" {
					row.Overdue = true
				}
			}
		}
		out.Rows = append(out.Rows, row)

		sum.Enrolled++
		if row.Present {
			sum.Present++
			switch {
			case row.Status == "IN_PROGRESS" || row.Status == "CREATED":
				sum.InProgress++
			case row.Status == "SUBMITTED" || row.Status == "GRADING":
				sum.Submitted++
			}
			if isAttemptGradedStatus(row.Status) {
				sum.Graded++
			}
			if row.Status == "PUBLISHED" {
				sum.Published++
			}
			if isAttemptFinishedStatus(row.Status) {
				sum.Finished++
			}
		} else {
			var voidReason *string
			if s.Attempt != nil {
				voidReason = s.Attempt.VoidReason
			}
			out.Absentees = append(out.Absentees, MonitorAbsentee{
				StudentID: s.StudentID, StudentCode: s.StudentCode,
				StudentName: s.StudentName, Reason: row.AbsentReason,
				ReasonLabel: monitorAbsentReasonLabels[row.AbsentReason],
				VoidReason:  voidReason,
			})
		}
		if row.Status == "VOIDED" {
			sum.Voided++
		}
		if row.Status == "NOT_STARTED" {
			sum.NotStarted++
		}
		has := func(pred func(string) bool) bool {
			for _, is := range row.Issues {
				if pred(is.Code) {
					return true
				}
			}
			return false
		}
		if has(func(c string) bool { return c == "NO_QUESTIONS_LOADED" }) {
			sum.NoQuestionsLoaded++
		}
		if has(func(c string) bool { return c == "NO_ANSWERS" }) {
			sum.NoAnswers++
		}
		if has(func(c string) bool { return scoreIssueCodes[c] }) {
			sum.ScoreMismatch++
		}
		if row.LockMismatch {
			sum.LockMismatch++
		}
		if row.Overdue {
			sum.OverdueInProgress++
		}
		if len(row.Issues) > 0 {
			sum.StudentsWithIssues++
		}
	}
	sum.Absent = sum.Enrolled - sum.Present
	if sum.Enrolled > 0 {
		rate := monitorRound3(float64(sum.Present) / float64(sum.Enrolled))
		sum.AttendanceRate = &rate
	}

	severityRank := map[string]int{"HIGH": 0, "MEDIUM": 1, "LOW": 2}
	codeIndex := map[string]int{}
	for i, c := range monitorIssueCodes {
		codeIndex[c] = i
	}
	for _, code := range monitorIssueCodes {
		if counts[code] > 0 {
			out.IssueCounts = append(out.IssueCounts, MonitorIssueCount{
				Code: code, Label: monitorIssueLabels[code],
				Severity: monitorIssueSeverity[code], Count: counts[code],
			})
		}
	}
	sort.SliceStable(out.IssueCounts, func(i, j int) bool {
		a, b := out.IssueCounts[i], out.IssueCounts[j]
		if severityRank[a.Severity] != severityRank[b.Severity] {
			return severityRank[a.Severity] < severityRank[b.Severity]
		}
		if a.Count != b.Count {
			return a.Count > b.Count
		}
		return codeIndex[a.Code] < codeIndex[b.Code]
	})
	return out
}
