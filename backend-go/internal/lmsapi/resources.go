// ═══ LMS pull resources — port of app/api/lms/[resource]/route.ts ═══
// Every query carries universityId = scope.UniversityID (tenant boundary).
package lmsapi

import (
	"backend-go/internal/pii"
	"context"
	"fmt"
	"strconv"
	"strings"
)

type term struct {
	ID        int64
	TermCode  string
	Title     string
	IsCurrent *int
}

// resolveTerms ports resolveTerms: always scoped to the token's university.
func (s *Service) resolveTerms(ctx context.Context, termParam, currentParam string, universityID int64) []term {
	termParam = strings.TrimSpace(termParam)
	where := `"universityId" = $1`
	args := []any{universityID}
	switch {
	case termParam != "" && !strings.EqualFold(termParam, "current"):
		where += ` and "termCode" = $2`
		args = append(args, termParam)
	case termParam == "":
		if currentParam == "1" {
			where += ` and "isCurrent" = 1`
		}
	default:
		where += ` and "isCurrent" = 1`
	}
	rows, err := s.Pool.Query(ctx, `
		select id, "termCode", title, "isCurrent" from academic_terms
		 where `+where+` order by id desc limit 60`, args...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []term
	for rows.Next() {
		var t term
		if rows.Scan(&t.ID, &t.TermCode, &t.Title, &t.IsCurrent) == nil {
			out = append(out, t)
		}
	}
	return out
}

func termIDs(terms []term) []int64 {
	ids := make([]int64, len(terms))
	for i, t := range terms {
		ids[i] = t.ID
	}
	return ids
}

func pageOf(rows []map[string]any, limit, offset int) []map[string]any {
	if offset >= len(rows) {
		return []map[string]any{}
	}
	end := offset + limit
	if end > len(rows) {
		end = len(rows)
	}
	return rows[offset:end]
}

// Terms ports resource=terms.
func (s *Service) Terms(ctx context.Context, scope *Scope, q map[string]string, limit, offset int) []map[string]any {
	terms := s.resolveTerms(ctx, q["term"], q["current"], scope.UniversityID)
	out := []map[string]any{}
	for _, t := range terms {
		out = append(out, map[string]any{
			"id": t.ID, "termCode": t.TermCode, "title": t.Title,
			"isCurrent":      t.IsCurrent != nil && *t.IsCurrent == 1,
			"universityCode": scope.UniversityCode,
		})
	}
	return pageOf(out, limit, offset)
}

type offering struct {
	ID            int64
	TermID        int64
	GroupNumber   *int
	Capacity      *int
	EnrolledCount *int
	CourseCode    string
	CourseTitle   string
	Units         *string
	ProfessorID   *int64
}

func (s *Service) offerings(ctx context.Context, scope *Scope, terms []term, limit, offset int) []offering {
	if len(terms) == 0 {
		return nil
	}
	q := `
		select o.id, o."termId", o."groupNumber", o.capacity, o."enrolledCount",
		       c.code, c.title, c.units::text, o."professorId"
		  from course_offerings o
		  join courses c on c.id = o."courseId"
		 where o."universityId" = $1 and o."termId" = any($2) and o."isActive" = 1
		 order by c.title asc, o."groupNumber" asc`
	args := []any{scope.UniversityID, termIDs(terms)}
	if limit > 0 {
		q += ` limit $3 offset $4`
		args = append(args, limit, offset)
	} else {
		q += ` limit 20000`
	}
	rows, err := s.Pool.Query(ctx, q, args...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []offering
	for rows.Next() {
		var o offering
		if rows.Scan(&o.ID, &o.TermID, &o.GroupNumber, &o.Capacity, &o.EnrolledCount,
			&o.CourseCode, &o.CourseTitle, &o.Units, &o.ProfessorID) == nil {
			out = append(out, o)
		}
	}
	return out
}

func groupOf(o offering) int {
	if o.GroupNumber == nil {
		return 1
	}
	return *o.GroupNumber
}

func idnumberOf(t term, o offering) string {
	return fmt.Sprintf("%s-%s-G%d", t.TermCode, o.CourseCode, groupOf(o))
}

// Courses ports resource=courses (each offering = one Moodle course).
func (s *Service) Courses(ctx context.Context, scope *Scope, q map[string]string, limit, offset int) []map[string]any {
	terms := s.resolveTerms(ctx, q["term"], q["current"], scope.UniversityID)
	termByID := map[int64]term{}
	for _, t := range terms {
		termByID[t.ID] = t
	}
	offs := s.offerings(ctx, scope, terms, limit, offset)
	// Teacher lookup, scoped to the same university.
	profBy := map[int64][2]string{}
	var profIDs []int64
	for _, o := range offs {
		if o.ProfessorID != nil {
			profIDs = append(profIDs, *o.ProfessorID)
		}
	}
	if len(profIDs) > 0 {
		rows, err := s.Pool.Query(ctx, `
			select st.id, st."staffCode", coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')
			  from staff st join users u on u.id = st."userId"
			 where st."universityId" = $1 and st.id = any($2)`, scope.UniversityID, profIDs)
		if err == nil {
			for rows.Next() {
				var id int64
				var code, name string
				if rows.Scan(&id, &code, &name) == nil {
					profBy[id] = [2]string{code, strings.TrimSpace(name)}
				}
			}
			rows.Close()
		}
	}
	out := []map[string]any{}
	for _, o := range offs {
		t := termByID[o.TermID]
		var units any
		if o.Units != nil {
			if f, err := strconv.ParseFloat(*o.Units, 64); err == nil {
				units = f
			}
		}
		var teacherUsername, teacherName any
		if o.ProfessorID != nil {
			if p, ok := profBy[*o.ProfessorID]; ok {
				teacherUsername, teacherName = p[0], p[1]
			}
		}
		enrolled := 0
		if o.EnrolledCount != nil {
			enrolled = *o.EnrolledCount
		}
		out = append(out, map[string]any{
			"idnumber":        idnumberOf(t, o),
			"shortname":       fmt.Sprintf("%s-G%d", o.CourseCode, groupOf(o)),
			"fullname":        fmt.Sprintf("%s (گروه %d — %s)", o.CourseTitle, groupOf(o), t.Title),
			"termCode":        t.TermCode,
			"courseCode":      o.CourseCode,
			"groupNumber":     groupOf(o),
			"units":           units,
			"capacity":        o.Capacity,
			"enrolledCount":   enrolled,
			"teacherUsername": teacherUsername,
			"teacherName":     teacherName,
			"universityCode":  scope.UniversityCode,
		})
	}
	return out
}

// Users ports resource=users. Sensitive fields are opt-in only
// (withNationalCode/withEmail/withPhone), exactly like Next.
func (s *Service) Users(ctx context.Context, scope *Scope, q map[string]string, limit, offset int) []map[string]any {
	role := strings.ToLower(q["role"])
	if role == "" {
		role = "both"
	}
	var terms []term
	if _, hasTerm := q["term"]; hasTerm || q["current"] == "1" {
		terms = s.resolveTerms(ctx, q["term"], q["current"], scope.UniversityID)
	}
	withNC := q["withNationalCode"] == "1"
	withEmail := q["withEmail"] == "1"
	withPhone := q["withPhone"] == "1" || q["withMobile"] == "1"
	out := []map[string]any{}

	addSensitive := func(row map[string]any, nc, email, phone *string) {
		if withNC {
			row["idnumber"] = nc
		}
		if withEmail {
			row["email"] = email
		}
		if withPhone {
			row["phone"] = phone
		}
	}

	if role == "student" || role == "both" {
		// Term filter: only students enrolled in that term's offerings.
		termCond := ""
		args := []any{scope.UniversityID, limit, offset}
		if len(terms) > 0 {
			termCond = ` and st.id in (
				select e."studentId" from enrollments e
				  join course_offerings o on o.id = e."offeringId"
				 where o."universityId" = $1 and o."termId" = any($4))`
			args = append(args, termIDs(terms))
		} else if _, hasTerm := q["term"]; hasTerm || q["current"] == "1" {
			termCond = " and false" // term selected but not found → nobody
		}
		rows, err := s.Pool.Query(ctx, `
			select st."studentCode", u."nationalCodeEnc", u."firstName", u."lastName",
			       u.email, u.mobile, m.name, st."entryYear", st.status
			  from students st
			  join users u on u.id = st."userId"
			  left join majors m on m.id = st."majorId"
			 where u."isActive" = 1 and st."universityId" = $1`+termCond+`
			 limit $2 offset $3`, args...)
		if err == nil {
			for rows.Next() {
				var username, status string
				var nc, first, last, email, phone, major *string
				var entryYear *int
				if rows.Scan(&username, pii.ScanCode(&nc), &first, &last, &email, &phone, &major, &entryYear, &status) != nil {
					continue
				}
				row := map[string]any{
					"username": username, "firstname": first, "lastname": last,
					"role": "student", "active": status == "ACTIVE",
					"major": major, "entryYear": entryYear,
					"universityCode": scope.UniversityCode,
				}
				addSensitive(row, nc, email, phone)
				out = append(out, row)
			}
			rows.Close()
		}
	}

	if (role == "staff" || role == "both") && len(out) < limit {
		termCond := ""
		args := []any{scope.UniversityID, limit, offset}
		if len(terms) > 0 {
			termCond = ` and st.id in (
				select op."staffId" from offering_professors op
				  join course_offerings o on o.id = op."offeringId"
				 where o."universityId" = $1 and o."termId" = any($4)
				union
				select o."professorId" from course_offerings o
				 where o."universityId" = $1 and o."termId" = any($4) and o."professorId" is not null)`
			args = append(args, termIDs(terms))
		} else if _, hasTerm := q["term"]; hasTerm || q["current"] == "1" {
			termCond = " and false"
		}
		rows, err := s.Pool.Query(ctx, `
			select st."staffCode", u."nationalCodeEnc", u."firstName", u."lastName",
			       u.email, u.mobile, d.name
			  from staff st
			  join users u on u.id = st."userId"
			  left join departments d on d.id = st."departmentId"
			 where u."isActive" = 1 and st."universityId" = $1`+termCond+`
			 limit $2 offset $3`, args...)
		if err == nil {
			for rows.Next() {
				var username string
				var nc, first, last, email, phone, dept *string
				if rows.Scan(&username, pii.ScanCode(&nc), &first, &last, &email, &phone, &dept) != nil {
					continue
				}
				row := map[string]any{
					"username": username, "firstname": first, "lastname": last,
					"role": "staff", "active": true, "department": dept,
					"universityCode": scope.UniversityCode,
				}
				addSensitive(row, nc, email, phone)
				out = append(out, row)
			}
			rows.Close()
		}
	}
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}

// Enrollments ports resource=enrollments. termRequired=true when no term resolves.
func (s *Service) Enrollments(ctx context.Context, scope *Scope, q map[string]string, limit, offset int) (out []map[string]any, termRequired bool) {
	terms := s.resolveTerms(ctx, q["term"], q["current"], scope.UniversityID)
	if len(terms) == 0 {
		return nil, true
	}
	termByID := map[int64]term{}
	for _, t := range terms {
		termByID[t.ID] = t
	}
	offs := s.offerings(ctx, scope, terms, 0, 0)
	idnBy := map[int64]string{}
	var offIDs []int64
	for _, o := range offs {
		idnBy[o.ID] = idnumberOf(termByID[o.TermID], o)
		offIDs = append(offIDs, o.ID)
	}
	out = []map[string]any{}
	if len(offIDs) == 0 {
		return out, false
	}
	rows, err := s.Pool.Query(ctx, `
		select e."offeringId", st."studentCode"
		  from enrollments e
		  join students st on st.id = e."studentId"
		 where e."offeringId" = any($1) and st."universityId" = $2
		 limit 60000`, offIDs, scope.UniversityID)
	if err == nil {
		for rows.Next() {
			var offID int64
			var username string
			if rows.Scan(&offID, &username) == nil {
				out = append(out, map[string]any{"course": idnBy[offID], "username": username, "role": "student"})
			}
		}
		rows.Close()
	}
	seen := map[string]bool{}
	trows, err := s.Pool.Query(ctx, `
		select op."offeringId", st."staffCode"
		  from offering_professors op
		  join staff st on st.id = op."staffId"
		 where op."offeringId" = any($1) and st."universityId" = $2
		 limit 20000`, offIDs, scope.UniversityID)
	if err == nil {
		for trows.Next() {
			var offID int64
			var username string
			if trows.Scan(&offID, &username) == nil {
				k := fmt.Sprintf("%d:%s", offID, username)
				if !seen[k] {
					seen[k] = true
					out = append(out, map[string]any{"course": idnBy[offID], "username": username, "role": "editingteacher"})
				}
			}
		}
		trows.Close()
	}
	return pageOf(out, limit, offset), false
}

// Schedule ports resource=schedule. termRequired=true when no term resolves.
func (s *Service) Schedule(ctx context.Context, scope *Scope, q map[string]string, limit, offset int) (out []map[string]any, termRequired bool) {
	terms := s.resolveTerms(ctx, q["term"], q["current"], scope.UniversityID)
	if len(terms) == 0 {
		return nil, true
	}
	termByID := map[int64]term{}
	for _, t := range terms {
		termByID[t.ID] = t
	}
	offs := s.offerings(ctx, scope, terms, 0, 0)
	idnBy := map[int64]string{}
	var offIDs []int64
	for _, o := range offs {
		idnBy[o.ID] = idnumberOf(termByID[o.TermID], o)
		offIDs = append(offIDs, o.ID)
	}
	out = []map[string]any{}
	if len(offIDs) == 0 {
		return out, false
	}
	rows, err := s.Pool.Query(ctx, `
		select sc."offeringId", sc."dayOfWeek", sc."startTime"::text, sc."endTime"::text, cl.name, cl."buildingName"
		  from schedules sc
		  left join classrooms cl on cl.id = sc."roomId"
		 where sc."offeringId" = any($1) and sc."scheduleType" = 'CLASS'
		 limit 60000`, offIDs)
	if err == nil {
		for rows.Next() {
			var offID int64
			var day *int
			var start, end, room, building *string
			if rows.Scan(&offID, &day, &start, &end, &room, &building) == nil {
				out = append(out, map[string]any{
					"course": idnBy[offID], "dayOfWeek": day,
					"startTime": start, "endTime": end, "room": room, "building": building,
				})
			}
		}
		rows.Close()
	}
	return pageOf(out, limit, offset), false
}
