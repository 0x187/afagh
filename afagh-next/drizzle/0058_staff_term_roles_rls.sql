-- 0058_staff_term_roles_rls.sql
-- گیت hardening.mjs: هر جدول دارای staffId باید RLS داشته باشد، وگرنه استقرار
-- متوقف می‌شود. الگو عیناً staff_roles (self_read).
-- نصب تازه: نقش afagh_app را hardening بعد از مهاجرت‌ها می‌سازد؛ پس ساخت سیاست
-- مشروط به وجود نقش است و روی نصب تازه سیاست در pg-hardening.sql/0197 می‌نشیند.
-- (ویرایش 2026-12-31 برای نصب تازه؛ روی DB موجود این مهاجرت دوباره اجرا نمی‌شود.)
ALTER TABLE "staff_term_roles" ENABLE ROW LEVEL SECURITY;
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afagh_app') THEN
    EXECUTE 'DROP POLICY IF EXISTS staff_term_roles_self_read ON "staff_term_roles"';
    EXECUTE $sql$
      CREATE POLICY staff_term_roles_self_read ON "staff_term_roles" FOR SELECT TO afagh_app
        USING ("staffId" IN (SELECT "id" FROM "staff" WHERE "userId" = nullif(current_setting('app.user_id', true), '')::int))
    $sql$;
  END IF;
END $do$;
