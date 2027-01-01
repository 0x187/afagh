// ═══ In-person exam planning + scheduling tabs — parity cluster 3 ═══
//
// This file contains the real gaps not covered by the older exams/scheduling
// subsets: exam zoning, capacity radar, equivalence clusters, slot
// suggestions/reservation, room grants, and the enriched data needed by the
// weekly-matrix / department-rooms / term-calendar tabs.  Schedule models
// live in exam_scheduling_models.go.  New endpoints are deliberately stricter
// than some legacy paths: the active university must be known and every
// linked tenant-owned row must belong to it.
package admin

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/jalali"
	"backend-go/internal/scheduling"
	"backend-go/internal/session"
	"backend-go/internal/timeslots"
)

var examSchedulingEditorRoles = []string{"ADMIN", "EDU_EXPERT"}
var examSchedulingViewerRoles = []string{"ADMIN", "EDU_EXPERT", "DEP_HEAD"}

// ExamZoning is one term's three exam windows (Jalali YYYY/MM/DD labels).
type ExamZoning struct {
	TermID           int64  `json:"termId"`
	GlobalStart      string `json:"globalStart"`
	GlobalEnd        string `json:"globalEnd"`
	GeneralStart     string `json:"generalStart"`
	GeneralEnd       string `json:"generalEnd"`
	SpecializedStart string `json:"specializedStart"`
	SpecializedEnd   string `json:"specializedEnd"`
}

// ExamSlotTime is a standard exam shift.
type ExamSlotTime struct {
	StartTime string `json:"startTime"`
	EndTime   string `json:"endTime"`
}

var examStandardShifts = []ExamSlotTime{
	{"08:00", "10:00"}, {"10:30", "12:30"}, {"14:00", "16:00"}, {"16:30", "18:30"},
}

// ExamSlot is a dated exam slot.
type ExamSlot struct {
	Date      string `json:"date"`
	StartTime string `json:"startTime"`
	EndTime   string `json:"endTime"`
}

// ExamPlanningHall is an exam hall used for capacity.
type ExamPlanningHall struct {
	ID           int64   `json:"id"`
	Name         string  `json:"name"`
	Capacity     int     `json:"capacity"`
	BuildingName *string `json:"buildingName"`
}

// ExamPlanningOffering is every offering of the term with its exam profile.
type ExamPlanningOffering struct {
	OfferingID    int64     `json:"offeringId"`
	CourseID      int64     `json:"courseId"`
	Code          string    `json:"code"`
	Title         string    `json:"title"`
	GroupNumber   int       `json:"groupNumber"`
	EnrolledCount int       `json:"enrolledCount"`
	CourseType    *string   `json:"courseType"`
	DegreeTitle   *string   `json:"degreeTitle"`
	Level         string    `json:"level"`
	Nature        string    `json:"nature"`
	WorkingClass  bool      `json:"workingClass"`
	ClusterID     *int64    `json:"clusterId"`
	ClusterTitle  *string   `json:"clusterTitle"`
	AllowedStart  string    `json:"allowedStart,omitempty"`
	AllowedEnd    string    `json:"allowedEnd,omitempty"`
	Slot          *ExamSlot `json:"slot"`
}

// ExamCapacityRadarRow is booked demand for one date/start.
type ExamCapacityRadarRow struct {
	Date          string `json:"date"`
	StartTime     string `json:"startTime"`
	EndTime       string `json:"endTime"`
	Demand        int    `json:"demand"`
	Capacity      int    `json:"capacity"`
	Remaining     int    `json:"remaining"`
	Overflow      bool   `json:"overflow"`
	OfferingCount int    `json:"offeringCount"`
}

// ExamPlanningCluster is an equivalence cluster present in the term.
type ExamPlanningCluster struct {
	ClusterID        int64      `json:"clusterId"`
	Title            string     `json:"title"`
	IsGeneralService bool       `json:"isGeneralService"`
	OfferingCount    int        `json:"offeringCount"`
	CourseCount      int        `json:"courseCount"`
	Demand           int        `json:"demand"`
	OfferingIDs      []int64    `json:"offeringIds"`
	Slots            []ExamSlot `json:"slots"`
	ScheduledSlot    *ExamSlot  `json:"scheduledSlot"`
	Homogeneous      bool       `json:"homogeneous"`
}

// ExamPlanningData is the planning workbench payload.
type ExamPlanningData struct {
	TermID         int64                  `json:"termId"`
	TermTitle      string                 `json:"termTitle"`
	Zoning         *ExamZoning            `json:"zoning"`
	Halls          []ExamPlanningHall     `json:"halls"`
	TotalCapacity  int                    `json:"totalCapacity"`
	Offerings      []ExamPlanningOffering `json:"offerings"`
	Radar          []ExamCapacityRadarRow `json:"radar"`
	Clusters       []ExamPlanningCluster  `json:"clusters"`
	StandardShifts []ExamSlotTime         `json:"standardShifts"`
}

func examSchedulingRequire(user *session.User, roles []string) error {
	if user == nil || !hasRole(user, roles...) {
		return errors.New("دسترسی به برنامه‌ریزی امتحانات/زمان‌بندی مجاز نیست.")
	}
	return nil
}

func (s *Service) examSchedulingUniversity(ctx context.Context, user *session.User, cookie string, roles []string) (int64, error) {
	if err := examSchedulingRequire(user, roles); err != nil {
		return 0, err
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil || *uniID <= 0 {
		return 0, errors.New("دانشگاه فعال مشخص نیست؛ عملیات انجام نشد.")
	}
	return *uniID, nil
}

func examParseJalaliDateStrict(raw string) (string, int, error) {
	s := curriculumEditNormalizeDigits(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, "-", "/")
	parts := strings.Split(s, "/")
	if len(parts) != 3 {
		return "", 0, errors.New("تاریخ امتحان باید شمسی و به شکل YYYY/MM/DD باشد.")
	}
	nums := make([]int, 3)
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil {
			return "", 0, errors.New("تاریخ امتحان نامعتبر است.")
		}
		nums[i] = n
	}
	y, m, d := nums[0], nums[1], nums[2]
	if y < 1000 || y >= 1600 || m < 1 || m > 12 || d < 1 || d > jalali.MonthLength(y, m) {
		return "", 0, errors.New("تاریخ شمسی امتحان نامعتبر است.")
	}
	jdn, err := jalali.J2D(y, m, d)
	if err != nil {
		return "", 0, errors.New("تاریخ شمسی امتحان نامعتبر است.")
	}
	return fmt.Sprintf("%04d/%02d/%02d", y, m, d), jdn, nil
}

// examNormalizeStoredDate mirrors normalizeExamDate for legacy rows: Jalali
// labels stay Jalali; Gregorian labels (year >= 1600) convert to Jalali.
func examNormalizeStoredDate(raw string) (string, bool) {
	s := curriculumEditNormalizeDigits(strings.TrimSpace(raw))
	if len(s) > 10 {
		s = s[:10]
	}
	s = strings.ReplaceAll(s, "-", "/")
	parts := strings.Split(s, "/")
	if len(parts) != 3 {
		return "", false
	}
	nums := make([]int, 3)
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil {
			return "", false
		}
		nums[i] = n
	}
	y, m, d := nums[0], nums[1], nums[2]
	if m < 1 || m > 12 || d < 1 || d > 31 {
		return "", false
	}
	if y >= 1600 {
		normalized := fmt.Sprintf("%04d-%02d-%02d", y, m, d)
		if _, err := time.Parse("2006-01-02", normalized); err != nil {
			return "", false
		}
		j := jalali.ToJalali(y, m, d)
		return fmt.Sprintf("%04d/%02d/%02d", j.Y, j.M, j.D), true
	}
	if y < 1000 || d > jalali.MonthLength(y, m) {
		return "", false
	}
	return fmt.Sprintf("%04d/%02d/%02d", y, m, d), true
}

func examAddJalaliDays(date string, days int) (string, error) {
	_, jdn, err := examParseJalaliDateStrict(date)
	if err != nil {
		return "", err
	}
	j := jalali.D2J(jdn + days)
	return fmt.Sprintf("%04d/%02d/%02d", j.Y, j.M, j.D), nil
}

func examValidateClock(raw, label string) (string, int, error) {
	s := curriculumEditNormalizeDigits(strings.TrimSpace(raw))
	minutes, err := scheduling.ToMinutes(s)
	if err != nil {
		return "", 0, fmt.Errorf("ساعت %s امتحان نامعتبر است.", label)
	}
	return fmt.Sprintf("%02d:%02d", minutes/60, minutes%60), minutes, nil
}

func examValidateSlot(date, start, end string) (ExamSlot, error) {
	normalizedDate, _, err := examParseJalaliDateStrict(date)
	if err != nil {
		return ExamSlot{}, err
	}
	normalizedStart, startMinutes, err := examValidateClock(start, "شروع")
	if err != nil {
		return ExamSlot{}, err
	}
	normalizedEnd, endMinutes, err := examValidateClock(end, "پایان")
	if err != nil {
		return ExamSlot{}, err
	}
	if endMinutes <= startMinutes {
		return ExamSlot{}, errors.New("ساعت پایان امتحان باید بعد از ساعت شروع باشد.")
	}
	return ExamSlot{Date: normalizedDate, StartTime: normalizedStart, EndTime: normalizedEnd}, nil
}

func examCourseLevel(degreeTitle *string) string {
	if degreeTitle == nil {
		return "UNDERGRADUATE"
	}
	t := *degreeTitle
	if strings.Contains(t, "ارشد") || strings.Contains(t, "دکتری") || strings.Contains(t, "تکمیلی") {
		return "POSTGRADUATE"
	}
	return "UNDERGRADUATE"
}

func examCourseNature(courseType *string) string {
	if courseType == nil {
		return "SPECIALIZED"
	}
	t := strings.ToLower(strings.TrimSpace(*courseType))
	for _, marker := range []string{"عمومی", "general", "omomi", "پایه", "پایه‌ی", "معارف", "زبان"} {
		if strings.Contains(t, marker) {
			return "GENERAL_SHARED"
		}
	}
	return "SPECIALIZED"
}

func examAllowedRange(z *ExamZoning, level, nature string) (string, string) {
	if z == nil {
		return "", ""
	}
	if level == "POSTGRADUATE" {
		return z.GlobalStart, z.GlobalEnd
	}
	if nature == "GENERAL_SHARED" {
		return z.GeneralStart, z.GeneralEnd
	}
	return z.SpecializedStart, z.SpecializedEnd
}

func examValidateZoning(z ExamZoning) (ExamZoning, error) {
	fields := []struct {
		label string
		value *string
	}{
		{"شروع بازهٔ کلی", &z.GlobalStart}, {"پایان بازهٔ کلی", &z.GlobalEnd},
		{"شروع بازهٔ عمومی", &z.GeneralStart}, {"پایان بازهٔ عمومی", &z.GeneralEnd},
		{"شروع بازهٔ تخصصی", &z.SpecializedStart}, {"پایان بازهٔ تخصصی", &z.SpecializedEnd},
	}
	for _, f := range fields {
		normalized, _, err := examParseJalaliDateStrict(*f.value)
		if err != nil {
			return z, fmt.Errorf("%s نامعتبر است.", f.label)
		}
		*f.value = normalized
	}
	if z.GlobalEnd < z.GlobalStart || z.GeneralEnd < z.GeneralStart || z.SpecializedEnd < z.SpecializedStart {
		return z, errors.New("پایان هر بازهٔ امتحان باید بعد از شروع همان بازه باشد.")
	}
	// Upstream chain, kept exactly; the per-range checks above are stricter.
	if !(z.GlobalStart <= z.GeneralStart && z.GeneralStart <= z.SpecializedStart && z.SpecializedStart <= z.GlobalEnd) {
		return z, errors.New("ترتیب زون‌بندی باید چنین باشد: شروع کلی ≤ شروع عمومی ≤ شروع تخصصی ≤ پایان کلی.")
	}
	return z, nil
}

// ExamSplitOption is one overflow split proposal.
type ExamSplitOption struct {
	Shifts           int `json:"shifts"`
	DemandPerShift   int `json:"demandPerShift"`
	CapacityPerShift int `json:"capacityPerShift"`
}

func examSplitOptions(demand, capacity int) []ExamSplitOption {
	out := []ExamSplitOption{}
	if demand <= 0 || capacity <= 0 {
		return out
	}
	for parts := 2; parts <= 4; parts++ {
		per := (demand + parts - 1) / parts
		if per <= capacity {
			out = append(out, ExamSplitOption{Shifts: parts, DemandPerShift: per, CapacityPerShift: capacity})
		}
	}
	return out
}

func examSlotScore(level string, workingClass bool, startTime string) (int, []string) {
	minutes, err := scheduling.ToMinutes(startTime)
	if err != nil || minutes < 13*60 {
		return 0, []string{"شیفت صبح/ظهر"}
	}
	score := 0
	reasons := []string{}
	if level == "POSTGRADUATE" {
		score += 50
		reasons = append(reasons, "شیفت عصر برای تحصیلات تکمیلی")
	}
	if workingClass {
		score += 40
		reasons = append(reasons, "شیفت عصر برای رشتهٔ دارای دانشجوی شاغل")
	}
	if level == "POSTGRADUATE" && workingClass {
		reasons = append(reasons, "کمترین فشار بر دانشجو")
	}
	if len(reasons) == 0 {
		reasons = append(reasons, "شیفت عصر")
	}
	return score, reasons
}

// examConflictKind is the upstream hard/soft same-day classification.
func examConflictKind(a, b ExamSlot) string {
	if a.Date != b.Date {
		return "NONE"
	}
	aStart, e1 := scheduling.ToMinutes(a.StartTime)
	aEnd, e2 := scheduling.ToMinutes(a.EndTime)
	bStart, e3 := scheduling.ToMinutes(b.StartTime)
	bEnd, e4 := scheduling.ToMinutes(b.EndTime)
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil {
		return "NONE"
	}
	if scheduling.Overlaps(aStart, aEnd, bStart, bEnd) {
		return "HARD"
	}
	return "SOFT"
}

func examSlotsOverlap(a, b ExamSlot) bool { return examConflictKind(a, b) == "HARD" }

type examTermInfo struct {
	ID    int64
	Title string
	Code  string
}

func examAssertTerm(ctx context.Context, q curriculumEditQuerier, uniID, termID int64) (*examTermInfo, error) {
	if termID <= 0 {
		return nil, errors.New("نیمسال نامعتبر است.")
	}
	var term examTermInfo
	err := q.QueryRow(ctx, `
		select id, title, coalesce("termCode",'') from academic_terms
		 where id = $1 and "universityId" = $2`, termID, uniID).
		Scan(&term.ID, &term.Title, &term.Code)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("نیمسال یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	if err != nil {
		return nil, err
	}
	return &term, nil
}

func (s *Service) examResolveTerm(ctx context.Context, uniID, termID int64) (*examTermInfo, error) {
	if termID > 0 {
		return examAssertTerm(ctx, s.DB.Pool, uniID, termID)
	}
	var term examTermInfo
	err := s.DB.Pool.QueryRow(ctx, `
		select id, title, coalesce("termCode",'') from academic_terms
		 where "isCurrent" = 1 and "universityId" = $1 order by id desc limit 1`, uniID).
		Scan(&term.ID, &term.Title, &term.Code)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("ترم جاری برای دانشگاه فعال تعریف نشده است.")
	}
	if err != nil {
		return nil, err
	}
	return &term, nil
}

func examLoadZoning(ctx context.Context, q curriculumEditQuerier, uniID, termID int64) (*ExamZoning, error) {
	var z ExamZoning
	var owner *int64
	err := q.QueryRow(ctx, `
		select "termId", "globalStart", "globalEnd", "generalStart", "generalEnd",
		       "specializedStart", "specializedEnd", "universityId"
		  from exam_calendar_configs where "termId" = $1`, termID).Scan(
		&z.TermID, &z.GlobalStart, &z.GlobalEnd, &z.GeneralStart, &z.GeneralEnd,
		&z.SpecializedStart, &z.SpecializedEnd, &owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if owner == nil || *owner != uniID {
		return nil, errors.New("زون‌بندی امتحان این ترم متعلق به دانشگاه فعال نیست.")
	}
	normalized, err := examValidateZoning(z)
	if err != nil {
		return nil, fmt.Errorf("زون‌بندی ذخیره‌شدهٔ امتحان نامعتبر است: %w", err)
	}
	return &normalized, nil
}

// examSyncHallsFromClassrooms is upstream loadHalls' self-heal, made
// tenant-safe and transactional by the caller: active classrooms flagged as
// exam halls are copied into exam_halls once, matched by (university,name).
func examSyncHallsFromClassrooms(ctx context.Context, tx pgx.Tx, uniID int64) error {
	_, err := tx.Exec(ctx, `
		insert into exam_halls (name, "totalCapacity", "buildingName", "universityId")
		select c.name,
		       greatest(coalesce(c."examCapacity", c.capacity, 1), 1),
		       c."buildingName", $1
		  from classrooms c
		 where c."universityId" = $1
		   and coalesce(c."isExamHall",0) = 1
		   and coalesce(c."isActive",1) = 1
		   and not exists (
		     select 1 from exam_halls h
		      where h."universityId" = $1 and h.name = c.name)`, uniID)
	return err
}

func examLoadHalls(ctx context.Context, q curriculumEditQuerier, uniID int64) ([]ExamPlanningHall, int, error) {
	rows, err := q.Query(ctx, `
		select id, name,
		       coalesce("totalCapacity", coalesce("rowsCount",0) * coalesce("colsCount",0), 0),
		       "buildingName"
		  from exam_halls where "universityId" = $1
		 order by coalesce("totalCapacity", coalesce("rowsCount",0) * coalesce("colsCount",0), 0) desc, name, id`, uniID)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	halls := []ExamPlanningHall{}
	total := 0
	for rows.Next() {
		var h ExamPlanningHall
		if err := rows.Scan(&h.ID, &h.Name, &h.Capacity, &h.BuildingName); err != nil {
			return nil, 0, err
		}
		if h.Capacity > 0 {
			total += h.Capacity
		}
		halls = append(halls, h)
	}
	return halls, total, rows.Err()
}

func examLoadOfferings(ctx context.Context, q curriculumEditQuerier, uniID, termID int64, zoning *ExamZoning) ([]ExamPlanningOffering, error) {
	rows, err := q.Query(ctx, `
		select o.id, c.id, c.code, c.title, coalesce(o."groupNumber",1),
		       coalesce(o."enrolledCount",0), c."courseType", d.title,
		       coalesce(m."isWorkingClassMajority", false),
		       c."clusterId", ec."clusterTitle",
		       sc."examDate"::text, sc."startTime"::text, sc."endTime"::text
		  from course_offerings o
		  join courses c on c.id = o."courseId" and c."universityId" = $2
		  left join majors m on m.id = o."targetMajorId" and m."universityId" = $2
		  left join degree_level_configs d on d.id = m."degreeLevelId"
		  left join equivalence_clusters ec on ec.id = c."clusterId" and ec."universityId" = $2
		  left join lateral (
		    select s."examDate", s."startTime", s."endTime"
		      from schedules s
		     where s."offeringId" = o.id and s."scheduleType" = 'EXAM'
		       and s."universityId" = $2
		     order by s.id desc limit 1
		  ) sc on true
		 where o."termId" = $1 and o."universityId" = $2
		 order by c.code, o."groupNumber", o.id`, termID, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ExamPlanningOffering{}
	for rows.Next() {
		var r ExamPlanningOffering
		var examDate, startTime, endTime *string
		if err := rows.Scan(&r.OfferingID, &r.CourseID, &r.Code, &r.Title, &r.GroupNumber,
			&r.EnrolledCount, &r.CourseType, &r.DegreeTitle, &r.WorkingClass,
			&r.ClusterID, &r.ClusterTitle, &examDate, &startTime, &endTime); err != nil {
			return nil, err
		}
		r.Level = examCourseLevel(r.DegreeTitle)
		r.Nature = examCourseNature(r.CourseType)
		r.AllowedStart, r.AllowedEnd = examAllowedRange(zoning, r.Level, r.Nature)
		if examDate != nil && startTime != nil && endTime != nil {
			if date, ok := examNormalizeStoredDate(*examDate); ok {
				start, _, serr := examValidateClock(*startTime, "شروع")
				end, _, eerr := examValidateClock(*endTime, "پایان")
				if serr == nil && eerr == nil {
					r.Slot = &ExamSlot{Date: date, StartTime: start, EndTime: end}
				}
			}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func examBuildRadar(offerings []ExamPlanningOffering, capacity int) []ExamCapacityRadarRow {
	type key struct{ date, start string }
	byKey := map[key]*ExamCapacityRadarRow{}
	for _, offering := range offerings {
		if offering.Slot == nil {
			continue
		}
		k := key{offering.Slot.Date, offering.Slot.StartTime}
		row := byKey[k]
		if row == nil {
			row = &ExamCapacityRadarRow{
				Date: offering.Slot.Date, StartTime: offering.Slot.StartTime,
				EndTime: offering.Slot.EndTime, Capacity: capacity,
			}
			byKey[k] = row
		}
		if offering.Slot.EndTime > row.EndTime {
			row.EndTime = offering.Slot.EndTime
		}
		row.Demand += offering.EnrolledCount
		row.OfferingCount++
	}
	out := []ExamCapacityRadarRow{}
	for _, row := range byKey {
		row.Remaining = row.Capacity - row.Demand
		row.Overflow = row.Demand > row.Capacity
		out = append(out, *row)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Date != out[j].Date {
			return out[i].Date < out[j].Date
		}
		return out[i].StartTime < out[j].StartTime
	})
	return out
}

func examBuildClusters(offerings []ExamPlanningOffering) []ExamPlanningCluster {
	byID := map[int64]*ExamPlanningCluster{}
	courses := map[int64]map[int64]bool{}
	slotSeen := map[int64]map[ExamSlot]bool{}
	for _, offering := range offerings {
		if offering.ClusterID == nil {
			continue
		}
		id := *offering.ClusterID
		cluster := byID[id]
		if cluster == nil {
			title := ""
			if offering.ClusterTitle != nil {
				title = *offering.ClusterTitle
			}
			cluster = &ExamPlanningCluster{
				ClusterID: id, Title: title, OfferingIDs: []int64{}, Slots: []ExamSlot{},
			}
			byID[id] = cluster
			courses[id] = map[int64]bool{}
			slotSeen[id] = map[ExamSlot]bool{}
		}
		cluster.OfferingCount++
		cluster.Demand += offering.EnrolledCount
		cluster.OfferingIDs = append(cluster.OfferingIDs, offering.OfferingID)
		courses[id][offering.CourseID] = true
		if offering.Slot != nil && !slotSeen[id][*offering.Slot] {
			slotSeen[id][*offering.Slot] = true
			cluster.Slots = append(cluster.Slots, *offering.Slot)
		}
	}
	out := []ExamPlanningCluster{}
	for id, cluster := range byID {
		cluster.CourseCount = len(courses[id])
		sort.Slice(cluster.Slots, func(i, j int) bool {
			if cluster.Slots[i].Date != cluster.Slots[j].Date {
				return cluster.Slots[i].Date < cluster.Slots[j].Date
			}
			return cluster.Slots[i].StartTime < cluster.Slots[j].StartTime
		})
		cluster.Homogeneous = len(cluster.Slots) <= 1
		if len(cluster.Slots) == 1 {
			slot := cluster.Slots[0]
			cluster.ScheduledSlot = &slot
		}
		out = append(out, *cluster)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Title != out[j].Title {
			return out[i].Title < out[j].Title
		}
		return out[i].ClusterID < out[j].ClusterID
	})
	return out
}

// GetExamPlanningData returns zoning, halls, every offering, radar and
// clusters.  Hall self-heal runs in a short transaction under a term lock.
func (s *Service) GetExamPlanningData(ctx context.Context, user *session.User, cookie string, termID int64) (*ExamPlanningData, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	term, err := s.examResolveTerm(ctx, uniID, termID)
	if err != nil {
		return nil, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := schedAdvisoryLock(ctx, tx, "exam_halls", term.ID, uniID); err != nil {
		return nil, err
	}
	if _, err := examAssertTerm(ctx, tx, uniID, term.ID); err != nil {
		return nil, err
	}
	if err := examSyncHallsFromClassrooms(ctx, tx, uniID); err != nil {
		return nil, err
	}
	zoning, err := examLoadZoning(ctx, tx, uniID, term.ID)
	if err != nil {
		return nil, err
	}
	halls, totalCapacity, err := examLoadHalls(ctx, tx, uniID)
	if err != nil {
		return nil, err
	}
	offerings, err := examLoadOfferings(ctx, tx, uniID, term.ID, zoning)
	if err != nil {
		return nil, err
	}
	// Fill isGeneralService without leaking a foreign cluster row.
	if len(offerings) > 0 {
		rows, err := tx.Query(ctx, `
			select id, coalesce("isGeneralService",0) from equivalence_clusters
			 where "universityId" = $1`, uniID)
		if err != nil {
			return nil, err
		}
		general := map[int64]bool{}
		for rows.Next() {
			var id int64
			var flag int
			if err := rows.Scan(&id, &flag); err != nil {
				rows.Close()
				return nil, err
			}
			general[id] = flag == 1
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
		clusters := examBuildClusters(offerings)
		for i := range clusters {
			clusters[i].IsGeneralService = general[clusters[i].ClusterID]
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ExamPlanningData{
			TermID: term.ID, TermTitle: term.Title, Zoning: zoning, Halls: halls,
			TotalCapacity: totalCapacity, Offerings: offerings,
			Radar: examBuildRadar(offerings, totalCapacity), Clusters: clusters,
			StandardShifts: examStandardShifts,
		}, nil
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &ExamPlanningData{
		TermID: term.ID, TermTitle: term.Title, Zoning: zoning, Halls: halls,
		TotalCapacity: totalCapacity, Offerings: offerings,
		Radar: []ExamCapacityRadarRow{}, Clusters: []ExamPlanningCluster{},
		StandardShifts: examStandardShifts,
	}, nil
}

// SaveExamZoning validates and stores the three windows atomically.
func (s *Service) SaveExamZoning(ctx context.Context, user *session.User, cookie string, in ExamZoning) (*ExamZoning, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	normalized, err := examValidateZoning(in)
	if err != nil {
		return nil, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := schedAdvisoryLock(ctx, tx, "exam_zone", normalized.TermID, uniID); err != nil {
		return nil, err
	}
	if _, err := examAssertTerm(ctx, tx, uniID, normalized.TermID); err != nil {
		return nil, err
	}
	var existingID int64
	var owner *int64
	err = tx.QueryRow(ctx, `
		select id, "universityId" from exam_calendar_configs where "termId" = $1 for update`,
		normalized.TermID).Scan(&existingID, &owner)
	if err == nil {
		if owner == nil || *owner != uniID {
			return nil, errors.New("زون‌بندی امتحان این ترم متعلق به دانشگاه فعال نیست.")
		}
		_, err = tx.Exec(ctx, `
			update exam_calendar_configs
			   set "globalStart" = $2, "globalEnd" = $3,
			       "generalStart" = $4, "generalEnd" = $5,
			       "specializedStart" = $6, "specializedEnd" = $7,
			       "updatedByUserId" = $8, "updatedAt" = now()
			 where id = $1`, existingID, normalized.GlobalStart, normalized.GlobalEnd,
			normalized.GeneralStart, normalized.GeneralEnd,
			normalized.SpecializedStart, normalized.SpecializedEnd, user.ID)
	} else if errors.Is(err, pgx.ErrNoRows) {
		_, err = tx.Exec(ctx, `
			insert into exam_calendar_configs (
			  "termId", "globalStart", "globalEnd", "generalStart", "generalEnd",
			  "specializedStart", "specializedEnd", "universityId", "updatedByUserId")
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
			normalized.TermID, normalized.GlobalStart, normalized.GlobalEnd,
			normalized.GeneralStart, normalized.GeneralEnd,
			normalized.SpecializedStart, normalized.SpecializedEnd, uniID, user.ID)
	}
	if err != nil {
		return nil, err
	}
	actorID := user.ID
	schedAuditTx(ctx, tx, &actorID, "EXAM_ZONING_UPDATED", "academic_term", normalized.TermID, normalized)
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &normalized, nil
}

// ExamSlotSuggestion is one capacity-feasible standard shift.
type ExamSlotSuggestion struct {
	ExamSlot
	Score     int      `json:"score"`
	Reasons   []string `json:"reasons"`
	Booked    int      `json:"booked"`
	Demand    int      `json:"demand"`
	Capacity  int      `json:"capacity"`
	Remaining int      `json:"remaining"`
}

func examBookedOthers(offerings []ExamPlanningOffering, targets map[int64]bool, slot ExamSlot) int {
	booked := 0
	for _, offering := range offerings {
		if targets[offering.OfferingID] || offering.Slot == nil {
			continue
		}
		if examSlotsOverlap(*offering.Slot, slot) {
			booked += offering.EnrolledCount
		}
	}
	return booked
}

// GetExamSlotSuggestions returns at most four standard shifts in the
// offering's zoning window.  The offering's own current reservation is
// excluded from booked demand.
func (s *Service) GetExamSlotSuggestions(ctx context.Context, user *session.User, cookie string, termID, offeringID int64) ([]ExamSlotSuggestion, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	term, err := s.examResolveTerm(ctx, uniID, termID)
	if err != nil {
		return nil, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := schedAdvisoryLock(ctx, tx, "exam_halls", term.ID, uniID); err != nil {
		return nil, err
	}
	if err := examSyncHallsFromClassrooms(ctx, tx, uniID); err != nil {
		return nil, err
	}
	zoning, err := examLoadZoning(ctx, tx, uniID, term.ID)
	if err != nil {
		return nil, err
	}
	if zoning == nil {
		return nil, errors.New("ابتدا زون‌بندی تقویم امتحانات این ترم را ثبت کنید.")
	}
	_, capacity, err := examLoadHalls(ctx, tx, uniID)
	if err != nil {
		return nil, err
	}
	offerings, err := examLoadOfferings(ctx, tx, uniID, term.ID, zoning)
	if err != nil {
		return nil, err
	}
	var target *ExamPlanningOffering
	for i := range offerings {
		if offerings[i].OfferingID == offeringID {
			target = &offerings[i]
			break
		}
	}
	if target == nil {
		return nil, errors.New("ارائهٔ درس در این ترم/دانشگاه یافت نشد.")
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	suggestions := []ExamSlotSuggestion{}
	date := target.AllowedStart
	for day := 0; day < 120 && date <= target.AllowedEnd; day++ {
		for _, shift := range examStandardShifts {
			slot := ExamSlot{Date: date, StartTime: shift.StartTime, EndTime: shift.EndTime}
			booked := examBookedOthers(offerings, map[int64]bool{target.OfferingID: true}, slot)
			if booked+target.EnrolledCount > capacity {
				continue
			}
			score, reasons := examSlotScore(target.Level, target.WorkingClass, shift.StartTime)
			suggestions = append(suggestions, ExamSlotSuggestion{
				ExamSlot: slot, Score: score, Reasons: reasons, Booked: booked,
				Demand: target.EnrolledCount, Capacity: capacity,
				Remaining: capacity - booked - target.EnrolledCount,
			})
		}
		next, err := examAddJalaliDays(date, 1)
		if err != nil {
			break
		}
		date = next
	}
	sort.Slice(suggestions, func(i, j int) bool {
		if suggestions[i].Score != suggestions[j].Score {
			return suggestions[i].Score > suggestions[j].Score
		}
		if suggestions[i].Date != suggestions[j].Date {
			return suggestions[i].Date < suggestions[j].Date
		}
		return suggestions[i].StartTime < suggestions[j].StartTime
	})
	if len(suggestions) > 4 {
		suggestions = suggestions[:4]
	}
	return suggestions, nil
}

// ExamScheduleInput schedules one offering or one equivalence cluster.
type ExamScheduleInput struct {
	TermID     int64  `json:"termId"`
	OfferingID int64  `json:"offeringId"`
	ClusterID  int64  `json:"clusterId"`
	Date       string `json:"date"`
	StartTime  string `json:"startTime"`
	EndTime    string `json:"endTime"`
}

// ExamScheduleResult is structured even on overflow so splitOptions are not
// lost by the generic error envelope.
type ExamScheduleResult struct {
	OK           bool              `json:"ok"`
	Status       string            `json:"status"`
	Message      string            `json:"message"`
	Slot         ExamSlot          `json:"slot"`
	OfferingIDs  []int64           `json:"offeringIds"`
	Demand       int               `json:"demand"`
	BookedOthers int               `json:"bookedOthers"`
	Capacity     int               `json:"capacity"`
	Remaining    int               `json:"remaining"`
	SplitOptions []ExamSplitOption `json:"splitOptions"`
}

func examUpsertSession(ctx context.Context, tx pgx.Tx, uniID, termID int64, slot ExamSlot) (int64, error) {
	var id int64
	var owner *int64
	err := tx.QueryRow(ctx, `
		select id, "universityId" from exam_sessions
		 where "termId" = $1 and "examDate" = $2 and "startTime" = $3
		 for update`, termID, slot.Date, slot.StartTime).Scan(&id, &owner)
	if err == nil {
		if owner != nil && *owner != uniID {
			return 0, errors.New("سشن امتحان موجود متعلق به دانشگاه دیگری است.")
		}
		_, err = tx.Exec(ctx, `
			update exam_sessions set "endTime" = $2, "universityId" = $3 where id = $1`,
			id, slot.EndTime, uniID)
		return id, err
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	err = tx.QueryRow(ctx, `
		insert into exam_sessions ("termId", "examDate", "startTime", "endTime", "universityId")
		values ($1,$2,$3,$4,$5) returning id`,
		termID, slot.Date, slot.StartTime, slot.EndTime, uniID).Scan(&id)
	return id, err
}

func examWriteOfferingSlot(ctx context.Context, tx pgx.Tx, uniID int64, offering ExamPlanningOffering, slot ExamSlot) error {
	scheduleDate := strings.ReplaceAll(slot.Date, "/", "-")
	rows, err := tx.Query(ctx, `
		select id from schedules
		 where "offeringId" = $1 and "scheduleType" = 'EXAM'
		 order by id desc for update`, offering.OfferingID)
	if err != nil {
		return err
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	if len(ids) == 0 {
		if _, err := tx.Exec(ctx, `
			insert into schedules ("offeringId", "scheduleType", "examDate", "startTime", "endTime", "universityId")
			values ($1,'EXAM',$2::date,$3::time,$4::time,$5)`,
			offering.OfferingID, scheduleDate, slot.StartTime, slot.EndTime, uniID); err != nil {
			return err
		}
	} else {
		if _, err := tx.Exec(ctx, `
			update schedules
			   set "examDate" = $2::date, "startTime" = $3::time,
			       "endTime" = $4::time, "universityId" = $5
			 where id = $1`, ids[0], scheduleDate, slot.StartTime, slot.EndTime, uniID); err != nil {
			return err
		}
		if len(ids) > 1 {
			if _, err := tx.Exec(ctx, `delete from schedules where id = any($1::bigint[])`, ids[1:]); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(ctx, `
		delete from course_exam_sessions where "courseOfferingId" = $1`, offering.OfferingID); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		insert into course_exam_sessions ("courseOfferingId", "totalExpectedSheets", "universityId")
		values ($1,$2,$3)`, offering.OfferingID, offering.EnrolledCount, uniID)
	return err
}

func (s *Service) scheduleExamTargets(ctx context.Context, user *session.User, cookie string, in ExamScheduleInput, cluster bool) (*ExamScheduleResult, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	slot, err := examValidateSlot(in.Date, in.StartTime, in.EndTime)
	if err != nil {
		return nil, err
	}
	if cluster && in.ClusterID <= 0 {
		return nil, errors.New("خوشهٔ هم‌ارز نامعتبر است.")
	}
	if !cluster && in.OfferingID <= 0 {
		return nil, errors.New("ارائهٔ درس نامعتبر است.")
	}
	term, err := s.examResolveTerm(ctx, uniID, in.TermID)
	if err != nil {
		return nil, err
	}

	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// One lock per term: capacity is a term-wide resource, so locking only
	// the target offering would still race two different offerings.
	if err := schedAdvisoryLock(ctx, tx, "exam_capacity", term.ID, uniID); err != nil {
		return nil, err
	}
	if _, err := examAssertTerm(ctx, tx, uniID, term.ID); err != nil {
		return nil, err
	}
	if err := examSyncHallsFromClassrooms(ctx, tx, uniID); err != nil {
		return nil, err
	}
	zoning, err := examLoadZoning(ctx, tx, uniID, term.ID)
	if err != nil {
		return nil, err
	}
	_, capacity, err := examLoadHalls(ctx, tx, uniID)
	if err != nil {
		return nil, err
	}
	offerings, err := examLoadOfferings(ctx, tx, uniID, term.ID, zoning)
	if err != nil {
		return nil, err
	}

	targets := []ExamPlanningOffering{}
	targetSet := map[int64]bool{}
	if cluster {
		var clusterExists bool
		if err := tx.QueryRow(ctx, `
			select exists(select 1 from equivalence_clusters where id = $1 and "universityId" = $2)`,
			in.ClusterID, uniID).Scan(&clusterExists); err != nil {
			return nil, err
		}
		if !clusterExists {
			return nil, errors.New("خوشهٔ هم‌ارز یافت نشد یا متعلق به دانشگاه دیگری است.")
		}
		for _, offering := range offerings {
			if offering.ClusterID != nil && *offering.ClusterID == in.ClusterID {
				targets = append(targets, offering)
				targetSet[offering.OfferingID] = true
			}
		}
		if len(targets) == 0 {
			return nil, errors.New("در این ترم ارائه‌ای برای خوشهٔ انتخابی وجود ندارد.")
		}
		// Upstream deliberately does not zoning-check a unified cluster;
		// capacity remains a hard gate.
	} else {
		if zoning == nil {
			return nil, errors.New("ابتدا زون‌بندی تقویم امتحانات این ترم را ثبت کنید.")
		}
		for _, offering := range offerings {
			if offering.OfferingID == in.OfferingID {
				targets = append(targets, offering)
				targetSet[offering.OfferingID] = true
				break
			}
		}
		if len(targets) == 0 {
			return nil, errors.New("ارائهٔ درس در این ترم/دانشگاه یافت نشد.")
		}
		target := targets[0]
		if slot.Date < target.AllowedStart || slot.Date > target.AllowedEnd {
			return nil, fmt.Errorf("تاریخ امتحان این درس باید در بازهٔ مجاز %s تا %s باشد.",
				target.AllowedStart, target.AllowedEnd)
		}
	}

	demand := 0
	offeringIDs := make([]int64, 0, len(targets))
	for _, target := range targets {
		demand += target.EnrolledCount
		offeringIDs = append(offeringIDs, target.OfferingID)
	}
	bookedOthers := examBookedOthers(offerings, targetSet, slot)
	result := &ExamScheduleResult{
		Status: "SCHEDULED", Slot: slot, OfferingIDs: offeringIDs,
		Demand: demand, BookedOthers: bookedOthers, Capacity: capacity,
		Remaining: capacity - bookedOthers - demand, SplitOptions: []ExamSplitOption{},
	}
	if bookedOthers+demand > capacity {
		result.OK = false
		result.Status = "OVERFLOW"
		result.SplitOptions = examSplitOptions(demand, capacity-bookedOthers)
		result.Message = fmt.Sprintf("ظرفیت سالن‌های امتحان برای این شیفت کافی نیست: تقاضا %d، رزرو دیگران %d، ظرفیت %d.",
			demand, bookedOthers, capacity)
		return result, nil
	}

	if _, err := examUpsertSession(ctx, tx, uniID, term.ID, slot); err != nil {
		return nil, err
	}
	for _, target := range targets {
		if err := examWriteOfferingSlot(ctx, tx, uniID, target, slot); err != nil {
			return nil, err
		}
	}
	actorID := user.ID
	action := "EXAM_SLOT_SCHEDULED"
	if cluster {
		action = "EXAM_CLUSTER_UNIFIED"
	}
	schedAuditTx(ctx, tx, &actorID, action, "academic_term", term.ID, map[string]any{
		"slot": slot, "offeringIds": offeringIDs, "clusterId": in.ClusterID,
		"demand": demand, "bookedOthers": bookedOthers, "capacity": capacity,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	result.OK = true
	if cluster {
		result.Message = fmt.Sprintf("امتحان تجمیعی خوشه برای %d ارائه در %s ساعت %s ثبت شد.", len(targets), slot.Date, slot.StartTime)
	} else {
		result.Message = fmt.Sprintf("امتحان درس در %s ساعت %s ثبت شد.", slot.Date, slot.StartTime)
	}
	return result, nil
}

// ScheduleExamOffering reserves one offering after zoning + capacity gates.
func (s *Service) ScheduleExamOffering(ctx context.Context, user *session.User, cookie string, in ExamScheduleInput) (*ExamScheduleResult, error) {
	return s.scheduleExamTargets(ctx, user, cookie, in, false)
}

// ScheduleExamCluster unifies every offering of an equivalence cluster.
func (s *Service) ScheduleExamCluster(ctx context.Context, user *session.User, cookie string, in ExamScheduleInput) (*ExamScheduleResult, error) {
	return s.scheduleExamTargets(ctx, user, cookie, in, true)
}

// ─────────────────────────── room grants ───────────────────────────

// SchedulingRoomGrant is one (term, classroom, shift) grant.
type SchedulingRoomGrant struct {
	ID                int64   `json:"id"`
	TermID            int64   `json:"termId"`
	ClassroomID       int64   `json:"classroomId"`
	ClassroomName     string  `json:"classroomName"`
	Shift             string  `json:"shift"`
	OwnerDepartmentID int64   `json:"ownerDepartmentId"`
	OwnerName         string  `json:"ownerName"`
	Status            string  `json:"status"`
	ReleasedAt        *string `json:"releasedAt"`
}

// SchedulingRoomGrantsData is the light room-grant payload.
type SchedulingRoomGrantsData struct {
	TermID           int64                 `json:"termId"`
	Grants           []SchedulingRoomGrant `json:"grants"`
	AllocatedRoomIDs []int64               `json:"allocatedRoomIds"`
	IsDept           bool                  `json:"isDept"`
	CanEdit          bool                  `json:"canEdit"`
}

// SchedulingRoomGrantInput is used by upsert/release/borrow.  Upsert accepts
// one Shift or several Shifts; both shifts are written atomically.
type SchedulingRoomGrantInput struct {
	TermID       int64    `json:"termId"`
	ClassroomID  int64    `json:"classroomId"`
	DepartmentID int64    `json:"departmentId"`
	Shift        string   `json:"shift"`
	Shifts       []string `json:"shifts"`
}

func schedulingNormalizeShifts(in SchedulingRoomGrantInput) ([]string, error) {
	raw := append([]string{}, in.Shifts...)
	if strings.TrimSpace(in.Shift) != "" {
		raw = append(raw, in.Shift)
	}
	seen := map[string]bool{}
	out := []string{}
	for _, shift := range raw {
		shift = strings.ToUpper(strings.TrimSpace(shift))
		if shift != "MORNING" && shift != "EVENING" {
			return nil, fmt.Errorf("شیفت «%s» نامعتبر است.", shift)
		}
		if !seen[shift] {
			seen[shift] = true
			out = append(out, shift)
		}
	}
	if len(out) == 0 {
		return nil, errors.New("حداقل یک شیفت (صبح/عصر) انتخاب کنید.")
	}
	sort.Strings(out)
	return out, nil
}

func schedulingAssertRoomAndDept(ctx context.Context, q curriculumEditQuerier, uniID, classroomID, departmentID int64) error {
	var roomOK, deptOK bool
	if err := q.QueryRow(ctx, `
		select
		  exists(select 1 from classrooms where id = $1 and "universityId" = $3),
		  exists(select 1 from departments where id = $2 and "universityId" = $3)`,
		classroomID, departmentID, uniID).Scan(&roomOK, &deptOK); err != nil {
		return err
	}
	if !roomOK {
		return errors.New("سالن یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	if !deptOK {
		return errors.New("گروه آموزشی یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	return nil
}

func (s *Service) listSchedulingRoomGrants(ctx context.Context, q curriculumEditQuerier, uniID, termID int64, deptIDs []int64, scoped bool) ([]SchedulingRoomGrant, []int64, error) {
	rows, err := q.Query(ctx, `
		select g.id, g."termId", g."classroomId", c.name, g.shift,
		       g."ownerDepartmentId", d.name, coalesce(g.status,'ALLOCATED'),
		       to_char(g."releasedAt", 'YYYY-MM-DD"T"HH24:MI:SS')
		  from scheduling_room_grants g
		  join classrooms c on c.id = g."classroomId" and c."universityId" = $2
		  join departments d on d.id = g."ownerDepartmentId" and d."universityId" = $2
		 where g."termId" = $1 and (g."universityId" = $2 or g."universityId" is null)
		 order by c.name, g.shift, g.id`, termID, uniID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	allowed := deptSet(deptIDs)
	grants := []SchedulingRoomGrant{}
	allocatedSeen := map[int64]bool{}
	allocated := []int64{}
	for rows.Next() {
		var g SchedulingRoomGrant
		if err := rows.Scan(&g.ID, &g.TermID, &g.ClassroomID, &g.ClassroomName, &g.Shift,
			&g.OwnerDepartmentID, &g.OwnerName, &g.Status, &g.ReleasedAt); err != nil {
			return nil, nil, err
		}
		if scoped && !allowed[g.OwnerDepartmentID] {
			continue
		}
		grants = append(grants, g)
		if g.Status == "ALLOCATED" && !allocatedSeen[g.ClassroomID] {
			allocatedSeen[g.ClassroomID] = true
			allocated = append(allocated, g.ClassroomID)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	sort.Slice(allocated, func(i, j int) bool { return allocated[i] < allocated[j] })
	return grants, allocated, nil
}

// GetSchedulingRoomGrants returns grants; a pure dept head only sees grants
// owned by their departments.
func (s *Service) GetSchedulingRoomGrants(ctx context.Context, user *session.User, cookie string, termID int64) (*SchedulingRoomGrantsData, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingViewerRoles)
	if err != nil {
		return nil, err
	}
	term, err := s.examResolveTerm(ctx, uniID, termID)
	if err != nil {
		return nil, err
	}
	isDept, deptIDs := s.DeptHeadScope(ctx, user)
	grants, allocated, err := s.listSchedulingRoomGrants(ctx, s.DB.Pool, uniID, term.ID, deptIDs, isDept)
	if err != nil {
		return nil, err
	}
	return &SchedulingRoomGrantsData{
		TermID: term.ID, Grants: grants, AllocatedRoomIDs: allocated,
		IsDept: isDept, CanEdit: hasRole(user, examSchedulingEditorRoles...),
	}, nil
}

// UpsertSchedulingRoomGrant assigns one or both shifts atomically.
func (s *Service) UpsertSchedulingRoomGrant(ctx context.Context, user *session.User, cookie string, in SchedulingRoomGrantInput) (*SchedulingRoomGrantsData, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	shifts, err := schedulingNormalizeShifts(in)
	if err != nil {
		return nil, err
	}
	term, err := s.examResolveTerm(ctx, uniID, in.TermID)
	if err != nil {
		return nil, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := schedAdvisoryLock(ctx, tx, "sched_pool", term.ID, in.ClassroomID); err != nil {
		return nil, err
	}
	if _, err := examAssertTerm(ctx, tx, uniID, term.ID); err != nil {
		return nil, err
	}
	if err := schedulingAssertRoomAndDept(ctx, tx, uniID, in.ClassroomID, in.DepartmentID); err != nil {
		return nil, err
	}
	for _, shift := range shifts {
		if _, err := tx.Exec(ctx, `
			insert into scheduling_room_grants (
			  "termId", "classroomId", shift, "ownerDepartmentId", status,
			  "releasedAt", "releasedByStaffId", "universityId")
			values ($1,$2,$3,$4,'ALLOCATED',null,null,$5)
			on conflict ("termId", "classroomId", shift) do update
			   set "ownerDepartmentId" = excluded."ownerDepartmentId",
			       status = 'ALLOCATED', "releasedAt" = null,
			       "releasedByStaffId" = null, "universityId" = excluded."universityId"`,
			term.ID, in.ClassroomID, shift, in.DepartmentID, uniID); err != nil {
			return nil, err
		}
	}
	actorID := user.ID
	schedAuditTx(ctx, tx, &actorID, "SCHEDULING_ROOM_GRANT_UPSERTED", "academic_term", term.ID, map[string]any{
		"classroomId": in.ClassroomID, "departmentId": in.DepartmentID, "shifts": shifts,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return s.GetSchedulingRoomGrants(ctx, user, cookie, term.ID)
}

func (s *Service) mutateSchedulingRoomGrant(ctx context.Context, user *session.User, cookie string, in SchedulingRoomGrantInput, borrow bool) (*SchedulingRoomGrantsData, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	shifts, err := schedulingNormalizeShifts(in)
	if err != nil {
		return nil, err
	}
	if len(shifts) != 1 {
		return nil, errors.New("برای آزادسازی/قرض‌گیری دقیقاً یک شیفت انتخاب کنید.")
	}
	shift := shifts[0]
	term, err := s.examResolveTerm(ctx, uniID, in.TermID)
	if err != nil {
		return nil, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := schedAdvisoryLock(ctx, tx, "sched_pool", term.ID, in.ClassroomID); err != nil {
		return nil, err
	}
	if _, err := examAssertTerm(ctx, tx, uniID, term.ID); err != nil {
		return nil, err
	}
	if err := schedulingAssertRoomAndDept(ctx, tx, uniID, in.ClassroomID, in.DepartmentID); err != nil {
		return nil, err
	}
	var grantID, ownerID int64
	var status string
	err = tx.QueryRow(ctx, `
		select g.id, g."ownerDepartmentId", coalesce(g.status,'ALLOCATED')
		  from scheduling_room_grants g
		  join classrooms c on c.id = g."classroomId" and c."universityId" = $4
		  join departments d on d.id = g."ownerDepartmentId" and d."universityId" = $4
		 where g."termId" = $1 and g."classroomId" = $2 and g.shift = $3
		   and (g."universityId" = $4 or g."universityId" is null)
		 for update of g`, term.ID, in.ClassroomID, shift, uniID).
		Scan(&grantID, &ownerID, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("گرنت این سالن/شیفت یافت نشد.")
	}
	if err != nil {
		return nil, err
	}
	actorID := user.ID
	if borrow {
		if status != "RELEASED" {
			return nil, errors.New("فقط شیفت آزادشده قابل واگذاری/قرض‌گیری است.")
		}
		// Upstream preserves releasedAt/releasedByStaffId on borrow.
		if _, err := tx.Exec(ctx, `
			update scheduling_room_grants
			   set "ownerDepartmentId" = $2, status = 'ALLOCATED', "universityId" = $3
			 where id = $1`, grantID, in.DepartmentID, uniID); err != nil {
			return nil, err
		}
		schedAuditTx(ctx, tx, &actorID, "SCHEDULING_SHIFT_BORROWED", "academic_term", term.ID, map[string]any{
			"classroomId": in.ClassroomID, "shift": shift,
			"fromDepartmentId": ownerID, "toDepartmentId": in.DepartmentID,
		})
	} else {
		if ownerID != in.DepartmentID {
			return nil, errors.New("فقط گروه مالک فعلی می‌تواند این شیفت را آزاد کند.")
		}
		if status != "RELEASED" {
			staffID := schedResolveStaffID(ctx, tx, &actorID)
			if _, err := tx.Exec(ctx, `
				update scheduling_room_grants
				   set status = 'RELEASED', "releasedAt" = now(),
				       "releasedByStaffId" = $2, "universityId" = $3
				 where id = $1`, grantID, staffID, uniID); err != nil {
				return nil, err
			}
		}
		schedAuditTx(ctx, tx, &actorID, "SCHEDULING_SHIFT_RELEASED", "academic_term", term.ID, map[string]any{
			"classroomId": in.ClassroomID, "shift": shift, "departmentId": in.DepartmentID,
		})
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return s.GetSchedulingRoomGrants(ctx, user, cookie, term.ID)
}

// ReleaseSchedulingRoomShift releases an allocated shift to the pool.
func (s *Service) ReleaseSchedulingRoomShift(ctx context.Context, user *session.User, cookie string, in SchedulingRoomGrantInput) (*SchedulingRoomGrantsData, error) {
	return s.mutateSchedulingRoomGrant(ctx, user, cookie, in, false)
}

// BorrowSchedulingRoomShift assigns a released shift to a department.
func (s *Service) BorrowSchedulingRoomShift(ctx context.Context, user *session.User, cookie string, in SchedulingRoomGrantInput) (*SchedulingRoomGrantsData, error) {
	return s.mutateSchedulingRoomGrant(ctx, user, cookie, in, true)
}

// SchedulingCopyRoomGrantsResult reports a previous-term copy.
type SchedulingCopyRoomGrantsResult struct {
	TermID         int64  `json:"termId"`
	PreviousTermID *int64 `json:"previousTermId"`
	Copied         int    `json:"copied"`
	Message        string `json:"message"`
}

// CopySchedulingRoomGrantsFromPreviousTerm copies missing grants from the
// nearest lower-id term of the same university; existing grants win.
func (s *Service) CopySchedulingRoomGrantsFromPreviousTerm(ctx context.Context, user *session.User, cookie string, termID int64) (*SchedulingCopyRoomGrantsResult, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	term, err := s.examResolveTerm(ctx, uniID, termID)
	if err != nil {
		return nil, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := schedAdvisoryLock(ctx, tx, "sched_pool", term.ID, 0); err != nil {
		return nil, err
	}
	if _, err := examAssertTerm(ctx, tx, uniID, term.ID); err != nil {
		return nil, err
	}
	var previousID int64
	err = tx.QueryRow(ctx, `
		select id from academic_terms
		 where id < $1 and "universityId" = $2 order by id desc limit 1`, term.ID, uniID).Scan(&previousID)
	if errors.Is(err, pgx.ErrNoRows) {
		return &SchedulingCopyRoomGrantsResult{
			TermID: term.ID, Copied: 0,
			Message: "ترم قبلی در این دانشگاه وجود ندارد؛ چیزی کپی نشد.",
		}, nil
	}
	if err != nil {
		return nil, err
	}
	tag, err := tx.Exec(ctx, `
		insert into scheduling_room_grants (
		  "termId", "classroomId", shift, "ownerDepartmentId", status,
		  "releasedAt", "releasedByStaffId", "universityId")
		select $1, g."classroomId", g.shift, g."ownerDepartmentId", 'ALLOCATED',
		       null, null, $3
		  from scheduling_room_grants g
		  join classrooms c on c.id = g."classroomId" and c."universityId" = $3
		  join departments d on d.id = g."ownerDepartmentId" and d."universityId" = $3
		 where g."termId" = $2 and (g."universityId" = $3 or g."universityId" is null)
		on conflict ("termId", "classroomId", shift) do nothing`,
		term.ID, previousID, uniID)
	if err != nil {
		return nil, err
	}
	copied := int(tag.RowsAffected())
	actorID := user.ID
	schedAuditTx(ctx, tx, &actorID, "SCHEDULING_ROOM_GRANTS_COPIED", "academic_term", term.ID, map[string]any{
		"previousTermId": previousID, "copied": copied,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &SchedulingCopyRoomGrantsResult{
		TermID: term.ID, PreviousTermID: &previousID, Copied: copied,
		Message: fmt.Sprintf("%d گرنت اتاق از ترم قبل کپی شد.", copied),
	}, nil
}

// ─────────────────────────── scheduling tabs data ───────────────────────────

// SchedulingTabsTermCalendar is the complete term-calendar view.  Dates are
// stored Gregorian timestamps; Jalali labels are derived, never invented.
type SchedulingTabsTermCalendar struct {
	ID             int64   `json:"id"`
	Title          string  `json:"title"`
	Code           string  `json:"code"`
	StartDate      *string `json:"startDate"`
	EndDate        *string `json:"endDate"`
	ClassStartDate *string `json:"classStartDate"`
	ClassEndDate   *string `json:"classEndDate"`
	ExamStartDate  *string `json:"examStartDate"`
	ExamEndDate    *string `json:"examEndDate"`
	StartJalali    *string `json:"startJalali"`
	EndJalali      *string `json:"endJalali"`
	ClassStartJal  *string `json:"classStartJalali"`
	ClassEndJal    *string `json:"classEndJalali"`
	ExamStartJal   *string `json:"examStartJalali"`
	ExamEndJal     *string `json:"examEndJalali"`
	WeeksCount     *int    `json:"weeksCount"`
}

// SchedulingTabsFaculty includes active-student population.
type SchedulingTabsFaculty struct {
	ID             int64   `json:"id"`
	Name           string  `json:"name"`
	Code           *string `json:"code"`
	ActiveStudents int     `json:"activeStudents"`
}

// SchedulingTabsDepartment is a department option with faculty/code.
type SchedulingTabsDepartment struct {
	ID          int64   `json:"id"`
	Name        string  `json:"name"`
	Code        *string `json:"code"`
	FacultyID   *int64  `json:"facultyId"`
	FacultyName *string `json:"facultyName"`
	IsActive    bool    `json:"isActive"`
}

// SchedulingTabsClassroom is the enriched room card.
type SchedulingTabsClassroom struct {
	ID              int64   `json:"id"`
	Name            string  `json:"name"`
	Code            *string `json:"code"`
	Capacity        int     `json:"capacity"`
	BuildingName    *string `json:"buildingName"`
	Floor           *string `json:"floor"`
	RoomType        *string `json:"roomType"`
	FacultyID       *int64  `json:"facultyId"`
	FacultyName     *string `json:"facultyName"`
	DepartmentID    *int64  `json:"departmentId"`
	DepartmentName  *string `json:"departmentName"`
	IsActive        bool    `json:"isActive"`
	FacultyStudents int     `json:"facultyStudents"`
}

// SchedulingTabsProfessor is the weekly-matrix professor option.  There is
// no per-professor max-units column upstream or here; DefaultMaxUnits is the
// explicit known default (16), not fabricated personal data.
type SchedulingTabsProfessor struct {
	ID              int64   `json:"id"`
	Name            string  `json:"name"`
	StaffCode       *string `json:"staffCode"`
	AcademicRank    *string `json:"academicRank"`
	DepartmentID    *int64  `json:"departmentId"`
	DepartmentName  *string `json:"departmentName"`
	FacultyID       *int64  `json:"facultyId"`
	EmploymentType  *string `json:"employmentType"`
	CooperationType *string `json:"cooperationType"`
	DefaultMaxUnits int     `json:"defaultMaxUnits"`
}

// SchedulingTabsOffering is an approved weekly offering enriched for matrix.
type SchedulingTabsOffering struct {
	OfferingID        int64   `json:"offeringId"`
	CourseID          int64   `json:"courseId"`
	Code              string  `json:"code"`
	Title             string  `json:"title"`
	Units             float64 `json:"units"`
	GroupNumber       int     `json:"groupNumber"`
	ProfessorID       *int64  `json:"professorId"`
	ProfessorName     string  `json:"professorName"`
	Capacity          int     `json:"capacity"`
	EnrolledCount     int     `json:"enrolledCount"`
	DayOfWeek         *int    `json:"dayOfWeek"`
	StartTime         string  `json:"startTime"`
	EndTime           string  `json:"endTime"`
	RoomID            *int64  `json:"roomId"`
	RoomName          string  `json:"roomName"`
	BuildingName      string  `json:"buildingName"`
	ProgramID         *int64  `json:"programId"`
	ProgramTitle      string  `json:"programTitle"`
	ProgramIDs        []int64 `json:"programIds"`
	CohortTitle       string  `json:"cohortTitle"`
	CohortMerged      bool    `json:"cohortMerged"`
	WeekType          string  `json:"weekType"`
	OwnerDepartmentID *int64  `json:"ownerDepartmentId"`
	CourseDeptID      *int64  `json:"courseDeptId"`
}

// SchedulingTabsAvailability is one declared availability window.
type SchedulingTabsAvailability struct {
	StaffID   int64  `json:"staffId"`
	TermID    *int64 `json:"termId"`
	DayOfWeek int    `json:"dayOfWeek"`
	StartTime string `json:"startTime"`
	EndTime   string `json:"endTime"`
	Status    string `json:"status"`
}

// SchedulingTabsProgram is a model-preview program filter option.
type SchedulingTabsProgram struct {
	ID           int64   `json:"id"`
	Name         string  `json:"name"`
	Code         *string `json:"code"`
	DepartmentID *int64  `json:"departmentId"`
	FacultyID    *int64  `json:"facultyId"`
	DegreeTitle  *string `json:"degreeTitle"`
}

// SchedulingTabsCapabilities tells the UI what to enable; backend rechecks.
type SchedulingTabsCapabilities struct {
	IsDept              bool `json:"isDept"`
	CanEditRoomGrants   bool `json:"canEditRoomGrants"`
	CanPreviewModels    bool `json:"canPreviewModels"`
	CanApplyModels      bool `json:"canApplyModels"`
	CanApplyCompact     bool `json:"canApplyCompact"`
	CanGenerateSessions bool `json:"canGenerateSessions"`
	CanEditTermCalendar bool `json:"canEditTermCalendar"`
}

// SchedulingTabsData is the complete payload for the three missing tabs and
// schedule-model controls.
type SchedulingTabsData struct {
	TermID            int64                        `json:"termId"`
	TermCalendar      SchedulingTabsTermCalendar   `json:"termCalendar"`
	Faculties         []SchedulingTabsFaculty      `json:"faculties"`
	Departments       []SchedulingTabsDepartment   `json:"departments"`
	Classrooms        []SchedulingTabsClassroom    `json:"classrooms"`
	Professors        []SchedulingTabsProfessor    `json:"professors"`
	ApprovedOfferings []SchedulingTabsOffering     `json:"approvedOfferings"`
	Availabilities    []SchedulingTabsAvailability `json:"availabilities"`
	Programs          []SchedulingTabsProgram      `json:"programs"`
	RoomGrants        []SchedulingRoomGrant        `json:"roomGrants"`
	AllocatedRoomIDs  []int64                      `json:"allocatedRoomIds"`
	TimeSlots         []timeslots.Slot             `json:"timeSlots"`
	Capabilities      SchedulingTabsCapabilities   `json:"capabilities"`
}

func schedulingTabsJalali(date *string) *string {
	if date == nil || len(*date) < 10 {
		return nil
	}
	t, err := time.Parse("2006-01-02", (*date)[:10])
	if err != nil {
		return nil
	}
	j := jalali.ToJalali(t.Year(), int(t.Month()), t.Day())
	s := fmt.Sprintf("%04d/%02d/%02d", j.Y, j.M, j.D)
	return &s
}

// GetSchedulingTabsData returns tenant-strict, dept-scoped tab data.  Unlike
// the older workspace, a pure dept head's rows are filtered in SQL/Go here,
// not merely hidden by the frontend.
func (s *Service) GetSchedulingTabsData(ctx context.Context, user *session.User, cookie string, termID int64) (*SchedulingTabsData, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingViewerRoles)
	if err != nil {
		return nil, err
	}
	term, err := s.examResolveTerm(ctx, uniID, termID)
	if err != nil {
		return nil, err
	}
	isDept, deptIDs := s.DeptHeadScope(ctx, user)
	allowedDepts := deptSet(deptIDs)
	editor := hasRole(user, examSchedulingEditorRoles...)
	out := &SchedulingTabsData{
		TermID: term.ID, Faculties: []SchedulingTabsFaculty{},
		Departments: []SchedulingTabsDepartment{}, Classrooms: []SchedulingTabsClassroom{},
		Professors: []SchedulingTabsProfessor{}, ApprovedOfferings: []SchedulingTabsOffering{},
		Availabilities: []SchedulingTabsAvailability{}, Programs: []SchedulingTabsProgram{},
		RoomGrants: []SchedulingRoomGrant{}, AllocatedRoomIDs: []int64{},
		TimeSlots: s.schedTimeSlots(ctx),
		Capabilities: SchedulingTabsCapabilities{
			IsDept: isDept, CanEditRoomGrants: editor,
			CanPreviewModels: true, CanApplyModels: true,
			CanApplyCompact:     hasRole(user, "ADMIN", "DEP_HEAD"),
			CanGenerateSessions: editor,
			CanEditTermCalendar: editor,
		},
	}

	cal := SchedulingTabsTermCalendar{ID: term.ID, Title: term.Title, Code: term.Code}
	if err := s.DB.Pool.QueryRow(ctx, `
		select to_char("startDate",'YYYY-MM-DD'), to_char("endDate",'YYYY-MM-DD'),
		       to_char("classStartDate",'YYYY-MM-DD'), to_char("classEndDate",'YYYY-MM-DD'),
		       to_char("examStartDate",'YYYY-MM-DD'), to_char("examEndDate",'YYYY-MM-DD'),
		       "weeksCount"
		  from academic_terms where id = $1 and "universityId" = $2`, term.ID, uniID).Scan(
		&cal.StartDate, &cal.EndDate, &cal.ClassStartDate, &cal.ClassEndDate,
		&cal.ExamStartDate, &cal.ExamEndDate, &cal.WeeksCount); err != nil {
		return nil, err
	}
	cal.StartJalali = schedulingTabsJalali(cal.StartDate)
	cal.EndJalali = schedulingTabsJalali(cal.EndDate)
	cal.ClassStartJal = schedulingTabsJalali(cal.ClassStartDate)
	cal.ClassEndJal = schedulingTabsJalali(cal.ClassEndDate)
	cal.ExamStartJal = schedulingTabsJalali(cal.ExamStartDate)
	cal.ExamEndJal = schedulingTabsJalali(cal.ExamEndDate)
	out.TermCalendar = cal

	facultyStudents := map[int64]int{}
	frows, err := s.DB.Pool.Query(ctx, `
		select f.id, f.name, f."facultyCode",
		       count(st.id) filter (where st.status = 'ACTIVE')::int
		  from faculties f
		  left join majors m on m."facultyId" = f.id and m."universityId" = $1
		  left join students st on st."majorId" = m.id and st."universityId" = $1
		 where f."universityId" = $1
		 group by f.id, f.name, f."facultyCode"
		 order by f.name, f.id`, uniID)
	if err != nil {
		return nil, err
	}
	for frows.Next() {
		var r SchedulingTabsFaculty
		if err := frows.Scan(&r.ID, &r.Name, &r.Code, &r.ActiveStudents); err != nil {
			frows.Close()
			return nil, err
		}
		facultyStudents[r.ID] = r.ActiveStudents
		out.Faculties = append(out.Faculties, r)
	}
	if err := frows.Err(); err != nil {
		frows.Close()
		return nil, err
	}
	frows.Close()

	deptFaculty := map[int64]int64{}
	drows, err := s.DB.Pool.Query(ctx, `
		select d.id, d.name, d."departmentCode", d."facultyId", f.name,
		       coalesce(d."isActive",1)
		  from departments d
		  left join faculties f on f.id = d."facultyId" and f."universityId" = $1
		 where d."universityId" = $1
		 order by d.name, d.id`, uniID)
	if err != nil {
		return nil, err
	}
	for drows.Next() {
		var r SchedulingTabsDepartment
		var active int
		if err := drows.Scan(&r.ID, &r.Name, &r.Code, &r.FacultyID, &r.FacultyName, &active); err != nil {
			drows.Close()
			return nil, err
		}
		r.IsActive = active == 1
		if r.FacultyID != nil {
			deptFaculty[r.ID] = *r.FacultyID
		}
		if !isDept || allowedDepts[r.ID] {
			out.Departments = append(out.Departments, r)
		}
	}
	if err := drows.Err(); err != nil {
		drows.Close()
		return nil, err
	}
	drows.Close()

	grants, allocated, err := s.listSchedulingRoomGrants(ctx, s.DB.Pool, uniID, term.ID, deptIDs, isDept)
	if err != nil {
		return nil, err
	}
	out.RoomGrants, out.AllocatedRoomIDs = grants, allocated
	allocatedSet := deptSet(allocated)
	deptFaculties := map[int64]bool{}
	for _, deptID := range deptIDs {
		if facultyID, ok := deptFaculty[deptID]; ok {
			deptFaculties[facultyID] = true
		}
	}

	crows, err := s.DB.Pool.Query(ctx, `
		select c.id, c.name, c.code, coalesce(c.capacity,0), c."buildingName", c.floor,
		       c."roomType", c."facultyId", f.name, c."departmentId", d.name,
		       coalesce(c."isActive",1)
		  from classrooms c
		  left join faculties f on f.id = c."facultyId" and f."universityId" = $1
		  left join departments d on d.id = c."departmentId" and d."universityId" = $1
		 where c."universityId" = $1
		 order by c.name, c.id`, uniID)
	if err != nil {
		return nil, err
	}
	for crows.Next() {
		var r SchedulingTabsClassroom
		var active int
		if err := crows.Scan(&r.ID, &r.Name, &r.Code, &r.Capacity, &r.BuildingName,
			&r.Floor, &r.RoomType, &r.FacultyID, &r.FacultyName,
			&r.DepartmentID, &r.DepartmentName, &active); err != nil {
			crows.Close()
			return nil, err
		}
		r.IsActive = active == 1
		if r.FacultyID != nil {
			r.FacultyStudents = facultyStudents[*r.FacultyID]
		}
		if isDept {
			inScope := allocatedSet[r.ID] ||
				(r.DepartmentID != nil && allowedDepts[*r.DepartmentID]) ||
				(r.FacultyID != nil && deptFaculties[*r.FacultyID])
			if !inScope {
				continue
			}
		}
		out.Classrooms = append(out.Classrooms, r)
	}
	if err := crows.Err(); err != nil {
		crows.Close()
		return nil, err
	}
	crows.Close()

	profScope := map[int64]bool{}
	if isDept && len(deptIDs) > 0 {
		prows, err := s.DB.Pool.Query(ctx, `
			select distinct st.id
			  from staff st
			 where st."universityId" = $2
			   and (
			     st."departmentId" = any($1::bigint[])
			     or exists (
			       select 1 from course_offerings o
			         join curriculum_courses cc on cc."courseId" = o."courseId"
			         join curriculum_versions cv on cv.id = cc."curriculumVersionId"
			         join majors m on m.id = cv."majorId"
			        where o."professorId" = st.id
			          and o."universityId" = $2 and cv."universityId" = $2
			          and m."universityId" = $2 and m."departmentId" = any($1::bigint[])
			     )
			   )`, deptIDs, uniID)
		if err != nil {
			return nil, err
		}
		for prows.Next() {
			var id int64
			if err := prows.Scan(&id); err != nil {
				prows.Close()
				return nil, err
			}
			profScope[id] = true
		}
		if err := prows.Err(); err != nil {
			prows.Close()
			return nil, err
		}
		prows.Close()
	}
	profRows, err := s.DB.Pool.Query(ctx, `
		select st.id, coalesce(u."firstName",''), u."lastName", st."staffCode",
		       st."academicRank", st."departmentId", d.name, st."facultyId",
		       st."employmentType", st."cooperationType"
		  from staff st
		  join users u on u.id = st."userId"
		  left join departments d on d.id = st."departmentId" and d."universityId" = $1
		 where st."universityId" = $1 and coalesce(st."isActive",1) = 1
		 order by st.id`, uniID)
	if err != nil {
		return nil, err
	}
	profIDs := []int64{}
	for profRows.Next() {
		var r SchedulingTabsProfessor
		var first string
		var last *string
		if err := profRows.Scan(&r.ID, &first, &last, &r.StaffCode, &r.AcademicRank,
			&r.DepartmentID, &r.DepartmentName, &r.FacultyID,
			&r.EmploymentType, &r.CooperationType); err != nil {
			profRows.Close()
			return nil, err
		}
		if isDept && !profScope[r.ID] {
			continue
		}
		r.Name = strings.TrimSpace(first + " " + derefStr(last))
		r.DefaultMaxUnits = 16
		out.Professors = append(out.Professors, r)
		profIDs = append(profIDs, r.ID)
	}
	if err := profRows.Err(); err != nil {
		profRows.Close()
		return nil, err
	}
	profRows.Close()

	orows, err := s.DB.Pool.Query(ctx, `
		select o.id, c.id, c.code, c.title, coalesce(c.units,0)::float8,
		       coalesce(o."groupNumber",1), o."professorId",
		       coalesce(u."firstName",''), u."lastName",
		       o.capacity, coalesce(o."enrolledCount",0), sc."dayOfWeek",
		       coalesce(to_char(sc."startTime",'HH24:MI'),''), coalesce(to_char(sc."endTime",'HH24:MI'),''),
		       sc."roomId", cr.name, cr."buildingName",
		       o."targetMajorId", m.name, o."entryYearStart", o."entryYearEnd",
		       coalesce(o."cohortMerged",0), o."cohortMergeFrom", o."cohortMergeTo",
		       coalesce(sc."weekPattern", sc."scheduleType", 'ALL'),
		       o."ownerDepartmentId", c."departmentId"
		  from schedules sc
		  join course_offerings o on o.id = sc."offeringId" and o."universityId" = $2
		  join courses c on c.id = o."courseId" and c."universityId" = $2
		  left join staff st on st.id = o."professorId" and st."universityId" = $2
		  left join users u on u.id = st."userId"
		  left join classrooms cr on cr.id = sc."roomId" and cr."universityId" = $2
		  left join majors m on m.id = o."targetMajorId" and m."universityId" = $2
		 where sc."scheduleType" = 'CLASS' and o."termId" = $1
		   and (sc."universityId" = $2 or sc."universityId" is null)
		 order by sc."dayOfWeek", sc."startTime", c.code, o."groupNumber"`, term.ID, uniID)
	if err != nil {
		return nil, err
	}
	courseIDsSeen := map[int64]bool{}
	courseIDs := []int64{}
	for orows.Next() {
		var r SchedulingTabsOffering
		var first string
		var last, roomName, buildingName, majorName *string
		var yearStart, yearEnd *int
		var merged int
		var mergeFrom, mergeTo *int
		var weekType string
		if err := orows.Scan(&r.OfferingID, &r.CourseID, &r.Code, &r.Title, &r.Units,
			&r.GroupNumber, &r.ProfessorID, &first, &last, &r.Capacity, &r.EnrolledCount,
			&r.DayOfWeek, &r.StartTime, &r.EndTime, &r.RoomID, &roomName, &buildingName,
			&r.ProgramID, &majorName, &yearStart, &yearEnd, &merged, &mergeFrom, &mergeTo, &weekType,
			&r.OwnerDepartmentID, &r.CourseDeptID); err != nil {
			orows.Close()
			return nil, err
		}
		if isDept {
			inScope := (r.CourseDeptID != nil && allowedDepts[*r.CourseDeptID]) ||
				(r.OwnerDepartmentID != nil && allowedDepts[*r.OwnerDepartmentID])
			if !inScope {
				continue
			}
		}
		r.ProfessorName = strings.TrimSpace(first + " " + derefStr(last))
		if r.ProfessorName == "" {
			r.ProfessorName = "تخصیص‌نیافته"
		}
		r.RoomName = derefStr(roomName)
		if r.RoomName == "" {
			r.RoomName = "—"
		}
		r.BuildingName = derefStr(buildingName)
		r.ProgramTitle = "همهٔ رشته‌ها"
		if majorName != nil && *majorName != "" {
			r.ProgramTitle = *majorName
		}
		if yearStart != nil && yearEnd != nil && *yearStart == *yearEnd {
			r.CohortTitle = fmt.Sprintf("ورودی %d", *yearStart)
		} else if yearStart != nil && yearEnd != nil {
			r.CohortTitle = fmt.Sprintf("ورودی %d تا %d", *yearStart, *yearEnd)
		} else {
			r.CohortTitle = "کلیهٔ ورودی‌ها"
		}
		if merged == 1 && mergeFrom != nil {
			to := *mergeFrom
			if mergeTo != nil {
				to = *mergeTo
			}
			r.CohortMerged = true
			r.CohortTitle = cohortMergeTitle(*mergeFrom, to)
		}
		weekType = strings.ToUpper(strings.TrimSpace(weekType))
		if weekType != "EVEN" && weekType != "ODD" {
			weekType = "ALL"
		}
		r.WeekType = weekType
		r.ProgramIDs = []int64{}
		if r.ProgramID != nil {
			r.ProgramIDs = append(r.ProgramIDs, *r.ProgramID)
		}
		out.ApprovedOfferings = append(out.ApprovedOfferings, r)
		if !courseIDsSeen[r.CourseID] {
			courseIDsSeen[r.CourseID] = true
			courseIDs = append(courseIDs, r.CourseID)
		}
	}
	if err := orows.Err(); err != nil {
		orows.Close()
		return nil, err
	}
	orows.Close()

	if len(courseIDs) > 0 {
		programByCourse := map[int64][]int64{}
		prows, err := s.DB.Pool.Query(ctx, `
			select distinct cc."courseId", cv."majorId"
			  from curriculum_courses cc
			  join curriculum_versions cv on cv.id = cc."curriculumVersionId"
			    and cv."universityId" = $2
			  join majors m on m.id = cv."majorId" and m."universityId" = $2
			 where cc."courseId" = any($1::bigint[])
			 order by cc."courseId", cv."majorId"`, courseIDs, uniID)
		if err != nil {
			return nil, err
		}
		for prows.Next() {
			var courseID, majorID int64
			if err := prows.Scan(&courseID, &majorID); err != nil {
				prows.Close()
				return nil, err
			}
			programByCourse[courseID] = append(programByCourse[courseID], majorID)
		}
		if err := prows.Err(); err != nil {
			prows.Close()
			return nil, err
		}
		prows.Close()
		for i := range out.ApprovedOfferings {
			if out.ApprovedOfferings[i].ProgramID == nil {
				if ids := programByCourse[out.ApprovedOfferings[i].CourseID]; ids != nil {
					out.ApprovedOfferings[i].ProgramIDs = ids
				}
			}
		}
	}

	if len(profIDs) > 0 {
		arows, err := s.DB.Pool.Query(ctx, `
			select "staffId", "termId", "dayOfWeek",
			       to_char("startTime",'HH24:MI'), to_char("endTime",'HH24:MI'),
			       coalesce(status,'AVAIL')
			  from professor_availabilities
			 where "staffId" = any($1::bigint[])
			   and ("termId" = $2 or "termId" is null)
			   and ("universityId" = $3 or "universityId" is null)
			   and "dayOfWeek" is not null and "startTime" is not null and "endTime" is not null
			 order by "staffId", "dayOfWeek", "startTime"`, profIDs, term.ID, uniID)
		if err != nil {
			return nil, err
		}
		for arows.Next() {
			var r SchedulingTabsAvailability
			if err := arows.Scan(&r.StaffID, &r.TermID, &r.DayOfWeek,
				&r.StartTime, &r.EndTime, &r.Status); err != nil {
				arows.Close()
				return nil, err
			}
			out.Availabilities = append(out.Availabilities, r)
		}
		if err := arows.Err(); err != nil {
			arows.Close()
			return nil, err
		}
		arows.Close()
	}

	mrows, err := s.DB.Pool.Query(ctx, `
		select m.id, m.name, m."majorCode", m."departmentId", m."facultyId", d.title
		  from majors m
		  left join degree_level_configs d on d.id = m."degreeLevelId"
		 where m."universityId" = $1 and coalesce(m."isActive",1) = 1
		 order by m.name, m.id`, uniID)
	if err != nil {
		return nil, err
	}
	for mrows.Next() {
		var r SchedulingTabsProgram
		if err := mrows.Scan(&r.ID, &r.Name, &r.Code, &r.DepartmentID, &r.FacultyID, &r.DegreeTitle); err != nil {
			mrows.Close()
			return nil, err
		}
		if isDept && (r.DepartmentID == nil || !allowedDepts[*r.DepartmentID]) {
			continue
		}
		out.Programs = append(out.Programs, r)
	}
	if err := mrows.Err(); err != nil {
		mrows.Close()
		return nil, err
	}
	mrows.Close()
	return out, nil
}
