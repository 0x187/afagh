-- هدف‌گیری ارائه بر پایهٔ «نیمسال ورود» (مهر/بهمن/تابستان) نه فقط سال.
-- تا پیش از این `entryYearStart/entryYearEnd` فقط سال را می‌گرفتند، در حالی که
-- ورودی در سیستم با (سال + نیمسال) شناخته می‌شود — همان کلیدی که
-- curriculum-resolution برای انتخاب چارت دانشجو استفاده می‌کند
-- (students.entryYear + students.entryTerm و curriculum_versions.entryTermId).
-- NULL در هر ستون یعنی «بدون محدودیت»؛ در سمت شروع پیش‌فرض ۱ (مهر) و در سمت
-- پایان پیش‌فرض ۳ (تابستان) در نظر گرفته می‌شود تا ردیف‌های قدیمی که فقط سال
-- دارند رفتار قبلی خود را حفظ کنند.
ALTER TABLE "course_offerings" ADD COLUMN IF NOT EXISTS "entryTermStart" integer;
ALTER TABLE "course_offerings" ADD COLUMN IF NOT EXISTS "entryTermEnd" integer;
