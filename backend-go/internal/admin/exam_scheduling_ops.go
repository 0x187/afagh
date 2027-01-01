// ═══ Exam seats + adjacent scheduling operations — parity follow-up ═══
//
// Ports the remaining upstream FINAL@0345388a operations that had no full
// Go equivalent yet:
//
//   - generateSeatAllocations (lib/exam-planning.ts + planSeatAllocation
//     in lib/exam-scheduler.ts): term-scoped seat generation with blockKey.
//   - listUndoableTransfersAction (admin/curriculum/actions/delete.ts).
//   - setOfferingCohortMergeAction (admin/scheduling/actions.ts).  Upstream
//     deliberately never writes the enrollment-targeting columns
//     entryYearStart/End, so the merge decision was lost on reload; here it
//     is persisted in dedicated cohortMerge* columns (migration 0198) and
//     the targeting columns stay untouched, exactly as upstream required.
//   - expertOverrideGrant (lib/scheduling-engine.ts): REVIEW-phase-only
//     room-grant reassignment by the education office.  Upstream had the
//     engine function but no caller; the endpoint/UI are new, the guards
//     and audit action are upstream's.
//   - Term-calendar persistence: upstream's TermCalendarTab edited
//     class/exam dates in client state only and never saved them.  The
//     save below writes academic_terms (Gregorian timestamps, Jalali
//     input) so session generation and the tabs read real stored dates.
//
// Every endpoint is tenant-strict: the active university must be known
// and every linked row must belong to it (fail-closed).
package admin

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

// ─────────────────────────── exam seat generation ───────────────────────────

// ExamSeatEntry is one REGISTERED enrollment competing for a seat.
type ExamSeatEntry struct {
	EnrollmentID int64
	StudentID    int64
	OfferingID   int64
}

// ExamSeatHall is one exam hall with its usable capacity.
type ExamSeatHall struct {
	ID       int64
	Capacity int
}

// ExamSeatPlanRow is one planned seat (upstream SeatPlan).
type ExamSeatPlanRow struct {
	EnrollmentID int64
	HallID       int64
	SeatNumber   int
	BlockKey     string
}

// examPlanSeatAllocation is upstream planSeatAllocation, verbatim in
// behaviour: entries sorted by (studentId, enrollmentId), halls by
// capacity descending, each student takes the next seat of the first
// hall that still has room, blockKey is "<hallId>-B<ceil(seat/30)>",
// and allocation stops at the first student who cannot be placed.
// The id tie-break on equal capacities only makes the upstream stable
// sort deterministic across database row orders.
func examPlanSeatAllocation(entries []ExamSeatEntry, halls []ExamSeatHall) []ExamSeatPlanRow {
	sorted := append([]ExamSeatEntry{}, entries...)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].StudentID != sorted[j].StudentID {
			return sorted[i].StudentID < sorted[j].StudentID
		}
		return sorted[i].EnrollmentID < sorted[j].EnrollmentID
	})
	hallsSorted := append([]ExamSeatHall{}, halls...)
	sort.Slice(hallsSorted, func(i, j int) bool {
		if hallsSorted[i].Capacity != hallsSorted[j].Capacity {
			return hallsSorted[i].Capacity > hallsSorted[j].Capacity
		}
		return hallsSorted[i].ID < hallsSorted[j].ID
	})
	out := []ExamSeatPlanRow{}
	counters := map[int64]int{}
	for _, e := range sorted {
		placed := false
		for _, h := range hallsSorted {
			used := counters[h.ID]
			if used >= h.Capacity {
				continue
			}
			seat := used + 1
			counters[h.ID] = seat
			out = append(out, ExamSeatPlanRow{
				EnrollmentID: e.EnrollmentID,
				HallID:       h.ID,
				SeatNumber:   seat,
				BlockKey:     fmt.Sprintf("%d-B%d", h.ID, (seat+29)/30),
			})
			placed = true
			break
		}
		if !placed {
			break // seats exhausted — the rest stay unallocated (upstream)
		}
	}
	return out
}

// ExamSeatSessionSummary is the per-session generation outcome.
type ExamSeatSessionSummary struct {
	SessionID int64  `json:"sessionId"`
	ExamDate  string `json:"examDate"`
	StartTime string `json:"startTime"`
	Allocated int    `json:"allocated"`
	HallsUsed int    `json:"hallsUsed"`
}

// ExamSeatGenerationResult mirrors upstream SeatAllocationSummary.
type ExamSeatGenerationResult struct {
	OK           bool                     `json:"ok"`
	TermID       int64                    `json:"termId"`
	SessionCount int                      `json:"sessionCount"`
	Allocated    int                      `json:"allocated"`
	PerSession   []ExamSeatSessionSummary `json:"perSession"`
	Message      string                   `json:"message"`
}

// GenerateExamSeatAllocations regenerates seat allocations for every
// exam session of the term (upstream generateSeatAllocations): one
// transaction, advisory lock 'exam_seats', only REGISTERED enrollments
// of the offerings whose EXAM schedule row matches the session's
// (Jalali date, start time).  Sessions with no matched offering keep
// their existing allocations, exactly as upstream; a matched session's
// allocations are fully replaced even when nobody is registered.
func (s *Service) GenerateExamSeatAllocations(ctx context.Context, user *session.User, cookie string, termID int64) (*ExamSeatGenerationResult, error) {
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
	if err := schedAdvisoryLock(ctx, tx, "exam_seats", term.ID, 0); err != nil {
		return nil, err
	}
	if _, err := examAssertTerm(ctx, tx, uniID, term.ID); err != nil {
		return nil, err
	}

	type seatSession struct {
		id        int64
		examDate  string
		startTime string
	}
	sessions := []seatSession{}
	srows, err := tx.Query(ctx, `
		select id, "examDate", left("startTime"::text,5) from exam_sessions
		 where "termId" = $1 and "universityId" = $2
		 order by "examDate", "startTime", id`, term.ID, uniID)
	if err != nil {
		return nil, err
	}
	for srows.Next() {
		var row seatSession
		if err := srows.Scan(&row.id, &row.examDate, &row.startTime); err != nil {
			srows.Close()
			return nil, err
		}
		sessions = append(sessions, row)
	}
	if err := srows.Err(); err != nil {
		srows.Close()
		return nil, err
	}
	srows.Close()

	halls := []ExamSeatHall{}
	hrows, err := tx.Query(ctx, `
		select id, coalesce("totalCapacity", coalesce("rowsCount",0) * coalesce("colsCount",0), 0)
		  from exam_halls where "universityId" = $1`, uniID)
	if err != nil {
		return nil, err
	}
	for hrows.Next() {
		var h ExamSeatHall
		if err := hrows.Scan(&h.ID, &h.Capacity); err != nil {
			hrows.Close()
			return nil, err
		}
		halls = append(halls, h)
	}
	if err := hrows.Err(); err != nil {
		hrows.Close()
		return nil, err
	}
	hrows.Close()

	// EXAM schedule rows of the term, matched in Go on the normalized
	// Jalali label like upstream (the date column stores a Jalali label;
	// legacy Gregorian labels normalize through examNormalizeStoredDate).
	type examScheduleRow struct {
		offeringID int64
		date       string
		startTime  string
	}
	schedRows := []examScheduleRow{}
	orows, err := tx.Query(ctx, `
		select sc."offeringId", to_char(sc."examDate",'YYYY-MM-DD'),
		       coalesce(left(sc."startTime"::text,5),'')
		  from schedules sc
		  join course_offerings o on o.id = sc."offeringId" and o."universityId" = $2
		 where sc."scheduleType" = 'EXAM' and o."termId" = $1
		   and sc."examDate" is not null`, term.ID, uniID)
	if err != nil {
		return nil, err
	}
	for orows.Next() {
		var row examScheduleRow
		var rawDate *string
		if err := orows.Scan(&row.offeringID, &rawDate, &row.startTime); err != nil {
			orows.Close()
			return nil, err
		}
		if rawDate == nil {
			continue
		}
		normalized, ok := examNormalizeStoredDate(*rawDate)
		if !ok {
			continue
		}
		row.date = normalized
		schedRows = append(schedRows, row)
	}
	if err := orows.Err(); err != nil {
		orows.Close()
		return nil, err
	}
	orows.Close()

	perSession := []ExamSeatSessionSummary{}
	totalAllocated := 0
	for _, sess := range sessions {
		sessionDate, ok := examNormalizeStoredDate(sess.examDate)
		matched := []int64{}
		if ok {
			seen := map[int64]bool{}
			for _, row := range schedRows {
				if row.date == sessionDate && row.startTime == sess.startTime && !seen[row.offeringID] {
					seen[row.offeringID] = true
					matched = append(matched, row.offeringID)
				}
			}
		}
		allocated, hallsUsed := 0, 0
		if len(matched) > 0 {
			entries := []ExamSeatEntry{}
			erows, err := tx.Query(ctx, `
				select id, "studentId", "offeringId" from enrollments
				 where "offeringId" = any($1) and status = 'REGISTERED'`, matched)
			if err != nil {
				return nil, err
			}
			for erows.Next() {
				var e ExamSeatEntry
				if err := erows.Scan(&e.EnrollmentID, &e.StudentID, &e.OfferingID); err != nil {
					erows.Close()
					return nil, err
				}
				entries = append(entries, e)
			}
			if err := erows.Err(); err != nil {
				erows.Close()
				return nil, err
			}
			erows.Close()

			plan := examPlanSeatAllocation(entries, halls)
			if _, err := tx.Exec(ctx, `delete from seat_allocations where "sessionId" = $1`, sess.id); err != nil {
				return nil, err
			}
			usedHalls := map[int64]bool{}
			for _, p := range plan {
				if _, err := tx.Exec(ctx, `
					insert into seat_allocations
					  ("enrollmentId","sessionId","hallId","seatNumber","blockKey","universityId")
					values ($1,$2,$3,$4,$5,$6)`,
					p.EnrollmentID, sess.id, p.HallID, p.SeatNumber, p.BlockKey, uniID); err != nil {
					return nil, err
				}
				usedHalls[p.HallID] = true
			}
			allocated = len(plan)
			hallsUsed = len(usedHalls)
			totalAllocated += allocated
		}
		perSession = append(perSession, ExamSeatSessionSummary{
			SessionID: sess.id, ExamDate: sess.examDate, StartTime: sess.startTime,
			Allocated: allocated, HallsUsed: hallsUsed,
		})
	}

	actorID := user.ID
	schedAuditTx(ctx, tx, &actorID, "EXAM_SEATS_ALLOCATED", "academic_term", term.ID, map[string]any{
		"sessionCount": len(sessions), "allocated": totalAllocated,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &ExamSeatGenerationResult{
		OK: true, TermID: term.ID, SessionCount: len(sessions),
		Allocated: totalAllocated, PerSession: perSession,
		Message: fmt.Sprintf("%d صندلی در %d سشن تخصیص یافت.", totalAllocated, len(sessions)),
	}, nil
}

// ─────────────────────────── undoable catalog transfers ───────────────────────────

// UndoableTransfer is one DRAFT version created by a deep copy (upstream
// UndoableTransfer).  Undoing it is the existing guarded delete.
type UndoableTransfer struct {
	ID          int64   `json:"id"`
	VersionCode string  `json:"versionCode"`
	Title       string  `json:"title"`
	MajorName   string  `json:"majorName"`
	SourceNote  *string `json:"sourceNote"`
	CreatedAt   *string `json:"createdAt"`
	CourseCount int     `json:"courseCount"`
}

// undoableTransferNotePrefix is the CREATE_REVISION decision note a deep
// copy writes («کپی از نسخهٔ …»); R+1 revisions («ویرایش از نسخهٔ …») are
// deliberately excluded, as upstream.
const undoableTransferNotePrefix = "کپی از نسخهٔ"

func isUndoableTransferNote(note *string) bool {
	return note != nil && strings.HasPrefix(*note, undoableTransferNotePrefix)
}

// ListUndoableTransfers mirrors listUndoableTransfersAction: editors
// only, active university required (fail-closed, no NULL branch), DRAFT
// versions of that university whose CREATE_REVISION note marks a deep
// copy, newest first, at most 25.
func (s *Service) ListUndoableTransfers(ctx context.Context, user *session.User, cookie string) ([]UndoableTransfer, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select cv.id, cv."versionCode", cv.title, m.name,
		       to_char(cv."createdAt",'YYYY-MM-DD"T"HH24:MI:SS'),
		       (select ca."decisionNote" from curriculum_approvals ca
		         where ca."curriculumVersionId" = cv.id
		           and ca."approvalType" = 'CREATE_REVISION'
		         order by ca.id limit 1),
		       (select count(*)::int from curriculum_courses cc
		         where cc."curriculumVersionId" = cv.id)
		  from curriculum_versions cv
		  join majors m on m.id = cv."majorId"
		 where cv."universityId" = $1
		   and cv.status = 'DRAFT'
		   and exists (
		     select 1 from curriculum_approvals ca2
		      where ca2."curriculumVersionId" = cv.id
		        and ca2."approvalType" = 'CREATE_REVISION'
		        and ca2."decisionNote" like $2)
		 order by cv.id desc
		 limit 25`, uniID, undoableTransferNotePrefix+"%")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []UndoableTransfer{}
	for rows.Next() {
		var r UndoableTransfer
		if err := rows.Scan(&r.ID, &r.VersionCode, &r.Title, &r.MajorName,
			&r.CreatedAt, &r.SourceNote, &r.CourseCount); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// ─────────────────────────── offering cohort merge ───────────────────────────

// OfferingCohortMergeInput is setOfferingCohortMergeAction's payload.
type OfferingCohortMergeInput struct {
	OfferingID int64 `json:"offeringId"`
	Merge      bool  `json:"merge"`
}

// OfferingCohortMergeResult reports the stored merge decision.  The
// entry-year range is informational (from the offering's enrolled
// students, as upstream computed it); it is never written into the
// enrollment-targeting entryYearStart/End columns.
type OfferingCohortMergeResult struct {
	OfferingID     int64  `json:"offeringId"`
	Merged         bool   `json:"merged"`
	EntryYearStart *int   `json:"entryYearStart"`
	EntryYearEnd   *int   `json:"entryYearEnd"`
	CohortTitle    string `json:"cohortTitle"`
	Message        string `json:"message"`
}

// cohortMergeTitle is upstream's merged cohort label.
func cohortMergeTitle(from, to int) string {
	if from == to {
		return fmt.Sprintf("نیمسال ورود %d (ادغام مهر و بهمن)", from)
	}
	return fmt.Sprintf("نیمسال‌های ورود %d–%d (ادغام‌شده)", from, to)
}

// cohortYearRange reduces enrolled entry years to [min,max]; ok=false
// when no usable year exists (upstream's error case).
func cohortYearRange(years []int) (int, int, bool) {
	from, to, found := 0, 0, false
	for _, y := range years {
		if y <= 0 {
			continue
		}
		if !found || y < from {
			from = y
		}
		if !found || y > to {
			to = y
		}
		found = true
	}
	return from, to, found
}

// SetOfferingCohortMerge mirrors setOfferingCohortMergeAction's guards
// (editors + dept heads scoped to their departments) and range
// computation, and additionally persists the decision in the dedicated
// cohortMerge* columns so it survives reload — upstream's toggle only
// changed client state because writing entryYearStart/End would have
// changed enrollment targeting.
func (s *Service) SetOfferingCohortMerge(ctx context.Context, user *session.User, cookie string, in OfferingCohortMergeInput) (*OfferingCohortMergeResult, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingViewerRoles)
	if err != nil {
		return nil, err
	}
	if in.OfferingID <= 0 {
		return nil, errors.New("ارائه یافت نشد.")
	}
	isDept, deptIDs := s.DeptHeadScope(ctx, user)

	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var courseDeptID *int64
	var termID int64
	err = tx.QueryRow(ctx, `
		select c."departmentId", o."termId"
		  from course_offerings o
		  join courses c on c.id = o."courseId"
		 where o.id = $1 and o."universityId" = $2
		 for update of o`, in.OfferingID, uniID).Scan(&courseDeptID, &termID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("ارائه یافت نشد.")
	}
	if err != nil {
		return nil, err
	}
	if isDept && (courseDeptID == nil || !deptSet(deptIDs)[*courseDeptID]) {
		return nil, errors.New("این درس در گروه‌های تحت مدیریت شما نیست.")
	}

	actorID := user.ID
	if !in.Merge {
		if _, err := tx.Exec(ctx, `
			update course_offerings
			   set "cohortMerged" = 0, "cohortMergeFrom" = null, "cohortMergeTo" = null
			 where id = $1`, in.OfferingID); err != nil {
			return nil, err
		}
		schedAuditTx(ctx, tx, &actorID, "SCHEDULING_COHORT_MERGE_CLEARED", "course_offering", in.OfferingID, map[string]any{
			"termId": termID,
		})
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &OfferingCohortMergeResult{
			OfferingID: in.OfferingID, Merged: false,
			Message: "ارائه به حالت تک‌نیمسال برگشت.",
		}, nil
	}

	years := []int{}
	yrows, err := tx.Query(ctx, `
		select st."entryYear" from enrollments e
		  join students st on st.id = e."studentId"
		 where e."offeringId" = $1`, in.OfferingID)
	if err != nil {
		return nil, err
	}
	for yrows.Next() {
		var year *int
		if err := yrows.Scan(&year); err != nil {
			yrows.Close()
			return nil, err
		}
		if year != nil {
			years = append(years, *year)
		}
	}
	if err := yrows.Err(); err != nil {
		yrows.Close()
		return nil, err
	}
	yrows.Close()
	from, to, ok := cohortYearRange(years)
	if !ok {
		return nil, errors.New("برای این ارائه دانشجوی ثبت‌نام‌شده‌ای نیست؛ بازهٔ ورودی قابل تعیین نیست.")
	}
	if _, err := tx.Exec(ctx, `
		update course_offerings
		   set "cohortMerged" = 1, "cohortMergeFrom" = $2, "cohortMergeTo" = $3
		 where id = $1`, in.OfferingID, from, to); err != nil {
		return nil, err
	}
	schedAuditTx(ctx, tx, &actorID, "SCHEDULING_COHORT_MERGE_SET", "course_offering", in.OfferingID, map[string]any{
		"termId": termID, "entryYearStart": from, "entryYearEnd": to,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &OfferingCohortMergeResult{
		OfferingID: in.OfferingID, Merged: true,
		EntryYearStart: &from, EntryYearEnd: &to,
		CohortTitle: cohortMergeTitle(from, to),
		Message:     "این ارائه برای هر دو نیمسال ورود (مهر و بهمن) اعلام شد.",
	}, nil
}

// ─────────────────────────── expert grant override ───────────────────────────

// ExpertOverrideGrantInput is expertOverrideGrant's payload.
type ExpertOverrideGrantInput struct {
	TermID         int64  `json:"termId"`
	ClassroomID    int64  `json:"classroomId"`
	Shift          string `json:"shift"`
	ToDepartmentID int64  `json:"toDepartmentId"`
}

// ExpertOverrideGrantResult reports the reassignment and the refreshed
// grant list.
type ExpertOverrideGrantResult struct {
	TermID                    int64                     `json:"termId"`
	ClassroomID               int64                     `json:"classroomId"`
	Shift                     string                    `json:"shift"`
	PreviousOwnerDepartmentID *int64                    `json:"previousOwnerDepartmentId"`
	ToDepartmentID            int64                     `json:"toDepartmentId"`
	Grants                    *SchedulingRoomGrantsData `json:"grants"`
	Message                   string                    `json:"message"`
}

// expertOverridePhaseError is upstream's REVIEW-only guard.
func expertOverridePhaseError(phase string) error {
	if phase != "REVIEW" {
		return fmt.Errorf("Override فقط در فاز REVIEW ممکن است (فعلی: %s).", phase)
	}
	return nil
}

// ExpertOverrideGrant reassigns one (term, classroom, shift) room grant
// to another department, education-office only and only in the REVIEW
// phase (upstream expertOverrideGrant): advisory lock 'sched_expert',
// upsert ALLOCATED with releasedAt cleared, audit
// SCHEDULING_EXPERT_GRANT_OVERRIDE on the classroom.
func (s *Service) ExpertOverrideGrant(ctx context.Context, user *session.User, cookie string, in ExpertOverrideGrantInput) (*ExpertOverrideGrantResult, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	shifts, err := schedulingNormalizeShifts(SchedulingRoomGrantInput{Shift: in.Shift})
	if err != nil {
		return nil, err
	}
	if len(shifts) != 1 {
		return nil, errors.New("برای Override دقیقاً یک شیفت انتخاب کنید.")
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
	if err := schedAdvisoryLock(ctx, tx, "sched_expert", term.ID, in.ClassroomID); err != nil {
		return nil, err
	}
	if _, err := examAssertTerm(ctx, tx, uniID, term.ID); err != nil {
		return nil, err
	}
	_, phase := schedStateOfTerm(ctx, tx, term.ID)
	if err := expertOverridePhaseError(phase); err != nil {
		return nil, err
	}
	if err := schedulingAssertRoomAndDept(ctx, tx, uniID, in.ClassroomID, in.ToDepartmentID); err != nil {
		return nil, err
	}
	var previousOwnerID *int64
	err = tx.QueryRow(ctx, `
		select "ownerDepartmentId" from scheduling_room_grants
		 where "termId" = $1 and "classroomId" = $2 and shift = $3
		   and ("universityId" = $4 or "universityId" is null)
		 for update`, term.ID, in.ClassroomID, shift, uniID).Scan(&previousOwnerID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		insert into scheduling_room_grants (
		  "termId", "classroomId", shift, "ownerDepartmentId", status,
		  "releasedAt", "releasedByStaffId", "universityId")
		values ($1,$2,$3,$4,'ALLOCATED',null,null,$5)
		on conflict ("termId", "classroomId", shift) do update
		   set "ownerDepartmentId" = excluded."ownerDepartmentId",
		       status = 'ALLOCATED', "releasedAt" = null,
		       "releasedByStaffId" = null, "universityId" = excluded."universityId"`,
		term.ID, in.ClassroomID, shift, in.ToDepartmentID, uniID); err != nil {
		return nil, err
	}
	actorID := user.ID
	schedAuditTx(ctx, tx, &actorID, "SCHEDULING_EXPERT_GRANT_OVERRIDE", "classroom", in.ClassroomID, map[string]any{
		"termId": term.ID, "shift": shift, "toDepartmentId": in.ToDepartmentID,
		"previousOwnerId": previousOwnerID,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	grants, err := s.GetSchedulingRoomGrants(ctx, user, cookie, term.ID)
	if err != nil {
		return nil, err
	}
	return &ExpertOverrideGrantResult{
		TermID: term.ID, ClassroomID: in.ClassroomID, Shift: shift,
		PreviousOwnerDepartmentID: previousOwnerID,
		ToDepartmentID:            in.ToDepartmentID,
		Grants:                    grants,
		Message:                   "سهمیهٔ سالن توسط کارشناس آموزش بازتخصیص یافت.",
	}, nil
}

// ─────────────────────────── term-calendar persistence ───────────────────────────

// SchedulingTermCalendarInput is the editable term calendar: Jalali
// YYYY/MM/DD labels, empty string clears the stored date.  WeeksCount
// nil leaves the stored value untouched.
type SchedulingTermCalendarInput struct {
	TermID         int64  `json:"termId"`
	ClassStartDate string `json:"classStartDate"`
	ClassEndDate   string `json:"classEndDate"`
	ExamStartDate  string `json:"examStartDate"`
	ExamEndDate    string `json:"examEndDate"`
	WeeksCount     *int   `json:"weeksCount"`
}

type termCalendarDates struct {
	classStart, classEnd, examStart, examEnd *string // Gregorian YYYY-MM-DD
}

// validateTermCalendarInput parses the Jalali labels and enforces pair
// ordering; empty labels clear the date.
func validateTermCalendarInput(in SchedulingTermCalendarInput) (termCalendarDates, error) {
	var out termCalendarDates
	fields := []struct {
		label string
		raw   string
		dst   **string
	}{
		{"شروع کلاس‌ها", in.ClassStartDate, &out.classStart},
		{"پایان کلاس‌ها", in.ClassEndDate, &out.classEnd},
		{"شروع امتحانات", in.ExamStartDate, &out.examStart},
		{"پایان امتحانات", in.ExamEndDate, &out.examEnd},
	}
	jalaliLabels := map[string]string{}
	for _, f := range fields {
		if strings.TrimSpace(f.raw) == "" {
			continue
		}
		normalized, _, err := examParseJalaliDateStrict(f.raw)
		if err != nil {
			return out, fmt.Errorf("تاریخ %s نامعتبر است؛ شمسی و به شکل YYYY/MM/DD وارد کنید.", f.label)
		}
		jalaliLabels[f.label] = normalized
		var y, m, d int
		if _, err := fmt.Sscanf(normalized, "%d/%d/%d", &y, &m, &d); err != nil {
			return out, fmt.Errorf("تاریخ %s نامعتبر است.", f.label)
		}
		g := jalali.ToGregorian(y, m, d)
		gregorian := fmt.Sprintf("%04d-%02d-%02d", g.Y, g.M, g.D)
		*f.dst = &gregorian
	}
	if a, b := jalaliLabels["شروع کلاس‌ها"], jalaliLabels["پایان کلاس‌ها"]; a != "" && b != "" && b < a {
		return out, errors.New("پایان کلاس‌ها باید بعد از شروع کلاس‌ها باشد.")
	}
	if a, b := jalaliLabels["شروع امتحانات"], jalaliLabels["پایان امتحانات"]; a != "" && b != "" && b < a {
		return out, errors.New("پایان امتحانات باید بعد از شروع امتحانات باشد.")
	}
	if a, b := jalaliLabels["شروع کلاس‌ها"], jalaliLabels["پایان امتحانات"]; a != "" && b != "" && b < a {
		return out, errors.New("پایان امتحانات نمی‌تواند پیش از شروع کلاس‌ها باشد.")
	}
	if in.WeeksCount != nil && (*in.WeeksCount < 1 || *in.WeeksCount > 30) {
		return out, errors.New("تعداد هفته‌های ترم باید بین ۱ تا ۳۰ باشد.")
	}
	return out, nil
}

// SaveSchedulingTermCalendar persists the term-calendar dates on
// academic_terms (editors only, tenant-strict).  Stored values are
// Gregorian timestamps like every other term date; the returned view
// carries both Gregorian and derived Jalali labels.
func (s *Service) SaveSchedulingTermCalendar(ctx context.Context, user *session.User, cookie string, in SchedulingTermCalendarInput) (*SchedulingTabsTermCalendar, error) {
	uniID, err := s.examSchedulingUniversity(ctx, user, cookie, examSchedulingEditorRoles)
	if err != nil {
		return nil, err
	}
	dates, err := validateTermCalendarInput(in)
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
	if _, err := examAssertTerm(ctx, tx, uniID, term.ID); err != nil {
		return nil, err
	}
	tag, err := tx.Exec(ctx, `
		update academic_terms
		   set "classStartDate" = $3::timestamp, "classEndDate" = $4::timestamp,
		       "examStartDate" = $5::timestamp, "examEndDate" = $6::timestamp,
		       "weeksCount" = coalesce($7, "weeksCount")
		 where id = $1 and "universityId" = $2`,
		term.ID, uniID, dates.classStart, dates.classEnd, dates.examStart, dates.examEnd, in.WeeksCount)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, errors.New("نیمسال یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	actorID := user.ID
	schedAuditTx(ctx, tx, &actorID, "TERM_CALENDAR_UPDATED", "academic_term", term.ID, map[string]any{
		"classStartDate": dates.classStart, "classEndDate": dates.classEnd,
		"examStartDate": dates.examStart, "examEndDate": dates.examEnd,
		"weeksCount": in.WeeksCount,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return s.loadSchedulingTermCalendar(ctx, uniID, term)
}

// loadSchedulingTermCalendar reads the stored term calendar view.
func (s *Service) loadSchedulingTermCalendar(ctx context.Context, uniID int64, term *examTermInfo) (*SchedulingTabsTermCalendar, error) {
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
	return &cal, nil
}
