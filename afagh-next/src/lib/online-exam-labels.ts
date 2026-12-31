/** برچسب‌های فارسی مشترک بین صفحه‌ها و کلاینت — بدون وابستگی. */
import type { ReviewMatrix } from '@/lib/online-exam-types';

/** پیش‌فرض ماتریس بازخورد برای آزمون تازه: پیش از بسته‌شدن نمره/کلید فاش نشود. */
export const DEFAULT_REVIEW_MATRIX: ReviewMatrix = {
  during: [],
  immediate: ['OWN_ANSWER', 'FEEDBACK'],
  open: ['OWN_ANSWER', 'FEEDBACK'],
  closed: ['MARKS', 'CORRECTNESS', 'CORRECT_ANSWER', 'OWN_ANSWER', 'FEEDBACK', 'GENERAL_FEEDBACK', 'OVERALL_FEEDBACK'],
};

export const EXAM_TYPE_LABELS: Record<string, string> = {
  QUIZ: 'کوییز',
  MIDTERM: 'میان‌ترم',
  FINAL: 'پایان‌ترم',
  MAKEUP: 'جبرانی',
  PLACEMENT: 'تعیین سطح',
  PRACTICE: 'تمرینی',
  COMPREHENSIVE: 'جامع',
  SKILLS: 'مهارتی',
};

export const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'پیش‌نویس',
  PENDING_APPROVAL: 'در انتظار تأیید',
  PUBLISHED: 'منتشرشده',
  RUNNING: 'در حال اجرا',
  CLOSED: 'بسته‌شده',
  ARCHIVED: 'بایگانی',
};

export const DELIVERY_LABELS: Record<string, string> = {
  SCHEDULED: 'هم‌زمان (زمان ثابت)',
  WINDOWED: 'پنجره‌ای (شروع آزاد)',
  SELF_PACED: 'آزاد (تمرینی)',
  TAKE_HOME: 'خانه‌بر',
};

export const STRUCTURE_LABELS: Record<string, string> = {
  LINEAR: 'خطی',
  SHUFFLED: 'تصادفی',
  POOLED: 'انتخاب تصادفی سؤال',
  SECTIONED: 'بخش‌دار',
  MULTI_FORM: 'چندفرمی',
};

export const BEHAVIOUR_LABELS: Record<string, string> = {
  DEFERRED: 'بازخورد در پایان',
  IMMEDIATE: 'بازخورد فوری هر سؤال',
  ADAPTIVE: 'تطبیقی با جریمه',
  ADAPTIVE_NOPENALTY: 'تطبیقی بدون جریمه',
  INTERACTIVE: 'تعاملی چندتلاشی',
  CBM: 'نمره‌دهی بر پایهٔ قطعیت',
  MANUAL: 'فقط تشریحی',
};

export const GRADING_METHOD_LABELS: Record<string, string> = {
  HIGHEST: 'بالاترین تلاش',
  AVERAGE: 'میانگین تلاش‌ها',
  FIRST: 'اولین تلاش',
  LAST: 'آخرین تلاش',
};

export const LOCKDOWN_LABELS: Record<string, string> = {
  NONE: 'بدون نظارت',
  BASIC: 'پایه (لاگ + بلاک کپی)',
  STRICT: 'سخت (SEB + وب‌کم)',
};

export const RESULT_POLICY_LABELS: Record<string, string> = {
  IMMEDIATE: 'فوری',
  AFTER_SUBMIT: 'پس از ارسال',
  AFTER_CLOSE: 'پس از بسته‌شدن',
  AFTER_PUBLISH: 'پس از تأیید استاد',
  NEVER: 'هرگز (فقط کارنامه)',
};

export const REVIEW_POLICY_LABELS: Record<string, string> = {
  NONE: 'بدون بازبینی',
  SCORE_ONLY: 'فقط نمره',
  FULL: 'کامل (سؤال و پاسخ)',
};

export const GRADE_COMPONENT_LABELS: Record<string, string> = {
  NONE: 'بدون اتصال',
  MIDTERM: 'میان‌ترم',
  FINAL: 'پایان‌ترم',
  HOMEWORK: 'تکالیف',
  PRACTICAL: 'عملی',
  PARTICIPATION: 'حضور و فعالیت',
};

export const REVIEW_PHASE_LABELS: Record<string, string> = {
  during: 'در حین آزمون',
  immediate: 'بلافاصله پس از ارسال',
  open: 'تا باز بودن آزمون',
  closed: 'پس از بسته‌شدن',
};

export const REVIEW_ITEM_LABELS: Record<string, string> = {
  MARKS: 'نمره',
  CORRECTNESS: 'درستی',
  CORRECT_ANSWER: 'پاسخ صحیح',
  OWN_ANSWER: 'پاسخ خود',
  FEEDBACK: 'بازخورد سؤال',
  GENERAL_FEEDBACK: 'بازخورد کل',
  OVERALL_FEEDBACK: 'بازخورد کلی',
};

export const REVIEW_ITEMS = Object.keys(REVIEW_ITEM_LABELS);
export const REVIEW_PHASES = Object.keys(REVIEW_PHASE_LABELS);

export const QUESTION_TYPE_LABELS: Record<string, string> = {
  MCQ_SINGLE: 'چندگزینه‌ای تک‌پاسخ',
  MCQ_MULTI: 'چندگزینه‌ای چندپاسخ',
  TRUE_FALSE: 'درست / غلط',
  SHORT_ANSWER: 'پاسخ کوتاه',
  NUMERICAL: 'عددی',
  MATCHING: 'جورکردن',
  ORDERING: 'مرتب‌سازی',
  ESSAY: 'تشریحی',
  DESCRIPTION: 'توضیح',
  CALCULATED: 'محاسباتی',
  CALC_MULTI: 'محاسباتی چندپاسخ',
  CALC_SIMPLE: 'محاسباتی ساده',
  DD_TEXT: 'کشیدن در متن',
  DD_MARKERS: 'نشانه‌گذاری تصویر',
  DD_IMAGE: 'کشیدن روی تصویر',
  CLOZE: 'جای خالی (Cloze)',
  RANDOM_MATCHING: 'جورکردن تصادفی',
  SELECT_MISSING: 'انتخاب کلمهٔ جاافتاده',
  CODE: 'کد نویسی',
  FORMULA: 'فرمول ریاضی',
};
