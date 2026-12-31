// Admin request decisions — port of app/admin/actions.ts approve/reject
// (council inbox), including enrollment-linked council conversion with the
// financial-clearance, active-student, enrollment-window and capacity gates.
package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"

	"backend-go/internal/finance"
	"backend-go/internal/jalali"
)

type councilSettings struct{ api *AdminAPI }

func (s councilSettings) Get(ctx context.Context, key string) (string, error) {
	if s.api == nil || s.api.Svc == nil || s.api.Svc.Store == nil {
		return "", errors.New("settings unavailable")
	}
	return s.api.Svc.Store.Get(ctx, key)
}

func (a *AdminAPI) assertEnrollmentWriteAdd(ctx context.Context, tx pgx.Tx, termID *int64) string {
	if termID == nil {
		return "نیمسال جاری فعال نیست."
	}
	var isOpen *int
	var start, end *time.Time
	err := tx.QueryRow(ctx, `
		select "isEnrollmentOpen", "enrollmentStartDate", "enrollmentEndDate"
		  from academic_terms where id = $1`, *termID).Scan(&isOpen, &start, &end)
	if err != nil {
		return "نیمسال جاری فعال نیست."
	}
	if isOpen == nil || *isOpen == 0 {
		return "انتخاب واحد موقتاً توسط آموزش بسته شده است."
	}
	raw, err := councilSettings{a}.Get(ctx, "ENROLLMENT_WINDOW_OPEN")
	globalOpen := false
	if err == nil {
		switch strings.ToLower(strings.TrimSpace(raw)) {
		case "1", "true", "yes", "on":
			globalOpen = true
		}
	}
	if !globalOpen {
		return "انتخاب واحد موقتاً توسط آموزش بسته شده است."
	}
	now := time.Now()
	if start != nil && now.Before(*start) {
		return "پنجرهٔ انتخاب واحد از " + jalali.ToShamsi(start.Format("2006-01-02")) + " باز می‌شود."
	}
	if end != nil && now.After(*end) {
		return "مهلت انتخاب واحد در " + jalali.ToShamsi(end.Format("2006-01-02")) + " پایان یافت."
	}
	return ""
}

// requestDecision — POST /admin/requests/:id/decision  {action: APPROVE|REJECT, reason?}
func (a *AdminAPI) requestDecision(c *gin.Context) {
	user := a.requireAdmin(c)
	if user == nil {
		return
	}
	isAdmin := false
	for _, r := range user.Roles {
		if r == "ADMIN" {
			isAdmin = true
		}
	}
	if !isAdmin {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی به پنل مدیریت مجاز نیست."})
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	var body struct {
		Action string `json:"action"`
		Reason string `json:"reason"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	action := strings.ToUpper(strings.TrimSpace(body.Action))
	if action != "APPROVE" && action != "REJECT" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اقدام نامعتبر است."})
		return
	}
	ctx := c.Request.Context()
	uniID := a.Svc.UniversityID(ctx, user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه فعال نامشخص است."})
		return
	}
	var reqUni, stuUni *int64
	err = a.Svc.DB.Pool.QueryRow(ctx, `
		select r."universityId", st."universityId"
		  from student_requests r
		  left join students st on st.id = r."studentId"
		 where r.id = $1`, id).Scan(&reqUni, &stuUni)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست یافت نشد."})
		return
	}
	owner := reqUni
	if owner == nil {
		owner = stuUni
	}
	if owner != nil && *owner != *uniID {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست متعلق به دانشگاه دیگری است."})
		return
	}

	newStatus := "APPROVED"
	if action == "REJECT" {
		newStatus = "REJECTED"
	}
	tx, err := a.Svc.DB.Pool.Begin(ctx)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خطای داخلی سرور."})
		return
	}
	defer tx.Rollback(ctx)
	fail := func(msg string) {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": msg})
	}

	var reqID, studentID int64
	var track *string
	var relatedEnroll *int64
	qerr := tx.QueryRow(ctx, `
		update student_requests r set status = $2, "updatedAt" = now()
		 where r.id = $1 and r.status in ('SUBMITTED','IN_REVIEW','DRAFT')
		 returning r.id, r."studentId", r."trackingCode", r."relatedEnrollmentId"`,
		id, newStatus).Scan(&reqID, &studentID, &track, &relatedEnroll)
	if qerr != nil {
		var cur string
		_ = tx.QueryRow(ctx, `select status from student_requests where id = $1`, id).Scan(&cur)
		if cur != "" {
			fail("این درخواست قبلاً پردازش شده است.")
		} else {
			fail("درخواست یافت نشد.")
		}
		return
	}
	trackingCode := ""
	if track != nil {
		trackingCode = *track
	}
	var offeringID *int64

	if action == "APPROVE" && relatedEnroll != nil && *relatedEnroll > 0 {
		var enrStatus *string
		err := tx.QueryRow(ctx, `
			select status, "offeringId" from enrollments where id = $1`, *relatedEnroll).
			Scan(&enrStatus, &offeringID)
		if err != nil {
			fail("ثبت‌نام مرتبط با درخواست یافت نشد — تراکنش برگشت خورد.")
			return
		}
		status := ""
		if enrStatus != nil {
			status = *enrStatus
		}
		if status != "REGISTERED" && status != "DROPPED" {
			if offeringID == nil {
				fail("ارائهٔ درس مرتبط با درخواست یافت نشد — تراکنش برگشت خورد.")
				return
			}
			var termID *int64
			err := tx.QueryRow(ctx, `select "termId" from course_offerings where id = $1`, *offeringID).Scan(&termID)
			if err != nil {
				fail("ارائهٔ درس مرتبط با درخواست یافت نشد — تراکنش برگشت خورد.")
				return
			}
			termForGate := int64(0)
			if termID != nil {
				termForGate = *termID
			}
			evaluator := finance.NewPolicyEvaluator(a.Svc.DB.Pool, councilSettings{a})
			if finErr := evaluator.AssertFinancialClearance(ctx, studentID, termForGate, uniID); finErr != "" {
				fail("تبدیل ارجاع شورا به ثبت قطعی ممکن نیست — " + finErr)
				return
			}
			var stuStatus *string
			_ = tx.QueryRow(ctx, `select status from students where id = $1`, studentID).Scan(&stuStatus)
			if stuStatus == nil || *stuStatus != "ACTIVE" {
				fail("وضعیت دانشجو فعال نیست؛ ارجاع شورا قابل تبدیل به ثبت قطعی نیست.")
				return
			}
			if winErr := a.assertEnrollmentWriteAdd(ctx, tx, termID); winErr != "" {
				fail("تبدیل ارجاع شورا به ثبت قطعی خارج از پنجرهٔ انتخاب واحد ممکن نیست — " + winErr + " در صورت نیاز واقعی، ابتدا پنجرهٔ انتخاب واحد را باز کنید.")
				return
			}
		}
		var transitionedOffering *int64
		err = tx.QueryRow(ctx, `
			update enrollments set status = 'REGISTERED'
			 where id = $1 and status <> 'REGISTERED' and status <> 'DROPPED'
			 returning "offeringId"`, *relatedEnroll).Scan(&transitionedOffering)
		if err == nil {
			tag, err := tx.Exec(ctx, `
				update course_offerings set "enrolledCount" = "enrolledCount" + 1
				 where id = $1 and ("enrolledCount" < capacity or capacity <= 0)`, transitionedOffering)
			if err != nil || tag.RowsAffected() == 0 {
				fail("ظرفیت این درس پس از ارجاع تکمیل شده است؛ ارجاع قابل تبدیل به ثبت قطعی نیست و در وضعیت «در انتظار شورا» باقی ماند.")
				return
			}
		} else if !errors.Is(err, pgx.ErrNoRows) {
			fail("خطا در تأیید درخواست")
			return
		}
	}

	if action == "REJECT" && relatedEnroll != nil && *relatedEnroll > 0 {
		var rejectedOffering *int64
		err := tx.QueryRow(ctx, `
			update enrollments set status = 'REJECTED'
			 where id = $1 and status <> 'REGISTERED' and status <> 'DROPPED'
			 returning "offeringId"`, *relatedEnroll).Scan(&rejectedOffering)
		if err == nil {
			offeringID = rejectedOffering
		} else if !errors.Is(err, pgx.ErrNoRows) {
			fail("خطا در رد درخواست")
			return
		}
	}

	var studentUserID *int64
	_ = tx.QueryRow(ctx, `select "userId" from students where id = $1`, studentID).Scan(&studentUserID)
	if studentUserID != nil {
		eventCode := "COUNCIL_APPROVED"
		text := "درخواست شورای آموزشی شما با کد رهگیری " + trackingCode + " تایید شد و درس به‌صورت قطعی در کارنامه ثبت گردید."
		if action == "REJECT" {
			eventCode = "COUNCIL_REJECTED"
			reason := body.Reason
			if len([]rune(reason)) > 300 {
				reason = string([]rune(reason)[:300])
			}
			if reason == "" {
				reason = "عدم احراز شرایط کمیسیون"
			}
			text = "درخواست شورای آموزشی شما با کد رهگیری " + trackingCode + " رد شد. دلیل: " + reason
		}
		payload, _ := json.Marshal(map[string]any{"text": text})
		if _, err := tx.Exec(ctx, `
			insert into notifications ("userId","eventCode",payload) values ($1,$2,$3)`,
			*studentUserID, eventCode, string(payload)); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خطای داخلی سرور."})
			return
		}
	}

	// Chained audit row. Next action/entity are council_approval/enrollments;
	// entityId is 0 when there is no related enrollment (Go audit convention).
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	detailsMap := map[string]any{
		"decision": newStatus, "studentId": studentID,
		"offeringId": offeringID, "trackingCode": trackingCode,
	}
	if action == "REJECT" {
		reason := body.Reason
		if len([]rune(reason)) > 300 {
			reason = string([]rune(reason)[:300])
		}
		if body.Reason == "" {
			detailsMap["reason"] = nil
		} else {
			detailsMap["reason"] = reason
		}
	}
	details, _ := json.Marshal(detailsMap)
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	entityID := int64(0)
	if relatedEnroll != nil {
		entityID = *relatedEnroll
	}
	sum := sha256.Sum256([]byte(prev + "|council_approval|enrollments|" + strconv.FormatInt(entityID, 10) + "|" + nowISO))
	ip := strings.TrimSpace(strings.Split(c.GetHeader("x-forwarded-for"), ",")[0])
	if ip == "" {
		ip = OpsClientIP(c)
	}
	if _, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash, "ipAddress")
		values ($1, 'council_approval', 'enrollments', $2, $3, $4, $5, nullif($6,''))`,
		user.ID, entityID, string(details), prev, hex.EncodeToString(sum[:]), ip); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خطای داخلی سرور."})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خطای داخلی سرور."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "status": newStatus})
}
