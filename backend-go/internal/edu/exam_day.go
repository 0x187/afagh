// ═══ Exam day board — port of admin/exam-day ═══
package edu

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

type ExamDayFilters struct {
	Q    string `json:"q"`
	Slot string `json:"slot"`
	Only string `json:"only"`
	Load string `json:"load"`
}

type ExamDayHallRow struct {
	ID          int64   `json:"id"`
	StartTime   string  `json:"startTime"`
	EndTime     string  `json:"endTime"`
	Course      string  `json:"course"`
	Code        *string `json:"code"`
	GroupNumber int     `json:"groupNumber"`
	Professors  string  `json:"professors"`
	Room        *string `json:"room"`
	Enrolled    int     `json:"enrolled"`
}

type ExamDayOnlineRow struct {
	ID          int64   `json:"id"`
	Title       string  `json:"title"`
	Status      string  `json:"status"`
	StatusLabel string  `json:"statusLabel"`
	StartTime   string  `json:"startTime"`
	EndTime     string  `json:"endTime"`
	Ended       bool    `json:"ended"`
	Course      string  `json:"course"`
	Code        *string `json:"code"`
	GroupNumber int     `json:"groupNumber"`
	Professors  string  `json:"professors"`
	Questions   int     `json:"questions"`
	Enrolled    int     `json:"enrolled"`
	Present     int     `json:"present"`
	Absent      int     `json:"absent"`
}

type ExamDayData struct {
	DateText    string             `json:"dateText"`
	ValidDate   bool               `json:"validDate"`
	IsAdmin     bool               `json:"isAdmin"`
	Filters     ExamDayFilters     `json:"filters"`
	HasFilter   bool               `json:"hasFilter"`
	AnyData     bool               `json:"anyData"`
	HallSlots   []string           `json:"hallSlots"`
	OnlineSlots []string           `json:"onlineSlots"`
	HallRows    []ExamDayHallRow   `json:"hallRows"`
	OnlineRows  []ExamDayOnlineRow `json:"onlineRows"`
	HallTotal   int                `json:"hallTotal"`
	OnlineTotal int                `json:"onlineTotal"`
}

var examStatusLabels = map[string]string{
	"DRAFT":            "پیش‌نویس",
	"PENDING_APPROVAL": "در انتظار تأیید",
	"PUBLISHED":        "منتشرشده",
	"RUNNING":          "در حال اجرا",
	"CLOSED":           "بسته‌شده",
	"ARCHIVED":         "بایگانی",
}

func normalizeExamDigits(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= '۰' && r <= '۹':
			b.WriteRune('0' + (r - '۰'))
		case r >= '٠' && r <= '٩':
			b.WriteRune('0' + (r - '٠'))
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

var examJalaliKeyRe = regexp.MustCompile(`^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$`)

// ExamDayJalaliKey mirrors jalaliKey in the reference page.
func ExamDayJalaliKey(dateText string) (string, bool) {
	s := strings.TrimSpace(normalizeExamDigits(dateText))
	m := examJalaliKeyRe.FindStringSubmatch(s)
	if m == nil {
		return "", false
	}
	y, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	d, _ := strconv.Atoi(m[3])
	if y < 1300 || y > 1500 || mo < 1 || mo > 12 || d < 1 || d > 31 {
		return "", false
	}
	return fmt.Sprintf("%s-%02d-%02d", m[1], mo, d), true
}

// ParseExamDayStart mirrors parseJalaliDateTime(`${date} 00:00`) at Tehran UTC+03:30.
func ParseExamDayStart(dateText string) (time.Time, bool) {
	s := normalizeExamDigits(dateText)
	s = strings.NewReplacer(".", "/", "\\", "/", "-", "/").Replace(s)
	s = strings.Join(strings.Fields(s), " ")
	m := regexp.MustCompile(`^(\d{4})/(\d{1,2})/(\d{1,2})$`).FindStringSubmatch(s)
	if m == nil {
		return time.Time{}, false
	}
	jy, _ := strconv.Atoi(m[1])
	jm, _ := strconv.Atoi(m[2])
	jd, _ := strconv.Atoi(m[3])
	if jy < 1300 || jy > 1500 || jm < 1 || jm > 12 || jd < 1 || jd > 31 {
		return time.Time{}, false
	}
	g := jalali.ToGregorian(jy, jm, jd)
	return time.Date(g.Y, time.Month(g.M), g.D, -3, -30, 0, 0, time.UTC), true
}

func examDayToday(now time.Time) string {
	tehran := now.UTC().Add(3*time.Hour + 30*time.Minute)
	j := jalali.ToJalali(tehran.Year(), int(tehran.Month()), tehran.Day())
	return fmt.Sprintf("%d/%02d/%02d", j.Y, j.M, j.D)
}

func normalizeExamDayFilters(q, slot, only, load string) ExamDayFilters {
	f := ExamDayFilters{Q: strings.TrimSpace(q), Slot: strings.TrimSpace(slot), Only: "ALL", Load: "ALL"}
	if v := strings.ToUpper(strings.TrimSpace(only)); v == "HALL" || v == "ONLINE" {
		f.Only = v
	}
	if v := strings.ToUpper(strings.TrimSpace(load)); v == "LOADED" || v == "EMPTY" {
		f.Load = v
	}
	return f
}

func examDayMatches(course string, code *string, professors string, group int, room *string, q string) bool {
	if q == "" {
		return true
	}
	codeText, roomText := "", ""
	if code != nil {
		codeText = *code
	}
	if room != nil {
		roomText = *room
	}
	hay := strings.ToLower(strings.Join([]string{course, codeText, professors, strconv.Itoa(group), roomText}, " "))
	return strings.Contains(hay, strings.ToLower(q))
}

func examDaySlots(values []string) []string {
	set := map[string]bool{}
	for _, v := range values {
		if len(v) >= 5 {
			set[v[:5]] = true
		}
	}
	out := make([]string, 0, len(set))
	for v := range set {
		out = append(out, v)
	}
	sort.Strings(out)
	return out
}

func tehranClock(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Add(3*time.Hour + 30*time.Minute).Format("15:04")
}

// ExamDayBoard loads hall and online exams for one Jalali day. The reference
// intentionally has no university filter on either query.
func (s *Service) ExamDayBoard(ctx context.Context, user *session.User, dateText, q, slot, only, load string) (*ExamDayData, error) {
	dateText = strings.TrimSpace(dateText)
	if dateText == "" {
		dateText = examDayToday(time.Now())
	}
	f := normalizeExamDayFilters(q, slot, only, load)
	data := &ExamDayData{
		DateText: dateText, IsAdmin: hasRole(user, "ADMIN"), Filters: f,
		HallSlots: []string{}, OnlineSlots: []string{},
		HallRows: []ExamDayHallRow{}, OnlineRows: []ExamDayOnlineRow{},
	}
	data.HasFilter = f.Q != "" || f.Slot != "" || f.Only != "ALL" || f.Load != "ALL"

	hallAll := []ExamDayHallRow{}
	if dayKey, ok := ExamDayJalaliKey(dateText); ok {
		rows, err := s.Pool.Query(ctx, `
			select s.id,
			       to_char(s."startTime", 'HH24:MI'),
			       to_char(s."endTime", 'HH24:MI'),
			       c.title, c.code, o."groupNumber",
			       coalesce((
			         select string_agg(distinct trim(u."firstName" || ' ' || u."lastName"), '، ')
			           from offering_professors op
			           join staff st on st.id = op."staffId"
			           join users u on u.id = st."userId"
			          where op."offeringId" = o.id
			       ), '—'),
			       cl.name,
			       coalesce(o."enrolledCount", 0)::int
			  from schedules s
			  join course_offerings o on o.id = s."offeringId"
			  join courses c on c.id = o."courseId"
			  left join classrooms cl on cl.id = s."roomId"
			 where s."scheduleType" = 'EXAM'
			   and s."examDate" = $1::date
			 order by s."startTime", c.title, o."groupNumber"
			 limit 300`, dayKey)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var r ExamDayHallRow
			if err := rows.Scan(&r.ID, &r.StartTime, &r.EndTime, &r.Course, &r.Code,
				&r.GroupNumber, &r.Professors, &r.Room, &r.Enrolled); err != nil {
				rows.Close()
				return nil, err
			}
			hallAll = append(hallAll, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	onlineAll := []ExamDayOnlineRow{}
	if dayStart, ok := ParseExamDayStart(dateText); ok {
		data.ValidDate = true
		dayEnd := dayStart.Add(24 * time.Hour)
		rows, err := s.Pool.Query(ctx, `
			select e.id, e.title, e.status, e."startAt", e."endAt",
			       c.title, c.code, o."groupNumber",
			       coalesce((
			         select string_agg(distinct trim(u2."firstName" || ' ' || u2."lastName"), '، ')
			           from (
			             select o2."professorId" as sid
			               from online_exam_offerings eo
			               join course_offerings o2 on o2.id = eo."offeringId"
			              where eo."examId" = e.id
			             union
			             select op."staffId"
			               from online_exam_offerings eo
			               join offering_professors op on op."offeringId" = eo."offeringId"
			              where eo."examId" = e.id
			           ) pr
			           join staff st2 on st2.id = pr.sid
			           join users u2 on u2.id = st2."userId"
			          where pr.sid is not null
			       ), '—'),
			       (select count(*) from online_exam_questions qq where qq."examId" = e.id)::int,
			       (select count(distinct en."studentId")::int
			          from enrollments en
			          join online_exam_offerings eo on eo."offeringId" = en."offeringId"
			         where eo."examId" = e.id),
			       (select count(distinct a."studentId") from online_exam_attempts a
			         where a."examId" = e.id)::int
			  from online_exam_defs e
			  join course_offerings o on o.id = e."offeringId"
			  join courses c on c.id = o."courseId"
			 where e."startAt" >= $1 and e."startAt" < $2
			 order by e."startAt", c.title
			 limit 200`, dayStart, dayEnd)
		if err != nil {
			return nil, err
		}
		now := time.Now()
		for rows.Next() {
			var r ExamDayOnlineRow
			var startAt, endAt *time.Time
			if err := rows.Scan(&r.ID, &r.Title, &r.Status, &startAt, &endAt,
				&r.Course, &r.Code, &r.GroupNumber, &r.Professors,
				&r.Questions, &r.Enrolled, &r.Present); err != nil {
				rows.Close()
				return nil, err
			}
			r.StartTime = tehranClock(startAt)
			r.EndTime = tehranClock(endAt)
			r.Ended = endAt != nil && endAt.Before(now)
			r.Absent = r.Enrolled - r.Present
			if r.Absent < 0 {
				r.Absent = 0
			}
			r.StatusLabel = examStatusLabels[r.Status]
			if r.StatusLabel == "" {
				r.StatusLabel = r.Status
			}
			onlineAll = append(onlineAll, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}

	hallStarts := make([]string, 0, len(hallAll))
	for _, r := range hallAll {
		hallStarts = append(hallStarts, r.StartTime)
	}
	onlineStarts := make([]string, 0, len(onlineAll))
	for _, r := range onlineAll {
		onlineStarts = append(onlineStarts, r.StartTime)
	}
	data.HallSlots = examDaySlots(hallStarts)
	data.OnlineSlots = examDaySlots(onlineStarts)
	data.HallTotal = len(hallAll)
	data.OnlineTotal = len(onlineAll)
	data.AnyData = len(hallAll)+len(onlineAll) > 0

	for _, r := range hallAll {
		if f.Only == "ONLINE" {
			continue
		}
		if f.Slot != "" && r.StartTime != f.Slot {
			continue
		}
		if examDayMatches(r.Course, r.Code, r.Professors, r.GroupNumber, r.Room, f.Q) {
			data.HallRows = append(data.HallRows, r)
		}
	}
	for _, r := range onlineAll {
		if f.Only == "HALL" {
			continue
		}
		if f.Slot != "" && r.StartTime != f.Slot {
			continue
		}
		if f.Load == "LOADED" && r.Questions <= 0 {
			continue
		}
		if f.Load == "EMPTY" && r.Questions > 0 {
			continue
		}
		if examDayMatches(r.Course, r.Code, r.Professors, r.GroupNumber, nil, f.Q) {
			data.OnlineRows = append(data.OnlineRows, r)
		}
	}
	return data, nil
}

func jsJSON(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return strings.TrimSuffix(buf.String(), "\n")
}

func jsStringLength(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

// RemoveExamAbsentees mirrors removeAbsenteesAction: soft-drop only, with the
// council resolution recorded in the afagh-audit-v2 chain in the same tx.
func (s *Service) RemoveExamAbsentees(ctx context.Context, user *session.User, examID int64, resolution, ipAddress string) (string, error) {
	resolution = strings.TrimSpace(resolution)
	if examID <= 0 {
		return "", errors.New("شناسهٔ آزمون نامعتبر است.")
	}
	if jsStringLength(resolution) < 5 {
		return "", errors.New("شماره/متن مصوبهٔ شورای آموزشی را وارد کنید (حداقل ۵ نویسه).")
	}
	var endAt *time.Time
	err := s.Pool.QueryRow(ctx, `select "endAt" from online_exam_defs where id = $1`, examID).Scan(&endAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errors.New("آزمون پیدا نشد.")
	}
	if err != nil {
		return "", err
	}
	if endAt != nil && endAt.After(time.Now()) {
		return "", errors.New("آزمون هنوز تمام نشده است؛ حذف غایبین فقط پس از پایان آزمون مجاز است.")
	}

	rows, err := s.Pool.Query(ctx, `
		select distinct en.id
		  from enrollments en
		  join online_exam_offerings eo on eo."offeringId" = en."offeringId"
		 where eo."examId" = $1
		   and en.status <> 'DROPPED'
		   and not exists (
		     select 1 from online_exam_attempts a
		      where a."examId" = $1 and a."studentId" = en."studentId"
		   )`, examID)
	if err != nil {
		return "", err
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return "", err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return "", err
	}
	rows.Close()
	if len(ids) == 0 {
		return "غایبی برای حذف نبود؛ همهٔ ثبتنامیها تلاش داشتهاند.", nil
	}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		update enrollments
		   set status = 'DROPPED', "enrollOverrideReason" = $2
		 where id = any($1)`, ids,
		"حذف غایب آزمون آنلاین — مصوبهٔ شورای آموزشی: "+resolution); err != nil {
		return "", err
	}

	sample := ids
	if len(sample) > 200 {
		sample = sample[:200]
	}
	details := jsJSON(struct {
		Removed       int     `json:"removed"`
		EnrollmentIDs []int64 `json:"enrollmentIds"`
		Resolution    string  `json:"resolution"`
	}{Removed: len(ids), EnrollmentIDs: sample, Resolution: resolution})
	envelope := jsJSON(struct {
		AuditFormat string `json:"auditFormat"`
		Data        string `json:"data"`
	}{AuditFormat: "afagh-audit-v2", Data: details})

	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(1801675111, 2)`); err != nil {
		return "", err
	}
	var prevHash *string
	_ = tx.QueryRow(ctx, `select hash from audit_logs order by id desc limit 1`).Scan(&prevHash)
	prev := ""
	if prevHash != nil {
		prev = *prevHash
	}
	var ip any
	ipText := strings.TrimSpace(ipAddress)
	if ipText != "" {
		if len([]rune(ipText)) > 50 {
			ipText = string([]rune(ipText)[:50])
		}
		ip = ipText
	}
	createdAt := time.Now().UTC()
	hashInput := jsJSON([]any{
		"afagh-audit-v2", user.ID, "EXAM_ABSENTEE_REMOVE", "online_exam_defs",
		examID, envelope, ip, createdAt.Format("2006-01-02T15:04:05.000Z"), prev,
	})
	sum := sha256.Sum256([]byte(hashInput))
	if _, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "ipAddress", "createdAt", "prevHash", hash)
		values ($1,'EXAM_ABSENTEE_REMOVE','online_exam_defs',$2,$3,$4,$5,$6,$7)`,
		user.ID, examID, envelope, ip, createdAt, prev, hex.EncodeToString(sum[:]),
	); err != nil {
		return "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	return fmt.Sprintf("%d ثبتنامی غایب به وضعیت DROPPED رفت — مصوبه: %s", len(ids), resolution), nil
}
