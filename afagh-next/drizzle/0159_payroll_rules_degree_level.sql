-- ستون مقطع در payroll_calculation_rules در schema.ts هست ولی تنها با
-- drizzle-kit push وارد دیتابیس شده بود؛ دیتابیس تازهٔ CI فاقد آن است.
ALTER TABLE "payroll_calculation_rules"
  ADD COLUMN IF NOT EXISTS "degreeLevelId" integer;
