/**
 * ════════════════════════════════════════════════════════════════════════
 *  هستهٔ خالص زمان‌بندی پویش فارغ‌التحصیلی — بدون DB/Redis/Next
 *
 *  چرا خالص: منطق «پنجرهٔ ساعت اجرای روزانه» باید قابل تست واحد باشد
 *  (بدون دیتابیس) و route فقط آن را صدا می‌زند. منطقهٔ زمانی ملاک
 *  Asia/Tehran است (سرور هم TZ=Asia/Tehran دارد، ولی این ماژول صریحاً
 *  با timeZone محاسبه می‌کند تا روی هر ماشینی یکسان جواب بدهد).
 * ════════════════════════════════════════════════════════════════════════ */

/** عرض پنجرهٔ پذیرش اجرا (دقیقه) پس از ساعت تنظیم‌شده — بزرگ‌تر از فاصلهٔ probe در scheduler (۱۵ دقیقه) تا هیچ اجرای روزانه‌ای از دست نرود. */
export const GRAD_SCAN_WINDOW_MIN = 35;

export type GraduationScanStatusFilter = 'ALL' | 'ACTIVE' | 'PENDING_GRADUATION';

/** تبدیل «HH:MM» به دقیقهٔ روز؛ هر مقدار نامعتبر → null (فراخواننده fail-safe تصمیم می‌گیرد). */
export function parseHHMM(value: string): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(value || '');
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

/** تاریخ جاری به شکل YYYY-MM-DD به وقت Asia/Tehran. */
export function tehranDateString(d: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const dd = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${dd}`;
}

/**
 * تاریخ «شبِ» اجرای پویش برای deduplication: اگر ساعت تنظیم‌شده حوالی نیمه‌شب باشد
 * (مثلاً ۲۳:۵۰) و اکنون بعد از نیمه‌شبِ روز بعد باشیم، شبِ متعلق به اجرای قبلی است.
 */
export function gradScanSlotDate(atMin: number, nowMin: number, d: Date = new Date()): string {
  const today = tehranDateString(d);
  if (nowMin >= atMin) return today;
  const [y, mo, dd] = today.split('-').map(Number);
  const prev = new Date(Date.UTC(y, (mo || 1) - 1, (dd || 1) - 1));
  return prev.toISOString().slice(0, 10);
}

/** نرمال‌سازی مقدار ساعت به «HH:MM» صفرپرشده؛ نامعتبر → null. */
export function normalizeHHMM(value: string): string | null {
  const mins = parseHHMM(value);
  if (mins === null) return null;
  const hh = String(Math.floor(mins / 60)).padStart(2, '0');
  const mm = String(mins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** دقیقهٔ روز جاری به وقت Asia/Tehran (۰ تا ۱۴۳۹). */
export function tehranMinutesOfDay(d: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0);
}

/** آیا «اکنون» داخل پنجرهٔ [atMin, atMin+windowMin) است؟ دور میانهٔ شب را درست مدیریت می‌کند. */
export function isInScanWindow(nowMin: number, atMin: number, windowMin: number = GRAD_SCAN_WINDOW_MIN): boolean {
  const delta = (nowMin - atMin + 1440) % 1440;
  return delta >= 0 && delta < windowMin;
}

/** نرمال‌سازی فیلتر وضعیت از هر ورودی (تنظیمات/فرم) — هر مقدار ناشناخته «ALL» می‌شود (رفتار پیشین پویش). */
export function normalizeScanStatusFilter(raw: string | null | undefined): GraduationScanStatusFilter {
  const v = String(raw ?? '').trim().toUpperCase();
  if (v === 'ACTIVE' || v === 'PENDING_GRADUATION') return v;
  return 'ALL';
}
