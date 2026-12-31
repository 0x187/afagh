-- 0175: تِرمِ «بدون دانشگاه» هم مشمولِ یکتاییِ «یک تِرم فعال» شود
--
-- مشکل: مهاجرت 0047 پاک‌سازیِ تخلف را با `AND "universityId" IS NOT NULL` از
-- ردیف‌های خالی جدا کرد و ایندکس یکتایی را روی خودِ ستون "universityId" ساخت.
-- در PostgreSQL ایندکسِ یکتا ردیف‌های NULL را یکتا حساب نمی‌کند؛ نتیجه اینکه یک
-- تِرمِ آزمایشی با "universityId" خالی و "isCurrent"=1 می‌توانست در کنارِ تِرمِ
-- واقعیِ دانشگاه زنده بماند. همهٔ کوئری‌های `WHERE "isCurrent" = 1 LIMIT 1` بدون
-- فیلترِ دانشگاه (موتور گردش کار، پنجرهٔ ثبت‌نام، فارغ‌التحصیلی، BI، حقوق، …)
-- در آن حالت تِرمِ اشتباه را برمی‌داشتند و احرازِ خودکارِ گواهیِ اشتغال به تحصیل
-- به دانشجویِ دارایِ ثبت‌نام پیامِ «بدون انتخاب واحد در ترم جاری» می‌داد.
--
-- گام‌ها:
-- ۱) تِرمِ فعالِ بدونِ دانشگاه — فقط وقتی که تِرمِ فعالِ دانشگاهی وجود دارد —
--    غیرفعال می‌شود (تِرمِ بدونِ مالک نباید جایِ تِرمِ واقعی را بگیرد).
-- ۲) در هر سطل (دانشگاه، یا «بدون دانشگاه» با COALESCE به 0) فقط تازه‌ترین
--    تِرمِ فعال می‌ماند تا گام ۳ شکست نخورد.
-- ۳) ایندکس با `COALESCE("universityId", 0)` جایگزین می‌شود تا سطلِ خالی هم پوشش
--    شود؛ از این پس «دو ترم فعال در یک سطل» در سطح پایگاه‌داده ناممکن است.

UPDATE "academic_terms" t
SET "isCurrent" = 0
WHERE COALESCE(t."isCurrent", 0) = 1
  AND t."universityId" IS NULL
  AND EXISTS (
    SELECT 1 FROM "academic_terms" r
    WHERE COALESCE(r."isCurrent", 0) = 1
      AND r."universityId" IS NOT NULL
  );

--> statement-breakpoint

WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY COALESCE("universityId", 0)
           ORDER BY "startDate" DESC NULLS LAST, id DESC
         ) AS rn
  FROM "academic_terms"
  WHERE COALESCE("isCurrent", 0) = 1
)
UPDATE "academic_terms" t
SET "isCurrent" = 0
FROM ranked r
WHERE t.id = r.id
  AND r.rn > 1;

--> statement-breakpoint

DROP INDEX IF EXISTS "uq_academic_terms_current_per_university";

CREATE UNIQUE INDEX IF NOT EXISTS "uq_academic_terms_current_per_university"
  ON "academic_terms" (COALESCE("universityId", 0))
  WHERE COALESCE("isCurrent", 0) = 1;
