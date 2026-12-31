-- 0181: درخواست خدمات رفاهی/سلفسرویس دانشجو (بخش B — ردیف ۱۲ / P3-03)
--
-- چرخه: SUBMITTED | UNDER_REVIEW | ACCEPTED | REJECTED | DONE
-- نوشتن دانشجو فقط INSERT روی ردیف خودش (گارد در لایهٔ برنامه + RLS)؛
-- تصمیم با admin/کارشناس رفاه از استخر مالک.

CREATE TABLE IF NOT EXISTS "welfare_requests" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "studentId" integer NOT NULL REFERENCES "students"("id"),
  "kind" varchar(50) NOT NULL,
  "title" varchar(200) NOT NULL,
  "details" text,
  "status" varchar(20) NOT NULL DEFAULT 'SUBMITTED',
  "decisionComment" text,
  "handledBy" integer REFERENCES "users"("id"),
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now(),
  "closedAt" timestamp
);

CREATE INDEX IF NOT EXISTS "idx_welfare_uni_status"
  ON "welfare_requests" ("universityId", "status");
CREATE INDEX IF NOT EXISTS "idx_welfare_student"
  ON "welfare_requests" ("studentId");

-- ── RLS (afagh_app) ────────────────────────────────────────────────────────
ALTER TABLE "welfare_requests" ENABLE ROW LEVEL SECURITY;

-- خواندن: دانشجو فقط درخواست خودش؛ کارکنان همان دانشگاه با نقش مجاز
DROP POLICY IF EXISTS welfare_requests_read ON "welfare_requests";
CREATE POLICY welfare_requests_read ON "welfare_requests" FOR SELECT TO afagh_app
USING (
  EXISTS (SELECT 1 FROM "students" s
          WHERE s."id" = "welfare_requests"."studentId"
            AND s."userId" = nullif(current_setting('app.user_id', true), '')::int)
  OR EXISTS (SELECT 1 FROM "users" u
             WHERE u."id" = nullif(current_setting('app.user_id', true), '')::int
               AND u."universityId" = "welfare_requests"."universityId"
               AND EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId"
                           WHERE ur."userId" = u."id"
                             AND r."code" IN ('ADMIN', 'EDU_EXPERT', 'VICE_EDU')))
);

-- درج توسط دانشجو فقط روی ردیف خودش
DROP POLICY IF EXISTS welfare_requests_insert ON "welfare_requests";
CREATE POLICY welfare_requests_insert ON "welfare_requests" FOR INSERT TO afagh_app
WITH CHECK (
  EXISTS (SELECT 1 FROM "students" s
          WHERE s."id" = "welfare_requests"."studentId"
            AND s."userId" = nullif(current_setting('app.user_id', true), '')::int)
);
