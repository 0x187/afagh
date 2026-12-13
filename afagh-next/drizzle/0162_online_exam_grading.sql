-- ═══════════════════════════════════════════════════════════════════════════
-- 0162 — ماژول آزمون آنلاین (۳/۳): تعیین سطح، اتصال کارنامه، انتشار نتیجه
--
-- چرا `levelResult` روی تلاش و نه فقط محاسبهٔ لحظه‌ای:
-- برش‌های سطح (`online_exam_defs.levelCuts`) ممکن است بعد از آزمون ویرایش شوند.
-- نتیجهٔ هر تلاش باید مثل snapshot سؤال تغییرناپذیر بماند تا کارنامه/گزارش
-- گذشته با تغییر تنظیمات عوض نشود.
--
-- چرا جدول اتصال کارنامه همین حالا ساخته می‌شود:
-- طبق تصمیم معماری، v1 فقط `REPORT_ONLY` است. وجود جدول باعث می‌شود فعال‌سازی
-- آیندهٔ نوشتن در کارنامه فقط تغییر تنظیم/کد باشد، نه مهاجرت دوباره.
--
-- RLS: این دو جدول دادهٔ دانشجویی/مالی‌اند. سیاست‌ها در pg-hardening.sql
-- (بخش آزمون آنلاین) اضافه می‌شوند و هر دو به RLS_TABLES در hardening.mjs
-- افزوده شده‌اند؛ دروازهٔ استقرار بدون آن‌ها سبز نمی‌شود.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── ① نتیجهٔ تعیین سطح روی تلاش ─────────────────────────────────────────────
ALTER TABLE "online_exam_attempts"
  ADD COLUMN IF NOT EXISTS "levelResult" jsonb;

COMMENT ON COLUMN "online_exam_attempts"."levelResult" IS
  'نتیجهٔ قفل‌شدهٔ تعیین سطح: { label, minPercent, percentage } — فقط پس از تصحیح کامل.';

-- ── ② اتصال آیندهٔ نمره به کارنامه ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "online_exam_grade_syncs" (
  "id"              serial PRIMARY KEY,
  "examId"          integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "enrollmentId"    integer NOT NULL REFERENCES "enrollments"("id") ON DELETE CASCADE,
  "attemptId"       integer REFERENCES "online_exam_attempts"("id") ON DELETE SET NULL,
  -- FINAL | MIDTERM | QUIZ | ... (هم‌راستا با gradeComponent آزمون)
  "component"       varchar(20) NOT NULL DEFAULT 'NONE',
  -- نمرهٔ پیشنهادی در مقیاس ۲۰
  "score"           numeric(6,2),
  "previousValue"   numeric(6,2),
  -- REPORT_ONLY | PENDING | APPLIED | FAILED | REVERTED
  "status"          varchar(20) NOT NULL DEFAULT 'REPORT_ONLY',
  "appliedByUserId" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "appliedAt"       timestamptz,
  "note"            text,
  "createdAt"       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT "chk_oegs_score" CHECK ("score" IS NULL OR ("score" >= 0 AND "score" <= 20)),
  CONSTRAINT "chk_oegs_previous" CHECK ("previousValue" IS NULL OR ("previousValue" >= 0 AND "previousValue" <= 20))
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_oegs_exam_enrollment_component"
  ON "online_exam_grade_syncs" ("examId", "enrollmentId", "component");
CREATE INDEX IF NOT EXISTS "idx_oegs_exam_status"
  ON "online_exam_grade_syncs" ("examId", "status");
CREATE INDEX IF NOT EXISTS "idx_oegs_enrollment"
  ON "online_exam_grade_syncs" ("enrollmentId");

-- ── ③ ردّ انتشار نتیجه ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "online_exam_result_publications" (
  "id"                serial PRIMARY KEY,
  "examId"            integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "publishedByUserId" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "publishedAt"       timestamptz NOT NULL DEFAULT now(),
  -- ALL_GRADED | SELECTED
  "scope"             varchar(30) NOT NULL DEFAULT 'ALL_GRADED',
  "publishedCount"    integer NOT NULL DEFAULT 0,
  "note"              text
);

CREATE INDEX IF NOT EXISTS "idx_oerp_exam_at"
  ON "online_exam_result_publications" ("examId", "publishedAt" DESC);
