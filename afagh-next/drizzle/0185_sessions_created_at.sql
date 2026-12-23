-- اصلاح ریشه‌ای انقضای فوری پس از ورود (باگ sessseen میان workerها):
-- زمان صدور نشست در دیتابیس ثبت می‌شود تا layoutها نشست تازه‌ساخته را
-- با تکیه بر مقدار کهنهٔ Redis منقضی نکنند.
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "createdAt" timestamp DEFAULT now();
UPDATE "sessions" SET "createdAt" = now() WHERE "createdAt" IS NULL;
ALTER TABLE "sessions" ALTER COLUMN "createdAt" SET NOT NULL;
