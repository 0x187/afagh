-- ═══════════════════════════════════════════════════════════════════════════
-- 0163 — ماژول آزمون آنلاین (۳/۳): نظارت سخت (SEB، وب‌کم، گزارش تخلف)
--
-- چرا این مهاجرت در فاز ۵ آمده و نه فاز ۶: قفل مرورگر و وب‌کم بدون «مدرک»
-- بی‌معنی‌اند. هر رخداد یکپارچگی در `online_exam_events` می‌ماند (append-only)،
-- اما گزارش/بررسی مراقب و تصاویر وب‌کم چرخهٔ عمر جدا دارند:
--   · incident چرخهٔ «باز → بررسی → بسته» دارد و باید قابل ویرایش باشد،
--     پس در جدول رخداد فقط-افزودنی نمی‌گنجد.
--   · snapshot وب‌کم پس از ۳۰ روز باید حذف شود؛ حذفِ ردیفِ append-only
--     «زنجیرهٔ ممیزی» را می‌شکند. پس ردیف جدا با `expiresAt`/`deletedAt`
--     نگه می‌داریم و شیء MinIO را حذف می‌کنیم (ردیف به‌عنوان شاهد حذف می‌ماند).
--
-- تصمیم‌های تازه‌ای که در سند پلن (§۴) به‌عنوان اصلاح ثبت شده‌اند:
--   ۱) جدول سیزدهم `online_exam_webcam_shots` (خارج از ۱۲ جدول اصلی، فقط برای
--      چرخهٔ عمر مدرک وب‌کم).
--   ۲) کلیدهای SEB در DB فقط «هش» می‌مانند؛ متن کلید از
--      `AFAGH_SEB_SECRET` به‌صورت قطعی مشتق می‌شود (بازتولیدپذیر، بدون
--      ذخیرهٔ راز). اگر راز بچرخد، کانفیگ قبلی بی‌اعتبار می‌شود ⇒ باید
--      دوباره دانلود شود (در runbook توضیح داده شده).
--   ۳) گذرواژهٔ خروج SEB «هر تلاش جداگانه» است و متن آن هرگز ذخیره نمی‌شود؛
--      فقط هش SHA-256 در `online_exam_attempts."sebQuitPasswordHash"`.
--      مراقب می‌تواند آن را بازتولید کند و یک‌بار ببیند.
--
-- RLS: این دو جدول هم studentId دارند (از طریق attempt). سیاست‌ها در
-- `src/db/pg-hardening.sql` و در همان زنجیرهٔ استقرار اعمال می‌شوند.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── ۱) ستون‌های نظارتی روی تعریف آزمون ──
ALTER TABLE "online_exam_defs"
  ADD COLUMN IF NOT EXISTS "webcamIntervalSeconds" integer NOT NULL DEFAULT 90;

-- ── ۲) ستون‌های نظارتی روی تلاش ──
-- قفل نظارتی «در لحظهٔ شروع» snapshot می‌شود؛ تغییر تنظیمات آزمون وسط اجرا
-- نباید قرارداد همان دانشجو را عوض کند (همان اصل snapshot سند §۳٫۱).
ALTER TABLE "online_exam_attempts"
  ADD COLUMN IF NOT EXISTS "lockdownLevelAtStart" varchar(20) NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "webcamRequiredAtStart" smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "sebVerifiedAt"      timestamptz,
  ADD COLUMN IF NOT EXISTS "sebMismatchCount"   integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "sebQuitPasswordHash" varchar(128),
  ADD COLUMN IF NOT EXISTS "webcamConsentAt"    timestamptz,
  ADD COLUMN IF NOT EXISTS "lastWebcamAt"       timestamptz,
  ADD COLUMN IF NOT EXISTS "deviceHash"         varchar(64),
  ADD COLUMN IF NOT EXISTS "extendedMinutes"    integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "voidReason"         text,
  ADD COLUMN IF NOT EXISTS "voidedByUserId"     integer REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "voidedAt"           timestamptz;

CREATE INDEX IF NOT EXISTS "idx_oea_live"
  ON "online_exam_attempts" ("examId", "status", "lastHeartbeatAt" DESC);

-- ── ۳) گزارش/بررسی تخلف (مراقب/آموزش) ──
CREATE TABLE IF NOT EXISTS "online_exam_incidents" (
  "id"                serial PRIMARY KEY,
  "examId"            integer NOT NULL REFERENCES "online_exam_defs"("id") ON DELETE CASCADE,
  "attemptId"         integer NOT NULL REFERENCES "online_exam_attempts"("id") ON DELETE CASCADE,
  -- SEB_MISMATCH | DEVICE_CHANGE | EXTENDED_DISPLAY | WEBCAM_DENIED | TAB_SWITCH |
  -- IDENTITY_DOUBT | MULTI_SESSION | OTHER
  "type"              varchar(40) NOT NULL,
  "description"       text,
  -- لینک مدرک (تصویر وب‌کم/اسکرین‌شات دستی) — presigned یا مسیر داخلی
  "evidenceUrl"       text,
  "reportedByUserId"  integer REFERENCES "users"("id"),
  -- OPEN | REVIEWING | RESOLVED | DISMISSED
  "status"            varchar(20) NOT NULL DEFAULT 'OPEN',
  "resolution"        text,
  "resolvedByUserId"  integer REFERENCES "users"("id"),
  "resolvedAt"        timestamptz,
  "createdAt"         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_oei_exam_status"
  ON "online_exam_incidents" ("examId", "status", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "idx_oei_attempt"
  ON "online_exam_incidents" ("attemptId", "createdAt" DESC);

-- ── ۴) تصاویر وب‌کم (مدرک، با چرخهٔ عمر ۳۰ روزه) ──
CREATE TABLE IF NOT EXISTS "online_exam_webcam_shots" (
  "id"         serial PRIMARY KEY,
  "attemptId"  integer NOT NULL REFERENCES "online_exam_attempts"("id") ON DELETE CASCADE,
  "at"         timestamptz NOT NULL DEFAULT now(),
  -- کلید شیء در MinIO؛ متن تصویر هرگز در DB نمی‌نشیند (سند §۲۴۳۸)
  "objectKey"  varchar(300) NOT NULL,
  "mime"       varchar(40) NOT NULL DEFAULT 'image/jpeg',
  "bytes"      integer NOT NULL DEFAULT 0,
  -- PERIODIC | EVENT | MANUAL
  "trigger"    varchar(20) NOT NULL DEFAULT 'PERIODIC',
  -- مهلت نگهداری (پیش‌فرض ۳۰ روز) — cron پاک‌سازی بر همین می‌چرخد
  "expiresAt"  timestamptz NOT NULL,
  -- زمان حذف شیء؛ ردیف به‌عنوان شاهدِ «حذف انجام شد» می‌ماند
  "deletedAt"  timestamptz
);

CREATE INDEX IF NOT EXISTS "idx_oews_attempt_at"
  ON "online_exam_webcam_shots" ("attemptId", "at" DESC);
CREATE INDEX IF NOT EXISTS "idx_oews_expiry"
  ON "online_exam_webcam_shots" ("expiresAt") WHERE "deletedAt" IS NULL;

-- ── ۵) backfill: تلاش‌های موجود قرارداد نظارتی خودشان را از آزمون بگیرند ──
UPDATE "online_exam_attempts" a
   SET "lockdownLevelAtStart" = d."lockdownLevel",
       "webcamRequiredAtStart" = d."webcamRequired"
  FROM "online_exam_defs" d
 WHERE d."id" = a."examId"
   AND a."lockdownLevelAtStart" = 'NONE'
   AND a."webcamRequiredAtStart" = 0;

-- ── ۶) امتیاز یکپارچگی: پیش‌فرض «پاک» (۱۰۰)، نه «صفر» ──
-- ستون `integrityScore` در ۰۱۶۱ با پیش‌فرض ۰ ساخته شده بود؛ آن ۰ یعنی «هنوز
-- محاسبه نشده»، ولی امتیازِ واقعی از ۱۰۰ شروع می‌شود و هر رخداد از آن کم می‌کند.
-- اگر پیش‌فرض ۰ بماند، هر تلاشِ تازه در داشبورد مراقب «بحرانی» دیده می‌شود.
-- تا پیش از این مهاجرت هیچ‌کدام این ستون را ننوشته بود، پس backfill بی‌خطر است.
ALTER TABLE "online_exam_attempts" ALTER COLUMN "integrityScore" SET DEFAULT 100;
UPDATE "online_exam_attempts" SET "integrityScore" = 100 WHERE "integrityScore" = 0;
