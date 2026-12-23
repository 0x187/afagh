package onlineexam

// Monitor report list filters — port of listMonitorReportExams in
// afagh-next/src/lib/online-exam-monitor-report-server.ts plus the pure
// parsePositiveFilterId / filterMonitorExamRows helpers in
// online-exam-monitor-report.ts. Fail-closed on the active university;
// non-privileged professors only see exams of their own offerings
// (primary or co-professor). Filter options are built from ALL in-scope
// rows so applying one filter never hides the other filters' options.

import (
	"context"
	"errors"
	"sort"
	"strings"

	"backend-go/internal/session"
)

// MonitorExamFilter mirrors MonitorExamFilter (nil = no filter).
type MonitorExamFilter struct {
	TermID      *int64 `json:"termId"`
	CourseID    *int64 `json:"courseId"`
	ProfessorID *int64 `json:"professorId"`
}

// ParsePositiveFilterID ports parsePositiveFilterId.
func ParsePositiveFilterID(v *int64) *int64 {
	if v == nil || *v <= 0 {
		return nil
	}
	return v
}

type MonitorFilterTerm struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

type MonitorFilterCourse struct {
	ID    int64   `json:"id"`
	Title string  `json:"title"`
	Code  *string `json:"code"`
}

type MonitorFilterProfessor struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// MonitorReportFilterOptions mirrors MonitorReportFilterOptions.
type MonitorReportFilterOptions struct {
	Terms      []MonitorFilterTerm      `json:"terms"`
	Courses    []MonitorFilterCourse    `json:"courses"`
	Professors []MonitorFilterProfessor `json:"professors"`
}

// MonitorReportList is the listMonitorReportExams success shape.
type MonitorReportList struct {
	Rows          []MonitorReportExam        `json:"rows"`
	FilterOptions MonitorReportFilterOptions `json:"filterOptions"`
	University    struct {
		ID    int64  `json:"id"`
		Title string `json:"title"`
	} `json:"university"`
	Filters MonitorExamFilter `json:"filters"`
}

// FilterMonitorExamRows ports filterMonitorExamRows.
func FilterMonitorExamRows(rows []MonitorReportExam, f MonitorExamFilter) []MonitorReportExam {
	termID := ParsePositiveFilterID(f.TermID)
	courseID := ParsePositiveFilterID(f.CourseID)
	professorID := ParsePositiveFilterID(f.ProfessorID)
	out := []MonitorReportExam{}
	for _, r := range rows {
		if termID != nil && r.TermID != *termID {
			continue
		}
		if courseID != nil && r.CourseID != *courseID {
			continue
		}
		if professorID != nil {
			match := r.ProfessorID != nil && *r.ProfessorID == *professorID
			for _, pid := range r.ProfessorIDs {
				if pid == *professorID {
					match = true
				}
			}
			if !match {
				continue
			}
		}
		out = append(out, r)
	}
	return out
}

// BuildMonitorFilterOptions derives term/course/professor options from all
// in-scope rows, sorted by Persian title/name (localeCompare 'fa' approx:
// plain string order, which matches for same-script titles).
func BuildMonitorFilterOptions(rows []MonitorReportExam) MonitorReportFilterOptions {
	terms := map[int64]string{}
	courses := map[int64]MonitorFilterCourse{}
	professors := map[int64]string{}
	for _, r := range rows {
		if _, ok := terms[r.TermID]; !ok {
			terms[r.TermID] = r.TermTitle
		}
		if _, ok := courses[r.CourseID]; !ok {
			courses[r.CourseID] = MonitorFilterCourse{ID: r.CourseID, Title: r.Course, Code: r.CourseCode}
		}
		for i, pid := range r.ProfessorIDs {
			if _, ok := professors[pid]; !ok {
				name := ""
				if i < len(r.ProfessorNames) {
					name = r.ProfessorNames[i]
				}
				professors[pid] = name
			}
		}
	}
	opts := MonitorReportFilterOptions{
		Terms: []MonitorFilterTerm{}, Courses: []MonitorFilterCourse{},
		Professors: []MonitorFilterProfessor{},
	}
	for id, title := range terms {
		opts.Terms = append(opts.Terms, MonitorFilterTerm{ID: id, Title: title})
	}
	for _, c := range courses {
		opts.Courses = append(opts.Courses, c)
	}
	for id, name := range professors {
		opts.Professors = append(opts.Professors, MonitorFilterProfessor{ID: id, Name: name})
	}
	sort.Slice(opts.Terms, func(i, j int) bool { return opts.Terms[i].Title < opts.Terms[j].Title })
	sort.Slice(opts.Courses, func(i, j int) bool { return opts.Courses[i].Title < opts.Courses[j].Title })
	sort.Slice(opts.Professors, func(i, j int) bool { return opts.Professors[i].Name < opts.Professors[j].Name })
	return opts
}

// ListMonitorReportExamsFiltered ports listMonitorReportExams.
func (s *Service) ListMonitorReportExamsFiltered(ctx context.Context, user *session.User, cookie string, filters MonitorExamFilter) (*MonitorReportList, error) {
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	if uniID == nil {
		return nil, errors.New("دانشگاه فعال مشخص نیست؛ دسترسی به داده ممکن نیست.")
	}
	var staffID *int64
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil {
			return nil, errors.New("پروندهٔ استاد پیدا نشد؛ فهرست آزمون‌ها نمایش داده نمی‌شود.")
		}
		staffID = &staff.ID
	}

	rows, err := s.Pool.Query(ctx, `
		select e.id, e.title, e.status, e."examType", e."termId", t.title,
		       o."courseId", c.title, c.code, o."groupNumber", e."startAt", e."endAt",
		       coalesce(e."universityId", o."universityId"),
		       (select count(*)::int from online_exam_questions q where q."examId" = e.id),
		       (select count(distinct en."studentId")::int
		          from enrollments en
		          join online_exam_offerings eo2 on eo2."offeringId" = en."offeringId"
		          join students s2 on s2.id = en."studentId"
		          where eo2."examId" = e.id
		            and (s2."universityId" is null
		                 or s2."universityId" = coalesce(e."universityId", o."universityId"))),
		       (select count(distinct a."studentId")::int
		          from online_exam_attempts a
		          join students sa on sa.id = a."studentId"
		          where a."examId" = e.id
		            and (sa."universityId" is null
		                 or sa."universityId" = coalesce(e."universityId", o."universityId"))),
		       (select count(distinct a."studentId")::int
		          from online_exam_attempts a
		          join students sa on sa.id = a."studentId"
		          where a."examId" = e.id and a.status = 'IN_PROGRESS'
		            and (sa."universityId" is null
		                 or sa."universityId" = coalesce(e."universityId", o."universityId"))),
		       (select count(*)::int from online_exam_incidents i where i."examId" = e.id)
		  from online_exam_defs e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		  join academic_terms t on t.id = e."termId"
		 where coalesce(e."universityId", o."universityId") = $1
		   and ($2::int is null or exists (
		         select 1 from online_exam_offerings eo
		         join course_offerings o2 on o2.id = eo."offeringId"
		         where eo."examId" = e.id
		           and (o2."professorId" = $2 or exists (
		                 select 1 from offering_professors op
		                 where op."offeringId" = o2.id and op."staffId" = $2))))
		 order by e.id desc
		 limit 500`, *uniID, staffID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	all := []MonitorReportExam{}
	ids := []int64{}
	for rows.Next() {
		var r MonitorReportExam
		var title, status, examType, termTitle, courseTitle *string
		var groupNumber *int
		if err := rows.Scan(&r.ExamID, &title, &status, &examType, &r.TermID, &termTitle,
			&r.CourseID, &courseTitle, &r.CourseCode, &groupNumber, &r.StartAt, &r.EndAt,
			&r.UniversityID, &r.QuestionCount, &r.Enrolled, &r.Attempts, &r.InProgress,
			&r.Incidents); err != nil {
			return nil, err
		}
		r.ID = r.ExamID
		r.Title = derefStr(title)
		r.Status = derefStr(status)
		r.ExamType = derefStr(examType)
		r.TermTitle = derefStr(termTitle)
		if r.TermTitle == "" {
			r.TermTitle = "—"
		}
		r.Course = derefStr(courseTitle)
		if r.Course == "" {
			r.Course = "—"
		}
		r.CourseTitle = r.Course
		r.GroupNumber = 1
		if groupNumber != nil && *groupNumber != 0 {
			r.GroupNumber = *groupNumber
		}
		r.Attempted = r.Attempts
		r.Absent = r.Enrolled - r.Attempts
		if r.Absent < 0 {
			r.Absent = 0
		}
		r.ProfessorIDs = []int64{}
		r.ProfessorNames = []string{}
		all = append(all, r)
		ids = append(ids, r.ExamID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()

	// Professors of all linked offerings (primary + co-professors).
	if len(ids) > 0 {
		profRows, err := s.Pool.Query(ctx, `
			select eo."examId", o."professorId",
			       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",''))
			  from online_exam_offerings eo
			  join course_offerings o on o.id = eo."offeringId"
			  left join staff st on st.id = o."professorId"
			  left join users u on u.id = st."userId"
			 where eo."examId" = any($1::int[])
			union all
			select eo."examId", op."staffId",
			       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",''))
			  from online_exam_offerings eo
			  join offering_professors op on op."offeringId" = eo."offeringId"
			  join staff st on st.id = op."staffId"
			  join users u on u.id = st."userId"
			 where eo."examId" = any($1::int[])`, ids)
		if err != nil {
			return nil, err
		}
		defer profRows.Close()
		byExam := map[int64]map[int64]string{}
		order := map[int64][]int64{}
		for profRows.Next() {
			var examID int64
			var pid *int64
			var name string
			if profRows.Scan(&examID, &pid, &name) != nil || pid == nil {
				continue
			}
			if byExam[examID] == nil {
				byExam[examID] = map[int64]string{}
			}
			if _, ok := byExam[examID][*pid]; !ok {
				n := strings.TrimSpace(name)
				if n == "" {
					n = "#" + itoa64(*pid)
				}
				byExam[examID][*pid] = n
				order[examID] = append(order[examID], *pid)
			}
		}
		if err := profRows.Err(); err != nil {
			return nil, err
		}
		for i := range all {
			for _, pid := range order[all[i].ExamID] {
				all[i].ProfessorIDs = append(all[i].ProfessorIDs, pid)
				all[i].ProfessorNames = append(all[i].ProfessorNames, byExam[all[i].ExamID][pid])
			}
			if len(all[i].ProfessorIDs) > 0 {
				first := all[i].ProfessorIDs[0]
				all[i].ProfessorID = &first
				name := all[i].ProfessorNames[0]
				all[i].ProfessorName = &name
			}
		}
	}

	normalized := MonitorExamFilter{
		TermID:      ParsePositiveFilterID(filters.TermID),
		CourseID:    ParsePositiveFilterID(filters.CourseID),
		ProfessorID: ParsePositiveFilterID(filters.ProfessorID),
	}
	out := &MonitorReportList{
		Rows:          FilterMonitorExamRows(all, normalized),
		FilterOptions: BuildMonitorFilterOptions(all),
		Filters:       normalized,
	}
	out.University.ID = *uniID
	_ = s.Pool.QueryRow(ctx, `select coalesce(title,'') from universities where id = $1`, *uniID).
		Scan(&out.University.Title)
	return out, nil
}

func derefStr(v *string) string {
	if v == nil {
		return ""
	}
	return *v
}

func itoa64(v int64) string {
	if v == 0 {
		return "0"
	}
	neg := v < 0
	if neg {
		v = -v
	}
	buf := []byte{}
	for v > 0 {
		buf = append([]byte{byte('0' + v%10)}, buf...)
		v /= 10
	}
	if neg {
		buf = append([]byte{'-'}, buf...)
	}
	return string(buf)
}
