-- پیوست‌های درخواست راهنمایی — دانشجو می‌تواند به درخواست خود فایل (مثلاً
-- پیشینهٔ تحقیق) ضمیمه کند؛ استاد در صندوق درخواست‌ها آن‌ها را می‌بیند.
-- خودِ فایل در Object Storage (student_documents) می‌ماند؛ این جدول فقط پیوند است.
CREATE TABLE IF NOT EXISTS "thesis_request_attachments" (
  "id" serial PRIMARY KEY,
  "universityId" integer NOT NULL REFERENCES "universities"("id"),
  "requestId" integer NOT NULL REFERENCES "thesis_supervision_requests"("id") ON DELETE CASCADE,
  "documentId" integer NOT NULL REFERENCES "student_documents"("id") ON DELETE CASCADE,
  "label" varchar(150),
  "createdAt" timestamp DEFAULT now(),
  CONSTRAINT "uq_thesis_req_att" UNIQUE ("requestId", "documentId")
);
CREATE INDEX IF NOT EXISTS "idx_thesis_req_att_request" ON "thesis_request_attachments"("requestId");
CREATE INDEX IF NOT EXISTS "idx_thesis_req_att_doc" ON "thesis_request_attachments"("documentId");
