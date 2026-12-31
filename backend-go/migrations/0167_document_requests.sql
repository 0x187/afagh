-- مهاجرت ۰۱۶۷ — درخواست مدرک از دانشجو + بررسی خودکار کیفیت + بایگانی اصلی
-- جریان: ادمین/کارشناس بایگانی سند را درخواست می‌کند → دانشجو بارگذاری می‌کند →
-- کیفیت فایل خودکار سنجیده می‌شود (ابعاد/وضوح/حجم) → کارشناس تأیید/رد می‌کند →
-- با تأیید، سند در بایگانی اصلی (student_documents.verificationStatus = VERIFIED) می‌نشیند.

ALTER TABLE "student_documents" ADD COLUMN IF NOT EXISTS "qualityStatus" varchar(20);
ALTER TABLE "student_documents" ADD COLUMN IF NOT EXISTS "qualityScore" integer;
ALTER TABLE "student_documents" ADD COLUMN IF NOT EXISTS "qualityNotes" text;
ALTER TABLE "student_documents" ADD COLUMN IF NOT EXISTS "requestId" integer;

CREATE TABLE IF NOT EXISTS "document_requests" (
  "id" serial PRIMARY KEY,
  "universityId" integer REFERENCES "universities"("id"),
  "studentUserId" integer NOT NULL REFERENCES "users"("id"),
  "requestedByUserId" integer REFERENCES "users"("id"),
  "categoryId" integer REFERENCES "document_categories"("id"),
  "typeId" integer REFERENCES "document_types"("id"),
  "title" varchar(200) NOT NULL,
  "note" text,
  "dueDate" timestamp,
  "status" varchar(20) NOT NULL DEFAULT 'PENDING',
  "documentId" integer REFERENCES "student_documents"("id"),
  "qualityStatus" varchar(20),
  "qualityScore" integer,
  "qualityNotes" text,
  "expertNote" text,
  "reviewedByUserId" integer REFERENCES "users"("id"),
  "reviewedAt" timestamp,
  "createdAt" timestamp DEFAULT now(),
  "updatedAt" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_document_requests_student" ON "document_requests"("studentUserId", "status");
CREATE INDEX IF NOT EXISTS "idx_document_requests_uni_status" ON "document_requests"("universityId", "status");
CREATE INDEX IF NOT EXISTS "idx_student_documents_request" ON "student_documents"("requestId");

-- ── RLS: دانشجو فقط درخواست‌های خودش را می‌بیند (نوشتن از مسیر مالک/BYPASSRLS) ──
ALTER TABLE "document_requests" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS docreq_self_read ON "document_requests";
CREATE POLICY docreq_self_read ON "document_requests" FOR SELECT TO afagh_app
USING ("studentUserId" = nullif(current_setting('app.user_id', true), '')::int);
