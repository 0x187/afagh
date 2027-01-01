// Demo cluster: professor per-page showcase data — transcription of
// upstream FINAL@0345388a afagh-next/src/lib/demo-professor-data.ts.
// Fixed synthetic constants only; no DB/clock/request input (see
// demo_pages.go for the security contract).
package httpapi

import "github.com/gin-gonic/gin"

const (
	demoProfessorName       = "دکتر محمد رضایی"
	demoFacultyName         = "دانشکده مهندسی برق و کامپیوتر"
	demoDepartmentName      = "گروه مهندسی کامپیوتر و فناوری اطلاعات"
	demoAcademicRank        = "استادیار"
	demoContractType        = "تمام‌وقت"
	demoUniversityTitle     = "دانشگاه سراسری"
	demoCertificateUniTitle = "دانشگاه غیرانتفاعی آفاق ارومیه"
)

func demoProfessorIdentity() demoObj {
	return demoObj{
		"name": demoProfessorName, "staffCode": "F-101",
		"academicRank": demoAcademicRank, "contractType": demoContractType,
		"departmentName": demoDepartmentName, "facultyName": demoFacultyName,
		"universityTitle": demoUniversityTitle, "termTitle": demoProfessorTermTitle,
		"termCode": demoTermCode,
	}
}

func demoProfessorLiveSessions() []demoObj {
	return []demoObj{
		{"courseId": 101, "courseCode": "CE-302", "courseTitle": "سیستم‌های عامل",
			"professorName": demoProfessorName, "meetingId": "afagh-demo-ce302-1405",
			"startTime": "08:00", "endTime": "10:00", "isRunning": true,
			"activeParticipantsCount": 31, "recordingsCount": 6},
		{"courseId": 103, "courseCode": "CE-204", "courseTitle": "ساختمان داده‌ها و الگوریتم‌ها",
			"professorName": demoProfessorName, "meetingId": "afagh-demo-ce204-1405",
			"startTime": "10:00", "endTime": "12:00", "isRunning": false,
			"activeParticipantsCount": 0, "recordingsCount": 5},
		{"courseId": 104, "courseCode": "CE-208", "courseTitle": "آزمایشگاه و مبانی سیستم‌های عامل",
			"professorName": demoProfessorName, "meetingId": "afagh-demo-ce208-1405",
			"startTime": "13:30", "endTime": "15:30", "isRunning": false,
			"activeParticipantsCount": 0, "recordingsCount": 3},
	}
}

func demoProfessorDashboard() gin.H {
	classes := []demoObj{
		{"id": 101, "code": "CE-302", "title": "سیستم‌های عامل", "groupNumber": 1, "units": 3,
			"enrolled": 38, "capacity": 40, "roomLabel": "کلاس ۳۰۱ (سمعی و بصری)",
			"timeLabel": "شنبه‌ها ۰۸:۰۰ الی ۱۰:۰۰", "isCoTaught": false},
		{"id": 103, "code": "CE-204", "title": "ساختمان داده‌ها و الگوریتم‌ها", "groupNumber": 1, "units": 3,
			"enrolled": 42, "capacity": 45, "roomLabel": "کلاس ۳۰۲",
			"timeLabel": "دوشنبه‌ها ۰۸:۰۰ الی ۱۰:۰۰", "isCoTaught": false},
		{"id": 104, "code": "CE-208", "title": "آزمایشگاه و مبانی سیستم‌های عامل", "groupNumber": 1, "units": 1,
			"enrolled": 22, "capacity": 25, "roomLabel": "آزمایشگاه نرم‌افزار ۲",
			"timeLabel": "دوشنبه‌ها ۱۳:۳۰ (هفته زوج)", "isCoTaught": true, "coTeacherName": "دکتر مریم رضایی"},
	}
	data := demoObj{
		"professor": demoProfessorIdentity(),
		"summary": demoObj{
			"classCount": 5, "classCountLabel": "گروه درسی",
			"availabilityLabel": "وضعیت اعلام حضور ترم:", "availabilityValue": "✓ ثبت و تایید شده",
			"contractLabel": "قرارداد حق‌التدریس:", "contractValue": "آماده امضای الکترونیک",
			"gradeDeadlineLabel": "مهلت نهایی‌سازی نمرات:", "gradeDeadlineValue": "۴۸ ساعت پس از آزمون",
		},
		"contract": demoObj{
			"contractNo": "CON-1405-CE-082", "signatureStatus": "در انتظار امضای دیجیتال",
			"approvedHoursLabel": "۲۲۴ ساعت در ترم",
			"grossAmount":        190400000, "netAmount": 158032000, "currency": "ریال",
		},
		"classes": classes, "liveSessions": demoProfessorLiveSessions(),
		"recordings": demoRecordings(),
	}
	return demoPage("professor", "dashboard", "کارتابل استاد", demoProfessorTermTitle, data,
		[]demoObj{
			kv("استاد", demoProfessorName+" (F-101) · "+demoAcademicRank),
			kv("گروه‌های درسی", "۵ گروه"),
			kv("اعلام حضور ترم", "✓ ثبت و تایید شده"),
			kv("قرارداد حق‌التدریس", "آماده امضای الکترونیک — در انتظار امضای دیجیتال"),
			kv("مهلت نهایی‌سازی نمرات", "۴۸ ساعت پس از آزمون"),
		},
		[]demoObj{demoTable("کلاس‌ها", []string{"کد", "درس", "گروه", "واحد", "ثبت‌نام/ظرفیت", "مکان", "زمان"}, [][]any{
			{"CE-302", "سیستم‌های عامل", 1, 3, "38/40", "کلاس ۳۰۱ (سمعی و بصری)", "شنبه‌ها ۰۸:۰۰ الی ۱۰:۰۰"},
			{"CE-204", "ساختمان داده‌ها و الگوریتم‌ها", 1, 3, "42/45", "کلاس ۳۰۲", "دوشنبه‌ها ۰۸:۰۰ الی ۱۰:۰۰"},
			{"CE-208", "آزمایشگاه و مبانی سیستم‌های عامل", 1, 1, "22/25", "آزمایشگاه نرم‌افزار ۲", "دوشنبه‌ها ۱۳:۳۰ (هفته زوج)"},
		})})
}

func demoProfessorSchedule() gin.H {
	offerings := []demoObj{
		{"id": 101, "code": "CE-302", "title": "سیستم‌های عامل", "units": 3, "courseType": "اصلی",
			"groupNumber": 1, "enrolledCount": 38, "capacity": 40, "dayOfWeek": 0, "dayName": "شنبه",
			"startTime": "08:00", "endTime": "10:00", "roomName": "کلاس ۳۰۱ (سمعی و بصری)",
			"buildingName": demoFacultyName, "weekType": "ALL", "isCoTaught": false},
		{"id": 102, "code": "CE-302", "title": "سیستم‌های عامل", "units": 3, "courseType": "اصلی",
			"groupNumber": 2, "enrolledCount": 36, "capacity": 40, "dayOfWeek": 0, "dayName": "شنبه",
			"startTime": "10:00", "endTime": "12:00", "roomName": "کلاس ۳۰۱ (سمعی و بصری)",
			"buildingName": demoFacultyName, "weekType": "ALL", "isCoTaught": false},
		{"id": 103, "code": "CE-204", "title": "ساختمان داده‌ها و الگوریتم‌ها", "units": 3, "courseType": "اصلی",
			"groupNumber": 1, "enrolledCount": 42, "capacity": 45, "dayOfWeek": 2, "dayName": "دوشنبه",
			"startTime": "08:00", "endTime": "10:00", "roomName": "کلاس ۳۰۲ (ویدیو پروژکتور)",
			"buildingName": demoFacultyName, "weekType": "ALL", "isCoTaught": false},
		{"id": 104, "code": "CE-208", "title": "آزمایشگاه سیستم‌های عامل و شبکه", "units": 1, "courseType": "عملی",
			"groupNumber": 1, "enrolledCount": 22, "capacity": 25, "dayOfWeek": 2, "dayName": "دوشنبه",
			"startTime": "13:30", "endTime": "15:30", "roomName": "آزمایشگاه نرم‌افزار ۲",
			"buildingName": "مجتمع آزمایشگاه‌های مرکزی", "weekType": "EVEN", "isCoTaught": true,
			"coRole": "LAB", "coPartnerName": "دکتر مریم رضایی (استاد تئوری)"},
		{"id": 105, "code": "CE-410", "title": "مهندسی اینترنت و وب پیشرفته", "units": 3, "courseType": "تخصصی",
			"groupNumber": 1, "enrolledCount": 34, "capacity": 35, "dayOfWeek": 4, "dayName": "چهارشنبه",
			"startTime": "10:00", "endTime": "12:00", "roomName": "کلاس ۳۰۱ (سمعی و بصری)",
			"buildingName": demoFacultyName, "weekType": "ALL", "isCoTaught": false},
	}
	data := demoObj{"professor": demoProfessorIdentity(), "offerings": offerings}
	rows := make([][]any, 0, len(offerings))
	for _, o := range offerings {
		rows = append(rows, []any{o["dayName"], o["startTime"], o["endTime"], o["code"],
			o["title"], o["groupNumber"], o["roomName"]})
	}
	return demoPage("professor", "schedule", "برنامه هفتگی استاد", demoProfessorTermTitle, data,
		[]demoObj{kv("استاد", demoProfessorName+" · "+demoDepartmentName),
			kv("ارائه‌ها", "۵ گروه درسی")},
		[]demoObj{demoTable("برنامه هفتگی", []string{"روز", "شروع", "پایان", "کد", "درس", "گروه", "مکان"}, rows)})
}

func demoGradeStudents() []demoObj {
	return []demoObj{
		{"studentId": 1, "studentCode": "401123401", "fullName": "امیرحسین رضایی"},
		{"studentId": 2, "studentCode": "401123402", "fullName": "سارا کاظمی"},
		{"studentId": 3, "studentCode": "401123403", "fullName": "محمدحسین حسینی"},
		{"studentId": 4, "studentCode": "401123404", "fullName": "فاطمه احمدی"},
		{"studentId": 5, "studentCode": "401123405", "fullName": "علیرضا کریمی"},
		{"studentId": 11, "studentCode": "402123501", "fullName": "کیان سلطانی"},
		{"studentId": 12, "studentCode": "402123502", "fullName": "یلدا ابراهیمی"},
	}
}

func demoProfessorGrades() gin.H {
	offerings := []demoObj{
		{
			"id": 101, "code": "CE-302", "title": "سیستم‌های عامل", "groupNumber": 1, "units": 3,
			"courseType": "اصلی", "isCoTaught": false,
			"rubric": demoObj{"midterm": 5, "homework": 3, "participation": 2, "practical": 0, "finalExam": 10},
			"students": []demoObj{
				{"studentId": 1, "studentCode": "401123401", "fullName": "امیرحسین رضایی", "midtermScore": 4.5, "homeworkScore": 3.0, "participationScore": 2.0, "practicalScore": 0.0, "finalExamScore": 8.5, "calculatedFinalScore": 18.0, "status": "TEMPORARY"},
				{"studentId": 2, "studentCode": "401123402", "fullName": "سارا کاظمی", "midtermScore": 4.0, "homeworkScore": 2.5, "participationScore": 2.0, "practicalScore": 0.0, "finalExamScore": 9.0, "calculatedFinalScore": 17.5, "status": "TEMPORARY"},
				{"studentId": 3, "studentCode": "401123403", "fullName": "محمدحسین حسینی", "midtermScore": 2.0, "homeworkScore": 1.5, "participationScore": 1.0, "practicalScore": 0.0, "finalExamScore": 4.5, "calculatedFinalScore": 9.0, "status": "TEMPORARY"},
				{"studentId": 4, "studentCode": "401123404", "fullName": "فاطمه احمدی", "midtermScore": 5.0, "homeworkScore": 3.0, "participationScore": 2.0, "practicalScore": 0.0, "finalExamScore": 9.5, "calculatedFinalScore": 19.5, "status": "TEMPORARY"},
				{"studentId": 5, "studentCode": "401123405", "fullName": "علیرضا کریمی", "midtermScore": 3.5, "homeworkScore": 2.0, "participationScore": 1.5, "practicalScore": 0.0, "finalExamScore": 6.5, "calculatedFinalScore": 13.5, "status": "TEMPORARY"},
			},
			"appeals": []demoObj{
				{"id": 501, "studentId": 3, "studentCode": "401123403", "fullName": "محمدحسین حسینی",
					"currentGrade": 9.0, "status": "OPEN", "createdAt": "۱۴۰۵/۰۹/۱۰ - ساعت ۱۴:۳۰",
					"studentMessage": "استاد محترم، بنده تمرین سری دوم و کوئیز میان‌ترم را در سامانه ارسال کرده بودم ولی در نمره نهایی اعمال نشده است. در صورت امکان مجدداً بررسی فرمایید."},
			},
		},
		{
			"id": 104, "code": "CE-208", "title": "آزمایشگاه و مبانی سیستم‌های عامل", "groupNumber": 1, "units": 2,
			"courseType": "عملی", "isCoTaught": true,
			"coTaughtDetails": demoObj{
				"theoryProfName": "دکتر مریم رضایی", "theoryProfStaffCode": "F-102",
				"theoryWeightRatio": 0.60, "theoryWeightMarks": 12, "theorySigned": false,
				"labProfName": demoProfessorName, "labProfStaffCode": "F-101",
				"labWeightRatio": 0.40, "labWeightMarks": 8, "labSigned": false,
				"currentProfRole": "LAB",
			},
			"rubric": demoObj{"midterm": 0, "homework": 0, "participation": 0, "practical": 20, "finalExam": 0},
			"students": []demoObj{
				{"studentId": 1, "studentCode": "401123401", "fullName": "امیرحسین رضایی", "theoryProfScore": 17.25, "labProfScore": 18.25, "calculatedFinalScore": 17.65, "status": "TEMPORARY"},
				{"studentId": 2, "studentCode": "401123402", "fullName": "سارا کاظمی", "theoryProfScore": 16.0, "labProfScore": 18.75, "calculatedFinalScore": 17.1, "status": "TEMPORARY"},
				{"studentId": 5, "studentCode": "401123405", "fullName": "علیرضا کریمی", "theoryProfScore": 13.0, "labProfScore": 15.0, "calculatedFinalScore": 13.8, "status": "TEMPORARY"},
			},
			"appeals": []demoObj{
				{"id": 502, "studentId": 5, "studentCode": "401123405", "fullName": "علیرضا کریمی",
					"currentGrade": 13.8, "appealSection": "PRACTICAL", "status": "OPEN",
					"createdAt":      "۱۴۰۵/۰۹/۱۲ - ساعت ۱۱:۰۰",
					"studentMessage": "استاد محترم آزمایشگاه، پروژه عملی سیستم‌های عامل را تحویل داده بودم ولی نمره عملی ۱۵ منظور شده است. لطفاً بازبینی فرمایید."},
			},
		},
		{
			"id": 103, "code": "CE-204", "title": "ساختمان داده‌ها و الگوریتم‌ها", "groupNumber": 1, "units": 3,
			"courseType": "اصلی", "isCoTaught": false,
			"rubric": demoObj{"midterm": 6, "homework": 4, "participation": 0, "practical": 0, "finalExam": 10},
			"students": []demoObj{
				{"studentId": 11, "studentCode": "402123501", "fullName": "کیان سلطانی", "midtermScore": 5.5, "homeworkScore": 4.0, "finalExamScore": 9.0, "calculatedFinalScore": 18.5, "status": "DRAFT"},
				{"studentId": 12, "studentCode": "402123502", "fullName": "یلدا ابراهیمی", "midtermScore": 5.0, "homeworkScore": 3.5, "finalExamScore": 8.0, "calculatedFinalScore": 16.5, "status": "DRAFT"},
			},
			"appeals": []demoObj{},
		},
	}
	data := demoObj{"professor": demoProfessorIdentity(),
		"universityTitle": demoCertificateUniTitle, "offerings": offerings}
	return demoPage("professor", "grades", "ثبت نمرات", demoProfessorTermTitle, data,
		[]demoObj{kv("استاد", demoProfessorName), kv("ارائه‌ها", "۳ درس · ۲ اعتراض باز")},
		[]demoObj{
			demoTable("سیستم‌های عامل (CE-302)", []string{"دانشجو", "شماره دانشجویی", "میان‌ترم", "تمرین", "مشارکت", "پایان‌ترم", "نهایی", "وضعیت"}, [][]any{
				{"امیرحسین رضایی", "401123401", 4.5, 3.0, 2.0, 8.5, 18.0, "TEMPORARY"},
				{"سارا کاظمی", "401123402", 4.0, 2.5, 2.0, 9.0, 17.5, "TEMPORARY"},
				{"محمدحسین حسینی", "401123403", 2.0, 1.5, 1.0, 4.5, 9.0, "TEMPORARY"},
				{"فاطمه احمدی", "401123404", 5.0, 3.0, 2.0, 9.5, 19.5, "TEMPORARY"},
				{"علیرضا کریمی", "401123405", 3.5, 2.0, 1.5, 6.5, 13.5, "TEMPORARY"},
			}),
			demoTable("آزمایشگاه و مبانی سیستم‌های عامل (CE-208) — تئوری ۶۰٪ / آزمایشگاه ۴۰٪",
				[]string{"دانشجو", "نمره تئوری", "نمره آزمایشگاه", "نهایی", "وضعیت"}, [][]any{
					{"امیرحسین رضایی", 17.25, 18.25, 17.65, "TEMPORARY"},
					{"سارا کاظمی", 16.0, 18.75, 17.1, "TEMPORARY"},
					{"علیرضا کریمی", 13.0, 15.0, 13.8, "TEMPORARY"},
				}),
			demoTable("ساختمان داده‌ها و الگوریتم‌ها (CE-204)", []string{"دانشجو", "شماره دانشجویی", "میان‌ترم", "تمرین", "پایان‌ترم", "نهایی", "وضعیت"}, [][]any{
				{"کیان سلطانی", "402123501", 5.5, 4.0, 9.0, 18.5, "DRAFT"},
				{"یلدا ابراهیمی", "402123502", 5.0, 3.5, 8.0, 16.5, "DRAFT"},
			}),
		})
}

type demoSessionSeed struct {
	no                            int
	date, start, end, room, topic string
	held, makeup                  bool
	replaced                      int
	overrides                     map[int]demoObj
}

func demoBuildSessions(offeringID int, studentIDs []int, seeds []demoSessionSeed) []demoObj {
	out := make([]demoObj, 0, len(seeds))
	for _, s := range seeds {
		statuses := demoObj{}
		for _, id := range studentIDs {
			statuses[itoa(id)] = demoObj{"status": "PRESENT"}
		}
		for id, att := range s.overrides {
			statuses[itoa(id)] = att
		}
		verified := s.held && !s.makeup
		profStatus := "UPCOMING"
		detail := "جلسه در انتظار برگزاری/ثبت"
		var check any
		switch {
		case s.makeup:
			profStatus = "APPROVED_MAKEUP"
			detail = "تخصیص مستقیم کلاس " + s.room + " توسط استاد در ۱۴۰۵/۰۹/۰۸"
		case verified:
			profStatus = "VERIFIED_PRESENT"
			detail = "حضور استاد در این جلسه ثبت شده است."
			check = demoObj{"verificationMethod": "BIOMETRIC_CHAIN_MATCHING",
				"ipAddress": "192.168.10.45", "recordedAt": s.date + " - ساعت ۰۷:۴۸"}
		}
		sess := demoObj{
			"id": offeringID*1000 + s.no, "sessionNo": s.no, "sessionDate": s.date,
			"startTime": s.start, "endTime": s.end, "roomName": s.room, "topic": s.topic,
			"isHeld": s.held, "isMakeUp": s.makeup,
			"professorStatus": profStatus, "verificationDetail": detail,
			"professorCheck": check, "studentStatuses": statuses,
		}
		if s.replaced != 0 {
			sess["replacedSessionNo"] = s.replaced
		}
		out = append(out, sess)
	}
	return out
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b [12]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

func demoProfessorAttendance() gin.H {
	room301 := "کلاس ۳۰۱ (سمعی و بصری)"
	labRoom := "آزمایشگاه نرم‌افزار ۲"
	room302 := "کلاس ۳۰۲ (ویدیو پروژکتور)"
	makeupTopic := "جلسه جبرانی: مدیریت بن‌بست و الگوریتم‌های بانکدار در سیستم‌عامل"

	agent := []demoSessionSeed{
		{1, "۱۴۰۵/۰۷/۰۵", "۰۸:۰۰", "۱۰:۰۰", room301, "جلسهٔ ۱ — سیستم‌های عامل: معرفی درس و ساختار عامل‌ها", true, false, 0, nil},
		{2, "۱۴۰۵/۰۷/۱۲", "۰۸:۰۰", "۱۰:۰۰", room301, "جلسهٔ ۲ — سیستم‌های عامل: محیط‌ها و معماری‌های عامل", true, false, 0, map[int]demoObj{4: {"status": "LATE", "lateMinutes": 15}}},
		{3, "۱۴۰۵/۰۷/۱۹", "۰۸:۰۰", "۱۰:۰۰", room301, "جلسهٔ ۳ — سیستم‌های عامل: استدلال و نمایش دانش", true, false, 0, map[int]demoObj{3: {"status": "ABSENT"}}},
		{4, "۱۴۰۵/۰۷/۲۶", "۰۸:۰۰", "۱۰:۰۰", room301, "جلسهٔ ۴ — سیستم‌های عامل: برنامه‌ریزی و جست‌وجوی حالت‌فضا", true, false, 0, map[int]demoObj{5: {"status": "LATE", "lateMinutes": 20}}},
		{5, "۱۴۰۵/۰۸/۰۲", "۰۸:۰۰", "۱۰:۰۰", room301, "جلسهٔ ۵ — سیستم‌های عامل: شبکه‌های اجتماعی و بازار", true, false, 0, map[int]demoObj{2: {"status": "EXCUSED"}}},
		{6, "۱۴۰۵/۰۸/۰۹", "۰۸:۰۰", "۱۰:۰۰", room301, "جلسهٔ ۶ — سیستم‌های عامل: چندعاملی و هماهنگی", true, false, 0, map[int]demoObj{3: {"status": "ABSENT"}}},
		{7, "۱۴۰۵/۰۹/۰۸", "۰۸:۰۰", "۱۰:۰۰", room301, "جلسهٔ ۷ — سیستم‌های عامل: یادگیری تقویتی کاربردی", true, false, 0, map[int]demoObj{3: {"status": "ABSENT"}}},
		{104, "۱۴۰۵/۰۹/۲۹", "۱۳:۳۰", "۱۵:۳۰", room301, makeupTopic, false, true, 4, nil},
	}
	lab := []demoSessionSeed{
		{1, "۱۴۰۵/۰۷/۱۲", "۱۳:۳۰", "۱۵:۳۰", labRoom, "جلسهٔ ۱ — آزمایشگاه سیستم‌های عامل و شبکه: راه‌اندازی محیط آزمایش", true, false, 0, nil},
		{2, "۱۴۰۵/۰۷/۲۶", "۱۳:۳۰", "۱۵:۳۰", labRoom, "جلسهٔ ۲ — پیاده‌سازی یک عامل ساده در شبکهٔ محلی", true, false, 0, map[int]demoObj{5: {"status": "ABSENT"}}},
		{3, "۱۴۰۵/۰۸/۰۹", "۱۳:۳۰", "۱۵:۳۰", labRoom, "جلسهٔ ۳ — سنجش کارایی و تحلیل پیام‌ها", true, false, 0, nil},
		{4, "۱۴۰۵/۰۹/۰۵", "۱۳:۳۰", "۱۵:۳۰", labRoom, "جلسهٔ ۴ — سناریوی چندعاملی پایانی", true, false, 0, nil},
	}
	dataS := []demoSessionSeed{
		{1, "۱۴۰۵/۰۷/۱۲", "۰۸:۰۰", "۱۰:۰۰", room302, "جلسهٔ ۱ — ساختمان داده‌ها و الگوریتم‌ها: تحلیل الگوریتم‌های بازگشتی", true, false, 0, nil},
		{2, "۱۴۰۵/۰۷/۲۶", "۰۸:۰۰", "۱۰:۰۰", room302, "جلسهٔ ۲ — ساختمان داده‌ها و الگوریتم‌ها: ساختار‌های داده‌ای پایه", true, false, 0, map[int]demoObj{12: {"status": "LATE", "lateMinutes": 10}}},
		{3, "۱۴۰۵/۰۸/۰۹", "۰۸:۰۰", "۱۰:۰۰", room302, "جلسهٔ ۳ — ساختمان داده‌ها و الگوریتم‌ها: درخت‌های AVL", true, false, 0, nil},
	}

	students := demoGradeStudents()
	pick := func(ids ...int) []demoObj {
		out := []demoObj{}
		for _, id := range ids {
			for _, s := range students {
				if s["studentId"] == id {
					out = append(out, demoObj{"id": id, "studentCode": s["studentCode"],
						"fullName": s["fullName"]})
				}
			}
		}
		return out
	}

	offerings := []demoObj{
		{"id": 101, "code": "CE-302", "title": "سیستم‌های عامل", "groupNumber": 1, "units": 3,
			"roomName": room301, "scheduleTime": "شنبه‌ها ۰۸:۰۰ الی ۱۰:۰۰",
			"students": pick(1, 2, 3, 4, 5), "sessions": demoBuildSessions(101, []int{1, 2, 3, 4, 5}, agent)},
		{"id": 103, "code": "CE-204", "title": "ساختمان داده‌ها و الگوریتم‌ها", "groupNumber": 1, "units": 3,
			"roomName": room302, "scheduleTime": "دوشنبه‌ها ۰۸:۰۰ الی ۱۰:۰۰",
			"students": pick(11, 12), "sessions": demoBuildSessions(103, []int{11, 12}, dataS)},
		{"id": 104, "code": "CE-208", "title": "آزمایشگاه و مبانی سیستم‌های عامل", "groupNumber": 1, "units": 2,
			"roomName": labRoom, "scheduleTime": "دوشنبه‌ها ۱۳:۳۰ الی ۱۵:۳۰ (هفته زوج)",
			"students": pick(1, 2, 5), "sessions": demoBuildSessions(104, []int{1, 2, 5}, lab)},
	}

	data := demoObj{
		"professor": demoProfessorIdentity(), "todayJalali": "۱۴۰۵/۰۹/۰۸",
		"defaultOfferingId": 101, "defaultSessionNo": 7, "defaultRoomId": 101,
		"rooms": []demoObj{
			{"id": 101, "name": room301, "capacity": 40, "type": "THEORY"},
			{"id": 102, "name": room302, "capacity": 45, "type": "THEORY"},
			{"id": 103, "name": labRoom, "capacity": 25, "type": "LAB"},
			{"id": 104, "name": "کلاس ۳۰۴", "capacity": 30, "type": "THEORY"},
		},
		"biometricBanner": demoObj{
			"title":       "موتور تطبیق هوشمند تردد بیومتریک و پیوستگی کلاس‌ها:",
			"statusLabel": "✓ فعال (Chain Matching)",
			"detail":      "اثر انگشت در گیت ورودی (ساعت ۰۷:۴۸) ثبت شده است. برای کلاس‌های متوالی پشت‌سرهم، سیستم به‌طور خودکار حضور شما را تایید کرده و نیازی به ثبت مکرر اثر انگشت نیست.",
			"ipLabel":     "IP: 192.168.10.45 (شبکه داخلی دانشگاه)",
			"payrollNote": "در فیش حقوقی لحاظ شد.",
		},
		"makeupFormDefaults": demoObj{
			"replacedSessionNo": 4, "sessionDate": "۱۴۰۵/۰۹/۰۸",
			"sessionTime": "۱۳:۳۰ الی ۱۵:۳۰", "topic": makeupTopic,
			"reason": "هم‌پوشانی با شرکت در سمینار تخصصی دانشگاه",
		},
		"offerings": offerings,
		"makeupHistory": []demoObj{
			{"id": 8801, "offeringId": 101, "courseTitle": "سیستم‌های عامل", "groupNumber": 1,
				"professorName": demoProfessorName, "replacedSessionNo": 4,
				"sessionDate": "۱۴۰۵/۰۹/۲۹", "sessionTime": "۱۳:۳۰ الی ۱۵:۳۰", "roomName": room301,
				"topic": makeupTopic, "reason": "هم‌پوشانی با شرکت در سمینار تخصصی دانشگاه",
				"status": "APPROVED_DIRECT", "allocatedAt": "۱۴۰۵/۰۹/۰۳ ساعت ۱۰:۱۵"},
		},
	}
	sessionRows := func(seeds []demoSessionSeed) [][]any {
		rows := make([][]any, 0, len(seeds))
		for _, s := range seeds {
			rows = append(rows, []any{s.no, s.date, s.start + " الی " + s.end, s.room, s.topic})
		}
		return rows
	}
	return demoPage("professor", "attendance", "حضور و غیاب", demoProfessorTermTitle, data,
		[]demoObj{
			kv("استاد", demoProfessorName), kv("امروز (نمایشی)", "۱۴۰۵/۰۹/۰۸"),
			kv("بیومتریک", "✓ فعال (Chain Matching) — اثر انگشت گیت ۰۷:۴۸"),
			kv("جلسه جبرانی", "جایگزین جلسه ۴ — ۱۴۰۵/۰۹/۲۹ ساعت ۱۳:۳۰ الی ۱۵:۳۰"),
		},
		[]demoObj{
			demoTable("سیستم‌های عامل (CE-302) — جلسات", []string{"جلسه", "تاریخ", "ساعت", "مکان", "موضوع"}, sessionRows(agent)),
			demoTable("ساختمان داده‌ها و الگوریتم‌ها (CE-204) — جلسات", []string{"جلسه", "تاریخ", "ساعت", "مکان", "موضوع"}, sessionRows(dataS)),
			demoTable("آزمایشگاه و مبانی سیستم‌های عامل (CE-208) — جلسات", []string{"جلسه", "تاریخ", "ساعت", "مکان", "موضوع"}, sessionRows(lab)),
		})
}

func demoProfessorAvailability() gin.H {
	data := demoObj{
		"professor": demoObj{
			"name": demoProfessorName, "staffCode": "F-101",
			"academicRank": demoAcademicRank, "contractType": demoContractType,
			"departmentName": demoDepartmentName, "maxWeeklyUnits": 12,
		},
		"terms": []demoObj{{"id": 0, "code": demoTermCode, "title": demoProfessorTermTitle, "isCurrent": true}},
		"summary": demoObj{
			"trackingCodeLabel": "کد رهگیری ثبت:", "trackingCode": "REQ-AVL-140501",
			"processStatusLabel": "وضعیت فرآیند:", "processStatus": "تحویل به مدیر گروه آموزشی",
			"nextNoticeLabel": "اطلاع‌رسانی بعدی:", "nextNotice": "اعلان انتشار برنامه هفتگی نهایی",
		},
	}
	return demoPage("professor", "availability", "اعلام ساعات حضور", demoProfessorTermTitle, data,
		[]demoObj{
			kv("استاد", demoProfessorName+" · "+demoAcademicRank+" · "+demoContractType),
			kv("سقف واحد هفتگی", "۱۲ واحد"),
			kv("کد رهگیری ثبت", "REQ-AVL-140501"),
			kv("وضعیت فرآیند", "تحویل به مدیر گروه آموزشی"),
			kv("اطلاع‌رسانی بعدی", "اعلان انتشار برنامه هفتگی نهایی"),
		},
		[]demoObj{})
}

func demoProfessorContract() gin.H {
	lines := []demoObj{
		{"offeringId": 101, "code": "CE-302", "title": "سیستم‌های عامل", "groupNumber": 1, "theoryUnits": 3, "practicalUnits": 0, "weeklyHours": 3, "termTotalHours": 48},
		{"offeringId": 102, "code": "CE-302", "title": "سیستم‌های عامل", "groupNumber": 2, "theoryUnits": 3, "practicalUnits": 0, "weeklyHours": 3, "termTotalHours": 48},
		{"offeringId": 103, "code": "CE-204", "title": "ساختمان داده‌ها و الگوریتم‌ها", "groupNumber": 1, "theoryUnits": 3, "practicalUnits": 0, "weeklyHours": 3, "termTotalHours": 48},
		{"offeringId": 104, "code": "CE-208", "title": "آزمایشگاه سیستم‌های عامل و شبکه", "groupNumber": 1, "theoryUnits": 0, "practicalUnits": 2, "weeklyHours": 2, "termTotalHours": 32},
		{"offeringId": 105, "code": "CE-410", "title": "مهندسی اینترنت و وب پیشرفته", "groupNumber": 1, "theoryUnits": 3, "practicalUnits": 0, "weeklyHours": 3, "termTotalHours": 48},
	}
	data := demoObj{
		"universityTitle": demoUniversityTitle,
		"document": demoObj{
			"code": "AF-CON-1405", "version": "۲٫۱", "sealCode": "DIGITAL-SIG-UNIV-1405",
			"date":        "۱۴۰۵/۰۷/۰۱",
			"paymentNote": "۵۰٪ از مبلغ قرارداد پس از برگزاری موفق امتحانات میان‌ترم و ثبت حضور و غیاب منظم به‌عنوان پیش‌پرداخت، و ۵۰٪ باقیمانده پس از تحویل نهایی نمرات در سامانه گلستان/آفاق و پاسخ‌دهی به کلیه اعتراضات دانشجویان تسویه خواهد شد.",
		},
		"contract": demoObj{
			"contractNo": "AF-CON-1405", "contractDate": "۱۴۰۵/۰۷/۰۱",
			"termTitle": demoProfessorTermTitle, "professorName": demoProfessorName,
			"nationalCodeMasked": "۰۰۱۱۱۱**۱۱۱۱", "staffCode": "F-101",
			"bankAccountMasked": "0101******89",
			"staffType":         demoContractType, "academicRank": demoAcademicRank,
			"degree": "دکتری مهندسی کامپیوتر", "departmentName": demoDepartmentName,
			"cooperationType": demoContractType, "hourlyRate": 850000,
			"lines": lines, "totalTermHours": 224, "totalUnits": 14,
			"grossAmount": 190400000, "taxRatePercent": 10, "taxDeduction": 19040000,
			"insuranceRatePercent": 7, "insuranceDeduction": 13328000,
			"netAmount": 158032000, "midtermPayment": 79016000, "finalPayment": 79016000,
			"signatureStatus": "PENDING", "signedAt": nil, "digitalHash": nil,
		},
	}
	rows := make([][]any, 0, len(lines))
	for _, l := range lines {
		rows = append(rows, []any{l["code"], l["title"], l["groupNumber"],
			l["theoryUnits"], l["practicalUnits"], l["weeklyHours"], l["termTotalHours"]})
	}
	return demoPage("professor", "contract", "قرارداد حق‌التدریس", demoProfessorTermTitle, data,
		[]demoObj{
			kv("استاد", demoProfessorName+" (F-101) · "+demoAcademicRank),
			kv("شماره قرارداد", "AF-CON-1405 · ۱۴۰۵/۰۷/۰۱"),
			kv("مجموع", "۱۴ واحد · ۲۲۴ ساعت · نرخ ساعتی ۸۵۰٬۰۰۰ ریال"),
			kv("ناخالص / خالص", "۱۹۰٬۴۰۰٬۰۰۰ / ۱۵۸٬۰۳۲٬۰۰۰ ریال"),
			kv("کسورات", "مالیات ۱۰٪ (۱۹٬۰۴۰٬۰۰۰) · بیمه ۷٪ (۱۳٬۳۲۸٬۰۰۰)"),
			kv("وضعیت امضا", "PENDING — در انتظار امضای دیجیتال"),
		},
		[]demoObj{demoTable("ردیف‌های قرارداد", []string{"کد", "درس", "گروه", "واحد تئوری", "واحد عملی", "ساعت هفتگی", "ساعت ترم"}, rows)})
}

func demoProfessorVirtualClasses() gin.H {
	data := demoObj{"liveSessions": demoProfessorLiveSessions(), "recordings": demoRecordings()}
	return demoPage("professor", "virtual-classes", "کلاس‌های مجازی استاد", demoProfessorTermTitle, data,
		[]demoObj{kv("نشست‌ها", "۳ نشست (۱ در حال برگزاری)")},
		[]demoObj{
			demoTable("نشست‌ها", []string{"درس", "کد", "شروع", "پایان", "شرکت‌کننده", "ضبط"}, [][]any{
				{"سیستم‌های عامل", "CE-302", "08:00", "10:00", 31, 6},
				{"ساختمان داده‌ها و الگوریتم‌ها", "CE-204", "10:00", "12:00", 0, 5},
				{"آزمایشگاه و مبانی سیستم‌های عامل", "CE-208", "13:30", "15:30", 0, 3},
			}),
			demoTable("ضبط‌ها", []string{"عنوان", "مشخصات"}, [][]any{
				{"جلسه ۸: حل تمرین و میان‌ترم", "مدت: ۹۰ دقیقه · کیفیت 1080p"},
				{"جلسه ۷: مفاهیم پایه و معماری سیستم", "مدت: ۸۵ دقیقه · کیفیت 1080p"},
			}),
		})
}
