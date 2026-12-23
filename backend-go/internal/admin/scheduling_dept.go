// ═══ Dept-head (مدیر گروه) scope for the scheduling suite ═══
//
// Port of deptHeadScope + the workspace scoping in
// afagh-next/src/app/admin/scheduling/actions.ts (used by
// /group-manager/scheduling): a user whose only scheduling role is
// DEP_HEAD (not ADMIN/EDU_EXPERT) sees and supplies only the courses of
// the departments they head; phase transitions, session generation and
// room-quota allocation stay with the education office.
package admin

import (
	"context"
	"errors"

	"backend-go/internal/session"
)

// DeptHeadScope port of deptHeadScope + headedDepartments (fail-closed:
// no staff record or no staff university ⇒ no departments).
func (s *Service) DeptHeadScope(ctx context.Context, user *session.User) (bool, []int64) {
	isHead, isEditor := false, false
	for _, r := range user.Roles {
		if r == "DEP_HEAD" {
			isHead = true
		}
		if r == "ADMIN" || r == "EDU_EXPERT" {
			isEditor = true
		}
	}
	if !isHead || isEditor {
		return false, nil
	}
	var staffID int64
	var ownDeptID, uniID *int64
	err := s.DB.Pool.QueryRow(ctx, `
		select id, "departmentId", "universityId" from staff where "userId" = $1 limit 1`, user.ID).
		Scan(&staffID, &ownDeptID, &uniID)
	if err != nil || uniID == nil || *uniID <= 0 {
		return true, []int64{}
	}
	deptIDs := []int64{}
	rows, err := s.DB.Pool.Query(ctx, `
		select id from departments
		 where "headStaffId" = $1 and "universityId" = $2
		   and ("isActive" = 1 or "isActive" is null)
		 order by name`, staffID, *uniID)
	if err == nil {
		for rows.Next() {
			var id int64
			if rows.Scan(&id) == nil {
				deptIDs = append(deptIDs, id)
			}
		}
		rows.Close()
	}
	if len(deptIDs) > 0 {
		return true, deptIDs
	}
	if ownDeptID != nil {
		var id int64
		if err := s.DB.Pool.QueryRow(ctx, `
			select id from departments where id = $1 and "universityId" = $2 limit 1`,
			*ownDeptID, *uniID).Scan(&id); err == nil {
			return true, []int64{id}
		}
	}
	return true, []int64{}
}

func deptSet(deptIDs []int64) map[int64]bool {
	out := map[int64]bool{}
	for _, id := range deptIDs {
		out[id] = true
	}
	return out
}

// ScopeDemandsToDepts port of scopeDemandsToDepts (planning-core.ts).
func ScopeDemandsToDepts(demands []SchedDemand, deptIDs []int64) []SchedDemand {
	if len(deptIDs) == 0 {
		return []SchedDemand{}
	}
	allowed := deptSet(deptIDs)
	out := []SchedDemand{}
	for _, d := range demands {
		if d.CourseDeptID != nil && allowed[*d.CourseDeptID] {
			out = append(out, d)
		}
	}
	return out
}

// ScopeSchedulingWorkspace filters a full workspace down to a dept head's
// departments: professors (own + shared-service teachers of own majors),
// classrooms (own faculty/department/allocated), demands, approved
// offerings, makeup sessions, sessions and programs.
func (s *Service) ScopeSchedulingWorkspace(ctx context.Context, w *SchedulingWorkspace, deptIDs []int64) {
	allowed := deptSet(deptIDs)

	// Own majors (for programs + shared-service professors).
	majorIDs := []int64{}
	if len(deptIDs) > 0 {
		rows, err := s.DB.Pool.Query(ctx, `
			select id from majors where "departmentId" = any($1::int[])`, deptIDs)
		if err == nil {
			for rows.Next() {
				var id int64
				if rows.Scan(&id) == nil {
					majorIDs = append(majorIDs, id)
				}
			}
			rows.Close()
		}
	}

	// Professors: own departments + teachers of own majors' curriculum.
	if len(deptIDs) == 0 {
		w.Professors = []SchedProfessorOption{}
	} else {
		keep := map[int64]bool{}
		rows, err := s.DB.Pool.Query(ctx, `
			select id from staff where "departmentId" = any($1::int[])`, deptIDs)
		if err == nil {
			for rows.Next() {
				var id int64
				if rows.Scan(&id) == nil {
					keep[id] = true
				}
			}
			rows.Close()
		}
		if len(majorIDs) > 0 {
			srows, err := s.DB.Pool.Query(ctx, `
				select distinct o."professorId"
				  from course_offerings o
				  join curriculum_courses cc on cc."courseId" = o."courseId"
				  join curriculum_versions cv on cv.id = cc."curriculumVersionId"
				 where cv."majorId" = any($1::int[]) and o."professorId" is not null`, majorIDs)
			if err == nil {
				for srows.Next() {
					var id int64
					if srows.Scan(&id) == nil {
						keep[id] = true
					}
				}
				srows.Close()
			}
		}
		profs := []SchedProfessorOption{}
		for _, p := range w.Professors {
			if keep[p.ID] {
				profs = append(profs, p)
			}
		}
		w.Professors = profs
	}

	// Classrooms: own faculty, own department, or allocated to own dept.
	{
		facIDs := map[int64]bool{}
		roomFac := map[int64]*int64{}
		roomDept := map[int64]*int64{}
		if len(deptIDs) > 0 {
			rows, err := s.DB.Pool.Query(ctx, `
				select "facultyId" from departments
				 where id = any($1::int[]) and "facultyId" is not null`, deptIDs)
			if err == nil {
				for rows.Next() {
					var id int64
					if rows.Scan(&id) == nil {
						facIDs[id] = true
					}
				}
				rows.Close()
			}
			rrows, err := s.DB.Pool.Query(ctx, `
				select id, "facultyId", "departmentId" from classrooms`)
			if err == nil {
				for rrows.Next() {
					var id int64
					var fac, dep *int64
					if rrows.Scan(&id, &fac, &dep) == nil {
						roomFac[id] = fac
						roomDept[id] = dep
					}
				}
				rrows.Close()
			}
		}
		myAllocated := map[int64]bool{}
		if w.SelectedTermID != nil && len(deptIDs) > 0 {
			grows, err := s.DB.Pool.Query(ctx, `
				select "classroomId" from scheduling_room_grants
				 where "termId" = $1 and "ownerDepartmentId" = any($2::int[])
				   and coalesce(status,'ALLOCATED') = 'ALLOCATED'`, *w.SelectedTermID, deptIDs)
			if err == nil {
				for grows.Next() {
					var id int64
					if grows.Scan(&id) == nil {
						myAllocated[id] = true
					}
				}
				grows.Close()
			}
		}
		rooms := []SchedClassroomOption{}
		roomIDs := map[int64]bool{}
		for _, r := range w.Classrooms {
			fac, dep := roomFac[r.ID], roomDept[r.ID]
			if (fac != nil && facIDs[*fac]) || (dep != nil && allowed[*dep]) || myAllocated[r.ID] {
				rooms = append(rooms, r)
				roomIDs[r.ID] = true
			}
		}
		w.Classrooms = rooms
		alloc := []int64{}
		for _, id := range w.AllocatedRoomIDs {
			if roomIDs[id] {
				alloc = append(alloc, id)
			}
		}
		w.AllocatedRoomIDs = alloc
	}

	// Demands and everything keyed by offering.
	w.Demands = ScopeDemandsToDepts(w.Demands, deptIDs)
	offIDs := map[int64]bool{}
	for _, d := range w.Demands {
		offIDs[d.OfferingID] = true
	}
	approved := []SchedApprovedOffering{}
	for _, o := range w.ApprovedOfferings {
		if offIDs[o.OfferingID] {
			approved = append(approved, o)
		}
	}
	w.ApprovedOfferings = approved
	makeup := []SchedMakeupSession{}
	if len(offIDs) > 0 && len(w.MakeupSessions) > 0 {
		ids := make([]int64, 0, len(offIDs))
		for id := range offIDs {
			ids = append(ids, id)
		}
		keep := map[int64]bool{}
		mrows, err := s.DB.Pool.Query(ctx, `
			select id from class_sessions
			 where "isMakeUpSession" = 1 and "offeringId" = any($1::int[])`, ids)
		if err == nil {
			for mrows.Next() {
				var id int64
				if mrows.Scan(&id) == nil {
					keep[id] = true
				}
			}
			mrows.Close()
		}
		for _, m := range w.MakeupSessions {
			if keep[m.ID] {
				makeup = append(makeup, m)
			}
		}
	}
	w.MakeupSessions = makeup
	sessions := map[int64]SchedOfferingSessionSummary{}
	total := 0
	for id, sum := range w.SessionsByOffering {
		if offIDs[id] {
			sessions[id] = sum
			total += sum.Total
		}
	}
	w.SessionsByOffering = sessions
	w.SessionsTotal = total

	// Programs: only own departments' majors (when any exist).
	if len(majorIDs) > 0 {
		majorSet := deptSet(majorIDs)
		programs := []SchedProgramOption{}
		for _, p := range w.Programs {
			if majorSet[p.ID] {
				programs = append(programs, p)
			}
		}
		if len(programs) > 0 {
			w.Programs = programs
		}
	}

	// Departments list: own only.
	depts := []map[string]any{}
	for _, d := range w.Departments {
		if id, ok := d["id"].(int64); ok && allowed[id] {
			depts = append(depts, d)
		}
	}
	w.Departments = depts
}

// CheckCurriculumProgramScope port of the dept-head guard in
// getCurriculumDemandsAction.
func (s *Service) CheckCurriculumProgramScope(ctx context.Context, deptIDs []int64, programID int64) error {
	if len(deptIDs) == 0 {
		return errors.New("این رشته در دپارتمان‌های تحت مدیریت شما نیست.")
	}
	var ok bool
	err := s.DB.Pool.QueryRow(ctx, `
		select exists(
		  select 1 from majors where id = $1 and "departmentId" = any($2::int[])
		) or exists(
		  select 1 from curriculum_versions cv
		  join curriculum_courses cc on cc."curriculumVersionId" = cv.id
		  join courses c on c.id = cc."courseId"
		  where cv."majorId" = $1 and c."departmentId" = any($2::int[])
		)`, programID, deptIDs).Scan(&ok)
	if err != nil || !ok {
		return errors.New("این رشته در دپارتمان‌های تحت مدیریت شما نیست.")
	}
	return nil
}

// CheckSupplyScope port of the dept-head guards in supplyGroupDraftsAction.
func (s *Service) CheckSupplyScope(ctx context.Context, deptIDs []int64, px SchedSupplyInput) error {
	allowed := deptSet(deptIDs)
	if !allowed[px.OwnerDepartmentID] {
		return errors.New("فقط برای گروه‌های تحت مدیریت خودتان مجاز هستید.")
	}
	var courseDept *int64
	if err := s.DB.Pool.QueryRow(ctx, `
		select "departmentId" from courses where id = $1 limit 1`, px.CourseID).Scan(&courseDept); err != nil {
		return errors.New("این درس متعلق به گروه‌های تحت مدیریت شما نیست.")
	}
	if courseDept == nil || !allowed[*courseDept] {
		return errors.New("این درس متعلق به گروه‌های تحت مدیریت شما نیست.")
	}
	return nil
}

// ProfessorInDeptScope reports whether a professor belongs to the dept
// head's departments or teaches their majors' curriculum (shared service).
func (s *Service) ProfessorInDeptScope(ctx context.Context, deptIDs []int64, professorID int64) bool {
	if len(deptIDs) == 0 || professorID <= 0 {
		return false
	}
	var ok bool
	err := s.DB.Pool.QueryRow(ctx, `
		select exists(
		  select 1 from staff where id = $1 and "departmentId" = any($2::int[])
		) or exists(
		  select 1 from course_offerings o
		  join curriculum_courses cc on cc."courseId" = o."courseId"
		  join curriculum_versions cv on cv.id = cc."curriculumVersionId"
		  join majors m on m.id = cv."majorId"
		  where o."professorId" = $1 and m."departmentId" = any($2::int[])
		)`, professorID, deptIDs).Scan(&ok)
	return err == nil && ok
}
