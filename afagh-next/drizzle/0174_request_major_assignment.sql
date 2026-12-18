-- 0174: Add major/field assignment capability to student_requests
-- Allows admins to assign requests to specific major/degree/field/group/academic_status

ALTER TABLE "student_requests"
  ADD COLUMN IF NOT EXISTS "targetMajorId" integer REFERENCES "majors"("id"),
  ADD COLUMN IF NOT EXISTS "targetDegreeLevel" varchar(50),
  ADD COLUMN IF NOT EXISTS "targetField" varchar(100),
  ADD COLUMN IF NOT EXISTS "targetGroup" varchar(100),
  ADD COLUMN IF NOT EXISTS "targetAcademicStatus" varchar(50);

CREATE INDEX IF NOT EXISTS "idx_student_requests_target_major"
  ON "student_requests"("targetMajorId");

-- Add comment for documentation
COMMENT ON COLUMN "student_requests"."targetMajorId" IS 'Target major/field assignment for this request (e.g., thesis vs non-thesis program)';
COMMENT ON COLUMN "student_requests"."targetDegreeLevel" IS 'Target degree level (BS, MS, PhD, etc.)';
COMMENT ON COLUMN "student_requests"."targetField" IS 'Target field of study (e.g., computer_science, electrical_engineering)';
COMMENT ON COLUMN "student_requests"."targetGroup" IS 'Target group (e.g., group1, group2)';
COMMENT ON COLUMN "student_requests"."targetAcademicStatus" IS 'Target academic status (e.g., active, graduated, suspended)';