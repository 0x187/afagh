-- 0177: منابع و ضرایب ارزشیابی چندمنبعی (بخش B — ردیف ۹ / G7)
--
-- ۱) ستون‌های منبع و پاسخ‌دهنده روی evaluation_responses:
--    • source: کی پاسخ داده (STUDENT پیش‌فرض = رفتار پیشین، بدون تأثیر بر ردیف‌های قدیمی)
--    • respondentUserId: فقط برای جلوگیری از پاسخ تکراریِ غیردانشجو؛ هرگز در خروجی نمی‌آید
-- ۲) جدول تنظیمات وزن هر منبع (دانشگاه‌محور، اختیاری دوره‌محور)
--
-- نکتهٔ طراحی: نمرهٔ نهاییِ ترکیبی = میانگین وزنیِ پاسخ‌ها با ضرایب این جدول؛
-- دانشجویان ۲۰٪ بالای کلاس با source مجازی STUDENT_TOP20 وزنِ بالاتر می‌گیرند
-- (تشخیص ۲۰٪ در موتور خالص `evaluation-triangulation-core` انجام می‌شود).

ALTER TABLE "evaluation_responses"
  ADD COLUMN IF NOT EXISTS "source" varchar(20) NOT NULL DEFAULT 'STUDENT',
  ADD COLUMN IF NOT EXISTS "respondentUserId" integer REFERENCES "users"("id");

CREATE UNIQUE INDEX IF NOT EXISTS "uq_eval_staff_response"
  ON "evaluation_responses" ("periodId", "offeringId", "questionId", "source", "respondentUserId")
  WHERE "respondentUserId" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_eval_resp_source"
  ON "evaluation_responses" ("periodId", "offeringId", "source");

CREATE TABLE IF NOT EXISTS "evaluation_source_weights" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "periodId" integer REFERENCES "evaluation_periods"("id"),
  "source" varchar(20) NOT NULL,
  "weight" numeric(5,2) NOT NULL DEFAULT 1.00,
  "isActive" integer NOT NULL DEFAULT 1,
  "updatedAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_eval_src_weights_uni"
  ON "evaluation_source_weights" ("universityId", "periodId");

-- ── RLS (afagh_app): خواندن فقط برای نقش‌های ارزشیابیِ همان دانشگاه ──────────
-- الگوی 0176: نگاشت دانشگاه از users.universityId؛ نقش از user_roles + roles
ALTER TABLE "evaluation_source_weights" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS eval_src_weights_staff_read ON "evaluation_source_weights";
CREATE POLICY eval_src_weights_staff_read ON "evaluation_source_weights" FOR SELECT TO afagh_app
USING (
  EXISTS (SELECT 1 FROM "users" u
          WHERE u."id" = nullif(current_setting('app.user_id', true), '')::int
            AND u."universityId" = "evaluation_source_weights"."universityId")
  AND EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId"
              WHERE ur."userId" = nullif(current_setting('app.user_id', true), '')::int
                AND r."code" IN ('ADMIN', 'EDU_EXPERT', 'VICE_EDU', 'DEP_HEAD'))
);
