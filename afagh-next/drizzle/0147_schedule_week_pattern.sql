-- الگوی هفته برای جلسات کلاس: هر هفته / فرد / زوج
ALTER TABLE "schedules" ADD COLUMN IF NOT EXISTS "weekPattern" varchar(10) DEFAULT 'EVERY';

-- انتقالِ دادهٔ قدیمی: جلساتی که پیش‌تر زوج/فرد بودن را در scheduleType
-- نگه می‌داشتند، weekPattern آن‌ها هم پر می‌شود.
UPDATE "schedules"
SET "weekPattern" = UPPER("scheduleType")
WHERE ("weekPattern" IS NULL OR "weekPattern" = 'EVERY')
  AND UPPER("scheduleType") IN ('ODD', 'EVEN');
