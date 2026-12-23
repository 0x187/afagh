package onlineexam

import "testing"

func TestFilterMonitorExamRowsAndOptions(t *testing.T) {
	code := "CS101"
	rows := []MonitorReportExam{
		{ExamID: 1, TermID: 10, TermTitle: "ترم یک", CourseID: 100, Course: "برنامه‌سازی", CourseCode: &code,
			ProfessorIDs: []int64{5, 6}, ProfessorNames: []string{"استاد الف", "استاد ب"}},
		{ExamID: 2, TermID: 11, TermTitle: "ترم دو", CourseID: 101, Course: "ریاضی",
			ProfessorIDs: []int64{6}, ProfessorNames: []string{"استاد ب"}},
	}
	rows[0].ProfessorID = i64(5)
	rows[1].ProfessorID = i64(6)

	if got := FilterMonitorExamRows(rows, MonitorExamFilter{TermID: i64(10)}); len(got) != 1 || got[0].ExamID != 1 {
		t.Fatalf("term filter: %v", got)
	}
	// Co-professor match via professorIds.
	if got := FilterMonitorExamRows(rows, MonitorExamFilter{ProfessorID: i64(6)}); len(got) != 2 {
		t.Fatalf("professor filter: %v", got)
	}
	if got := FilterMonitorExamRows(rows, MonitorExamFilter{CourseID: i64(101), ProfessorID: i64(5)}); len(got) != 0 {
		t.Fatalf("combined filter: %v", got)
	}
	// Non-positive ids normalize to no filter.
	if got := FilterMonitorExamRows(rows, MonitorExamFilter{TermID: i64(0), CourseID: i64(-3)}); len(got) != 2 {
		t.Fatalf("parsePositiveFilterId parity: %v", got)
	}
	opts := BuildMonitorFilterOptions(rows)
	if len(opts.Terms) != 2 || len(opts.Courses) != 2 || len(opts.Professors) != 2 {
		t.Fatalf("options: %+v", opts)
	}
	if opts.Courses[0].Code == nil && opts.Courses[1].Code == nil {
		t.Fatal("course code lost in options")
	}
}
