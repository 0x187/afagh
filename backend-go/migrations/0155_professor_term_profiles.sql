-- ══════════════════════════════════════════════════════════════════════
-- 0155 — مشخصات ترمی استاد (رتبه/پایه هر نیمسال) — مهاجرت 0155
-- ══════════════════════════════════════════════════════════════════════
--  سیاست: رتبه و پایهٔ استاد ممکن است در هر ترم عوض شود؛ پس برای هر ترم
--  می‌توان مشخصات ترمی استاد را ثبت کرد. اگر برای استادی در ترم سطری ثبت
--  نشده باشد، موتور از پروندهٔ استاد (staff) می‌خواند.
--
--  اولویت مقطع/پایهٔ مؤثر در موتور (payroll-engine.ts):
--    ۱) professor_term_profiles (ثبت ترمیِ این بخش)
--    ۲) اسنپ‌شات قرارداد ترم (rank/baseSnapshot)
--    ۳) پروندهٔ استاد (staff)
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "professor_term_profiles" (
  "id" serial PRIMARY KEY,
  "termId" integer NOT NULL REFERENCES "academic_terms"("id"),
  "staffId" integer NOT NULL REFERENCES "staff"("id"),
  "academicRank" varchar(50),
  "academicBase" varchar(20),
  "universityId" integer REFERENCES "universities"("id"),
  "updatedAt" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_professor_term_profiles"
  ON "professor_term_profiles" ("termId", "staffId");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_professor_term_profiles_term"
  ON "professor_term_profiles" ("termId");
