package migrator

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"

	"github.com/jackc/pgx/v5"

	"backend-go/migrations"
)

// ApplyPatches is the port of scripts/apply-patches.mjs.
func ApplyPatches(ctx context.Context) error {
	sqlBytes, err := migrations.FS.ReadFile("patches.sql")
	if err != nil {
		return err
	}
	c, err := connect(ctx)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	if _, err := c.Exec(ctx, "SELECT pg_advisory_lock(hashtext('afagh_migrator'))"); err != nil {
		return err
	}
	defer func() { _, _ = c.Exec(ctx, "SELECT pg_advisory_unlock(hashtext('afagh_migrator'))") }()

	fmt.Println("🔧 اعمال پچ‌های اسکیما (patches.sql)…")
	if _, err := c.Exec(ctx, string(sqlBytes)); err != nil {
		return fmt.Errorf("خطا در اعمال پچ‌ها: %w", err)
	}
	fmt.Println("✅ پچ‌های اسکیما اعمال شد.")

	if _, err := c.Exec(ctx, "CREATE SEQUENCE IF NOT EXISTS tracking_code_seq"); err != nil {
		return err
	}
	if _, err := c.Exec(ctx, `
		DO $$
		DECLARE mx BIGINT;
		BEGIN
			SELECT COALESCE(MAX((regexp_match("trackingCode", '-([0-9]{4,12})$'))[1]::BIGINT), 0)
				INTO mx FROM student_requests;
			IF mx > (SELECT last_value FROM tracking_code_seq) THEN
				PERFORM setval('tracking_code_seq', mx, TRUE);
			END IF;
		END $$`); err != nil {
		return err
	}

	required := []string{
		"users", "students", "staff", "sessions", "roles", "user_roles",
		"enrollments", "course_offerings", "academic_terms", "courses",
		"student_ledger", "payment_cheques", "student_discounts", "student_sponsorships", "student_loans",
		"system_settings", "audit_logs", "notifications", "student_requests",
		"degree_level_configs", "educational_regulations", "majors",
	}
	var missing []string
	for _, t := range required {
		var reg *string
		if err := c.QueryRow(ctx, "SELECT to_regclass($1)::text", "public.\""+t+"\"").Scan(&reg); err != nil {
			return err
		}
		if reg == nil {
			missing = append(missing, t)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("جدول‌های حیاتی یافت نشد: %s — مهاجرت ناقص است، استقرار متوقف شد", strings.Join(missing, ", "))
	}
	fmt.Printf("✅ تأیید سلامت اسکیما: %d جدول حیاتی موجودند.\n", len(required))

	rows, err := c.Query(ctx, `
		SELECT tablename, indexname FROM pg_indexes
		WHERE schemaname = 'public'
			AND tablename IN ('student_requests','offering_professors','course_offerings','enrollments','student_ledger')
			AND (indexname LIKE 'idx_req_%' OR indexname LIKE 'idx_op_%' OR indexname LIKE 'idx_co_%'
				OR indexname LIKE 'idx_enr_%' OR indexname LIKE 'idx_ledger_%' OR indexname LIKE 'idx_student_ledger_%')
		ORDER BY tablename, indexname`)
	if err == nil {
		present := map[string]bool{}
		n := 0
		for rows.Next() {
			var table, index string
			if err := rows.Scan(&table, &index); err == nil {
				present[index] = true
				n++
			}
		}
		rows.Close()
		fmt.Printf("📇 ایندکس‌های عملکردی (%d عدد)\n", n)
		mustHave := []string{"idx_op_offering_staff", "idx_co_prof_term", "idx_enr_pending_grade", "idx_enr_offering", "idx_req_uni_created", "idx_ledger_balance_cover", "idx_co_active_history"}
		var absent []string
		for _, name := range mustHave {
			if !present[name] {
				absent = append(absent, name)
			}
		}
		if len(absent) > 0 {
			fmt.Printf("⚠️ ایندکس‌های کلیدیِ غایب: %s\n", strings.Join(absent, ", "))
		} else {
			fmt.Println("✅ همهٔ ایندکس‌های کلیدیِ عملکردی موجودند.")
		}
	}
	return nil
}

// rlsTables is the hardening gate list from scripts/hardening.mjs (137 tables).
var rlsTables = []string{
	"users",
	"students",
	"staff",
	"sessions",
	"enrollments",
	"cart_items",
	"notifications",
	"student_requests",
	"transcript_snapshots",
	"student_ledger",
	"financial_clearances",
	"seat_allocations",
	"student_class_attendance",
	"student_documents",
	"military_service_records",
	"kyc_verifications",
	"grade_appeals",
	"grade_objections",
	"grade_submission_otps",
	"signature_otps",
	"doc_sign_otps",
	"professor_term_contracts",
	"professor_class_attendance",
	"professor_exam_attendance",
	"electronic_documents",
	"payroll_statements",
	"exam_minutes",
	"physical_access_logs",
	"request_step_logs",
	"request_parallel_checkpoints",
	"professor_availability_notes",
	"professor_availabilities",
	"grade_change_log",
	"system_settings",
	"integrations_config",
	"audit_logs",
	"api_audit_logs",
	"admissions_staging",
	"person_source_identities",
	"sanjesh_mappings",
	"evaluation_responses",
	"verification_otps",
	"step_api_actions",
	"document_signatures",
	"sanjesh_templates",
	"sanjesh_files",
	"sanjesh_file_fields",
	"sanjesh_file_rows",
	"sanjesh_value_maps",
	"curriculum_approvals",
	"thesis_progress",
	"thesis_progress_reports",
	"defense_sessions",
	"irandoc_logs",
	"defense_jury_pools",
	"thesis_supervisor_quotas",
	"thesis_supervisor_research_areas",
	"thesis_supervision_requests",
	"thesis_supervision_members",
	"thesis_supervision_request_events",
	"thesis_quota_events",
	"payment_cheques",
	"payment_transactions",
	"pos_transactions",
	"student_discounts",
	"student_sponsorships",
	"student_loans",
	"student_cards",
	"student_term_states",
	"clearance_checklist",
	"issued_degrees",
	"graduation_audits",
	"alumni_profiles",
	"alumni_requests",
	"exam_attendances",
	"exam_sessions",
	"exam_halls",
	"exam_calendar_configs",
	"invigilators",
	"exam_invigilators",
	"exam_remuneration_rates",
	"offering_professors",
	"staff_roles",
	"expert_scopes",
	"enroll_bypass_requests",
	"notification_channels",
	"notification_deliveries",
	"notification_logs",
	"user_roles",
	"legacy_code_maps",
	"discipline_cases",
	"council_meetings",
	"council_decisions",
	"dorm_residences",
	"english_enrollment_approvals",
	"scheduled_warnings",
	"student_tuition_overrides",
	"thesis_supervisions",
	"teaching_decrees",
	"offering_payroll_extras",
	"staff_activity_entries",
	"payroll_cash_extras",
	"exam_payments",
	"payroll_objections",
	"teaching_role_defs",
	"teaching_term_rates",
	"online_exam_attempts",
	"online_exam_attempt_questions",
	"online_exam_events",
	"online_exam_grade_syncs",
	"online_exam_result_publications",
	"question_bank_items",
	"question_banks",
	"online_exam_defs",
	"online_exam_questions",
	"online_exam_pool_rules",
	"online_exam_accommodations",
	"online_exam_incidents",
	"online_exam_webcam_shots",
	"online_exam_review_requests",
	"document_requests",
	"evaluation_submissions",
	"user_notification_prefs",
	"student_course_tuition_overrides",
	"document_verify_codes",
	"staff_term_roles",
	"student_subject_fees",
	"review_window_grants",
	"professor_term_profiles",
	"classroom_edu_experts",
	"course_offering_edu_experts",
	"saved_reports",
	"comprehensive_exams",
	"gl_accounts",
	"gl_periods",
	"gl_vouchers",
	"gl_voucher_lines",
	"gl_posting_rules",
}

// Hardening is the port of scripts/hardening.mjs: pg-hardening.sql with the
// afagh_app password/db substituted, optional afagh_backup role, then the
// RLS gate and full-coverage proof. Any failure stops the deploy.
func Hardening(ctx context.Context) error {
	prod := isProd()
	appPassword := os.Getenv("AFAGH_APP_DB_PASSWORD")
	if prod && appPassword == "" {
		return errors.New("در production باید AFAGH_APP_DB_PASSWORD (رمز نقش afagh_app) تعیین شود")
	}
	if appPassword == "" {
		appPassword = "afagh_app"
		fmt.Println("⚠ توسعه: رمز پیش‌فرض afagh_app برای نقش afagh_app استفاده می‌شود (فقط محلی).")
	}
	policy := checkSecret("AFAGH_APP_DB_PASSWORD", appPassword, MinLenDB, !prod || os.Getenv("ALLOW_WEAK_SECRETS") == "1", false)
	if !policy.OK {
		return errors.New(policy.Reason)
	}
	if policy.Weak || policy.Short {
		fmt.Println("⚠ " + policy.Reason)
	} else {
		fmt.Printf("✓ رمز نقش afagh_app با سیاست پروداکشن سازگار است (طول %d)\n", len(appPassword))
	}

	backupPassword := strings.TrimSpace(os.Getenv("AFAGH_BACKUP_DB_PASSWORD"))
	if backupPassword == "" {
		fmt.Println("⚠ AFAGH_BACKUP_DB_PASSWORD تعیین نشده — نقش afagh_backup ساخته/به‌روزرسانی نشد.")
	} else {
		bp := checkSecret("AFAGH_BACKUP_DB_PASSWORD", backupPassword, MinLenDB, !prod || os.Getenv("ALLOW_WEAK_SECRETS") == "1", false)
		if !bp.OK {
			return errors.New(bp.Reason)
		}
		if bp.Weak || bp.Short {
			fmt.Println("⚠ " + bp.Reason)
		}
	}

	sqlBytes, err := migrations.FS.ReadFile("pg-hardening.sql")
	if err != nil {
		return err
	}
	rawURL, err := databaseURL()
	if err != nil {
		return err
	}
	dbName := "afagh_db"
	if u, err := url.Parse(rawURL); err == nil && strings.TrimPrefix(u.Path, "/") != "" {
		dbName = strings.TrimPrefix(u.Path, "/")
	}
	sqlText := strings.ReplaceAll(string(sqlBytes), "__AFAGH_APP_PASSWORD__", strings.ReplaceAll(appPassword, "'", "''"))
	sqlText = strings.ReplaceAll(sqlText, "__AFAGH_DB__", strings.ReplaceAll(dbName, "\"", "\"\u0022"))

	c, err := connect(ctx)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	fmt.Println("در حال اعمال سخت‌سازی دیتابیس، ایندکس‌ها و نقش امنیتی afagh_app...")
	if _, err := c.Exec(ctx, sqlText); err != nil {
		return fmt.Errorf("خطا در اجرای سخت‌سازی: %w", err)
	}
	fmt.Println("✅ سخت‌سازی دیتابیس و نقش afagh_app با موفقیت ایجاد و اعمال شد.")

	if backupPassword != "" {
		fmt.Println("در حال ساخت/به‌روزرسانی نقش کم‌مجوز afagh_backup...")
		if err := applyBackupRole(ctx, c, dbName, backupPassword); err != nil {
			return err
		}
	}
	return verifyHardening(ctx, c)
}

// applyBackupRole ports applyBackupRole from hardening.mjs: least-privilege
// backup role (SELECT/INSERT/TRUNCATE, no DDL, NOBYPASSRLS + read/insert
// policies) with post-apply validation.
func applyBackupRole(ctx context.Context, c *pgx.Conn, dbName, password string) error {
	var quotedPassword, quotedDb string
	if err := c.QueryRow(ctx, "SELECT quote_literal($1)", password).Scan(&quotedPassword); err != nil {
		return err
	}
	if err := c.QueryRow(ctx, "SELECT quote_ident($1)", dbName).Scan(&quotedDb); err != nil {
		return err
	}
	_, err := c.Exec(ctx, fmt.Sprintf(`
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afagh_backup') THEN
    CREATE ROLE afagh_backup LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %s;
  ELSE
    ALTER ROLE afagh_backup WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %s;
  END IF;
END $$;

GRANT CONNECT ON DATABASE %s TO afagh_backup;
GRANT USAGE ON SCHEMA public TO afagh_backup;
GRANT SELECT, INSERT, TRUNCATE ON ALL TABLES IN SCHEMA public TO afagh_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, TRUNCATE ON TABLES TO afagh_backup;
REVOKE UPDATE, DELETE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM afagh_backup;

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP POLICY IF EXISTS afagh_backup_read ON %%I', t.tablename);
    EXECUTE format('CREATE POLICY afagh_backup_read ON %%I FOR SELECT TO afagh_backup USING (true)', t.tablename);
    EXECUTE format('DROP POLICY IF EXISTS afagh_backup_insert ON %%I', t.tablename);
    EXECUTE format('CREATE POLICY afagh_backup_insert ON %%I FOR INSERT TO afagh_backup WITH CHECK (true)', t.tablename);
  END LOOP;
END $$;

DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 150000 THEN
    EXECUTE 'GRANT SET ON PARAMETER session_replication_role TO afagh_backup';
  ELSE
    RAISE WARNING 'afagh_backup: PostgreSQL < 15';
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'afagh_backup: GRANT SET ON PARAMETER session_replication_role ممکن نشد';
END $$;
`, quotedPassword, quotedPassword, quotedDb))
	if err != nil {
		return err
	}

	var canLogin, inherit, super, bypass, createRole, createDB, replication bool
	err = c.QueryRow(ctx, `SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
		FROM pg_roles WHERE rolname = 'afagh_backup'`).Scan(&canLogin, &inherit, &super, &bypass, &createRole, &createDB, &replication)
	if err != nil {
		return errors.New("نقش afagh_backup ساخته نشد")
	}
	if !canLogin || inherit || super || bypass || createRole || createDB || replication {
		return errors.New("نقش afagh_backup باید LOGIN + NOINHERIT + NOSUPERUSER + NOBYPASSRLS + بدون CREATEDB/CREATEROLE/REPLICATION باشد")
	}

	var over int
	if err := c.QueryRow(ctx, `
		SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relkind = 'r'
			AND (has_table_privilege('afagh_backup', c.oid, 'UPDATE')
				OR has_table_privilege('afagh_backup', c.oid, 'DELETE'))`).Scan(&over); err == nil && over > 0 {
		fmt.Printf("⚠ afagh_backup روی %d جدول UPDATE/DELETE دارد — انتظار نمی‌رفت (گرنت عمومی؟).\n", over)
	}

	var versionNum string
	if err := c.QueryRow(ctx, "SHOW server_version_num").Scan(&versionNum); err == nil {
		major := 0
		fmt.Sscanf(versionNum, "%d", &major)
		major /= 10000
		if major >= 15 {
			var canSet bool
			if err := c.QueryRow(ctx, "SELECT has_parameter_privilege('afagh_backup', 'session_replication_role', 'SET')").Scan(&canSet); err == nil && !canSet {
				fmt.Println("⚠ afagh_backup نمی‌تواند session_replication_role را ست کند — بازیابی داده ممکن است به دلیل ترتیب FK شکست بخورد.")
			}
		} else {
			fmt.Printf("⚠ سرور PostgreSQL %d است (کمتر از 15) — مجوز پارامتر session_replication_role ممکن نیست.\n", major)
		}
	}
	fmt.Println("✅ نقش afagh_backup: LOGIN/NOINHERIT/NOBYPASSRLS + SELECT/INSERT/TRUNCATE (بدون DDL).")
	return nil
}

// verifyHardening ports the post-apply RLS gate + coverage proof.
func verifyHardening(ctx context.Context, c *pgx.Conn) error {
	rows, err := c.Query(ctx, `
		SELECT c.relname, c.relrowsecurity
		FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relname = ANY($1)`, rlsTables)
	if err != nil {
		return err
	}
	enabled := map[string]bool{}
	for rows.Next() {
		var name string
		var rls bool
		if err := rows.Scan(&name, &rls); err != nil {
			return err
		}
		enabled[name] = rls
	}
	rows.Close()
	var missing []string
	for _, t := range rlsTables {
		if !enabled[t] {
			missing = append(missing, t)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("RLS روی جدول‌های %s فعال نیست — استقرار متوقف شد", strings.Join(missing, ", "))
	}

	var super, bypass bool
	err = c.QueryRow(ctx, "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'afagh_app'").Scan(&super, &bypass)
	if err != nil {
		return errors.New("نقش afagh_app ساخته نشد")
	}
	if super || bypass {
		return errors.New("نقش afagh_app نباید SUPERUSER یا BYPASSRLS باشد")
	}
	fmt.Printf("✅ RLS فعال است (%d/%d جدول — شامل deny-all) و نقش afagh_app امن است (NOSUPERUSER + NOBYPASSRLS).\n", len(rlsTables), len(rlsTables))

	coverage, err := c.Query(ctx, `
		SELECT c.relname, c.relrowsecurity
		FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relkind = 'r'
			AND EXISTS (
				SELECT 1 FROM information_schema.columns col
				WHERE col.table_schema = 'public' AND col.table_name = c.relname
					AND col.column_name IN ('userId','studentId','staffId','personUserId','targetId',
						'contractId','enrollmentId','supervisorStaffId',
						'actorStaffId','clearedByStaffId','chairId',
						'internalId','externalId',
						'requestedSupervisorStaffId',
						'approvedByStaffId','approvedByUserId','issuedByUserId')
			)
		ORDER BY 1`)
	if err != nil {
		return err
	}
	total := 0
	var unprotected []string
	for coverage.Next() {
		var name string
		var rls bool
		if err := coverage.Scan(&name, &rls); err != nil {
			return err
		}
		total++
		if !rls {
			unprotected = append(unprotected, name)
		}
	}
	coverage.Close()
	if len(unprotected) > 0 {
		return fmt.Errorf("جدول‌های دادهٔ شخصی/مالی بدون RLS: %s — استقرار متوقف شد", strings.Join(unprotected, ", "))
	}
	fmt.Printf("✅ پوشش RLS کامل: %d جدول دارای دادهٔ هویتی/مالی — همه RLS دارند.\n", total)
	return nil
}
