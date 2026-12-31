-- â•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گ
-- 0144 â€” ظ¾ط§غŒط§ظ†â€Œظ†ط§ظ…ظ‡: ط³ظ‡ظ…غŒظ‡ظ” ط±ط§ظ‡ظ†ظ…ط§غŒغŒطŒ ط­ظˆط²ظ‡ظ” ظ¾عکظˆظ‡ط´غŒطŒ ط¯ط±ط®ظˆط§ط³طھ/ط±ط²ط±ظˆ ظˆ ط§ط¹ط¶ط§
--
-- ط§طµظˆظ„:
--   â€¢ ط§ظپط²ط§غŒط´غŒ ظˆ idempotentط› ظ‡غŒع† ط³طھظˆظ†/ط¬ط¯ظˆظ„ ظ…ظˆط¬ظˆط¯غŒ ط­ط°ظپ غŒط§ طھط؛غŒغŒط± ظ†ظˆط¹ ظ†ظ…غŒâ€Œط´ظˆط¯.
--   â€¢ `majorId` ط¯ط± ط³ظ‡ظ…غŒظ‡ NOT NULL ط§ط³طھ طھط§ غŒع©طھط§غŒغŒ ع†ظ‡ط§ط±طھط§غŒغŒ ط¯ط± PostgreSQL
--     ط¨ط¯ظˆظ† NULLS NOT DISTINCT ط¯ط±ط³طھ ع©ط§ط± ع©ظ†ط¯.
--   â€¢ ط´ظ…ط§ط±ظ†ط¯ظ‡â€Œظ‡ط§غŒ reservedCount/confirmedCount/legacyConfirmedCount ط¯ط± ظ‡ظ…ط§ظ†
--     طھط±ط§ع©ظ†ط´ ط±ط²ط±ظˆ ط¨ط§ SELECT ... FOR UPDATE ط¨ظ‡â€Œط±ظˆط² ظ…غŒâ€Œط´ظˆظ†ط¯ (ظ„ط§غŒظ‡ظ” engine).
--   â€¢ RLS ظپط¹ط§ظ„ ظ…غŒâ€Œط´ظˆط¯ طھط§ hardening.mjs ط¨ط±ط§غŒ ط¬ط¯ط§ظˆظ„ ط¯ط§ط±ط§غŒ studentId/staffId
--     ط®ط·ط§ ظ†ط¯ظ‡ط¯ط› ط®ظˆط§ظ†ط¯ظ†â€Œظ‡ط§غŒ ط§ظ¾ ط§ط² ط§طھطµط§ظ„ ظ…ط§ظ„ع© ط¨ط§ ظپغŒظ„طھط± طµط±غŒط­ ط§ظ†ط¬ط§ظ… ظ…غŒâ€Œط´ظˆط¯.
-- â•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گâ•گ

CREATE TABLE IF NOT EXISTS "thesis_supervisor_quotas" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "academicYear" integer NOT NULL,
  "majorId" integer NOT NULL REFERENCES "majors"("id"),
  "supervisorStaffId" integer NOT NULL REFERENCES "staff"("id"),
  "proposedCapacity" integer NOT NULL DEFAULT 0,
  "approvedCapacity" integer,
  "reservedCount" integer NOT NULL DEFAULT 0,
  "confirmedCount" integer NOT NULL DEFAULT 0,
  "legacyConfirmedCount" integer NOT NULL DEFAULT 0,
  "status" varchar(30) NOT NULL DEFAULT 'DRAFT',
  "isLegacy" integer NOT NULL DEFAULT 0,
  "proposedByUserId" integer REFERENCES "users"("id"),
  "proposedAt" timestamp,
  "reviewedByUserId" integer REFERENCES "users"("id"),
  "reviewedAt" timestamp,
  "reviewNote" text,
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now(),
  CONSTRAINT "thesis_quota_capacity_nonnegative"
    CHECK ("proposedCapacity" >= 0 AND "reservedCount" >= 0 AND "confirmedCount" >= 0 AND "legacyConfirmedCount" >= 0),
  CONSTRAINT "thesis_quota_approved_nonnegative"
    CHECK ("approvedCapacity" IS NULL OR "approvedCapacity" >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_thesis_quota_scope"
  ON "thesis_supervisor_quotas" ("universityId", "academicYear", "majorId", "supervisorStaffId");

CREATE INDEX IF NOT EXISTS "idx_thesis_quota_supervisor"
  ON "thesis_supervisor_quotas" ("supervisorStaffId", "academicYear", "status");

CREATE INDEX IF NOT EXISTS "idx_thesis_quota_major"
  ON "thesis_supervisor_quotas" ("universityId", "academicYear", "majorId", "status");

CREATE TABLE IF NOT EXISTS "thesis_supervisor_research_areas" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "quotaId" integer REFERENCES "thesis_supervisor_quotas"("id") ON DELETE CASCADE,
  "supervisorStaffId" integer NOT NULL REFERENCES "staff"("id"),
  "academicYear" integer NOT NULL,
  "majorId" integer NOT NULL REFERENCES "majors"("id"),
  "title" varchar(200) NOT NULL,
  "description" text,
  "keywords" text,
  "isActive" integer NOT NULL DEFAULT 1,
  "sortOrder" integer NOT NULL DEFAULT 0,
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_thesis_area_supervisor"
  ON "thesis_supervisor_research_areas" ("supervisorStaffId", "academicYear", "isActive");

CREATE INDEX IF NOT EXISTS "idx_thesis_area_quota"
  ON "thesis_supervisor_research_areas" ("quotaId", "sortOrder");

CREATE TABLE IF NOT EXISTS "thesis_supervision_requests" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "studentId" integer NOT NULL REFERENCES "students"("id"),
  "thesisProgressId" integer REFERENCES "thesis_progress"("id") ON DELETE SET NULL,
  "quotaId" integer NOT NULL REFERENCES "thesis_supervisor_quotas"("id"),
  "academicYear" integer NOT NULL,
  "termId" integer REFERENCES "academic_terms"("id"),
  "majorId" integer NOT NULL REFERENCES "majors"("id"),
  "requestedSupervisorStaffId" integer NOT NULL REFERENCES "staff"("id"),
  "requestedResearchAreaId" integer REFERENCES "thesis_supervisor_research_areas"("id") ON DELETE SET NULL,
  "titleFa" varchar(300),
  "titleEn" varchar(300),
  "abstractText" text,
  "keywords" text,
  "status" varchar(30) NOT NULL DEFAULT 'SUBMITTED',
  "supervisorDecisionByUserId" integer REFERENCES "users"("id"),
  "supervisorDecisionAt" timestamp,
  "supervisorDecisionNote" text,
  "reviewedByUserId" integer REFERENCES "users"("id"),
  "reviewedAt" timestamp,
  "reviewNote" text,
  "supersedesRequestId" integer REFERENCES "thesis_supervision_requests"("id") ON DELETE SET NULL,
  "eligibilitySnapshotJson" jsonb,
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_thesis_request_student"
  ON "thesis_supervision_requests" ("studentId", "status");

CREATE INDEX IF NOT EXISTS "idx_thesis_request_supervisor"
  ON "thesis_supervision_requests" ("requestedSupervisorStaffId", "status");

CREATE INDEX IF NOT EXISTS "idx_thesis_request_quota"
  ON "thesis_supervision_requests" ("quotaId", "status");

-- ظ‡ط± ط¯ط§ظ†ط´ط¬ظˆ ط¯ط± ظ‡ط± ط³ط§ظ„ طھط­طµغŒظ„غŒ ظپظ‚ط· غŒع© ط¯ط±ط®ظˆط§ط³طھ ظپط¹ط§ظ„ ط¯ط§ط±ط¯ط› ظ¾ط³ ط§ط² ط±ط¯/ظ„ط؛ظˆ/ط§ظ†ظ‚ط¶ط§
-- ظ…غŒâ€Œطھظˆط§ظ†ط¯ ط¯ط±ط®ظˆط§ط³طھ ط¬ط¯غŒط¯ ط«ط¨طھ ع©ظ†ط¯.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_thesis_request_active_student"
  ON "thesis_supervision_requests" ("studentId", "academicYear")
  WHERE "status" IN ('SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED');

CREATE TABLE IF NOT EXISTS "thesis_supervision_members" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "thesisProgressId" integer NOT NULL REFERENCES "thesis_progress"("id") ON DELETE CASCADE,
  "requestId" integer REFERENCES "thesis_supervision_requests"("id") ON DELETE SET NULL,
  "staffId" integer NOT NULL REFERENCES "staff"("id"),
  "role" varchar(30) NOT NULL,
  "contributionPercent" numeric(5,2) NOT NULL DEFAULT '100',
  "isActive" integer NOT NULL DEFAULT 1,
  "createdAt" timestamp DEFAULT now(),
  CONSTRAINT "thesis_member_percent_range" CHECK ("contributionPercent" >= 0 AND "contributionPercent" <= 100)
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_thesis_member_role"
  ON "thesis_supervision_members" ("thesisProgressId", "staffId", "role");

CREATE INDEX IF NOT EXISTS "idx_thesis_member_staff"
  ON "thesis_supervision_members" ("staffId", "isActive");

CREATE TABLE IF NOT EXISTS "thesis_supervision_request_events" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "requestId" integer NOT NULL REFERENCES "thesis_supervision_requests"("id") ON DELETE CASCADE,
  "fromStatus" varchar(30),
  "toStatus" varchar(30) NOT NULL,
  "actorUserId" integer REFERENCES "users"("id"),
  "note" text,
  "createdAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_thesis_request_event_request"
  ON "thesis_supervision_request_events" ("requestId", "createdAt");

CREATE TABLE IF NOT EXISTS "thesis_quota_events" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "quotaId" integer NOT NULL REFERENCES "thesis_supervisor_quotas"("id") ON DELETE CASCADE,
  "fromStatus" varchar(30),
  "toStatus" varchar(30) NOT NULL,
  "actorUserId" integer REFERENCES "users"("id"),
  "note" text,
  "createdAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_thesis_quota_event_quota"
  ON "thesis_quota_events" ("quotaId", "createdAt");

-- â”€â”€ RLS (deny-all ط¨ط±ط§غŒ ظ†ظ‚ط´ ط§ظ¾ط› ط®ظˆط§ظ†ط¯ظ†â€Œظ‡ط§غŒ ط¯ط§ظ…ظ†ظ‡ ط§ط² ط§طھطµط§ظ„ ظ…ط§ظ„ع© ط§ظ†ط¬ط§ظ… ظ…غŒâ€Œط´ظˆط¯) â”€â”€
ALTER TABLE "thesis_supervisor_quotas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "thesis_supervisor_research_areas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "thesis_supervision_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "thesis_supervision_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "thesis_supervision_request_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "thesis_quota_events" ENABLE ROW LEVEL SECURITY;
