package student

import "testing"

func TestBuildOfflineExamsAndWeekType(t *testing.T) {
	exam := func(date, start string) *OfflineExam {
		return &OfflineExam{ExamDate: date, StartTime: start}
	}
	courses := []OfflineCourse{
		{Code: "2", Title: "ب", Exam: exam("2027-01-10", "08:00")},
		{Code: "1", Title: "الف", Exam: exam("2027-01-10", "10:00")},
		{Code: "3", Title: "ج"},
		{Code: "4", Title: "د", Exam: exam("2027-01-09", "12:00")},
	}
	exams := BuildOfflineExams(courses)
	if len(exams) != 3 || exams[0].Code != "4" || exams[1].Code != "2" || exams[2].Code != "1" {
		t.Fatalf("exams order: %+v", exams)
	}
	even, odd := "EVEN", "odd"
	if offlineWeekType(&even, &odd) != "EVEN" || offlineWeekType(nil, &odd) != "ODD" ||
		offlineWeekType(nil, nil) != "ALL" {
		t.Fatal("week type rules")
	}
}
