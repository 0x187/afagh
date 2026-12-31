-- ═══════════════════════════════════════════════════════════════════════════
-- 0156 — ماژول آزمون آنلاین (۱/۳): هستهٔ تعریف و بانک سؤال
--
-- چرا جدا از exam_sessions/exam_halls: آن جداول «امتحان حضوری/کاغذی» هستند
-- (سالن، صندلی، مراقب، صورتجلسه). آزمون آنلاین چرخهٔ متفاوتی دارد: بانک سؤال،
-- snapshot در انتشار، تلاش (attempt)، پاسخ، رخداد یکپارچگی و تصحیح.
-- تنها نقطهٔ اتصال: offeringId و (اختیاری) physicalSessionId.
--
-- سیاست snapshot: در لحظهٔ انتشار، متن/گزینه‌های سؤال در
-- "online_exam_questions"."snapshotJson" قفل می‌شود تا ویرایش بعدی بانک،
-- آزمون در حال اجرا یا برگهٔ تصحیح‌شده را تغییر ندهد.
--
-- RLS: این مهاجرت ساختار را می‌سازد. سیاست‌های RLS در 0157 (تلاش/رخداد) و
-- 0158 (بانک/تعریف) اضافه می‌شوند؛ تا آن زمان دروازهٔ سخت‌سازی این جداول را
-- نمی‌سنجد. هیچ مسیر عمومی/بدون‌نشست به این جداول دسترسی ندارد.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── ① تعریف آزمون ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "online_exam_defs" (
  "id"                    serial PRIMARY KEY,
  "universityId"          integer REFERENCES "universities"("id"),
  "termId"                integer NOT NULL REFERENCES "academic_terms"("id"),
  "offeringId"            integer NOT NULL REFERENCES "course_offerings"("id"),
  -- آزمون جامع دکتری به ردیف comprehensive_exams وصل می‌شود (اختیاری)
  "comprehensiveExamId"   integer REFERENCES "comprehensive_exams"("id"),

  "title"                 varchar(200) NOT NULL,
  "description"           text,

  -- QUIZ | MIDTERM | FINAL | MAKEUP | PLACEMENT | PRACTICE | COMPREHENSIVE | SKILLS
  "examType"              varchar(20) NOT NULL DEFAULT 'QUIZ',
  -- SCHEDULED | WINDOWED | SELF_PACED | TAKE_HOME
  "deliveryMode"          varchar(20) NOT NULL DEFAULT 'SCHEDULED',
  -- LINEAR | SHUFFLED | POOLED | SECTIONED | MULTI_FORM
  "structureMode"         varchar(20) NOT NULL DEFAULT 'LINEAR',
  -- AUTO | MANUAL | HYBRID
  "gradingMode"           varchar(20) NOT NULL DEFAULT 'AUTO',
  -- DEFERRED | IMMEDIATE | ADAPTIVE | ADAPTIVE_NOPENALTY | INTERACTIVE | CBM | MANUAL
  "questionBehaviour"     varchar(30) NOT NULL DEFAULT 'DEFERRED',
  -- HIGHEST | AVERAGE | FIRST | LAST
  "gradingMethod"         varchar(20) NOT NULL DEFAULT 'HIGHEST',

  "startAt"               timestamptz,
  "endAt"                 timestamptz,
  "durationMinutes"       integer NOT NULL DEFAULT 60,
  -- مهلت تحمل خطای شبکه پس از expiresAt (ثانیه)
  "graceSeconds"          integer NOT NULL DEFAULT 60,
  "attemptsAllowed"       integer NOT NULL DEFAULT 1,
  "passScore"             numeric(5,2),
  "decimalPlaces"         smallint NOT NULL DEFAULT 2,

  "shuffleQuestions"      smallint NOT NULL DEFAULT 0,
  "shuffleOptions"        smallint NOT NULL DEFAULT 0,
  "questionsPerPage"      integer NOT NULL DEFAULT 1,
  "allowBackwardNav"      smallint NOT NULL DEFAULT 1,
  "allowReviewBeforeSubmit" smallint NOT NULL DEFAULT 1,

  -- رمز ورود آزمون (هش) و محدودیت شبکه (خط‌به‌خط CIDR)
  "accessCodeHash"        varchar(128),
  "ipAllowlist"           text,

  "requireProctor"        smallint NOT NULL DEFAULT 0,
  -- NONE | BASIC | STRICT
  "lockdownLevel"         varchar(20) NOT NULL DEFAULT 'NONE',
  -- فقط هش نگهداری می‌شود؛ کلید خام در فایل .seb دانشجو/مراقب است
  "sebConfigKeyHash"      varchar(128),
  "sebExamKeyHash"        varchar(128),
  "sebQuitPasswordHash"   varchar(128),
  "webcamRequired"        smallint NOT NULL DEFAULT 0,

  -- IMMEDIATE | AFTER_SUBMIT | AFTER_CLOSE | AFTER_PUBLISH | NEVER
  "resultPolicy"          varchar(30) NOT NULL DEFAULT 'AFTER_PUBLISH',
  -- NONE | SCORE_ONLY | FULL
  "reviewPolicy"          varchar(30) NOT NULL DEFAULT 'AFTER_CLOSE',
  -- ماتریس بازخورد: { during:[], immediate:[], open:[], closed:[] }
  "reviewMatrix"          jsonb,

  -- NONE | MIDTERM | FINAL | HOMEWORK | PRACTICAL | PARTICIPATION
  "gradeComponent"        varchar(20) NOT NULL DEFAULT 'NONE',
  -- REPORT_ONLY | MANUAL_APPLY | AUTO  (فعلاً فقط REPORT_ONLY)
  "gradeSyncMode"         varchar(20) NOT NULL DEFAULT 'REPORT_ONLY',
  -- گیت اختیاری آموزش پیش از انتشار
  "requireEduApproval"    smallint NOT NULL DEFAULT 0,
  -- تعیین سطح: { "cuts": [{ "minPercent": 80, "level": "B2" }, ...] }
  "levelCuts"             jsonb,

  "settingsJson"          jsonb,
  -- DRAFT | PENDING_APPROVAL | PUBLISHED | RUNNING | CLOSED | ARCHIVED
  "status"                varchar(20) NOT NULL DEFAULT 'DRAFT',
  "publishedAt"           timestamptz,
  "publishedByUserId"     integer REFERENCES "users"("id"),
  "closedAt"              timestamptz,
  "createdByUserId"       integer REFERENCES "users"("id"),
  "createdAt"             timestamptz NOT NULL DEFAULT now(),
  "updatedAt"             timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT "chk_oe_defs_attempts" CHECK ("attemptsAllowed" >= 1),
  CONSTRAINT "chk_oe_defs_duration" CHECK ("durationMinutes" >= 1 AND "durationMinutes" <= 600),
  CONSTRAINT "chk_oe_defs_grace" CHECK ("graceSeconds" >= 0 AND "graceSeconds" <= 600)
);

CREATE INDEX IF NOT EXISTS "idx_oe_defs_term_status" ON "online_exam_defs" ("termId", "status");
CREATE INDEX IF NOT EXISTS "idx_oe_defs_offering" ON "online_exam_defs" ("offeringId");
CREATE INDEX IF NOT EXISTS "idx_oe_defs_window" ON "online_exam_defs" ("startAt", "endAt")
  WHERE "status" IN ('PUBLISHED', 'RUNNING');

-- ── ② بخش‌ها (تایمر مستقل، ترتیب، دستورالعمل) ───────────────────────────────
CREATE TABLE IF NOT EXISTS "online_exam_sections" (
  "id"                serial PRIMARY KEY,
  "examId"            integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "title"             varchar(200) NOT NULL,
  "order"             integer NOT NULL DEFAULT 0,
  "timeLimitMinutes"  integer,
  "instructions"      text,
  "shuffleQuestions"  smallint,
  "questionsPerPage"  integer,
  UNIQUE ("examId", "order"),
  CONSTRAINT "chk_oe_sections_time" CHECK ("timeLimitMinutes" IS NULL OR ("timeLimitMinutes" >= 1 AND "timeLimitMinutes" <= 600))
);

CREATE INDEX IF NOT EXISTS "idx_oe_sections_exam" ON "online_exam_sections" ("examId", "order");

-- ── ③ بانک سؤال ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "question_bank_items" (
  "id"                serial PRIMARY KEY,
  "universityId"      integer REFERENCES "universities"("id"),
  -- NULL = سؤال عمومی (بین دروس همان دانشگاه قابل استفاده)
  "courseId"          integer REFERENCES "courses"("id"),
  "ownerStaffId"      integer REFERENCES "staff"("id"),
  -- نوع، مطابق نگاشت مودل در docs/PLAN-online-exam-module.md §۲٫۴
  "type"              varchar(30) NOT NULL,
  "stem"              text NOT NULL,
  "stemFormat"        varchar(20) NOT NULL DEFAULT 'MARKDOWN',
  "mediaJson"         jsonb,
  "difficulty"        smallint DEFAULT 3,
  "bloomLevel"        varchar(20),
  -- برچسب‌های موضوعی با کاما؛ برای قاعدهٔ استخر تصادفی
  "topicTags"         text,
  "defaultScore"      numeric(6,2) NOT NULL DEFAULT 1,
  "negativeScore"     numeric(6,2) NOT NULL DEFAULT 0,
  -- PROPORTIONAL | PER_CORRECT | ALL_OR_NOTHING
  "partialCreditMode" varchar(30) NOT NULL DEFAULT 'PROPORTIONAL',
  -- کلید پاسخ (JSON). هرگز به کلاینت نمی‌رود؛ serializer امن مسئول است.
  "answerKeyJson"     jsonb,
  "explanation"       text,
  "settingsJson"      jsonb,
  -- DRAFT | APPROVED | RETIRED
  "status"            varchar(20) NOT NULL DEFAULT 'DRAFT',
  "version"           integer NOT NULL DEFAULT 1,
  "usageCount"        integer NOT NULL DEFAULT 0,
  "lastUsedAt"        timestamptz,
  "createdByUserId"   integer REFERENCES "users"("id"),
  "createdAt"         timestamptz NOT NULL DEFAULT now(),
  "updatedAt"         timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT "chk_qbi_difficulty" CHECK ("difficulty" IS NULL OR ("difficulty" >= 1 AND "difficulty" <= 5)),
  CONSTRAINT "chk_qbi_score" CHECK ("defaultScore" >= 0)
);

CREATE INDEX IF NOT EXISTS "idx_qbi_pick" ON "question_bank_items" ("universityId", "courseId", "type", "status");
CREATE INDEX IF NOT EXISTS "idx_qbi_owner" ON "question_bank_items" ("ownerStaffId");
CREATE INDEX IF NOT EXISTS "idx_qbi_course" ON "question_bank_items" ("courseId");

-- ── ④ گزینه‌ها/جفت‌ها/نواحی ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "question_bank_options" (
  "id"          serial PRIMARY KEY,
  "questionId"  integer NOT NULL REFERENCES "question_bank_items"("id") ON DELETE CASCADE,
  "order"       integer NOT NULL DEFAULT 0,
  "label"       varchar(10),
  "body"        text NOT NULL,
  -- برای MCQ/TRUE_FALSE؛ در Matching/Ordering خالی است
  "isCorrect"   smallint NOT NULL DEFAULT 0,
  "scoreShare"  numeric(6,2),
  -- کلید جفت‌شدن در Matching
  "matchKey"    varchar(100),
  "feedback"    text,
  UNIQUE ("questionId", "order")
);

CREATE INDEX IF NOT EXISTS "idx_qbo_question" ON "question_bank_options" ("questionId", "order");

-- ── ⑤ سؤالِ داخل آزمون (snapshot در انتشار) ─────────────────────────────────
CREATE TABLE IF NOT EXISTS "online_exam_questions" (
  "id"            serial PRIMARY KEY,
  "examId"        integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "sectionId"     integer REFERENCES "online_exam_sections"("id") ON DELETE SET NULL,
  -- NULL = سؤال درون‌خطی (فقط در همین آزمون)
  "questionId"    integer REFERENCES "question_bank_items"("id") ON DELETE SET NULL,
  "order"         integer NOT NULL DEFAULT 0,
  "score"         numeric(6,2) NOT NULL DEFAULT 1,
  "isMandatory"   smallint NOT NULL DEFAULT 1,
  -- سؤال‌های هم‌گروه، یک جایگاه استخر را پر می‌کنند (variant)
  "poolGroupId"   varchar(40),
  -- نسخهٔ قفل‌شده: متن/گزینه‌ها/کلید در لحظهٔ انتشار
  "snapshotJson"  jsonb,
  "createdAt"     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT "chk_oeq_score" CHECK ("score" >= 0)
);

CREATE INDEX IF NOT EXISTS "idx_oeq_exam" ON "online_exam_questions" ("examId", "order");
CREATE INDEX IF NOT EXISTS "idx_oeq_section" ON "online_exam_questions" ("sectionId");
CREATE INDEX IF NOT EXISTS "idx_oeq_pool" ON "online_exam_questions" ("examId", "poolGroupId");

-- ── ⑥ قاعدهٔ استخر تصادفی ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "online_exam_pool_rules" (
  "id"             serial PRIMARY KEY,
  "examId"         integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "sectionId"      integer REFERENCES "online_exam_sections"("id") ON DELETE CASCADE,
  "tagFilter"      text,
  "typeFilter"     varchar(60),
  "difficultyMin"  smallint,
  "difficultyMax"  smallint,
  "drawCount"      integer NOT NULL,
  "scoreEach"      numeric(6,2) NOT NULL DEFAULT 1,
  -- FIXED = یک مجموعه برای همه؛ PER_STUDENT = قرعه‌کشی per attempt
  "drawMode"       varchar(20) NOT NULL DEFAULT 'PER_STUDENT',

  CONSTRAINT "chk_oepr_count" CHECK ("drawCount" >= 1),
  CONSTRAINT "chk_oepr_difficulty" CHECK (
    ("difficultyMin" IS NULL OR ("difficultyMin" >= 1 AND "difficultyMin" <= 5)) AND
    ("difficultyMax" IS NULL OR ("difficultyMax" >= 1 AND "difficultyMax" <= 5))
  )
);

CREATE INDEX IF NOT EXISTS "idx_oepr_exam" ON "online_exam_pool_rules" ("examId", "sectionId");
