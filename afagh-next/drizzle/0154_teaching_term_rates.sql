-- ══════════════════════════════════════════════════════════════════════
-- 0154 — جدول نرخ ساعتی حق‌التدریس هر ترم (رتبه + پایه، بدون بُعد مدرک)
-- ══════════════════════════════════════════════════════════════════════
--  سیاست مالی: مبلغ حق‌التدریس بر مبنای «ساعت واقعی تدریس × نرخ ساعتی» است و
--  نرخ هر ترم مستقل تعریف می‌شود؛ فقط بر اساس «رتبه» و «پایه» (بدون بُعد مدرک).
--
--  ساختار سطرها:
--    · staffId = NULL  → نرخ بر اساس رتبه/پایه برای همهٔ اساتید همان ترم
--    · staffId مشخص    → override اختصاصی همان استاد (اولویت اول)
--    · academicBase = NULL → همهٔ پایه‌های آن رتبه
--
--  جدول سالانهٔ teaching_rates فقط «پیش‌فرض» است؛ نرخ ساعتی آن = baseRatePerUnit ÷ ۱۶
--  (طبق مهاجرت ۰۰۹۳: ۲۵٬۰۰۰٬۰۰۰/واحد = ۱٬۵۶۲٬۵۰۰/ساعت).
--
--  اولویت انتخاب نرخ در موتور (rate-match.ts):
--    ۱) سطر staffId-دار همین ترم   ۲) سطر رتبه+پایه همین ترم   ۳) پیش‌فرض سالانه
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "teaching_term_rates" (
  "id" serial PRIMARY KEY,
  "termId" integer NOT NULL REFERENCES "academic_terms"("id"),
  "staffId" integer REFERENCES "staff"("id"),
  "academicRank" varchar(50),
  "academicBase" varchar(20),
  "hourlyRate" numeric(12, 0) NOT NULL,
  "universityId" integer REFERENCES "universities"("id"),
  "updatedAt" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_teaching_term_rates"
  ON "teaching_term_rates" ("termId", COALESCE("staffId", 0), COALESCE("academicRank", ''), COALESCE("academicBase", ''));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_teaching_term_rates_term"
  ON "teaching_term_rates" ("termId");
