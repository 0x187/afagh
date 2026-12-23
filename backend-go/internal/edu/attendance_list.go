// ═══ Attendance list — port of admin/attendance-list ═══
package edu

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

type AttendanceTerm struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	IsCurrent *int   `json:"isCurrent"`
}

type AttendancePickerOffering struct {
	ID           int64  `json:"id"`
	DisplayTitle string `json:"displayTitle"`
	Codes        string `json:"codes"`
	GroupNumber  *int   `json:"groupNumber"`
	Faculty      string `json:"faculty"`
	Department   string `json:"department"`
	Profs        string `json:"profs"`
	ProfCodes    string `json:"profCodes"`
	MergedCount  int    `json:"mergedCount"`
}

type AttendanceChosen struct {
	PrimaryID    int64   `json:"primaryId"`
	Merged       bool    `json:"merged"`
	MemberIDs    []int64 `json:"memberIds"`
	Title        string  `json:"title"`
	DisplayTitle string  `json:"displayTitle"`
	Codes        string  `json:"codes"`
	GroupNumber  *int    `json:"groupNumber"`
	Faculty      string  `json:"faculty"`
	Department   string  `json:"department"`
	Profs        string  `json:"profs"`
	ProfCodes    string  `json:"profCodes"`
}

type AttendanceColumn struct {
	Key         string `json:"key"`
	SessionNo   *int   `json:"sessionNo"`
	SessionDate string `json:"sessionDate"`
	IsMakeUp    bool   `json:"isMakeUp"`
}

type AttendanceRosterRow struct {
	StudentID   int64   `json:"studentId"`
	StudentCode *string `json:"studentCode"`
	UserID      int64   `json:"userId"`
	FirstName   *string `json:"firstName"`
	LastName    *string `json:"lastName"`
	HasPhoto    bool    `json:"hasPhoto"`
}

type AttendanceListData struct {
	Terms          []AttendanceTerm           `json:"terms"`
	Offerings      []AttendancePickerOffering `json:"offerings"`
	SelectedTerm   *int64                     `json:"selectedTerm"`
	SelectedCid    *int64                     `json:"selectedCid"`
	Photos         bool                       `json:"photos"`
	SortKey        string                     `json:"sortKey"`
	TermTitle      string                     `json:"termTitle"`
	Chosen         *AttendanceChosen          `json:"chosen"`
	Columns        []AttendanceColumn         `json:"columns"`
	Roster         []AttendanceRosterRow      `json:"roster"`
	University     string                     `json:"universityTitle"`
	UniversityLogo string                     `json:"universityLogoUrl"`
	Issuer         *PrintIssuer               `json:"issuer"`
	TodayJalali    string                     `json:"todayJalali"`
}

type attendanceOffering struct {
	ID          int64
	TermID      int64
	GroupNumber *int
	SharedKey   *string
	Title       string
	Code        *string
	Department  *string
	Faculty     *string
	Profs       *string
	ProfCodes   *string
}

type attendanceSlot struct {
	DayOfWeek *int
	StartTime *string
	EndTime   *string
	RoomID    *int64
}

var mergeTimeRe = regexp.MustCompile(`^(\d{1,2}):(\d{2})`)

func normMergeTime(v *string) (string, bool) {
	if v == nil {
		return "", false
	}
	m := mergeTimeRe.FindStringSubmatch(strings.TrimSpace(*v))
	if m == nil {
		return "", false
	}
	hour, _ := strconv.Atoi(m[1])
	return fmt.Sprintf("%02d:%s", hour, m[2]), true
}

// AttendanceMergedGroupKey mirrors mergedGroupKey.
func AttendanceMergedGroupKey(shared *string, slots []attendanceSlot) (string, bool) {
	if shared != nil && strings.TrimSpace(*shared) != "" {
		return "K:" + strings.TrimSpace(*shared), true
	}
	seen := map[string]bool{}
	parts := []string{}
	for _, slot := range slots {
		start, okStart := normMergeTime(slot.StartTime)
		end, okEnd := normMergeTime(slot.EndTime)
		if slot.DayOfWeek == nil || !okStart || !okEnd {
			continue
		}
		room := "-"
		if slot.RoomID != nil {
			room = strconv.FormatInt(*slot.RoomID, 10)
		}
		part := fmt.Sprintf("%d|%s|%s|%s", *slot.DayOfWeek, start, end, room)
		if !seen[part] {
			seen[part] = true
			parts = append(parts, part)
		}
	}
	if len(parts) == 0 {
		return "", false
	}
	sort.Strings(parts)
	return "S:" + strings.Join(parts, ";"), true
}

type attendanceGroup struct {
	key     string
	hasKey  bool
	members []attendanceOffering
}

func groupAttendanceOfferings(offerings []attendanceOffering, slots map[int64][]attendanceSlot) []attendanceGroup {
	groups := []attendanceGroup{}
	byKey := map[string]int{}
	for _, offering := range offerings {
		key, ok := AttendanceMergedGroupKey(offering.SharedKey, slots[offering.ID])
		if !ok {
			groups = append(groups, attendanceGroup{members: []attendanceOffering{offering}})
			continue
		}
		fullKey := fmt.Sprintf("%d|%s", offering.TermID, key)
		if idx, exists := byKey[fullKey]; exists {
			groups[idx].members = append(groups[idx].members, offering)
			continue
		}
		byKey[fullKey] = len(groups)
		groups = append(groups, attendanceGroup{key: fullKey, hasKey: true, members: []attendanceOffering{offering}})
	}
	for i := range groups {
		if len(groups[i].members) > 1 {
			sort.Slice(groups[i].members, func(a, b int) bool {
				return groups[i].members[a].ID < groups[i].members[b].ID
			})
		}
	}
	return groups
}

func attendanceChosenOf(g attendanceGroup) AttendanceChosen {
	primary := g.members[0]
	memberIDs := make([]int64, 0, len(g.members))
	codesSeen := map[string]bool{}
	codes := []string{}
	profsSeen := map[string]bool{}
	profs := []string{}
	profCodesSeen := map[string]bool{}
	profCodes := []string{}
	for _, member := range g.members {
		memberIDs = append(memberIDs, member.ID)
		code := ""
		if member.Code != nil {
			code = *member.Code
		}
		if !codesSeen[code] {
			codesSeen[code] = true
			codes = append(codes, code)
		}
		if member.Profs != nil && *member.Profs != "" && !profsSeen[*member.Profs] {
			profsSeen[*member.Profs] = true
			profs = append(profs, *member.Profs)
		}
		if member.ProfCodes != nil && *member.ProfCodes != "" && !profCodesSeen[*member.ProfCodes] {
			profCodesSeen[*member.ProfCodes] = true
			profCodes = append(profCodes, *member.ProfCodes)
		}
	}
	merged := len(g.members) > 1
	displayTitle := primary.Title
	if merged {
		displayTitle = fmt.Sprintf("%s (کلاس ادغامی: %s)", primary.Title, strings.Join(codes, "، "))
	}
	strOrEmpty := func(v *string) string {
		if v == nil {
			return ""
		}
		return *v
	}
	return AttendanceChosen{
		PrimaryID: primary.ID, Merged: merged, MemberIDs: memberIDs,
		Title: primary.Title, DisplayTitle: displayTitle, Codes: strings.Join(codes, "، "),
		GroupNumber: primary.GroupNumber, Faculty: strOrEmpty(primary.Faculty),
		Department: strOrEmpty(primary.Department), Profs: strings.Join(profs, " ، "),
		ProfCodes: strings.Join(profCodes, " ، "),
	}
}

var jalaliShortRe = regexp.MustCompile(`^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$`)

// AttendanceJalaliShort mirrors jalaliShort.
func AttendanceJalaliShort(s string) string {
	normalized := normalizeExamDigits(strings.TrimSpace(s))
	m := jalaliShortRe.FindStringSubmatch(normalized)
	if m == nil {
		return s
	}
	month, _ := strconv.Atoi(m[2])
	day, _ := strconv.Atoi(m[3])
	return fmt.Sprintf("%02d/%02d", month, day)
}

func parseJSInteger(raw *string) (int64, bool) {
	if raw == nil {
		return 0, false
	}
	s := strings.TrimSpace(*raw)
	if s == "" {
		return 0, true // Number('') === 0
	}
	n, err := strconv.ParseFloat(s, 64)
	if err != nil || n != float64(int64(n)) {
		return 0, false
	}
	return int64(n), true
}

func naturalCodeCompare(a, b string) int {
	a = normalizeExamDigits(a)
	b = normalizeExamDigits(b)
	ai, bi := 0, 0
	for ai < len(a) && bi < len(b) {
		ac, bc := a[ai], b[bi]
		if ac >= '0' && ac <= '9' && bc >= '0' && bc <= '9' {
			aj, bj := ai, bi
			for aj < len(a) && a[aj] >= '0' && a[aj] <= '9' {
				aj++
			}
			for bj < len(b) && b[bj] >= '0' && b[bj] <= '9' {
				bj++
			}
			an := strings.TrimLeft(a[ai:aj], "0")
			bn := strings.TrimLeft(b[bi:bj], "0")
			if len(an) != len(bn) {
				if len(an) < len(bn) {
					return -1
				}
				return 1
			}
			if an != bn {
				return strings.Compare(an, bn)
			}
			ai, bi = aj, bj
			continue
		}
		if ac != bc {
			return strings.Compare(a[ai:], b[bi:])
		}
		ai++
		bi++
	}
	switch {
	case ai < len(a):
		return 1
	case bi < len(b):
		return -1
	default:
		return 0
	}
}

func (s *Service) attendanceBrand(ctx context.Context, uniID *int64) (string, string) {
	title, logo := "", ""
	if uniID != nil {
		var t, l *string
		if err := s.Pool.QueryRow(ctx, `select title, "logoUrl" from universities where id = $1`, *uniID).Scan(&t, &l); err == nil {
			if t != nil {
				title = strings.TrimSpace(*t)
			}
			if l != nil {
				logo = strings.TrimSpace(*l)
			}
		}
	}
	if title == "" {
		title = strings.TrimSpace(s.settingWithEnv(ctx, "UNIVERSITY_NAME", "سامانه جامع آفاق"))
	}
	if title == "" {
		title = "سامانه جامع آفاق"
	}
	if logo == "" {
		logo = strings.TrimSpace(s.settingWithEnv(ctx, "UNIVERSITY_LOGO", ""))
	}
	return title, logo
}

// AttendanceList loads terms, merged class groups, session columns and roster.
// Unlike the reference's accidental unscoped query when university resolution
// returns DENY (id 0), this port fails closed with no terms/classes.
func (s *Service) AttendanceList(ctx context.Context, user *session.User, uniCookie string, termRaw, cidRaw *string, photosRaw, sortRaw string) (*AttendanceListData, error) {
	sortKey := "name"
	if sortRaw == "code" || sortRaw == "row" {
		sortKey = sortRaw
	}
	tehran := time.Now().UTC().Add(3*time.Hour + 30*time.Minute)
	j := jalali.ToJalali(tehran.Year(), int(tehran.Month()), tehran.Day())
	data := &AttendanceListData{
		Terms: []AttendanceTerm{}, Offerings: []AttendancePickerOffering{},
		Photos: photosRaw == "1", SortKey: sortKey,
		Columns: []AttendanceColumn{}, Roster: []AttendanceRosterRow{},
		Issuer:      PrintIssuerOf(user),
		TodayJalali: fmt.Sprintf("%d/%02d/%02d", j.Y, j.M, j.D),
	}
	uni, err := s.Scope.CurrentUniversity(ctx, user, uniCookie)
	if err != nil || uni.ID <= 0 || uni.Kind == "NONE" {
		data.University, data.UniversityLogo = s.attendanceBrand(ctx, nil)
		return data, nil
	}
	uniID := uni.ID
	data.University, data.UniversityLogo = s.attendanceBrand(ctx, &uniID)

	rows, err := s.Pool.Query(ctx, `
		select id, title, "isCurrent" from academic_terms
		 where "universityId" = $1
		 order by "sortOrder" desc nulls last, id desc limit 60`, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var t AttendanceTerm
		var title *string
		if err := rows.Scan(&t.ID, &title, &t.IsCurrent); err != nil {
			rows.Close()
			return nil, err
		}
		if title != nil {
			t.Title = *title
		}
		data.Terms = append(data.Terms, t)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	var selectedTerm *int64
	if len(data.Terms) > 0 {
		current := data.Terms[0]
		for _, t := range data.Terms {
			if t.IsCurrent != nil && *t.IsCurrent == 1 {
				current = t
				break
			}
		}
		selectedTerm = &current.ID
		if termID, ok := parseJSInteger(termRaw); ok {
			for _, t := range data.Terms {
				if t.ID == termID {
					id := t.ID
					selectedTerm = &id
					break
				}
			}
		}
	}
	data.SelectedTerm = selectedTerm
	if selectedTerm == nil {
		return data, nil
	}
	for _, t := range data.Terms {
		if t.ID == *selectedTerm {
			data.TermTitle = t.Title
			break
		}
	}

	offeringRows, err := s.Pool.Query(ctx, `
		select o.id, o."termId", o."groupNumber", o."sharedScheduleGroupKey",
		       c.title, c.code, d.name, f.name,
		       coalesce(
		         (select string_agg(u2."firstName" || ' ' || u2."lastName", ' ، ' order by u2."lastName")
		            from offering_professors op
		            join staff st2 on st2.id = op."staffId"
		            join users u2 on u2.id = st2."userId"
		           where op."offeringId" = o.id),
		         (select u3."firstName" || ' ' || u3."lastName"
		            from staff st3 join users u3 on u3.id = st3."userId"
		           where st3.id = o."professorId")
		       ),
		       coalesce(
		         (select string_agg(st2."staffCode", ' ، ' order by st2."staffCode")
		            from offering_professors op
		            join staff st2 on st2.id = op."staffId"
		           where op."offeringId" = o.id),
		         (select st3."staffCode" from staff st3 where st3.id = o."professorId")
		       )
		  from course_offerings o
		  join courses c on c.id = o."courseId"
		  left join departments d on d.id = c."departmentId"
		  left join faculties f on f.id = d."facultyId"
		 where o."termId" = $1 and o."universityId" = $2 and o."isActive" = 1
		 order by c.title asc, o."groupNumber" asc, o.id asc`, *selectedTerm, uniID)
	if err != nil {
		return nil, err
	}
	offerings := []attendanceOffering{}
	offeringIDs := []int64{}
	for offeringRows.Next() {
		var o attendanceOffering
		if err := offeringRows.Scan(&o.ID, &o.TermID, &o.GroupNumber, &o.SharedKey,
			&o.Title, &o.Code, &o.Department, &o.Faculty, &o.Profs, &o.ProfCodes); err != nil {
			offeringRows.Close()
			return nil, err
		}
		offerings = append(offerings, o)
		offeringIDs = append(offeringIDs, o.ID)
	}
	if err := offeringRows.Err(); err != nil {
		offeringRows.Close()
		return nil, err
	}
	offeringRows.Close()

	slotsByOffering := map[int64][]attendanceSlot{}
	if len(offeringIDs) > 0 {
		schedRows, err := s.Pool.Query(ctx, `
			select "offeringId", "dayOfWeek", "startTime"::text, "endTime"::text, "roomId"
			  from schedules
			 where "offeringId" = any($1) and "scheduleType" = 'CLASS'`, offeringIDs)
		if err != nil {
			return nil, err
		}
		for schedRows.Next() {
			var offeringID int64
			var slot attendanceSlot
			if err := schedRows.Scan(&offeringID, &slot.DayOfWeek, &slot.StartTime, &slot.EndTime, &slot.RoomID); err != nil {
				schedRows.Close()
				return nil, err
			}
			slotsByOffering[offeringID] = append(slotsByOffering[offeringID], slot)
		}
		if err := schedRows.Err(); err != nil {
			schedRows.Close()
			return nil, err
		}
		schedRows.Close()
	}

	groups := groupAttendanceOfferings(offerings, slotsByOffering)
	chosenGroups := make([]AttendanceChosen, 0, len(groups))
	for _, g := range groups {
		chosen := attendanceChosenOf(g)
		chosenGroups = append(chosenGroups, chosen)
		data.Offerings = append(data.Offerings, AttendancePickerOffering{
			ID: chosen.PrimaryID, DisplayTitle: chosen.DisplayTitle, Codes: chosen.Codes,
			GroupNumber: chosen.GroupNumber, Faculty: chosen.Faculty, Department: chosen.Department,
			Profs: chosen.Profs, ProfCodes: chosen.ProfCodes, MergedCount: len(chosen.MemberIDs),
		})
	}

	var chosen *AttendanceChosen
	if cid, ok := parseJSInteger(cidRaw); ok {
		for i := range chosenGroups {
			if chosenGroups[i].PrimaryID == cid {
				chosen = &chosenGroups[i]
				break
			}
		}
	} else if len(chosenGroups) > 0 {
		chosen = &chosenGroups[0]
	}
	data.Chosen = chosen
	if chosen == nil {
		return data, nil
	}
	data.SelectedCid = &chosen.PrimaryID

	type rawSession struct {
		id                int64
		offeringID        int64
		sessionNo         *int
		sessionDate       string
		startTime         string
		endTime           string
		replacedSessionID *int64
		isMakeUp          *int
	}
	sessionRows, err := s.Pool.Query(ctx, `
		select id, "offeringId", "sessionNo", "sessionDate", "startTime", "endTime",
		       "replacedSessionId", "isMakeUpSession"
		  from class_sessions
		 where "offeringId" = any($1) and "isActive" = 1`, chosen.MemberIDs)
	if err != nil {
		return nil, err
	}
	rawSessions := []rawSession{}
	for sessionRows.Next() {
		var r rawSession
		if err := sessionRows.Scan(&r.id, &r.offeringID, &r.sessionNo, &r.sessionDate,
			&r.startTime, &r.endTime, &r.replacedSessionID, &r.isMakeUp); err != nil {
			sessionRows.Close()
			return nil, err
		}
		rawSessions = append(rawSessions, r)
	}
	if err := sessionRows.Err(); err != nil {
		sessionRows.Close()
		return nil, err
	}
	sessionRows.Close()
	sort.SliceStable(rawSessions, func(i, j int) bool {
		iPrimary, jPrimary := 1, 1
		if rawSessions[i].offeringID == chosen.PrimaryID {
			iPrimary = 0
		}
		if rawSessions[j].offeringID == chosen.PrimaryID {
			jPrimary = 0
		}
		if iPrimary != jPrimary {
			return iPrimary < jPrimary
		}
		iNo, jNo := 0, 0
		if rawSessions[i].sessionNo != nil {
			iNo = *rawSessions[i].sessionNo
		}
		if rawSessions[j].sessionNo != nil {
			jNo = *rawSessions[j].sessionNo
		}
		if iNo != jNo {
			return iNo < jNo
		}
		return rawSessions[i].id < rawSessions[j].id
	})
	seenSessions := map[string]bool{}
	for _, r := range rawSessions {
		replaced := int64(0)
		if r.replacedSessionID != nil {
			replaced = *r.replacedSessionID
		}
		makeUp := 0
		if r.isMakeUp != nil {
			makeUp = *r.isMakeUp
		}
		key := fmt.Sprintf("%s|%s|%s|%d|%d", r.sessionDate, r.startTime, r.endTime, replaced, makeUp)
		if seenSessions[key] {
			continue
		}
		seenSessions[key] = true
		data.Columns = append(data.Columns, AttendanceColumn{
			Key: key, SessionNo: r.sessionNo, SessionDate: r.sessionDate, IsMakeUp: makeUp == 1,
		})
	}

	rosterRows, err := s.Pool.Query(ctx, `
		select e."studentId", s."studentCode", u.id, u."firstName", u."lastName", u."photoKey"
		  from enrollments e
		  join students s on s.id = e."studentId"
		  join users u on u.id = s."userId"
		 where e."offeringId" = any($1)
		   and e.status in ('REGISTERED', 'PENDING_COUNCIL')`, chosen.MemberIDs)
	if err != nil {
		return nil, err
	}
	seenStudents := map[int64]bool{}
	for rosterRows.Next() {
		var r AttendanceRosterRow
		var photoKey *string
		if err := rosterRows.Scan(&r.StudentID, &r.StudentCode, &r.UserID, &r.FirstName, &r.LastName, &photoKey); err != nil {
			rosterRows.Close()
			return nil, err
		}
		if seenStudents[r.StudentID] {
			continue
		}
		seenStudents[r.StudentID] = true
		r.HasPhoto = photoKey != nil && *photoKey != ""
		data.Roster = append(data.Roster, r)
	}
	if err := rosterRows.Err(); err != nil {
		rosterRows.Close()
		return nil, err
	}
	rosterRows.Close()

	switch sortKey {
	case "code":
		sort.SliceStable(data.Roster, func(i, j int) bool {
			a, b := "", ""
			if data.Roster[i].StudentCode != nil {
				a = *data.Roster[i].StudentCode
			}
			if data.Roster[j].StudentCode != nil {
				b = *data.Roster[j].StudentCode
			}
			return naturalCodeCompare(a, b) < 0
		})
	case "name":
		nameOf := func(r AttendanceRosterRow) (string, string) {
			first, last := "", ""
			if r.FirstName != nil {
				first = *r.FirstName
			}
			if r.LastName != nil {
				last = *r.LastName
			}
			return strings.TrimSpace(last), strings.TrimSpace(first + " " + last)
		}
		sort.SliceStable(data.Roster, func(i, j int) bool {
			iLast, iFull := nameOf(data.Roster[i])
			jLast, jFull := nameOf(data.Roster[j])
			if iLast != jLast {
				return iLast < jLast
			}
			return iFull < jFull
		})
	}
	return data, nil
}
