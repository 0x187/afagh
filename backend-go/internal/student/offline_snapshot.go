package student

// Cutover PWA: port of afagh-next/src/app/api/student/offline-snapshot/route.ts
// + lib/offline-snapshot.ts contract (version 1, key afagh:offline-snapshot:v1).
// Read-only snapshot of the student's effective-term courses/classes/exams
// for the offline page; never another user's data.

import (
	"context"
	"sort"
	"strings"
	"time"

	"backend-go/internal/jalali"
)

const OfflineSnapshotVersion = 1

type OfflineClass struct {
	DayOfWeek *int   `json:"dayOfWeek"`
	DayName   string `json:"dayName"`
	StartTime string `json:"startTime"`
	EndTime   string `json:"endTime"`
	Room      string `json:"room"`
	Building  string `json:"building"`
	WeekType  string `json:"weekType"`
}

type OfflineExam struct {
	ExamDate      string `json:"examDate"`
	ExamDateLabel string `json:"examDateLabel"`
	StartTime     string `json:"startTime"`
	EndTime       string `json:"endTime"`
	Room          string `json:"room"`
}

type OfflineCourse struct {
	Code       string         `json:"code"`
	Title      string         `json:"title"`
	Units      float64        `json:"units"`
	CourseType string         `json:"courseType"`
	Professor  string         `json:"professor"`
	Status     string         `json:"status"`
	Classes    []OfflineClass `json:"classes"`
	Exam       *OfflineExam   `json:"exam"`
}

type OfflineExamItem struct {
	OfflineExam
	Code  string `json:"code"`
	Title string `json:"title"`
}

type OfflineSnapshot struct {
	Version     int               `json:"version"`
	GeneratedAt string            `json:"generatedAt"`
	Student     map[string]string `json:"student"`
	Term        *struct {
		Title    string `json:"title"`
		TermCode string `json:"termCode"`
	} `json:"term"`
	Courses []OfflineCourse   `json:"courses"`
	Exams   []OfflineExamItem `json:"exams"`
}

func offlineWeekType(weekPattern, scheduleType *string) string {
	for _, v := range []*string{weekPattern, scheduleType} {
		if v == nil {
			continue
		}
		switch strings.ToUpper(*v) {
		case "EVEN":
			return "EVEN"
		case "ODD":
			return "ODD"
		}
	}
	return "ALL"
}

// BuildOfflineExams flattens course exams sorted by date/start (pure, tested).
func BuildOfflineExams(courses []OfflineCourse) []OfflineExamItem {
	out := []OfflineExamItem{}
	for _, c := range courses {
		if c.Exam == nil {
			continue
		}
		out = append(out, OfflineExamItem{OfflineExam: *c.Exam, Code: c.Code, Title: c.Title})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].ExamDate != out[j].ExamDate {
			return out[i].ExamDate < out[j].ExamDate
		}
		return out[i].StartTime < out[j].StartTime
	})
	return out
}

// OfflineSnapshotFor builds the snapshot; (nil, nil) when no student record.
func (s *Service) OfflineSnapshotFor(ctx context.Context, userID int64, userName string) (*OfflineSnapshot, error) {
	me, err := s.Resolve(ctx, userID)
	if err != nil || me == nil {
		return nil, err
	}
	snap := &OfflineSnapshot{
		Version:     OfflineSnapshotVersion,
		GeneratedAt: time.Now().UTC().Format(time.RFC3339),
		Student:     map[string]string{"name": userName, "studentCode": me.StudentCode},
		Courses:     []OfflineCourse{},
		Exams:       []OfflineExamItem{},
	}
	selection := s.Scope.GetTermScope(ctx, me.UniversityID, nil)
	termID := selection.EffectiveID
	if termID == nil {
		for _, t := range selection.Terms {
			if t.IsEffectiveCurrent {
				id := t.ID
				termID = &id
				break
			}
		}
	}
	if termID == nil {
		return snap, nil
	}
	var termTitle, termCode string
	if err := s.Pool.QueryRow(ctx, `select title, "termCode" from academic_terms where id = $1`, *termID).
		Scan(&termTitle, &termCode); err != nil {
		return snap, nil
	}
	snap.Term = &struct {
		Title    string `json:"title"`
		TermCode string `json:"termCode"`
	}{Title: termTitle, TermCode: termCode}

	type enroll struct {
		offeringID  int64
		status      string
		code, title string
		units       float64
		courseType  *string
		professorID *int64
	}
	rows, err := s.Pool.Query(ctx, `
		select e."offeringId", e.status, c.code, c.title, coalesce(c.units,0), c."courseType", co."professorId"
		  from enrollments e
		  join course_offerings co on co.id = e."offeringId"
		  join courses c on c.id = co."courseId"
		 where e."studentId" = $1 and co."termId" = $2
		   and e.status in ('REGISTERED','FINALIZED','WAITLISTED','PENDING_COUNCIL')`, me.ID, *termID)
	if err != nil {
		return nil, err
	}
	var enrolls []enroll
	offeringIDs := []int64{}
	professorIDs := []int64{}
	seenOff, seenProf := map[int64]bool{}, map[int64]bool{}
	for rows.Next() {
		var e enroll
		if err := rows.Scan(&e.offeringID, &e.status, &e.code, &e.title, &e.units, &e.courseType, &e.professorID); err != nil {
			rows.Close()
			return nil, err
		}
		enrolls = append(enrolls, e)
		if !seenOff[e.offeringID] {
			seenOff[e.offeringID] = true
			offeringIDs = append(offeringIDs, e.offeringID)
		}
		if e.professorID != nil && !seenProf[*e.professorID] {
			seenProf[*e.professorID] = true
			professorIDs = append(professorIDs, *e.professorID)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	profMap := map[int64]string{}
	if len(professorIDs) > 0 {
		prows, err := s.Pool.Query(ctx, `
			select st.id, coalesce(u."firstName",''), coalesce(u."lastName",'')
			  from staff st join users u on u.id = st."userId"
			 where st.id = any($1)`, professorIDs)
		if err == nil {
			for prows.Next() {
				var id int64
				var first, last string
				if prows.Scan(&id, &first, &last) == nil {
					profMap[id] = strings.TrimSpace(first + " " + last)
				}
			}
			prows.Close()
		}
	}

	type schedEntry struct {
		classes []OfflineClass
		exam    *OfflineExam
	}
	schedMap := map[int64]*schedEntry{}
	if len(offeringIDs) > 0 {
		srows, err := s.Pool.Query(ctx, `
			select sc."offeringId", sc."scheduleType", sc."weekPattern", sc."dayOfWeek",
			       sc."examDate"::text, sc."startTime"::text, sc."endTime"::text,
			       cr.name, cr."buildingName"
			  from schedules sc
			  join course_offerings co on co.id = sc."offeringId"
			  left join classrooms cr on cr.id = sc."roomId"
			 where co."termId" = $1 and sc."offeringId" = any($2)`, *termID, offeringIDs)
		if err != nil {
			return nil, err
		}
		for srows.Next() {
			var offeringID int64
			var scheduleType, weekPattern, examDate, start, end, room, building *string
			var dayOfWeek *int
			if err := srows.Scan(&offeringID, &scheduleType, &weekPattern, &dayOfWeek,
				&examDate, &start, &end, &room, &building); err != nil {
				srows.Close()
				return nil, err
			}
			entry := schedMap[offeringID]
			if entry == nil {
				entry = &schedEntry{classes: []OfflineClass{}}
				schedMap[offeringID] = entry
			}
			st := ""
			if scheduleType != nil {
				st = *scheduleType
			}
			if st == "EXAM" && examDate != nil && *examDate != "" {
				entry.exam = &OfflineExam{
					ExamDate: *examDate, ExamDateLabel: jalali.ToShamsi(*examDate),
					StartTime: clock5(deref(start)), EndTime: clock5(deref(end)), Room: deref(room),
				}
			} else if st != "EXAM" && dayOfWeek != nil {
				dayName := ""
				if *dayOfWeek >= 0 && *dayOfWeek < len(dayNames) {
					dayName = dayNames[*dayOfWeek]
				} else {
					dayName = "روز " + itoa(*dayOfWeek)
				}
				entry.classes = append(entry.classes, OfflineClass{
					DayOfWeek: dayOfWeek, DayName: dayName,
					StartTime: clock5(deref(start)), EndTime: clock5(deref(end)),
					Room: deref(room), Building: deref(building),
					WeekType: offlineWeekType(weekPattern, scheduleType),
				})
			}
		}
		srows.Close()
		if err := srows.Err(); err != nil {
			return nil, err
		}
	}

	for _, e := range enrolls {
		classes := []OfflineClass{}
		var exam *OfflineExam
		if entry := schedMap[e.offeringID]; entry != nil {
			classes = append(classes, entry.classes...)
			exam = entry.exam
		}
		sort.Slice(classes, func(i, j int) bool {
			di, dj := 7, 7
			if classes[i].DayOfWeek != nil {
				di = *classes[i].DayOfWeek
			}
			if classes[j].DayOfWeek != nil {
				dj = *classes[j].DayOfWeek
			}
			if di != dj {
				return di < dj
			}
			return classes[i].StartTime < classes[j].StartTime
		})
		professor := "نامشخص"
		if e.professorID != nil {
			if name := profMap[*e.professorID]; name != "" {
				professor = name
			}
		}
		courseType := "تخصصی"
		if e.courseType != nil && *e.courseType != "" {
			courseType = *e.courseType
		}
		snap.Courses = append(snap.Courses, OfflineCourse{
			Code: e.code, Title: e.title, Units: e.units, CourseType: courseType,
			Professor: professor, Status: e.status, Classes: classes, Exam: exam,
		})
	}
	snap.Exams = BuildOfflineExams(snap.Courses)
	return snap, nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var buf [12]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}
