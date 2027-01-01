-- ══════════════════════════════════════════════════════════════════════
-- 0198 — تصمیم ادغام نیمسال ورود ارائه (مهر+بهمن) در course_offerings
--
-- چرا ستون جدا؟ در آپ‌استریم `setOfferingCohortMergeAction` عمداً روی
-- entryYearStart/End نمی‌نوشت، چون آن دو ستون هدف‌گیری ثبت‌نام‌اند و
-- تغییرشان اهلیت انتخاب واحد را عوض می‌کند؛ نتیجه این بود که تصمیم
-- ادغام فقط در state کلاینت می‌ماند و با reload گم می‌شد. این سه ستون
-- تصمیم را ماندگار می‌کنند بدون اینکه به هدف‌گیری دست بزنند:
-- cohortMerged=1 یعنی ارائه برای هر دو نیمسال ورود اعلام شده و
-- cohortMergeFrom/To بازهٔ ورودی دانشجویان ثبت‌نامی هنگام ثبت تصمیم است
-- (فقط برای نمایش/گروه‌بندی تابلو).
-- اجرای مجدد بی‌خطر (IF NOT EXISTS).
-- ═══════════════════════════════════════════════════════════════════════

--> statement-breakpoint
ALTER TABLE "course_offerings" ADD COLUMN IF NOT EXISTS "cohortMerged" integer DEFAULT 0;

--> statement-breakpoint
ALTER TABLE "course_offerings" ADD COLUMN IF NOT EXISTS "cohortMergeFrom" integer;

--> statement-breakpoint
ALTER TABLE "course_offerings" ADD COLUMN IF NOT EXISTS "cohortMergeTo" integer;
