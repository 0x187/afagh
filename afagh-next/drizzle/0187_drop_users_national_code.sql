-- 0187: حذف ستون خام nationalCode از users (cutover کامل PII)
-- ────────────────────────────────────────────────────────────────────
-- پیش‌شرط (انجام‌شده روی پروداکشن): backfill کامل Enc/BlindIndex
-- (users.nationalCode: ‏1735 ← 0 باقی‌مانده) و مهاجرت همهٔ مسیرهای خواندن/
-- نوشتن/جستجو به Enc/BlindIndex. جستجوی جزئی و مرتب‌سازی با کد ملی حذف شده‌اند.
-- جستجوی هویتی (کد ملی + دانشگاه) روی شاخص کور ایندکس می‌شود (غیر یکتا).
-- درون‌ریزی idempotent است (IF EXISTS / IF NOT EXISTS).

-- ۱) ایندکس شاخص کور (غیر یکتا: در پروداکشن چند حساب با یک کد ملی+دانشگاه
--    وجود دارد و CREATE UNIQUE INDEX با خطای 23505 متوقف شد)
CREATE INDEX IF NOT EXISTS "idx_users_nc_blind_uni"
  ON "users" ("nationalCodeBlindIndex", "universityId");

-- ۲) حذف یکتایی و ایندکس قدیمی روی ستون خام
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "uq_users_nc_uni";
DROP INDEX IF EXISTS "uq_users_nc_uni";
DROP INDEX IF EXISTS "idx_users_nc_blind";

-- ۳) حذف ستون خام
ALTER TABLE "users" DROP COLUMN IF EXISTS "nationalCode";
