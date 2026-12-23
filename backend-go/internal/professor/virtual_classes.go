// ═══ Professor online classes — port of professor/virtual-classes ═══
//
// Ports listMyVirtualOfferings / upsertVirtualClassroomAction /
// deleteVirtualClassroomAction / syncVirtualClassStatusAction (single
// classroom) from afagh-next/src/app/professor/virtual-classes/actions.ts,
// plus the BBB create/status calls of lib/bbb-api.ts. Config comes from
// settings (BBB_URL, BBB_SECRET, BBB_MODERATOR_PW, BBB_ATTENDEE_PW,
// BBB_CHECKSUM_ALGO, BBB_AUTO_RECORD) — the same keys the admin report
// and the student join already use. Joining reuses the existing
// POST /student/virtual-classes/join endpoint (role decided server-side).
package professor

import (
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// ProfVirtualClassroom the online class attached to an offering group.
type ProfVirtualClassroom struct {
	ID               int64   `json:"id"`
	MeetingID        string  `json:"meetingId"`
	Name             string  `json:"name"`
	IsRunning        bool    `json:"isRunning"`
	ParticipantCount int     `json:"participantCount"`
	LastSyncedAt     *string `json:"lastSyncedAt"`
	LastRunningAt    *string `json:"lastRunningAt"`
	RecordingsCount  int     `json:"recordingsCount"`
}

// ProfOfferingRow one (possibly merged) offering of the selected term.
type ProfOfferingRow struct {
	OfferingID         int64                 `json:"offeringId"`
	MemberOfferingIDs  []int64               `json:"memberOfferingIds"`
	TermID             *int64                `json:"termId"`
	TermTitle          string                `json:"termTitle"`
	CourseCode         string                `json:"courseCode"`
	CourseTitle        string                `json:"courseTitle"`
	GroupNumber        int                   `json:"groupNumber"`
	MergedGroupNumbers []int                 `json:"mergedGroupNumbers"`
	EnrolledCount      int                   `json:"enrolledCount"`
	IsOwner            bool                  `json:"isOwner"`
	Classroom          *ProfVirtualClassroom `json:"classroom"`
}

func hasAnyRole(roles []string, want ...string) bool {
	for _, r := range roles {
		for _, w := range want {
			if r == w {
				return true
			}
		}
	}
	return false
}

// ListMyVirtualOfferings port of listMyVirtualOfferings — only the term
// selected in the switcher (effective term as fallback), merged offerings
// collapsed into one row per shared-schedule group.
func (s *Service) ListMyVirtualOfferings(ctx context.Context, userID int64, termCookie *int64) ([]ProfOfferingRow, error) {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil {
		return nil, err
	}
	if st == nil {
		return nil, errors.New("پروندهٔ استادی یافت نشد.")
	}
	term := s.ResolveTerm(ctx, st.UniversityID, termCookie)
	if term.ID == nil {
		return nil, errors.New("ابتدا یک نیم‌سال را در سوئیچر بالا انتخاب کنید.")
	}
	termID := *term.ID

	ids, err := s.ownedOfferings(ctx, st.ID, termID, nil)
	if err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return []ProfOfferingRow{}, nil
	}

	type offRow struct {
		id            int64
		termID        *int64
		groupNumber   int
		enrolledCount int
		professorID   *int64
		sharedKey     *string
		courseCode    *string
		courseTitle   string
		termTitle     *string
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select o.id, o."termId", coalesce(o."groupNumber",1), coalesce(o."enrolledCount",0),
		       o."professorId", o."sharedScheduleGroupKey", c.code, coalesce(c.title,''), t.title
		  from course_offerings o
		  join courses c on c.id = o."courseId"
		  left join academic_terms t on t.id = o."termId"
		 where o.id = any($1::int[])
		 order by c.title, coalesce(o."groupNumber",1)`, ids)
	if err != nil {
		return nil, err
	}
	offs := []offRow{}
	for rows.Next() {
		var r offRow
		if err := rows.Scan(&r.id, &r.termID, &r.groupNumber, &r.enrolledCount,
			&r.professorID, &r.sharedKey, &r.courseCode, &r.courseTitle, &r.termTitle); err != nil {
			rows.Close()
			return nil, err
		}
		offs = append(offs, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	shared := map[int64]bool{}
	srows, err := s.DB.Pool.Query(ctx, `
		select "offeringId" from offering_professors
		 where "staffId" = $1 and "offeringId" = any($2::int[])`, st.ID, ids)
	if err == nil {
		for srows.Next() {
			var id int64
			if srows.Scan(&id) == nil {
				shared[id] = true
			}
		}
		srows.Close()
	}

	classByOffering := map[int64]*ProfVirtualClassroom{}
	crows, err := s.DB.Pool.Query(ctx, `
		select vc.id, vc."courseOfferingId", vc."bbbMeetingId", vc."meetingName",
		       coalesce(vc."isRunning",0), coalesce(vc."currentAttendanceCount",0),
		       vc."lastSyncedAt"::text, vc."lastRunningAt"::text,
		       (select count(*)::int from virtual_class_recordings vr where vr."classroomId" = vc.id)
		  from virtual_classrooms vc
		 where vc."courseOfferingId" = any($1::int[])`, ids)
	if err != nil {
		return nil, err
	}
	for crows.Next() {
		var vc ProfVirtualClassroom
		var offeringID int64
		var running int
		if err := crows.Scan(&vc.ID, &offeringID, &vc.MeetingID, &vc.Name, &running,
			&vc.ParticipantCount, &vc.LastSyncedAt, &vc.LastRunningAt, &vc.RecordingsCount); err != nil {
			crows.Close()
			return nil, err
		}
		vc.IsRunning = running != 0
		v := vc
		classByOffering[offeringID] = &v
	}
	crows.Close()
	if err := crows.Err(); err != nil {
		return nil, err
	}

	// Merged classes: one row per shared-schedule group.
	groups := map[string][]offRow{}
	order := []string{}
	for _, r := range offs {
		key := fmt.Sprintf("O:%d", r.id)
		if r.sharedKey != nil && *r.sharedKey != "" && !strings.HasPrefix(*r.sharedKey, "SOLO-") {
			key = "K:" + *r.sharedKey
		}
		if _, ok := groups[key]; !ok {
			order = append(order, key)
		}
		groups[key] = append(groups[key], r)
	}

	out := []ProfOfferingRow{}
	for _, key := range order {
		list := groups[key]
		primary := list[0]
		var classroom *ProfVirtualClassroom
		for _, r := range list {
			if c := classByOffering[r.id]; c != nil {
				classroom = c
				break
			}
		}
		codes := []string{}
		seenCode := map[string]bool{}
		groupNos := []int{}
		memberIDs := []int64{}
		enrolled := 0
		isOwner := false
		for _, r := range list {
			memberIDs = append(memberIDs, r.id)
			groupNos = append(groupNos, r.groupNumber)
			enrolled += r.enrolledCount
			if r.courseCode != nil && *r.courseCode != "" && !seenCode[*r.courseCode] {
				seenCode[*r.courseCode] = true
				codes = append(codes, *r.courseCode)
			}
			if (r.professorID != nil && *r.professorID == st.ID) || shared[r.id] {
				isOwner = true
			}
		}
		code := strings.Join(codes, " / ")
		if code == "" && primary.courseCode != nil {
			code = *primary.courseCode
		}
		row := ProfOfferingRow{
			OfferingID:        primary.id,
			MemberOfferingIDs: memberIDs,
			TermID:            primary.termID,
			CourseCode:        code,
			CourseTitle:       primary.courseTitle,
			GroupNumber:       primary.groupNumber,
			EnrolledCount:     enrolled,
			IsOwner:           isOwner,
			Classroom:         classroom,
		}
		if primary.termTitle != nil {
			row.TermTitle = *primary.termTitle
		}
		if len(groupNos) > 1 {
			row.MergedGroupNumbers = groupNos
		}
		out = append(out, row)
	}
	return out, nil
}

// ── BBB config / calls (port of getBbbConfig + bbb-api create/status) ──

type bbbConfig struct {
	url, secret, moderatorPw, attendeePw, algo string
	autoRecord, configured                     bool
}

func (s *Service) bbbCfg(ctx context.Context) bbbConfig {
	cfg := bbbConfig{algo: "SHA256"}
	if s.Settings == nil {
		return cfg
	}
	cfg.url, _ = s.Settings.Get(ctx, "BBB_URL")
	cfg.secret, _ = s.Settings.Get(ctx, "BBB_SECRET")
	cfg.moderatorPw, _ = s.Settings.Get(ctx, "BBB_MODERATOR_PW")
	cfg.attendeePw, _ = s.Settings.Get(ctx, "BBB_ATTENDEE_PW")
	if v, err := s.Settings.Get(ctx, "BBB_CHECKSUM_ALGO"); err == nil {
		switch strings.ToUpper(strings.TrimSpace(v)) {
		case "SHA1", "SHA512":
			cfg.algo = strings.ToUpper(strings.TrimSpace(v))
		}
	}
	cfg.url = strings.TrimRight(strings.TrimSpace(cfg.url), "/")
	cfg.autoRecord = s.Settings.GetBool(ctx, "BBB_AUTO_RECORD")
	cfg.configured = cfg.url != "" && strings.TrimSpace(cfg.secret) != ""
	return cfg
}

func bbbChecksum(algo, callName, query, secret string) string {
	raw := callName + query + secret
	switch algo {
	case "SHA1":
		sum := sha1.Sum([]byte(raw))
		return hex.EncodeToString(sum[:])
	case "SHA512":
		sum := sha512.Sum512([]byte(raw))
		return hex.EncodeToString(sum[:])
	default:
		sum := sha256.Sum256([]byte(raw))
		return hex.EncodeToString(sum[:])
	}
}

// bbbCall performs one signed BBB API call; params keep insertion order
// (URLSearchParams order in the reference).
func (s *Service) bbbCall(ctx context.Context, cfg bbbConfig, name string, params [][2]string) (string, error) {
	if !cfg.configured {
		return "", errors.New("سرویس کلاس مجازی پیکربندی نشده است — پنل مدیر ← پیکربندی سامانه ← کلاس مجازی")
	}
	parts := make([]string, 0, len(params))
	for _, p := range params {
		parts = append(parts, url.QueryEscape(p[0])+"="+url.QueryEscape(p[1]))
	}
	qs := strings.Join(parts, "&")
	full := cfg.url + "/" + name + "?" + qs + "&checksum=" + bbbChecksum(cfg.algo, name, qs, cfg.secret)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, full, nil)
	if err != nil {
		return "", errors.New("ساخت درخواست بیگ‌بلوباتن ناموفق بود.")
	}
	client := &http.Client{Timeout: 8 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("ارتباط با سرور بیگ‌بلوباتن برقرار نشد: %s", err.Error())
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", errors.New("خواندن پاسخ بیگ‌بلوباتن ناموفق بود.")
	}
	xml := string(body)
	if !strings.Contains(xml, "<returncode>SUCCESS</returncode>") {
		msg := ""
		if m := regexp.MustCompile(`<message>([^<]*)</message>`).FindStringSubmatch(xml); len(m) > 1 {
			msg = m[1]
		}
		if msg == "" {
			msg = "پاسخ نامعتبر از سرور بیگ‌بلوباتن"
		}
		return xml, errors.New(msg)
	}
	return xml, nil
}

func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

// UpsertVirtualClassroom port of upsertVirtualClassroomAction — one BBB
// meeting for every offering of a merged group; the classroom rows are
// written first, then the meeting is ensured on the BBB server.
func (s *Service) UpsertVirtualClassroom(ctx context.Context, userID int64, roles []string, offeringID int64, meetingName string) (int64, error) {
	st, err := s.ResolveStaff(ctx, userID)
	if err != nil {
		return 0, err
	}
	if st == nil {
		return 0, errors.New("پروندهٔ استادی یافت نشد.")
	}
	var professorID *int64
	var courseTitle, courseCode string
	var uniID *int64
	var sharedKey *string
	var termID *int64
	err = s.DB.Pool.QueryRow(ctx, `
		select o."professorId", coalesce(c.title,''), coalesce(c.code,''), o."universityId",
		       o."sharedScheduleGroupKey", o."termId"
		  from course_offerings o join courses c on c.id = o."courseId"
		 where o.id = $1 limit 1`, offeringID).
		Scan(&professorID, &courseTitle, &courseCode, &uniID, &sharedKey, &termID)
	if err != nil {
		return 0, errors.New("ارائه یافت نشد.")
	}
	isOwner := professorID != nil && *professorID == st.ID
	isShared := false
	if !isOwner {
		var one int
		if err := s.DB.Pool.QueryRow(ctx, `
			select 1 from offering_professors where "offeringId" = $1 and "staffId" = $2 limit 1`,
			offeringID, st.ID).Scan(&one); err == nil {
			isShared = true
		}
	}
	if !isOwner && !isShared && !hasAnyRole(roles, "ADMIN", "EDU_EXPERT") {
		return 0, errors.New("این کلاس مال شما نیست.")
	}

	name := strings.TrimSpace(meetingName)
	if name == "" {
		name = courseCode + " — " + courseTitle
	}
	cfg := s.bbbCfg(ctx)
	if !cfg.configured {
		return 0, errors.New("سرویس بیگ‌بلوباتن پیکربندی نشده است — پنل مدیر ← پیکربندی سامانه ← کلاس مجازی")
	}

	memberIDs := []int64{offeringID}
	if sharedKey != nil && *sharedKey != "" && !strings.HasPrefix(*sharedKey, "SOLO-") && termID != nil {
		rows, err := s.DB.Pool.Query(ctx, `
			select id from course_offerings
			 where "sharedScheduleGroupKey" = $1 and "termId" = $2 limit 50`, *sharedKey, *termID)
		if err == nil {
			members := []int64{}
			for rows.Next() {
				var id int64
				if rows.Scan(&id) == nil {
					members = append(members, id)
				}
			}
			rows.Close()
			if len(members) > 0 {
				memberIDs = members
			}
		}
	}
	primaryID := memberIDs[0]
	for _, id := range memberIDs {
		if id < primaryID {
			primaryID = id
		}
	}
	meetingID := fmt.Sprintf("afagh-off-%d", primaryID)
	modPw := cfg.moderatorPw
	if modPw == "" {
		modPw = fmt.Sprintf("mod-%d", primaryID)
	}
	modPw = truncateRunes(modPw, 50)
	attPw := cfg.attendeePw
	if attPw == "" {
		attPw = fmt.Sprintf("att-%d", primaryID)
	}
	attPw = truncateRunes(attPw, 50)

	var classroomID int64
	for _, mid := range memberIDs {
		var existingID int64
		err := s.DB.Pool.QueryRow(ctx, `
			select id from virtual_classrooms where "courseOfferingId" = $1 limit 1`, mid).Scan(&existingID)
		if err == nil {
			if _, err := s.DB.Pool.Exec(ctx, `
				update virtual_classrooms
				   set "bbbMeetingId" = $2, "meetingName" = $3, "moderatorPw" = $4,
				       "attendeePw" = $5, "universityId" = $6
				 where id = $1`, existingID, meetingID, name, modPw, attPw, uniID); err != nil {
				return 0, err
			}
			if classroomID == 0 {
				classroomID = existingID
			}
		} else {
			var insID int64
			if err := s.DB.Pool.QueryRow(ctx, `
				insert into virtual_classrooms
				  ("courseOfferingId","bbbMeetingId","meetingName","moderatorPw","attendeePw","universityId")
				values ($1,$2,$3,$4,$5,$6) returning id`,
				mid, meetingID, name, modPw, attPw, uniID).Scan(&insID); err != nil {
				return 0, err
			}
			if classroomID == 0 {
				classroomID = insID
			}
		}
	}
	if classroomID == 0 {
		return 0, errors.New("خطا در ذخیرهٔ کلاس آنلاین")
	}

	record := "false"
	if cfg.autoRecord {
		record = "true"
	}
	_, err = s.bbbCall(ctx, cfg, "create", [][2]string{
		{"meetingID", meetingID},
		{"name", truncateRunes(name, 255)},
		{"moderatorPW", modPw},
		{"attendeePW", attPw},
		{"record", record},
		{"autoStartRecording", record},
		{"allowStartStopRecording", "true"},
	})
	if err != nil {
		// The classroom row stays (reference returns classroomId with the error).
		return classroomID, err
	}
	return classroomID, nil
}

// DeleteVirtualClassroom port of deleteVirtualClassroomAction — merged
// classes delete every row pointing at the same meeting.
func (s *Service) DeleteVirtualClassroom(ctx context.Context, userID int64, roles []string, classroomID int64) error {
	st, _ := s.ResolveStaff(ctx, userID)
	var meetingID string
	var professorID *int64
	err := s.DB.Pool.QueryRow(ctx, `
		select vc."bbbMeetingId", o."professorId"
		  from virtual_classrooms vc
		  join course_offerings o on o.id = vc."courseOfferingId"
		 where vc.id = $1 limit 1`, classroomID).Scan(&meetingID, &professorID)
	if err != nil {
		return errors.New("کلاس آنلاین یافت نشد.")
	}
	isOwner := st != nil && professorID != nil && *professorID == st.ID
	if !isOwner && !hasAnyRole(roles, "ADMIN", "EDU_EXPERT") {
		return errors.New("دسترسی ندارید.")
	}
	_, err = s.DB.Pool.Exec(ctx, `delete from virtual_classrooms where "bbbMeetingId" = $1`, meetingID)
	return err
}

// SyncVirtualClassroomStatus port of syncVirtualClassStatusAction for one
// classroom (the professor page's per-row sync). Ownership is checked —
// the reference action allowed any professor to sync any classroom.
func (s *Service) SyncVirtualClassroomStatus(ctx context.Context, userID int64, roles []string, classroomID int64) (int, error) {
	st, _ := s.ResolveStaff(ctx, userID)
	var meetingID string
	var professorID *int64
	var offeringID int64
	err := s.DB.Pool.QueryRow(ctx, `
		select vc."bbbMeetingId", o."professorId", o.id
		  from virtual_classrooms vc
		  join course_offerings o on o.id = vc."courseOfferingId"
		 where vc.id = $1 limit 1`, classroomID).Scan(&meetingID, &professorID, &offeringID)
	if err != nil {
		return 0, errors.New("کلاس آنلاین یافت نشد.")
	}
	allowed := hasAnyRole(roles, "ADMIN", "EDU_EXPERT")
	if st != nil && professorID != nil && *professorID == st.ID {
		allowed = true
	}
	if !allowed && st != nil {
		var one int
		if err := s.DB.Pool.QueryRow(ctx, `
			select 1 from offering_professors where "offeringId" = $1 and "staffId" = $2 limit 1`,
			offeringID, st.ID).Scan(&one); err == nil {
			allowed = true
		}
	}
	if !allowed {
		return 0, errors.New("دسترسی ندارید.")
	}

	cfg := s.bbbCfg(ctx)
	xml, err := s.bbbCall(ctx, cfg, "isMeetingRunning", [][2]string{{"meetingID", meetingID}})
	if err != nil {
		return 0, err
	}
	running := strings.Contains(xml, "<running>true</running>")
	count := 0
	if running {
		if info, err := s.bbbCall(ctx, cfg, "getMeetingInfo", [][2]string{{"meetingID", meetingID}}); err == nil {
			if m := regexp.MustCompile(`<participantCount>(\d+)</participantCount>`).FindStringSubmatch(info); len(m) > 1 {
				count, _ = strconv.Atoi(m[1])
			}
		}
	}
	runningInt := 0
	if running {
		runningInt = 1
	}
	if _, err := s.DB.Pool.Exec(ctx, `
		update virtual_classrooms
		   set "isRunning" = $2, "currentAttendanceCount" = $3, "lastSyncedAt" = now(),
		       "lastRunningAt" = case when $2 = 1 then now() else "lastRunningAt" end
		 where id = $1`, classroomID, runningInt, count); err != nil {
		return 0, err
	}
	return 1, nil
}
