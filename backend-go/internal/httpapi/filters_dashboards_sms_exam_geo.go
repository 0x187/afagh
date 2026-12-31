// ═══ Cluster 9 parity (2): templated bulk SMS, exam staff attendance,
// geographic/ministry coding — ports of sms-bulk-{core,server}.ts +
// sms-core.ts, exam-actions.ts examStaffPresenceAction, geo-coding.ts and
// shared-coding.ts (upstream/FINAL@0345388a). New file only. ═══
package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"

	"backend-go/internal/admin"
	"backend-go/internal/comms"
	"backend-go/internal/fa"
	"backend-go/internal/session"
)

// ── templated bulk SMS (allowlist only; fail-closed gates) ──

type fdSmsTemplate struct {
	ID       int    `json:"id"`
	Code     string `json:"code"`
	Title    string `json:"title"`
	Template string `json:"template"`
}

// fdSmsBulkTemplates mirrors SMS_BULK_TEMPLATES verbatim — the only bodies
// the bulk action may ever send.
var fdSmsBulkTemplates = []fdSmsTemplate{
	{1, "EDU_REMINDER", "یادآوری آموزشی", "آفاق — یادآوری آموزشی {{university}}: لطفاً کارتابل کاربری خود را بررسی کنید."},
	{2, "REGISTRATION_NOTICE", "اطلاعیهٔ ثبت‌نام", "آفاق — اطلاعیهٔ ثبت‌نام {{university}}: برای اطلاع از زمان‌بندی ثبت‌نام به کارتابل کاربری مراجعه کنید."},
	{3, "DOCUMENT_NOTICE", "اطلاعیهٔ مدارک", "آفاق — اطلاعیهٔ مدارک {{university}}: وضعیت درخواست‌های خود را در کارتابل کاربری پیگیری کنید."},
}

func fdSmsBulkTemplate(id int) *fdSmsTemplate {
	for i := range fdSmsBulkTemplates {
		if fdSmsBulkTemplates[i].ID == id {
			return &fdSmsBulkTemplates[i]
		}
	}
	return nil
}

var fdSmsPlaceholderRe = regexp.MustCompile(`\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}`)

// fdRenderSmsTemplate ports renderSmsTemplate: unresolved placeholder or
// empty/over-480 body ⇒ not ok.
func fdRenderSmsTemplate(template string, vars map[string]string) (string, bool) {
	unresolved := false
	body := fdSmsPlaceholderRe.ReplaceAllStringFunc(template, func(m string) string {
		key := fdSmsPlaceholderRe.FindStringSubmatch(m)[1]
		if v, ok := vars[key]; ok {
			return v
		}
		unresolved = true
		return ""
	})
	body = strings.TrimSpace(body)
	if unresolved || body == "" || len([]rune(body)) > 480 {
		return "", false
	}
	return body, true
}

// fdSmsVolumeAllowed ports smsVolumeAllowed.
func fdSmsVolumeAllowed(count, maxPerBatch, usedToday, maxPerDay int) bool {
	if count < 1 {
		return false
	}
	if maxPerBatch < 1 {
		maxPerBatch = 100
	}
	if maxPerDay < 1 {
		maxPerDay = 1000
	}
	if usedToday < 0 {
		usedToday = 0
	}
	return count <= maxPerBatch && usedToday+count <= maxPerDay
}

// fdSummarizeSmsAttempts ports summarizeSmsBulkAttempts (empty ⇒ FAILED).
func fdSummarizeSmsAttempts(statuses []string) (sent, failed, skipped int, status string) {
	for _, s := range statuses {
		switch s {
		case "SENT":
			sent++
		case "SKIPPED":
			skipped++
		default:
			failed++
		}
	}
	switch {
	case len(statuses) > 0 && sent == len(statuses):
		status = "SENT"
	case sent > 0:
		status = "PARTIAL"
	case len(statuses) > 0 && skipped == len(statuses):
		status = "SKIPPED"
	default:
		status = "FAILED"
	}
	return
}

type fdSmsBulkConfig struct {
	Enabled     bool
	FlagEnabled bool
	ProviderID  string
	MaxPerBatch int
	MaxPerDay   int
}

func fdEnvFlag(names ...string) bool {
	for _, n := range names {
		switch strings.ToLower(strings.TrimSpace(os.Getenv(n))) {
		case "1", "true", "yes", "on":
			return true
		}
	}
	return false
}

func fdEnvPositiveInt(name string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		return fallback
	}
	return n
}

// fdSmsBulkCfg ports getSmsBulkConfig: flag off by default, provider required.
func (a *AdminAPI) fdSmsBulkCfg(ctx context.Context) fdSmsBulkConfig {
	provider := ""
	if a.Svc.Store != nil {
		if v, err := a.Svc.Store.Get(ctx, "SMS_PROVIDER"); err == nil {
			provider = strings.TrimSpace(v)
		}
	}
	if provider == "" {
		provider = strings.TrimSpace(os.Getenv("SMS_PROVIDER"))
	}
	flag := fdEnvFlag("AFAGH_SMS_BULK_ENABLED", "SMS_BULK_ENABLED")
	return fdSmsBulkConfig{
		Enabled: flag && provider != "", FlagEnabled: flag, ProviderID: provider,
		MaxPerBatch: fdEnvPositiveInt("AFAGH_SMS_BULK_MAX_PER_BATCH", 100),
		MaxPerDay:   fdEnvPositiveInt("AFAGH_SMS_BULK_MAX_PER_DAY", 1000),
	}
}

type fdSmsBulkInput struct {
	TemplateID int                      `json:"templateId"`
	UserIDs    []int64                  `json:"userIds"`
	Audience   *admin.BroadcastAudience `json:"audience"`
}

func fdNormalizeUserIDs(raw []int64) []int64 {
	seen := map[int64]bool{}
	out := []int64{}
	for _, id := range raw {
		if id > 0 && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// fdAudienceUserIDs resolves a broadcast audience to user IDs (cap 5000),
// mirroring audienceUserIds hierarchy rules. University scope is mandatory.
func (a *AdminAPI) fdAudienceUserIDs(ctx context.Context, uniID int64, aud admin.BroadcastAudience) ([]int64, error) {
	pool := a.Svc.DB.Pool
	out := map[int64]bool{}
	order := []int64{}
	addRows := func(query string, args ...any) error {
		rows, err := pool.Query(ctx, query, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err == nil && !out[id] && len(order) < 5000 {
				out[id] = true
				order = append(order, id)
			}
		}
		return rows.Err()
	}
	role := strings.ToLower(strings.TrimSpace(aud.Role))
	if role != "student" && role != "staff" && role != "both" {
		return nil, fmt.Errorf("فیلتر مخاطبان نامعتبر است.")
	}
	if role == "student" || role == "both" {
		if aud.OfferingID != nil && *aud.OfferingID > 0 {
			active := ""
			if aud.ActiveOnly {
				active = " and st.status = 'ACTIVE'"
			}
			if err := addRows(`
				select u.id from enrollments e
				  join students st on st.id = e."studentId"
				  join users u on u.id = st."userId"
				  join course_offerings o on o.id = e."offeringId"
				 where e."offeringId" = $1 and coalesce(u."isActive",1) = 1
				   and (st."universityId" = $2 or st."universityId" is null)
				   and (o."universityId" = $2 or o."universityId" is null)`+active+`
				 limit 5000`, *aud.OfferingID, uniID); err != nil {
				return nil, err
			}
		} else {
			conds := []string{`coalesce(u."isActive",1) = 1`, `(st."universityId" = $1 or st."universityId" is null)`}
			args := []any{uniID}
			addCond := func(cond string, v any) {
				args = append(args, v)
				conds = append(conds, fmt.Sprintf(cond, len(args)))
			}
			if aud.ActiveOnly {
				conds = append(conds, `st.status = 'ACTIVE'`)
			}
			// Most specific level wins (major > department > faculty).
			switch {
			case aud.MajorID != nil && *aud.MajorID > 0:
				addCond(`st."majorId" = $%d`, *aud.MajorID)
			case aud.DepartmentID != nil && *aud.DepartmentID > 0:
				addCond(`st."majorId" in (select id from majors where "departmentId" = $%d)`, *aud.DepartmentID)
			case aud.FacultyID != nil && *aud.FacultyID > 0:
				addCond(`st."majorId" in (select id from majors where "facultyId" = $%d)`, *aud.FacultyID)
			}
			if aud.EntryYear != nil && *aud.EntryYear > 0 {
				addCond(`st."entryYear" = $%d`, *aud.EntryYear)
			}
			if err := addRows(`select u.id from students st join users u on u.id = st."userId"
				where `+strings.Join(conds, " and ")+` limit 5000`, args...); err != nil {
				return nil, err
			}
		}
	}
	if (role == "staff" || role == "both") && len(order) < 5000 {
		if aud.OfferingID != nil && *aud.OfferingID > 0 {
			active := ""
			if aud.ActiveOnly {
				active = ` and coalesce(s."isActive",1) = 1`
			}
			if err := addRows(`
				select u.id from staff s join users u on u.id = s."userId"
				 where coalesce(u."isActive",1) = 1
				   and (s."universityId" = $2 or s."universityId" is null)`+active+`
				   and s.id in (select "professorId" from course_offerings
				                 where id = $1 and ("universityId" = $2 or "universityId" is null)
				                union
				                select op."staffId" from offering_professors op
				                  join course_offerings o on o.id = op."offeringId"
				                 where op."offeringId" = $1
				                   and (o."universityId" = $2 or o."universityId" is null))
				 limit 100`, *aud.OfferingID, uniID); err != nil {
				return nil, err
			}
		} else {
			conds := []string{`coalesce(u."isActive",1) = 1`, `(s."universityId" = $1 or s."universityId" is null)`}
			args := []any{uniID}
			if aud.ActiveOnly {
				conds = append(conds, `coalesce(s."isActive",1) = 1`)
			}
			if aud.DepartmentID != nil && *aud.DepartmentID > 0 {
				args = append(args, *aud.DepartmentID)
				conds = append(conds, fmt.Sprintf(`s."departmentId" = $%d`, len(args)))
			} else if aud.FacultyID != nil && *aud.FacultyID > 0 {
				args = append(args, *aud.FacultyID)
				conds = append(conds, fmt.Sprintf(`s."facultyId" = $%d`, len(args)))
			}
			if err := addRows(`select u.id from staff s join users u on u.id = s."userId"
				where `+strings.Join(conds, " and ")+` limit 5000`, args...); err != nil {
				return nil, err
			}
		}
	}
	return order, nil
}

type fdRecipient struct {
	userID int64
	to     string
}

// fdLoadRecipients ports loadSmsBulkRecipients: university-scoped, channel
// address preferred over users.mobile, normalized server-side only.
func (a *AdminAPI) fdLoadRecipients(ctx context.Context, uniID int64, userIDs []int64) ([]fdRecipient, int) {
	if uniID <= 0 || len(userIDs) == 0 {
		return nil, len(userIDs)
	}
	rows, err := a.Svc.DB.Pool.Query(ctx, `
		select u.id, u.mobile, nc.address
		  from users u
		  left join notification_channels nc
		         on nc."userId" = u.id and nc.channel = 'SMS' and coalesce(nc."isActive",1) = 1
		 where u.id = any($1) and coalesce(u."isActive",1) = 1
		   and (u."universityId" = $2
		        or u.id in (select "userId" from students where "universityId" = $2)
		        or u.id in (select "userId" from staff where "universityId" = $2))
		 limit $3`, userIDs, uniID, len(userIDs))
	if err != nil {
		return nil, len(userIDs)
	}
	defer rows.Close()
	valid := []fdRecipient{}
	seen := map[int64]bool{}
	for rows.Next() {
		var id int64
		var mobile, channel *string
		if err := rows.Scan(&id, &mobile, &channel); err != nil || seen[id] {
			continue
		}
		to := ""
		if channel != nil {
			to = normalizeSmsRecipient(*channel)
		}
		if to == "" && mobile != nil {
			to = normalizeSmsRecipient(*mobile)
		}
		if to == "" {
			continue
		}
		seen[id] = true
		valid = append(valid, fdRecipient{userID: id, to: to})
	}
	invalid := len(userIDs) - len(valid)
	if invalid < 0 {
		invalid = 0
	}
	return valid, invalid
}

func fdMaskedSample(valid []fdRecipient) []string {
	out := []string{}
	for i, r := range valid {
		if i >= 10 {
			break
		}
		out = append(out, comms.MaskMobile(r.to))
	}
	return out
}

// fdSmsActor enforces canRoleSendSms (ADMIN/EDU_EXPERT) + university scope.
func (a *AdminAPI) fdSmsActor(c *gin.Context) (*session.User, *int64, string) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT"})
	if user == nil {
		return nil, nil, ""
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	title := ""
	if uniID != nil {
		_ = a.Svc.DB.Pool.QueryRow(c.Request.Context(),
			`select title from universities where id = $1`, *uniID).Scan(&title)
	}
	return user, uniID, title
}

func (a *AdminAPI) fdResolveSmsInput(c *gin.Context, uniID *int64) (fdSmsBulkInput, []int64, bool) {
	var in fdSmsBulkInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "status": "SKIPPED",
			"reason": "INVALID_INPUT", "error": "درخواست نامعتبر است."})
		return in, nil, false
	}
	ids := fdNormalizeUserIDs(in.UserIDs)
	if len(ids) == 0 && in.Audience != nil {
		if uniID == nil {
			return in, nil, true // caller reports INVALID_UNIVERSITY/DISABLED first
		}
		resolved, err := a.fdAudienceUserIDs(c.Request.Context(), *uniID, *in.Audience)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "status": "SKIPPED",
				"reason": "INVALID_AUDIENCE", "error": "فیلتر مخاطبان نامعتبر است."})
			return in, nil, false
		}
		ids = resolved
	}
	return in, ids, true
}

func (a *AdminAPI) fdSmsBulkTemplates(c *gin.Context) {
	if a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT"}) == nil {
		return
	}
	cfg := a.fdSmsBulkCfg(c.Request.Context())
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"templates": fdSmsBulkTemplates, "enabled": cfg.Enabled,
		"maxPerBatch": cfg.MaxPerBatch, "maxPerDay": cfg.MaxPerDay,
	}})
}

// fdSmsBulkPreview ports previewSmsBulk (masked sample only).
func (a *AdminAPI) fdSmsBulkPreview(c *gin.Context) {
	user, uniID, uniTitle := a.fdSmsActor(c)
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	cfg := a.fdSmsBulkCfg(ctx)
	in, ids, ok := a.fdResolveSmsInput(c, uniID)
	if !ok {
		return
	}
	tpl := fdSmsBulkTemplate(in.TemplateID)
	preview := func(status, reason, msg string) {
		c.JSON(http.StatusOK, gin.H{"ok": false, "status": status, "enabled": cfg.Enabled,
			"count": len(ids), "validCount": 0, "invalidCount": 0,
			"maskedSample": []string{}, "reason": reason, "error": msg})
	}
	if tpl == nil {
		preview("SKIPPED", "INVALID_TEMPLATE", "قالب پیامک انتخاب‌شده مجاز نیست.")
		return
	}
	if !cfg.Enabled {
		preview("DISABLED", "DISABLED", "ارسال پیامک گروهی در حال حاضر غیرفعال است.")
		return
	}
	if uniID == nil {
		preview("SKIPPED", "INVALID_UNIVERSITY", "دانشگاه فعال مشخص نیست.")
		return
	}
	if len(ids) == 0 {
		preview("SKIPPED", "NO_RECIPIENTS", "هیچ مخاطبی با این فیلترها پیدا نشد.")
		return
	}
	if len(ids) > cfg.MaxPerBatch {
		preview("SKIPPED", "BATCH_LIMIT",
			fmt.Sprintf("تعداد مخاطبان از سقف هر دسته (%d نفر) بیشتر است؛ فیلتر را محدودتر کنید.", cfg.MaxPerBatch))
		return
	}
	title := strings.TrimSpace(uniTitle)
	if title == "" {
		title = "دانشگاه"
	}
	if _, ok := fdRenderSmsTemplate(tpl.Template, map[string]string{"university": title}); !ok {
		preview("SKIPPED", "TEMPLATE_RENDER_FAILED", "قالب پیامک قابل استفاده نیست.")
		return
	}
	valid, invalid := a.fdLoadRecipients(ctx, *uniID, ids)
	if len(valid) == 0 {
		c.JSON(http.StatusOK, gin.H{"ok": false, "status": "SKIPPED", "enabled": true,
			"count": len(ids), "validCount": 0, "invalidCount": len(ids),
			"maskedSample": []string{}, "reason": "NO_VALID_RECIPIENTS",
			"error": "هیچ گیرندهٔ دارای شمارهٔ معتبری در این محدوده پیدا نشد."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "status": "READY", "enabled": true,
		"count": len(ids), "validCount": len(valid), "invalidCount": invalid,
		"maskedSample": fdMaskedSample(valid)})
}

// fdWriteAuditTx writes a hash-chain audit row inside tx; error is returned
// (unlike best-effort callers) so bulk-SMS queueing stays fail-closed.
func fdWriteAuditTx(ctx context.Context, tx pgx.Tx, actorID int64, action, entityType string, details map[string]any) error {
	raw, _ := json.Marshal(details)
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte(prev + "|" + action + "|0|" + now))
	_, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,$3,null,$4,$5,$6)`,
		actorID, action, entityType, string(raw), prev, hex.EncodeToString(h[:]))
	return err
}

func (a *AdminAPI) fdSmsBulkAudit(ctx context.Context, actorID, uniID int64, role, provider string, templateID *int, count int, success *bool, reason string) {
	tx, err := a.Svc.DB.Pool.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	details := map[string]any{"universityId": uniID, "actorUserId": actorID, "role": role, "providerId": provider}
	if templateID != nil {
		details["templateId"] = *templateID
	}
	if count > 0 {
		details["recipientCount"] = count
	}
	if success != nil {
		details["success"] = *success
	}
	if reason != "" {
		details["reason"] = reason
	}
	_ = fdWriteAuditTx(ctx, tx, actorID, "SMS_BULK_SEND", "sms_bulk", details)
	_ = tx.Commit(ctx)
}

// fdSmsBulkSend ports sendSmsBulk: PENDING delivery rows + audit are queued
// in one transaction before any provider call; masked targets only.
func (a *AdminAPI) fdSmsBulkSend(c *gin.Context) {
	user, uniID, uniTitle := a.fdSmsActor(c)
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	cfg := a.fdSmsBulkCfg(ctx)
	role := ""
	for _, r := range user.Roles {
		if r == "ADMIN" || r == "EDU_EXPERT" {
			role = r
			break
		}
	}
	empty := func(status, reason, msg string) {
		c.JSON(http.StatusOK, gin.H{"ok": false, "status": status, "sent": 0,
			"failed": 0, "skipped": 0, "maskedSample": []string{}, "reason": reason, "error": msg})
	}
	if uniID == nil {
		empty("SKIPPED", "INVALID_UNIVERSITY", "دانشگاه فعال مشخص نیست.")
		return
	}
	in, ids, ok := a.fdResolveSmsInput(c, uniID)
	if !ok {
		return
	}
	tpl := fdSmsBulkTemplate(in.TemplateID)
	var tplID *int
	if tpl != nil {
		tplID = &tpl.ID
	}
	auditFail := func(reason string, count int) {
		f := false
		a.fdSmsBulkAudit(ctx, user.ID, *uniID, role, cfg.ProviderID, tplID, count, &f, reason)
	}
	if !cfg.Enabled {
		auditFail("DISABLED", len(ids))
		empty("DISABLED", "DISABLED", "ارسال پیامک گروهی در حال حاضر غیرفعال است.")
		return
	}
	if tpl == nil {
		auditFail("INVALID_TEMPLATE", len(ids))
		empty("SKIPPED", "INVALID_TEMPLATE", "قالب پیامک انتخاب‌شده مجاز نیست.")
		return
	}
	if len(ids) == 0 {
		auditFail("NO_RECIPIENTS", 0)
		empty("SKIPPED", "NO_RECIPIENTS", "هیچ مخاطبی با این فیلترها پیدا نشد.")
		return
	}
	if len(ids) > cfg.MaxPerBatch {
		auditFail("BATCH_LIMIT", len(ids))
		empty("SKIPPED", "BATCH_LIMIT",
			fmt.Sprintf("تعداد مخاطبان از سقف هر دسته (%d نفر) بیشتر است؛ فیلتر را محدودتر کنید.", cfg.MaxPerBatch))
		return
	}
	title := strings.TrimSpace(uniTitle)
	if title == "" {
		title = "دانشگاه"
	}
	body, ok := fdRenderSmsTemplate(tpl.Template, map[string]string{"university": title})
	if !ok {
		auditFail("TEMPLATE_RENDER_FAILED", len(ids))
		empty("SKIPPED", "TEMPLATE_RENDER_FAILED", "قالب پیامک قابل استفاده نیست.")
		return
	}
	valid, _ := a.fdLoadRecipients(ctx, *uniID, ids)
	if len(valid) == 0 {
		auditFail("NO_VALID_RECIPIENTS", 0)
		empty("SKIPPED", "NO_VALID_RECIPIENTS", "هیچ گیرندهٔ دارای شمارهٔ معتبری در این محدوده پیدا نشد.")
		return
	}
	usedToday := 0
	_ = a.Svc.DB.Pool.QueryRow(ctx, `
		select count(*)::int from notification_deliveries
		 where channel = 'SMS' and status = 'SENT' and "createdAt" >= date_trunc('day', now())`).Scan(&usedToday)
	if !fdSmsVolumeAllowed(len(valid), cfg.MaxPerBatch, usedToday, cfg.MaxPerDay) {
		auditFail("VOLUME_LIMIT", len(valid))
		empty("SKIPPED", "VOLUME_LIMIT", "سقف روزانهٔ ارسال پیامک تکمیل شده یا تعداد از سقف مجاز بیشتر است.")
		return
	}
	if a.Messaging == nil {
		empty("FAILED", "NO_PROVIDER", "سرویس پیامک در دسترس نیست.")
		return
	}

	// Queue PENDING rows + QUEUED audit before any provider call (fail-closed).
	eventCode := fmt.Sprintf("SMS_BULK_%d_%d", user.ID, time.Now().UnixMilli())
	type queued struct {
		deliveryID int64
		to, masked string
	}
	queue := []queued{}
	tx, err := a.Svc.DB.Pool.Begin(ctx)
	if err != nil {
		empty("FAILED", "QUEUE_WRITE_FAILED", "ثبت صف ارسال پیامک ناموفق بود؛ هیچ پیامکی ارسال نشد.")
		return
	}
	queueErr := func() error {
		for _, r := range valid {
			masked := comms.MaskMobile(r.to)
			var deliveryID int64
			bodyClip := body
			if len([]rune(bodyClip)) > 1000 {
				bodyClip = string([]rune(bodyClip)[:1000])
			}
			if err := tx.QueryRow(ctx, `
				insert into notification_deliveries
				  ("userId","eventCode",channel,target,status,error,body,"universityId")
				values ($1,$2,'SMS',$3,'PENDING',null,$4,$5) returning id`,
				r.userID, eventCode, masked, bodyClip, *uniID).Scan(&deliveryID); err != nil {
				return err
			}
			queue = append(queue, queued{deliveryID: deliveryID, to: r.to, masked: masked})
		}
		return fdWriteAuditTx(ctx, tx, user.ID, "SMS_BULK_QUEUED", "sms_bulk", map[string]any{
			"universityId": *uniID, "actorUserId": user.ID, "role": role,
			"providerId": cfg.ProviderID, "templateId": tpl.ID,
			"recipientCount": len(valid), "reason": "QUEUED",
		})
	}()
	if queueErr != nil {
		_ = tx.Rollback(ctx)
		empty("FAILED", "QUEUE_WRITE_FAILED", "ثبت صف ارسال پیامک ناموفق بود؛ هیچ پیامکی ارسال نشد.")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		empty("FAILED", "QUEUE_WRITE_FAILED", "ثبت صف ارسال پیامک ناموفق بود؛ هیچ پیامکی ارسال نشد.")
		return
	}

	statuses := []string{}
	maskedSample := []string{}
	type attempt struct {
		id     int64
		status string
	}
	attempts := []attempt{}
	for _, q := range queue {
		res := a.Messaging.SendSMS(ctx, q.to, body)
		status := strings.ToUpper(strings.TrimSpace(res.Status))
		if status != "SENT" && status != "SKIPPED" {
			status = "FAILED"
		}
		statuses = append(statuses, status)
		attempts = append(attempts, attempt{id: q.deliveryID, status: status})
		if len(maskedSample) < 10 {
			maskedSample = append(maskedSample, q.masked)
		}
	}
	sent, failed, skipped, status := fdSummarizeSmsAttempts(statuses)

	// Finalize delivery rows + final audit; failure here does not hide the result.
	if tx2, err := a.Svc.DB.Pool.Begin(ctx); err == nil {
		for _, at := range attempts {
			var errText *string
			if at.status == "FAILED" {
				v := "SEND_FAILED"
				errText = &v
			}
			_, _ = tx2.Exec(ctx, `update notification_deliveries set status = $1, error = $2 where id = $3`,
				at.status, errText, at.id)
		}
		reason := status
		if status == "SENT" {
			reason = ""
		}
		_ = fdWriteAuditTx(ctx, tx2, user.ID, "SMS_BULK_SEND", "sms_bulk", map[string]any{
			"universityId": *uniID, "actorUserId": user.ID, "role": role,
			"providerId": cfg.ProviderID, "templateId": tpl.ID,
			"recipientCount": len(valid), "success": status == "SENT", "reason": reason,
		})
		_ = tx2.Commit(ctx)
	}

	resp := gin.H{"ok": status == "SENT" || sent > 0, "status": status,
		"sent": sent, "failed": failed, "skipped": skipped, "maskedSample": maskedSample}
	if status != "SENT" {
		resp["reason"] = status
		if status == "PARTIAL" {
			resp["error"] = "بخشی از پیامک‌ها ارسال شد و بخشی ناموفق بود."
		} else {
			resp["error"] = "ارسال پیامک انجام نشد."
		}
	}
	c.JSON(http.StatusOK, resp)
}

// ── exam session staff attendance ──

// fdExamStaffPresenceRecord ports examStaffPresenceAction: ADMIN/EDU_EXPERT
// may record anyone, PROCTOR only themselves; identity from session.
func (a *AdminAPI) fdExamStaffPresenceRecord(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT", "PROCTOR"})
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	var in struct {
		SessionID int64   `json:"sessionId"`
		HallID    *int64  `json:"hallId"`
		StaffID   int64   `json:"staffId"`
		Role      string  `json:"role"`
		IsPresent bool    `json:"isPresent"`
		Note      *string `json:"note"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.SessionID <= 0 || in.StaffID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "جلسه یا شخص نامعتبر است."})
		return
	}
	if in.Role != "PROCTOR" && in.Role != "PROFESSOR" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نقش عامل جلسه نامعتبر است."})
		return
	}
	if in.Note != nil && len([]rune(*in.Note)) > 300 {
		v := string([]rune(*in.Note)[:300])
		in.Note = &v
	}
	var meID int64
	if err := a.Svc.DB.Pool.QueryRow(ctx, `select id from staff where "userId" = $1`, user.ID).Scan(&meID); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "پروندهٔ پرسنلی یافت نشد."})
		return
	}
	// University scope: session university (or its term's) must be the active one.
	uniID := a.Svc.UniversityID(ctx, user, a.uniCookie(c))
	var sessionUni *int64
	err := a.Svc.DB.Pool.QueryRow(ctx, `
		select coalesce(es."universityId", t."universityId")
		  from exam_sessions es left join academic_terms t on t.id = es."termId"
		 where es.id = $1`, in.SessionID).Scan(&sessionUni)
	if err != nil || uniID == nil || sessionUni == nil || *sessionUni != *uniID {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی: این مورد متعلق به دانشگاه شما نیست."})
		return
	}
	canAll := fdHasRole(user, "ADMIN", "EDU_EXPERT")
	if !canAll && in.StaffID != meID {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "شما فقط می‌توانید حضور خودتان را ثبت کنید."})
		return
	}
	// Staff and hall must belong to the same university when scoped.
	var staffUni *int64
	if err := a.Svc.DB.Pool.QueryRow(ctx, `select "universityId" from staff where id = $1`, in.StaffID).Scan(&staffUni); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شخص یافت نشد."})
		return
	}
	if staffUni != nil && *staffUni != *uniID {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی: این مورد متعلق به دانشگاه شما نیست."})
		return
	}
	if in.HallID != nil && *in.HallID > 0 {
		// exam_halls has no sessionId; scope by university when set.
		var hallUni *int64
		if err := a.Svc.DB.Pool.QueryRow(ctx, `select "universityId" from exam_halls where id = $1`, *in.HallID).Scan(&hallUni); err != nil ||
			(hallUni != nil && *hallUni != *uniID) {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "سالن یافت نشد یا متعلق به دانشگاه شما نیست."})
			return
		}
	} else {
		in.HallID = nil
	}
	method := (*string)(nil)
	if in.IsPresent {
		v := "CLOCK_IN"
		if canAll {
			v = "MANUAL_BY_EXPERT"
		}
		method = &v
	}
	present := 0
	if in.IsPresent {
		present = 1
	}
	tx, err := a.Svc.DB.Pool.Begin(ctx)
	if err != nil {
		a.fail(c, err)
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `
		insert into exam_session_staff_attendance
		  ("sessionId","hallId","staffId","role","isPresent","method","confirmedByStaffId","note","universityId")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		on conflict ("sessionId","staffId") do update set
		  "hallId" = excluded."hallId",
		  "role" = excluded."role",
		  "isPresent" = excluded."isPresent",
		  "method" = excluded."method",
		  "confirmedByStaffId" = excluded."confirmedByStaffId",
		  "note" = excluded."note",
		  "recordedAt" = now()`,
		in.SessionID, in.HallID, in.StaffID, in.Role, present, method, meID, in.Note, *uniID); err != nil {
		a.fail(c, err)
		return
	}
	// Audit in the same transaction (upstream auditChain).
	raw, _ := json.Marshal(map[string]any{"staffId": in.StaffID, "role": in.Role,
		"hallId": in.HallID, "isPresent": present})
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte(prev + "|EXAM_STAFF_PRESENCE_RECORDED|" + strconv.FormatInt(in.SessionID, 10) + "|" + now))
	if _, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,'EXAM_STAFF_PRESENCE_RECORDED','exam_session',$2,$3,$4,$5)`,
		user.ID, in.SessionID, string(raw), prev, hex.EncodeToString(h[:])); err != nil {
		a.fail(c, err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		a.fail(c, err)
		return
	}
	msg := "حضور لغو شد."
	if in.IsPresent {
		msg = "حضور ثبت شد."
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": msg})
}

// fdExamStaffPresenceList lists recorded staff attendance for one session.
func (a *AdminAPI) fdExamStaffPresenceList(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT", "PROCTOR"})
	if user == nil {
		return
	}
	sessionID, err := strconv.ParseInt(strings.TrimSpace(c.Query("sessionId")), 10, 64)
	if err != nil || sessionID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "جلسه نامعتبر است."})
		return
	}
	ctx := c.Request.Context()
	uniID := a.Svc.UniversityID(ctx, user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"rows": []any{}}})
		return
	}
	rows, err := a.Svc.DB.Pool.Query(ctx, `
		select a.id, a."sessionId", a."hallId", a."staffId", a."role",
		       coalesce(a."isPresent",0), a."method", a."confirmedByStaffId",
		       a."note", a."recordedAt"::text,
		       coalesce(u."firstName" || ' ' || u."lastName",'—'), s."staffCode"
		  from exam_session_staff_attendance a
		  join exam_sessions es on es.id = a."sessionId"
		  left join academic_terms t on t.id = es."termId"
		  left join staff s on s.id = a."staffId"
		  left join users u on u.id = s."userId"
		 where a."sessionId" = $1
		   and coalesce(a."universityId", es."universityId", t."universityId") = $2
		 order by a."role", u."lastName", a.id`, sessionID, *uniID)
	if err != nil {
		a.fail(c, err)
		return
	}
	defer rows.Close()
	type row struct {
		ID                 int64   `json:"id"`
		SessionID          int64   `json:"sessionId"`
		HallID             *int64  `json:"hallId"`
		StaffID            int64   `json:"staffId"`
		Role               string  `json:"role"`
		IsPresent          bool    `json:"isPresent"`
		Method             *string `json:"method"`
		ConfirmedByStaffID *int64  `json:"confirmedByStaffId"`
		Note               *string `json:"note"`
		RecordedAt         *string `json:"recordedAt"`
		StaffName          string  `json:"staffName"`
		StaffCode          *string `json:"staffCode"`
	}
	out := []row{}
	for rows.Next() {
		var r row
		var present int
		if err := rows.Scan(&r.ID, &r.SessionID, &r.HallID, &r.StaffID, &r.Role,
			&present, &r.Method, &r.ConfirmedByStaffID, &r.Note, &r.RecordedAt,
			&r.StaffName, &r.StaffCode); err == nil {
			r.IsPresent = present != 0
			r.StaffName = strings.TrimSpace(r.StaffName)
			out = append(out, r)
		}
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"rows": out}})
}

// ── geographic + ministry coding ──

var fdSharedCodeDomains = []string{"GENDER", "MARITAL", "RELIGION", "ACADEMIC_RANK", "STUDENT_STATUS", "DEGREE"}

// fdMapMilitarySamaToMinistry ports mapMilitarySamaToMinistry (certain only).
func fdMapMilitarySamaToMinistry(status string) *string {
	m := map[string]string{
		"خانم است و وضعیت نظام وظیفه ندارد": "780004",
		"مشمول است و دفترچه دارد":           "2",
		"مشمول است ولی دفترچه ندارد":        "2",
		"معافیت تحصیلی فعال":                "780005",
		"کارکنان متعهد خدمت ارگان‌ها":       "780006",
		"کارت پایان خدمت":                   "780001",
	}
	if v, ok := m[strings.TrimSpace(status)]; ok {
		return &v
	}
	return nil
}

// fdGeoMinistryCoding: GET ?provinceCode&cityCode&domain&resolveProvince&
// resolveCity&resolveDistrict&resolveCountry&cityTitle&cityMinistryCode&
// militaryStatus — provinces/cities/districts (بخش)/countries, ministry
// shared codes, geo resolution and city ministry resolution (unique only).
func (a *AdminAPI) fdGeoMinistryCoding(c *gin.Context) {
	user := a.requireAdmin(c)
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	pool := a.Svc.DB.Pool
	provinceCode := strings.TrimSpace(c.Query("provinceCode"))
	cityCode := strings.TrimSpace(c.Query("cityCode"))
	domain := strings.ToUpper(strings.TrimSpace(c.Query("domain")))

	type geoRow struct {
		Code         string  `json:"code"`
		Title        string  `json:"title"`
		ProvinceCode *string `json:"provinceCode,omitempty"`
		CityCode     *string `json:"cityCode,omitempty"`
		StandardCode *string `json:"standardCode"`
		SanjeshCode  *string `json:"sanjeshCode,omitempty"`
		MinistryCode *string `json:"ministryCode"`
	}
	queryGeo := func(query string, args ...any) []geoRow {
		out := []geoRow{}
		rows, err := pool.Query(ctx, query, args...)
		if err != nil {
			return out
		}
		defer rows.Close()
		for rows.Next() {
			var r geoRow
			vals, err := rows.Values()
			if err != nil || len(vals) < 2 {
				continue
			}
			// Column order is fixed by each query below; scan via Values to
			// keep one helper for the four geo tables.
			str := func(i int) *string {
				if i >= len(vals) || vals[i] == nil {
					return nil
				}
				v := fmt.Sprint(vals[i])
				return &v
			}
			if v := str(0); v != nil {
				r.Code = *v
			}
			if v := str(1); v != nil {
				r.Title = *v
			}
			r.ProvinceCode = str(2)
			r.CityCode = str(3)
			r.StandardCode = str(4)
			r.SanjeshCode = str(5)
			r.MinistryCode = str(6)
			out = append(out, r)
		}
		return out
	}

	provinces := queryGeo(`select code, title, null, null, "standardCode", "sanjeshCode", "ministryCode"
		from geo_provinces order by title`)
	var cities []geoRow
	if provinceCode != "" {
		cities = queryGeo(`select code, title, "provinceCode", null, "standardCode", null, "ministryCode"
			from geo_cities where "provinceCode" = $1 order by title`, provinceCode)
	} else {
		cities = queryGeo(`select code, title, "provinceCode", null, "standardCode", null, "ministryCode"
			from geo_cities order by title limit 5000`)
	}
	// Districts (بخش): upstream getGeoDistricts filters only when both codes given.
	var districts []geoRow
	if provinceCode != "" && cityCode != "" {
		districts = queryGeo(`select code, title, "provinceCode", "cityCode", null, null, "ministryCode"
			from geo_districts where "provinceCode" = $1 and "cityCode" = $2 order by title`,
			provinceCode, cityCode)
	} else {
		districts = queryGeo(`select code, title, "provinceCode", "cityCode", null, null, "ministryCode"
			from geo_districts order by title limit 5000`)
	}
	countries := queryGeo(`select code, title, null, null, "standardCode", null, "ministryCode"
		from geo_countries order by title`)

	// Ministry shared codes (allowlisted domains only).
	type shared struct {
		Domain       string  `json:"domain"`
		Code         string  `json:"code"`
		Title        string  `json:"title"`
		LatinTitle   *string `json:"latinTitle"`
		StandardCode *string `json:"standardCode"`
		MinistryCode *string `json:"ministryCode"`
	}
	sharedCodes := []shared{}
	domains := fdSharedCodeDomains
	if domain != "" {
		valid := false
		for _, d := range fdSharedCodeDomains {
			if d == domain {
				valid = true
			}
		}
		if !valid {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دامنهٔ کدینگ وزارت نامعتبر است."})
			return
		}
		domains = []string{domain}
	}
	srows, err := pool.Query(ctx, `
		select domain, code, title, "latinTitle", "standardCode", "ministryCode"
		  from ministry_shared_codes where domain = any($1) order by domain, code`, domains)
	if err == nil {
		for srows.Next() {
			var s shared
			if err := srows.Scan(&s.Domain, &s.Code, &s.Title, &s.LatinTitle, &s.StandardCode, &s.MinistryCode); err == nil {
				sharedCodes = append(sharedCodes, s)
			}
		}
		srows.Close()
	}

	// resolveGeoLocation
	resolved := gin.H{"provinceTitle": nil, "cityTitle": nil, "districtTitle": nil, "countryTitle": nil}
	titleOf := func(query string, args ...any) any {
		var t *string
		if err := pool.QueryRow(ctx, query, args...).Scan(&t); err == nil && t != nil {
			return *t
		}
		return nil
	}
	rp := strings.TrimSpace(c.Query("resolveProvince"))
	rc := strings.TrimSpace(c.Query("resolveCity"))
	rd := strings.TrimSpace(c.Query("resolveDistrict"))
	rn := strings.TrimSpace(c.Query("resolveCountry"))
	if rp != "" {
		resolved["provinceTitle"] = titleOf(`select title from geo_provinces where code = $1 limit 1`, rp)
	}
	if rc != "" {
		if rp != "" {
			resolved["cityTitle"] = titleOf(`select title from geo_cities where "provinceCode" = $1 and code = $2 limit 1`, rp, rc)
		} else {
			resolved["cityTitle"] = titleOf(`select title from geo_cities where code = $1 limit 1`, rc)
		}
	}
	if rd != "" && rp != "" && rc != "" {
		resolved["districtTitle"] = titleOf(`select title from geo_districts
			where "provinceCode" = $1 and "cityCode" = $2 and code = $3 limit 1`, rp, rc, rd)
	}
	if rn != "" {
		resolved["countryTitle"] = titleOf(`select title from geo_countries where code = $1 limit 1`, rn)
	}

	// City ministry resolution: by 6-digit code, else by exact normalized
	// title; ambiguous (≠1 distinct code pair) ⇒ null, like upstream.
	var cityMinistry any
	resolvePair := func(pairs [][2]string) any {
		seen := map[string][2]string{}
		for _, p := range pairs {
			if p[0] != "" && p[1] != "" {
				seen[p[1]+"::"+p[0]] = p
			}
		}
		if len(seen) != 1 {
			return nil
		}
		for _, p := range seen {
			return gin.H{"cityCode": p[0], "provinceCode": p[1]}
		}
		return nil
	}
	if code := strings.TrimSpace(c.Query("cityMinistryCode")); code != "" {
		pairs := [][2]string{}
		rows, err := pool.Query(ctx, `
			select c."ministryCode", p."ministryCode"
			  from geo_cities c join geo_provinces p on p.code = c."provinceCode"
			 where c."ministryCode" = $1 limit 2`, code)
		if err == nil {
			for rows.Next() {
				var cc, pc *string
				if err := rows.Scan(&cc, &pc); err == nil && cc != nil && pc != nil {
					pairs = append(pairs, [2]string{*cc, *pc})
				}
			}
			rows.Close()
		}
		cityMinistry = resolvePair(pairs)
	} else if title := strings.TrimSpace(c.Query("cityTitle")); title != "" {
		want := fa.NormalizeFa(title)
		pairs := [][2]string{}
		rows, err := pool.Query(ctx, `
			select c.title, c."ministryCode", p."ministryCode"
			  from geo_cities c join geo_provinces p on p.code = c."provinceCode"`)
		if err == nil {
			for rows.Next() {
				var t string
				var cc, pc *string
				if err := rows.Scan(&t, &cc, &pc); err == nil && cc != nil && pc != nil &&
					fa.NormalizeFa(t) == want {
					pairs = append(pairs, [2]string{*cc, *pc})
				}
			}
			rows.Close()
		}
		cityMinistry = resolvePair(pairs)
	}

	sort.Strings(domains)
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"provinces": provinces, "cities": cities, "districts": districts,
		"countries": countries, "sharedCodeDomains": fdSharedCodeDomains,
		"sharedCodes": sharedCodes, "resolved": resolved,
		"cityMinistry":         cityMinistry,
		"militaryMinistryCode": fdMapMilitarySamaToMinistry(c.Query("militaryStatus")),
	}})
}
