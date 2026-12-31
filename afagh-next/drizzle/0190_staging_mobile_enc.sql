-- 0190: افزودن mobileEnc به admissions_staging (زمینه‌سازی حذف mobile خام)
-- ستون در schema.ts بود ولی در دیتابیس پروداکشن ساخته نشده بود.
-- پرکردن مقادیر موجود با backfill انجام می‌شود (scripts/pii-backfill.mts).
ALTER TABLE "admissions_staging" ADD COLUMN IF NOT EXISTS "mobileEnc" text;
