// ═══ Schedule models — parity cluster 3 ═══
//
// Port of the four upstream planning models (MORNING, AFTERNOON_WORKING,
// FLEXIBLE, COMPACT) with the same greedy/deterministic assignment and
// scoring.  Tenant and dept-head scope are stricter than upstream: demands,
// professors, rooms, availability and existing schedules are all constrained
// to the active university before preview/apply, and apply revalidates before
// delegating group creation to the existing SupplyGroupDrafts transaction.
package admin

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"backend-go/internal/scheduling"
	"backend-go/internal/session"
)

// ScheduleModelDefinition describes one model for the UI.
type ScheduleModelDefinition struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
}

var scheduleModelDefinitions = []ScheduleModelDefinition{
	{"MORNING", "☀️ شیفت صبح", "تمرکز کلاس‌ها در پنجرهٔ ۰۶:۰۰ تا ۱۳:۰۰"},
	{"AFTERNOON_WORKING", "🌆 شیفت عصر/شب", "تمرکز کلاس‌ها در پنجرهٔ ۱۳:۰۰ تا ۲۰:۰۰"},
	{"FLEXIBLE", "⚡ شناور و متوازن", "بهترین اسلات بر اساس حضور استاد، دانشکده و ظرفیت"},
	{"COMPACT", "🗜️ فشرده ۲–۳ روز (ویژهٔ مدیرگروه)", "فشرده‌سازی برنامه در کمترین روزهای ممکن"},
}

func scheduleModelValid(model string) bool {
	for _, def := range scheduleModelDefinitions {
		if def.ID == model {
			return true
		}
	}
	return false
}

type scheduleModelDemand struct {
	OfferingID        int64
	CourseID          int64
	Code              string
	Title             string
	GroupNumber       int
	Capacity          int
	ProfessorID       int64
	OwnerDepartmentID *int64
	CourseDeptID      *int64
	TargetFacultyID   *int64
	ProgramIDs        []int64
	Gender            string
}

type scheduleModelRoom struct {
	ID        int64
	Name      string
	Capacity  int
	FacultyID *int64
}

type scheduleModelWindow struct {
	Day       int
	Start     int
	End       int
	Preferred bool
}

type scheduleModelBlock struct {
	Day   int
	Start int
	End   int
}

type scheduleModelContext struct {
	Rooms        []scheduleModelRoom
	Availability map[int64][]scheduleModelWindow
	Busy         map[int64][]scheduleModelBlock
	Occupied     map[int64][]scheduleModelBlock
	Existing     []scheduling.ScheduleConflictInput
	RoomCapacity []scheduling.RoomCapacityInfo
	SeedDays     map[int]bool
}

// ScheduleModelAssignment is one proposed/created class slot.
type ScheduleModelAssignment struct {
	OfferingID    int64    `json:"offeringId"`
	CourseID      int64    `json:"courseId"`
	Code          string   `json:"code"`
	Title         string   `json:"title"`
	ProfessorID   int64    `json:"professorId"`
	DayOfWeek     int      `json:"dayOfWeek"`
	StartTime     string   `json:"startTime"`
	EndTime       string   `json:"endTime"`
	ClassroomID   int64    `json:"classroomId"`
	ClassroomName string   `json:"classroomName"`
	RoomCapacity  int      `json:"roomCapacity"`
	Capacity      int      `json:"capacity"`
	Score         int      `json:"score"`
	Reasons       []string `json:"reasons"`
	Preferred     bool     `json:"preferred"`
}

// ScheduleModelPreview is one model's metrics and sample.
type ScheduleModelPreview struct {
	Model       string                    `json:"model"`
	Title       string                    `json:"title"`
	Description string                    `json:"description"`
	Days        int                       `json:"days"`
	Sessions    int                       `json:"sessions"`
	Unassigned  int                       `json:"unassigned"`
	Conflicts   int                       `json:"conflicts"`
	ProfFit     int                       `json:"profFit"`
	RoomFit     int                       `json:"roomFit"`
	Sample      []ScheduleModelAssignment `json:"sample"`
	CanApply    bool                      `json:"canApply"`
}

// ScheduleModelsPreviewInput selects term/program.
type ScheduleModelsPreviewInput struct {
	TermID    int64  `json:"termId"`
	ProgramID *int64 `json:"programId"`
}

// ScheduleModelsPreviewData is the preview payload.
type ScheduleModelsPreviewData struct {
	TermID      int64                  `json:"termId"`
	ProgramID   *int64                 `json:"programId"`
	DemandCount int                    `json:"demandCount"`
	Models      []ScheduleModelPreview `json:"models"`
}

// ScheduleModelApplyInput applies one model.
type ScheduleModelApplyInput struct {
	TermID    int64  `json:"termId"`
	ProgramID *int64 `json:"programId"`
	Model     string `json:"model"`
}

// ScheduleModelApplyResult reports created/skipped groups honestly.
type ScheduleModelApplyResult struct {
	Model       string                    `json:"model"`
	Applied     int                       `json:"applied"`
	Skipped     int                       `json:"skipped"`
	Errors      []string                  `json:"errors"`
	Assignments []ScheduleModelAssignment `json:"assignments"`
	Message     string                    `json:"message"`
}

func scheduleModelCountInternalGaps(blocks []scheduleModelBlock) int {
	if len(blocks) < 2 {
		return 0
	}
	sorted := append([]scheduleModelBlock{}, blocks...)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].Start != sorted[j].Start {
			return sorted[i].Start < sorted[j].Start
		}
		return sorted[i].End < sorted[j].End
	})
	gaps := 0
	maxEnd := sorted[0].End
	for _, block := range sorted[1:] {
		if block.Start-maxEnd >= 30 {
			gaps++
		}
		if block.End > maxEnd {
			maxEnd = block.End
		}
	}
	return gaps
}

func scheduleModelBaseScore(demand scheduleModelDemand, room scheduleModelRoom, preferred bool, day, start, end int, profBlocks []scheduleModelBlock) (int, []string) {
	base := scheduling.CalculateSlotScore(scheduling.SlotScoreInput{
		RoomFacultyID: room.FacultyID, TargetFacultyID: demand.TargetFacultyID,
		InPreferredWindow: preferred, InAvailableWindow: true,
		RoomCapacity: room.Capacity, RequiredCapacity: demand.Capacity,
	})
	score := base.Score
	reasons := append([]string{}, base.Reasons...)
	sameDay := []scheduleModelBlock{}
	adjacent := false
	for _, block := range profBlocks {
		if block.Day != day {
			continue
		}
		sameDay = append(sameDay, block)
		if end == block.Start || start == block.End {
			adjacent = true
		}
	}
	if adjacent {
		score += 45
		reasons = append(reasons, "چسبیده به بلوک موجود استاد")
	}
	if len(sameDay) > 0 {
		score += 20
		reasons = append(reasons, "همان روز کلاس استاد")
	}
	gaps := scheduleModelCountInternalGaps(append(sameDay, scheduleModelBlock{Day: day, Start: start, End: end}))
	if gaps > 0 {
		score -= 35 * gaps
		reasons = append(reasons, fmt.Sprintf("%d فاصلهٔ خالی داخلی", gaps))
	}
	return score, reasons
}

func scheduleModelScore(model string, day, start, end int, usedDays map[int]bool, profBlocks []scheduleModelBlock) (int, []string) {
	switch model {
	case "MORNING":
		if start >= 6*60 && end <= 13*60 {
			return 45, []string{"داخل پنجرهٔ شیفت صبح"}
		}
		return -35, []string{"خارج از پنجرهٔ شیفت صبح"}
	case "AFTERNOON_WORKING":
		if start >= 13*60 && end <= 20*60 {
			return 45, []string{"داخل پنجرهٔ شیفت عصر/شب"}
		}
		return -35, []string{"خارج از پنجرهٔ شیفت عصر/شب"}
	case "COMPACT":
		score := 0
		reasons := []string{}
		if usedDays[day] {
			score += 60
			reasons = append(reasons, "روز قبلاً استفاده‌شده در برنامهٔ فشرده")
		} else if len(usedDays) < 3 {
			score -= 45
			reasons = append(reasons, "روز جدید در سقف سه روز")
		} else {
			score -= 400
			reasons = append(reasons, "روز چهارم یا بیشتر؛ فقط در نبود چاره")
		}
		sameDay := []scheduleModelBlock{}
		adjacent := false
		for _, block := range profBlocks {
			if block.Day != day {
				continue
			}
			sameDay = append(sameDay, block)
			if end == block.Start || start == block.End {
				adjacent = true
			}
		}
		if adjacent {
			score += 25
			reasons = append(reasons, "چسبیده به بلوک همان روز")
		}
		gaps := scheduleModelCountInternalGaps(append(sameDay, scheduleModelBlock{Day: day, Start: start, End: end}))
		if gaps > 0 {
			score -= 40 * gaps
			reasons = append(reasons, fmt.Sprintf("جریمهٔ %d فاصلهٔ خالی در مدل فشرده", gaps))
		}
		return score, reasons
	default:
		return 0, []string{"مدل شناور و متوازن"}
	}
}

func scheduleModelBlocksOverlap(blocks []scheduleModelBlock, day, start, end int) bool {
	for _, block := range blocks {
		if block.Day == day && scheduling.Overlaps(start, end, block.Start, block.End) {
			return true
		}
	}
	return false
}

// assignScheduleModelSlots is the pure greedy engine.  It never mutates the
// loaded context, so previewing four models is order-independent.
func assignScheduleModelSlots(demands []scheduleModelDemand, ctxData *scheduleModelContext, model string) []ScheduleModelAssignment {
	busy := map[int64][]scheduleModelBlock{}
	for id, blocks := range ctxData.Busy {
		busy[id] = append([]scheduleModelBlock{}, blocks...)
	}
	occupied := map[int64][]scheduleModelBlock{}
	for id, blocks := range ctxData.Occupied {
		occupied[id] = append([]scheduleModelBlock{}, blocks...)
	}
	usedDays := map[int]bool{}
	for day := range ctxData.SeedDays {
		usedDays[day] = true
	}

	assignments := []ScheduleModelAssignment{}
	for _, demand := range demands {
		rooms := []scheduleModelRoom{}
		for _, room := range ctxData.Rooms {
			if room.Capacity >= demand.Capacity {
				rooms = append(rooms, room)
			}
		}
		sort.Slice(rooms, func(i, j int) bool {
			if rooms[i].Capacity != rooms[j].Capacity {
				return rooms[i].Capacity < rooms[j].Capacity
			}
			return rooms[i].ID < rooms[j].ID
		})
		if len(rooms) > 30 {
			rooms = rooms[:30]
		}

		type candidate struct {
			assignment ScheduleModelAssignment
			day        int
			start      int
			end        int
		}
		var best *candidate
		windows := ctxData.Availability[demand.ProfessorID]
		for day := 0; day < 7; day++ {
			dayWindows := []scheduleModelWindow{}
			for _, window := range windows {
				if window.Day == day && window.End-window.Start >= 90 {
					dayWindows = append(dayWindows, window)
				}
			}
			if len(dayWindows) == 0 {
				continue
			}
			for start := 0; start+90 <= 24*60; start += 30 {
				end := start + 90
				available := false
				preferred := false
				for _, window := range dayWindows {
					if start >= window.Start && end <= window.End {
						available = true
						if window.Preferred {
							preferred = true
						}
					}
				}
				if !available || scheduleModelBlocksOverlap(busy[demand.ProfessorID], day, start, end) {
					continue
				}
				for _, room := range rooms {
					if scheduleModelBlocksOverlap(occupied[room.ID], day, start, end) {
						continue
					}
					baseScore, reasons := scheduleModelBaseScore(demand, room, preferred, day, start, end, busy[demand.ProfessorID])
					modelScore, modelReasons := scheduleModelScore(model, day, start, end, usedDays, busy[demand.ProfessorID])
					score := baseScore + modelScore
					cand := &candidate{
						day: day, start: start, end: end,
						assignment: ScheduleModelAssignment{
							OfferingID: demand.OfferingID, CourseID: demand.CourseID,
							Code: demand.Code, Title: demand.Title, ProfessorID: demand.ProfessorID,
							DayOfWeek: day, StartTime: schedToHHMM(start), EndTime: schedToHHMM(end),
							ClassroomID: room.ID, ClassroomName: room.Name,
							RoomCapacity: room.Capacity, Capacity: demand.Capacity,
							Score: score, Reasons: append(reasons, modelReasons...),
							Preferred: preferred,
						},
					}
					if best == nil || cand.assignment.Score > best.assignment.Score ||
						(cand.assignment.Score == best.assignment.Score &&
							(cand.day < best.day ||
								(cand.day == best.day && cand.start < best.start) ||
								(cand.day == best.day && cand.start == best.start && cand.assignment.ClassroomID < best.assignment.ClassroomID))) {
						best = cand
					}
				}
			}
		}
		if best == nil {
			continue
		}
		assignments = append(assignments, best.assignment)
		block := scheduleModelBlock{Day: best.day, Start: best.start, End: best.end}
		busy[demand.ProfessorID] = append(busy[demand.ProfessorID], block)
		occupied[best.assignment.ClassroomID] = append(occupied[best.assignment.ClassroomID], block)
		usedDays[best.day] = true
	}
	return assignments
}

func scheduleModelPreviewMetrics(model string, demands []scheduleModelDemand, assignments []ScheduleModelAssignment, ctxData *scheduleModelContext, canApply bool) ScheduleModelPreview {
	def := scheduleModelDefinitions[0]
	for _, candidate := range scheduleModelDefinitions {
		if candidate.ID == model {
			def = candidate
			break
		}
	}
	days := map[int]bool{}
	preferred := 0
	roomFit := 0
	modelEntries := []scheduling.ScheduleConflictInput{}
	for i, assignment := range assignments {
		days[assignment.DayOfWeek] = true
		if assignment.Preferred {
			preferred++
		}
		if extra := assignment.RoomCapacity - assignment.Capacity; extra >= 0 && extra <= 40 {
			roomFit++
		}
		day := assignment.DayOfWeek
		professorID := assignment.ProfessorID
		roomID := assignment.ClassroomID
		modelEntries = append(modelEntries, scheduling.ScheduleConflictInput{
			OfferingID: int64(-(i + 1)), DayOfWeek: &day,
			StartTime: assignment.StartTime, EndTime: assignment.EndTime,
			RoomID: &roomID, RequiredCapacity: assignment.Capacity,
			ProfessorIDs: []*int64{&professorID}, OfferingTitle: assignment.Title,
		})
	}
	baseline := []scheduling.ScheduleConflictInput{}
	for _, entry := range ctxData.Existing {
		if entry.DayOfWeek != nil && days[*entry.DayOfWeek] {
			baseline = append(baseline, entry)
		}
	}
	conflicts := 0
	for _, conflict := range scheduling.DetectScheduleConflictsV1(append(baseline, modelEntries...), ctxData.RoomCapacity) {
		for _, id := range conflict.OfferingIDs {
			if id < 0 {
				conflicts++
				break
			}
		}
	}
	percent := func(part int) int {
		if len(assignments) == 0 {
			return 0
		}
		return int(float64(part)*100/float64(len(assignments)) + 0.5)
	}
	sample := assignments
	if len(sample) > 5 {
		sample = sample[:5]
	}
	if sample == nil {
		sample = []ScheduleModelAssignment{}
	}
	return ScheduleModelPreview{
		Model: def.ID, Title: def.Title, Description: def.Description,
		Days: len(days), Sessions: len(assignments),
		Unassigned: len(demands) - len(assignments), Conflicts: conflicts,
		ProfFit: percent(preferred), RoomFit: percent(roomFit),
		Sample: sample, CanApply: canApply,
	}
}

func (s *Service) loadScheduleModelDemands(ctx context.Context, uniID, termID int64, programID *int64, isDept bool, deptIDs []int64) ([]scheduleModelDemand, error) {
	if programID != nil && *programID > 0 {
		var ok bool
		if err := s.DB.Pool.QueryRow(ctx, `
			select exists(select 1 from majors where id = $1 and "universityId" = $2)`,
			*programID, uniID).Scan(&ok); err != nil {
			return nil, err
		}
		if !ok {
			return nil, errors.New("رشتهٔ انتخابی یافت نشد یا متعلق به دانشگاه دیگری است.")
		}
	} else {
		programID = nil
	}
	if isDept && len(deptIDs) == 0 {
		return []scheduleModelDemand{}, nil
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select o.id, c.id, c.code, c.title, coalesce(o."groupNumber",1), o.capacity,
		       o."professorId", c."departmentId", o."targetMajorId", m."facultyId",
		       coalesce(o."genderRestriction",'MIXED')
		  from course_offerings o
		  join courses c on c.id = o."courseId" and c."universityId" = $2
		  join staff st on st.id = o."professorId" and st."universityId" = $2
		    and coalesce(st."isActive",1) = 1
		  left join majors m on m.id = o."targetMajorId" and m."universityId" = $2
		  left join departments owner on owner.id = c."departmentId" and owner."universityId" = $2
		 where o."termId" = $1 and o."universityId" = $2
		   and o."professorId" is not null and o.capacity > 0
		   and (c."departmentId" is null or owner.id is not null)
		 order by c.code, o."groupNumber", o.id`, termID, uniID)
	if err != nil {
		return nil, err
	}
	demands := []scheduleModelDemand{}
	targetMajor := map[int64]*int64{}
	courseIDsSeen := map[int64]bool{}
	courseIDs := []int64{}
	for rows.Next() {
		var d scheduleModelDemand
		var target *int64
		if err := rows.Scan(&d.OfferingID, &d.CourseID, &d.Code, &d.Title, &d.GroupNumber,
			&d.Capacity, &d.ProfessorID, &d.CourseDeptID, &target,
			&d.TargetFacultyID, &d.Gender); err != nil {
			rows.Close()
			return nil, err
		}
		d.OwnerDepartmentID = d.CourseDeptID
		d.ProgramIDs = []int64{}
		targetMajor[d.OfferingID] = target
		if target != nil {
			d.ProgramIDs = append(d.ProgramIDs, *target)
		}
		d.Gender = strings.ToUpper(strings.TrimSpace(d.Gender))
		if d.Gender != "MALE" && d.Gender != "FEMALE" && d.Gender != "MIXED" {
			d.Gender = "MIXED"
		}
		demands = append(demands, d)
		if !courseIDsSeen[d.CourseID] {
			courseIDsSeen[d.CourseID] = true
			courseIDs = append(courseIDs, d.CourseID)
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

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
		for i := range demands {
			if targetMajor[demands[i].OfferingID] == nil {
				if ids := programByCourse[demands[i].CourseID]; ids != nil {
					demands[i].ProgramIDs = ids
				}
			}
		}
	}

	allowedDepts := deptSet(deptIDs)
	out := []scheduleModelDemand{}
	for _, demand := range demands {
		if isDept && (demand.CourseDeptID == nil || !allowedDepts[*demand.CourseDeptID]) {
			continue
		}
		if programID != nil && len(demand.ProgramIDs) > 0 {
			found := false
			for _, id := range demand.ProgramIDs {
				if id == *programID {
					found = true
					break
				}
			}
			if !found {
				continue
			}
		}
		out = append(out, demand)
	}
	return out, nil
}

func (s *Service) loadScheduleModelContext(ctx context.Context, uniID, termID int64, demands []scheduleModelDemand) (*scheduleModelContext, error) {
	out := &scheduleModelContext{
		Rooms: []scheduleModelRoom{}, Availability: map[int64][]scheduleModelWindow{},
		Busy: map[int64][]scheduleModelBlock{}, Occupied: map[int64][]scheduleModelBlock{},
		Existing: []scheduling.ScheduleConflictInput{}, RoomCapacity: []scheduling.RoomCapacityInfo{},
		SeedDays: map[int]bool{},
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select id, name, coalesce(capacity,0), "facultyId"
		  from classrooms
		 where "universityId" = $1 and coalesce("isActive",1) = 1 and coalesce(capacity,0) > 0
		 order by capacity, id`, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r scheduleModelRoom
		if err := rows.Scan(&r.ID, &r.Name, &r.Capacity, &r.FacultyID); err != nil {
			rows.Close()
			return nil, err
		}
		out.Rooms = append(out.Rooms, r)
		out.RoomCapacity = append(out.RoomCapacity, scheduling.RoomCapacityInfo{
			ID: r.ID, Capacity: r.Capacity, Title: r.Name,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	profSeen := map[int64]bool{}
	profIDs := []int64{}
	demandOfferings := map[int64]bool{}
	for _, demand := range demands {
		demandOfferings[demand.OfferingID] = true
		if !profSeen[demand.ProfessorID] {
			profSeen[demand.ProfessorID] = true
			profIDs = append(profIDs, demand.ProfessorID)
		}
	}
	if len(profIDs) > 0 {
		arows, err := s.DB.Pool.Query(ctx, `
			select "staffId", "termId", "dayOfWeek",
			       to_char("startTime",'HH24:MI'), to_char("endTime",'HH24:MI')
			  from professor_availabilities
			 where "staffId" = any($1::bigint[])
			   and ("termId" = $2 or "termId" is null)
			   and ("universityId" = $3 or "universityId" is null)
			   and coalesce(status,'AVAIL') <> 'UNAVAIL'
			   and "dayOfWeek" is not null and "startTime" is not null and "endTime" is not null
			 order by "staffId", "dayOfWeek", "startTime"`, profIDs, termID, uniID)
		if err != nil {
			return nil, err
		}
		for arows.Next() {
			var staffID int64
			var rowTermID *int64
			var day int
			var start, end string
			if err := arows.Scan(&staffID, &rowTermID, &day, &start, &end); err != nil {
				arows.Close()
				return nil, err
			}
			startMinutes, e1 := scheduling.ToMinutes(start)
			endMinutes, e2 := scheduling.ToMinutes(end)
			if e1 != nil || e2 != nil || day < 0 || day > 6 || endMinutes <= startMinutes {
				continue
			}
			out.Availability[staffID] = append(out.Availability[staffID], scheduleModelWindow{
				Day: day, Start: startMinutes, End: endMinutes, Preferred: rowTermID != nil,
			})
		}
		if err := arows.Err(); err != nil {
			arows.Close()
			return nil, err
		}
		arows.Close()
	}

	srows, err := s.DB.Pool.Query(ctx, `
		select o.id, coalesce(o."groupNumber",1), c.title, o.capacity,
		       sc."dayOfWeek", coalesce(to_char(sc."startTime",'HH24:MI'),''), coalesce(to_char(sc."endTime",'HH24:MI'),''),
		       case when st.id is null then null else o."professorId" end,
		       case when cr.id is null then null else sc."roomId" end
		  from schedules sc
		  join course_offerings o on o.id = sc."offeringId" and o."universityId" = $2
		  join courses c on c.id = o."courseId" and c."universityId" = $2
		  left join staff st on st.id = o."professorId" and st."universityId" = $2
		  left join classrooms cr on cr.id = sc."roomId" and cr."universityId" = $2
		 where sc."scheduleType" = 'CLASS' and o."termId" = $1
		   and sc."dayOfWeek" is not null
		   and (sc."universityId" = $2 or sc."universityId" is null)
		 order by sc."dayOfWeek", sc."startTime", o.id`, termID, uniID)
	if err != nil {
		return nil, err
	}
	for srows.Next() {
		var offeringID int64
		var groupNumber, capacity, day int
		var title, start, end string
		var professorID, roomID *int64
		if err := srows.Scan(&offeringID, &groupNumber, &title, &capacity, &day,
			&start, &end, &professorID, &roomID); err != nil {
			srows.Close()
			return nil, err
		}
		startMinutes, e1 := scheduling.ToMinutes(start)
		endMinutes, e2 := scheduling.ToMinutes(end)
		if e1 != nil || e2 != nil || day < 0 || day > 6 {
			continue
		}
		block := scheduleModelBlock{Day: day, Start: startMinutes, End: endMinutes}
		if professorID != nil {
			out.Busy[*professorID] = append(out.Busy[*professorID], block)
		}
		if roomID != nil {
			out.Occupied[*roomID] = append(out.Occupied[*roomID], block)
		}
		if demandOfferings[offeringID] {
			out.SeedDays[day] = true
		}
		dayCopy := day
		groupCopy := groupNumber
		profs := []*int64{}
		if professorID != nil {
			profCopy := *professorID
			profs = append(profs, &profCopy)
		}
		out.Existing = append(out.Existing, scheduling.ScheduleConflictInput{
			OfferingID: offeringID, GroupNumber: &groupCopy, DayOfWeek: &dayCopy,
			StartTime: start, EndTime: end, RoomID: roomID,
			RequiredCapacity: capacity, ProfessorIDs: profs, OfferingTitle: title,
		})
	}
	if err := srows.Err(); err != nil {
		srows.Close()
		return nil, err
	}
	srows.Close()
	return out, nil
}

func (s *Service) scheduleModelLoad(ctx context.Context, user *session.User, cookie string, termID int64, programID *int64) (int64, *examTermInfo, []scheduleModelDemand, *scheduleModelContext, bool, []int64, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingViewerRoles)
	if err != nil {
		return 0, nil, nil, nil, false, nil, err
	}
	term, err := s.examResolveTerm(ctx, uniID, termID)
	if err != nil {
		return 0, nil, nil, nil, false, nil, err
	}
	isDept, deptIDs := s.DeptHeadScope(ctx, user)
	demands, err := s.loadScheduleModelDemands(ctx, uniID, term.ID, programID, isDept, deptIDs)
	if err != nil {
		return 0, nil, nil, nil, false, nil, err
	}
	ctxData, err := s.loadScheduleModelContext(ctx, uniID, term.ID, demands)
	if err != nil {
		return 0, nil, nil, nil, false, nil, err
	}
	return uniID, term, demands, ctxData, isDept, deptIDs, nil
}

// PreviewScheduleModels previews all four models without writing.
func (s *Service) PreviewScheduleModels(ctx context.Context, user *session.User, cookie string, in ScheduleModelsPreviewInput) (*ScheduleModelsPreviewData, error) {
	_, term, demands, ctxData, _, _, err := s.scheduleModelLoad(ctx, user, cookie, in.TermID, in.ProgramID)
	if err != nil {
		return nil, err
	}
	out := &ScheduleModelsPreviewData{
		TermID: term.ID, ProgramID: in.ProgramID, DemandCount: len(demands),
		Models: []ScheduleModelPreview{},
	}
	for _, def := range scheduleModelDefinitions {
		assignments := assignScheduleModelSlots(demands, ctxData, def.ID)
		canApply := def.ID != "COMPACT" || hasRole(user, "ADMIN", "DEP_HEAD")
		out.Models = append(out.Models, scheduleModelPreviewMetrics(def.ID, demands, assignments, ctxData, canApply))
	}
	return out, nil
}

// ApplyScheduleModel creates real groups through SupplyGroupDrafts, grouped
// by course.  Partial success is reported with skipped/errors, as upstream.
func (s *Service) ApplyScheduleModel(ctx context.Context, user *session.User, cookie string, in ScheduleModelApplyInput) (*ScheduleModelApplyResult, error) {
	model := strings.ToUpper(strings.TrimSpace(in.Model))
	if !scheduleModelValid(model) {
		return nil, errors.New("مدل زمان‌بندی نامعتبر است.")
	}
	if model == "COMPACT" && !hasRole(user, "ADMIN", "DEP_HEAD") {
		return nil, errors.New("اعمال مدل فشرده فقط برای مدیرگروه یا مدیر سیستم مجاز است.")
	}
	uniID, term, demands, ctxData, isDept, deptIDs, err := s.scheduleModelLoad(ctx, user, cookie, in.TermID, in.ProgramID)
	if err != nil {
		return nil, err
	}
	assignments := assignScheduleModelSlots(demands, ctxData, model)
	demandByOffering := map[int64]scheduleModelDemand{}
	for _, demand := range demands {
		demandByOffering[demand.OfferingID] = demand
	}
	courseOrder := []int64{}
	byCourse := map[int64][]ScheduleModelAssignment{}
	for _, assignment := range assignments {
		if _, exists := byCourse[assignment.CourseID]; !exists {
			courseOrder = append(courseOrder, assignment.CourseID)
		}
		byCourse[assignment.CourseID] = append(byCourse[assignment.CourseID], assignment)
	}

	result := &ScheduleModelApplyResult{
		Model: model, Errors: []string{}, Assignments: assignments,
		Skipped: len(demands) - len(assignments),
	}
	if len(assignments) < len(demands) {
		result.Errors = append(result.Errors,
			fmt.Sprintf("%d تقاضا به‌دلیل نبود حضور استاد/سالن آزاد/ظرفیت کافی اسلات نگرفت.", len(demands)-len(assignments)))
	}
	addError := func(message string) {
		if len(result.Errors) < 8 {
			result.Errors = append(result.Errors, message)
		}
	}

	for _, courseID := range courseOrder {
		courseAssignments := byCourse[courseID]
		firstDemand := demandByOffering[courseAssignments[0].OfferingID]
		if firstDemand.OwnerDepartmentID == nil || *firstDemand.OwnerDepartmentID <= 0 {
			result.Skipped += len(courseAssignments)
			addError(fmt.Sprintf("درس «%s» گروه مالک ندارد و رد شد.", firstDemand.Title))
			continue
		}
		ownerDepartmentID := *firstDemand.OwnerDepartmentID

		// SupplyGroupDrafts itself is tenant-loose, so revalidate every
		// linked row immediately before delegating to it.
		profIDs := []int64{}
		roomIDs := []int64{}
		for _, assignment := range courseAssignments {
			profIDs = append(profIDs, assignment.ProfessorID)
			roomIDs = append(roomIDs, assignment.ClassroomID)
		}
		var valid bool
		if err := s.DB.Pool.QueryRow(ctx, `
			select
			  exists(select 1 from academic_terms where id = $1 and "universityId" = $5)
			  and exists(select 1 from courses where id = $2 and "universityId" = $5)
			  and exists(select 1 from departments where id = $3 and "universityId" = $5)
			  and (select count(*) from staff where id = any($4::bigint[]) and "universityId" = $5) >= 1`,
			term.ID, courseID, ownerDepartmentID, profIDs, uniID).Scan(&valid); err != nil {
			return nil, err
		}
		// Count distinct professors/rooms exactly; the boolean above is only
		// a first gate for term/course/department.
		var profCount, roomCount int
		if err := s.DB.Pool.QueryRow(ctx, `
			select
			  (select count(distinct id)::int from staff where id = any($1::bigint[]) and "universityId" = $3),
			  (select count(distinct id)::int from classrooms where id = any($2::bigint[]) and "universityId" = $3)`,
			profIDs, roomIDs, uniID).Scan(&profCount, &roomCount); err != nil {
			return nil, err
		}
		distinctProfs := map[int64]bool{}
		distinctRooms := map[int64]bool{}
		for _, id := range profIDs {
			distinctProfs[id] = true
		}
		for _, id := range roomIDs {
			distinctRooms[id] = true
		}
		if !valid || profCount != len(distinctProfs) || roomCount != len(distinctRooms) {
			result.Skipped += len(courseAssignments)
			addError(fmt.Sprintf("درس «%s» به‌دلیل ناهم‌خوانی دانشگاه رد شد.", firstDemand.Title))
			continue
		}

		var maxGroup int
		if err := s.DB.Pool.QueryRow(ctx, `
			select coalesce(max("groupNumber"),0) from course_offerings
			 where "termId" = $1 and "courseId" = $2 and "universityId" = $3`,
			term.ID, courseID, uniID).Scan(&maxGroup); err != nil {
			return nil, err
		}
		drafts := make([]SchedSupplyDraft, 0, len(courseAssignments))
		for i, assignment := range courseAssignments {
			demand := demandByOffering[assignment.OfferingID]
			drafts = append(drafts, SchedSupplyDraft{
				GroupNumber: maxGroup + i + 1, Capacity: demand.Capacity,
				Gender: demand.Gender, ProfessorID: assignment.ProfessorID,
				ClassroomID: assignment.ClassroomID, DayOfWeek: assignment.DayOfWeek,
				StartTime: assignment.StartTime, EndTime: assignment.EndTime,
			})
		}
		supply := SchedSupplyInput{
			TermID: term.ID, CourseID: courseID,
			OwnerDepartmentID: ownerDepartmentID, IsSharedService: false, Drafts: drafts,
		}
		if isDept {
			if err := s.CheckSupplyScope(ctx, deptIDs, supply); err != nil {
				result.Skipped += len(courseAssignments)
				addError(fmt.Sprintf("درس «%s»: %s", firstDemand.Title, err.Error()))
				continue
			}
			profOK := true
			for _, draft := range drafts {
				if !s.ProfessorInDeptScope(ctx, deptIDs, draft.ProfessorID) {
					profOK = false
					break
				}
			}
			if !profOK {
				result.Skipped += len(courseAssignments)
				addError(fmt.Sprintf("درس «%s»: استاد خارج از دامنهٔ گروه‌های تحت مدیریت است.", firstDemand.Title))
				continue
			}
		}
		created, err := s.SupplyGroupDrafts(ctx, user, cookie, supply)
		if err != nil {
			result.Skipped += len(courseAssignments)
			addError(fmt.Sprintf("درس «%s»: %s", firstDemand.Title, err.Error()))
			continue
		}
		result.Applied += int(created.Created)
	}
	result.Message = fmt.Sprintf("مدل %s اعمال شد: %d گروه ساخته و %d تقاضا رد شد.", model, result.Applied, result.Skipped)
	return result, nil
}
