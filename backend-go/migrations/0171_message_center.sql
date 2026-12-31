-- P1-08: Unified message center (admin send, student/professor inbox, read status)
-- Additive only: two new tables scoped by universityId.

CREATE TABLE IF NOT EXISTS "message_center_messages" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "senderUserId" integer NOT NULL REFERENCES "users"("id"),
  "title" varchar(200) NOT NULL,
  "body" text NOT NULL,
  "audience" varchar(20) NOT NULL DEFAULT 'ALL',
  "targetUserId" integer REFERENCES "users"("id"),
  "createdAt" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "message_center_recipients" (
  "id" serial PRIMARY KEY,
  "messageId" integer NOT NULL REFERENCES "message_center_messages"("id") ON DELETE CASCADE,
  "userId" integer NOT NULL REFERENCES "users"("id"),
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "isRead" integer NOT NULL DEFAULT 0,
  "readAt" timestamp,
  "createdAt" timestamp DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_msgcenter_recipient" ON "message_center_recipients"("messageId", "userId");
CREATE INDEX IF NOT EXISTS "idx_msgcenter_messages_uni_created" ON "message_center_messages"("universityId", "createdAt");
CREATE INDEX IF NOT EXISTS "idx_msgcenter_recipients_user" ON "message_center_recipients"("universityId", "userId", "isRead");
CREATE INDEX IF NOT EXISTS "idx_msgcenter_recipients_message" ON "message_center_recipients"("messageId");

-- RLS (afagh_app)
ALTER TABLE "message_center_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "message_center_recipients" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS message_center_messages_read ON "message_center_messages";
CREATE POLICY message_center_messages_read ON "message_center_messages" FOR SELECT TO afagh_app
USING (
  "universityId"::text = current_setting('app.university_id', true)
  OR current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS message_center_messages_insert ON "message_center_messages";
CREATE POLICY message_center_messages_insert ON "message_center_messages" FOR INSERT TO afagh_app
WITH CHECK (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN'])
);

DROP POLICY IF EXISTS message_center_recipients_read ON "message_center_recipients";
CREATE POLICY message_center_recipients_read ON "message_center_recipients" FOR SELECT TO afagh_app
USING (
  "universityId"::text = current_setting('app.university_id', true)
  OR current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
);

DROP POLICY IF EXISTS message_center_recipients_insert ON "message_center_recipients";
CREATE POLICY message_center_recipients_insert ON "message_center_recipients" FOR INSERT TO afagh_app
WITH CHECK (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN'])
);

DROP POLICY IF EXISTS message_center_recipients_update ON "message_center_recipients";
CREATE POLICY message_center_recipients_update ON "message_center_recipients" FOR UPDATE TO afagh_app
USING (
  "universityId"::text = current_setting('app.university_id', true)
)
WITH CHECK (
  "universityId"::text = current_setting('app.university_id', true)
);
