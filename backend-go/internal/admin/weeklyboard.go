// ═══ Weekly board — port of admin/weekly-board (read-only view) ═══
package admin

import (
	"context"
	"regexp"
	"strconv"
	"strings"

	"backend-go/internal/session"
)

// BoardRow is a weekly session.
type BoardRow struct {
	OfferingID    int64   `json:"offeringId"`
	Group         int     `json:"groupNumber"`
	Code          string  `json:"courseCode"`
	Title         string  `json:"courseTitle"`
	CourseType    string  `json:"courseType"`
	DayOfWeek     *int    `json:"dayOfWeek"`
	StartTime     string  `json:"startTime"`
	EndTime       string  `json:"endTime"`
	RoomID        *int64  `json:"roomId"`
	RoomName      *string `json:"roomName"`
	BuildingName  *string `json:"buildingName"`
	Professor     string  `json:"professor"`
	Department    *string `json:"departmentName"`
	EnrolledCount int     `json:"enrolledCount"`
	Capacity      int     `json:"capacity"`
	WeekType      string  `json:"weekType"`
}

// WeeklyBoardData is the board response. HourFrom/HourTo are the poster
// time axis (WEEKLY_BOARD_HOUR_FROM/TO settings, ?from=&to= override).
type WeeklyBoardData struct {
	Term        AdminTerm  `json:"term"`
	Rows        []BoardRow `json:"rows"`
	Rooms       []Option   `json:"rooms"`
	Departments []Option   `json:"departments"`
	Professors  []Option   `json:"professors"`
	HourFrom    int        `json:"hourFrom"`
	HourTo      int        `json:"hourTo"`
}

// boardBoolSetting reads a boolean WEEKLY_BOARD_* setting with the
// reference fallback when the store is missing/unreadable.
func (s *Service) boardBoolSetting(ctx context.Context, key string, def bool) bool {
	if s.Store == nil {
		return def
	}
	v, err := s.Store.Get(ctx, key)
	if err != nil || strings.TrimSpace(v) == "" {
		return def
	}
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

// parseHourParam ports parseHourParam (integer 0..24, else -1).
func parseHourParam(v string) int {
	n, err := strconv.Atoi(strings.TrimSpace(v))
	if err != nil || n < 0 || n > 24 {
		return -1
	}
	return n
}

// resolveHourAxis ports resolveHourAxis: defaults from the
// WEEKLY_BOARD_HOUR_FROM/TO settings, ?from=&to= override; an invalid
// span (<1h or >18h) falls back to the settings axis.
func resolveHourAxis(fromRaw, toRaw, defFromRaw, defToRaw string) (int, int) {
	f0 := parseHourParam(defFromRaw)
	if f0 < 0 {
		f0 = 8
	}
	t0 := parseHourParam(defToRaw)
	if t0 < 0 {
		t0 = 20
	}
	f := parseHourParam(fromRaw)
	if f < 0 {
		f = f0
	}
	t := parseHourParam(toRaw)
	if t < 0 {
		t = t0
	}
	if t-f < 1 || t-f > 18 {
		return f0, t0
	}
	return f, t
}

var boardHumanitiesRe = regexp.MustCompile(`(حقوق|مدیریت|روانشناسی|حسابداری|مدارک|علوم انسانی|ادبیات|زبان|هنر|طراحی صنعتی|معماری|جغرافیا|اقتصاد|جامعه|تربیت بدنی|علوم تربیتی|سیاست|روابط بین الملل|فلسفه|دیریت|کتابداری|بین الملل)`)

func boardNormFa(v string) string {
	return strings.NewReplacer("ي", "ی", "ك", "ک").Replace(v)
}

// profDisplay ports profDisplay: honorific + degree title + name.
// showTitle=false → plain name; استادیار/دانشیار/استاد → دکتر, مربی →
// مهندس (except humanities departments); gender honorific only when
// enabled, short (خانم/آقای) or full (سرکار خانم/جناب آقای).
func profDisplay(first, last, rank, gender, legacyTitle string, showTitle, showFirst, shortHonor, allowEngineer, showGenderHonor bool) string {
	first = strings.TrimSpace(first)
	last = strings.TrimSpace(last)
	name := last
	if showFirst && first != "" {
		name = strings.TrimSpace(first + " " + last)
	}
	if !showTitle {
		return name
	}
	r := boardNormFa(rank)
	isDoctor := strings.Contains(r, "دانشیار") || strings.Contains(r, "استاد")
	isEngineer := allowEngineer && !isDoctor && strings.Contains(r, "مربی")
	degree := ""
	if isDoctor {
		degree = "دکتر"
	} else if isEngineer {
		degree = "مهندس"
	}
	honor := ""
	if showGenderHonor {
		lt := boardNormFa(legacyTitle)
		female := gender == "FEMALE" || (gender == "" && strings.Contains(lt, "خانم"))
		male := gender == "MALE" || (gender == "" && strings.Contains(lt, "آقا"))
		switch {
		case female && shortHonor:
			honor = "خانم"
		case female:
			honor = "سرکار خانم"
		case male && shortHonor:
			honor = "آقای"
		case male:
			honor = "جناب آقای"
		}
	}
	parts := []string{}
	for _, p := range []string{honor, degree, name} {
		if p != "" {
			parts = append(parts, p)
		}
	}
	return strings.Join(parts, " ")
}

// GetWeeklyBoard lists the current term's weekly sessions with filter
// options. Professor names follow the WEEKLY_BOARD_* display settings;
// fromRaw/toRaw are the ?from=&to= hour-axis overrides.
func (s *Service) GetWeeklyBoard(ctx context.Context, user *session.User, uniCookie, fromRaw, toRaw string) (*WeeklyBoardData, error) {
	uniID := s.UniversityID(ctx, user, uniCookie)
	resp := &WeeklyBoardData{Rows: []BoardRow{}, Rooms: []Option{}, Departments: []Option{}, Professors: []Option{}}
	// WEEKLY_BOARD_* display settings (Next defaults on read failure).
	showTitle := s.boardBoolSetting(ctx, "WEEKLY_BOARD_PROF_TITLE", true)
	showFirst := s.boardBoolSetting(ctx, "WEEKLY_BOARD_SHOW_FIRSTNAME", true)
	// WEEKLY_BOARD_SHORT_HONORIFIC: off = short خانم/آقای (default),
	// on = full سرکار خانم/جناب آقای (setting label/help semantics).
	fullHonor := s.boardBoolSetting(ctx, "WEEKLY_BOARD_SHORT_HONORIFIC", false)
	showGender := s.boardBoolSetting(ctx, "WEEKLY_BOARD_GENDER_HONORIFIC", false)
	resp.HourFrom, resp.HourTo = resolveHourAxis(fromRaw, toRaw,
		s.settingValue(ctx, "WEEKLY_BOARD_HOUR_FROM"), s.settingValue(ctx, "WEEKLY_BOARD_HOUR_TO"))
	if uniID == nil {
		return resp, nil
	}
	var termID int64
	var title, code string
	var flag int
	if err := s.DB.Pool.QueryRow(ctx, `
		select id, title, "termCode", coalesce("isEnrollmentOpen",0) from academic_terms
		 where "isCurrent" = 1 and "universityId" = $1 order by id desc limit 1`, *uniID).
		Scan(&termID, &title, &code, &flag); err != nil {
		return resp, nil
	}
	resp.Term = AdminTerm{ID: &termID, Title: title, Code: code, IsOpen: flag != 0}

	rows, err := s.DB.Pool.Query(ctx, `
		select s."offeringId", coalesce(o."groupNumber",0), c.code, c.title,
		       coalesce(c."courseNature",''), s."dayOfWeek", s."startTime"::text, s."endTime"::text,
		       s."roomId", cr.name, cr."buildingName",
		       coalesce(u."firstName",''), coalesce(u."lastName",''),
		       coalesce(st."academicRank",''), coalesce(u.gender,''), coalesce(st.title,''),
		       d.name, coalesce(o."enrolledCount",0), o.capacity, s."weekPattern", s."scheduleType"
		  from schedules s
		  join course_offerings o on o.id = s."offeringId"
		  join courses c on c.id = o."courseId"
		  left join classrooms cr on cr.id = s."roomId"
		  left join staff st on st.id = o."professorId"
		  left join users u on u.id = st."userId"
		  left join departments d on d.id = c."departmentId"
		 where o."termId" = $1 and s."scheduleType" = 'CLASS' and s."dayOfWeek" is not null
		 order by s."dayOfWeek", s."startTime", c.title`, termID)
	if err != nil {
		return resp, nil
	}
	defer rows.Close()
	for rows.Next() {
		var r BoardRow
		var weekPattern, scheduleType *string
		var profFirst, profLast, profRank, profGender, profLegacyTitle string
		if err := rows.Scan(&r.OfferingID, &r.Group, &r.Code, &r.Title, &r.CourseType,
			&r.DayOfWeek, &r.StartTime, &r.EndTime, &r.RoomID, &r.RoomName, &r.BuildingName,
			&profFirst, &profLast, &profRank, &profGender, &profLegacyTitle,
			&r.Department, &r.EnrolledCount, &r.Capacity, &weekPattern, &scheduleType); err == nil {
			r.WeekType = boardWeekType(weekPattern, scheduleType)
			r.StartTime = clock5(r.StartTime)
			r.EndTime = clock5(r.EndTime)
			deptName := ""
			if r.Department != nil {
				deptName = *r.Department
			}
			allowEngineer := !boardHumanitiesRe.MatchString(boardNormFa(deptName))
			r.Professor = profDisplay(profFirst, profLast, profRank, profGender, profLegacyTitle,
				showTitle, showFirst, !fullHonor, allowEngineer, showGender)
			resp.Rows = append(resp.Rows, r)
		}
	}
	rooms := map[int64]Option{}
	for _, r := range resp.Rows {
		if r.RoomID != nil && r.RoomName != nil {
			rooms[*r.RoomID] = Option{ID: *r.RoomID, Title: *r.RoomName}
		}
	}
	for id, o := range rooms {
		resp.Rooms = append(resp.Rooms, Option{ID: id, Title: o.Title})
	}
	sortOptions(resp.Rooms)
	depts := map[int64]Option{}
	for _, r := range resp.Rows {
		if r.Department != nil && *r.Department != "" {
			depts[0] = Option{ID: 0, Title: *r.Department}
		}
	}
	for _, o := range depts {
		resp.Departments = append(resp.Departments, o)
	}
	sortOptions(resp.Departments)
	profSeen := map[string]bool{}
	for _, r := range resp.Rows {
		if r.Professor != "" && !profSeen[r.Professor] {
			profSeen[r.Professor] = true
			resp.Professors = append(resp.Professors, Option{ID: 0, Title: r.Professor})
		}
	}
	sortOptions(resp.Professors)
	return resp, nil
}

// boardWeekType ports weekly-board mapBoardWeekType: weekPattern primary
// (EVERY/ALL → every week), legacy scheduleType fallback, BOTH preserved.
func boardWeekType(weekPattern, scheduleType *string) string {
	for _, v := range []*string{weekPattern, scheduleType} {
		if v == nil {
			continue
		}
		switch strings.ToUpper(strings.TrimSpace(*v)) {
		case "EVEN":
			return "EVEN"
		case "ODD":
			return "ODD"
		case "BOTH":
			return "BOTH"
		}
	}
	return "ALL"
}

func sortOptions(list []Option) {
	for i := 1; i < len(list); i++ {
		for j := i; j > 0 && list[j].Title < list[j-1].Title; j-- {
			list[j], list[j-1] = list[j-1], list[j]
		}
	}
}

func clock5(v string) string {
	if len(v) >= 5 {
		return v[:5]
	}
	return v
}
