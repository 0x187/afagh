/**
 * تبدیل تاریخ میلادی/ایزو به شمسی برای نمایش (با اعداد فارسی).
 * اگر ورودی از قبل شمسی باشد دست‌نخورده برمی‌گردد.
 */
import { toGregorian, toJalaliFromDate } from './calendar';

export function toShamsi(dStr: string | null | undefined): string {
  if (!dStr) return '—';
  const s = String(dStr);
  if (s.startsWith('13') || s.startsWith('14') || s.startsWith('۱۳') || s.startsWith('۱۴')) {
    return s;
  }
  try {
    const d = new Date(s);
    if (isNaN(d.getTime())) return s;
    // ⚠ timeZone اجباری است: بدون آن، خروجی به منطقهٔ زمانی **سرور** وابسته است
    // و بین 00:00 تا 03:30 به وقت تهران، روزِ اشتباه نشان داده میشود.
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'Asia/Tehran',
    }).format(d);
  } catch {
    return s;
  }
}

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * ارقام فارسی/عربی → لاتین. لازم است چون بسیاری از ورودیها (تاریخ واردشده توسط
 * کاربر، مقادیر ذخیرهشده در `attendanceDate` و ...) با ارقام فارسی میآیند و
 * `/\d/` فقط ASCII را میبیند؛ نتیجه `null` یا `NaN` ساکت بود.
 */
export function toLatinDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));
}

/** آیا این برچسب، تاریخ شمسی است؟ (سالِ کمتر از ۱۶۰۰ = شمسی) */
export function looksJalali(s: string): boolean {
  const m = /^(\d{4})[/-]/.exec(toLatinDigits(s.trim()));
  if (!m) return false;
  const y = Number(m[1]);
  return y >= 1300 && y < 1600;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * نرمال‌سازی «تاریخ تقویم امتحان» به شمسی 'YYYY/MM/DD' — مقاوم به هر دو قالب.
 *
 * ⚠ چرا لازم است؟ نوشتنِ تاریخ در `schedules.examDate` یکدست نیست:
 *   • مسیر رزرو شیفت (`writeScheduleRow`) میلادی می‌نویسد،
 *   • ردیف‌های ایمپورت/سید قدیمی و سما شمسی نوشته شده‌اند (`1405-10-28`).
 * پیش‌تر همه میلادی فرض می‌شد و تاریخ‌های شمسی دوباره تبدیل می‌شدند
 * (۱۴۰۵-۱۰-۲۸ → ۷۸۴/۰۸/۰۶). اینجا سالِ کمتر از ۱۶۰۰ = از قبل شمسی.
 *
 * @returns 'YYYY/MM/DD' شمسی، یا null اگر قابل تشخیص نباشد.
 */
export function normalizeExamDate(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    const j = toJalaliFromDate(v);
    return `${j.jy}/${pad2(j.jm)}/${pad2(j.jd)}`;
  }
  // ارقام فارسی/عربی اول نرمال میشوند؛ وگرنه `/\d` آنها را نمیبیند و
  // خروجی `null` میشد و ردیف بیسروصدا در `examCapacityRadar`/`generateSeatAllocations`
  // حذف میشد.
  const s = toLatinDigits(String(v).trim());
  if (!s) return null;
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    // سالِ کمتر از ۱۶۰۰ = تاریخ از قبل شمسی است (۱۴۰۵-۱۰-۲۸)
    if (y < 1600) return `${y}/${pad2(mo)}/${pad2(d)}`;
    const j = toJalaliFromDate(new Date(y, mo - 1, d));
    return `${j.jy}/${pad2(j.jm)}/${pad2(j.jd)}`;
  }
  const dt = new Date(s);
  if (isNaN(dt.getTime())) return null;
  const j = toJalaliFromDate(dt);
  return `${j.jy}/${pad2(j.jm)}/${pad2(j.jd)}`;
}

/**
 * تاریخ شمسی 'YYYY/MM/DD' **یا** 'YYYY-MM-DD' → Date میلادی محلی.
 *
 * ⚠ پیش‌ز این فقط اسلش را میپذیرفت در حالی که `examDateColumnValue` خط‌تیره
 * برمیگرداند؛ پس رفت‌وبرگشت مستقیمِ همین دو تابع `throw` میکرد.
 */
export function examDateToGregorian(v: string): Date {
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(toLatinDigits(v.trim()));
  if (!m) throw new Error(`قالب تاریخ شمسی نامعتبر: «${v}»`);
  const jy = Number(m[1]);
  const jm = Number(m[2]);
  const jd = Number(m[3]);
  if (jm < 1 || jm > 12 || jd < 1 || jd > 31) throw new Error(`تاریخ شمسی نامعتبر: «${v}»`);
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  return new Date(gy, gm - 1, gd);
}

/**
 * مقدارِ آمادهٔ نوشتن در `schedules.examDate` (ستون `date`) — **همیشه شمسی**.
 *
 * قرارداد: این ستون برچسبِ شمسی را نگه می‌دارد (`1405-10-22`)، مثل
 * `class_sessions.sessionDate` و `exam_sessions.examDate`. هر ورودی
 * (شمسی/میلادی/`Date`) پذیرفته و به 'YYYY-MM-DD' شمسی تبدیل می‌شود تا هیچ
 * مسیری دوباره میلادی در آن ننویسد. نبودِ تاریخ ⇒ `null`.
 */
export function examDateColumnValue(v: unknown): string | null {
  const j = normalizeExamDate(v);
  return j ? j.replace(/\//g, '-') : null;
}

/**
 * نمایشِ امنِ تاریخ در UI — جایگزینِ یکپارچهٔ کپی‌های پراکندهٔ `jdate`.
 *
 * • ورودی **شمسی** («1405-10-22»، «۱۴۰۵/۱۰/۲۲») ⇒ همان است که هست (با ارقام فارسی).
 * • ورودی **میلادی** (`2027-01-18` یا `Date`/timestamp) ⇒ تبدیل به شمسی.
 * • نامعتبر/خالی ⇒ '—' — هرگز `new Date('1405-10-22')` (سالِ میلادیِ ۱۴۰۵!) نمیسازد.
 *
 * ⚠ کپی‌های قدیمیِ `jdate` بدون این گارد، برچسب شمسی را سالِ میلادی میپنداشتند
 * و تاریخِ کاملاً غلط (یا '—') نشان میدادند.
 */
export function toJalaliDisplay(v: string | Date | null | undefined): string {
  if (v == null || v === '') return '—';
  const j = normalizeExamDate(v instanceof Date ? v : String(v).trim());
  if (!j) return '—';
  return j.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}
