-- ستونهای بازهٔ ورود نمرهٔ نیمسال که در schema.ts هستند ولی تاکنون فقط با
-- drizzle-kit push وارد دیتابیس شده بودند؛ روی دیتابیس تازهٔ CI وجود نداشتند.
ALTER TABLE "academic_terms"
  ADD COLUMN IF NOT EXISTS "midtermGradeEntryStart" timestamp;
ALTER TABLE "academic_terms"
  ADD COLUMN IF NOT EXISTS "midtermGradeEntryDeadline" timestamp;
