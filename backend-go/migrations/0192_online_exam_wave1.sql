-- 0192: موج ۱ حسابرسی آزمون آنلاین
-- ۱) منجمدسازی استخر PER_STUDENT هنگام انتشار (جلوگیری از تغییر آزمون با ویرایش زندهٔ بانک)
-- ۲) ستون seq یکنواخت در سطح DB برای رد نوشتن پاسخ کهنه در رقابت درخواست‌ها

ALTER TABLE "online_exam_pool_rules" ADD COLUMN IF NOT EXISTS "frozenPoolJson" jsonb;
ALTER TABLE "online_exam_attempt_questions" ADD COLUMN IF NOT EXISTS "answerSeq" integer DEFAULT 0 NOT NULL;
