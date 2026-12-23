// ═══ Professor class-formation reports — port of r-prof-class.ts ═══
//
// A session is "formed" iff a professor_class_attendance row with status
// VALID exists for it. Sessions come from class_sessions; sessionDate is
// a Jalali label (1405/10/12) so string comparison is correct. Each
// offering is attributed to course_offerings.professorId (single owner).
package reports

import (
	"context"
	"errors"
	"math"
	"regexp"
	"strings"

	"backend-go/internal/fa"
	"backend-go/internal/session"
)

const formedExists = `EXISTS (SELECT 1 FROM professor_class_attendance a
  WHERE a."sessionId" = cs.id AND a.status = 'VALID')`

const rateExpr = `(CASE WHEN agg.planned > 0 THEN ROUND(100.0 * agg.formed / agg.planned)::int ELSE NULL END)`

var jalaliDateRe = regexp.MustCompile(`^\d{4}/\d{1,2}/\d{1,2}$`)

// runProfClass handles the four prof-formation kinds; nil result means
// "not mine" (same delegation contract as the other runners).
func (s *Service) runProfClass(ctx context.Context, user *session.User, kind string, f Filters) (*Result, error) {
	switch kind {
	case "prof-formation-summary", "prof-formation-detail", "prof-formation-none", "prof-sessions-unformed":
	default:
		return nil, nil
	}
	// READ_ROLES in r-prof-class.ts
	allowed := false
	for _, r := range user.Roles {
		if r == "ADMIN" || r == "EDU_EXPERT" {
			allowed = true
		}
	}
	if !allowed {
		return nil, errors.New("دسترسی به این گزارش مجاز نیست.")
	}

	term := f.Term
	if term == "" {
		term = s.latestTermCode(ctx)
	}
	if term == "" {
		return &Result{Columns: []Column{}, Rows: []map[string]any{}, Page: 1, Per: Per, TotalPages: 1}, nil
	}

	// termIdSql: uncorrelated subquery (InitPlan), term as parameter.
	termCond := func(args *[]any, col string) string {
		return col + ` = (SELECT id FROM academic_terms WHERE "termCode" = ` + addArg(args, term) + ` LIMIT 1)`
	}
	uniCond := func(args *[]any) string {
		if f.UniversityID == 0 {
			return ""
		}
		return `(o."universityId" = ` + addArg(args, f.UniversityID) + ` OR o."universityId" IS NULL)`
	}
	searchCond := func(args *[]any, withCourse bool) string {
		if strings.TrimSpace(f.Q) == "" {
			return ""
		}
		like := "%" + fa.EscapeLikeChars(f.Q) + "%"
		p := addArg(args, like)
		cond := `(st."staffCode" ILIKE ` + p + ` ESCAPE '\' OR u."firstName" ILIKE ` + p + ` ESCAPE '\' OR u."lastName" ILIKE ` + p + ` ESCAPE '\' OR (u."firstName" || ' ' || u."lastName") ILIKE ` + p + ` ESCAPE '\' OR (u."lastName" || ' ' || u."firstName") ILIKE ` + p + ` ESCAPE '\'`
		if withCourse {
			cond += ` OR c.code ILIKE ` + p + ` ESCAPE '\' OR c.title ILIKE ` + p + ` ESCAPE '\'`
		}
		return cond + `)`
	}
	joinConds := func(conds []string) string {
		nonEmpty := []string{}
		for _, c := range conds {
			if c != "" {
				nonEmpty = append(nonEmpty, c)
			}
		}
		return strings.Join(nonEmpty, " AND ")
	}

	switch kind {
	case "prof-formation-summary", "prof-formation-none":
		onlyNone := kind == "prof-formation-none"
		args := []any{}
		// The lateral aggregate carries its own term/university params;
		// they belong to both count and data queries (in FROM).
		latConds := []string{`o."professorId" = st.id`, termCond(&args, `o."termId"`)}
		if u := uniCond(&args); u != "" {
			latConds = append(latConds, u)
		}
		from := `FROM staff st
			JOIN users u ON u.id = st."userId"
			LEFT JOIN departments dep ON dep.id = st."departmentId"
			JOIN LATERAL (
			  SELECT COUNT(DISTINCT o.id)::int AS offerings,
			         COUNT(cs.id)::int AS planned,
			         COUNT(cs.id) FILTER (WHERE ` + formedExists + `)::int AS formed,
			         MAX(cs."sessionDate") FILTER (WHERE ` + formedExists + `) AS last_formed
			    FROM course_offerings o
			    LEFT JOIN class_sessions cs ON cs."offeringId" = o.id AND cs."isActive" = 1
			   WHERE ` + strings.Join(latConds, " AND ") + `
			) agg ON agg.planned > 0`
		conds := []string{searchCond(&args, false)}
		if f.DepartmentID > 0 {
			conds = append(conds, `st."departmentId" = `+addArg(&args, f.DepartmentID))
		}
		if onlyNone {
			conds = append(conds, `agg.formed = 0`)
		}
		cols := `st."staffCode" AS code,
			u."firstName" || ' ' || u."lastName" AS name,
			dep.name AS department,
			agg.offerings AS offerings, agg.planned AS planned, agg.formed AS formed,
			` + rateExpr + ` AS rate, agg.last_formed AS last_formed`
		orderBy := `ORDER BY rate ASC NULLS FIRST, code`
		if onlyNone {
			orderBy = `ORDER BY agg.planned DESC, code`
		}
		rows, total, totalPages, err := s.pagedQuery(ctx, cols, from, joinConds(conds), "", orderBy, args, f.Page)
		if err != nil {
			return nil, err
		}
		columns := []Column{
			{Key: "code", Title: "کد استاد"}, {Key: "name", Title: "نام استاد"},
			{Key: "department", Title: "گروه"}, {Key: "offerings", Title: "ارائه‌ها"},
			{Key: "planned", Title: "جلسات برنامه"}, {Key: "formed", Title: "تشکیل‌شده"},
			{Key: "rate", Title: "درصد تشکیل"}, {Key: "last_formed", Title: "آخرین تشکیل", Format: "DATE"},
		}
		var summary string
		if onlyNone {
			summary = faNumInt(int64(total)) + " استاد در ترم " + term + " هیچ جلسهٔ تشکیل‌شده‌ای ندارند"
		} else {
			sumPlanned, sumFormed := 0.0, 0.0
			for _, r := range rows {
				sumPlanned += numOf(r["planned"])
				sumFormed += numOf(r["formed"])
			}
			pct := 0
			if sumPlanned > 0 {
				pct = int(math.Round(100 * sumFormed / sumPlanned))
			}
			summary = faNumInt(int64(total)) + " استاد در ترم " + term + " — در این صفحه " +
				faNumInt(int64(sumFormed)) + " از " + faNumInt(int64(sumPlanned)) + " جلسه (" +
				faNumInt(int64(pct)) + "٪) تشکیل شده است"
		}
		return &Result{Columns: columns, Rows: rows, Total: total, Page: clampPage(f.Page, totalPages), Per: Per, TotalPages: totalPages, Summary: summary}, nil

	case "prof-formation-detail":
		args := []any{}
		from := `FROM course_offerings o
			JOIN courses c ON c.id = o."courseId"
			JOIN staff st ON st.id = o."professorId"
			JOIN users u ON u.id = st."userId"
			JOIN LATERAL (
			  SELECT COUNT(*)::int AS planned,
			         COUNT(*) FILTER (WHERE ` + formedExists + `)::int AS formed,
			         MAX(cs."sessionDate") FILTER (WHERE ` + formedExists + `) AS last_formed
			    FROM class_sessions cs
			   WHERE cs."offeringId" = o.id AND cs."isActive" = 1
			) agg ON agg.planned > 0`
		conds := []string{termCond(&args, `o."termId"`), uniCond(&args), searchCond(&args, true)}
		if f.DepartmentID > 0 {
			conds = append(conds, `c."departmentId" = `+addArg(&args, f.DepartmentID))
		}
		cols := `st."staffCode" AS code,
			u."firstName" || ' ' || u."lastName" AS name,
			c.code AS course_code, c.title AS course,
			o."groupNumber" AS grp, o."enrolledCount" AS enrolled,
			agg.planned AS planned, agg.formed AS formed, ` + rateExpr + ` AS rate,
			agg.last_formed AS last_formed`
		rows, total, totalPages, err := s.pagedQuery(ctx, cols, from, joinConds(conds), "", `ORDER BY rate ASC NULLS FIRST, code, course_code`, args, f.Page)
		if err != nil {
			return nil, err
		}
		columns := []Column{
			{Key: "code", Title: "کد استاد"}, {Key: "name", Title: "نام استاد"},
			{Key: "course_code", Title: "کد درس"}, {Key: "course", Title: "عنوان درس"},
			{Key: "grp", Title: "گروه"}, {Key: "enrolled", Title: "ثبت‌نامی"},
			{Key: "planned", Title: "جلسات برنامه"}, {Key: "formed", Title: "تشکیل‌شده"},
			{Key: "rate", Title: "درصد تشکیل"}, {Key: "last_formed", Title: "آخرین تشکیل", Format: "DATE"},
		}
		return &Result{Columns: columns, Rows: rows, Total: total, Page: clampPage(f.Page, totalPages), Per: Per, TotalPages: totalPages,
			Summary: faNumInt(int64(total)) + " ارائه در ترم " + term + " — مرتب‌شده از کم‌ترین درصد تشکیل"}, nil

	default: // prof-sessions-unformed
		args := []any{}
		from := `FROM class_sessions cs
			JOIN course_offerings o ON o.id = cs."offeringId"
			JOIN courses c ON c.id = o."courseId"
			LEFT JOIN staff st ON st.id = o."professorId"
			LEFT JOIN users u ON u.id = st."userId"
			LEFT JOIN classrooms r ON r.id = cs."roomId"`
		conds := []string{
			`cs."isActive" = 1`,
			termCond(&args, `o."termId"`),
			`NOT ` + formedExists,
			uniCond(&args),
			searchCond(&args, true),
		}
		jDate := func(v string) string {
			s := strings.ReplaceAll(fa.ToEnDigits(strings.TrimSpace(v)), "-", "/")
			if jalaliDateRe.MatchString(s) {
				return s
			}
			return ""
		}
		if fromDate := jDate(f.DateFrom); fromDate != "" {
			conds = append(conds, `cs."sessionDate" >= `+addArg(&args, fromDate))
		}
		if toDate := jDate(f.DateTo); toDate != "" {
			conds = append(conds, `cs."sessionDate" <= `+addArg(&args, toDate))
		}
		cols := `cs."sessionDate" AS session_date,
			cs."startTime" AS start_time, cs."endTime" AS end_time,
			COALESCE(u."firstName" || ' ' || u."lastName", 'تخصیص‌نیافته') AS name,
			st."staffCode" AS code,
			c.code AS course_code, c.title AS course,
			o."groupNumber" AS grp,
			COALESCE(r.name, '—') AS room`
		rows, total, totalPages, err := s.pagedQuery(ctx, cols, from, joinConds(conds), "", `ORDER BY cs."sessionDate" DESC, cs."startTime"`, args, f.Page)
		if err != nil {
			return nil, err
		}
		columns := []Column{
			{Key: "session_date", Title: "تاریخ جلسه", Format: "DATE"},
			{Key: "start_time", Title: "شروع"}, {Key: "end_time", Title: "پایان"},
			{Key: "code", Title: "کد استاد"}, {Key: "name", Title: "نام استاد"},
			{Key: "course_code", Title: "کد درس"}, {Key: "course", Title: "عنوان درس"},
			{Key: "grp", Title: "گروه"}, {Key: "room", Title: "کلاس"},
		}
		return &Result{Columns: columns, Rows: rows, Total: total, Page: clampPage(f.Page, totalPages), Per: Per, TotalPages: totalPages,
			Summary: faNumInt(int64(total)) + " جلسهٔ تشکیل‌نشده در ترم " + term}, nil
	}
}
