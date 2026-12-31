-- 0196: بازنشستگی جدول خام نگاشت کد پرسنلی ↔ کد ملی (هم‌راستا با آپ‌استریم).
-- نگاشت legacy فقط در فایل سمت سرور (AFAGH_STAFF_NC_MAP_PATH) می‌ماند و
-- گسترش هم‌شخصی از Blind Index دیتابیس است؛ هیچ کد ملی خامی در DB/ریپو نیست.
DROP TABLE IF EXISTS "staff_national_codes";
