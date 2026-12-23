// ═══ Grade objections review — admin/grade-objections port ═══
//
// Port of afagh-next/src/app/admin/grade-objections/{page.tsx,GradeObjectionsClient.tsx}.
// The grade_objections table is created by afagh-next/src/db/patches.sql and
// already exists on the databases.
package admin

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/examnotify"
	"backend-go/internal/objectionaudit"
	"backend-go/internal/session"
)

// GradeObjectionStatusFA is the Persian label map of the objection statuses.
var GradeObjectionStatusFA = map[string]string{
	"PENDING":  "در حال بررسی",
	"REVIEWED": "بررسی شد",
	"ACCEPTED": "پذیرفته شد",
	"REJECTED": "رد شد",
}

// GradeObjectionRow is one objection row (GradeObjectionItem port).
type GradeObjectionRow struct {
	ID               int64   `json:"id"`
	StudentName      string  `json:"studentName"`
	StudentCode      *string `json:"studentCode"`
	TermTitle        *string `json:"termTitle"`
	CourseCode       *string `json:"courseCode"`
	CourseTitle      *string `json:"courseTitle"`
	GradeAtObjection *string `json:"gradeAtObjection"`
	GradeStatus      *string `json:"gradeStatus"`
	RequestText      string  `json:"requestText"`
	Status           string  `json:"status"`
	ReviewerNote     *string `json:"reviewerNote"`
	CreatedAt        *string `json:"createdAt"`
}

const gradeObjectionsSelect = `
	select go.id,
	       coalesce(u."firstName" || ' ' || u."lastName", ''),
	       st."studentCode",
	       t.title,
	       go."courseCode", go."courseTitle",
	       go."gradeAtObjection"::text,
	       e."gradeStatus",
	       go."requestText", go.status,
	       go."reviewerNote",
	       go."createdAt"::text
	  from grade_objections go
	  join students st on st.id = go."studentId"
	  join users u on u.id = st."userId"
	  left join academic_terms t on t.id = go."termId"
	  left join enrollments e on e.id = go."enrollmentId"`

func scanGradeObjection(scan func(dest ...any) error) (GradeObjectionRow, error) {
	var r GradeObjectionRow
	err := scan(&r.ID, &r.StudentName, &r.StudentCode, &r.TermTitle,
		&r.CourseCode, &r.CourseTitle, &r.GradeAtObjection, &r.GradeStatus,
		&r.RequestText, &r.Status, &r.ReviewerNote, &r.CreatedAt)
	r.StudentName = strings.TrimSpace(r.StudentName)
	return r, err
}

// ListGradeObjections ports loadRows: pendingOnly=true → the review queue
// (PENDING, up to 100), false → the resolved history (up to 200).
func (s *Service) ListGradeObjections(ctx context.Context, user *session.User, cookie string, pendingOnly bool) ([]GradeObjectionRow, error) {
	uniID := s.UniversityID(ctx, user, cookie)
	statusCond := `go.status <> 'PENDING'`
	limit := 200
	if pendingOnly {
		statusCond = `go.status = 'PENDING'`
		limit = 100
	}
	rows, err := s.DB.Pool.Query(ctx, gradeObjectionsSelect+`
		 where `+statusCond+`
		   and ($1::int is null or go."universityId" = $1::int)
		 order by go."createdAt" desc
		 limit `+itoa(int64(limit)), uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []GradeObjectionRow{}
	for rows.Next() {
		r, err := scanGradeObjection(rows.Scan)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// ReviewGradeObjection ports applyObjectionDecision: ACCEPTED requires a
// new grade (0..20, validateNewObjectionGrade) written to the enrollment
// (gradeStatus FINALIZED) in the same transaction as the objection row and
// the GRADE_OBJECTION_LEGACY_DECIDE audit entry (allowlisted, PII-free
// details — buildGradeObjectionAuditDetails). Fail-closed on the active
// university, exactly like Next (no active university ⇒ not found).
func (s *Service) ReviewGradeObjection(ctx context.Context, user *session.User, cookie string, id int64, decision, note string, newGradeValue *float64) error {
	decision = strings.ToUpper(strings.TrimSpace(decision))
	if decision != "ACCEPTED" && decision != "REJECTED" {
		return errors.New("تصمیم نامعتبر است.")
	}
	note = strings.TrimSpace(note)
	if len([]rune(note)) < 3 {
		return errors.New("یادداشت بررسی الزامی است (حداقل ۳ نویسه).")
	}
	if len([]rune(note)) > 2000 {
		return errors.New("یادداشت بررسی بیش از حد طولانی است.")
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return errors.New("اعتراض یافت نشد.")
	}
	var newGrade *float64
	if decision == "ACCEPTED" {
		if newGradeValue == nil || math.IsNaN(*newGradeValue) || math.IsInf(*newGradeValue, 0) {
			return errors.New("برای پذیرش اعتراض، ثبت «نمرهٔ جدید» (۰ تا ۲۰) الزامی است.")
		}
		if *newGradeValue < 0 || *newGradeValue > 20 {
			return errors.New("نمرهٔ جدید باید بین ۰ تا ۲۰ باشد.")
		}
		v := math.Round(*newGradeValue*100) / 100
		newGrade = &v
	}

	// The reviewer must have a staff record (same gate as the reference).
	var staffID int64
	if err := s.DB.Pool.QueryRow(ctx, `select id from staff where "userId" = $1 limit 1`, user.ID).
		Scan(&staffID); err != nil {
		return errors.New("پروندهٔ کارمندی یافت نشد.")
	}

	var (
		objStatus    string
		objStudentID int64
		objCourse    *string
		enrollmentID *int64
	)
	if err := s.DB.Pool.QueryRow(ctx, `
		select status, "studentId", "courseTitle", "enrollmentId"
		  from grade_objections
		 where id = $1 and "universityId" = $2
		 limit 1`, id, *uniID).
		Scan(&objStatus, &objStudentID, &objCourse, &enrollmentID); err != nil {
		return errors.New("اعتراض یافت نشد.")
	}
	if objStatus != "PENDING" {
		return errors.New("این اعتراض قبلاً بررسی شده است.")
	}

	// Current enrollment grade for comparison/audit (Next reads it pre-tx).
	var (
		enrOfferingID int64
		enrStudentID  int64
		oldGrade      *float64
		oldGradeStat  *string
		hasEnr        bool
	)
	if enrollmentID != nil {
		err := s.DB.Pool.QueryRow(ctx, `
			select "offeringId", "studentId", "gradeValue"::float8, "gradeStatus"
			  from enrollments where id = $1`, *enrollmentID).
			Scan(&enrOfferingID, &enrStudentID, &oldGrade, &oldGradeStat)
		hasEnr = err == nil
	}
	if decision == "ACCEPTED" && !hasEnr {
		return errors.New("ثبت‌نام مرتبط با این اعتراض یافت نشد؛ نمره ثبت نشد.")
	}
	gradeChanged := newGrade != nil &&
		(oldGrade == nil || math.Abs(*oldGrade-*newGrade) > 0.0001)

	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `
		update grade_objections
		   set status = $2, "reviewerId" = $3, "reviewerNote" = $4,
		       "resolvedAt" = now(), "updatedAt" = now()
		 where id = $1 and "universityId" = $5 and status = 'PENDING'`,
		id, decision, staffID, note, *uniID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("این اعتراض هم‌زمان توسط دیگری بررسی شد؛ لطفاً فهرست را تازه کنید.")
	}
	if gradeChanged && hasEnr {
		if _, err := tx.Exec(ctx, `
			update enrollments set "gradeValue" = $2, "gradeStatus" = 'FINALIZED'
			 where id = $1`, *enrollmentID, *newGrade); err != nil {
			return err
		}
	}
	proposed := oldGrade
	if decision == "ACCEPTED" {
		proposed = newGrade
	}
	details, _ := json.Marshal(objectionaudit.BuildGradeDetails(
		id, uniID, decision, objStatus, decision, gradeChanged, oldGrade, proposed))
	iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte("|" + objectionaudit.LegacyDecide + "|" + strconv.FormatInt(id, 10) + "|" + iso))
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	if _, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,$3,$4,$5,$6,$7)`,
		user.ID, objectionaudit.LegacyDecide, objectionaudit.EntityGradeObjection, id,
		string(details), prev, hex.EncodeToString(h[:])); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}

	// Grade-change log after commit (Next: logGradeChange, failure ignored).
	if gradeChanged && hasEnr {
		reason := "پذیرش اعتراض به نمره — " + note
		var oldStr *string
		if oldGrade != nil {
			v := strconv.FormatFloat(*oldGrade, 'f', -1, 64)
			oldStr = &v
		}
		newStr := strconv.FormatFloat(*newGrade, 'f', -1, 64)
		_ = logGradeChange(ctx, s.DB.Pool, GradeChangeEntry{
			EnrollmentID: *enrollmentID, StudentID: enrStudentID, OfferingID: enrOfferingID,
			Action: "ADMIN_OVERRIDE", OldGradeValue: oldStr, NewGradeValue: &newStr,
			OldGradeStatus: oldGradeStat, NewGradeStatus: strp("FINALIZED"),
			Reason: &reason, ActorUserID: &user.ID, ActorRole: strp("ADMIN"),
			UniversityID: uniID,
		})
	}

	// Best-effort student notification (offlineObjectionDecisionText —
	// course, student, grade change, note, system link); failure never
	// affects the review.
	courseTitle := "—"
	if objCourse != nil && strings.TrimSpace(*objCourse) != "" {
		courseTitle = *objCourse
	}
	var studentUserID int64
	var stuName, stuCode string
	if err := s.DB.Pool.QueryRow(ctx, `
		select st."userId", coalesce(u.name,''), coalesce(st."studentCode",'')
		  from students st join users u on u.id = st."userId"
		 where st.id = $1`, objStudentID).
		Scan(&studentUserID, &stuName, &stuCode); err == nil && studentUserID > 0 {
		eventCode := "GRADE_OBJECTION_REJECTED"
		if decision == "ACCEPTED" {
			eventCode = "GRADE_OBJECTION_ACCEPTED"
		}
		newShown := oldGrade
		if decision == "ACCEPTED" {
			newShown = newGrade
			if newShown == nil {
				newShown = oldGrade
			}
		}
		studentLabel := "—"
		if stuName != "" {
			studentLabel = examnotify.StudentLabel(stuName, stuCode)
		}
		pageURL := ""
		if s.Store != nil {
			pageURL = examnotify.SystemURL(ctx, s.Store, "/student/transcript")
		}
		text := examnotify.OfflineObjectionDecisionText(examnotify.OfflineObjectionDecisionVars{
			Course: courseTitle, Student: studentLabel, Decision: decision,
			GradeChanged: gradeChanged, OldGrade: oldGrade, NewGrade: newShown,
			Note: note, PageURL: pageURL,
		})
		s.lpBypassNotifyUser(ctx, studentUserID, eventCode, text)
	}
	return nil
}
