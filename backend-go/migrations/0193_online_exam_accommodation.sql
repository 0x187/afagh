-- 0193: تسهیلات زمان آزمون برای دانشجو (extraTimePercent)
-- هنگام شروع تلاش خوانده می‌شود و درصد مؤثر روی همان تلاش snapshot می‌شود.

CREATE TABLE IF NOT EXISTS "online_exam_accommodations" (
  "id" serial PRIMARY KEY,
  "examId" integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "studentId" integer NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "extraTimePercent" smallint NOT NULL DEFAULT 0,
  "reason" text,
  "grantedByUserId" integer REFERENCES "users"("id"),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_oea_accommodation" ON "online_exam_accommodations" ("examId", "studentId");
CREATE INDEX IF NOT EXISTS "idx_oea_accommodation_exam" ON "online_exam_accommodations" ("examId");
