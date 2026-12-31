-- Align evaluation schema with Sama (UEMS evl*) structures for import/traceability.

ALTER TABLE "evaluation_periods"
  ADD COLUMN IF NOT EXISTS "description" text,
  ADD COLUMN IF NOT EXISTS "sourceSystem" varchar(30),
  ADD COLUMN IF NOT EXISTS "sourceProjectId" varchar(50);

ALTER TABLE "evaluation_forms"
  ADD COLUMN IF NOT EXISTS "sourceSystem" varchar(30),
  ADD COLUMN IF NOT EXISTS "sourceFormId" varchar(50),
  ADD COLUMN IF NOT EXISTS "isActive" integer DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "isUniversityForm" integer DEFAULT 0;

CREATE TABLE IF NOT EXISTS "evaluation_question_groups" (
  "id" serial PRIMARY KEY NOT NULL,
  "formId" integer REFERENCES "evaluation_forms"("id"),
  "title" varchar(200) NOT NULL,
  "coefficient" numeric(8,3),
  "sortOrder" integer,
  "isActive" integer DEFAULT 1,
  "universityId" integer REFERENCES "universities"("id"),
  "sourceSystem" varchar(30),
  "sourceGroupId" varchar(50)
);
CREATE INDEX IF NOT EXISTS "idx_eval_qgroup_form" ON "evaluation_question_groups" ("formId");

ALTER TABLE "evaluation_questions"
  ADD COLUMN IF NOT EXISTS "questionGroupId" integer REFERENCES "evaluation_question_groups"("id"),
  ADD COLUMN IF NOT EXISTS "coefficient" numeric(8,3),
  ADD COLUMN IF NOT EXISTS "isActive" integer DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "professorEffect" integer,
  ADD COLUMN IF NOT EXISTS "sourceSystem" varchar(30),
  ADD COLUMN IF NOT EXISTS "sourceQuestionId" varchar(50);

ALTER TABLE "question_options"
  ADD COLUMN IF NOT EXISTS "sortOrder" integer,
  ADD COLUMN IF NOT EXISTS "weight" numeric(8,3),
  ADD COLUMN IF NOT EXISTS "isActive" integer DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "sourceSystem" varchar(30),
  ADD COLUMN IF NOT EXISTS "sourceOptionId" varchar(50);

CREATE TABLE IF NOT EXISTS "evaluation_submissions" (
  "id" serial PRIMARY KEY NOT NULL,
  "periodId" integer REFERENCES "evaluation_periods"("id"),
  "formId" integer REFERENCES "evaluation_forms"("id"),
  "offeringId" integer REFERENCES "course_offerings"("id"),
  "studentId" integer REFERENCES "students"("id"),
  "professorId" integer REFERENCES "staff"("id"),
  "respondentUserId" integer REFERENCES "users"("id"),
  "termId" integer REFERENCES "academic_terms"("id"),
  "isCompleted" integer DEFAULT 1,
  "submittedAt" timestamp,
  "updatedAt" timestamp,
  "editCount" integer DEFAULT 0,
  "comment" text,
  "sourceSystem" varchar(30),
  "sourceSubmissionId" varchar(80),
  "sourceStudentLessonId" varchar(80),
  "universityId" integer REFERENCES "universities"("id")
);
CREATE INDEX IF NOT EXISTS "idx_eval_sub_period_offering" ON "evaluation_submissions" ("periodId", "offeringId");
CREATE INDEX IF NOT EXISTS "idx_eval_sub_prof_term" ON "evaluation_submissions" ("professorId", "termId");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_eval_sub_source" ON "evaluation_submissions" ("sourceSystem", "sourceSubmissionId");

ALTER TABLE "evaluation_responses"
  ADD COLUMN IF NOT EXISTS "submissionId" integer REFERENCES "evaluation_submissions"("id"),
  ADD COLUMN IF NOT EXISTS "sourceSystem" varchar(30),
  ADD COLUMN IF NOT EXISTS "sourceAnswerId" varchar(80);
CREATE INDEX IF NOT EXISTS "idx_eval_resp_submission" ON "evaluation_responses" ("submissionId");

CREATE TABLE IF NOT EXISTS "evaluation_aggregates" (
  "id" serial PRIMARY KEY NOT NULL,
  "periodId" integer REFERENCES "evaluation_periods"("id"),
  "termId" integer REFERENCES "academic_terms"("id"),
  "offeringId" integer REFERENCES "course_offerings"("id"),
  "professorId" integer REFERENCES "staff"("id"),
  "questionId" integer REFERENCES "evaluation_questions"("id"),
  "scope" varchar(40) NOT NULL,
  "avgValue" numeric(10,4),
  "avgValue2" numeric(10,4),
  "countValue" integer,
  "countValue2" integer,
  "sourceSystem" varchar(30),
  "sourceRowId" varchar(80),
  "universityId" integer REFERENCES "universities"("id"),
  "createdAt" timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_eval_agg_period_prof" ON "evaluation_aggregates" ("periodId", "professorId");
CREATE INDEX IF NOT EXISTS "idx_eval_agg_offering" ON "evaluation_aggregates" ("offeringId");
CREATE INDEX IF NOT EXISTS "idx_eval_agg_scope" ON "evaluation_aggregates" ("scope", "termId");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_eval_agg_source" ON "evaluation_aggregates" ("sourceSystem", "scope", "sourceRowId");

-- source-key uniqueness for structure imports (idempotent upserts)
CREATE UNIQUE INDEX IF NOT EXISTS "uq_eval_period_source" ON "evaluation_periods" ("sourceSystem", "sourceProjectId") WHERE "sourceSystem" IS NOT NULL AND "sourceProjectId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_eval_form_source" ON "evaluation_forms" ("sourceSystem", "sourceFormId") WHERE "sourceSystem" IS NOT NULL AND "sourceFormId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_eval_qgroup_source" ON "evaluation_question_groups" ("sourceSystem", "sourceGroupId") WHERE "sourceSystem" IS NOT NULL AND "sourceGroupId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_eval_question_source" ON "evaluation_questions" ("sourceSystem", "sourceQuestionId") WHERE "sourceSystem" IS NOT NULL AND "sourceQuestionId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_eval_option_source_q" ON "question_options" ("sourceSystem", "sourceOptionId", "questionId") WHERE "sourceSystem" IS NOT NULL AND "sourceOptionId" IS NOT NULL;

