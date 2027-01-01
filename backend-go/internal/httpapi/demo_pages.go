// ═══ Demo cluster: per-page showcase data (upstream FINAL@0345388a) ═══
//
// Port of afagh-next/src/lib/demo-student-data.ts + demo-professor-data.ts
// and the demo branches of the student/professor pages that consume them:
//
//	student:   dashboard, chart, exam-card, finance, finance-transcript,
//	           transcript (header fallback only, exactly like upstream),
//	           virtual-classes
//	professor: dashboard, schedule, attendance, grades, availability,
//	           contract, virtual-classes (moodle-bbb demo live sessions)
//
// Security contract (fail-closed, no real-data leak):
//   - served only while OpsDemoMode() is on (opt-in, never production,
//     build-time lock wins); otherwise indistinguishable 404;
//   - every value below is a fixed synthetic constant transcribed from
//     upstream — this file performs NO database read, NO clock read and
//     takes NO identifier from the request, so it cannot surface a real
//     record even on a populated database;
//   - national codes / bank account are masked even though the upstream
//     constants are synthetic demo-account identifiers (least exposure);
//   - term-filter behaviour mirrors upstream: a foreign term filter on a
//     student page yields only the honest termFilterNotice (no invented
//     data for that term); professor pages show the notice alongside the
//     fixed demo-term data, as upstream does.
package httpapi

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

type demoObj = map[string]any

const (
	demoStudentTermTitle   = "نیمسال اول ۱۴۰۵-۱۴۰۴"
	demoProfessorTermTitle = "نیمسال اول ۱۴۰۵–۱۴۰۶ (مهر ۱۴۰۵)"
	demoTermCode           = "1405-1"
	demoNotice             = "داده‌ها کاملاً ساختگی‌اند و از پایگاه داده خوانده نشده‌اند."
)

// demoPageIndex lists every per-page demo payload (role/page), for the
// /ops/demo summary and for clients discovering the showcase surface.
func demoPageIndex() []string {
	return []string{
		"student/dashboard", "student/chart", "student/exam-card",
		"student/finance", "student/finance-transcript",
		"student/transcript", "student/virtual-classes",
		"professor/dashboard", "professor/schedule",
		"professor/attendance", "professor/grades",
		"professor/availability", "professor/contract",
		"professor/virtual-classes",
	}
}

func demoStudentTermNotice(termTitle string) string {
	return "دادهٔ نمایشی حساب دمو فقط برای «" + demoStudentTermTitle +
		"» آماده است؛ برای نیمسال «" + termTitle +
		"» رکوردی در این حساب نمایشی ثبت نشده است. برای دیدن دادهٔ نمایشی، فیلتر نیمسال را پاک کنید."
}

func demoProfessorTermNotice(termTitle string) string {
	return "دادهٔ نمایشی حساب دموی استاد فقط برای «" + demoProfessorTermTitle +
		"» آماده است؛ برای نیمسال «" + termTitle +
		"» رکوردی در این حساب نمایشی ثبت نشده است. برای دیدن دادهٔ نمایشی، فیلتر نیمسال را پاک کنید."
}

// demoPage is one page payload: upstream-shaped `data` plus a generic
// presentation layer (summary/tables) so the React demo panel can render
// every page without per-page components.
func demoPage(role, page, title, termTitle string, data demoObj,
	summary []demoObj, tables []demoObj) gin.H {
	return gin.H{
		"demo": true, "role": role, "page": page, "title": title,
		"termTitle": termTitle, "termCode": demoTermCode,
		"notice": demoNotice, "data": data,
		"summary": summary, "tables": tables,
	}
}

func kv(label, value string) demoObj { return demoObj{"label": label, "value": value} }

func demoTable(title string, columns []string, rows [][]any) demoObj {
	return demoObj{"title": title, "columns": columns, "rows": rows}
}

// opsDemoPagePayload resolves one page. term is the optional term-filter
// title/code from the request; it is only ever echoed back inside the
// fixed notice sentence (length-capped), never used to look anything up.
func opsDemoPagePayload(role, page, term string) (gin.H, bool) {
	term = strings.TrimSpace(term)
	if r := []rune(term); len(r) > 100 {
		term = string(r[:100])
	}
	foreignTerm := term != "" && term != demoTermCode &&
		term != demoStudentTermTitle && term != demoProfessorTermTitle

	var payload gin.H
	switch role + "/" + page {
	case "student/dashboard":
		payload = demoStudentDashboard()
	case "student/chart":
		payload = demoStudentChart()
	case "student/exam-card":
		payload = demoStudentExamCard()
	case "student/finance", "student/finance-transcript":
		payload = demoStudentFinance(page)
	case "student/transcript":
		payload = demoStudentTranscript()
	case "student/virtual-classes":
		payload = demoStudentVirtualClasses()
	case "professor/dashboard":
		payload = demoProfessorDashboard()
	case "professor/schedule":
		payload = demoProfessorSchedule()
	case "professor/attendance":
		payload = demoProfessorAttendance()
	case "professor/grades":
		payload = demoProfessorGrades()
	case "professor/availability":
		payload = demoProfessorAvailability()
	case "professor/contract":
		payload = demoProfessorContract()
	case "professor/virtual-classes":
		payload = demoProfessorVirtualClasses()
	default:
		return nil, false
	}

	if foreignTerm {
		payload["filteredTermTitle"] = term
		if role == "student" && page != "transcript" {
			// Upstream student pages render ONLY the notice (virtual
			// classes: empty list + notice) for a foreign term.
			payload["termFilterNotice"] = demoStudentTermNotice(term)
			payload["data"] = demoObj{}
			payload["summary"] = []demoObj{}
			payload["tables"] = []demoObj{}
		} else if role == "professor" {
			// Upstream professor pages render notice + demo-term data.
			payload["termFilterNotice"] = demoProfessorTermNotice(term)
		}
		// student/transcript: upstream applies no demo term notice
		// (header fallback only) — data stays, no notice invented.
	}
	return payload, true
}

// demoPageHandler serves GET /ops/demo/pages/:role/:page[?term=...].
func (a *OpsParityAPI) demoPageHandler(c *gin.Context) {
	if !OpsDemoMode() {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "یافت نشد."})
		return
	}
	payload, ok := opsDemoPagePayload(c.Param("role"), c.Param("page"), c.Query("term"))
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "یافت نشد."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": payload})
}

// ── shared synthetic identities (demo-student-data DEMO_STUDENT) ──

func demoStudentIdentity() demoObj {
	return demoObj{
		"fullName": "علی رضایی اصل", "studentCode": "31412001",
		"nationalCodeMasked": "۱۰۱۰۱۰**۱۰۱۰",
		"majorName":          "مهندسی کامپیوتر", "degreeTitle": "کارشناسی پیوسته",
		"entryYear": 1403, "entryYearFa": "۱۴۰۳", "studyTypeFa": "روزانه",
		"regulationTitle": "آیین‌نامه آموزشی دوره کارشناسی مصوب ۱۴۰۳",
		"termTitle":       demoStudentTermTitle, "termCode": demoTermCode,
		"militaryStatus": "دارای معافیت تحصیلی", "statusFa": "مجاز به ادامه تحصیل",
	}
}

func demoRecordings() []demoObj {
	return []demoObj{
		{"title": "جلسه ۸: حل تمرین و میان‌ترم", "meta": "مدت: ۹۰ دقیقه · کیفیت 1080p"},
		{"title": "جلسه ۷: مفاهیم پایه و معماری سیستم", "meta": "مدت: ۸۵ دقیقه · کیفیت 1080p"},
	}
}

// ── student pages ──

func demoStudentDashboard() gin.H {
	live := []demoObj{
		{"id": -101, "courseTitle": "ریاضی عمومی ۱ (کلاس مجازی)", "professorName": "دکتر جمیل احمدی",
			"meetingId": "AFAGH-ROOM-MATH101", "timeText": "۰۸:۳۰ الی ۱۰:۳۰",
			"participantsText": "۲۸ شرکت‌کننده فعال", "isRunning": true, "stateText": "در حال برگزاری"},
		{"id": -102, "courseTitle": "مبانی برنامه‌نویسی و وب", "professorName": "دکتر سارا رضایی",
			"meetingId": "AFAGH-ROOM-PROG103", "timeText": "شروع از ۱۰:۴۵",
			"participantsText": "", "isRunning": false, "stateText": "شروع از ۱۰:۴۵"},
	}
	quick := []demoObj{
		{"href": "/student/enroll", "title": "انتخاب واحد هوشمند", "subtitle": "کنترل هم‌نیازی، پیش‌نیازی و تداخل"},
		{"href": "/student/exam-card", "title": "کارت آزمون و صندلی", "subtitle": "ارزشیابی استاد و چاپ برگه A4"},
		{"href": "/student/transcript", "title": "کارنامه کل تحصیلی", "subtitle": "محاسبه آیین‌نامه‌ای و حذف مردودی"},
		{"href": "/student/virtual-classes", "title": "کلاس آنلاین و وبینار", "subtitle": "ورود مستقیم به جلسات مجازی LMS"},
		{"href": "/student/schedule", "title": "برنامه هفتگی و امتحانات", "subtitle": "شماره کلاس، ساختمان و ساعت آزمون"},
		{"href": "/student/requests", "title": "میز خدمات و کمیسیون", "subtitle": "درخواست مرخصی، حذف ترم و کمیسیون"},
		{"href": "/student/chart", "title": "چارت درسی مصوب", "subtitle": "دروس پایه، اصلی، تخصصی و عمومی"},
		{"href": "/student/documents", "title": "مدارک و بایگانی پرونده", "subtitle": "مدرک دیپلم، کارت ملی و تعهدنامه"},
	}
	data := demoObj{
		"student": demoStudentIdentity(),
		"dashboard": demoObj{
			"gpa": 18.4, "gpaText": "۱۸.۴۰", "gpaNote": "وضعیت ممتاز و استعداد درخشان",
			"passedUnits": 28, "requiredUnits": 140,
			"passedUnitsText": "۲۸", "requiredUnitsText": "۱۴۰",
			"chartProgressText": "۳۰٪ از کل چارت کارشناسی",
			"currentTermUnits":  16, "currentTermCourseCount": 5,
			"currentTermCourseCountText": "۵",
			"financialStatusText":        "تسویه کامل (تراز ۰ ریال)",
			"examCardStatusText":         "صادر و فعال شده",
			"examCardSeatNoteText":       "شماره صندلی‌ها در سالن مشخص شد",
		},
		"liveClasses": live, "quickActions": quick,
		"exam": demoObj{"examDateFa": "۱۴۰۵/۱۰/۱۸", "examTime": "۰۸:۳۰ الی ۱۰:۳۰",
			"room": "سالن امتحانات مرکزی", "statusText": "صادر و فعال شده"},
	}
	return demoPage("student", "dashboard", "کارتابل دانشجو", demoStudentTermTitle, data,
		[]demoObj{
			kv("دانشجو", "علی رضایی اصل (31412001)"),
			kv("رشته", "مهندسی کامپیوتر · کارشناسی پیوسته · ورودی ۱۴۰۳"),
			kv("معدل کل", "۱۸.۴۰ — وضعیت ممتاز و استعداد درخشان"),
			kv("واحد گذرانده", "۲۸ / ۱۴۰ (۳۰٪ از کل چارت کارشناسی)"),
			kv("ترم جاری", "۱۶ واحد · ۵ درس"),
			kv("وضعیت مالی", "تسویه کامل (تراز ۰ ریال)"),
			kv("کارت آزمون", "صادر و فعال شده — شماره صندلی‌ها در سالن مشخص شد"),
		},
		[]demoObj{demoTable("کلاس‌های مجازی", []string{"درس", "استاد", "زمان", "وضعیت"}, [][]any{
			{"ریاضی عمومی ۱ (کلاس مجازی)", "دکتر جمیل احمدی", "۰۸:۳۰ الی ۱۰:۳۰", "در حال برگزاری"},
			{"مبانی برنامه‌نویسی و وب", "دکتر سارا رضایی", "شروع از ۱۰:۴۵", "شروع از ۱۰:۴۵"},
		})})
}

func demoStudentChart() gin.H {
	type course struct {
		code, title, typ, prereq string
		units                    int
	}
	semesters := []struct {
		n       int
		title   string
		courses []course
	}{
		{1, "نیمسال اول (ترم ۱)", []course{
			{"1112101", "ریاضی عمومی ۱", "پایه", "—", 3},
			{"1112103", "مبانی برنامه‌نویسی", "تخصصی", "—", 4},
			{"1112105", "آزمایشگاه فیزیک", "عمومی", "—", 1},
			{"1112106", "اندیشه اسلامی ۱", "عمومی", "—", 2},
			{"1112107", "زبان انگلیسی ۱", "عمومی", "—", 3},
			{"1112108", "تربیت بدنی ۱", "عمومی", "—", 2},
		}},
		{2, "نیمسال دوم (ترم ۲ — ترم جاری پیشنهادی)", []course{
			{"1112102", "ریاضی عمومی ۲", "پایه", "ریاضی عمومی ۱", 3},
			{"1112104", "برنامه‌نویسی پیشرفته", "تخصصی", "مبانی برنامه‌نویسی", 3},
			{"1112201", "ساختمان داده", "تخصصی", "مبانی برنامه‌نویسی، ریاضی ۱", 3},
			{"1112202", "مفاهیم ابتدایی ریاضیات", "پایه", "—", 3},
		}},
		{3, "نیمسال سوم (ترم ۳)", []course{
			{"1112301", "معماری کامپیوتر", "تخصصی", "برنامه‌نویسی پیشرفته", 3},
			{"1112302", "پایگاه داده", "تخصصی", "ساختمان داده", 3},
		}},
		{4, "نیمسال چهارم (ترم ۴)", []course{
			{"1112303", "شبکه‌های کامپیوتری", "تخصصی", "معماری کامپیوتر", 3},
		}},
	}
	chart := make([]demoObj, 0, len(semesters))
	tables := make([]demoObj, 0, len(semesters))
	for _, s := range semesters {
		courses := make([]demoObj, 0, len(s.courses))
		rows := make([][]any, 0, len(s.courses))
		for _, c := range s.courses {
			courses = append(courses, demoObj{"code": c.code, "title": c.title,
				"units": c.units, "type": c.typ, "prereq": c.prereq})
			rows = append(rows, []any{c.code, c.title, c.units, c.typ, c.prereq})
		}
		chart = append(chart, demoObj{"semester": s.n, "title": s.title, "courses": courses})
		tables = append(tables, demoTable(s.title,
			[]string{"کد", "درس", "واحد", "نوع", "پیش‌نیاز"}, rows))
	}
	data := demoObj{"student": demoStudentIdentity(), "chart": chart,
		"curriculumTotalUnitsText": "۱۴۰ واحد"}
	return demoPage("student", "chart", "چارت درسی مصوب", demoStudentTermTitle, data,
		[]demoObj{kv("رشته", "مهندسی کامپیوتر"), kv("کل واحدهای چارت", "۱۴۰ واحد")},
		tables)
}

func demoStudentExamCard() gin.H {
	courses := []demoObj{
		{"enrollmentId": -101, "courseCode": "1112101", "courseTitle": "ریاضی عمومی ۱", "units": 3,
			"professorName": "دکتر جمیل احمدی", "classRoomName": "کلاس ۳۰۴ (ساختمان آموزش)",
			"examDate": "1405/10/18", "examTime": "۰۸:۳۰ الی ۱۰:۳۰",
			"examHall": "سالن امتحانات مرکزی", "seatNumber": 18, "hasEvaluated": true},
		{"enrollmentId": -102, "courseCode": "1112103", "courseTitle": "مبانی برنامه‌نویسی", "units": 4,
			"professorName": "دکتر سارا رضایی", "classRoomName": "سایت تخصصی کامپیوتر ۱۰۲",
			"examDate": "1405/10/18", "examTime": "۰۸:۳۰ الی ۱۰:۳۰",
			"examHall": "سالن امتحانات مرکزی", "seatNumber": 24, "hasEvaluated": true},
		{"enrollmentId": -103, "courseCode": "1112105", "courseTitle": "فیزیک عمومی ۱", "units": 3,
			"professorName": "دکتر علی حسینی", "classRoomName": "کلاس ۲۰۲ (ساختمان آموزش)",
			"examDate": "1405/10/18", "examTime": "۰۸:۳۰ الی ۱۰:۳۰",
			"examHall": "سالن امتحانات مرکزی", "seatNumber": 30, "hasEvaluated": true},
		{"enrollmentId": -104, "courseCode": "1112107", "courseTitle": "زبان انگلیسی عمومی", "units": 3,
			"professorName": "استاد مرادی", "classRoomName": "کلاس ۳۰۱ (ساختمان ابن‌سینا)",
			"examDate": "1405/10/18", "examTime": "۰۸:۳۰ الی ۱۰:۳۰",
			"examHall": "سالن امتحانات مرکزی", "seatNumber": 36, "hasEvaluated": true},
	}
	data := demoObj{"card": demoObj{
		"studentCode": "31412001", "fullName": "علی رضایی اصل",
		"nationalIdMasked": "۱۰۱۰۱۰**۱۰۱۰", "majorName": "مهندسی کامپیوتر",
		"entryYear": 1403, "termTitle": demoStudentTermTitle,
		"debt": 0, "isFinancialCleared": true, "courses": courses,
	}}
	rows := make([][]any, 0, len(courses))
	for _, c := range courses {
		rows = append(rows, []any{c["courseCode"], c["courseTitle"], c["units"],
			c["professorName"], "۱۴۰۵/۱۰/۱۸", c["examTime"], c["seatNumber"]})
	}
	return demoPage("student", "exam-card", "کارت آزمون", demoStudentTermTitle, data,
		[]demoObj{
			kv("دانشجو", "علی رضایی اصل (31412001)"),
			kv("وضعیت مالی", "تسویه — بدهی ۰ ریال"),
			kv("سالن", "سالن امتحانات مرکزی"),
		},
		[]demoObj{demoTable("امتحانات", []string{"کد", "درس", "واحد", "استاد", "تاریخ", "ساعت", "صندلی"}, rows)})
}

func demoStudentFinance(page string) gin.H {
	finance := demoObj{
		"fullName": "علی رضایی اصل", "studentCode": "31412001",
		"nationalCodeMasked": "۱۰۱۰۱۰**۱۰۱۰", "majorTitle": "مهندسی کامپیوتر",
		"degreeTitle": "کارشناسی پیوسته", "entryYear": "۱۴۰۳",
		"balance": 0, "balanceLabel": "ریال", "settledLabel": "حساب شما تسویه است",
		"emptyNote": "برای این حساب دمو هیچ تراکنش مالی (شهریه، تخفیف، پرداخت، چک یا وام) ثبت نشده است؛ کارنامهٔ مالی خالی نمایش داده می‌شود.",
	}
	title := "امور مالی دانشجو"
	if page == "finance-transcript" {
		title = "کارنامه مالی"
	}
	data := demoObj{"finance": finance, "transactions": []demoObj{}}
	return demoPage("student", page, title, demoStudentTermTitle, data,
		[]demoObj{
			kv("دانشجو", "علی رضایی اصل (31412001)"),
			kv("تراز", "۰ ریال — حساب شما تسویه است"),
			kv("تراکنش‌ها", "هیچ تراکنش مالی ثبت نشده است"),
		},
		[]demoObj{demoTable("تراکنش‌های مالی", []string{"تاریخ", "شرح", "مبلغ"}, [][]any{})})
}

func demoStudentTranscript() gin.H {
	// Upstream demo transcript: only the header falls back to demo
	// constants; grade rows come from the demo student's own records.
	// Here rows stay empty rather than inventing grades upstream lacks.
	data := demoObj{
		"student": demoStudentIdentity(), "rows": []demoObj{},
		"headerNote": "در آپ‌استریم فقط سربرگ کارنامهٔ دمو از ثابت‌های نمایشی می‌آید و ردیف نمره‌ها از رکورد خود دانشجوی دمو خوانده می‌شود؛ اینجا برای جلوگیری از نشت دادهٔ واقعی ردیفی ساخته نمی‌شود.",
	}
	return demoPage("student", "transcript", "کارنامه تحصیلی", demoStudentTermTitle, data,
		[]demoObj{
			kv("دانشجو", "علی رضایی اصل (31412001)"),
			kv("مقطع / رشته", "کارشناسی پیوسته · مهندسی کامپیوتر · ورودی ۱۴۰۳ · روزانه"),
			kv("آیین‌نامه", "آیین‌نامه آموزشی دوره کارشناسی مصوب ۱۴۰۳"),
			kv("وضعیت", "مجاز به ادامه تحصیل"),
		},
		[]demoObj{demoTable("ردیف‌های کارنامه", []string{"نیمسال", "درس", "واحد", "نمره"}, [][]any{})})
}

func demoStudentVirtualClasses() gin.H {
	sessions := []demoObj{
		{"courseId": 101, "courseCode": "۱۱۱۲۱۰۱", "courseTitle": "ریاضی عمومی ۱ (کلاس مجازی)",
			"professorName": "دکتر جمیل احمدی", "meetingId": "AFAGH-ROOM-MATH101",
			"startTime": "۰۸:۳۰", "endTime": "۱۰:۳۰", "isRunning": true,
			"activeParticipantsCount": 28, "recordingsCount": 8},
		{"courseId": 102, "courseCode": "۱۱۱۲۱۰۳", "courseTitle": "مبانی برنامه‌نویسی و وب",
			"professorName": "دکتر سارا رضایی", "meetingId": "AFAGH-ROOM-PROG103",
			"startTime": "۱۰:۴۵", "endTime": "۱۲:۴۵", "isRunning": true,
			"activeParticipantsCount": 32, "recordingsCount": 10},
		{"courseId": 103, "courseCode": "۱۱۱۲۲۰۱", "courseTitle": "ساختمان داده‌ها و الگوریتم‌ها",
			"professorName": "دکتر علی حسینی", "meetingId": "AFAGH-ROOM-DATA201",
			"startTime": "۱۴:۰۰", "endTime": "۱۶:۰۰", "isRunning": false,
			"activeParticipantsCount": 0, "recordingsCount": 6},
	}
	data := demoObj{"liveSessions": sessions, "recordings": demoRecordings()}
	return demoPage("student", "virtual-classes", "کلاس‌های مجازی", demoStudentTermTitle, data,
		[]demoObj{kv("نشست‌های زنده", "۳ نشست (۲ در حال برگزاری)")},
		[]demoObj{
			demoTable("نشست‌ها", []string{"درس", "استاد", "شروع", "پایان", "شرکت‌کننده", "ضبط"}, [][]any{
				{"ریاضی عمومی ۱ (کلاس مجازی)", "دکتر جمیل احمدی", "۰۸:۳۰", "۱۰:۳۰", 28, 8},
				{"مبانی برنامه‌نویسی و وب", "دکتر سارا رضایی", "۱۰:۴۵", "۱۲:۴۵", 32, 10},
				{"ساختمان داده‌ها و الگوریتم‌ها", "دکتر علی حسینی", "۱۴:۰۰", "۱۶:۰۰", 0, 6},
			}),
			demoTable("ضبط‌ها", []string{"عنوان", "مشخصات"}, [][]any{
				{"جلسه ۸: حل تمرین و میان‌ترم", "مدت: ۹۰ دقیقه · کیفیت 1080p"},
				{"جلسه ۷: مفاهیم پایه و معماری سیستم", "مدت: ۸۵ دقیقه · کیفیت 1080p"},
			}),
		})
}
