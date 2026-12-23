-- P1-E3 گزارش UX موبایل: مرکز اعلان با ترجیح کاربر.
-- ترجیحِ دریافت اعلان رویدادهای آزمون (ثبت، اعلام نمره) برای هر کاربر.
CREATE TABLE IF NOT EXISTS "user_notification_prefs" (
	"id" serial PRIMARY KEY,
	"userId" integer NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
	"examEvents" integer NOT NULL DEFAULT 1,
	"updatedAt" timestamp DEFAULT now()
);
