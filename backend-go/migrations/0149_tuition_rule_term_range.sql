-- 0149 — بازهٔ اعتبار نیمسال برای فرمولهای تخصیص شهریه (tuition_rules)
-- معادل «از نیمسال / تا نیمسال» فرم گروهی سیستم قدیمی آفاق.
-- کد نیمسال ۵ رقمی (سال + نیمسال) مثل ۱۴۰۵۱؛ تهی = بدون محدودیت نیمسال.
-- Idempotent: اگر ستونها با drizzle-kit push از قبل اضافه شده باشند خطا نمیدهد.
ALTER TABLE "tuition_rules" ADD COLUMN IF NOT EXISTS "termFrom" varchar(10);
ALTER TABLE "tuition_rules" ADD COLUMN IF NOT EXISTS "termTo" varchar(10);
