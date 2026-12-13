-- ═══════════════════════════════════════════════════════════════════════════
-- 0161 — ماژول آزمون آنلاین (۲/۳): تلاش، پاسخ، رخداد یکپارچگی
--
-- چرا snapshot در attempt_questions هم تکرار می‌شود: برای استخر PER_STUDENT،
-- سؤال هر دانشجو در لحظهٔ شروع انتخاب می‌شود و ممکن است در exam_questions
-- نباشد؛ پس نسخهٔ قفل‌شدهٔ سؤال باید همراه تلاش ذخیره شود. برای سؤال ثابت هم
-- همان snapshot انتشار کپی می‌شود تا تصحیح به تغییرات بعدی بانک وابسته نباشد.
--
-- RLS: این جداول studentId دارند و در فاز ۶ سیاست می‌گیرند. تا آن زمان هیچ
-- مسیر عمومی به آن‌ها دسترسی ندارد؛ همهٔ خواندن/نوشتن از موتور سرور با
-- بررسی مالکیت انجام می‌شود.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS "online_exam_attempts" (
  "id"                serial PRIMARY KEY,
  "examId"            integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "studentId"         integer NOT NULL REFERENCES "students"("id"),
  "enrollmentId"      integer NOT NULL REFERENCES "enrollments"("id"),
  "attemptNo"         integer NOT NULL DEFAULT 1,

  -- IN_PROGRESS | SUBMITTING | SUBMITTED | GRADING | GRADED | PUBLISHED | VOIDED
  "status"            varchar(20) NOT NULL DEFAULT 'IN_PROGRESS',
  -- seed قطعی تصادفی‌سازی همین تلاش (بازتولیدپذیر برای بازبینی)
  "seed"              varchar(80) NOT NULL,
  "formVariant"       varchar(40),

  "startedAt"         timestamptz NOT NULL DEFAULT now(),
  "expiresAt"         timestamptz NOT NULL,
  "submittedAt"       timestamptz,
  "submitReason"      varchar(20),

  "score"             numeric(8,2),
  "maxScore"          numeric(8,2),
  "percentage"        numeric(6,2),
  "passed"            smallint,

  -- توکن نشستِ مقید به همین تلاش (هش) — برای جلوگیری از اشتراک حساب
  "sessionTokenHash"  varchar(128),
  "lastHeartbeatAt"   timestamptz,
  "extraTimePercent"  smallint NOT NULL DEFAULT 0,
  "integrityScore"    smallint NOT NULL DEFAULT 0,

  "ipFirst"           varchar(64),
  "ipLast"            varchar(64),
  "uaHash"            varchar(64),
  "createdAt"         timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT "chk_oea_attempt_no" CHECK ("attemptNo" >= 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_oea_attempt"
  ON "online_exam_attempts" ("examId", "studentId", "attemptNo");
CREATE INDEX IF NOT EXISTS "idx_oea_exam_status"
  ON "online_exam_attempts" ("examId", "status");
CREATE INDEX IF NOT EXISTS "idx_oea_student"
  ON "online_exam_attempts" ("studentId", "examId");

CREATE TABLE IF NOT EXISTS "online_exam_attempt_questions" (
  "id"                serial PRIMARY KEY,
  "attemptId"         integer NOT NULL REFERENCES "online_exam_attempts"("id") ON DELETE CASCADE,
  -- برای سؤال ثابتِ آزمون؛ برای سؤال استخریِ per-student خالی است
  "examQuestionId"    integer REFERENCES "online_exam_questions"("id") ON DELETE SET NULL,
  "questionId"        integer REFERENCES "question_bank_items"("id") ON DELETE SET NULL,
  "order"             integer NOT NULL,
  "score"             numeric(6,2) NOT NULL DEFAULT 1,

  -- نسخهٔ قفل‌شدهٔ سؤال در لحظهٔ شروع (شامل کلید؛ فقط سرور)
  "snapshotJson"      jsonb NOT NULL,
  -- ترتیب/نقشهٔ نمایش برای همین تلاش (گزینه‌های تصادفی‌شده، اهداف جورکردن)
  "renderOptionsJson" jsonb,

  "answerJson"        jsonb,
  "answerUpdatedAt"   timestamptz,

  "autoScore"         numeric(6,2),
  "manualScore"       numeric(6,2),
  "finalScore"        numeric(6,2),
  -- UNGRADED | AUTO_GRADED | MANUAL_GRADED | FLAGGED
  "gradingStatus"     varchar(20) NOT NULL DEFAULT 'UNGRADED',
  "graderUserId"      integer REFERENCES "users"("id"),
  "graderComment"     text,

  "isFlaggedByStudent" smallint NOT NULL DEFAULT 0,
  "timeSpentMs"       integer NOT NULL DEFAULT 0,

  CONSTRAINT "chk_oeaq_score" CHECK ("score" >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_oeaq_order"
  ON "online_exam_attempt_questions" ("attemptId", "order");
CREATE INDEX IF NOT EXISTS "idx_oeaq_attempt"
  ON "online_exam_attempt_questions" ("attemptId");
CREATE INDEX IF NOT EXISTS "idx_oeaq_exam_question"
  ON "online_exam_attempt_questions" ("examQuestionId");

CREATE TABLE IF NOT EXISTS "online_exam_events" (
  "id"          bigserial PRIMARY KEY,
  "attemptId"   integer NOT NULL REFERENCES "online_exam_attempts"("id") ON DELETE CASCADE,
  "at"          timestamptz NOT NULL DEFAULT now(),
  -- JOIN | HEARTBEAT | TAB_BLUR | TAB_FOCUS | COPY | PASTE | FULLSCREEN_EXIT |
  -- DEVTOOLS_HINT | NETWORK_LOSS | RESUME | SUBMIT | FORCE_SUBMIT | SEB_MISMATCH | PROCTOR_NOTE
  "type"        varchar(40) NOT NULL,
  -- INFO | WARN | HIGH
  "severity"    varchar(10) NOT NULL DEFAULT 'INFO',
  "payloadJson" jsonb,
  "ip"          varchar(64),
  "uaHash"      varchar(64)
);

CREATE INDEX IF NOT EXISTS "idx_oee_attempt_at"
  ON "online_exam_events" ("attemptId", "at" DESC);
CREATE INDEX IF NOT EXISTS "idx_oee_type_at"
  ON "online_exam_events" ("type", "at" DESC);
