-- ۰۱۶۸: پنجرهٔ بازبینی برگه (موارد خاص) — بازکردن دستی مهلت برای دانشجوی خاص
-- طبق آیین‌نامه، استاد برگه را تا یک نیمسال نگه میدارد؛ درخواست بازبینی از
-- نیمسال‌های قدیمی‌تر فقط با پنجرهٔ بازشدهٔ ادمین/کارشناس ممکن است.

CREATE TABLE IF NOT EXISTS "review_window_grants" (
  "id" serial PRIMARY KEY,
  "universityId" integer REFERENCES "universities"("id"),
  "studentId" integer NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "validUntil" timestamp NOT NULL,
  "note" text,
  "grantedByUserId" integer REFERENCES "users"("id"),
  "createdAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_rwg_student" ON "review_window_grants"("studentId");

-- ── RLS (نقش afagh_app) ──
ALTER TABLE "review_window_grants" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rwg_read ON "review_window_grants";
CREATE POLICY rwg_read ON "review_window_grants" FOR SELECT TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
  OR ("studentId" IN (
    SELECT s.id FROM students s WHERE s."userId" = current_setting('app.user_id', true)::int
  ))
);

DROP POLICY IF EXISTS rwg_write ON "review_window_grants";
CREATE POLICY rwg_write ON "review_window_grants" FOR INSERT TO afagh_app
WITH CHECK (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS rwg_update ON "review_window_grants";
CREATE POLICY rwg_update ON "review_window_grants" FOR UPDATE TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS rwg_delete ON "review_window_grants";
CREATE POLICY rwg_delete ON "review_window_grants" FOR DELETE TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);
