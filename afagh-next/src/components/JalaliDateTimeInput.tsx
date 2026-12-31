'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { toJalali, toJalaliFromDate, toGregorian, jalaliMonthLength, faDigits } from '@/lib/calendar';

/**
 * ورودی تاریخ/ساعت شمسی — مقدار داخلی همیشه میلادی ISO (`YYYY-MM-DDTHH:mm`)
 * نگه داشته می‌شود (همان چیزی که سرور انتظار دارد) اما آنچه کاربر می‌بیند و
 * وارد می‌کند شمسی است. مرورگر برای input[type=datetime-local] همیشه تقویم
 * میلادی نشان می‌دهد، بنابراین تقویم شمسی بومی خودمان را نمایش می‌دهیم:
 * وقتی `showPicker` روشن باشد، کنار فیلد تایپ‌پذیر دکمهٔ تقویم هست و پنل
 * زیر آن شامل تقویم شمسی + انتخاب ساعت (و تایپ ساعت) است.
 */
const FA_MONTHS = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];
const WEEKDAYS = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج']; // شنبه → جمعه
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

const toAsciiDigits = (s: string) => s
  .replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
  .replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));

const pad2 = (n: number) => String(n).padStart(2, '0');

function parseIso(iso: string): { jy: number; jm: number; jd: number; time: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(iso);
  if (!m) return null;
  const j = toJalali(Number(m[1]), Number(m[2]), Number(m[3]));
  return { ...j, time: m[4] && m[5] ? `${pad2(Number(m[4]))}:${m[5]}` : '00:00' };
}

export default function JalaliDateTimeInput({
  value,
  onChange,
  withTime = true,
  placeholder,
  className,
  showPicker = true,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  withTime?: boolean;
  placeholder?: string;
  className?: string;
  /** دکمهٔ تقویم شمسی و پنل انتخاب تاریخ/ساعت نشان داده شود؟ */
  showPicker?: boolean;
  disabled?: boolean;
}) {
  // متن در حال ویرایش کاربر (اجازه می‌دهد کاربر ناقص تایپ کند)
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [calendar, setCalendar] = useState(() => {
    const cur = parseIso(value) ?? { ...toJalaliFromDate(new Date()), time: '00:00' };
    return { jy: cur.jy, jm: cur.jm, jd: cur.jd, time: cur.time };
  });

  const shown = useMemo(() => {
    if (text !== null) return text;
    const cur = parseIso(value);
    if (!cur) return '';
    const d = `${cur.jy}/${pad2(cur.jm)}/${pad2(cur.jd)}`;
    return withTime ? `${d} ${cur.time}` : d;
  }, [text, value, withTime]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const commit = (raw: string) => {
    const v = toAsciiDigits(raw.trim());
    if (!v) {
      setText('');
      onChange('');
      return;
    }
    // در رویداد blur/Enter است؛ اگر ورودی ناقص یا نامعتبر ماند، نمایش به آخرین مقدار معتبر (prop) برمی‌گردد
    // تا متن غلط در فیلد باقی نماند درحالی‌که ذخیره مقدار قبلی/خودکار را می‌برد.
    const revert = () => setText(null);
    const m = withTime
      ? /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?:[\sT]+(\d{1,2}):(\d{2}))?$/.exec(v)
      : /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(v);
    if (!m) { revert(); return; }
    const jy = Number(m[1]);
    const jm = Number(m[2]);
    const jd = Number(m[3]);
    if (jy < 1200 || jy > 1800 || jm < 1 || jm > 12 || jd < 1) { revert(); return; }
    const maxDay = jalaliMonthLength(jy, jm);
    if (maxDay < 1 || jd > maxDay) { revert(); return; }
    const hhNum = m[4] !== undefined ? Number(m[4]) : 0;
    const mmNum = m[5] !== undefined ? Number(m[5]) : 0;
    if (hhNum > 23 || mmNum > 59) { revert(); return; }
    const g = toGregorian(jy, jm, jd);
    if (!g) { revert(); return; }
    const hh = String(hhNum).padStart(2, '0');
    const mmv = pad2(mmNum);
    const iso = `${g.gy}-${pad2(g.gm)}-${pad2(g.gd)}T${hh}:${mmv}`;
    setText(null);
    onChange(iso);
  };

  const emit = (jy: number, jm: number, jd: number, time: string) => {
    const g = toGregorian(jy, jm, jd);
    setCalendar({ jy, jm, jd, time });
    setText(null);
    onChange(`${g.gy}-${pad2(g.gm)}-${pad2(g.gd)}T${time}`);
  };

  const openPicker = () => {
    const cur = parseIso(value) ?? { ...toJalaliFromDate(new Date()), time: '00:00' };
    setCalendar(cur);
    setOpen(true);
  };

  const stepMonth = (delta: number) => {
    setCalendar(c => {
      let jm = c.jm + delta;
      let jy = c.jy;
      if (jm > 12) { jm = 1; jy += 1; }
      if (jm < 1) { jm = 12; jy -= 1; }
      if (jy < 1200 || jy > 1800) return c;
      return { ...c, jy, jm, jd: Math.min(c.jd, jalaliMonthLength(jy, jm)) };
    });
  };

  // روز هفتهٔ اول ماه (شنبه = ۰)
  const firstWeekday = useMemo(() => {
    const g = toGregorian(calendar.jy, calendar.jm, 1);
    return (new Date(Date.UTC(g.gy, g.gm - 1, g.gd)).getUTCDay() + 1) % 7;
  }, [calendar.jy, calendar.jm]);
  const monthDays = jalaliMonthLength(calendar.jy, calendar.jm);
  const today = toJalaliFromDate(new Date());

  return (
    <div ref={rootRef} className={'relative ' + (className ?? '')}>
      <div className="flex items-center gap-1">
        <input
          type="text"
          dir="ltr"
          inputMode="numeric"
          placeholder={placeholder ?? (withTime ? '1405/01/15 08:30' : '1405/01/15')}
          value={shown}
          disabled={disabled}
          onChange={e => setText(e.target.value)}
          onBlur={e => commit(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
          }}
          className="w-full rounded-lg border border-slate-300 bg-white p-1.5 text-center font-mono text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
        />
        {showPicker && !disabled && (
          <button
            type="button"
            onClick={() => open ? setOpen(false) : openPicker()}
            aria-label="انتخاب تاریخ از تقویم شمسی"
            title="تقویم شمسی"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-sm text-slate-700 hover:bg-sky-50 hover:text-sky-800"
          >
            <span aria-hidden="true">📅</span>
          </button>
        )}
      </div>
      {open && showPicker && !disabled && (
        <div dir="rtl" className="absolute right-0 top-full z-50 mt-1 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
          {/* سرستون ماه و سال */}
          <div className="mb-1 flex items-center justify-between gap-1 rounded-lg bg-slate-50 p-1">
            <button type="button" onClick={() => stepMonth(1)} aria-label="ماه بعد"
              className="rounded px-1.5 py-0.5 text-xs font-bold text-slate-600 hover:bg-white">‹</button>
            <span className="text-2xs font-black text-slate-800">
              {FA_MONTHS[calendar.jm - 1]} {faDigits(calendar.jy)}
            </span>
            <button type="button" onClick={() => stepMonth(-1)} aria-label="ماه پیش"
              className="rounded px-1.5 py-0.5 text-xs font-bold text-slate-600 hover:bg-white">›</button>
          </div>
          {/* روزهای هفته */}
          <div className="grid grid-cols-7 gap-0.5 text-center text-2xs font-bold text-slate-500">
            {WEEKDAYS.map((w, i) => <span key={i} className="py-0.5">{w}</span>)}
          </div>
          {/* شبکهٔ روزها */}
          <div className="mt-0.5 grid grid-cols-7 gap-0.5">
            {Array.from({ length: firstWeekday }, (_, i) => <span key={`b${i}`} />)}
            {Array.from({ length: monthDays }, (_, i) => {
              const d = i + 1;
              const isToday = calendar.jy === today.jy && calendar.jm === today.jm && d === today.jd;
              const chosen = d === calendar.jd;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => emit(calendar.jy, calendar.jm, d, calendar.time)}
                  className={`rounded-md py-1 text-2xs font-bold transition ${
                    chosen
                      ? 'bg-sky-700 text-white'
                      : isToday
                        ? 'ring-1 ring-sky-400 text-sky-800 hover:bg-sky-100'
                        : 'text-slate-700 hover:bg-sky-100 hover:text-sky-900'
                  }`}
                >
                  {faDigits(d)}
                </button>
              );
            })}
          </div>
          {/* انتخاب ساعت (زیر تقویم) — هم انتخاب از فهرست و هم تایپ آزاد */}
          {withTime && (
            <div className="mt-2 flex items-center gap-2 border-t border-slate-100 pt-2">
              <label className="text-2xs font-bold text-slate-600">ساعت</label>
              <input
                type="time"
                dir="ltr"
                value={calendar.time}
                onChange={e => emit(calendar.jy, calendar.jm, calendar.jd, e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center font-mono text-xs text-slate-800"
              />
            </div>
          )}
          <div className="mt-2 flex items-center justify-between gap-1 border-t border-slate-100 pt-2">
            <button type="button" onClick={() => {
              const t = toJalaliFromDate(new Date());
              const now = new Date();
              emit(t.jy, t.jm, t.jd, `${pad2(now.getHours())}:${pad2(now.getMinutes())}`);
            }} className="rounded-lg border border-slate-200 px-2 py-1 text-2xs font-bold text-slate-600 hover:bg-slate-50">
              امروز
            </button>
            <button type="button" onClick={() => setOpen(false)}
              className="rounded-lg bg-sky-700 px-3 py-1 text-2xs font-bold text-white hover:bg-sky-800">
              تأیید
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
