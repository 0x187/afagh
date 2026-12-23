-- حالت برنامه‌ریزی نسخهٔ چارت (قرارداد فارغ‌التحصیلی در برابر برنامه‌ریزی ترم)
-- TERM_MAPPED = چارت ترم‌به‌ترم (رفتار پیشین، recommendedSemester معنا دارد)
-- COURSE_LIST = فهرست دروس به تفکیک نوع بدون ترم‌بندی؛ مدیر گروه هر ترم درس‌ها را
--               می‌چیند و ارائه‌ها را به رشته/نیمسال ورود تخصیص می‌دهد.
ALTER TABLE "curriculum_versions"
  ADD COLUMN IF NOT EXISTS "planningMode" varchar(20) NOT NULL DEFAULT 'TERM_MAPPED';

-- قالب برنامه‌ریزی ترم: خروجی «پیشنهاد از کارنامه فارغ‌التحصیل» یا ساخت دستی مدیر گروه.
-- این جدول قرارداد فارغ‌التحصیلی (curriculum_courses) را تغییر نمی‌دهد؛ فقط پیش‌نویس
-- برنامه‌ریزی است که تب برنامه‌ریزی ترم می‌تواند از آن پیش‌پر شود.
CREATE TABLE IF NOT EXISTS "term_plan_templates" (
  "id" serial PRIMARY KEY,
  "curriculumVersionId" integer NOT NULL REFERENCES "curriculum_versions"("id") ON DELETE CASCADE,
  "majorId" integer NOT NULL REFERENCES "majors"("id"),
  "degreeLevelId" integer NOT NULL REFERENCES "degree_level_configs"("id"),
  "entryYearFrom" integer,
  "entryYearTo" integer,
  "entryTermFrom" integer,
  "entryTermTo" integer,
  "title" varchar(150) NOT NULL,
  "sourceType" varchar(30) NOT NULL DEFAULT 'MANUAL',
  "sourceStudentId" integer REFERENCES "students"("id") ON DELETE SET NULL,
  "coveragePercent" numeric(5,2),
  "items" text NOT NULL DEFAULT '[]',
  "createdByUserId" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "universityId" integer REFERENCES "universities"("id")
);

CREATE INDEX IF NOT EXISTS "term_plan_templates_version_idx" ON "term_plan_templates" ("curriculumVersionId");
CREATE INDEX IF NOT EXISTS "term_plan_templates_major_idx" ON "term_plan_templates" ("majorId");
