/**
 * تبدیل جفتِ «تاریخ/ساعت شمسی» سازندهٔ آزمون به ISO و برعکس — منطق خالص و قابل تست.
 *
 * قرارداد فرم: دو فیلد جدا (تاریخ «1405/10/20» و ساعت «09:00») و مقدار داخلی
 * `JalaliDateTimeInput` همیشه ISO میلادی (`YYYY-MM-DDTHH:mm`) است.
 */
import { toGregorian, toJalali } from '@/lib/calendar';

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** ارقام فارسی/عربی → لاتین */
export const normalizeJalaliDigits = (s: string) =>
  s.replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));

/** «1405/10/20» + «09:00» → ISO میلادی برای `JalaliDateTimeInput` (نامعتبر → رشتهٔ خالی) */
export function jalaliFieldToIso(date: string, time: string): string {
  const d = normalizeJalaliDigits(date.trim());
  const m = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(d);
  if (!m) return '';
  const g = toGregorian(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!g) return '';
  const t = /^(\d{1,2}):(\d{2})/.exec(normalizeJalaliDigits(time.trim()));
  const hh = t ? Math.min(23, Number(t[1])) : 0;
  const mm = t ? Math.min(59, Number(t[2])) : 0;
  return `${g.gy}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** ISO میلادی خروجی `JalaliDateTimeInput` → جفتِ تاریخ/ساعت شمسی (نامعتبر → جفت خالی) */
export function isoToJalaliField(iso: string): { date: string; time: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return { date: '', time: '' };
  const j = toJalali(Number(m[1]), Number(m[2]), Number(m[3]));
  return {
    date: `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`,
    time: `${m[4]}:${m[5]}`,
  };
}

/** افزودن دقیقه به «تاریخ/ساعت شمسی» (برای پایان خودکار = شروع + مدت) — نامعتبر → null */
export function addMinutesToJalaliField(date: string, time: string, minutes: number): { date: string; time: string } | null {
  const iso = jalaliFieldToIso(date, time);
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m || !Number.isFinite(minutes) || minutes <= 0) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])));
  dt.setUTCMinutes(dt.getUTCMinutes() + Math.round(minutes));
  const j = toJalali(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  const p2 = (n: number) => String(n).padStart(2, '0');
  return { date: `${j.jy}/${p2(j.jm)}/${p2(j.jd)}`, time: `${p2(dt.getUTCHours())}:${p2(dt.getUTCMinutes())}` };
}
