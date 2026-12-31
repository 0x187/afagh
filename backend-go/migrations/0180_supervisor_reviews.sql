-- 0180: بازبینی دروس توسط استاد راهنما/مدیر گروه (بخش B — ردیف ۱۰ / G8-ج)
--
-- یک ردیف برای هر enrollment (قید یکتای enrollmentId):
--   SUBMITTED | IN_REVIEW | APPROVED | CHANGED | REJECTED
-- نوشتن توسط بررسی‌کنندهٔ دارای نقش مجاز (گارد در لایهٔ برنامه)؛
-- خواندنِ دانشجو فقط برای ردیف همان enrollment خودش.

CREATE TABLE IF NOT EXISTS "enrollment_supervisor_reviews" (
  "id" serial PRIMARY KEY,
  "enrollmentId" integer NOT NULL REFERENCES "enrollments"("id") ON DELETE CASCADE,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "reviewerUserId" integer NOT NULL REFERENCES "users"("id"),
  "status" varchar(20) NOT NULL DEFAULT 'SUBMITTED',
  "comment" text,
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_supervisor_review_enrollment"
  ON "enrollment_supervisor_reviews" ("enrollmentId");
CREATE INDEX IF NOT EXISTS "idx_supervisor_review_uni"
  ON "enrollment_supervisor_reviews" ("universityId", "reviewerUserId");

-- ── RLS (afagh_app) ────────────────────────────────────────────────────────
ALTER TABLE "enrollment_supervisor_reviews" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS supervisor_reviews_read ON "enrollment_supervisor_reviews";
CREATE POLICY supervisor_reviews_read ON "enrollment_supervisor_reviews" FOR SELECT TO afagh_app
USING (
  -- دانشجو: فقط ردیف مربوط به ثبتنام خودش (enrollments → students.userId)
  EXISTS (SELECT 1 FROM "enrollments" e JOIN "students" s ON s."id" = e."studentId"
          WHERE e."id" = "enrollment_supervisor_reviews"."enrollmentId"
            AND s."userId" = nullif(current_setting('app.user_id', true), '')::int)
  OR EXISTS (SELECT 1 FROM "users" u
             WHERE u."id" = nullif(current_setting('app.user_id', true), '')::int
               AND u."universityId" = "enrollment_supervisor_reviews"."universityId"
               AND EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId"
                           WHERE ur."userId" = u."id"
                             AND r."code" IN ('ADMIN', 'EDU_EXPERT', 'VICE_EDU', 'DEP_HEAD', 'PROFESSOR')))
);
