-- 0150 — ماتریس ۱ سند TUITION-APPLY-MATRIX-DESIGN-V1: کدهای دوره + پرچم «شهریهپرداز»
-- کد دورهٔ معاف اقلام TUITION_* نمیگیرد. پیشفرض seed: فقط «روزانه» معاف (سؤال ۱ کاربر)،
-- بقیه کدهای واقعاً استفادهشده در students.studyingMode مشمول=۱ (رفتار فعلی حفظ).
CREATE TABLE IF NOT EXISTS "course_modes" (
  "id" serial PRIMARY KEY,
  "code" varchar(20) NOT NULL,
  "title" varchar(60) NOT NULL,
  "appliesTuition" integer NOT NULL DEFAULT 1,
  "note" text,
  "universityId" integer REFERENCES "universities"(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_course_modes_code_uni" ON "course_modes" ("code", "universityId");

-- seed از کدهای واقعاً استفادهشده — idempotent
INSERT INTO "course_modes" ("code", "title", "appliesTuition")
SELECT DISTINCT trim(s."studyingMode"), trim(s."studyingMode"),
       CASE WHEN upper(trim(s."studyingMode")) LIKE 'DAILY%'
                 OR trim(s."studyingMode") LIKE '%روزانه%'
            THEN 0 ELSE 1 END
FROM students s
WHERE s."studyingMode" IS NOT NULL AND trim(s."studyingMode") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "course_modes" cm
    WHERE cm."code" = trim(s."studyingMode") AND cm."universityId" IS NULL
  );
