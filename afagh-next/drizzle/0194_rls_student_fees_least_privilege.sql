-- 0194: بستن شکاف RLS دو جدول مالی student-owned + جایگزینی GRANT SELECT عمومی
--        با گرنت حداقلی برای نقش فقط-خواندنی afagh_app.
--
-- زمینه (ممیزی معماری مالی 02-architecture.md، یافتهٔ C3):
--   pg-hardening.sql «GRANT SELECT ON ALL TABLES IN SCHEMA public TO afagh_app»
--   و «ALTER DEFAULT PRIVILEGES ... GRANT SELECT ON TABLES» می‌داد. ازآنجاکه
--   student_subject_fees و student_course_tuition_overrides RLS نداشتند، هر
--   خواندن تحت withUserRls از این دو جدول، مبالغ موضوعی/فرمول ویژهٔ ALL
--   دانشجویان را در معرض دید قرار می‌داد.
--
-- اصول:
--   ۱) فقط GUC قابل‌اتکا برای afagh_app، «app.user_id» است که withUserRls
--      (src/db/index.ts) در همان تراکنش و با is_local=true می‌نویسد؛
--      «app.university_id» هرگز برای این نقش ست نمی‌شود.
--   ۲) سیاست‌ها دقیقاً الگوی student_tuition_overrides / payment_cheques_self_read
--      را دنبال می‌کنند (self-read + admin-read).
--   ۳) گرنت SELECT عمومی و گرنت پیش‌فرض آینده لغو می‌شود ⇒ هر جدول student-owned
--      تازه تا وقتی RLS + policy نگیرد، برای afagh_app fail-closed است.
--   ۴) تمام بلوک‌ها مشروط به وجود نقش afagh_app‌اند تا مهاجرت روی نصب تازه
--      (که hardening.mjs بعد از مهاجرت نقش را می‌سازد) و نصب موجود، هر دو ایمن باشد.
--   ۵) مالک (afagh, BYPASSRLS) و afagh_backup تحت تأثیر REVOKE قرار نمی‌گیرند.

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afagh_app') THEN
    RETURN;
  END IF;

  -- ── ۱) مالکیت دانشجو: student_subject_fees ──────────────────────────
  IF to_regclass('public."student_subject_fees"') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE "student_subject_fees" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS student_subject_fees_self_read ON "student_subject_fees"';
    EXECUTE $sql$
      CREATE POLICY student_subject_fees_self_read ON "student_subject_fees" FOR SELECT TO afagh_app
        USING ("student_id" IN (
          SELECT "id" FROM "students"
          WHERE "userId" = nullif(current_setting('app.user_id', true), '')::int
        ))
    $sql$;
    EXECUTE 'DROP POLICY IF EXISTS student_subject_fees_admin_read ON "student_subject_fees"';
    EXECUTE $sql$
      CREATE POLICY student_subject_fees_admin_read ON "student_subject_fees" FOR SELECT TO afagh_app
        USING (
          EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId"
                  WHERE ur."userId" = nullif(current_setting('app.user_id', true), '')::int
                    AND r."code" IN ('ADMIN', 'EDU_EXPERT', 'GRADUATION_EXPERT', 'VICE_EDU'))
        )
    $sql$;
  END IF;

  -- ── ۲) مالکیت دانشجو + ایجادکننده: student_course_tuition_overrides ──
  IF to_regclass('public."student_course_tuition_overrides"') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE "student_course_tuition_overrides" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS student_course_tuition_overrides_self_read ON "student_course_tuition_overrides"';
    EXECUTE $sql$
      CREATE POLICY student_course_tuition_overrides_self_read ON "student_course_tuition_overrides" FOR SELECT TO afagh_app
        USING (
          "studentId" IN (
            SELECT "id" FROM "students"
            WHERE "userId" = nullif(current_setting('app.user_id', true), '')::int
          )
          OR "createdBy" = nullif(current_setting('app.user_id', true), '')::int
        )
    $sql$;
    EXECUTE 'DROP POLICY IF EXISTS student_course_tuition_overrides_admin_read ON "student_course_tuition_overrides"';
    EXECUTE $sql$
      CREATE POLICY student_course_tuition_overrides_admin_read ON "student_course_tuition_overrides" FOR SELECT TO afagh_app
        USING (
          EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId"
                  WHERE ur."userId" = nullif(current_setting('app.user_id', true), '')::int
                    AND r."code" IN ('ADMIN', 'EDU_EXPERT', 'GRADUATION_EXPERT', 'VICE_EDU'))
        )
    $sql$;
  END IF;

  -- ── ۳) لغو گرنت عمومی قدیمی و گرنت پیش‌فرض آینده ────────────────────
  EXECUTE 'REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM afagh_app';
  EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM afagh_app';

  -- ── ۴) فهرست صریح حداقلی: ۱۲۹ جدول دارای RLS+policy (شامل دو جدول بالا)
  --        + ۲۹ کاتالوگ سراسری/مرجع بدون PII دانشجویی. جداول deny-all
  --        (RLS بدون policy، نظیر system_settings/audit_logs) و هر جدول
  --        جدید فاقد RLS در این فهرست نیستند. ────────────────────────────
  EXECUTE $sql$
    GRANT SELECT ON
        "academic_terms", "alumni_profiles", "alumni_requests", "announcements",
  "applicant_submissions", "cart_items", "classroom_edu_experts", "classrooms",
  "clearance_checklist", "comprehensive_exams", "council_decisions", "council_meetings",
  "course_modes", "course_offering_edu_experts", "course_offerings", "course_rules",
  "courses", "curriculum_courses", "curriculum_versions", "defense_jury_pools",
  "defense_sessions", "degree_level_configs", "departments", "discipline_cases",
  "doc_sign_otps", "document_requests", "dorm_residences", "educational_regulations",
  "electronic_documents", "english_enrollment_approvals", "enroll_bypass_requests", "enrollment_supervisor_reviews",
  "enrollments", "evaluation_source_weights", "exam_attendances", "exam_calendar_configs",
  "exam_halls", "exam_invigilators", "exam_minutes", "exam_payments",
  "exam_remuneration_rates", "exam_session_staff_attendance", "exam_sessions", "expert_scopes",
  "faculties", "financial_budgets", "financial_clearances", "financial_contract_invoices",
  "financial_contractors", "financial_contracts", "financial_expenses", "financial_terms",
  "financial_vat_entries", "gl_accounts", "gl_periods", "gl_posting_rules",
  "gl_voucher_lines", "gl_vouchers", "grade_appeals", "grade_change_log",
  "grade_objections", "grade_submission_otps", "graduation_audits", "inventory_items",
  "inventory_movements", "invigilators", "irandoc_logs", "issued_degrees",
  "kyc_verifications", "legacy_code_maps", "legal_cases", "loan_products",
  "majors", "message_center_messages", "message_center_recipients", "messenger_link_tokens",
  "military_service_records", "notification_channels", "notification_deliveries", "notification_logs",
  "notifications", "offering_payroll_extras", "offering_professors", "online_exam_accommodations",
  "online_exam_attempt_questions", "online_exam_attempts", "online_exam_defs", "online_exam_events",
  "online_exam_grade_syncs", "online_exam_incidents", "online_exam_offerings", "online_exam_pool_rules",
  "online_exam_questions", "online_exam_result_publications", "online_exam_review_requests", "online_exam_webcam_shots",
  "org_post_assignments", "org_posts", "payment_cheques", "payment_transactions",
  "payroll_cash_extras", "payroll_objections", "payroll_statements", "physical_access_logs",
  "poll_options", "poll_votes", "polls", "pos_transactions",
  "process_definitions", "professor_availabilities", "professor_availability_notes", "professor_class_attendance",
  "professor_exam_attendance", "professor_term_contracts", "professor_term_profiles", "question_bank_items",
  "request_parallel_checkpoints", "request_policies", "request_step_logs", "review_window_grants",
  "roles", "saved_reports", "schedule_conflict_reviews", "scheduled_warnings",
  "schedules", "seat_allocations", "sessions", "signature_otps",
  "staff", "staff_activity_entries", "staff_roles", "staff_term_roles",
  "student_cards", "student_class_attendance", "student_course_grants", "student_course_tuition_overrides",
  "student_discounts", "student_documents", "student_ledger", "student_loans",
  "student_requests", "student_sponsorships", "student_subject_fees", "student_term_states",
  "student_tuition_overrides", "students", "subject_fee_types", "teaching_decrees",
  "teaching_role_defs", "teaching_term_rates", "term_status_types", "term_windows",
  "thesis_progress", "thesis_progress_reports", "thesis_quota_events", "thesis_supervision_members",
  "thesis_supervision_request_events", "thesis_supervision_requests", "thesis_supervisions", "thesis_supervisor_quotas",
  "thesis_supervisor_research_areas", "transcript_snapshots", "tuition_coefficients", "tuition_discount_types",
  "tuition_formulas", "tuition_growth_rates", "tuition_price_code_templates", "tuition_rules",
  "tuition_sponsors", "tuition_term_tariff", "universities", "user_notification_prefs",
  "user_roles", "users", "welfare_funds", "welfare_requests"
    TO afagh_app
  $sql$;
END $do$;
