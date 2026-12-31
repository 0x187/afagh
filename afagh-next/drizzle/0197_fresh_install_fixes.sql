-- 0197: رفع باگ‌های نصب تازه (staging ‏2026-12-31، docs/STAGING-2026-12-31.md)
--
-- زمینه: نصب از صفر روی دیتابیس خالی در چند نقطه می‌شکست و فقط با workaround
-- دستی سبز شد. این مهاجرت افزایشی و idempotent است تا روی نصب موجود و تازه
-- هر دو امن باشد؛ هیچ داده‌ای حذف/تغییر نمی‌کند.
--
-- ۱) دو جدولی که در schema.ts تعریف شده‌اند ولی هیچ CREATE TABLE نداشتند:
--    student_course_tuition_overrides و document_verify_codes.
--    روی نصب موجود (که جدول‌ها با drizzle-kit push ساخته شده‌اند) بی‌اثر است.
-- ۲) RLS دو جدولی که گیت hardening می‌گرفت: evaluation_submissions و
--    user_notification_prefs (+ سیاست خودخوان) و سیاست staff_term_roles
--    برای نصب تازه‌ای که 0058 را بدون نقش afagh_app رد کرده است.
-- ۳) سیاست student_subject_fees با ستون واقعی student_id بازسازی می‌شود
--    (0194 ستون ناموجود "studentId" را می‌خواست).
-- سیاست‌ها مشروط به وجود نقش afagh_app‌اند: روی نصب تازه نقش را hardening
-- بعد از مهاجرت‌ها می‌سازد و همان‌جا سیاست‌ها را اعمال می‌کند (pg-hardening.sql).

CREATE TABLE IF NOT EXISTS "student_course_tuition_overrides" (
  "id" serial PRIMARY KEY,
  "studentId" integer NOT NULL REFERENCES "students"("id"),
  "termId" integer REFERENCES "academic_terms"("id"),
  "courseId" integer NOT NULL REFERENCES "courses"("id"),
  "perUnitAmount" numeric(12,0) NOT NULL DEFAULT 0,
  "reason" text,
  "isActive" integer NOT NULL DEFAULT 1,
  "createdBy" integer REFERENCES "users"("id"),
  "universityId" integer REFERENCES "universities"("id"),
  "createdAt" timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_scto_lookup"
  ON "student_course_tuition_overrides" ("studentId", "termId", "courseId");

CREATE TABLE IF NOT EXISTS "document_verify_codes" (
  "code" varchar(16) PRIMARY KEY,
  "token" text NOT NULL,
  "kind" varchar(20) NOT NULL,
  "expiresAt" timestamp NOT NULL,
  "createdAt" timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_dvc_expires" ON "document_verify_codes" ("expiresAt");
-- توکن استعلام حساس است: RLS بدون سیاست = deny-all برای afagh_app (فقط مالک).
ALTER TABLE "document_verify_codes" ENABLE ROW LEVEL SECURITY;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afagh_app') THEN
    RETURN;
  END IF;

  -- staff_term_roles: روی نصب تازه 0058 بدون نقش رد شده؛ سیاست این‌جا/در hardening می‌نشیند.
  IF to_regclass('public."staff_term_roles"') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE "staff_term_roles" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS staff_term_roles_self_read ON "staff_term_roles"';
    EXECUTE $sql$
      CREATE POLICY staff_term_roles_self_read ON "staff_term_roles" FOR SELECT TO afagh_app
        USING ("staffId" IN (SELECT "id" FROM "staff" WHERE "userId" = nullif(current_setting('app.user_id', true), '')::int))
    $sql$;
  END IF;

  -- student_subject_fees: ستون واقعی student_id است، نه "studentId".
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
  END IF;

  -- evaluation_submissions: پاسخ‌دهنده یا دانشجوی خودش؛ مدیر/کارشناس همه.
  IF to_regclass('public."evaluation_submissions"') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE "evaluation_submissions" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS evaluation_submissions_self_read ON "evaluation_submissions"';
    EXECUTE $sql$
      CREATE POLICY evaluation_submissions_self_read ON "evaluation_submissions" FOR SELECT TO afagh_app
        USING (
          "respondentUserId" = nullif(current_setting('app.user_id', true), '')::int
          OR "studentId" IN (SELECT "id" FROM "students" WHERE "userId" = nullif(current_setting('app.user_id', true), '')::int)
        )
    $sql$;
    EXECUTE 'DROP POLICY IF EXISTS evaluation_submissions_admin_read ON "evaluation_submissions"';
    EXECUTE $sql$
      CREATE POLICY evaluation_submissions_admin_read ON "evaluation_submissions" FOR SELECT TO afagh_app
        USING (
          EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId"
                  WHERE ur."userId" = nullif(current_setting('app.user_id', true), '')::int
                    AND r."code" IN ('ADMIN', 'EDU_EXPERT', 'VICE_EDU'))
        )
    $sql$;
    EXECUTE 'GRANT SELECT ON "evaluation_submissions" TO afagh_app';
  END IF;

  -- user_notification_prefs: فقط ترجیح خود کاربر.
  IF to_regclass('public."user_notification_prefs"') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE "user_notification_prefs" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS user_notification_prefs_self_read ON "user_notification_prefs"';
    EXECUTE $sql$
      CREATE POLICY user_notification_prefs_self_read ON "user_notification_prefs" FOR SELECT TO afagh_app
        USING ("userId" = nullif(current_setting('app.user_id', true), '')::int)
    $sql$;
  END IF;

  -- گرنت جدول تازه‌ساخته (در 0194 هنوز وجود نداشت تا گرنت بگیرد).
  EXECUTE 'GRANT SELECT ON "student_course_tuition_overrides" TO afagh_app';

  -- grade_objections در patches.sql (بعد از مهاجرت‌ها) ساخته می‌شود؛ گرنتش
  -- روی نصب موجود این‌جا و روی نصب تازه در pg-hardening.sql اعمال می‌شود.
  IF to_regclass('public."grade_objections"') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON "grade_objections" TO afagh_app';
  END IF;

  -- document_verify_codes برای نقش اپ بسته می‌ماند.
  EXECUTE 'REVOKE SELECT ON "document_verify_codes" FROM afagh_app';
END $do$;
