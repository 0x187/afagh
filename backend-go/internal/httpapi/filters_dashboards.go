// ═══ Cluster 9 parity: filters & dashboards (new file; wiring reported) ═══
//
// Ports the real gaps found against upstream/FINAL@0345388a:
//   - attendance-control date/day-of-week filter + controlled-room scope
//     (afagh-next/src/app/admin/attendance-control/page.tsx +
//     src/lib/attendance-control.ts + src/lib/room-checkin.ts). The existing
//     GET /admin/attendance/control is today-only, all rooms, no window state.
//   - student-finance full dashboard (afagh-next/src/app/admin/student-finance/
//     page.tsx): totals, top debtors, pending finance requests, recent ledger,
//     deposit-type breakdown/filter, missing-deposit-date count. The existing
//     /admin/student-finance/ledger is only a raw ledger list (and fail-open
//     when no university is active — this endpoint is fail-closed).
//   - finance worklist filters (admin/finance/page.tsx): major/degree/entryYear/
//     q/debtors/all-status + pagination + KPI summary over the already-ported
//     ListFinanceStudentsFiltered engine (previously only q/debtors wired).
//
// Register via RegisterFiltersDashboards in the central route file (wiring
// report); nothing here touches existing routes.
package httpapi

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/finance"
	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

// RegisterFiltersDashboards registers cluster-9 endpoints (call from app wiring).
func (a *AdminAPI) RegisterFiltersDashboards(r gin.IRouter) {
	r.GET("/admin/attendance/control/filtered", a.fdAttendanceControlFiltered)
	r.GET("/admin/student-finance/dashboard", a.fdStudentFinanceDashboard)
	r.GET("/admin/finance/worklist", a.fdFinanceWorklist)
	r.GET("/admin/broadcast/sms-bulk/templates", a.fdSmsBulkTemplates)
	r.POST("/admin/broadcast/sms-bulk/preview", a.fdSmsBulkPreview)
	r.POST("/admin/broadcast/sms-bulk/send", a.fdSmsBulkSend)
	r.GET("/admin/exams/staff-presence", a.fdExamStaffPresenceList)
	r.POST("/admin/exams/staff-presence", a.fdExamStaffPresenceRecord)
	r.GET("/admin/coding/geo", a.fdGeoMinistryCoding)
}

func fdHasRole(user *session.User, roles ...string) bool {
	for _, r := range user.Roles {
		for _, want := range roles {
			if r == want {
				return true
			}
		}
	}
	return false
}

// ── attendance-control filter (date + day-of-week + room scope + window) ──

const (
	fdCheckinOpenMinBefore = 30 // room-checkin.ts CHECKIN_OPEN_MIN_BEFORE
	fdCheckinOpenMinAfter  = 20 // room-checkin.ts CHECKIN_OPEN_MIN_AFTER
)

// fdParseJalaliDate validates a strict YYYY/MM/DD Jalali date (upstream regex
// + month/day bounds, plus real month length so 1403/12/30 in a non-leap year
// is rejected instead of silently matching nothing).
func fdParseJalaliDate(s string) (y, m, d int, ok bool) {
	s = strings.TrimSpace(s)
	parts := strings.Split(s, "/")
	if len(parts) != 3 || len(parts[0]) != 4 || len(parts[1]) != 2 || len(parts[2]) != 2 {
		return 0, 0, 0, false
	}
	var err error
	if y, err = strconv.Atoi(parts[0]); err != nil {
		return 0, 0, 0, false
	}
	if m, err = strconv.Atoi(parts[1]); err != nil {
		return 0, 0, 0, false
	}
	if d, err = strconv.Atoi(parts[2]); err != nil {
		return 0, 0, 0, false
	}
	if y < 1200 || y > 1600 || m < 1 || m > 12 || d < 1 || d > jalali.MonthLength(y, m) {
		return 0, 0, 0, false
	}
	return y, m, d, true
}

func fdFormatJalali(y, m, d int) string { return fmt.Sprintf("%04d/%02d/%02d", y, m, d) }

// fdIranDowFromJalali ports iranDowFromJalali: Saturday=0 … Friday=6.
func fdIranDowFromJalali(date string) (int, bool) {
	y, m, d, ok := fdParseJalaliDate(date)
	if !ok {
		return 0, false
	}
	g := jalali.ToGregorian(y, m, d)
	wd := time.Date(g.Y, time.Month(g.M), g.D, 0, 0, 0, 0, time.UTC).Weekday() // Sunday=0
	return (int(wd) + 1) % 7, true
}

// fdResolveControlDate ports the page filter: explicit date wins; otherwise
// day (0..6) means the nearest date with that Iranian day-of-week from today.
func fdResolveControlDate(today, dateParam, dayParam string) (string, bool) {
	if strings.TrimSpace(dateParam) != "" {
		y, m, d, ok := fdParseJalaliDate(dateParam)
		if !ok {
			return "", false
		}
		return fdFormatJalali(y, m, d), true
	}
	if strings.TrimSpace(dayParam) == "" {
		return today, true
	}
	target, err := strconv.Atoi(strings.TrimSpace(dayParam))
	if err != nil || target < 0 || target > 6 {
		return "", false
	}
	cur, ok := fdIranDowFromJalali(today)
	if !ok {
		return "", false
	}
	offset := target - cur
	if offset < 0 {
		offset += 7
	}
	y, m, d, _ := fdParseJalaliDate(today)
	jdn, err := jalali.J2D(y, m, d)
	if err != nil {
		return "", false
	}
	nd := jalali.D2J(jdn + offset)
	return fdFormatJalali(nd.Y, nd.M, nd.D), true
}

func fdHmToMinutes(v string) (int, bool) {
	parts := strings.Split(strings.TrimSpace(v), ":")
	if len(parts) != 2 {
		return 0, false
	}
	h, err1 := strconv.Atoi(parts[0])
	mi, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil || h < 0 || h > 23 || mi < 0 || mi > 59 {
		return 0, false
	}
	return h*60 + mi, true
}

func fdMinutesToHm(total int) string {
	t := ((total % 1440) + 1440) % 1440
	return fmt.Sprintf("%02d:%02d", t/60, t%60)
}

// fdCheckinState ports checkinState (invalid time ⇒ CLOSED, fail-closed).
func fdCheckinState(start, end string, nowMinutes int) string {
	s, ok1 := fdHmToMinutes(start)
	e, ok2 := fdHmToMinutes(end)
	if !ok1 || !ok2 {
		return "CLOSED"
	}
	if nowMinutes < s-fdCheckinOpenMinBefore {
		return "BEFORE"
	}
	if nowMinutes > e+fdCheckinOpenMinAfter {
		return "CLOSED"
	}
	return "OPEN"
}

// fdTehranNow returns today's Jalali date + minutes in Asia/Tehran.
func fdTehranNow(now time.Time) (string, int) {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		loc = time.FixedZone("IRST", 3*3600+1800)
	}
	t := now.In(loc)
	j := jalali.ToJalali(t.Year(), int(t.Month()), t.Day())
	return fdFormatJalali(j.Y, j.M, j.D), t.Hour()*60 + t.Minute()
}

type fdControlRow struct {
	RoomID             int64    `json:"roomId"`
	RoomName           string   `json:"roomName"`
	BuildingName       *string  `json:"buildingName"`
	SessionID          int64    `json:"sessionId"`
	OfferingID         int64    `json:"offeringId"`
	StartTime          string   `json:"startTime"`
	EndTime            string   `json:"endTime"`
	CourseTitle        string   `json:"courseTitle"`
	CourseCode         string   `json:"courseCode"`
	GroupNumber        int      `json:"groupNumber"`
	ProfessorName      string   `json:"professorName"`
	ProfessorStaffCode *string  `json:"professorStaffCode"`
	FacultyName        *string  `json:"facultyName"`
	State              string   `json:"state"`
	WindowFrom         string   `json:"windowFrom"`
	WindowTo           string   `json:"windowTo"`
	Recorded           bool     `json:"recorded"`
	RecordedAt         *string  `json:"recordedAt"`
	RecordedBy         *string  `json:"recordedBy"`
	RecordedMethod     *string  `json:"recordedMethod"`
	Merged             bool     `json:"merged"`
	MemberCount        int      `json:"memberCount"`
	MemberTitles       []string `json:"memberTitles"`
	MemberSessionIDs   []int64  `json:"memberSessionIds"`
	sharedKey          string
}

// fdAttendanceControlFiltered: GET ?date=YYYY/MM/DD&day=0..6
// Roles upstream: ADMIN/EDU_EXPERT/ATTENDANCE_CONTROLLER or edu:attendance_control.
func (a *AdminAPI) fdAttendanceControlFiltered(c *gin.Context) {
	user := a.requireRolesOrPermission(c,
		[]string{"ADMIN", "EDU_EXPERT", "ATTENDANCE_CONTROLLER"},
		[]string{"edu:attendance_control"})
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	uniID := a.Svc.UniversityID(ctx, user, a.uniCookie(c))
	today, nowMinutes := fdTehranNow(time.Now())
	date, ok := fdResolveControlDate(today, c.Query("date"), c.Query("day"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "تاریخ یا روز هفته نامعتبر است."})
		return
	}
	empty := gin.H{"date": date, "todayJalali": today, "minuteNow": nowMinutes,
		"rooms": []any{}, "rows": []any{}}
	if uniID == nil {
		// Fail-closed: no active university ⇒ no sessions (never all universities).
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": empty})
		return
	}

	// Controlled rooms (listControlledRooms): ADMIN or room-scope off ⇒ all
	// active rooms of the university; otherwise direct assignments + rooms of
	// exception offerings.
	roomScoped := true
	if a.Svc.Store != nil {
		if v, err := a.Svc.Store.Get(ctx, "ATTENDANCE_CONTROLLER_ROOM_SCOPED"); err == nil {
			switch strings.ToLower(strings.TrimSpace(v)) {
			case "0", "false", "off", "no":
				roomScoped = false
			}
		}
	}
	type room struct {
		ID           int64   `json:"id"`
		Name         string  `json:"name"`
		BuildingName *string `json:"buildingName"`
		facultyID    *int64
	}
	rooms := []room{}
	rrows, err := a.Svc.DB.Pool.Query(ctx, `
		select id, name, "buildingName", "facultyId" from classrooms
		 where coalesce("isActive",1) = 1 and "universityId" = $1 order by name`, *uniID)
	if err != nil {
		a.fail(c, err)
		return
	}
	for rrows.Next() {
		var rm room
		if err := rrows.Scan(&rm.ID, &rm.Name, &rm.BuildingName, &rm.facultyID); err == nil {
			rooms = append(rooms, rm)
		}
	}
	rrows.Close()
	if !fdHasRole(user, "ADMIN") && roomScoped {
		mine := map[int64]bool{}
		mrows, err := a.Svc.DB.Pool.Query(ctx, `
			select "classroomId" from classroom_edu_experts where "userId" = $1
			union
			select distinct s."roomId" from schedules s
			  join course_offering_edu_experts e on e."offeringId" = s."offeringId"
			 where e."userId" = $1 and s."scheduleType" <> 'EXAM' and s."roomId" is not null`, user.ID)
		if err == nil {
			for mrows.Next() {
				var id *int64
				if err := mrows.Scan(&id); err == nil && id != nil {
					mine[*id] = true
				}
			}
			mrows.Close()
		}
		filtered := []room{}
		for _, rm := range rooms {
			if mine[rm.ID] {
				filtered = append(filtered, rm)
			}
		}
		rooms = filtered
	}
	roomIDs := make([]int64, 0, len(rooms))
	roomByID := map[int64]room{}
	for _, rm := range rooms {
		roomIDs = append(roomIDs, rm.ID)
		roomByID[rm.ID] = rm
	}
	if len(roomIDs) == 0 {
		empty["rooms"] = rooms
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": empty})
		return
	}

	dow, _ := fdIranDowFromJalali(date)
	// Weekly slots resolve sessions without an explicit room (upstream logic).
	slotByRoom := map[int64]map[string]bool{}
	offeringSet := map[int64]bool{}
	srows, err := a.Svc.DB.Pool.Query(ctx, `
		select "roomId", "offeringId", "startTime"::text from schedules
		 where "roomId" = any($1) and "scheduleType" = 'CLASS' and "dayOfWeek" = $2`, roomIDs, dow)
	if err == nil {
		for srows.Next() {
			var roomID, offeringID *int64
			var start *string
			if err := srows.Scan(&roomID, &offeringID, &start); err == nil && roomID != nil && offeringID != nil {
				if slotByRoom[*roomID] == nil {
					slotByRoom[*roomID] = map[string]bool{}
				}
				st := ""
				if start != nil {
					st = *start
					if len(st) > 5 {
						st = st[:5]
					}
				}
				slotByRoom[*roomID][fmt.Sprintf("%d|%s", *offeringID, st)] = true
				offeringSet[*offeringID] = true
			}
		}
		srows.Close()
	}
	offeringIDs := make([]int64, 0, len(offeringSet))
	for id := range offeringSet {
		offeringIDs = append(offeringIDs, id)
	}

	rows, err := a.Svc.DB.Pool.Query(ctx, `
		select cs.id, cs."offeringId", cs."startTime"::text, cs."endTime"::text, cs."roomId",
		       c.title, c.code, coalesce(o."groupNumber",0), o."professorId",
		       o."sharedScheduleGroupKey",
		       coalesce(u2."firstName" || ' ' || u2."lastName",'—'), st."staffCode",
		       f.name,
		       pca."recordedAt"::text, pca."verificationMethod",
		       coalesce(u3."firstName" || ' ' || u3."lastName", null)
		  from class_sessions cs
		  join course_offerings o on o.id = cs."offeringId"
		  join courses c on c.id = o."courseId"
		  left join classrooms cr on cr.id = cs."roomId"
		  left join faculties f on f.id = cr."facultyId"
		  left join staff st on st.id = o."professorId"
		  left join users u2 on u2.id = st."userId"
		  left join professor_class_attendance pca
		         on pca."sessionId" = cs.id and coalesce(pca.status,'') <> 'REVOKED'
		  left join staff st3 on st3.id = pca."confirmedByStaffId"
		  left join users u3 on u3.id = st3."userId"
		 where cs."sessionDate" = $1 and coalesce(cs."isActive",1) = 1
		   and (cs."roomId" = any($2) or cs."offeringId" = any($3))
		   and (o."universityId" = $4 or o."universityId" is null)
		 order by cs."startTime", cs.id`, date, roomIDs, offeringIDs, *uniID)
	if err != nil {
		a.fail(c, err)
		return
	}
	defer rows.Close()
	isAdmin := fdHasRole(user, "ADMIN")
	seenSession := map[int64]bool{}
	out := []fdControlRow{}
	for rows.Next() {
		var r fdControlRow
		var explicitRoom, professorID *int64
		var sharedKey *string
		if err := rows.Scan(&r.SessionID, &r.OfferingID, &r.StartTime, &r.EndTime, &explicitRoom,
			&r.CourseTitle, &r.CourseCode, &r.GroupNumber, &professorID, &sharedKey,
			&r.ProfessorName, &r.ProfessorStaffCode, &r.FacultyName,
			&r.RecordedAt, &r.RecordedMethod, &r.RecordedBy); err != nil {
			continue
		}
		if seenSession[r.SessionID] {
			continue // multiple attendance rows: first (any) wins, like upstream
		}
		// Resolve room: explicit room if controlled, else weekly slot match.
		var roomID int64
		if explicitRoom != nil {
			if _, ok := roomByID[*explicitRoom]; ok {
				roomID = *explicitRoom
			}
		} else {
			start5 := r.StartTime
			if len(start5) > 5 {
				start5 = start5[:5]
			}
			for _, id := range roomIDs {
				if slotByRoom[id][fmt.Sprintf("%d|%s", r.OfferingID, start5)] {
					roomID = id
					break
				}
			}
		}
		if roomID == 0 {
			continue
		}
		seenSession[r.SessionID] = true
		rm := roomByID[roomID]
		r.RoomID, r.RoomName, r.BuildingName = rm.ID, rm.Name, rm.BuildingName
		if len(r.StartTime) > 5 {
			r.StartTime = r.StartTime[:5]
		}
		if len(r.EndTime) > 5 {
			r.EndTime = r.EndTime[:5]
		}
		r.ProfessorName = strings.TrimSpace(r.ProfessorName)
		if isAdmin || date != today {
			// Upstream: ADMIN always OPEN; a non-today filter is a view, the
			// window state is still computed against today's clock upstream,
			// which would mislabel other days — mark OPEN only for admin and
			// compute honestly for today, CLOSED for past/future non-admin.
			if isAdmin {
				r.State = "OPEN"
			} else if date < today {
				r.State = "CLOSED"
			} else {
				r.State = "BEFORE"
			}
		} else {
			r.State = fdCheckinState(r.StartTime, r.EndTime, nowMinutes)
		}
		if s, ok1 := fdHmToMinutes(r.StartTime); ok1 {
			r.WindowFrom = fdMinutesToHm(s - fdCheckinOpenMinBefore)
		}
		if e, ok2 := fdHmToMinutes(r.EndTime); ok2 {
			r.WindowTo = fdMinutesToHm(e + fdCheckinOpenMinAfter)
		}
		r.Recorded = r.RecordedAt != nil
		if sharedKey != nil {
			r.sharedKey = strings.TrimSpace(*sharedKey)
		}
		r.MemberCount = 1
		r.MemberTitles = []string{r.CourseTitle}
		r.MemberSessionIDs = []int64{r.SessionID}
		out = append(out, r)
	}
	// Merge physical classes: same room+start+professor or shared key.
	merged := []fdControlRow{}
	byKey := map[string]int{}
	for _, r := range out {
		key := ""
		if r.sharedKey != "" && !strings.HasPrefix(r.sharedKey, "SOLO-") {
			key = "k:" + r.sharedKey + "|" + r.StartTime
		} else {
			key = fmt.Sprintf("r:%d|%s|%s", r.RoomID, r.StartTime, r.ProfessorName)
		}
		if idx, ok := byKey[key]; ok && (r.sharedKey != "" && !strings.HasPrefix(r.sharedKey, "SOLO-")) {
			merged[idx].Merged = true
			merged[idx].MemberCount++
			merged[idx].MemberTitles = append(merged[idx].MemberTitles, r.CourseTitle)
			merged[idx].MemberSessionIDs = append(merged[idx].MemberSessionIDs, r.SessionID)
			continue
		}
		byKey[key] = len(merged)
		merged = append(merged, r)
	}
	sort.SliceStable(merged, func(i, j int) bool {
		if merged[i].StartTime != merged[j].StartTime {
			return merged[i].StartTime < merged[j].StartTime
		}
		return merged[i].RoomName < merged[j].RoomName
	})
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"date": date, "todayJalali": today, "minuteNow": nowMinutes,
		"rooms": rooms, "rows": merged,
	}})
}

// ── student-finance full dashboard ──

func fdLedgerInClause(types []string) string {
	quoted := make([]string, len(types))
	for i, t := range types {
		quoted[i] = "'" + t + "'"
	}
	return "(" + strings.Join(quoted, ",") + ")"
}

// fdStudentFinanceDashboard: GET ?depositType=
// Roles upstream: ADMIN/FINANCE_EXPERT/FINANCE. Fail-closed without university.
func (a *AdminAPI) fdStudentFinanceDashboard(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "FINANCE_EXPERT", "FINANCE"})
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	uniID := a.Svc.UniversityID(ctx, user, a.uniCookie(c))
	depositType := strings.TrimSpace(c.Query("depositType"))
	data := gin.H{
		"totals":             gin.H{"charged": 0.0, "paid": 0.0, "txns": 0, "totalDebtTop": 0.0, "debtorSampleCount": 0},
		"debtors":            []any{},
		"pending":            []any{},
		"recent":             []any{},
		"depositTypeOptions": []string{},
		"byDepositType":      []any{},
		"missingDateCount":   0,
		"depositType":        depositType,
	}
	if uniID == nil {
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
		return
	}
	pool := a.Svc.DB.Pool
	debtCSV := fdLedgerInClause(finance.DebtLedgerTypes)
	creditCSV := fdLedgerInClause(finance.CreditLedgerTypes)

	var charged, paid float64
	var txns int
	if err := pool.QueryRow(ctx, `
		select coalesce(sum(case when "transactionType" in `+debtCSV+` then amount else 0 end),0)::float8,
		       coalesce(sum(case when "transactionType" in `+creditCSV+` then amount else 0 end),0)::float8,
		       count(*)::int
		  from student_ledger where ("universityId" = $1 or "universityId" is null)`, *uniID).
		Scan(&charged, &paid, &txns); err != nil {
		a.fail(c, err)
		return
	}

	type debtor struct {
		Balance     float64 `json:"balance"`
		StudentCode string  `json:"studentCode"`
		FirstName   *string `json:"firstName"`
		LastName    *string `json:"lastName"`
	}
	debtors := []debtor{}
	drows, err := pool.Query(ctx, `
		select b.bal::float8, coalesce(st."studentCode",''), u."firstName", u."lastName"
		  from (select "studentId",
		               sum(case when "transactionType" in `+debtCSV+` then amount
		                        when "transactionType" in `+creditCSV+` then -amount else 0 end) as bal
		          from student_ledger
		         where ("universityId" = $1 or "universityId" is null)
		         group by "studentId") b
		  join students st on st.id = b."studentId"
		  join users u on u.id = st."userId"
		 where b.bal > 0 and (st."universityId" = $1 or st."universityId" is null)
		 order by b.bal desc limit 12`, *uniID)
	if err == nil {
		for drows.Next() {
			var d debtor
			if err := drows.Scan(&d.Balance, &d.StudentCode, &d.FirstName, &d.LastName); err == nil {
				debtors = append(debtors, d)
			}
		}
		drows.Close()
	}
	totalDebtTop := 0.0
	for _, d := range debtors {
		totalDebtTop += d.Balance
	}
	data["totals"] = gin.H{"charged": charged, "paid": paid, "txns": txns,
		"totalDebtTop": totalDebtTop, "debtorSampleCount": len(debtors)}
	data["debtors"] = debtors

	type pending struct {
		TrackingCode string  `json:"trackingCode"`
		Status       string  `json:"status"`
		Title        *string `json:"title"`
		Step         string  `json:"step"`
		FirstName    *string `json:"firstName"`
		LastName     *string `json:"lastName"`
	}
	pend := []pending{}
	prows, err := pool.Query(ctx, `
		select coalesce(r."trackingCode",''), coalesce(r.status,''), pd.title, coalesce(ps.title,''),
		       u."firstName", u."lastName"
		  from student_requests r
		  join process_steps ps on ps.id = r."currentStepId"
		  join students st on st.id = r."studentId"
		  join users u on u.id = st."userId"
		  left join process_definitions pd on pd.id = r."processId"
		 where ps."roleCode" in ('FINANCE_EXPERT','FINANCE')
		   and r.status not in ('APPROVED','REJECTED','CANCELLED')
		   and (r."universityId" = $1 or r."universityId" is null)
		   and (st."universityId" = $1 or st."universityId" is null)
		 order by r.id desc limit 10`, *uniID)
	if err == nil {
		for prows.Next() {
			var p pending
			if err := prows.Scan(&p.TrackingCode, &p.Status, &p.Title, &p.Step, &p.FirstName, &p.LastName); err == nil {
				pend = append(pend, p)
			}
		}
		prows.Close()
	}
	data["pending"] = pend

	type recent struct {
		TransactionType string  `json:"transactionType"`
		Amount          float64 `json:"amount"`
		Description     *string `json:"description"`
		CreatedAt       *string `json:"createdAt"`
		DepositType     *string `json:"depositType"`
		DepositDate     *string `json:"depositDate"`
		StudentCode     string  `json:"studentCode"`
		FirstName       *string `json:"firstName"`
		LastName        *string `json:"lastName"`
		IsDebit         bool    `json:"isDebit"`
	}
	rec := []recent{}
	rrows, err := pool.Query(ctx, `
		select l."transactionType", l.amount::float8, l.description, l."createdAt"::text,
		       l."depositType", l."depositDate"::text,
		       coalesce(st."studentCode",''), u."firstName", u."lastName"
		  from (select * from student_ledger l
		         where l."studentId" in (select st2.id from students st2
		                                  where st2."universityId" = $1 or st2."universityId" is null)
		         order by l.id desc limit 10) l
		  join students st on st.id = l."studentId"
		  join users u on u.id = st."userId"
		 order by l.id desc`, *uniID)
	if err == nil {
		for rrows.Next() {
			var t recent
			if err := rrows.Scan(&t.TransactionType, &t.Amount, &t.Description, &t.CreatedAt,
				&t.DepositType, &t.DepositDate, &t.StudentCode, &t.FirstName, &t.LastName); err == nil {
				t.IsDebit = finance.IsChargeType(t.TransactionType)
				rec = append(rec, t)
			}
		}
		rrows.Close()
	}
	data["recent"] = rec

	options := []string{}
	orows, err := pool.Query(ctx, `
		select distinct coalesce(l."depositType", 'نامشخص / بدون شرح')
		  from student_ledger l
		 where l."transactionType" = 'PAYMENT'
		   and (l."universityId" = $1 or l."universityId" is null)
		 order by 1`, *uniID)
	if err == nil {
		for orows.Next() {
			var v string
			if err := orows.Scan(&v); err == nil {
				options = append(options, v)
			}
		}
		orows.Close()
	}
	data["depositTypeOptions"] = options

	type byMethod struct {
		DepositType string  `json:"depositType"`
		TxnCount    int     `json:"txnCount"`
		TotalAmount float64 `json:"totalAmount"`
	}
	by := []byMethod{}
	args := []any{*uniID}
	filter := ""
	if depositType != "" {
		args = append(args, depositType)
		filter = ` and l."depositType" = $2`
	}
	brows, err := pool.Query(ctx, `
		select coalesce(l."depositType", 'نامشخص / بدون شرح'), count(*)::int,
		       coalesce(sum(l.amount),0)::float8
		  from student_ledger l
		 where l."transactionType" = 'PAYMENT'
		   and (l."universityId" = $1 or l."universityId" is null)`+filter+`
		 group by 1 order by 2 desc`, args...)
	if err == nil {
		for brows.Next() {
			var b byMethod
			if err := brows.Scan(&b.DepositType, &b.TxnCount, &b.TotalAmount); err == nil {
				by = append(by, b)
			}
		}
		brows.Close()
	}
	data["byDepositType"] = by

	missing := 0
	_ = pool.QueryRow(ctx, `
		select count(*)::int from student_ledger
		 where ("universityId" = $1 or "universityId" is null)
		   and "transactionType" = 'PAYMENT' and "depositDate" is null`, *uniID).Scan(&missing)
	data["missingDateCount"] = missing

	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

// ── finance worklist (full filters + pagination + KPI) ──

// fdFinanceWorklist: GET ?majorId&degreeLevelId&entryYear&q&debtors=1&all=1|0&page
// Status scope mirrors upstream: all=1 ⇒ ALL, all=0 ⇒ ACTIVE-only,
// absent ⇒ search implies ALL else ACTIVE. Term scope is not applied by the
// existing engine (reported as open); everything else is upstream-shaped.
func (a *AdminAPI) fdFinanceWorklist(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "FINANCE_EXPERT", "FINANCE"})
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	parseOpt := func(name string) *int64 {
		v := strings.TrimSpace(c.Query(name))
		if v == "" {
			return nil
		}
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n <= 0 {
			return nil
		}
		return &n
	}
	q := strings.TrimSpace(c.Query("q"))
	allParam := c.Query("all")
	scopeAll := false
	switch allParam {
	case "1":
		scopeAll = true
	case "0":
		scopeAll = false
	default:
		scopeAll = q != ""
	}
	f := admin.FinanceListFilters{
		Q: q, OnlyDebtors: c.Query("debtors") == "1",
		MajorID: parseOpt("majorId"), DegreeLevelID: parseOpt("degreeLevelId"),
		Limit: 2000,
	}
	if ey := parseOpt("entryYear"); ey != nil {
		v := int(*ey)
		f.EntryYear = &v
	}
	resp, err := a.Svc.ListFinanceStudentsFiltered(ctx, user, a.uniCookie(c), f)
	if err != nil {
		a.fail(c, err)
		return
	}
	rows := resp.Students
	if !scopeAll {
		filtered := []admin.FinanceStudentRow{}
		for _, r := range rows {
			if r.Status == nil || *r.Status == "ACTIVE" || *r.Status == "" {
				filtered = append(filtered, r)
			}
		}
		rows = filtered
	}
	// Summary over the full filtered set (upstream summary), then paginate 50.
	summary := gin.H{"studentCount": len(rows), "debtorCount": 0,
		"charges": 0.0, "discounts": 0.0, "sponsorships": 0.0, "payments": 0.0,
		"loans": 0.0, "chequesCleared": 0.0, "pendingCheques": 0.0, "balance": 0.0}
	add := func(k string, v float64) { summary[k] = summary[k].(float64) + v }
	for _, r := range rows {
		add("charges", r.Charges)
		add("discounts", r.Discounts)
		add("sponsorships", r.Sponsorships)
		add("payments", r.Payments)
		add("loans", r.Loans)
		add("chequesCleared", r.ChequesCleared)
		add("pendingCheques", r.ChequesPending)
		add("balance", r.Balance)
		if r.Balance > 0 {
			summary["debtorCount"] = summary["debtorCount"].(int) + 1
		}
	}
	collected := summary["payments"].(float64) + summary["chequesCleared"].(float64) + summary["loans"].(float64)
	netDebtBase := summary["charges"].(float64) - summary["discounts"].(float64) - summary["sponsorships"].(float64)
	rate := 0
	if netDebtBase > 0 {
		rate = int(collected / netDebtBase * 100)
		if rate > 100 {
			rate = 100
		}
	} else if collected > 0 {
		rate = 100
	}
	summary["collectionRate"] = rate

	const pageSize = 50
	page, _ := strconv.Atoi(c.Query("page"))
	if page < 1 {
		page = 1
	}
	pageCount := (len(rows) + pageSize - 1) / pageSize
	if pageCount < 1 {
		pageCount = 1
	}
	effPage := page
	if effPage > pageCount {
		effPage = pageCount
	}
	from := (effPage - 1) * pageSize
	to := from + pageSize
	if to > len(rows) {
		to = len(rows)
	}
	pageRows := rows[from:to]
	if pageRows == nil {
		pageRows = []admin.FinanceStudentRow{}
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"rows": pageRows, "summary": summary, "total": len(rows),
		"page": effPage, "pageCount": pageCount, "pageSize": pageSize,
		"scopeAll": scopeAll,
	}})
}
