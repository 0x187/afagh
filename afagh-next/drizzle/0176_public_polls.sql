-- 0176: نظرسنجی عمومی/انتخابات (P3-02)
--
-- سه جدول با مالکیتِ دانشگاه:
--   "polls"        — رأی‌گیری با پنجرهٔ زمانی، مخاطب، سقفِ انتخاب و نحوهٔ نمایش نتایج
--   "poll_options" — گزینه‌های هر رأی‌گیری (حذف با cascade همراهِ رأی‌گیری)
--   "poll_votes"   — یک رأی برای هر کاربر؛ یکتایی در سطح DB روی (pollId, userId, optionId)
--
-- ناشناسی: شناسهٔ رأی‌دهنده فقط برای جلوگیری از رأیِ تکراری نگهداری می‌شود؛
-- سیاستِ خواندنِ "poll_votes" برای نقش اپ «فقط ردیف‌های خودِ کاربر» است تا از
-- مسیر اپ هم رأیِ دیگران دیده نشود و شمارش‌ها همیشه تجمیعی خوانده شوند.
--
-- الگوی RLS: `app.user_id` تنها GUCِ قابل‌اتکا برای نقش afagh_app است
-- (توضیح کامل در pg-hardening.sql — بند بازنویسیِ سیاست‌های جدول‌های امتحانات).
-- نوشتنِ رأی از استخر اپ با `withUserRls` انجام می‌شود تا همین سیاست اعمال شود.

CREATE TABLE IF NOT EXISTS "polls" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "kind" varchar(20) NOT NULL DEFAULT 'POLL',
  "title" varchar(200) NOT NULL,
  "description" text,
  "audience" varchar(20) NOT NULL DEFAULT 'STUDENT',
  "status" varchar(20) NOT NULL DEFAULT 'DRAFT',
  "maxChoices" integer NOT NULL DEFAULT 1,
  "showResults" varchar(20) NOT NULL DEFAULT 'AFTER_CLOSE',
  "startsAt" timestamp NOT NULL,
  "endsAt" timestamp NOT NULL,
  "createdBy" integer REFERENCES "users"("id"),
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_polls_uni_status" ON "polls"("universityId", "status");
CREATE INDEX IF NOT EXISTS "idx_polls_window" ON "polls"("startsAt", "endsAt");

CREATE TABLE IF NOT EXISTS "poll_options" (
  "id" serial PRIMARY KEY,
  "pollId" integer NOT NULL REFERENCES "polls"("id") ON DELETE CASCADE,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "title" varchar(200) NOT NULL,
  "sortOrder" integer NOT NULL DEFAULT 0,
  "createdAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_poll_options_poll" ON "poll_options"("pollId");

CREATE TABLE IF NOT EXISTS "poll_votes" (
  "id" serial PRIMARY KEY,
  "pollId" integer NOT NULL REFERENCES "polls"("id") ON DELETE CASCADE,
  "optionId" integer NOT NULL REFERENCES "poll_options"("id") ON DELETE CASCADE,
  "userId" integer NOT NULL REFERENCES "users"("id"),
  "universityId" integer REFERENCES "universities"("id"),
  "createdAt" timestamp DEFAULT now(),
  CONSTRAINT "uq_poll_votes_user_choice" UNIQUE("pollId", "userId", "optionId")
);

CREATE INDEX IF NOT EXISTS "idx_poll_votes_poll" ON "poll_votes"("pollId");
CREATE INDEX IF NOT EXISTS "idx_poll_votes_user" ON "poll_votes"("pollId", "userId");

-- ── RLS (afagh_app) ────────────────────────────────────────────────────────
-- خواندنِ رأی‌گیری/گزینه: کاربرِ همان دانشگاه، یا مدیر/کارشناس آموزش.
ALTER TABLE "polls" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS polls_read ON "polls";
CREATE POLICY polls_read ON "polls" FOR SELECT TO afagh_app
USING (
  EXISTS (SELECT 1 FROM "users" u
          WHERE u."id" = nullif(current_setting('app.user_id', true), '')::int
            AND u."universityId" = "polls"."universityId")
  OR EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId"
             WHERE ur."userId" = nullif(current_setting('app.user_id', true), '')::int
               AND r."code" IN ('ADMIN', 'EDU_EXPERT'))
);

ALTER TABLE "poll_options" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS poll_options_read ON "poll_options";
CREATE POLICY poll_options_read ON "poll_options" FOR SELECT TO afagh_app
USING (
  EXISTS (SELECT 1 FROM "users" u
          WHERE u."id" = nullif(current_setting('app.user_id', true), '')::int
            AND u."universityId" = "poll_options"."universityId")
  OR EXISTS (SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId"
             WHERE ur."userId" = nullif(current_setting('app.user_id', true), '')::int
               AND r."code" IN ('ADMIN', 'EDU_EXPERT'))
);

-- خواندنِ رأی‌ها: فقط ردیف‌های خودِ کاربر (ناشناسی در سطح سطر).
ALTER TABLE "poll_votes" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS poll_votes_read ON "poll_votes";
CREATE POLICY poll_votes_read ON "poll_votes" FOR SELECT TO afagh_app
USING ("userId" = nullif(current_setting('app.user_id', true), '')::int);

-- درجِ رأی: فقط به نامِ خودِ کاربر (گارد نهاییِ رأیِ جعلی).
DROP POLICY IF EXISTS poll_votes_insert ON "poll_votes";
CREATE POLICY poll_votes_insert ON "poll_votes" FOR INSERT TO afagh_app
WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), '')::int);

GRANT SELECT ON "polls", "poll_options" TO afagh_app;
GRANT SELECT, INSERT ON "poll_votes" TO afagh_app;
