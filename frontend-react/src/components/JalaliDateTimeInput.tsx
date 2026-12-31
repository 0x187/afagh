import { toGregorian, toJalaliFromDate, faDigits } from '@/lib/calendar';

// Native Jalali date-time field: value/onChange use ISO Gregorian
// (YYYY-MM-DD or YYYY-MM-DDTHH:mm) like <input type=date>, display is Jalali text.
export function JalaliDateTimeInput({ value, onChange, withTime = true, className }: {
  value: string; onChange: (v: string) => void; withTime?: boolean; className?: string;
}) {
  const d = value ? new Date(value) : null;
  const j = d && !Number.isNaN(d.getTime()) ? toJalaliFromDate(d) : null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const text = j ? `${j.jy}/${pad(j.jm)}/${pad(j.jd)}${withTime && d ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : ''}` : '';
  const commit = (raw: string) => {
    const m = raw.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
      .match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
    if (!m) { if (!raw.trim()) onChange(''); return; }
    const g = toGregorian(Number(m[1]), Number(m[2]), Number(m[3]));
    const date = `${g.gy}-${pad(g.gm)}-${pad(g.gd)}`;
    onChange(withTime ? `${date}T${pad(Number(m[4] ?? 0))}:${pad(Number(m[5] ?? 0))}` : date);
  };
  return (
    <input dir="ltr" inputMode="numeric" placeholder={withTime ? '1405/01/01 09:00' : '1405/01/01'}
      aria-label="تاریخ شمسی" defaultValue={text} key={text}
      title={text ? faDigits(text) : undefined}
      className={className ?? 'mt-1 h-9 w-full rounded-md border px-2 text-sm'}
      onBlur={(e) => commit(e.target.value)} />
  );
}
