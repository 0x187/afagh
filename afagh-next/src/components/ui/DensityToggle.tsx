'use client';

import { useEffect, useState } from 'react';

/**
 * دکمهٔ تراکم جدول — جابه‌جایی بین حالت «راحت» و «فشرده» برای جدول‌های ستادی.
 *
 * انتخاب در `localStorage` با کلید `afagh-table-density` می‌ماند و روی
 * ریشهٔ سند (`data-table-density="compact"`) اعمال می‌شود؛ قاعدهٔ برچسبِ
 * فشرده در `globals.css` است و فقط روی صفحه (`screen`) و عرض ≥۷۶۹px اثر
 * می‌گذارد تا کارت‌های ریسپانسیوِ موبایل و چاپ دست‌نخورده بمانند.
 * تا پیش از سوارشدن (`mounted`) برچسبِ خنثی نشان داده می‌شود تا
 * رندرِ سمت سرور و نخستین رندرِ سمت کاربر یکی باشند (بدون ناسازگاریِ
 * هیدراسیون). دسترسی به ذخیره‌ساز در `try/catch` است چون در حالت
 * خصوصی/ناشناس ممکن است پرتاب کند.
 */
const STORAGE_KEY = 'afagh-table-density';

type Density = 'compact' | 'comfortable';

/** اعمالِ تراکم روی ریشهٔ سند: فشرده ⇒ ویژگی، راحت ⇒ حذفِ ویژگی. */
function applyDensity(density: Density) {
  if (density === 'compact') {
    document.documentElement.dataset.tableDensity = 'compact';
  } else {
    document.documentElement.removeAttribute('data-table-density');
  }
}

export default function DensityToggle() {
  const [mounted, setMounted] = useState(false);
  const [density, setDensity] = useState<Density>('comfortable');
  const compact = density === 'compact';

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    const initial: Density = stored === 'compact' ? 'compact' : 'comfortable';
    setDensity(initial);
    applyDensity(initial);
    setMounted(true);
  }, []);

  const toggle = () => {
    const next: Density = compact ? 'comfortable' : 'compact';
    setDensity(next);
    applyDensity(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* حالت خصوصی: تراکم همین نشست اعمال می‌شود و ماندگار نیست */
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={compact}
      title="تغییر تراکم جدول‌های ستادی بین حالت فشرده و راحت"
      className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[13px] font-bold text-slate-700 ui-t hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white"
    >
      <span className="min-w-0 truncate">
        {mounted ? (compact ? 'تراکم: فشرده' : 'تراکم: راحت') : 'تراکم جدول'}
      </span>
    </button>
  );
}
