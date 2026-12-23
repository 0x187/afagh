// Legacy student grade-objection CREATE — port of
// submitGradeObjectionAction (student/requests/actions.ts), which has no
// UI caller in Next. Inserts into grade_objections with the
// GRADE_OBJECTION_CREATE audit entry (entity grade_objection) in the
// same transaction. Deadline (مادهٔ ۸): explicit GRADE_OBJECTION_DEADLINE
// setting wins; otherwise announcedAt (offering gradesFinalizedAt) +
// 10 days (undergraduate/short) or 20 days (graduate), end of day local.
// Compliance overrides/regulation layer for the window are not
// replicated (the resolver lives in the admin package).
package student

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/objectionaudit"
)

var explicitDeadlineRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// gradeObjectionDeadline ports gradeObjectionDeadline (compliance-policy).
func gradeObjectionDeadline(explicit string, announcedAt *time.Time, windowDays int, loc *time.Location) *time.Time {
	if explicitDeadlineRe.MatchString(strings.TrimSpace(explicit)) {
		d, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(explicit), loc)
		if err != nil {
			return nil
		}
		end := time.Date(d.Year(), d.Month(), d.Day(), 23, 59, 59, 0, loc)
		return &end
	}
	if announcedAt == nil {
		return nil
	}
	if windowDays < 1 {
		windowDays = 1
	}
	d := announcedAt.In(loc).AddDate(0, 0, windowDays)
	end := time.Date(d.Year(), d.Month(), d.Day(), 23, 59, 59, 0, loc)
	return &end
}

// objectionWindowDays is the legal default by level group.
func objectionWindowDays(degreeCode, degreeTitle string) int {
	m := strings.ToUpper(strings.TrimSpace(degreeCode))
	m = maghtaPrefix.ReplaceAllString(m, "")
	switch m {
	case "3", "MS", "4", "6", "7", "8", "PHD":
		return 20
	}
	if strings.Contains(degreeTitle, "دکتر") || strings.Contains(degreeTitle, "ارشد") {
		return 20
	}
	return 10
}

// SubmitGradeObjection ports submitGradeObjectionAction.
func (s *Service) SubmitGradeObjection(ctx context.Context, userID, enrollmentID int64, requestText string) error {
	me, err := s.Resolve(ctx, userID)
	if err != nil {
		return err
	}
	if me == nil {
		return errors.New("پروندهٔ دانشجویی یافت نشد.")
	}
	text := strings.TrimSpace(requestText)
	if len([]rune(text)) < 5 {
		return errors.New("متن اعتراض بسیار کوتاه است.")
	}

	// Deadline first (Next order): announcedAt from the offering.
	var announcedAt *time.Time
	_ = s.Pool.QueryRow(ctx, `
		select o."gradesFinalizedAt" from enrollments e
		join course_offerings o on o.id = e."offeringId"
		where e.id = $1`, enrollmentID).Scan(&announcedAt)
	explicit := ""
	if s.Settings != nil {
		explicit, _ = s.Settings.Get(ctx, "GRADE_OBJECTION_DEADLINE")
	}
	var degreeCode, degreeTitle string
	if me.DegreeLevelID != nil {
		_ = s.Pool.QueryRow(ctx, `select coalesce(code,''), coalesce(title,'') from degree_level_configs where id = $1`,
			*me.DegreeLevelID).Scan(&degreeCode, &degreeTitle)
	}
	end := gradeObjectionDeadline(explicit, announcedAt, objectionWindowDays(degreeCode, degreeTitle), time.Local)
	if end == nil {
		return errors.New("پنجرهٔ اعتراض به نمره در حال حاضر باز نیست.")
	}
	if time.Now().After(*end) {
		return errors.New("مهلت اعتراض به نمره به پایان رسیده است.")
	}

	var (
		enrStudentID int64
		grade        *float64
		gradeStatus  *string
		offeringID   int64
	)
	err = s.Pool.QueryRow(ctx, `
		select "studentId", "gradeValue", "gradeStatus", "offeringId"
		  from enrollments where id = $1`, enrollmentID).
		Scan(&enrStudentID, &grade, &gradeStatus, &offeringID)
	if err != nil || enrStudentID != me.ID {
		return errors.New("این ثبت‌نام متعلق به شما نیست.")
	}
	if grade == nil && (gradeStatus == nil || *gradeStatus != "FINALIZED") {
		return errors.New("نمرهٔ این درس هنوز قطعی نشده است.")
	}

	var dup int64
	if err := s.Pool.QueryRow(ctx, `
		select id from grade_objections
		 where "studentId" = $1 and "enrollmentId" = $2 and status in ('PENDING','REVIEWED')
		 limit 1`, me.ID, enrollmentID).Scan(&dup); err == nil {
		return errors.New("قبلاً اعتراضی برای این درس ثبت و در حال بررسی است.")
	}

	var termID *int64
	var courseCode, courseTitle *string
	_ = s.Pool.QueryRow(ctx, `
		select o."termId", c.code, c.title
		  from course_offerings o join courses c on c.id = o."courseId"
		 where o.id = $1`, offeringID).Scan(&termID, &courseCode, &courseTitle)

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return errors.New("خطا در ثبت اعتراض.")
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var gradeStr *string
	if grade != nil {
		v := strconv.FormatFloat(*grade, 'f', -1, 64)
		gradeStr = &v
	}
	var objectionID int64
	err = tx.QueryRow(ctx, `
		insert into grade_objections
		  ("studentId","enrollmentId","termId","courseCode","courseTitle",
		   "gradeAtObjection","requestText",status,"universityId")
		values ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8) returning id`,
		me.ID, enrollmentID, termID, courseCode, courseTitle, gradeStr, text, me.UniversityID).
		Scan(&objectionID)
	if err != nil {
		return errors.New("خطا در ثبت اعتراض.")
	}
	details, _ := json.Marshal(objectionaudit.BuildGradeDetails(
		objectionID, me.UniversityID, "PENDING", "", "SUBMIT", false, grade, grade))
	iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte("|" + objectionaudit.Create + "|" + strconv.FormatInt(objectionID, 10) + "|" + iso))
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	if _, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,$3,$4,$5,$6,$7)`,
		userID, objectionaudit.Create, objectionaudit.EntityGradeObjection, objectionID,
		string(details), prev, hex.EncodeToString(h[:])); err != nil {
		return errors.New("خطا در ثبت اعتراض.")
	}
	if err := tx.Commit(ctx); err != nil {
		return errors.New("خطا در ثبت اعتراض.")
	}
	return nil
}
