-- 0182: اعتبار زمانی نقش/مجوز (بخش B — ردیف ۱۳)
--
-- ستون‌های validFrom/validUntil روی user_roles:
--   • هر دو تهی → رفتار پیشین (نقش بدون محدودیت زمانی)
--   • validUntil گذشته → نقش نادیده گرفته می‌شود (گارد در لایهٔ برنامه/auth)
--   • validFrom آینده → نقش هنوز فعال نشده
-- اعمالِ دقیقِ بازه در `requireRole`/بارگذاری نقش‌ها انجام می‌شود؛
-- این migration فقط ستون‌ها و ایندکس را می‌سازد.

ALTER TABLE "user_roles"
  ADD COLUMN IF NOT EXISTS "validFrom" timestamp,
  ADD COLUMN IF NOT EXISTS "validUntil" timestamp;

-- جستجوی سریع نقش‌های معتبرِ یک کاربر در یک لحظه
CREATE INDEX IF NOT EXISTS "idx_user_roles_validity"
  ON "user_roles" ("userId", "validFrom", "validUntil");

-- قید ترتیب بازه (فقط ردیف‌هایی که هر دو مقدار دارند)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_user_roles_validity'
  ) THEN
    ALTER TABLE "user_roles"
      ADD CONSTRAINT chk_user_roles_validity
      CHECK ("validUntil" IS NULL OR "validFrom" IS NULL OR "validUntil" > "validFrom");
  END IF;
END $$;
