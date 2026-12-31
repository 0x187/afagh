-- P0-01: Request policy matrix (university + process) — admin-configurable submission constraints
-- Fields: time window, count cap, unit cap, first-term fee, max semesters,
--         SMS length, prevent duplicate open request, dependency (prereq process code).

CREATE TABLE IF NOT EXISTS "request_policies" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "processId" integer NOT NULL REFERENCES "process_definitions"("id") ON DELETE CASCADE,
  "windowStartAt" timestamp,
  "windowEndAt" timestamp,
  "maxCountPerTerm" integer,
  "maxUnits" integer,
  "firstTermFee" integer,
  "maxSemesters" integer,
  "smsMaxLength" integer,
  "preventDuplicateOpen" integer NOT NULL DEFAULT 0,
  "prereqProcessCode" varchar(50),
  "isActive" integer NOT NULL DEFAULT 1,
  "updatedAt" timestamp DEFAULT now(),
  "createdAt" timestamp DEFAULT now(),
  CONSTRAINT "uq_request_policies_uni_proc" UNIQUE ("universityId", "processId")
);

CREATE INDEX IF NOT EXISTS "idx_request_policies_uni" ON "request_policies"("universityId");
CREATE INDEX IF NOT EXISTS "idx_request_policies_proc" ON "request_policies"("processId");

-- RLS (afagh_app) — admin-managed config, scoped by university
ALTER TABLE "request_policies" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS request_policies_read ON "request_policies";
CREATE POLICY request_policies_read ON "request_policies" FOR SELECT TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU','FINANCE_EXPERT','FINANCE'])
  OR "universityId"::text = current_setting('app.university_id', true)
);

DROP POLICY IF EXISTS request_policies_insert ON "request_policies";
CREATE POLICY request_policies_insert ON "request_policies" FOR INSERT TO afagh_app
WITH CHECK (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS request_policies_update ON "request_policies";
CREATE POLICY request_policies_update ON "request_policies" FOR UPDATE TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
)
WITH CHECK (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS request_policies_delete ON "request_policies";
CREATE POLICY request_policies_delete ON "request_policies" FOR DELETE TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);
