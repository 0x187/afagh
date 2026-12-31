// ═══ Dynamic-form option endpoints (optionsEndpoint) ═══
//
// Ports of app/api/admin/majors/active, app/api/admin/staff/supervisors and
// app/api/admin/terms/current. Each returns a bare JSON array (the dynamic
// form renderer's contract) with both {value,label} and the raw fields, so
// other consumers can read code/name/level separately.
//
// University scope: NULL rows count as "base" so a single-university install
// (whose universityId is NULL) never returns an empty list.
package httpapi

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	optionRoles            = []string{"STUDENT", "ADMIN", "EDU_EXPERT"}
	supervisorOptionRoles  = []string{"STUDENT", "ADMIN", "EDU_EXPERT", "PROFESSOR"}
	professorStaffTypesSQL = "'PROFESSOR','هیئت علمی','هیات علمی','استاد'"
)

// RegisterOptions registers the three option endpoints.
func (a *AdminAPI) RegisterOptions(r gin.IRouter) {
	r.GET("/admin/majors/active", a.majorsActiveOptions)
	r.GET("/admin/staff/supervisors", a.staffSupervisorOptions)
	r.GET("/admin/terms/current", a.termsCurrentOptions)
}

// optionsPool resolves the DB pool (AdminAPI.Pool is wired in app services;
// fall back to the admin service's pool).
func (a *AdminAPI) optionsPool() *pgxpool.Pool {
	if a.Pool != nil {
		return a.Pool
	}
	if a.Svc != nil && a.Svc.DB != nil {
		return a.Svc.DB.Pool
	}
	return nil
}

func uniClause(col string, uniID *int64, args *[]any) string {
	if uniID == nil {
		return ""
	}
	*args = append(*args, *uniID)
	return fmt.Sprintf(" and (%s = $%d or %s is null)", col, len(*args), col)
}

func (a *AdminAPI) majorsActiveOptions(c *gin.Context) {
	user := a.requireRoles(c, optionRoles)
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	args := []any{}
	where := `m."isActive" = 1` + uniClause(`m."universityId"`, a.Svc.UniversityID(ctx, user, a.uniCookie(c)), &args)
	rows, err := a.optionsPool().Query(ctx, `
		select m.id, m.name, m."majorCode", m."degreeLevelId", dl.title
		  from majors m
		  join degree_level_configs dl on dl.id = m."degreeLevelId"
		 where `+where+`
		 order by m.name
		 limit 2000`, args...)
	if err != nil {
		a.fail(c, err)
		return
	}
	defer rows.Close()
	out := []gin.H{}
	for rows.Next() {
		var id int64
		var name string
		var code, degreeTitle *string
		var degreeLevelID *int64
		if err := rows.Scan(&id, &name, &code, &degreeLevelID, &degreeTitle); err != nil {
			continue
		}
		value := strconv.FormatInt(id, 10)
		if code != nil && *code != "" {
			value = *code
		}
		label := name
		if degreeTitle != nil && *degreeTitle != "" {
			label = fmt.Sprintf("%s (%s)", name, *degreeTitle)
		}
		out = append(out, gin.H{
			"id": id, "value": value, "label": label, "name": name,
			"code": code, "degreeLevelId": degreeLevelID, "degreeTitle": degreeTitle,
		})
	}
	c.JSON(http.StatusOK, out)
}

func (a *AdminAPI) staffSupervisorOptions(c *gin.Context) {
	user := a.requireRoles(c, supervisorOptionRoles)
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	args := []any{}
	// "Being a professor" has no single column: academic rank, a known
	// staffType (the DB mixes Persian/English), or the PROFESSOR role.
	where := `st."isActive" = 1 and (
		st."academicRank" is not null
		or st."staffType" in (` + professorStaffTypesSQL + `)
		or exists (
			select 1 from user_roles ur
			join roles r on r.id = ur."roleId"
			where ur."userId" = st."userId" and r.code = 'PROFESSOR'
		))` + uniClause(`st."universityId"`, a.Svc.UniversityID(ctx, user, a.uniCookie(c)), &args)
	rows, err := a.optionsPool().Query(ctx, `
		select st.id, st."userId", st."staffCode", u."firstName", u."lastName",
		       st."academicRank", st."staffType", d.name
		  from staff st
		  join users u on u.id = st."userId"
		  left join departments d on d.id = st."departmentId"
		 where `+where+`
		 order by u."lastName", u."firstName"
		 limit 2000`, args...)
	if err != nil {
		a.fail(c, err)
		return
	}
	defer rows.Close()
	out := []gin.H{}
	for rows.Next() {
		var id, userID int64
		var staffCode, firstName, lastName, rank, staffType, deptName *string
		if err := rows.Scan(&id, &userID, &staffCode, &firstName, &lastName, &rank, &staffType, &deptName); err != nil {
			continue
		}
		fullName := strings.TrimSpace(strVal(firstName) + " " + strVal(lastName))
		if fullName == "" {
			fullName = "نامشخص"
		}
		suffixParts := []string{}
		if rank != nil && *rank != "" {
			suffixParts = append(suffixParts, *rank)
		}
		if deptName != nil && *deptName != "" {
			suffixParts = append(suffixParts, *deptName)
		}
		label := fullName
		if len(suffixParts) > 0 {
			label = fmt.Sprintf("%s (%s)", fullName, strings.Join(suffixParts, " — "))
		}
		out = append(out, gin.H{
			"id": id, "value": strconv.FormatInt(id, 10), "label": label,
			"userId": userID, "staffCode": staffCode,
			"name": strVal(firstName), "family": strVal(lastName),
			"rank": rank, "staffType": staffType, "department": deptName,
		})
	}
	c.JSON(http.StatusOK, out)
}

func (a *AdminAPI) termsCurrentOptions(c *gin.Context) {
	user := a.requireRoles(c, optionRoles)
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	args := []any{}
	where := `t."isCurrent" = 1` + uniClause(`t."universityId"`, a.Svc.UniversityID(ctx, user, a.uniCookie(c)), &args)
	rows, err := a.optionsPool().Query(ctx, `
		select t.id, t."termCode", t.title, t."termType", t."academicYear"
		  from academic_terms t
		 where `+where+`
		 order by t.id`, args...)
	if err != nil {
		a.fail(c, err)
		return
	}
	defer rows.Close()
	out := []gin.H{}
	for rows.Next() {
		var id int64
		var code, title, termType *string
		var academicYear *int64
		if err := rows.Scan(&id, &code, &title, &termType, &academicYear); err != nil {
			continue
		}
		value := strconv.FormatInt(id, 10)
		if code != nil && *code != "" {
			value = *code
		}
		label := strVal(code)
		if title != nil && *title != "" {
			label = fmt.Sprintf("%s (%s)", *title, strVal(code))
		}
		out = append(out, gin.H{
			"id": id, "value": value, "label": label, "code": code,
			"title": title, "termType": termType, "academicYear": academicYear,
		})
	}
	c.JSON(http.StatusOK, out)
}

func strVal(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
