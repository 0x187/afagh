-- Defense/deadline gate support (سقف تلاش دفاع)
ALTER TABLE "thesis_progress" ADD COLUMN IF NOT EXISTS "defenseAttemptCount" integer DEFAULT 0;
ALTER TABLE "thesis_progress" ADD COLUMN IF NOT EXISTS "scientificOutputApproved" integer DEFAULT 0;
ALTER TABLE "thesis_progress" ADD COLUMN IF NOT EXISTS "scientificOutputNote" text;
ALTER TABLE "thesis_progress" ADD COLUMN IF NOT EXISTS "scientificOutputApprovedAt" timestamp;
ALTER TABLE "thesis_progress" ADD COLUMN IF NOT EXISTS "scientificOutputApprovedBy" integer REFERENCES "users"("id");

-- backfill attempt count from existing recorded defense results
UPDATE "thesis_progress"
SET "defenseAttemptCount" = 1
WHERE "defenseResult" IN ('PASSED','FAILED','CONDITIONAL')
  AND COALESCE("defenseAttemptCount", 0) = 0;
