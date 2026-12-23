-- 0151 — «قالب اسناد» سراسری: تعریف قالب برای هر نوع سند رسمی
-- پیش از این، متن/چیدمان اسناد (گواهی اشتغال به تحصیل، گواهی موقت، دانشنامه،
-- ریزنمرات) هیچ‌جا تعریف نمی‌شد و سند در چاپخانه/بیرون ساخته می‌شد. با این
-- جدول، مدیر برای هر نوع سند قالب HTML یا فایل ورد (mail merge) تعریف می‌کند،
-- منبع QR را انتخاب می‌کند و محل QR را با {{qr}} / {%qr} در قالب جابه‌جا می‌کند.
-- نبودِ ردیف = قالب پیش‌فرض کد (بدون وابستگی به دادهٔ اولیه).
CREATE TABLE IF NOT EXISTS "doc_template_defs" (
  "id" serial PRIMARY KEY,
  "code" varchar(40) NOT NULL,
  "title" varchar(150) NOT NULL,
  "templateHtml" text NOT NULL,
  "templateKind" varchar(10) NOT NULL DEFAULT 'HTML',
  "templateDocx" bytea,
  "docxFileName" varchar(200),
  "docxSize" integer,
  "docxUpdatedAt" timestamp,
  "qrSource" varchar(10) NOT NULL DEFAULT 'AUTO',
  "qrUrlTemplate" varchar(500),
  "orientation" varchar(10) NOT NULL DEFAULT 'portrait',
  "paperSize" varchar(10) NOT NULL DEFAULT 'A4',
  "requiresMinistryCode" integer NOT NULL DEFAULT 0,
  "isActive" integer NOT NULL DEFAULT 1,
  "sortOrder" integer NOT NULL DEFAULT 100,
  "universityId" integer REFERENCES "universities"("id"),
  "updatedByUserId" integer,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

-- هر نوع سند در هر دانشگاه فقط یک تعریف؛ ردیف سراسری با universityId تهی
CREATE UNIQUE INDEX IF NOT EXISTS "uq_doc_template_defs_uni_code"
  ON "doc_template_defs" (COALESCE("universityId", 0), "code");

CREATE INDEX IF NOT EXISTS "idx_doc_template_defs_code"
  ON "doc_template_defs" ("code");
