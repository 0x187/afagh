-- 0178: پست سازمانی و تخصیص آن به کاربران (بخش B — ردیف ۱۰ / G8-الف)
--
-- مدل: پست سازمانی (مثل «مدیر گروه»، «کارشناس آموزش») با اعتبار زمانی تخصیص؛
-- گام گردش کار می‌تواند به‌جای roleCode ثابت، به پست الزامی اشاره کند
-- (process_steps."requiredPostId" — تهی = رفتار پیشین).
-- نوشتنِ ادمین از استخر مالک (BYPASSRLS) می‌گذرد؛ فقط خواندن RLS دارد.

CREATE TABLE IF NOT EXISTS "org_posts" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "code" varchar(30) NOT NULL,
  "title" varchar(150) NOT NULL,
  "description" text,
  "isActive" integer NOT NULL DEFAULT 1,
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_org_posts_uni_code"
  ON "org_posts" ("universityId", "code");

CREATE TABLE IF NOT EXISTS "org_post_assignments" (
  "id" serial PRIMARY KEY,
  "userId" integer NOT NULL REFERENCES "users"("id"),
  "postId" integer NOT NULL REFERENCES "org_posts"("id") ON DELETE CASCADE,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "startsAt" timestamp NOT NULL,
  "endsAt" timestamp,
  "isActive" integer NOT NULL DEFAULT 1,
  "createdAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_org_post_assign_post"
  ON "org_post_assignments" ("postId");
CREATE INDEX IF NOT EXISTS "idx_org_post_assign_user"
  ON "org_post_assignments" ("universityId", "userId", "isActive");

-- پست الزامی گام گردش کار (تهی = رفتار پیشین با roleCode)
ALTER TABLE "process_steps"
  ADD COLUMN IF NOT EXISTS "requiredPostId" integer REFERENCES "org_posts"("id");

-- ── RLS (afagh_app) ────────────────────────────────────────────────────────
ALTER TABLE "org_posts" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_posts_read ON "org_posts";
CREATE POLICY org_posts_read ON "org_posts" FOR SELECT TO afagh_app
USING (
  EXISTS (SELECT 1 FROM "users" u
          WHERE u."id" = nullif(current_setting('app.user_id', true), '')::int
            AND u."universityId" = "org_posts"."universityId")
);

ALTER TABLE "org_post_assignments" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_post_assignments_read ON "org_post_assignments";
CREATE POLICY org_post_assignments_read ON "org_post_assignments" FOR SELECT TO afagh_app
USING (
  EXISTS (SELECT 1 FROM "users" u
          WHERE u."id" = nullif(current_setting('app.user_id', true), '')::int
            AND u."universityId" = "org_post_assignments"."universityId")
);
