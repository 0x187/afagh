-- ═══════════════════════════════════════════════════════════════════════════
-- 0165 — آزمون مشترک برای دروس ادغامی/هم‌جلسه
--
-- چرا: تا پیش از این هر «ارائه» (گروه درس) آزمون جدا داشت و برای دروس
-- ادغامی، استاد باید آزمون را «کپی» می‌کرد. با این جدول یک آزمون به چند
-- ارائه متصل می‌شود؛ سؤال/بارم/زمان یک‌جاست و هر دانشجو از ارائهٔ خودش
-- در همان آزمون شرکت می‌کند (enrollmentId روی تلاش می‌ماند).
--
-- ستون online_exam_defs.offeringId «ارائهٔ اصلی» می‌ماند (نمایش/مالکیت)
-- و این جدول «همهٔ ارائه‌های متصل» را نگه می‌دارد. برای سازگاری، همهٔ
-- آزمون‌های موجود به ارائهٔ اصلی خودشان backfill می‌شوند.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS "online_exam_offerings" (
  "examId" integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "offeringId" integer NOT NULL REFERENCES "course_offerings"("id") ON DELETE CASCADE,
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("examId", "offeringId")
);

CREATE INDEX IF NOT EXISTS "idx_oe_offerings_offering"
  ON "online_exam_offerings" ("offeringId");

-- Backfill: هر آزمون فعلی حداقل به ارائهٔ اصلی خودش متصل است.
INSERT INTO "online_exam_offerings" ("examId", "offeringId")
SELECT d."id", d."offeringId"
FROM "online_exam_defs" d
ON CONFLICT ("examId", "offeringId") DO NOTHING;
