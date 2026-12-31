-- 0188: حذف ستون خام canonicalNationalCode از persons (cutover PII)
-- فرانت: یکتایی روی شاخص کور (جزئی)؛ جدول persons در پروداکشن صفر ردیف است.
-- درون‌ریزی idempotent است (IF EXISTS / IF NOT EXISTS).

CREATE UNIQUE INDEX IF NOT EXISTS "uq_persons_nc_blind_uni"
  ON "persons" ("canonicalNationalCodeBlindIndex")
  WHERE "canonicalNationalCodeBlindIndex" IS NOT NULL;

ALTER TABLE "persons" DROP CONSTRAINT IF EXISTS "uq_persons_national_code";
DROP INDEX IF EXISTS "uq_persons_national_code";
DROP INDEX IF EXISTS "idx_persons_nc_blind";
ALTER TABLE "persons" DROP COLUMN IF EXISTS "canonicalNationalCode";
