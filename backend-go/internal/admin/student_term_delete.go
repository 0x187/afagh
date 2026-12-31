// ═══ student term status + complete deletion (admin/students) ═══
//
// Port of setStudentTermStatusAction, setStudentTermStateAction and
// deleteStudentCompletelyAction with the upstream guards:
//   - term status code must exist in term_status_types (coding table)
//   - changing a specific term requires a reason, creates the term-state row
//     when missing, and «مرخصی» (leave) is blocked while the student has
//     enrollments in that term; the change is audited in the same tx
//   - complete deletion is ADMIN-only, same-university only, and blocked by
//     any enrollment / ledger / term-state row — then dynamically by ANY
//     foreign key referencing students.id (backup tables skipped), so no
//     dependent data is orphaned.
package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"backend-go/internal/session"
)

// TermStatusType is one coding-table row for the UI select.
type TermStatusType struct {
	Code  int    `json:"code"`
	Title string `json:"title"`
}

// ListTermStatusTypes returns the term-status coding table.
func (s *Service) ListTermStatusTypes(ctx context.Context) ([]TermStatusType, error) {
	rows, err := s.DB.Pool.Query(ctx, `select code, title from term_status_types order by code`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TermStatusType{}
	for rows.Next() {
		var t TermStatusType
		if err := rows.Scan(&t.Code, &t.Title); err == nil {
			out = append(out, t)
		}
	}
	return out, rows.Err()
}

func (s *Service) termStatusType(ctx context.Context, code int) (string, error) {
	var title string
	err := s.DB.Pool.QueryRow(ctx,
		`select title from term_status_types where code = $1 limit 1`, code).Scan(&title)
	if err != nil {
		return "", errors.New("این کد وضعیت در کدینگ وجود ندارد.")
	}
	return title, nil
}

// SetStudentTermStatus ports setStudentTermStatusAction: rewrites the
// student's latest term-state row. Roles ADMIN/EDU_EXPERT (httpapi).
func (s *Service) SetStudentTermStatus(ctx context.Context, user *session.User, cookie string, studentID int64, code int) (string, error) {
	if studentID <= 0 {
		return "", errors.New("ورودی نامعتبر است.")
	}
	uniID, err := uniFailClosed(ctx, s, user, cookie)
	if err != nil {
		return "", err
	}
	if err := studentUniversityGate(ctx, s, studentID, uniID); err != nil {
		return "", err
	}
	title, err := s.termStatusType(ctx, code)
	if err != nil {
		return "", err
	}
	var stateID int64
	err = s.DB.Pool.QueryRow(ctx, `
		select id from student_term_states where "studentId" = $1
		 order by "termId" desc limit 1`, studentID).Scan(&stateID)
	if err != nil {
		return "", errors.New("این دانشجو هیچ رکورد وضعیت ترم ندارد؛ ابتدا ترم را ثبت کنید.")
	}
	codeText := strconv.Itoa(code)
	if _, err := s.DB.Pool.Exec(ctx, `
		update student_term_states
		   set "statusCode" = $2, "statusTitle" = $3,
		       "normalizedStatusCode" = $2, "normalizedStatusTitle" = $3
		 where id = $1`, stateID, codeText, title); err != nil {
		return "", err
	}
	return title, nil
}

// SetStudentTermStateInput is setStudentTermStateAction's payload.
type SetStudentTermStateInput struct {
	StudentID  int64  `json:"studentId"`
	TermCode   string `json:"termCode"`
	StatusCode int    `json:"statusCode"`
	Reason     string `json:"reason"`
}

// validateTermStateInput is the pure input guard.
func validateTermStateInput(in SetStudentTermStateInput) (SetStudentTermStateInput, error) {
	in.TermCode = strings.TrimSpace(in.TermCode)
	in.Reason = strings.TrimSpace(in.Reason)
	if in.StudentID <= 0 || in.TermCode == "" {
		return in, errors.New("ورودی نامعتبر است.")
	}
	if len([]rune(in.Reason)) < 3 {
		return in, errors.New("دلیل تغییر وضعیت الزامی است.")
	}
	return in, nil
}

// isLeaveStatus mirrors the upstream leave guard trigger.
func isLeaveStatus(title string) bool { return strings.Contains(title, "مرخص") }

// SetStudentTermState ports setStudentTermStateAction.
// Roles ADMIN/EDU_EXPERT/GRADUATEAFFAIRS (httpapi).
func (s *Service) SetStudentTermState(ctx context.Context, user *session.User, cookie string, in SetStudentTermStateInput) (string, error) {
	in, err := validateTermStateInput(in)
	if err != nil {
		return "", err
	}
	uniID, err := uniFailClosed(ctx, s, user, cookie)
	if err != nil {
		return "", errors.New("دانشجو خارج از دامنهٔ دانشگاه شماست.")
	}
	if err := studentUniversityGate(ctx, s, in.StudentID, uniID); err != nil {
		if strings.Contains(err.Error(), "یافت نشد") {
			return "", err
		}
		return "", errors.New("دانشجو خارج از دامنهٔ دانشگاه شماست.")
	}
	var stuUni *int64
	if err := s.DB.Pool.QueryRow(ctx,
		`select "universityId" from students where id = $1`, in.StudentID).Scan(&stuUni); err != nil {
		return "", errors.New("دانشجو یافت نشد.")
	}
	title, err := s.termStatusType(ctx, in.StatusCode)
	if err != nil {
		return "", err
	}
	var termID int64
	var termCode string
	err = s.DB.Pool.QueryRow(ctx, `
		select id, "termCode" from academic_terms
		 where "termCode" = $1 and "universityId" = $2 limit 1`, in.TermCode, *uniID).Scan(&termID, &termCode)
	if err != nil {
		return "", errors.New("ترم یافت نشد.")
	}
	// Leave guard: no leave while enrolled in that term.
	if isLeaveStatus(title) {
		var n int
		_ = s.DB.Pool.QueryRow(ctx, `
			select count(*)::int from enrollments e
			  join course_offerings o on o.id = e."offeringId"
			 where e."studentId" = $1 and o."termId" = $2`, in.StudentID, termID).Scan(&n)
		if n > 0 {
			return "", errors.New("این دانشجو در این نیمسال درس ثبت‌شده دارد؛ اول دروس را باید حذف کنید.")
		}
	}
	var existingID *int64
	var fromCode, fromTitle *string
	_ = s.DB.Pool.QueryRow(ctx, `
		select id, "statusCode", "statusTitle" from student_term_states
		 where "studentId" = $1 and "termId" = $2 limit 1`,
		in.StudentID, termID).Scan(&existingID, &fromCode, &fromTitle)

	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return "", errors.New("خطا در تغییر وضعیت ترم.")
	}
	defer tx.Rollback(ctx)
	codeText := strconv.Itoa(in.StatusCode)
	if existingID != nil {
		_, err = tx.Exec(ctx, `
			update student_term_states set
			  "statusCode" = $2, "statusTitle" = $3,
			  "sourceStatusCode" = $2, "sourceStatusTitle" = $3,
			  "normalizedStatusCode" = $2, "normalizedStatusTitle" = $3,
			  "activatedByUserId" = $4, "activatedAt" = now(), "universityId" = $5
			 where id = $1`, *existingID, codeText, title, user.ID, stuUni)
	} else {
		_, err = tx.Exec(ctx, `
			insert into student_term_states
			  ("studentId","termId","termCode","statusCode","statusTitle",
			   "sourceStatusCode","sourceStatusTitle","normalizedStatusCode","normalizedStatusTitle",
			   "activatedByUserId","activatedAt","universityId")
			values ($1,$2,$3,$4,$5,$4,$5,$4,$5,$6,now(),$7)`,
			in.StudentID, termID, termCode, codeText, title, user.ID, stuUni)
	}
	if err != nil {
		return "", errors.New("خطا در تغییر وضعیت ترم.")
	}
	action := "STUDENT_TERM_ACTIVATED"
	entityID := in.StudentID
	if existingID != nil {
		action = "STUDENT_TERM_STATUS_CHANGED"
		entityID = *existingID
	}
	details, _ := json.Marshal(map[string]any{
		"studentId": in.StudentID, "termCode": termCode, "termId": termID,
		"fromCode": fromCode, "fromTitle": fromTitle,
		"toCode": codeText, "toTitle": title, "reason": in.Reason,
	})
	if err := s.writeAdminAuditTx(ctx, tx, user.ID, action, "student_term_state", entityID, string(details)); err != nil {
		return "", errors.New("خطا در تغییر وضعیت ترم.")
	}
	if err := tx.Commit(ctx); err != nil {
		return "", errors.New("خطا در تغییر وضعیت ترم.")
	}
	return title, nil
}

// deleteBlockers is the pure first-guard message builder.
func deleteBlockers(enrollments, ledger, termStates int) string {
	blockers := []string{}
	if enrollments > 0 {
		blockers = append(blockers, "ثبت‌نام درس")
	}
	if ledger > 0 {
		blockers = append(blockers, "سابقهٔ مالی")
	}
	if termStates > 0 {
		blockers = append(blockers, "وضعیت ترم")
	}
	if len(blockers) == 0 {
		return ""
	}
	return fmt.Sprintf("این دانشجو %s دارد و حذف کامل انجام نشد.", strings.Join(blockers, "، "))
}

var identRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// isBackupTable mirrors the upstream FK-scan skip rule.
func isBackupTable(table string) bool {
	return table == "students" || strings.HasPrefix(table, "backup_") ||
		strings.Contains(table, "_bak") || strings.Contains(table, "_backup")
}

// DeleteStudentCompletely ports deleteStudentCompletelyAction (ADMIN-only in
// httpapi): same-university, no enrollments/ledger/term-states, and no row
// in any table holding a foreign key to students.id.
func (s *Service) DeleteStudentCompletely(ctx context.Context, user *session.User, cookie string, studentID int64) error {
	if studentID <= 0 {
		return errors.New("شناسهٔ دانشجو نامعتبر است.")
	}
	uniID := s.UniversityID(ctx, user, cookie)
	var stuUni *int64
	var code string
	err := s.DB.Pool.QueryRow(ctx,
		`select "universityId", coalesce("studentCode",'') from students where id = $1`, studentID).Scan(&stuUni, &code)
	if err != nil {
		return errors.New("دانشجو یافت نشد.")
	}
	if stuUni != nil && uniID != nil && *stuUni != *uniID {
		return errors.New("دانشجو متعلق به دانشگاه دیگری است.")
	}
	var enr, led, sts int
	if err := s.DB.Pool.QueryRow(ctx, `
		select (select count(*)::int from enrollments where "studentId" = $1),
		       (select count(*)::int from student_ledger where "studentId" = $1),
		       (select count(*)::int from student_term_states where "studentId" = $1)`,
		studentID).Scan(&enr, &led, &sts); err != nil {
		return err
	}
	if msg := deleteBlockers(enr, led, sts); msg != "" {
		return errors.New(msg)
	}
	// Dynamic second guard: every FK to students.id, even one row blocks.
	fkRows, err := s.DB.Pool.Query(ctx, `
		select tc.table_name, kcu.column_name
		  from information_schema.table_constraints tc
		  join information_schema.key_column_usage kcu
		    on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
		  join information_schema.constraint_column_usage ccu
		    on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
		 where tc.constraint_type = 'FOREIGN KEY'
		   and ccu.table_name = 'students' and ccu.column_name = 'id'`)
	if err != nil {
		return err
	}
	type fkRef struct{ table, column string }
	fks := []fkRef{}
	for fkRows.Next() {
		var fk fkRef
		if err := fkRows.Scan(&fk.table, &fk.column); err == nil {
			fks = append(fks, fk)
		}
	}
	fkRows.Close()
	for _, fk := range fks {
		if isBackupTable(fk.table) {
			continue
		}
		if !identRe.MatchString(fk.table) || !identRe.MatchString(fk.column) {
			return fmt.Errorf("این دانشجو در «%s» سابقه دارد و حذف کامل انجام نشد.", fk.table)
		}
		var n int
		q := fmt.Sprintf(`select count(*)::int from %q where %q = $1`, fk.table, fk.column)
		if err := s.DB.Pool.QueryRow(ctx, q, studentID).Scan(&n); err != nil {
			// A table we cannot verify blocks the deletion (fail-closed).
			return fmt.Errorf("این دانشجو در «%s» سابقه دارد و حذف کامل انجام نشد.", fk.table)
		}
		if n > 0 {
			return fmt.Errorf("این دانشجو در «%s» سابقه دارد و حذف کامل انجام نشد.", fk.table)
		}
	}
	tag, err := s.DB.Pool.Exec(ctx, `delete from students where id = $1`, studentID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("دانشجو یافت نشد.")
	}
	s.AuditAction(ctx, user.ID, "STUDENT_DELETED_COMPLETELY", "students", studentID,
		fmt.Sprintf(`{"studentCode":%q}`, code))
	return nil
}
