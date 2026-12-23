// ═══ Sama sync engine — port of afagh-next/src/lib/sama-sync/* ═══
//
// Pure parse + plan + report (no DB writes here; apply is in
// sama_apply.go). Rules carried over verbatim: duplicate offerings pick
// the one with enrollments, group mismatch / extra enrollments are
// report-only, missing/ambiguous students never write.
package admin

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"golang.org/x/text/encoding/charmap"
)

// ── normalize (port of normalize.ts) ──

func samaNormalizeDigits(input string) string {
	s := strings.Map(func(r rune) rune {
		switch {
		case r >= '۰' && r <= '۹':
			return '0' + (r - '۰')
		case r >= '٠' && r <= '٩':
			return '0' + (r - '٠')
		case r == '\u200c':
			return ' '
		case r == '\u00a0':
			return ' '
		}
		return r
	}, input)
	return strings.TrimSpace(s)
}

func samaDigitsOnly(input string) string {
	return strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, samaNormalizeDigits(input))
}

func samaStudentKey(input string) string {
	return strings.TrimLeft(samaDigitsOnly(input), "0")
}

func samaCourseKey(input string) string { return samaStudentKey(input) }

func samaGroupNumber(input string) *int {
	d := samaDigitsOnly(input)
	if d == "" {
		return nil
	}
	n, err := strconv.Atoi(d)
	if err != nil || n < 0 {
		return nil
	}
	return &n
}

func samaTermKey(input string) string { return samaDigitsOnly(input) }

func samaParseGrade(input string) *float64 {
	raw := samaNormalizeDigits(input)
	raw = strings.NewReplacer("٫", ".", "،", ".").Replace(raw)
	raw = strings.Map(func(r rune) rune {
		if (r >= '0' && r <= '9') || r == '.' {
			return r
		}
		return -1
	}, raw)
	if raw == "" {
		return nil
	}
	n, err := strconv.ParseFloat(raw, 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
		return nil
	}
	if n > 20 {
		scaled := n / 10
		if scaled > 20 {
			return nil
		}
		v := math.Round(scaled*100) / 100
		return &v
	}
	v := math.Round(n*100) / 100
	return &v
}

func groupStr(g *int) string {
	if g == nil {
		return ""
	}
	return strconv.Itoa(*g)
}

func samaOfferingKey(termCode, courseCode string, group *int) string {
	return samaTermKey(termCode) + "|" + samaCourseKey(courseCode) + "|" + groupStr(group)
}

func samaEnrollKey(studentCode, termCode, courseCode string, group *int) string {
	return samaStudentKey(studentCode) + "|" + samaTermKey(termCode) + "|" +
		samaCourseKey(courseCode) + "|" + groupStr(group)
}

// ── types (port of types.ts) ──

type SamaEnrollRow struct {
	StudentCode string
	TermCode    string
	CourseCode  string
	GroupNumber *int
	Grade       *float64
	StatusCode  string
}

type SamaStudentRow struct {
	StudentCode string
	FullName    string
	MajorCode   string
	StatusCode  string
	EntryYear   *int
}

type samaSnapshot struct {
	TermCode    string
	Enrollments []SamaEnrollRow
	Students    []SamaStudentRow
	Warnings    []string
}

type afaghOfferingRow struct {
	ID            int64
	TermCode      string
	CourseCode    string
	GroupNumber   int
	IsActive      int
	EnrolledCount int
}

type afaghEnrollRow struct {
	ID         int64
	StudentID  int64
	OfferingID int64
	Status     string
	GradeValue *string
}

type afaghSnapshot struct {
	UniversityID int64
	TermCode     string
	TermID       int64
	Students     []struct {
		ID          int64
		StudentCode string
		Status      string
	}
	Offerings   []afaghOfferingRow
	Enrollments []afaghEnrollRow
}

type SamaSyncIssue struct {
	Code         string `json:"code"`
	Message      string `json:"message"`
	StudentCode  string `json:"studentCode,omitempty"`
	CourseCode   string `json:"courseCode,omitempty"`
	GroupNumber  *int   `json:"groupNumber,omitempty"`
	StudentID    int64  `json:"studentId,omitempty"`
	OfferingID   int64  `json:"offeringId,omitempty"`
	EnrollmentID int64  `json:"enrollmentId,omitempty"`
}

type SamaSyncAction struct {
	Kind             string
	StudentID        int64
	OfferingID       int64
	StudentCode      string
	CourseCode       string
	GroupNumber      int
	TermCode         string
	EnrollmentID     int64
	Grade            *float64
	OriginalSamaCode string
}

type SamaSyncStats struct {
	SamaEnrollmentRows  int `json:"samaEnrollmentRows"`
	SamaUniqueStudents  int `json:"samaUniqueStudents"`
	SamaUniqueOfferings int `json:"samaUniqueOfferings"`
	AfaghEnrollmentRows int `json:"afaghEnrollmentRows"`
	Matched             int `json:"matched"`
	AddEnrollment       int `json:"addEnrollment"`
	FillGrade           int `json:"fillGrade"`
	GroupMismatch       int `json:"groupMismatch"`
	OfferingMissing     int `json:"offeringMissing"`
	ExtraEnrollment     int `json:"extraEnrollment"`
	StudentMissing      int `json:"studentMissing"`
	StudentAmbiguous    int `json:"studentAmbiguous"`
	DuplicateOffering   int `json:"duplicateOffering"`
}

type samaPlan struct {
	UniversityID int64
	TermCode     string
	TermID       int64
	Actions      []SamaSyncAction
	Issues       []SamaSyncIssue
	Stats        SamaSyncStats
	Warnings     []string
}

// ── parse (port of parse.ts) ──

// samaDecodeBuffer decodes TSV bytes; cp1256/windows-1256 supported via
// charmap (Next TextDecoder equivalent), otherwise UTF-8.
func samaDecodeBuffer(buf []byte, encoding string) string {
	enc := strings.ReplaceAll(strings.ToLower(strings.TrimSpace(encoding)), "_", "-")
	if enc == "cp1256" || enc == "windows-1256" {
		if decoded, err := charmap.Windows1256.NewDecoder().Bytes(buf); err == nil {
			return string(decoded)
		}
	}
	return string(buf)
}

func samaSplitLines(text string) []string {
	text = strings.TrimPrefix(text, "\ufeff")
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	var out []string
	for _, l := range strings.Split(text, "\n") {
		if strings.TrimSpace(l) != "" {
			out = append(out, l)
		}
	}
	return out
}

func samaIsSeparator(line string) bool {
	if !strings.Contains(line, "-") {
		return false
	}
	for _, r := range line {
		if r != '-' && r != '=' && r != ' ' && r != '\t' {
			return false
		}
	}
	return true
}

func samaFindColumns(header []string, aliases map[string][]string) map[string]int {
	norm := make([]string, len(header))
	strip := func(s string) string {
		s = samaNormalizeDigits(s)
		s = strings.Map(func(r rune) rune {
			switch r {
			case ' ', '\t', '_', '"', '\'', '`':
				return -1
			}
			return r
		}, s)
		return strings.ToLower(s)
	}
	for i, h := range header {
		norm[i] = strip(h)
	}
	out := map[string]int{}
	for logical, names := range aliases {
		for _, name := range names {
			target := strip(name)
			for i, h := range norm {
				if h == target {
					out[logical] = i
					break
				}
			}
			if _, ok := out[logical]; ok {
				break
			}
		}
	}
	return out
}

var samaEnrollAliases = map[string][]string{
	"studentCode": {"Stno", "StudentCode", "student_code", "کد دانشجو", "شماره دانشجویی", "stdno"},
	"termCode":    {"TermCode", "term_code", "کد ترم", "ترم"},
	"courseCode":  {"LessonCode", "CourseCode", "course_code", "کد درس", "کد درس سما"},
	"groupNumber": {"LessonGroup", "GroupNumber", "group", "گروه", "شماره گروه"},
	"grade":       {"Mark", "Grade", "gradeValue", "نمره", "نمره نهایی"},
	"statusCode":  {"Status", "GradeStatus", "statusCode", "وضعیت", "کد وضعیت"},
}

var samaStudentAliases = map[string][]string{
	"studentCode": {"Stno", "StudentCode", "Code", "کد دانشجو", "شماره دانشجویی"},
	"fullName":    {"FullName", "Name", "NAME", "نام", "نام و نام خانوادگی"},
	"majorCode":   {"MajorCode", "ReshteCode", "کد رشته"},
	"statusCode":  {"Status", "StatusCode", "وضعیت", "کد وضعیت"},
	"entryYear":   {"EntryYear", "Year", "سال ورود"},
}

func samaPick(cells []string, cols map[string]int, key string) string {
	idx, ok := cols[key]
	if !ok || idx >= len(cells) {
		return ""
	}
	return cells[idx]
}

func parseSamaEnrollments(text, termHint string) ([]SamaEnrollRow, string, []string) {
	lines := samaSplitLines(text)
	if len(lines) == 0 {
		return nil, termHint, []string{"فایل خالی است"}
	}
	cols := samaFindColumns(strings.Split(lines[0], "\t"), samaEnrollAliases)
	_, hasStudent := cols["studentCode"]
	_, hasCourse := cols["courseCode"]
	hasHeader := hasStudent && hasCourse
	var warnings []string
	start := 0
	if hasHeader {
		start = 1
		if start < len(lines) && samaIsSeparator(lines[start]) {
			start++
		}
	} else {
		cols = map[string]int{"studentCode": 0, "termCode": 1, "courseCode": 2,
			"groupNumber": 3, "grade": 4, "statusCode": 5}
		warnings = append(warnings, "سرستون پیدا نشد؛ ترتیب متعارف ستون‌ها فرض شد (Stno, TermCode, LessonCode, LessonGroup, Mark, Status)")
	}
	var rows []SamaEnrollRow
	bad := 0
	for i := start; i < len(lines); i++ {
		cells := strings.Split(lines[i], "\t")
		studentCode := samaNormalizeDigits(samaPick(cells, cols, "studentCode"))
		courseCode := samaNormalizeDigits(samaPick(cells, cols, "courseCode"))
		if studentCode == "" || courseCode == "" {
			bad++
			continue
		}
		termCode := samaTermKey(samaPick(cells, cols, "termCode"))
		if termCode == "" {
			termCode = termHint
		}
		rows = append(rows, SamaEnrollRow{
			StudentCode: studentCode, TermCode: termCode, CourseCode: courseCode,
			GroupNumber: samaGroupNumber(samaPick(cells, cols, "groupNumber")),
			Grade:       samaParseGrade(samaPick(cells, cols, "grade")),
			StatusCode:  samaNormalizeDigits(samaPick(cells, cols, "statusCode")),
		})
	}
	if bad > 0 {
		warnings = append(warnings, fmt.Sprintf("%d ردیفِ ناقص (بدون کد دانشجو یا کد درس) نادیده گرفته شد", bad))
	}
	if _, ok := cols["groupNumber"]; !ok {
		warnings = append(warnings, "ستون گروه در فایل نیست — اختلافِ گروه قابل تشخیص نیست")
	}
	if _, ok := cols["grade"]; !ok {
		warnings = append(warnings, "ستون نمره در فایل نیست — پرکردن نمره انجام نمی‌شود")
	}
	termCode := termHint
	for _, r := range rows {
		if r.TermCode != "" {
			termCode = r.TermCode
			break
		}
	}
	return rows, termCode, warnings
}

func parseSamaStudents(text string) ([]SamaStudentRow, []string) {
	lines := samaSplitLines(text)
	if len(lines) == 0 {
		return nil, []string{"فایل خالی است"}
	}
	cols := samaFindColumns(strings.Split(lines[0], "\t"), samaStudentAliases)
	_, hasHeader := cols["studentCode"]
	var warnings []string
	start := 0
	if hasHeader {
		start = 1
		if start < len(lines) && samaIsSeparator(lines[start]) {
			start++
		}
	} else {
		cols = map[string]int{"studentCode": 0, "fullName": 1, "majorCode": 2, "statusCode": 3, "entryYear": 4}
		warnings = append(warnings, "سرستون پیدا نشد؛ ترتیب متعارف فرض شد")
	}
	var rows []SamaStudentRow
	bad := 0
	for i := start; i < len(lines); i++ {
		cells := strings.Split(lines[i], "\t")
		code := samaNormalizeDigits(samaPick(cells, cols, "studentCode"))
		if code == "" {
			bad++
			continue
		}
		var entryYear *int
		if y := samaDigitsOnly(samaPick(cells, cols, "entryYear")); y != "" {
			if n, err := strconv.Atoi(y); err == nil {
				entryYear = &n
			}
		}
		rows = append(rows, SamaStudentRow{
			StudentCode: code,
			FullName:    samaNormalizeDigits(samaPick(cells, cols, "fullName")),
			MajorCode:   samaNormalizeDigits(samaPick(cells, cols, "majorCode")),
			StatusCode:  samaNormalizeDigits(samaPick(cells, cols, "statusCode")),
			EntryYear:   entryYear,
		})
	}
	if bad > 0 {
		warnings = append(warnings, fmt.Sprintf("%d ردیفِ بدون کد دانشجو نادیده گرفته شد", bad))
	}
	return rows, warnings
}

// ── plan (port of plan.ts buildPlan) ──

func buildSamaPlan(sama samaSnapshot, afagh afaghSnapshot) *samaPlan {
	plan := &samaPlan{UniversityID: afagh.UniversityID, TermID: afagh.TermID,
		Warnings: append([]string{}, sama.Warnings...)}
	stats := &plan.Stats
	stats.AfaghEnrollmentRows = len(afagh.Enrollments)
	term := samaTermKey(sama.TermCode)
	if term == "" {
		term = samaTermKey(afagh.TermCode)
	}
	plan.TermCode = term

	studentsByKey := map[string][]int64{}
	for _, s := range afagh.Students {
		if k := samaStudentKey(s.StudentCode); k != "" {
			studentsByKey[k] = append(studentsByKey[k], s.ID)
		}
	}

	offeringsByKey := map[string][]afaghOfferingRow{}
	offeringByID := map[int64]afaghOfferingRow{}
	for _, o := range afagh.Offerings {
		k := samaOfferingKey(o.TermCode, o.CourseCode, &o.GroupNumber)
		offeringsByKey[k] = append(offeringsByKey[k], o)
		offeringByID[o.ID] = o
	}
	chosen := map[string]afaghOfferingRow{}
	// deterministic issue order
	var offeringKeys []string
	for k := range offeringsByKey {
		offeringKeys = append(offeringKeys, k)
	}
	sort.Strings(offeringKeys)
	for _, k := range offeringKeys {
		list := offeringsByKey[k]
		best := list[0]
		for _, o := range list[1:] {
			if o.EnrolledCount > best.EnrolledCount ||
				(o.EnrolledCount == best.EnrolledCount && o.IsActive > best.IsActive) ||
				(o.EnrolledCount == best.EnrolledCount && o.IsActive == best.IsActive && o.ID < best.ID) {
				best = o
			}
		}
		chosen[k] = best
		if len(list) > 1 {
			stats.DuplicateOffering++
			parts := strings.Split(k, "|")
			grp, _ := strconv.Atoi(parts[2])
			plan.Issues = append(plan.Issues, SamaSyncIssue{
				Code: "DUPLICATE_OFFERING",
				Message: fmt.Sprintf("ارائهٔ تکراری برای «%s» گروه %s: %d ردیف — ارائهٔ %d (%d ثبت‌نام) انتخاب شد",
					parts[1], parts[2], len(list), best.ID, best.EnrolledCount),
				CourseCode: parts[1], GroupNumber: &grp, OfferingID: best.ID,
			})
		}
	}

	enrollByPair := map[string]afaghEnrollRow{}
	enrollByStudentCourse := map[string][]afaghEnrollRow{}
	for _, e := range afagh.Enrollments {
		enrollByPair[fmt.Sprintf("%d|%d", e.StudentID, e.OfferingID)] = e
		if off, ok := offeringByID[e.OfferingID]; ok {
			k := fmt.Sprintf("%d|%s", e.StudentID, samaCourseKey(off.CourseCode))
			enrollByStudentCourse[k] = append(enrollByStudentCourse[k], e)
		}
	}

	type samaEntry struct {
		row   SamaEnrollRow
		grade *float64
	}
	samaByKey := map[string]samaEntry{}
	var samaOrder []string
	for _, row := range sama.Enrollments {
		if samaTermKey(row.TermCode) != term {
			continue
		}
		k := samaEnrollKey(row.StudentCode, row.TermCode, row.CourseCode, row.GroupNumber)
		var g *float64
		if row.Grade != nil {
			g = samaParseGrade(strconv.FormatFloat(*row.Grade, 'f', -1, 64))
		}
		if prev, ok := samaByKey[k]; !ok {
			samaByKey[k] = samaEntry{row, g}
			samaOrder = append(samaOrder, k)
		} else if prev.grade == nil && g != nil {
			samaByKey[k] = samaEntry{row, g}
		}
	}
	stats.SamaEnrollmentRows = len(samaByKey)

	samaStudents := map[string]bool{}
	samaOfferings := map[string]bool{}
	missing := map[string]bool{}
	ambiguous := map[string]bool{}

	for _, k := range samaOrder {
		entry := samaByKey[k]
		row, grade := entry.row, entry.grade
		sKey, cKey := samaStudentKey(row.StudentCode), samaCourseKey(row.CourseCode)
		if sKey == "" || cKey == "" {
			plan.Warnings = append(plan.Warnings,
				fmt.Sprintf("ردیف نامعتبر در سما نادیده گرفته شد: دانشجو «%s» درس «%s»", row.StudentCode, row.CourseCode))
			continue
		}
		samaStudents[sKey] = true
		samaOfferings[cKey+"|"+groupStr(row.GroupNumber)] = true

		candidates := studentsByKey[sKey]
		if len(candidates) == 0 {
			if !missing[sKey] {
				missing[sKey] = true
				stats.StudentMissing++
				plan.Issues = append(plan.Issues, SamaSyncIssue{Code: "ADD_STUDENT",
					Message:     fmt.Sprintf("دانشجو %s در سما واحد دارد ولی در آفاق ثبت نشده است", sKey),
					StudentCode: sKey})
			}
			continue
		}
		if len(candidates) > 1 {
			if !ambiguous[sKey] {
				ambiguous[sKey] = true
				stats.StudentAmbiguous++
				plan.Issues = append(plan.Issues, SamaSyncIssue{Code: "STUDENT_AMBIGUOUS",
					Message:     fmt.Sprintf("کد دانشجو %s در آفاق %d رکورد دارد — تطبیق انجام نشد", sKey, len(candidates)),
					StudentCode: sKey})
			}
			continue
		}
		studentID := candidates[0]
		off, ok := chosen[samaOfferingKey(row.TermCode, row.CourseCode, row.GroupNumber)]
		if !ok {
			stats.OfferingMissing++
			plan.Issues = append(plan.Issues, SamaSyncIssue{Code: "OFFERING_MISSING",
				Message: fmt.Sprintf("درس %s گروه %s در ترم %s ارائه ندارد — ثبت‌نامِ دانشجو %s انجام نشد",
					cKey, groupOrDash(row.GroupNumber), term, sKey),
				StudentCode: sKey, CourseCode: cKey, GroupNumber: row.GroupNumber, StudentID: studentID})
			continue
		}
		if existing, ok := enrollByPair[fmt.Sprintf("%d|%d", studentID, off.ID)]; ok {
			stats.Matched++
			if grade != nil {
				var current *float64
				if existing.GradeValue != nil {
					if v, err := strconv.ParseFloat(*existing.GradeValue, 64); err == nil {
						current = &v
					}
				}
				if current == nil {
					stats.FillGrade++
					plan.Actions = append(plan.Actions, SamaSyncAction{
						Kind: "FILL_GRADE", StudentID: studentID, OfferingID: off.ID,
						EnrollmentID: existing.ID, StudentCode: sKey, CourseCode: cKey,
						GroupNumber: off.GroupNumber, TermCode: term, Grade: grade,
						OriginalSamaCode: cKey})
				} else if math.Abs(*current-*grade) > 0.001 {
					plan.Issues = append(plan.Issues, SamaSyncIssue{Code: "STATUS_MISMATCH",
						Message: fmt.Sprintf("نمرهٔ درس %s برای %s در آفاق %v و در سما %v است — بازنویسی نشد",
							cKey, sKey, *current, *grade),
						StudentCode: sKey, CourseCode: cKey, GroupNumber: &off.GroupNumber,
						StudentID: studentID, OfferingID: off.ID, EnrollmentID: existing.ID})
				}
			}
			continue
		}
		if same := enrollByStudentCourse[fmt.Sprintf("%d|%s", studentID, cKey)]; len(same) > 0 {
			other := offeringByID[same[0].OfferingID]
			stats.GroupMismatch++
			plan.Issues = append(plan.Issues, SamaSyncIssue{Code: "GROUP_MISMATCH",
				Message: fmt.Sprintf("دانشجو %s درس %s را در آفاق گروه %d دارد ولی سما گروه %s می‌گوید — جابه‌جایی خودکار انجام نشد",
					sKey, cKey, other.GroupNumber, groupOrDash(row.GroupNumber)),
				StudentCode: sKey, CourseCode: cKey, GroupNumber: row.GroupNumber,
				StudentID: studentID, OfferingID: off.ID, EnrollmentID: same[0].ID})
			continue
		}
		stats.AddEnrollment++
		plan.Actions = append(plan.Actions, SamaSyncAction{
			Kind: "INSERT_ENROLLMENT", StudentID: studentID, OfferingID: off.ID,
			StudentCode: sKey, CourseCode: cKey, GroupNumber: off.GroupNumber,
			TermCode: term, Grade: grade, OriginalSamaCode: cKey})
	}
	stats.SamaUniqueStudents = len(samaStudents)
	stats.SamaUniqueOfferings = len(samaOfferings)

	// Extra Afagh enrollments: report only, never auto-delete.
	samaPairs := map[string]bool{}
	for _, k := range samaOrder {
		row := samaByKey[k].row
		candidates := studentsByKey[samaStudentKey(row.StudentCode)]
		if len(candidates) != 1 {
			continue
		}
		if off, ok := chosen[samaOfferingKey(row.TermCode, row.CourseCode, row.GroupNumber)]; ok {
			samaPairs[fmt.Sprintf("%d|%d", candidates[0], off.ID)] = true
		}
	}
	for _, e := range afagh.Enrollments {
		if e.Status == "DROPPED" || samaPairs[fmt.Sprintf("%d|%d", e.StudentID, e.OfferingID)] {
			continue
		}
		off := offeringByID[e.OfferingID]
		stats.ExtraEnrollment++
		grp := off.GroupNumber
		plan.Issues = append(plan.Issues, SamaSyncIssue{Code: "EXTRA_ENROLLMENT",
			Message: fmt.Sprintf("ثبت‌نام %d (دانشجو %d، درس %s گروه %d) در سما نیست — حذف خودکار انجام نمی‌شود",
				e.ID, e.StudentID, off.CourseCode, off.GroupNumber),
			StudentID: e.StudentID, OfferingID: e.OfferingID, EnrollmentID: e.ID,
			CourseCode: off.CourseCode, GroupNumber: &grp})
	}
	return plan
}

func groupOrDash(g *int) string {
	if g == nil {
		return "—"
	}
	return strconv.Itoa(*g)
}

// ── report (port of report.ts, condensed markdown) ──

var samaIssueLabels = map[string]string{
	"ADD_ENROLLMENT": "افزودن ثبت‌نام", "ADD_STUDENT": "دانشجوی گم‌شده",
	"FILL_GRADE": "پرکردن نمره", "GROUP_MISMATCH": "اختلاف گروه",
	"OFFERING_MISSING": "ارائه ناموجود", "EXTRA_ENROLLMENT": "واحد اضافی",
	"STUDENT_AMBIGUOUS": "کد دانشجوی مبهم", "DUPLICATE_OFFERING": "ارائه تکراری",
	"STATUS_MISMATCH": "اختلاف نمره/وضعیت",
}

func samaPlanSummary(plan *samaPlan) string {
	s := plan.Stats
	return fmt.Sprintf("ترم %s: %d تطبیق، %d افزودن، %d نمره، %d اختلاف",
		plan.TermCode, s.Matched, s.AddEnrollment, s.FillGrade, len(plan.Issues))
}

func samaPlanMarkdown(plan *samaPlan, source string) string {
	s := plan.Stats
	var b strings.Builder
	fmt.Fprintf(&b, "# گزارش همگام‌سازی سما → آفاق — ترم %s\n\n", plan.TermCode)
	fmt.Fprintf(&b, "- زمان تولید گزارش: `%s`\n", time.Now().UTC().Format("2006-01-02 15:04:05"))
	if source != "" {
		fmt.Fprintf(&b, "- منبع فایل: `%s`\n", source)
	}
	fmt.Fprintf(&b, "- دانشگاه: `%d` · ترم داخلی: `%d`\n\n## خلاصه\n\n", plan.UniversityID, plan.TermID)
	b.WriteString("| شاخص | مقدار |\n|---|---|\n")
	rows := []struct {
		label string
		value int
	}{
		{"ردیف انتخاب واحد سما (یکتا)", s.SamaEnrollmentRows},
		{"دانشجوی یکتای سما", s.SamaUniqueStudents},
		{"(درس، گروه) یکتای سما", s.SamaUniqueOfferings},
		{"ثبت‌نام موجود آفاق", s.AfaghEnrollmentRows},
		{"**تطبیق کامل**", s.Matched},
		{"افزودنی (اجرا می‌شود)", s.AddEnrollment},
		{"پرکردن نمرهٔ خالی (اجرا می‌شود)", s.FillGrade},
		{"اختلاف گروه (بازبینی)", s.GroupMismatch},
		{"ارائه ناموجود (بازبینی)", s.OfferingMissing},
		{"واحد اضافی در آفاق (بازبینی)", s.ExtraEnrollment},
		{"دانشجوی گم‌شده (بازبینی)", s.StudentMissing},
		{"کد دانشجوی مبهم", s.StudentAmbiguous},
		{"ارائهٔ تکراری در آفاق", s.DuplicateOffering},
	}
	for _, r := range rows {
		fmt.Fprintf(&b, "| %s | %d |\n", r.label, r.value)
	}
	if len(plan.Warnings) > 0 {
		b.WriteString("\n## هشدار‌های پارس\n\n")
		for _, w := range plan.Warnings {
			fmt.Fprintf(&b, "- %s\n", w)
		}
	}
	byCode := map[string][]SamaSyncIssue{}
	for _, i := range plan.Issues {
		byCode[i.Code] = append(byCode[i.Code], i)
	}
	if len(byCode) == 0 {
		b.WriteString("\nهیچ اختلافی یافت نشد. ✅\n")
	}
	for code, label := range samaIssueLabels {
		list := byCode[code]
		if len(list) == 0 {
			continue
		}
		fmt.Fprintf(&b, "\n### %s — %d مورد\n\n", label, len(list))
		for i, issue := range list {
			if i >= 60 {
				fmt.Fprintf(&b, "- … و %d مورد دیگر\n", len(list)-60)
				break
			}
			fmt.Fprintf(&b, "- %s\n", issue.Message)
		}
	}
	if len(plan.Actions) > 0 {
		b.WriteString("\n## عمل‌های آمادهٔ اجرا\n\n| نوع | دانشجو | درس | گروه |\n|---|---|---|---|\n")
		for i, a := range plan.Actions {
			if i >= 80 {
				fmt.Fprintf(&b, "| … | | | %d مورد دیگر |\n", len(plan.Actions)-80)
				break
			}
			kind := "افزودن"
			if a.Kind == "FILL_GRADE" {
				kind = "نمره"
			}
			fmt.Fprintf(&b, "| %s | %s | %s | %d |\n", kind, a.StudentCode, a.CourseCode, a.GroupNumber)
		}
	}
	return b.String()
}
