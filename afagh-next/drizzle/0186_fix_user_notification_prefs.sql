-- 0186: هم‌ترازسازی user_notification_prefs با کد اپ (P1-E3)
-- در برخی نصب‌های قدیمی این جدول پیش از مهاجرت ۰۱۸۴ با ستون‌های eventGroup/enabled
-- ساخته شده بود؛ CREATE TABLE IF NOT EXISTS بی‌اثر ماند و کوئری‌های examEvents
-- با خطا شکست می‌خوردند (اعلان‌های آزمون و اعتراض ارسال نمی‌شد).
ALTER TABLE "user_notification_prefs" ADD COLUMN IF NOT EXISTS "examEvents" integer NOT NULL DEFAULT 1;
ALTER TABLE "user_notification_prefs" ADD COLUMN IF NOT EXISTS "updatedAt" timestamp DEFAULT now();

-- ستون‌های قدیمی اگر NOT NULL باشند مقدار پیش‌فرض بگیرند تا درج‌های جدید نشکنند.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_notification_prefs' AND column_name = 'eventGroup'
  ) THEN
    EXECUTE 'ALTER TABLE "user_notification_prefs" ALTER COLUMN "eventGroup" SET DEFAULT ''EXAM''';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_notification_prefs' AND column_name = 'enabled'
  ) THEN
    EXECUTE 'ALTER TABLE "user_notification_prefs" ALTER COLUMN "enabled" SET DEFAULT 1';
  END IF;
END $$;

-- یکتایی userId (upsert کد روی userId تکیه دارد)
DELETE FROM "user_notification_prefs" a
USING "user_notification_prefs" b
WHERE a."userId" = b."userId" AND a.id > b.id;
CREATE UNIQUE INDEX IF NOT EXISTS "user_notification_prefs_userId_key" ON "user_notification_prefs"("userId");
