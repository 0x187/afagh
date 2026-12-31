-- 0179: پنجره‌های تقویم آموزشی — گارد زمانی ثبتنام/امتحان (بخش B — ردیف ۱۰ / G8-ب)
--
-- هر ردیف یک بازهٔ زمانیِ مجزا برای یک نوع عملیات در یک نیمسال/دانشگاه است.
-- گیت‌های ثبتنام (و بعدتر امتحان) با این جدول چک می‌کنند:
--   • بدون ردیف فعالِ همان kind → رفتار پیشین (بدون محدودیت زمانی) حفظ می‌شود
--   • با ردیف فعال → خارج از بازه رد می‌شود مگر allowAdminOverride
-- audience: STUDENT | STAFF | ALL
-- kind: ENROLL | LATE_ENROLL | DROP_ADD | EMERGENCY_DROP | EXAMS | THESIS_REVIEW

CREATE TABLE IF NOT EXISTS "term_windows" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "termId" integer NOT NULL REFERENCES "academic_terms"("id"),
  "kind" varchar(30) NOT NULL,
  "title" varchar(150) NOT NULL,
  "audience" varchar(20) NOT NULL DEFAULT 'STUDENT',
  "startsAt" timestamp NOT NULL,
  "endsAt" timestamp NOT NULL,
  "allowAdminOverride" integer NOT NULL DEFAULT 1,
  "isActive" integer NOT NULL DEFAULT 1,
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now(),
  CONSTRAINT chk_term_windows_range CHECK ("endsAt" > "startsAt")
);

CREATE INDEX IF NOT EXISTS "idx_term_windows_scope"
  ON "term_windows" ("universityId", "termId", "kind");

-- ── RLS (afagh_app) ────────────────────────────────────────────────────────
-- خواندن: کاربر همان دانشگاه (دانشجو/استاد/ادمین) — پنجره‌ها عمومیِ داخلی‌اند.
ALTER TABLE "term_windows" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS term_windows_read ON "term_windows";
CREATE POLICY term_windows_read ON "term_windows" FOR SELECT TO afagh_app
USING (
  EXISTS (SELECT 1 FROM "users" u
          WHERE u."id" = nullif(current_setting('app.user_id', true), '')::int
            AND u."universityId" = "term_windows"."universityId")
);
