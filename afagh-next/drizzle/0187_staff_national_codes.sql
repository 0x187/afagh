-- Cutover: نگاشت کد پرسنلی ↔ کد ملی کارکنان از کد به دیتابیس منتقل می‌شود.
-- پیش از این این دادهٔ شخصی در backend-go/internal/authn/staffncmap_gen.go
-- داخل ریپو بود. جدول خالی ساخته می‌شود؛ داده فقط از مسیر import مدیر
-- (POST /api/v2/admin/staff-national-codes/import) یا فایل خارج از ریپو
-- وارد می‌شود و هرگز در مهاجرت/سید commit نمی‌شود.
CREATE TABLE IF NOT EXISTS "staff_national_codes" (
	"staffCode" varchar(64) PRIMARY KEY,
	"nationalCode" varchar(10) NOT NULL,
	"source" varchar(64) NOT NULL DEFAULT 'import',
	"updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "staff_national_codes_national_code_idx"
	ON "staff_national_codes" ("nationalCode");
