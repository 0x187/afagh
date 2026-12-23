-- P2-01 / roadmap phase 2: applicant review, DPIA/privacy consent metadata.
-- Additive only: extends applicant_submissions with review workflow columns.
-- Existing submitted rows enter the education review queue.

ALTER TABLE "applicant_submissions"
  ADD COLUMN IF NOT EXISTS "reviewStatus" varchar(20) NOT NULL DEFAULT 'NOT_SUBMITTED',
  ADD COLUMN IF NOT EXISTS "reviewedByUserId" integer REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "reviewedAt" timestamp,
  ADD COLUMN IF NOT EXISTS "reviewNote" varchar(500),
  ADD COLUMN IF NOT EXISTS "dpiaVersion" varchar(60),
  ADD COLUMN IF NOT EXISTS "privacyConsentAt" timestamp;

UPDATE "applicant_submissions"
  SET "reviewStatus" = 'PENDING_REVIEW'
  WHERE "status" = 'SUBMITTED' AND "reviewStatus" = 'NOT_SUBMITTED';

CREATE INDEX IF NOT EXISTS "idx_applicant_submissions_uni_review"
  ON "applicant_submissions"("universityId", "reviewStatus");
