-- P1-06: Scheduled announcements (add/drop windows, professor referrals, etc.)
-- Admin-managed per university with audience + time window; students/professors see active ones server-side.

CREATE TABLE IF NOT EXISTS "announcements" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "title" varchar(200) NOT NULL,
  "body" text NOT NULL,
  "audience" varchar(20) NOT NULL DEFAULT 'ALL',
  "startsAt" timestamp NOT NULL,
  "endsAt" timestamp NOT NULL,
  "isActive" integer NOT NULL DEFAULT 1,
  "createdBy" integer REFERENCES "users"("id"),
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_announcements_uni_active" ON "announcements"("universityId", "isActive");
CREATE INDEX IF NOT EXISTS "idx_announcements_window" ON "announcements"("startsAt", "endsAt");

-- RLS (afagh_app)
ALTER TABLE "announcements" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS announcements_read ON "announcements";
CREATE POLICY announcements_read ON "announcements" FOR SELECT TO afagh_app
USING (
  "universityId"::text = current_setting('app.university_id', true)
  OR current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS announcements_insert ON "announcements";
CREATE POLICY announcements_insert ON "announcements" FOR INSERT TO afagh_app
WITH CHECK (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT'])
);

DROP POLICY IF EXISTS announcements_update ON "announcements";
CREATE POLICY announcements_update ON "announcements" FOR UPDATE TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT'])
)
WITH CHECK (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT'])
);

DROP POLICY IF EXISTS announcements_delete ON "announcements";
CREATE POLICY announcements_delete ON "announcements" FOR DELETE TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT'])
);
