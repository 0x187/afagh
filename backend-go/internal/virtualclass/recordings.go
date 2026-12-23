// ═══ Virtual-class recordings — port of lib/virtual-class-recordings.ts ═══
//
// Visibility policy (lib/virtual-class-core.ts canViewVirtualRecording):
// the classroom must belong to the viewer's university (NULL never
// matches); ADMIN sees all of that university, PROFESSOR only offerings
// they teach (lead or co-teacher), STUDENT only enrolled offerings.
// Opening a recording appends a non-PII audit row and bumps viewsCount;
// audit failure never blocks playback.
package virtualclass

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/safeurl"
	"backend-go/internal/session"
)

// Service is the recordings service.
type Service struct {
	Pool *pgxpool.Pool
}

// Recording is one safe recording row (no room passwords / meeting ids).
type Recording struct {
	ID              int64   `json:"id"`
	ClassroomID     int64   `json:"classroomId"`
	OfferingID      int64   `json:"offeringId"`
	SessionTitle    string  `json:"sessionTitle"`
	RecordingURL    string  `json:"recordingUrl"`
	DurationMinutes int     `json:"durationMinutes"`
	RecordedAt      *string `json:"recordedAt"`
	ViewsCount      int     `json:"viewsCount"`
}

type viewer struct {
	role         string // ADMIN | PROFESSOR | STUDENT
	userID       int64
	universityID int64
	staffID      int64
	studentID    int64
}

// CanViewRecording port of canViewVirtualRecording (pure policy).
func CanViewRecording(role string, userUniversityID, classroomUniversityID *int64, isClassProfessor, isEnrolledStudent bool) bool {
	if classroomUniversityID == nil || userUniversityID == nil {
		return false
	}
	if *classroomUniversityID != *userUniversityID {
		return false
	}
	switch role {
	case "ADMIN":
		return true
	case "PROFESSOR":
		return isClassProfessor
	case "STUDENT":
		return isEnrolledStudent
	}
	return false
}

func (s *Service) resolveViewer(ctx context.Context, user *session.User) (*viewer, error) {
	if user == nil {
		return nil, nil
	}
	has := func(role string) bool {
		for _, r := range user.Roles {
			if r == role {
				return true
			}
		}
		return false
	}
	if has("ADMIN") {
		if user.UniversityID == nil {
			return nil, nil
		}
		return &viewer{role: "ADMIN", userID: user.ID, universityID: *user.UniversityID}, nil
	}
	if has("PROFESSOR") {
		var staffID int64
		var staffUni *int64
		err := s.Pool.QueryRow(ctx, `
			select id, "universityId" from staff where "userId" = $1 limit 1`, user.ID).
			Scan(&staffID, &staffUni)
		if err == nil {
			uni := user.UniversityID
			if uni == nil {
				uni = staffUni
			}
			if uni != nil {
				return &viewer{role: "PROFESSOR", userID: user.ID, universityID: *uni, staffID: staffID}, nil
			}
		}
	}
	if has("STUDENT") {
		var studentID int64
		var studentUni *int64
		err := s.Pool.QueryRow(ctx, `
			select id, "universityId" from students where "userId" = $1 limit 1`, user.ID).
			Scan(&studentID, &studentUni)
		if err == nil {
			uni := user.UniversityID
			if uni == nil {
				uni = studentUni
			}
			if uni != nil {
				return &viewer{role: "STUDENT", userID: user.ID, universityID: *uni, studentID: studentID}, nil
			}
		}
	}
	return nil, nil
}

// loadVisibleRows port of loadVisibleRows — ownership is enforced in the
// query and re-checked with the pure policy.
func (s *Service) loadVisibleRows(ctx context.Context, v *viewer, recordingID *int64) ([]Recording, error) {
	conds := []string{`vc."universityId" = $1`}
	args := []any{v.universityID}
	if recordingID != nil {
		args = append(args, *recordingID)
		conds = append(conds, fmt.Sprintf(`vr.id = $%d`, len(args)))
	}
	switch v.role {
	case "PROFESSOR":
		args = append(args, v.staffID)
		conds = append(conds, fmt.Sprintf(
			`(o."professorId" = $%d or exists (select 1 from offering_professors op where op."offeringId" = o.id and op."staffId" = $%d))`,
			len(args), len(args)))
	case "STUDENT":
		args = append(args, v.studentID)
		conds = append(conds, fmt.Sprintf(
			`exists (select 1 from enrollments en where en."offeringId" = o.id and en."studentId" = $%d)`,
			len(args)))
	}
	limit := 1000
	if recordingID != nil {
		limit = 500
	}
	rows, err := s.Pool.Query(ctx, `
		select vr.id, vr."classroomId", vc."courseOfferingId", coalesce(vr."sessionTitle",''),
		       coalesce(vr."recordingUrl",''), coalesce(vr."durationMinutes",0),
		       vr."recordedAt"::text, coalesce(vr."viewsCount",0),
		       vc."universityId", o."professorId"
		  from virtual_class_recordings vr
		  join virtual_classrooms vc on vc.id = vr."classroomId"
		  join course_offerings o on o.id = vc."courseOfferingId"
		 where `+strings.Join(conds, " and ")+`
		 order by vr."recordedAt" desc nulls last, vr.id desc
		 limit `+fmt.Sprint(limit), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	// Co-taught / enrolled offering sets for the policy re-check.
	owned := map[int64]bool{}
	if v.role == "PROFESSOR" || v.role == "STUDENT" {
		q := `select "offeringId" from offering_professors where "staffId" = $1 limit 2000`
		id := v.staffID
		if v.role == "STUDENT" {
			q = `select "offeringId" from enrollments where "studentId" = $1 limit 2000`
			id = v.studentID
		}
		orows, err := s.Pool.Query(ctx, q, id)
		if err == nil {
			for orows.Next() {
				var oid int64
				if orows.Scan(&oid) == nil {
					owned[oid] = true
				}
			}
			orows.Close()
		}
	}

	out := []Recording{}
	for rows.Next() {
		var r Recording
		var classroomUni *int64
		var professorID *int64
		if err := rows.Scan(&r.ID, &r.ClassroomID, &r.OfferingID, &r.SessionTitle,
			&r.RecordingURL, &r.DurationMinutes, &r.RecordedAt, &r.ViewsCount,
			&classroomUni, &professorID); err != nil {
			return nil, err
		}
		isProf := v.role == "PROFESSOR" &&
			((professorID != nil && *professorID == v.staffID) || owned[r.OfferingID])
		isStudent := v.role == "STUDENT" && owned[r.OfferingID]
		if !CanViewRecording(v.role, &v.universityID, classroomUni, isProf, isStudent) {
			continue
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// ListMyRecordings port of listMyVirtualRecordingsAction.
func (s *Service) ListMyRecordings(ctx context.Context, user *session.User) ([]Recording, error) {
	v, err := s.resolveViewer(ctx, user)
	if err != nil {
		return nil, err
	}
	if v == nil {
		return nil, errors.New("دسترسی به ضبط‌های کلاس مجازی مجاز نیست.")
	}
	rows, err := s.loadVisibleRows(ctx, v, nil)
	if err != nil {
		return nil, errors.New("خطا در خواندن فهرست ضبط‌های کلاس مجازی.")
	}
	if rows == nil {
		rows = []Recording{}
	}
	return rows, nil
}

// OpenRecording port of openVisibleVirtualRecording — ownership check,
// safe-URL check, audit + view counter (best effort), then the URL.
func (s *Service) OpenRecording(ctx context.Context, user *session.User, recordingID int64) (string, error) {
	if recordingID <= 0 {
		return "", errors.New("شناسهٔ ضبط نامعتبر است.")
	}
	v, err := s.resolveViewer(ctx, user)
	if err != nil {
		return "", err
	}
	if v == nil {
		return "", errors.New("دسترسی به این ضبط مجاز نیست.")
	}
	rows, err := s.loadVisibleRows(ctx, v, &recordingID)
	if err != nil {
		return "", errors.New("خطا در بررسی دسترسی به ضبط کلاس مجازی.")
	}
	if len(rows) == 0 {
		return "", errors.New("این ضبط برای شما قابل مشاهده نیست.")
	}
	rec := rows[0]
	if !safeurl.IsSafeLinkURL(rec.RecordingURL) {
		return "", errors.New("نشانی پخش ضبط نامعتبر است.")
	}

	// Audit + counter in one transaction; failure never blocks playback.
	func() {
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return
		}
		defer tx.Rollback(ctx)
		details, _ := json.Marshal(map[string]any{
			"event": "VIEW_RECORDING", "classroomId": rec.ClassroomID,
			"offeringId": rec.OfferingID, "universityId": v.universityID,
			"recordingId": rec.ID, "byRole": v.role, "success": true,
		})
		var prev string
		_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
		iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
		sum := sha256.Sum256([]byte("|VIRTUAL_CLASS_RECORDING_VIEW|" + fmt.Sprint(rec.ID) + "|" + iso))
		if _, err := tx.Exec(ctx, `
			insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
			values ($1,'VIRTUAL_CLASS_RECORDING_VIEW','virtual_class_recording',$2,$3,$4,$5)`,
			v.userID, rec.ID, string(details), prev, hex.EncodeToString(sum[:])); err != nil {
			return
		}
		if _, err := tx.Exec(ctx, `
			update virtual_class_recordings
			   set "viewsCount" = coalesce("viewsCount",0) + 1 where id = $1`, rec.ID); err != nil {
			return
		}
		_ = tx.Commit(ctx)
	}()

	return rec.RecordingURL, nil
}
