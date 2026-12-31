// ═══ Admissions stage reverts / cancel / purge (cluster B) ═══
//
// Port of upstream admin/admissions/revert.ts.
//
// Safety deviations from upstream (all stricter, never looser):
//   - Every staging-row operation first runs assertStagingScope. Upstream
//     reverts/cancel/revoke had NO university check, so tampered
//     stagingIds could revert or purge another university's admissions.
//   - The purge child-table whitelist is intersected with the live
//     catalog (table + studentId/student_id column must exist), so a
//     missing/renamed table cannot abort the whole purge, and no table
//     outside the upstream whitelist is ever touched. Any other FK child
//     still blocks the student delete and rolls the row back, reported
//     as a per-row failure.
//
// Purge/revoke physically delete the student profile and are therefore
// ADMIN-only at the handler layer, guarded by "no educational/financial
// history" (enrollments / student_ledger / payment_transactions).
package admin

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// RevertResult is the outcome of a bulk revert/cancel operation.
type RevertResult struct {
	Count    int             `json:"count"`
	Failures []ImportFailure `json:"failures"`
	Message  string          `json:"message"`
}

// revertStagingByStatus moves rows currently in fromStatus to RESOLVED /
// PENDING_MAPPING with the given column resets. Rows in other states are
// skipped; if none are eligible it is an error (upstream wording).
func (s *Service) revertStagingByStatus(ctx context.Context, uniID int64, ids []int64,
	fromStatus, setClause, emptyMsg, doneFmt string) (*RevertResult, error) {
	clean, err := s.assertStagingScope(ctx, uniID, ids)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.Pool.Query(ctx,
		`select id, status from admissions_staging where id = any($1)`, clean)
	if err != nil {
		return nil, err
	}
	var eligible []int64
	for rows.Next() {
		var id int64
		var status *string
		if err := rows.Scan(&id, &status); err == nil && status != nil && *status == fromStatus {
			eligible = append(eligible, id)
		}
	}
	rows.Close()
	if len(eligible) == 0 {
		return nil, errors.New(emptyMsg)
	}
	// setClause is a fixed literal chosen by the callers below, never input.
	if _, err := s.DB.Pool.Exec(ctx,
		`update admissions_staging set `+setClause+` where id = any($1)`, eligible); err != nil {
		return nil, err
	}
	return &RevertResult{
		Count:    len(eligible),
		Failures: []ImportFailure{},
		Message:  fmt.Sprintf(doneFmt, len(eligible)),
	}, nil
}

// RevertNumberAssignedToResolved: NUMBER_ASSIGNED -> RESOLVED. The issued
// student code/profile stay untouched (upstream semantics); re-running
// assignment links back to the same profile.
func (s *Service) RevertNumberAssignedToResolved(ctx context.Context, uniID int64, ids []int64) (*RevertResult, error) {
	return s.revertStagingByStatus(ctx, uniID, ids, "NUMBER_ASSIGNED",
		`status = 'RESOLVED', "onboardingStatus" = 'IMPORTED', "decisionNote" = null`,
		"هیچ ردیف NUMBER_ASSIGNEDی برای برگشت نیست.",
		"%d ردیف به RESOLVED برگشت.")
}

// RevertImportedToResolved: IMPORTED -> RESOLVED, unlinking the staging
// row from the student/user. The profile and enrollments stay.
func (s *Service) RevertImportedToResolved(ctx context.Context, uniID int64, ids []int64) (*RevertResult, error) {
	return s.revertStagingByStatus(ctx, uniID, ids, "IMPORTED",
		`status = 'RESOLVED', "studentId" = null, "userId" = null, "onboardingStatus" = 'IMPORTED', "decisionNote" = null`,
		"هیچ ردیف IMPORTEDی برای برگشت نیست.",
		"%d ردیف به RESOLVED برگشت.")
}

// RevertResolvedToPending: RESOLVED -> PENDING_MAPPING, clearing the
// major mapping and any decision.
func (s *Service) RevertResolvedToPending(ctx context.Context, uniID int64, ids []int64) (*RevertResult, error) {
	return s.revertStagingByStatus(ctx, uniID, ids, "RESOLVED",
		`status = 'PENDING_MAPPING', "mappedMajorId" = null, "decisionNote" = null, "matchedAt" = null`,
		"هیچ ردیف RESOLVEDی برای برگشت نیست.",
		"%d ردیف به PENDING_MAPPING برگشت.")
}

// assertSanjeshFileScope ports assertFileScope.
func (s *Service) assertSanjeshFileScope(ctx context.Context, uniID, fileID int64) error {
	if fileID <= 0 {
		return errors.New("فایل معتبر نیست.")
	}
	var fileUni *int64
	err := s.DB.Pool.QueryRow(ctx,
		`select "universityId" from sanjesh_files where id = $1`, fileID).Scan(&fileUni)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("فایل یافت نشد.")
	}
	if err != nil {
		return err
	}
	if fileUni != nil && *fileUni != uniID {
		return errors.New("فایل متعلق به دانشگاه دیگری است.")
	}
	return nil
}

// hasProtectedStaging: a numbered/registered row blocks file revert/delete.
func (s *Service) hasProtectedStaging(ctx context.Context, fileID int64) (bool, error) {
	var n int
	err := s.DB.Pool.QueryRow(ctx, `
		select count(*) from admissions_staging
		 where "fileId" = $1 and status in ('IMPORTED','NUMBER_ASSIGNED')`, fileID).Scan(&n)
	return n > 0, err
}

const protectedStagingMsg = "این فایل ردیف شماره‌دار یا ثبت‌شده دارد؛ ابتدا پذیرش را کنسل کنید."

// RevertStagedToFieldsReady ports revertStagedToFieldsReadyAction:
// deletes the file's staging rows and returns the file to FIELDS_READY.
func (s *Service) RevertStagedToFieldsReady(ctx context.Context, uniID, fileID int64) (*RevertResult, error) {
	if err := s.assertSanjeshFileScope(ctx, uniID, fileID); err != nil {
		return nil, err
	}
	protected, err := s.hasProtectedStaging(ctx, fileID)
	if err != nil {
		return nil, err
	}
	if protected {
		return nil, errors.New(protectedStagingMsg)
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `delete from admissions_staging where "fileId" = $1`, fileID)
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		update sanjesh_files set status = 'FIELDS_READY', "updatedAt" = now() where id = $1`, fileID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		update sanjesh_file_rows set "matchStatus" = 'PENDING', "studentId" = null, "matchedAt" = null
		 where "fileId" = $1`, fileID); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &RevertResult{
		Count:    int(tag.RowsAffected()),
		Failures: []ImportFailure{},
		Message:  fmt.Sprintf("فایل %d به FIELDS_READY برگشت.", fileID),
	}, nil
}

// DeleteSanjeshFile ports deleteSanjeshFileAction (ADMIN-only upstream).
func (s *Service) DeleteSanjeshFile(ctx context.Context, uniID, fileID int64) (*RevertResult, error) {
	if err := s.assertSanjeshFileScope(ctx, uniID, fileID); err != nil {
		return nil, err
	}
	protected, err := s.hasProtectedStaging(ctx, fileID)
	if err != nil {
		return nil, err
	}
	if protected {
		return nil, errors.New(protectedStagingMsg)
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	for _, q := range []string{
		`delete from admissions_staging where "fileId" = $1`,
		`delete from sanjesh_file_rows where "fileId" = $1`,
		`delete from sanjesh_file_fields where "fileId" = $1`,
		`delete from sanjesh_files where id = $1`,
	} {
		if _, err := tx.Exec(ctx, q, fileID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &RevertResult{
		Count:    1,
		Failures: []ImportFailure{},
		Message:  fmt.Sprintf("فایل %d کاملاً حذف شد.", fileID),
	}, nil
}

// purgeChildTables is the upstream PURGE_CHILD_TABLES whitelist, in order
// (leaves before parents). Column is studentId except student_subject_fees.
var purgeChildTables = []struct{ table, col string }{
	{"grade_objections", "studentId"},
	{"enroll_bypass_requests", "studentId"},
	{"student_course_grants", "studentId"},
	{"scheduled_warnings", "studentId"},
	{"english_enrollment_approvals", "studentId"},
	{"council_decisions", "studentId"},
	{"student_tuition_overrides", "studentId"},
	{"thesis_progress_reports", "studentId"},
	{"thesis_supervisions", "studentId"},
	{"defense_sessions", "studentId"},
	{"thesis_progress", "studentId"},
	{"irandoc_logs", "studentId"},
	{"discipline_cases", "studentId"},
	{"dorm_residences", "studentId"},
	{"exam_attendances", "studentId"},
	{"grade_change_log", "studentId"},
	{"transcript_snapshots", "studentId"},
	{"graduation_audits", "studentId"},
	{"clearance_checklist", "studentId"},
	{"student_cards", "studentId"},
	{"student_discounts", "studentId"},
	{"student_loans", "studentId"},
	{"student_sponsorships", "studentId"},
	{"student_requests", "studentId"},
	{"cart_items", "studentId"},
	{"payment_cheques", "studentId"},
	{"pos_transactions", "studentId"},
	{"payment_transactions", "studentId"},
	{"student_ledger", "studentId"},
	{"student_subject_fees", "student_id"},
	{"financial_clearances", "studentId"},
	{"student_term_states", "studentId"},
	{"enrollments", "studentId"},
	{"sanjesh_file_rows", "studentId"},
	{"alumni_profiles", "studentId"},
	{"alumni_requests", "studentId"},
	{"military_service_records", "studentId"},
	{"issued_degrees", "studentId"},
}

// studentHasHistory is the pure purge guard decision.
func studentHasHistory(enrollments, ledger, payments int) bool {
	return enrollments > 0 || ledger > 0 || payments > 0
}

// purgeStudentTx physically deletes a student profile inside tx, after
// the history guard. Only whitelisted tables that actually exist with
// the expected column are touched.
func purgeStudentTx(ctx context.Context, tx pgx.Tx, studentID int64, historyMsg string) error {
	var en, led, pay int
	if err := tx.QueryRow(ctx, `
		select (select count(*) from enrollments where "studentId" = $1),
		       (select count(*) from student_ledger where "studentId" = $1),
		       (select count(*) from payment_transactions where "studentId" = $1)`,
		studentID).Scan(&en, &led, &pay); err != nil {
		return err
	}
	if studentHasHistory(en, led, pay) {
		return errors.New(historyMsg)
	}
	for _, child := range purgeChildTables {
		var exists bool
		if err := tx.QueryRow(ctx, `
			select exists (
			  select 1 from information_schema.columns
			   where table_schema = 'public' and table_name = $1 and column_name = $2)`,
			child.table, child.col).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			continue
		}
		// Table/column come from the fixed whitelist above, never input.
		if _, err := tx.Exec(ctx,
			fmt.Sprintf(`delete from "%s" where "%s" = $1`, child.table, child.col), studentID); err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, `delete from students where id = $1`, studentID)
	return err
}

type cancelStagingRow struct {
	id        int64
	status    *string
	studentID *int64
}

func (s *Service) loadCancelRows(ctx context.Context, uniID int64, ids []int64) ([]cancelStagingRow, error) {
	clean, err := s.assertStagingScope(ctx, uniID, ids)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.Pool.Query(ctx,
		`select id, status, "studentId" from admissions_staging where id = any($1) order by id`, clean)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []cancelStagingRow
	for rows.Next() {
		var r cancelStagingRow
		if err := rows.Scan(&r.id, &r.status, &r.studentID); err == nil {
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

func cancelEligible(rows []cancelStagingRow) []cancelStagingRow {
	var out []cancelStagingRow
	for _, r := range rows {
		if r.studentID != nil && r.status != nil &&
			(*r.status == "IMPORTED" || *r.status == "NUMBER_ASSIGNED") {
			out = append(out, r)
		}
	}
	return out
}

const resetStagingAfterCancel = `
	update admissions_staging
	   set status = 'RESOLVED', "studentId" = null, "userId" = null,
	       "assignedStudentCode" = null, "onboardingStatus" = null, "decisionNote" = null
	 where id = $1`

// CancelAdmission ports cancelAdmissionAction.
// mode "cancel": student -> CANCELLED (record kept for audit), staging
// back to RESOLVED. mode "purge" (ADMIN-only): physical delete, only
// for a student with no educational/financial history.
func (s *Service) CancelAdmission(ctx context.Context, uniID int64, ids []int64, mode string) (*RevertResult, error) {
	if mode != "cancel" && mode != "purge" {
		return nil, errors.New("حالت کنسل نامعتبر است.")
	}
	rows, err := s.loadCancelRows(ctx, uniID, ids)
	if err != nil {
		return nil, err
	}
	eligible := cancelEligible(rows)
	if len(eligible) == 0 {
		return nil, errors.New("ردیفی با شمارهٔ صادرشده یا ثبت‌شده برای کنسل/حذف نیست.")
	}
	res := &RevertResult{Failures: []ImportFailure{}}
	for _, row := range eligible {
		err := func() error {
			tx, err := s.DB.Pool.Begin(ctx)
			if err != nil {
				return err
			}
			defer tx.Rollback(ctx) //nolint:errcheck
			if mode == "purge" {
				if err := purgeStudentTx(ctx, tx, *row.studentID,
					"این دانشجو سابقهٔ آموزشی/مالی دارد و حذف کامل مجاز نیست؛ از «کنسل» استفاده کنید."); err != nil {
					return err
				}
			} else {
				if _, err := tx.Exec(ctx,
					`update students set status = 'CANCELLED' where id = $1`, *row.studentID); err != nil {
					return err
				}
			}
			if _, err := tx.Exec(ctx, resetStagingAfterCancel, row.id); err != nil {
				return err
			}
			return tx.Commit(ctx)
		}()
		if err != nil {
			res.Failures = append(res.Failures, ImportFailure{
				StagingID: row.id, Error: maskSecretsText(err.Error()),
			})
			continue
		}
		res.Count++
	}
	label := "کنسل"
	if mode == "purge" {
		label = "حذف"
	}
	res.Message = fmt.Sprintf("%d ردیف %s شد.", res.Count, label)
	return res, nil
}

// RevokeAssignedNumbers ports revokeAssignedNumbersAction (ADMIN-only):
// unlike the plain NUMBER_ASSIGNED revert, the issued code and the
// created profile are removed so a fresh number can be issued. Same
// history guard as purge.
func (s *Service) RevokeAssignedNumbers(ctx context.Context, uniID int64, ids []int64) (*RevertResult, error) {
	rows, err := s.loadCancelRows(ctx, uniID, ids)
	if err != nil {
		return nil, err
	}
	eligible := cancelEligible(rows)
	if len(eligible) == 0 {
		return nil, errors.New("ردیفی با شمارهٔ صادرشده برای حذف نیست.")
	}
	res := &RevertResult{Failures: []ImportFailure{}}
	for _, row := range eligible {
		err := func() error {
			tx, err := s.DB.Pool.Begin(ctx)
			if err != nil {
				return err
			}
			defer tx.Rollback(ctx) //nolint:errcheck
			if err := purgeStudentTx(ctx, tx, *row.studentID,
				"این دانشجو سابقهٔ آموزشی/مالی دارد؛ حذف شماره مجاز نیست."); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, resetStagingAfterCancel, row.id); err != nil {
				return err
			}
			return tx.Commit(ctx)
		}()
		if err != nil {
			res.Failures = append(res.Failures, ImportFailure{
				StagingID: row.id, Error: maskSecretsText(err.Error()),
			})
			continue
		}
		res.Count++
	}
	res.Message = fmt.Sprintf("%d شمارهٔ دانشجویی حذف شد و ردیف‌ها برای تخصیص مجدد آماده‌اند.", res.Count)
	return res, nil
}
