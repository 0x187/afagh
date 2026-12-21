-- حذف ایندکس‌های تکراری غیرقیددار (فاز ۰/۱ ایمنی ایندکس‌ها)
-- این ایندکس‌ها نسخهٔ تکراریِ ایندکس‌های یکتای constraint یا ایندکس‌های اصلی هستند
-- و هیچ constraintای را پشتیبانی نمی‌کنند. حذف در تولید ابتدا با DROP INDEX CONCURRENTLY
-- انجام شد؛ این مهاجرت برای همگام‌سازی تاریخچه و پایگاه‌داده‌های تازه است.
DROP INDEX IF EXISTS "public"."idx_enr_offering_pg";
DROP INDEX IF EXISTS "public"."idx_sessions_user_pg";
DROP INDEX IF EXISTS "public"."idx_applicant_submissions_tracking";
DROP INDEX IF EXISTS "public"."idx_qbo_question";
DROP INDEX IF EXISTS "public"."idx_oe_sections_exam";
DROP INDEX IF EXISTS "public"."idx_thesis_progress_audit";
DROP INDEX IF EXISTS "public"."idx_tuition_coeff_fin_term";
