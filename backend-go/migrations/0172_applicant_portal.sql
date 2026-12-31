-- P2-01 / roadmap phase 1: applicant self-service submissions.
-- Additive only: one new table, scoped by universityId. No student number is issued here.

CREATE TABLE IF NOT EXISTS "applicant_submissions" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "stagingId" integer REFERENCES "admissions_staging"("id"),
  "portalCode" varchar(20) NOT NULL UNIQUE,
  "trackingCode" varchar(30) UNIQUE,
  "nationalCodeEnc" text,
  "nationalCodeBlindIndex" varchar(64) NOT NULL,
  "mobileEnc" text,
  "fullName" varchar(150),
  "formJson" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "completedSteps" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" varchar(20) NOT NULL DEFAULT 'DRAFT',
  "submittedAt" timestamp,
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_applicant_submissions_uni_status"
  ON "applicant_submissions"("universityId", "status");
CREATE INDEX IF NOT EXISTS "idx_applicant_submissions_nc_blind"
  ON "applicant_submissions"("nationalCodeBlindIndex");
CREATE INDEX IF NOT EXISTS "idx_applicant_submissions_tracking"
  ON "applicant_submissions"("trackingCode");

-- RLS (afagh_app). The public server layer additionally scopes every query by
-- universityId and verifies national-code blind index + portal code + OTP.
ALTER TABLE "applicant_submissions" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS applicant_submissions_read ON "applicant_submissions";
CREATE POLICY applicant_submissions_read ON "applicant_submissions" FOR SELECT TO afagh_app
USING (
  "universityId"::text = current_setting('app.university_id', true)
  OR current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS applicant_submissions_insert ON "applicant_submissions";
CREATE POLICY applicant_submissions_insert ON "applicant_submissions" FOR INSERT TO afagh_app
WITH CHECK (
  "universityId"::text = current_setting('app.university_id', true)
  OR current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS applicant_submissions_update ON "applicant_submissions";
CREATE POLICY applicant_submissions_update ON "applicant_submissions" FOR UPDATE TO afagh_app
USING (
  "universityId"::text = current_setting('app.university_id', true)
  OR current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
)
WITH CHECK (
  "universityId"::text = current_setting('app.university_id', true)
  OR current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);
