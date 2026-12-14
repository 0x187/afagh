-- مهاجرت ۰۱۶۴ — اعتراض به نمره و درخواست بازبینی (آزمون آنلاین + امتحان آفلاین)
-- ① OBJECTION (پیش از نهایی‌شدن نمرات): دانشجو → استادِ درس، پاسخ خود استاد.
-- ② REVIEW (پس از نهایی‌شدن نمرات): دانشجو → مدیرگروه (خودش هم میتواند مصحح دوم
--    باشد) → مصحح دوم (+ اسنپ‌شات حق‌التدریس اصلاح) → در صورت تغییر نمره →
--    شورای آموزشی → حکم ادمین.
-- لنگرگاه: ONLINE = attemptId · OFFLINE = enrollmentId (برگهٔ فیزیکی)
-- جدول کاملاً جدید است؛ دادهٔ قدیمی ندارد.

CREATE TABLE IF NOT EXISTS "online_exam_review_requests" (
  "id" serial PRIMARY KEY,
  "universityId" integer REFERENCES "universities"("id"),
  "source" varchar(20) NOT NULL DEFAULT 'ONLINE',
  "kind" varchar(20) NOT NULL DEFAULT 'REVIEW',
  "onlineExamId" integer REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "attemptId" integer REFERENCES "online_exam_attempts"("id") ON DELETE CASCADE,
  "enrollmentId" integer NOT NULL REFERENCES "enrollments"("id"),
  "studentId" integer NOT NULL REFERENCES "students"("id"),
  "reasonText" text NOT NULL,
  "status" varchar(30) NOT NULL DEFAULT 'PENDING_HEAD',
  "professorStaffId" integer REFERENCES "staff"("id"),
  "headStaffId" integer REFERENCES "staff"("id"),
  "assignedStaffId" integer REFERENCES "staff"("id"),
  "assignedAt" timestamp with time zone,
  "graderPayHours" numeric(5, 2),
  "oldTotal" numeric(8, 2),
  "proposedTotal" numeric(8, 2),
  "regradeNote" text,
  "regradedAt" timestamp with time zone,
  "professorReply" text,
  "professorReplyAt" timestamp with time zone,
  "councilNote" text,
  "councilDecision" varchar(30),
  "councilDecidedAt" timestamp with time zone,
  "resolvedAt" timestamp with time zone,
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  "updatedAt" timestamp with time zone NOT NULL DEFAULT now()
);

-- حداکثر یک OBJECTION و یک REVIEW برای هر تلاش آنلاین / هر ثبت‌نام آفلاین
CREATE UNIQUE INDEX IF NOT EXISTS "uq_oerr_online_attempt" ON "online_exam_review_requests"("attemptId", "kind") WHERE "attemptId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_oerr_offline_enrollment" ON "online_exam_review_requests"("enrollmentId", "kind") WHERE "source" = 'OFFLINE';
CREATE INDEX IF NOT EXISTS "idx_oerr_head_status" ON "online_exam_review_requests"("headStaffId", "status");
CREATE INDEX IF NOT EXISTS "idx_oerr_assigned_status" ON "online_exam_review_requests"("assignedStaffId", "status");
CREATE INDEX IF NOT EXISTS "idx_oerr_prof_status" ON "online_exam_review_requests"("professorStaffId", "status");
CREATE INDEX IF NOT EXISTS "idx_oerr_enrollment" ON "online_exam_review_requests"("enrollmentId");

-- ── RLS (نقش afagh_app) ──
ALTER TABLE "online_exam_review_requests" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS oerr_read ON "online_exam_review_requests";
CREATE POLICY oerr_read ON "online_exam_review_requests" FOR SELECT TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
  OR current_setting('app.role', true) = 'PROFESSOR'
  OR ("studentId" IN (
    SELECT s.id FROM students s WHERE s."userId" = current_setting('app.user_id', true)::int
  ))
  OR "professorStaffId" IN (
    SELECT st.id FROM staff st WHERE st."userId" = current_setting('app.user_id', true)::int
  )
  OR "headStaffId" IN (
    SELECT st.id FROM staff st WHERE st."userId" = current_setting('app.user_id', true)::int
  )
  OR "assignedStaffId" IN (
    SELECT st.id FROM staff st WHERE st."userId" = current_setting('app.user_id', true)::int
  )
);

DROP POLICY IF EXISTS oerr_write ON "online_exam_review_requests";
CREATE POLICY oerr_write ON "online_exam_review_requests" FOR INSERT TO afagh_app
WITH CHECK (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
  OR "studentId" IN (
    SELECT s.id FROM students s WHERE s."userId" = current_setting('app.user_id', true)::int
  )
);

DROP POLICY IF EXISTS oerr_update ON "online_exam_review_requests";
CREATE POLICY oerr_update ON "online_exam_review_requests" FOR UPDATE TO afagh_app
USING (
  current_setting('app.role', true) = ANY (ARRAY['ADMIN','EDU_EXPERT','VICE_EDU'])
  OR "professorStaffId" IN (
    SELECT st.id FROM staff st WHERE st."userId" = current_setting('app.user_id', true)::int
  )
  OR "headStaffId" IN (
    SELECT st.id FROM staff st WHERE st."userId" = current_setting('app.user_id', true)::int
  )
  OR "assignedStaffId" IN (
    SELECT st.id FROM staff st WHERE st."userId" = current_setting('app.user_id', true)::int
  )
);
