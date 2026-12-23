/**
 * منطق خالصِ مرز دانشگاه آزمون آنلاین (بدون DB / بدون server-only).
 *
 * چرا جدا از online-exam-access.ts: آن فایل به DB و next/headers وابسته است و
 * تست‌های tsx خالص نمی‌توانند آن را import کنند؛ این تابع در تست واحد هم استفاده می‌شود.
 */

/**
 * تعارضِ قطعیِ دانشگاه دانشجو با دانشگاه آزمون.
 *
 * سیاستِ سازگاری: اگر هر یک از دو طرف NULL باشد (دادهٔ قدیمی/مبهم) تعارض
 * اعلام نمی‌شود؛ فقط وقتی **هر دو** مقدار دارند و متفاوت‌اند رد می‌شود.
 */
export function universityMismatch(
  studentUniversityId: number | null | undefined,
  examUniversityId: number | null | undefined,
): boolean {
  if (studentUniversityId == null || examUniversityId == null) return false;
  return Number(studentUniversityId) !== Number(examUniversityId);
}
