#!/usr/bin/env node
/**
 * نگاشت فیلدهای پروندهٔ دانشجو از هم‌آوا (شمس) به کدینگ/برچسب آفاق.
 *
 * چرا این فایل جدا است: ایمپورت اولیهٔ شمس این ستون‌ها را خالی گذاشته بود و
 * کدهای هم‌آوا با سما/آفاق یکی نیستند. هر سه نگاشت اینجا متمرکز شده تا
 * اسکریپت تکمیل داده و تست نگهبان از یک منبع بخوانند:
 *   • StudyingModes هم‌آوا (StandardCode=1 «غیرانتفاعی»)  → COURSE_TYPE_FA کد 4
 *   • TrainingMethods هم‌آوا (1..5)                      → STUDY_MODE_FA آفاق
 *   • EntranceTypes هم‌آوا (StandardCode 1..14)          → عنوان فارسی «نحوه ورود»
 *     (در students.acceptanceType عنوان ذخیره می‌شود؛ کارنامه همان را نشان می‌دهد)
 */

/** کدِ StandardCode شیوهٔ تحصیل هم‌آوا → کدِ COURSE_TYPE_FA آفاق (studyingMode). */
export const HAMAVA_STUDYING_MODE_TO_COURSE_TYPE = Object.freeze({
  '1': '4', // غیرانتفاعی
});

/**
 * شناسه/کد استاندارد شیوهٔ آموزشی هم‌آوا (TrainingMethods) → کد STUDY_MODE_FA آفاق.
 * کدهای هم‌آوا و سما هم‌شماره نیستند (مثلاً ۲ در هم‌آوا «پژوهش محور» است ولی
 * در سما «آموزشی - تغییر رشته دارای مغایرت»).
 */
export const HAMAVA_TRAINING_METHOD_TO_STUDY_MODE = Object.freeze({
  '1': '1',  // آموزشی
  '2': '11', // پژوهش محور
  '3': '4',  // آموزشی پژوهشی
  '4': '12', // آموزش محور
  '5': '13', // پژوهشی
});

/** کد استاندارد نحوهٔ ورود هم‌آوا → عنوان فارسی نرمال‌شده. */
export const HAMAVA_ENTRANCE_TYPE_TITLES = Object.freeze({
  '1': 'آزمون روزانه',
  '2': 'آزمون شبانه',
  '3': 'صرفاً بر اساس سوابق تحصیلی',
  '4': 'فرزند هیات علمی',
  '5': 'آزمون تحصیلات تکمیلی',
  '6': 'آزمون سراسری',
  '7': 'تکمیل ظرفیت',
  '8': 'انتقالی از',
  '9': 'استعداد درخشان',
  '10': 'ممتاز',
  '11': 'نفر اول دوره قبلی',
  '12': 'آزمون کاردانی به کارشناسی',
  '13': 'آزمون فنی و حرفه‌ای',
  '14': 'تغییر رشته',
});

function codeOf(v) {
  return String(v ?? '').trim();
}

export function hamavaStudyingModeToCourseType(code) {
  return HAMAVA_STUDYING_MODE_TO_COURSE_TYPE[codeOf(code)] ?? null;
}

export function hamavaTrainingMethodToStudyMode(code) {
  return HAMAVA_TRAINING_METHOD_TO_STUDY_MODE[codeOf(code)] ?? null;
}

export function hamavaEntranceTypeTitle(code) {
  return HAMAVA_ENTRANCE_TYPE_TITLES[codeOf(code)] ?? null;
}
