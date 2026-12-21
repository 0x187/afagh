# تصمیم‌های پیشنهادی بررسی ایندکس‌ها — ۲۱ دسامبر ۲۰۲۶

> **فقط پیشنهاد بررسی.** هیچ ایندکسی حذف یا بازسازی نشده است. حذف نهایی نیازمند تأیید جداگانه و اجرای `DROP INDEX CONCURRENTLY` خارج از تراکنش است.
> گزارش خام: [`db-index-review-2026-12-21.md`](./db-index-review-2026-12-21.md)

## خلاصه

- کاندیدهای بی‌استفاده: **۱۰۰** (سقف گزارش)؛ هیچ‌کدام constraint-backed نیستند چون فیلتر اولیه ایندکس‌های یکتا/اصلی/حذفی را کنار گذاشته است.
- جفت‌های دقیقاً تکراری: **۸**
- bloat تخمینی ≥ ۲۵٪: **۰**
- `stats_reset` تهی است؛ یعنی reset ثبت‌شده‌ای برای آماره‌ها وجود ندارد و `idx_scan=0` صرفاً ناشی از یک reset اخیر نیست.

## ۱) حذف با اولویت بالا — تکراری‌های غیرقیددار

این‌ها ایندکس‌های غیرضروری‌اند که دقیقاً همان ستون‌ها/ترتیب ایندکس دیگری را تکرار می‌کنند:

| جدول | ایندکس پیشنهادی برای حذف | ایندکس باقی‌مانده | دلیل |
|---|---|---|---|
| `enrollments` | `idx_enr_offering_pg` (۸٫۴MB، `idx_scan=0`) | `idx_enr_offering` (`idx_scan=164`) | تکرار دقیق؛ نسخهٔ `_pg` هیچ اسکنی ندارد. |
| `sessions` | `idx_sessions_user_pg` | `sessions_userId_idx` | تکرار دقیق؛ `sessions_userId_idx` در اسکیمای Drizzle تعریف شده است. |
| `applicant_submissions` | `idx_applicant_submissions_tracking` | `applicant_submissions_trackingCode_key` | تکرار ایندکس یکتای constraint؛ ایندکس دوم اضافی است. |
| `question_bank_options` | `idx_qbo_question` | `question_bank_options_questionId_order_key` | تکرار ایندکس یکتای constraint. |
| `online_exam_sections` | `idx_oe_sections_exam` | `online_exam_sections_examId_order_key` | تکرار ایندکس یکتای constraint؛ یک اسکن جزئی داشته ولی constraint همان دسترسی را پوشش می‌دهد. |
| `thesis_progress` | `idx_thesis_progress_audit` | `uq_thesis_progress_audit` | تکرار ایندکس یکتای constraint. |
| `tuition_coefficients` | `idx_tuition_coeff_fin_term` | `uq_tuition_coeff_fin_term` | تکرار ایندکس یکتای constraint. |

جمع فضای تقریبی قابل آزادسازی: **حدود ۸٫۶ مگابایت** (عمدتاً `idx_enr_offering_pg`). ارزش اصلی این حذف‌ها کاهش سربار نوشتن و سادگی نگهداری است، نه صرفه‌جویی دیسک.

## ۲) مورد ویژه — دو constraint روی یک ستون

- `system_settings_pkey` و `system_settings_key_unique` هر دو یکتای `key` هستند؛ یکی PK و دیگری constraint یکتا.
- **حذف ایندکس به‌تنهایی درست نیست**؛ باید یکی از constraintها (احتمالاً `system_settings_key_unique`) با تصمیم محصول/مهاجرت حذف شود. فعلاً نگه داشته شود.

## ۳) کاندیدهای بزرگ نیازمند مشاهده — فعلاً حذف نشوند

| جدول | ایندکس‌ها | دلیل احتیاط |
|---|---|---|
| `legacy_grades` | `idx_legacy_grades_student` (~۵۳MB) | جدول میراثی بزرگ (~۳۸۵MB)؛ ممکن است فقط در import/گزارش‌های دوره‌ای استفاده شود. |
| `student_ledger` | `idx_student_ledger_ref_type` (۲۳MB)، `idx_ledger_uni_id` (۱۴MB)، `idx_student_ledger_receipt_no` (۱۰MB)، `idx_student_ledger_fin_term` (۶٫۵MB)، `idx_student_ledger_deposit_type` (۶٫۲MB)، `idx_ledger_uni_type` (۵٫۱MB) | جدول مالی پرتراکنش؛ `idx_scan=0` ممکن است به‌معنای نبود گزارش‌های اخیر باشد، نه بی‌نیازی. |
| `users` | `idx_users_nc_blind` (۵٫۴MB) | مسیر هویتی/جستجوی امن؛ نباید بدون بررسی کد حذف شود. |
| `students` | `students_entryYear_idx`، `students_status_idx`، `idx_students_personId` | گزارش‌ها و فیلترهای مدیریتی ممکن است فصلی باشند. |
| `tuition_term_tariff` | `idx_tuition_term_tariff_lookup` (۲٫۴MB) | مسیر محاسبهٔ شهریه؛ حذف بدون تست workload خطرناک است. |
| `enrollments` | `idx_enr_pending_grade` (۶۴۸KB) | ایندکس partial برای نمرات در انتظار؛ کوچک است و ارزش نگهداری دارد. |

## ۴) ایندکس‌های کوچک روی جدول‌های خالی/کم‌حجم

بسیاری از کاندیدهای باقی‌مانده روی جدول‌های `online_exam_*`، `notifications`، `saved_reports` و مانند آن‌ها هستند و اندازهٔ اکثرشان زیر ۱MB است. حذف آن‌ها سود عملیاتی ناچیزی دارد و ممکن است برای جریان‌های آزمون آنلاین یا گزارش‌های آینده لازم شوند؛ **در این دور حذف نشوند**.

## ۵) bloat و بازسازی

هیچ ایندکس بزرگی با bloat تخمینی ≥ ۲۵٪ یافت نشد. بنابراین **در حال حاضر کاندید `REINDEX` نداریم**. این تخمین غربالگری است؛ برای تصمیم قطعی در آینده باید با `pgstattuple` یا پایش دوره‌ای تأیید شود.

## ۶) پیشنهاد اجرایی

1. ابتدا ۷ ایندکس تکراری غیرقیددار بخش ۱ را با تأیید مالک سیستم و در پنجرهٔ کم‌ترافیک حذف کنیم (هر کدام با `DROP INDEX CONCURRENTLY`).
2. `system_settings_key_unique` را جداگانه با تصمیم محصول/مهاجرت بررسی کنیم.
3. برای `legacy_grades` و `student_ledger` یک دورهٔ مشاهدهٔ ۲–۴ هفته‌ای با پایش `idx_scan` و `pg_stat_statements` تعیین کنیم.
4. هیچ حذف خودکاری انجام نشود؛ هر حذف باید در گزارش تغییرات و ممیزی ثبت شود.

---

## ۷) اجرای نهایی — ۲۱ دسامبر ۲۰۲۶

- پیش از تغییر، پشتیبان تازه گرفته و اعتبارسنجی شد: `afagh-2026-12-21T09-28-52.dump` (۶۲٫۹۲MB، sha256 تأییدشده).
- هفت ایندکس تکراری غیرقیددار با `DROP INDEX CONCURRENTLY` حذف شدند:
  `idx_enr_offering_pg`، `idx_sessions_user_pg`، `idx_applicant_submissions_tracking`، `idx_qbo_question`، `idx_oe_sections_exam`، `idx_thesis_progress_audit`، `idx_tuition_coeff_fin_term`.
- راستی‌آزمایی پس از حذف: هیچ‌کدام از هفت ایندکس باقی نمانده‌اند؛ `invalid_indexes = 0`؛ هر پنج constraint یکتای مرتبط سالم‌اند.
- برای جلوگیری از بازگشت ایندکس‌ها، تعریف‌های تکراری از `src/db/schema.ts` و `src/db/pg-hardening.sql` حذف شدند و مهاجرت `0183_drop_duplicate_indexes` ثبت شد.
- هیچ ایندکس دیگری حذف یا بازسازی نشد.
