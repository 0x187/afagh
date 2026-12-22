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
 *
 * ⚠ تنها نسخهٔ این مؤلفه است (نقشهٔ دسکتاپ P0-2): پیش‌تر نسخهٔ محلیِ
 * `app/admin/DensityToggle.tsx` با کلید و ویژگیِ متفاوت (`afagh-density` /
 * `data-density`) در سربرگ مدیریت هم‌زمان رندر می‌شد و کاربر دو دکمهٔ
 * تراکم می‌دید که یکدیگر را نمی‌دیدند. `variant="header"` فقط ظاهر دکمه را
 * برای سربرگ رنگی عوض می‌کند؛ رفتار و ذخیره‌ساز یکی است.
 */
const STORAGE_KEY = 'afagh-table-density';
/** کلید و ویژگیِ نسخهٔ قدیمی — فقط برای یک‌بار مهاجرت خوانده و پاک می‌شوند. */
const LEGACY_KEY = 'afagh-density';

type Density = 'compact' | 'comfortable';

/** اعمالِ تراکم روی ریشهٔ سند: فشرده ⇒ ویژگی، راحت ⇒ حذفِ ویژگی. */
function applyDensity(density: Density) {
  if (density === 'compact') {
    document.documentElement.dataset.tableDensity = 'compact';
  } else {
    document.documentElement.removeAttribute('data-table-density');
  }
}

export default function DensityToggle({ variant = 'panel' }: { variant?: 'panel' | 'header' } = {}) {
  const [mounted, setMounted] = useState(false);
  const [density, setDensity] = useState<Density>('comfortable');
  const compact = density === 'compact';
  const header = variant === 'header';

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === null) {
        // مهاجرت از نسخهٔ قدیمی: ترجیح کاربر حفظ می‌شود، کلید و ویژگی قدیمی پاک.
        const legacy = window.localStorage.getItem(LEGACY_KEY);
        if (legacy === 'compact' || legacy === 'comfortable') {
          stored = legacy;
          window.localStorage.setItem(STORAGE_KEY, legacy);
        }
        window.localStorage.removeItem(LEGACY_KEY);
      }
      document.documentElement.removeAttribute('data-density');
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

  const cls = header
    ? 'inline-flex h-8 items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2 text-2xs font-bold text-white/90 transition hover:bg-white/20'
    : 'flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[13px] font-bold text-slate-700 ui-t hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white';

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={compact}
      aria-label={compact ? 'تغییر تراکم به حالت راحت' : 'تغییر تراکم به حالت فشرده'}
      title={compact ? 'تراکم: فشرده (کلیک برای حالت راحت)' : 'تراکم: راحت (کلیک برای حالت فشرده)'}
      className={cls}
    >
      {header && <span aria-hidden="true">{compact ? '▥' : '▤'}</span>}
      {header ? (
        <>
          <span className="hidden sm:inline">{compact ? 'تراکم: فشرده' : 'تراکم: راحت'}</span>
          <span className="sm:hidden">{compact ? 'فشرده' : 'راحت'}</span>
        </>
      ) : (
        <span className="min-w-0 truncate">
          {mounted ? (compact ? 'تراکم: فشرده' : 'تراکم: راحت') : 'تراکم جدول'}
        </span>
      )}
    </button>
  );
}
