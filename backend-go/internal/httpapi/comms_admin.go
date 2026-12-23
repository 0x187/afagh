// ═══ Wave D admin modules: org posts, term windows, supervisor reviews, welfare ═══
package httpapi

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"backend-go/internal/comms"
)

// ── Org posts (0178) ────────────────────────────────────────────────────────

var orgPostRoles = []string{"ADMIN", "EDU_EXPERT"}

func (a *CommsAPI) orgPostsList(c *gin.Context) {
	user := a.requireRoles(c, orgPostRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامعتبر است.")
	if uni == nil {
		return
	}
	ctx := c.Request.Context()
	posts, err := a.queryMaps(ctx, `
		select id, code, title, coalesce(description,'') as description, ("isActive"=1) as "isActive"
		  from org_posts where "universityId"=$1 order by id desc`, *uni)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن پست‌های سازمانی انجام نشد.")
		return
	}
	assignments, err := a.queryMaps(ctx, `
		select a.id, a."userId",
		       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')) as "userName",
		       a."postId", p.title as "postTitle", p.code as "postCode",
		       a."startsAt", a."endsAt", (a."isActive"=1) as "isActive"
		  from org_post_assignments a
		  join org_posts p on p.id = a."postId"
		  join users u on u.id = a."userId"
		 where a."universityId"=$1 order by a.id desc limit 200`, *uni)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن تخصیص‌ها انجام نشد.")
		return
	}
	commsOK(c, gin.H{"posts": posts, "assignments": assignments})
}

func (a *CommsAPI) orgPostsSave(c *gin.Context) {
	user := a.requireRoles(c, orgPostRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامعتبر است.")
	if uni == nil {
		return
	}
	var in struct {
		ID *int64 `json:"id"`
		comms.OrgPostInput
	}
	if !bindJSON(c, &in) {
		return
	}
	v, active, errs := comms.ValidateOrgPost(in.OrgPostInput)
	if len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	if in.ID != nil && *in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ پست نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	// Duplicate code in the same university (excluding self).
	var dup int
	_ = a.Pool.QueryRow(ctx, `
		select count(*) from org_posts
		 where "universityId"=$1 and code=$2 and ($3::bigint is null or id <> $3)`,
		*uni, v.Code, in.ID).Scan(&dup)
	if dup > 0 {
		commsFail(c, http.StatusConflict, "کد پست در این دانشگاه تکراری است.")
		return
	}
	var id int64
	if in.ID != nil {
		err := a.Pool.QueryRow(ctx, `
			update org_posts set code=$3, title=$4, description=$5, "isActive"=$6, "updatedAt"=now()
			 where id=$1 and "universityId"=$2 returning id`,
			*in.ID, *uni, v.Code, v.Title, v.Description, active).Scan(&id)
		if err != nil {
			commsFail(c, http.StatusNotFound, "پست یافت نشد.")
			return
		}
	} else {
		err := a.Pool.QueryRow(ctx, `
			insert into org_posts ("universityId",code,title,description,"isActive")
			values ($1,$2,$3,$4,$5) returning id`,
			*uni, v.Code, v.Title, v.Description, active).Scan(&id)
		if err != nil {
			commsFail(c, http.StatusInternalServerError, "ذخیرهٔ پست انجام نشد.")
			return
		}
	}
	commsOK(c, gin.H{"id": id})
}

func (a *CommsAPI) orgPostsDelete(c *gin.Context) {
	user := a.requireRoles(c, orgPostRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامعتبر است.")
	if uni == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ پست نامعتبر است.")
		return
	}
	tag, err := a.Pool.Exec(c.Request.Context(),
		`delete from org_posts where id=$1 and "universityId"=$2`, in.ID, *uni)
	if err != nil || tag.RowsAffected() == 0 {
		commsFail(c, http.StatusNotFound, "پست یافت نشد.")
		return
	}
	commsOK(c, nil)
}

func (a *CommsAPI) orgPostAssignmentCreate(c *gin.Context) {
	user := a.requireRoles(c, orgPostRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامعتبر است.")
	if uni == nil {
		return
	}
	var in comms.AssignmentInput
	if !bindJSON(c, &in) {
		return
	}
	v, errs := comms.ValidateAssignment(in)
	if len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	ctx := c.Request.Context()
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت تخصیص انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var postID int64
	if err := tx.QueryRow(ctx, `select id from org_posts where id=$1 and "universityId"=$2`,
		v.PostID, *uni).Scan(&postID); err != nil {
		commsFail(c, http.StatusNotFound, "پست انتخاب‌شده یافت نشد.")
		return
	}
	var targetID int64
	if err := tx.QueryRow(ctx, `select id from users where id=$1 and "universityId"=$2`,
		v.UserID, *uni).Scan(&targetID); err != nil {
		commsFail(c, http.StatusNotFound, "کاربر انتخاب‌شده در این دانشگاه یافت نشد.")
		return
	}
	// Replacement rule: a new assignment deactivates the user's previous
	// active assignments in the same university.
	tag, err := tx.Exec(ctx, `
		update org_post_assignments set "isActive"=0
		 where "userId"=$1 and "universityId"=$2 and "isActive"=1`, v.UserID, *uni)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت تخصیص انجام نشد.")
		return
	}
	deactivated := tag.RowsAffected()
	var id int64
	if err := tx.QueryRow(ctx, `
		insert into org_post_assignments ("userId","postId","universityId","startsAt","endsAt","isActive")
		values ($1,$2,$3,$4,$5,$6) returning id`,
		v.UserID, v.PostID, *uni, v.StartsAt, v.EndsAt, v.IsActive).Scan(&id); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت تخصیص انجام نشد.")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت تخصیص انجام نشد.")
		return
	}
	msg := "تخصیص ثبت شد."
	if deactivated > 0 {
		msg = "تخصیص ثبت شد و " + itoa64(deactivated) + " تخصیص قبلی غیرفعال شد."
	}
	commsOK(c, gin.H{"id": id, "deactivated": deactivated, "message": msg})
}

func itoa64(v int64) string {
	if v == 0 {
		return "0"
	}
	neg := v < 0
	if neg {
		v = -v
	}
	var b []byte
	for v > 0 {
		b = append([]byte{byte('0' + v%10)}, b...)
		v /= 10
	}
	if neg {
		return "-" + string(b)
	}
	return string(b)
}

func (a *CommsAPI) orgPostAssignmentDeactivate(c *gin.Context) {
	user := a.requireRoles(c, orgPostRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامعتبر است.")
	if uni == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ تخصیص نامعتبر است.")
		return
	}
	tag, err := a.Pool.Exec(c.Request.Context(), `
		update org_post_assignments set "isActive"=0 where id=$1 and "universityId"=$2`, in.ID, *uni)
	if err != nil || tag.RowsAffected() == 0 {
		commsFail(c, http.StatusNotFound, "تخصیص یافت نشد.")
		return
	}
	commsOK(c, gin.H{"message": "تخصیص غیرفعال شد."})
}

func (a *CommsAPI) orgPostUsersSearch(c *gin.Context) {
	user := a.requireRoles(c, orgPostRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامعتبر است.")
	if uni == nil {
		return
	}
	q := strings.TrimSpace(c.Query("q"))
	if len([]rune(q)) < 2 {
		commsOK(c, gin.H{"items": []any{}})
		return
	}
	items, err := a.queryMaps(c.Request.Context(), `
		select id, trim(coalesce("firstName",'') || ' ' || coalesce("lastName",'')) as name
		  from users
		 where "universityId"=$1 and "isActive"=1
		   and (coalesce("firstName",'') ilike $2 or coalesce("lastName",'') ilike $2
		        or (coalesce("firstName",'') || ' ' || coalesce("lastName",'')) ilike $2)
		 order by id desc limit 20`, *uni, "%"+q+"%")
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "جست‌وجوی کاربر انجام نشد.")
		return
	}
	commsOK(c, gin.H{"items": items})
}

// ── Term windows (0179) ─────────────────────────────────────────────────────

var termWindowRoles = []string{"ADMIN", "EDU_EXPERT", "VICE_EDU"}

func (a *CommsAPI) termWindowsList(c *gin.Context) {
	user := a.requireRoles(c, termWindowRoles)
	if user == nil {
		return
	}
	uni := a.uniID(c, user)
	ctx := c.Request.Context()
	terms := []map[string]any{}
	windows := []map[string]any{}
	var selectedTermID any
	if uni != nil {
		terms, _ = a.queryMaps(ctx, `
			select id, "termCode", title, ("isCurrent"=1) as "isCurrent"
			  from academic_terms where "universityId"=$1 order by id desc limit 120`, *uni)
		termID := int64(atoiDefault(c.Query("termId"), 0))
		if termID <= 0 {
			for _, t := range terms {
				if cur, _ := t["isCurrent"].(bool); cur {
					termID = anyInt64(t["id"])
					break
				}
			}
			if termID <= 0 && len(terms) > 0 {
				termID = anyInt64(terms[0]["id"])
			}
		}
		if termID > 0 {
			selectedTermID = termID
			kind := strings.TrimSpace(c.Query("kind"))
			q := `
				select id, "termId", kind, title, audience, "startsAt", "endsAt",
				       ("allowAdminOverride"=1) as "allowAdminOverride", ("isActive"=1) as "isActive"
				  from term_windows where "universityId"=$1 and "termId"=$2`
			args := []any{*uni, termID}
			if kind != "" && kind != "ALL" {
				q += ` and kind=$3`
				args = append(args, kind)
			}
			q += ` order by kind, "startsAt", id`
			windows, _ = a.queryMaps(ctx, q, args...)
		}
	}
	if terms == nil {
		terms = []map[string]any{}
	}
	if windows == nil {
		windows = []map[string]any{}
	}
	commsOK(c, gin.H{"terms": terms, "windows": windows, "selectedTermId": selectedTermID})
}

func anyInt64(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case int32:
		return int64(n)
	case int:
		return int64(n)
	}
	return 0
}

type termWindowInput struct {
	ID                 *int64 `json:"id"`
	TermID             int64  `json:"termId"`
	Kind               string `json:"kind"`
	Title              string `json:"title"`
	Audience           string `json:"audience"`
	StartsAt           string `json:"startsAt"`
	EndsAt             string `json:"endsAt"`
	AllowAdminOverride bool   `json:"allowAdminOverride"`
	IsActive           bool   `json:"isActive"`
}

func (a *CommsAPI) termWindowOverlapCheck(c *gin.Context, uni int64, in termWindowInput, starts, ends time.Time) string {
	rows, err := a.Pool.Query(c.Request.Context(), `
		select id, kind, audience, "startsAt", "endsAt", "allowAdminOverride", "isActive"
		  from term_windows
		 where "universityId"=$1 and "termId"=$2 and kind=$3 and "isActive"=1`,
		uni, in.TermID, in.Kind)
	if err != nil {
		return ""
	}
	defer rows.Close()
	var existing []comms.TermWindow
	for rows.Next() {
		var w comms.TermWindow
		if rows.Scan(&w.ID, &w.Kind, &w.Audience, &w.StartsAt, &w.EndsAt, &w.AllowAdminOverride, &w.IsActive) == nil {
			existing = append(existing, w)
		}
	}
	ignore := int64(0)
	if in.ID != nil {
		ignore = *in.ID
	}
	cand := comms.TermWindow{Kind: in.Kind, Audience: in.Audience, StartsAt: starts, EndsAt: ends, IsActive: 1}
	return comms.TermWindowOverlapError(existing, cand, ignore)
}

func (a *CommsAPI) termWindowsSave(c *gin.Context) {
	user := a.requireRoles(c, termWindowRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال شناسایی نشد.")
	if uni == nil {
		return
	}
	var in termWindowInput
	if !bindJSON(c, &in) {
		return
	}
	in.Kind = strings.TrimSpace(in.Kind)
	in.Audience = strings.TrimSpace(in.Audience)
	in.Title = strings.TrimSpace(in.Title)
	if in.TermID <= 0 {
		commsFail(c, http.StatusBadRequest, "ترم نامعتبر است.")
		return
	}
	if !comms.ValidTermWindowKind(in.Kind) {
		commsFail(c, http.StatusBadRequest, "نوع پنجره نامعتبر است.")
		return
	}
	if !comms.ValidTermWindowAudience(in.Audience) {
		commsFail(c, http.StatusBadRequest, "مخاطب پنجره نامعتبر است.")
		return
	}
	if in.Title == "" {
		commsFail(c, http.StatusBadRequest, "عنوان پنجره الزامی است.")
		return
	}
	if len([]rune(in.Title)) > 150 {
		commsFail(c, http.StatusBadRequest, "عنوان پنجره خیلی طولانی است.")
		return
	}
	starts, ends := comms.ParseTime(in.StartsAt), comms.ParseTime(in.EndsAt)
	if starts == nil || ends == nil {
		commsFail(c, http.StatusBadRequest, "تاریخ شروع یا پایان نامعتبر است.")
		return
	}
	if in.IsActive {
		if msg := a.termWindowOverlapCheck(c, *uni, in, *starts, *ends); msg != "" {
			commsFail(c, http.StatusConflict, msg)
			return
		}
	} else if !starts.Before(*ends) {
		commsFail(c, http.StatusBadRequest, "زمان شروع باید قبل از زمان پایان باشد.")
		return
	}
	override, active := 0, 0
	if in.AllowAdminOverride {
		override = 1
	}
	if in.IsActive {
		active = 1
	}
	ctx := c.Request.Context()
	if in.ID != nil && *in.ID > 0 {
		tag, err := a.Pool.Exec(ctx, `
			update term_windows set "termId"=$3, kind=$4, title=$5, audience=$6, "startsAt"=$7,
			       "endsAt"=$8, "allowAdminOverride"=$9, "isActive"=$10, "updatedAt"=now()
			 where id=$1 and "universityId"=$2`,
			*in.ID, *uni, in.TermID, in.Kind, in.Title, in.Audience, *starts, *ends, override, active)
		if err != nil || tag.RowsAffected() == 0 {
			commsFail(c, http.StatusNotFound, "پنجره پیدا نشد.")
			return
		}
		commsOK(c, gin.H{"id": *in.ID})
		return
	}
	var id int64
	if err := a.Pool.QueryRow(ctx, `
		insert into term_windows ("universityId","termId",kind,title,audience,"startsAt","endsAt","allowAdminOverride","isActive")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
		*uni, in.TermID, in.Kind, in.Title, in.Audience, *starts, *ends, override, active).Scan(&id); err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ پنجره انجام نشد.")
		return
	}
	commsOK(c, gin.H{"id": id})
}

func (a *CommsAPI) termWindowsToggle(c *gin.Context) {
	user := a.requireRoles(c, termWindowRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال شناسایی نشد.")
	if uni == nil {
		return
	}
	var in struct {
		ID       int64 `json:"id"`
		IsActive bool  `json:"isActive"`
	}
	if !bindJSON(c, &in) {
		return
	}
	ctx := c.Request.Context()
	var w termWindowInput
	var starts, ends time.Time
	err := a.Pool.QueryRow(ctx, `
		select "termId", kind, audience, "startsAt", "endsAt" from term_windows
		 where id=$1 and "universityId"=$2`, in.ID, *uni).
		Scan(&w.TermID, &w.Kind, &w.Audience, &starts, &ends)
	if err != nil {
		commsFail(c, http.StatusNotFound, "پنجره پیدا نشد.")
		return
	}
	if in.IsActive {
		w.ID = &in.ID
		if msg := a.termWindowOverlapCheck(c, *uni, w, starts, ends); msg != "" {
			commsFail(c, http.StatusConflict, msg)
			return
		}
	}
	active := 0
	if in.IsActive {
		active = 1
	}
	if _, err := a.Pool.Exec(ctx, `
		update term_windows set "isActive"=$3, "updatedAt"=now() where id=$1 and "universityId"=$2`,
		in.ID, *uni, active); err != nil {
		commsFail(c, http.StatusInternalServerError, "تغییر وضعیت پنجره انجام نشد.")
		return
	}
	commsOK(c, nil)
}

// ── Supervisor reviews (0180) ───────────────────────────────────────────────

var supervisorPanelRoles = []string{"ADMIN", "EDU_EXPERT", "VICE_EDU", "DEP_HEAD"}

func (a *CommsAPI) supervisorReviewsList(c *gin.Context) {
	user := a.requireRoles(c, supervisorPanelRoles)
	if user == nil {
		return
	}
	uni := a.uniID(c, user)
	status := comms.NormalizeSupervisorStatus(c.Query("status"))
	professor := strings.TrimSpace(c.Query("professor"))
	student := strings.TrimSpace(c.Query("student"))
	q := `
		select r.id, r."enrollmentId", r."universityId", r."reviewerUserId",
		       trim(coalesce(ru."firstName",'') || ' ' || coalesce(ru."lastName",'')) as "reviewerName",
		       r.status, r.comment, r."createdAt", r."updatedAt",
		       s.id as "studentId", s."studentCode",
		       trim(coalesce(su."firstName",'') || ' ' || coalesce(su."lastName",'')) as "studentName",
		       co.title as "courseTitle", co.code as "courseCode", o."groupNumber",
		       trim(coalesce(pu."firstName",'') || ' ' || coalesce(pu."lastName",'')) as "professorName",
		       o."termId"
		  from enrollment_supervisor_reviews r
		  join enrollments e on e.id = r."enrollmentId"
		  join students s on s.id = e."studentId"
		  join users su on su.id = s."userId"
		  join course_offerings o on o.id = e."offeringId"
		  join courses co on co.id = o."courseId"
		  left join users ru on ru.id = r."reviewerUserId"
		  left join staff st on st.id = o."professorId"
		  left join users pu on pu.id = st."userId"
		 where ($1::bigint is null or r."universityId" = $1)
		   and ($2 = '' or r.status = $2)
		   and ($3 = '' or (coalesce(pu."firstName",'') || ' ' || coalesce(pu."lastName",'')) ilike $3)
		   and ($4 = '' or (coalesce(su."firstName",'') || ' ' || coalesce(su."lastName",'')) ilike $4
		        or s."studentCode" ilike $4)
		 order by r."updatedAt" desc, r.id desc limit 300`
	var uniArg any
	if uni != nil {
		uniArg = *uni
	}
	profArg, stuArg := "", ""
	if professor != "" {
		profArg = "%" + professor + "%"
	}
	if student != "" {
		stuArg = "%" + student + "%"
	}
	items, err := a.queryMaps(c.Request.Context(), q, uniArg, status, profArg, stuArg)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن بازبینی‌ها انجام نشد.")
		return
	}
	commsOK(c, gin.H{"items": items})
}

type supervisorInput struct {
	EnrollmentID int64  `json:"enrollmentId"`
	Status       string `json:"status"`
	Comment      string `json:"comment"`
}

// supervisorScope returns the enrollment's university or 0 when not found.
func (a *CommsAPI) supervisorScope(c *gin.Context, enrollmentID int64) int64 {
	var uni *int64
	err := a.Pool.QueryRow(c.Request.Context(), `
		select o."universityId" from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		 where e.id = $1`, enrollmentID).Scan(&uni)
	if err != nil || uni == nil {
		return 0
	}
	return *uni
}

func (a *CommsAPI) supervisorReviewSubmit(c *gin.Context) {
	a.supervisorReviewWrite(c, true)
}

func (a *CommsAPI) supervisorReviewStatus(c *gin.Context) {
	a.supervisorReviewWrite(c, false)
}

// supervisorReviewWrite ports submitReview (create=true) / updateReviewStatus.
func (a *CommsAPI) supervisorReviewWrite(c *gin.Context, create bool) {
	user := a.requireRoles(c, supervisorPanelRoles)
	if user == nil {
		return
	}
	var in supervisorInput
	if !bindJSON(c, &in) {
		return
	}
	if in.EnrollmentID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ ثبت‌نام نامعتبر است.")
		return
	}
	status := comms.NormalizeSupervisorStatus(in.Status)
	if status == "" {
		if create {
			status = "SUBMITTED"
		} else {
			commsFail(c, http.StatusBadRequest, "وضعیت بازبینی نامعتبر است.")
			return
		}
	}
	comment, cerr := comms.ValidateSupervisorComment(in.Comment, status)
	if cerr != "" {
		commsFail(c, http.StatusBadRequest, cerr)
		return
	}
	enrollUni := a.supervisorScope(c, in.EnrollmentID)
	if enrollUni == 0 {
		// Distinguish missing enrollment from missing university on offering.
		var exists int
		_ = a.Pool.QueryRow(c.Request.Context(), `select count(*) from enrollments where id=$1`, in.EnrollmentID).Scan(&exists)
		if exists == 0 {
			commsFail(c, http.StatusNotFound, "ثبت‌نام یافت نشد.")
			return
		}
	}
	actorUni := a.uniID(c, user)
	if actorUni == nil || enrollUni == 0 || *actorUni != enrollUni {
		commsFail(c, http.StatusForbidden, "دسترسی مجاز نیست: ثبت‌نام متعلق به دانشگاه شما نیست.")
		return
	}
	ctx := c.Request.Context()
	var existingID int64
	var existingStatus string
	err := a.Pool.QueryRow(ctx, `
		select id, coalesce(status,'SUBMITTED') from enrollment_supervisor_reviews where "enrollmentId"=$1`,
		in.EnrollmentID).Scan(&existingID, &existingStatus)
	if err != nil {
		if !create {
			commsFail(c, http.StatusNotFound, "بازبینی برای این ثبت‌نام یافت نشد. ابتدا ثبت کنید.")
			return
		}
		var id int64
		if err := a.Pool.QueryRow(ctx, `
			insert into enrollment_supervisor_reviews ("enrollmentId","universityId","reviewerUserId",status,comment)
			values ($1,$2,$3,$4,$5)
			on conflict ("enrollmentId") do update
			   set status=excluded.status, comment=excluded.comment,
			       "reviewerUserId"=excluded."reviewerUserId", "updatedAt"=now()
			returning id`,
			in.EnrollmentID, enrollUni, user.ID, status, comment).Scan(&id); err != nil {
			commsFail(c, http.StatusInternalServerError, "ثبت بازبینی انجام نشد.")
			return
		}
		commsOK(c, gin.H{"id": id, "message": "بازبینی ثبت شد."})
		return
	}
	from := comms.NormalizeSupervisorStatus(existingStatus)
	if from == "" {
		from = "SUBMITTED"
	}
	if from != status && !comms.CanTransitionSupervisor(from, status) {
		commsFail(c, http.StatusConflict, "گذار وضعیت مجاز نیست.")
		return
	}
	if _, err := a.Pool.Exec(ctx, `
		update enrollment_supervisor_reviews
		   set status=$2, comment=$3, "reviewerUserId"=$4, "updatedAt"=now()
		 where id=$1`, existingID, status, comment, user.ID); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت بازبینی انجام نشد.")
		return
	}
	msg := "بازبینی ثبت شد."
	if !create {
		msg = "وضعیت بازبینی به‌روزرسانی شد."
	}
	commsOK(c, gin.H{"id": existingID, "message": msg})
}

// ── Welfare requests (0181) ─────────────────────────────────────────────────

var welfareAdminRoles = []string{"ADMIN", "EDU_EXPERT", "VICE_EDU"}

const welfareSelect = `
	select w.id, w."universityId", w."studentId", w.kind, w.title, w.details, w.status,
	       w."decisionComment", w."handledBy", w."createdAt", w."updatedAt", w."closedAt",
	       s."studentCode",
	       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')) as "studentName"
	  from welfare_requests w
	  join students s on s.id = w."studentId"
	  join users u on u.id = s."userId"`

func (a *CommsAPI) welfareAdminList(c *gin.Context) {
	user := a.requireRoles(c, welfareAdminRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامشخص است.")
	if uni == nil {
		return
	}
	status := strings.TrimSpace(c.Query("status"))
	kind := strings.TrimSpace(c.Query("kind"))
	items, err := a.queryMaps(c.Request.Context(), welfareSelect+`
		 where w."universityId"=$1
		   and ($2 = '' or w.status = $2)
		   and ($3 = '' or w.kind = $3)
		 order by w."createdAt" desc, w.id desc limit 500`, *uni, status, kind)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن درخواست‌های رفاهی انجام نشد.")
		return
	}
	commsOK(c, gin.H{"items": items})
}

func (a *CommsAPI) welfareDecide(c *gin.Context) {
	user := a.requireRoles(c, welfareAdminRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامشخص است.")
	if uni == nil {
		return
	}
	var in struct {
		ID              int64  `json:"id"`
		NextStatus      string `json:"nextStatus"`
		DecisionComment string `json:"decisionComment"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسه درخواست نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	var current string
	var closedAt *time.Time
	if err := a.Pool.QueryRow(ctx, `
		select status, "closedAt" from welfare_requests where id=$1 and "universityId"=$2`,
		in.ID, *uni).Scan(&current, &closedAt); err != nil {
		commsFail(c, http.StatusNotFound, "درخواست یافت نشد.")
		return
	}
	comment, closeNow, verr := comms.ValidateWelfareDecision(current, in.NextStatus, in.DecisionComment)
	if verr != "" {
		commsFail(c, http.StatusBadRequest, verr)
		return
	}
	if closeNow {
		now := time.Now()
		closedAt = &now
	}
	if _, err := a.Pool.Exec(ctx, `
		update welfare_requests
		   set status=$3, "decisionComment"=$4, "handledBy"=$5, "updatedAt"=now(), "closedAt"=$6
		 where id=$1 and "universityId"=$2`,
		in.ID, *uni, in.NextStatus, comment, user.ID, closedAt); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت تصمیم انجام نشد.")
		return
	}
	commsOK(c, nil)
}

func (a *CommsAPI) welfareStudentList(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	items, err := a.queryMaps(c.Request.Context(), welfareSelect+`
		 where s."userId"=$1 order by w."createdAt" desc, w.id desc`, user.ID)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن درخواست‌های رفاهی انجام نشد.")
		return
	}
	commsOK(c, gin.H{"items": items})
}

func (a *CommsAPI) welfareStudentSubmit(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	var in struct {
		Kind    string `json:"kind"`
		Title   string `json:"title"`
		Details string `json:"details"`
	}
	if !bindJSON(c, &in) {
		return
	}
	ctx := c.Request.Context()
	var studentID int64
	var uni *int64
	if err := a.Pool.QueryRow(ctx, `select id, "universityId" from students where "userId"=$1 limit 1`, user.ID).
		Scan(&studentID, &uni); err != nil {
		commsFail(c, http.StatusNotFound, "پرونده دانشجویی یافت نشد.")
		return
	}
	if uni == nil {
		commsFail(c, http.StatusBadRequest, "دانشگاه دانشجو نامشخص است.")
		return
	}
	kind, title, details, verr := comms.ValidateWelfareInput(in.Kind, in.Title, in.Details)
	if verr != "" {
		commsFail(c, http.StatusBadRequest, verr)
		return
	}
	var id int64
	if err := a.Pool.QueryRow(ctx, `
		insert into welfare_requests ("universityId","studentId",kind,title,details,status)
		values ($1,$2,$3,$4,$5,'SUBMITTED') returning id`,
		*uni, studentID, kind, title, details).Scan(&id); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت درخواست انجام نشد.")
		return
	}
	commsOK(c, gin.H{"id": id})
}
