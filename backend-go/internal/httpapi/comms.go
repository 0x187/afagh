// ═══ Wave D communications: announcements, message center, polls ═══
// Port of FINAL Next modules 0170/0171/0176 (see internal/comms for rules).
package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"

	"backend-go/internal/comms"
	"backend-go/internal/ratelimit"
	"backend-go/internal/session"
)

// CommsAPI carries the Wave D handlers; it embeds AdminAPI for the shared
// session store, pool, university scoping and messaging service.
type CommsAPI struct {
	*AdminAPI
	Limiter    *ratelimit.Limiter
	Production bool
}

// RegisterComms wires every Wave D route (called once from app/http.go).
func (a *CommsAPI) RegisterComms(r gin.IRouter) {
	// Announcements (0170)
	r.GET("/admin/announcements", a.announcementsList)
	r.POST("/admin/announcements", a.announcementsSave)
	r.POST("/admin/announcements/delete", a.announcementsDelete)
	r.GET("/announcements/active", a.announcementsActive)
	// Message center (0171)
	r.GET("/admin/messages", a.messagesAdminList)
	r.POST("/admin/messages", a.messagesSend)
	r.GET("/messages/inbox", a.messagesInbox)
	r.POST("/messages/read", a.messagesRead)
	// Polls (0176)
	r.GET("/admin/polls", a.pollsAdminList)
	r.POST("/admin/polls", a.pollsSave)
	r.POST("/admin/polls/status", a.pollsSetStatus)
	r.POST("/admin/polls/delete", a.pollsDelete)
	r.POST("/admin/polls/results", a.pollsResults)
	r.GET("/polls", a.pollsViewerList)
	r.POST("/polls/vote", a.pollsVote)
	// Org posts / term windows / supervisor reviews / welfare (0178-0181)
	r.GET("/admin/org-posts", a.orgPostsList)
	r.POST("/admin/org-posts", a.orgPostsSave)
	r.POST("/admin/org-posts/delete", a.orgPostsDelete)
	r.POST("/admin/org-posts/assignments", a.orgPostAssignmentCreate)
	r.POST("/admin/org-posts/assignments/deactivate", a.orgPostAssignmentDeactivate)
	r.GET("/admin/org-posts/users", a.orgPostUsersSearch)
	r.GET("/admin/term-windows", a.termWindowsList)
	r.POST("/admin/term-windows", a.termWindowsSave)
	r.POST("/admin/term-windows/toggle", a.termWindowsToggle)
	r.GET("/admin/supervisor-reviews", a.supervisorReviewsList)
	r.POST("/admin/supervisor-reviews", a.supervisorReviewSubmit)
	r.POST("/admin/supervisor-reviews/status", a.supervisorReviewStatus)
	r.GET("/admin/welfare-requests", a.welfareAdminList)
	r.POST("/admin/welfare-requests/decide", a.welfareDecide)
	r.GET("/student/welfare", a.welfareStudentList)
	r.POST("/student/welfare", a.welfareStudentSubmit)
	// Applicant portal (0172/0173) + admin review
	r.POST("/applicant/access", a.applicantAccess)
	r.POST("/applicant/verify", a.applicantVerify)
	r.GET("/applicant/session", a.applicantSessionView)
	r.POST("/applicant/step", a.applicantSaveStep)
	r.POST("/applicant/submit", a.applicantSubmit)
	r.POST("/applicant/logout", a.applicantLogout)
	r.GET("/applicant/receipt", a.applicantReceipt)
	r.POST("/applicant/print-form", a.applicantPrintForm)
	r.GET("/admin/admissions/applicants", a.applicantsAdminList)
	r.POST("/admin/admissions/applicants/review", a.applicantsAdminReview)
	// Document requests (0167), request policies (0169/0174), prefs (0184)
	r.GET("/admin/document-requests", a.docRequestsAdminList)
	r.POST("/admin/document-requests", a.docRequestsCreate)
	r.POST("/admin/document-requests/cancel", a.docRequestsCancel)
	r.POST("/admin/document-requests/verify", a.docRequestsVerify)
	r.GET("/student/document-requests", a.docRequestsStudentList)
	r.POST("/student/document-requests/upload", a.docRequestsUpload)
	r.GET("/admin/request-policies", a.requestPoliciesList)
	r.POST("/admin/request-policies", a.requestPoliciesSave)
	r.POST("/admin/request-target", a.requestTargetAssign)
	r.GET("/notifications", a.notificationsList)
	r.POST("/notifications", a.notificationsAction)
}

// ── shared helpers ──────────────────────────────────────────────────────────

func commsFail(c *gin.Context, status int, msg string) {
	c.JSON(status, gin.H{"ok": false, "error": msg})
}

func commsOK(c *gin.Context, data any) {
	if data == nil {
		c.JSON(http.StatusOK, gin.H{"ok": true})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

// uniID resolves the active university (cookie scope, else the user's own).
func (a *CommsAPI) uniID(c *gin.Context, user *session.User) *int64 {
	if id := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c)); id != nil {
		return id
	}
	return user.UniversityID
}

func (a *CommsAPI) uniOrFail(c *gin.Context, user *session.User, msg string) *int64 {
	id := a.uniID(c, user)
	if id == nil || *id <= 0 {
		if msg == "" {
			msg = "دانشگاه فعال نامشخص است."
		}
		commsFail(c, http.StatusBadRequest, msg)
		return nil
	}
	return id
}

// auditTx writes a hash-chain audit row inside tx (best-effort, like Next
// writeAuditEntry callers that ignore audit failure for the main action —
// here the insert runs in the same tx but errors are swallowed via savepoint
// semantics of ignoring the returned error only when tx stays usable; pgx
// marks tx aborted on error, so callers pass a tx only for the audit itself
// or accept failure. To stay safe we run audit on the pool after commit
// through audit() and use auditTx only where Next did the same and the
// insert is expected to succeed.)
func (a *CommsAPI) auditTx(ctx context.Context, tx pgx.Tx, actor *int64, action, entityType string, entityID int64, details any) {
	raw, _ := json.Marshal(details)
	if s, ok := details.(string); ok {
		raw = []byte(s)
	}
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte(prev + "|" + action + "|" + strconv.FormatInt(entityID, 10) + "|" + now))
	_, _ = tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,$3,$4,$5,$6,$7)`,
		actor, action, entityType, entityID, string(raw), prev, hex.EncodeToString(h[:]))
}

func (a *CommsAPI) audit(ctx context.Context, actor *int64, action, entityType string, entityID int64, details any) {
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	a.auditTx(ctx, tx, actor, action, entityType, entityID, details)
	_ = tx.Commit(ctx)
}

func int64Ptr(v int64) *int64 { return &v }

// queryMaps runs a query and returns rows as JSON-ready maps keyed by the
// SQL column aliases (use camelCase aliases in the SELECT list).
func (a *CommsAPI) queryMaps(ctx context.Context, sql string, args ...any) ([]map[string]any, error) {
	rows, err := a.Pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	fields := rows.FieldDescriptions()
	out := []map[string]any{}
	for rows.Next() {
		vals, err := rows.Values()
		if err != nil {
			return nil, err
		}
		m := make(map[string]any, len(fields))
		for i, f := range fields {
			v := vals[i]
			if b, ok := v.([]byte); ok {
				v = string(b)
			}
			m[string(f.Name)] = v
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func bindJSON(c *gin.Context, v any) bool {
	if err := c.ShouldBindJSON(v); err != nil {
		commsFail(c, http.StatusBadRequest, "ورودی نامعتبر است.")
		return false
	}
	return true
}

// ── Announcements ───────────────────────────────────────────────────────────

func (a *CommsAPI) announcementsList(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	items, err := a.queryMaps(c.Request.Context(), `
		select id, "universityId", title, body, audience, "startsAt", "endsAt",
		       ("isActive" = 1) as "isActive", "createdAt", "updatedAt"
		  from announcements where "universityId" = $1
		 order by "startsAt" desc, id desc`, *uni)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن اعلان‌ها انجام نشد.")
		return
	}
	commsOK(c, gin.H{"items": items})
}

func (a *CommsAPI) announcementsSave(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	var in struct {
		ID *int64 `json:"id"`
		comms.AnnouncementInput
	}
	if !bindJSON(c, &in) {
		return
	}
	v, errs := comms.ValidateAnnouncement(in.AnnouncementInput)
	if len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	if in.ID != nil && *in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسه اعلان نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ اعلان انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id int64
	if in.ID != nil {
		err = tx.QueryRow(ctx, `
			update announcements set title=$3, body=$4, audience=$5, "startsAt"=$6, "endsAt"=$7,
			       "isActive"=$8, "updatedAt"=now()
			 where id=$1 and "universityId"=$2 returning id`,
			*in.ID, *uni, v.Title, v.Body, v.Audience, v.StartsAt, v.EndsAt, v.IsActive).Scan(&id)
		if err != nil {
			commsFail(c, http.StatusNotFound, "اعلان یافت نشد یا متعلق به دانشگاه شما نیست.")
			return
		}
	} else {
		err = tx.QueryRow(ctx, `
			insert into announcements ("universityId", title, body, audience, "startsAt", "endsAt", "isActive", "createdBy")
			values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
			*uni, v.Title, v.Body, v.Audience, v.StartsAt, v.EndsAt, v.IsActive, user.ID).Scan(&id)
		if err != nil {
			commsFail(c, http.StatusInternalServerError, "ذخیرهٔ اعلان انجام نشد.")
			return
		}
	}
	action := "ANNOUNCEMENT_CREATE"
	if in.ID != nil {
		action = "ANNOUNCEMENT_UPDATE"
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), action, "announcement", id, map[string]any{
		"universityId": *uni, "audience": v.Audience,
		"startsAt": v.StartsAt.UTC().Format(time.RFC3339), "endsAt": v.EndsAt.UTC().Format(time.RFC3339),
		"isActive": v.IsActive,
	})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ اعلان انجام نشد.")
		return
	}
	commsOK(c, gin.H{"id": id})
}

func (a *CommsAPI) announcementsDelete(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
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
		commsFail(c, http.StatusBadRequest, "شناسه اعلان نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "حذف اعلان انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `delete from announcements where id=$1 and "universityId"=$2`, in.ID, *uni)
	if err != nil || tag.RowsAffected() == 0 {
		commsFail(c, http.StatusNotFound, "اعلان یافت نشد یا متعلق به دانشگاه شما نیست.")
		return
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), "ANNOUNCEMENT_DELETE", "announcement", in.ID, map[string]any{"universityId": *uni})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "حذف اعلان انجام نشد.")
		return
	}
	commsOK(c, nil)
}

// announcementsActive serves the student/professor dashboard banners.
func (a *CommsAPI) announcementsActive(c *gin.Context) {
	audience := strings.ToUpper(c.Query("audience"))
	if audience != "STUDENT" && audience != "PROFESSOR" {
		commsFail(c, http.StatusBadRequest, "مخاطب اعلان نامعتبر است.")
		return
	}
	user := a.requireRoles(c, []string{audience})
	if user == nil {
		return
	}
	uni := a.uniID(c, user)
	if uni == nil {
		commsOK(c, gin.H{"items": []any{}})
		return
	}
	items, err := a.queryMaps(c.Request.Context(), `
		select id, "universityId", title, body, audience, "startsAt", "endsAt",
		       ("isActive" = 1) as "isActive", "createdAt", "updatedAt"
		  from announcements
		 where "universityId" = $1 and "isActive" = 1
		   and "startsAt" <= now() and "endsAt" >= now()
		   and (audience = 'ALL' or audience = $2)
		 order by "startsAt" desc, id desc`, *uni, audience)
	if err != nil {
		commsOK(c, gin.H{"items": []any{}})
		return
	}
	commsOK(c, gin.H{"items": items})
}

// ── Message center ──────────────────────────────────────────────────────────

func (a *CommsAPI) messagesAdminList(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	page := comms.NormalizePage(atoiDefault(c.Query("page"), 1))
	pageSize := comms.NormalizePageSize(atoiDefault(c.Query("pageSize"), 0))
	ctx := c.Request.Context()
	var total int
	_ = a.Pool.QueryRow(ctx, `select count(*) from message_center_messages where "universityId"=$1`, *uni).Scan(&total)
	totalPages := comms.TotalPages(total, pageSize)
	if page > totalPages {
		page = totalPages
	}
	rows, err := a.queryMaps(ctx, `
		select m.id, m.title, m.body, m.audience, m."targetUserId", m."createdAt",
		       count(r.id)::int as "totalRecipients",
		       coalesce(sum(case when r."isRead" = 1 then 1 else 0 end),0)::int as "readCount"
		  from message_center_messages m
		  left join message_center_recipients r on r."messageId" = m.id
		 where m."universityId" = $1
		 group by m.id
		 order by m."createdAt" desc, m.id desc
		 limit $2 offset $3`, *uni, pageSize, (page-1)*pageSize)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن پیام‌ها انجام نشد.")
		return
	}
	for _, m := range rows {
		totalR, _ := m["totalRecipients"].(int32)
		readR, _ := m["readCount"].(int32)
		m["delivery"] = comms.DeriveMessageStatus(int(totalR), int(readR))
		delete(m, "totalRecipients")
		delete(m, "readCount")
	}
	commsOK(c, gin.H{"items": rows, "page": page, "pageSize": pageSize, "total": total,
		"totalPages": totalPages, "hasPrev": page > 1, "hasNext": page < totalPages})
}

func atoiDefault(s string, def int) int {
	if n, err := strconv.Atoi(strings.TrimSpace(s)); err == nil {
		return n
	}
	return def
}

// resolveRecipients mirrors resolveAudienceRecipientIds (cap 5000).
func (a *CommsAPI) resolveRecipients(ctx context.Context, uni int64, audience string, target *int64) ([]int64, string) {
	collect := func(sql string, args ...any) []int64 {
		rows, err := a.Pool.Query(ctx, sql, args...)
		if err != nil {
			return nil
		}
		defer rows.Close()
		var out []int64
		for rows.Next() {
			var id int64
			if rows.Scan(&id) == nil {
				out = append(out, id)
			}
		}
		return out
	}
	students := func() []int64 {
		return collect(`
			select distinct u.id from students s join users u on u.id = s."userId"
			 where s."universityId" = $1 and u."isActive" = 1 limit 5000`, uni)
	}
	professors := func() []int64 {
		return collect(`
			select distinct u.id from users u
			  join staff st on st."userId" = u.id
			  join user_roles ur on ur."userId" = u.id
			  join roles r on r.id = ur."roleId"
			 where st."universityId" = $1 and u."isActive" = 1 and r.code = 'PROFESSOR' limit 5000`, uni)
	}
	switch audience {
	case "STUDENT":
		return comms.DedupeIDs(students()), ""
	case "PROFESSOR":
		return comms.DedupeIDs(professors()), ""
	case "USER":
		if target == nil || *target <= 0 {
			return nil, "شناسهٔ کاربر هدف نامعتبر است."
		}
		var userUni *int64
		var isActive int
		if err := a.Pool.QueryRow(ctx, `select "universityId", coalesce("isActive",0) from users where id=$1`, *target).
			Scan(&userUni, &isActive); err != nil || isActive != 1 {
			return nil, "کاربر هدف یافت نشد یا غیرفعال است."
		}
		if userUni != nil && *userUni == uni {
			return []int64{*target}, ""
		}
		var n int
		_ = a.Pool.QueryRow(ctx, `
			select count(*) from (
			  select 1 from students where "userId"=$1 and "universityId"=$2
			  union all select 1 from staff where "userId"=$1 and "universityId"=$2
			) x`, *target, uni).Scan(&n)
		if n > 0 {
			return []int64{*target}, ""
		}
		return nil, "کاربر هدف متعلق به دانشگاه فعال نیست."
	default: // ALL
		return comms.DedupeIDs(append(students(), professors()...)), ""
	}
}

func (a *CommsAPI) messagesSend(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	var in comms.MessageInput
	if !bindJSON(c, &in) {
		return
	}
	v, errs := comms.ValidateMessage(in)
	if len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	ctx := c.Request.Context()
	recipients, errMsg := a.resolveRecipients(ctx, *uni, v.Audience, v.TargetUserID)
	if errMsg != "" {
		commsFail(c, http.StatusBadRequest, errMsg)
		return
	}
	if len(recipients) == 0 {
		commsFail(c, http.StatusBadRequest, "هیچ مخاطب فعالی در دانشگاه با این مشخصات یافت نشد.")
		return
	}
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت پیام انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var messageID int64
	if err := tx.QueryRow(ctx, `
		insert into message_center_messages ("universityId","senderUserId",title,body,audience,"targetUserId")
		values ($1,$2,$3,$4,$5,$6) returning id`,
		*uni, user.ID, v.Title, v.Body, v.Audience, v.TargetUserID).Scan(&messageID); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت پیام انجام نشد.")
		return
	}
	for _, uid := range recipients {
		if _, err := tx.Exec(ctx, `
			insert into message_center_recipients ("messageId","userId","universityId","isRead")
			values ($1,$2,$3,0) on conflict do nothing`, messageID, uid, *uni); err != nil {
			commsFail(c, http.StatusInternalServerError, "ثبت پیام انجام نشد.")
			return
		}
		// In-app delivery row (Next: notifyUserMultichannel INAPP only).
		payload, _ := json.Marshal(map[string]any{"text": v.Title + "\n\n" + v.Body})
		_, _ = tx.Exec(ctx, `
			insert into notifications ("userId","eventCode",payload,"universityId") values ($1,$2,$3,$4)`,
			uid, fmt.Sprintf("MSGCENTER_%d", messageID), string(payload), *uni)
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), "MESSAGE_CENTER_SEND", "message_center_message", messageID, map[string]any{
		"universityId": *uni, "messageId": messageID, "audience": v.Audience,
		"recipientCount": len(recipients), "targetUserId": v.TargetUserID,
	})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت پیام انجام نشد.")
		return
	}
	commsOK(c, gin.H{"messageId": messageID, "recipientCount": len(recipients)})
}

func (a *CommsAPI) messagesInbox(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT", "PROFESSOR"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	page := comms.NormalizePage(atoiDefault(c.Query("page"), 1))
	pageSize := comms.NormalizePageSize(atoiDefault(c.Query("pageSize"), 0))
	ctx := c.Request.Context()
	var total, unread int
	_ = a.Pool.QueryRow(ctx, `
		select count(*), coalesce(sum(case when r."isRead" = 0 then 1 else 0 end),0)
		  from message_center_recipients r
		  join message_center_messages m on m.id = r."messageId"
		 where r."userId" = $1 and r."universityId" = $2 and m."universityId" = $2`,
		user.ID, *uni).Scan(&total, &unread)
	totalPages := comms.TotalPages(total, pageSize)
	if page > totalPages {
		page = totalPages
	}
	items, err := a.queryMaps(ctx, `
		select m.id as "messageId", r.id as "recipientId", r."universityId", m.title, m.body,
		       m.audience, (r."isRead" = 1) as "isRead", r."readAt", m."createdAt"
		  from message_center_recipients r
		  join message_center_messages m on m.id = r."messageId"
		 where r."userId" = $1 and r."universityId" = $2 and m."universityId" = $2
		 order by m."createdAt" desc, r.id desc
		 limit $3 offset $4`, user.ID, *uni, pageSize, (page-1)*pageSize)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن صندوق پیام انجام نشد.")
		return
	}
	commsOK(c, gin.H{"items": items, "page": page, "pageSize": pageSize, "total": total,
		"totalPages": totalPages, "hasPrev": page > 1, "hasNext": page < totalPages, "unreadCount": unread})
}

func (a *CommsAPI) messagesRead(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT", "PROFESSOR"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	var in struct {
		MessageID int64 `json:"messageId"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.MessageID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسه پیام نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت وضعیت خوانده‌شدن انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var recID int64
	var isRead int
	err = tx.QueryRow(ctx, `
		select r.id, r."isRead" from message_center_recipients r
		  join message_center_messages m on m.id = r."messageId"
		 where r."messageId" = $1 and r."userId" = $2 and r."universityId" = $3 and m."universityId" = $3
		 limit 1`, in.MessageID, user.ID, *uni).Scan(&recID, &isRead)
	if err != nil {
		commsFail(c, http.StatusNotFound, "پیام یافت نشد یا متعلق به شما/دانشگاه فعال نیست.")
		return
	}
	if isRead == 1 {
		commsOK(c, gin.H{"alreadyRead": true})
		return
	}
	if _, err := tx.Exec(ctx, `update message_center_recipients set "isRead"=1, "readAt"=now() where id=$1`, recID); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت وضعیت خوانده‌شدن انجام نشد.")
		return
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), "MESSAGE_CENTER_READ", "message_center_message", in.MessageID, map[string]any{
		"universityId": *uni, "messageId": in.MessageID, "read": true,
	})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت وضعیت خوانده‌شدن انجام نشد.")
		return
	}
	commsOK(c, gin.H{"alreadyRead": false})
}
