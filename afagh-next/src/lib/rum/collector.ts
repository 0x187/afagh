/**
 * جمع‌آوری سنجهٔ میدانی (Field) تجربهٔ کاربر: LCP / INP / CLS.
 *
 * چرا «میدانی»؟ سنجه‌های آزمایشگاهی (Lab) فقط یک مسیر را با یک دستگاه
 * اندازه می‌گیرند؛ آنچه کاربر واقعاً تجربه می‌کند روی شبکهٔ موبایل و با
 * دستگاه‌های متنوع رخ می‌دهد. برای همین این جمع‌آورنده در مرورگر اجرا
 * می‌شود و هر ۳۰ ثانیه یا هنگام ترک صفحه یک نمونهٔ بی‌نام را می‌فرستد.
 *
 * حریم خصوصی — قاعدهٔ سخت: این فایل هیچ دادهٔ شخصی جمع نمی‌کند.
 * تنها مقادیر بی‌نامِ زیر ارسال می‌شوند:
 *   route  : pathname بدون رشتهٔ پرس‌وجو، با هر قطعهٔ تماماً عددی → «:id»
 *   lcp    : میلی‌ثانیه، CLS : امتیاز، INP : میلی‌ثانیه (تقریبی)
 *   mobile : یک boolean از عرض viewport (نه رشتهٔ عامل کاربر)
 *   ts     : زمان ثبت
 * هیچ شناسهٔ کاربر، نشست، آدرس IP یا متنی از صفحه ارسال نمی‌شود.
 *
 * این ماژول در سطح ماژول هیچ دسترسی به مرورگر ندارد (SSR-safe)؛ همهٔ
 * دسترسی‌ها داخل `initRum()` و پشت `typeof window === 'undefined'` است.
 */

/** فاصلهٔ زمانی flush دوره‌ای. */
const FLUSH_INTERVAL_MS = 30_000;

/** عرضی که زیر آن صفحه «موبایل» شمرده می‌شود. */
const MOBILE_MAX_WIDTH = 768;

/** قطعهٔ مسیر که تماماً عددی است، شناسهٔ رکورد است و باید یکسان‌سازی شود. */
const NUMERIC_SEGMENT = /^\d+$/;

/** آیا جمع‌آورنده قبلاً فعال شده است؟ (idempotency) */
let initialized = false;

/** نوع ورودی جابه‌جایی چیدمان — مقدار و اثر داشتن تعامل اخیر. */
type LayoutShiftEntry = PerformanceEntry & { value: number; hadRecentInput: boolean };

/** بزرگ‌ترین رندر محتوا — زمان LCP. */
type LcpEntry = PerformanceEntry & { renderTime?: number; loadTime?: number };

/** کار طولانی — نزدیک‌ترین سیگنال در دسترس برای INP. */
type LongTaskEntry = PerformanceEntry & { duration: number };

/** نمونهٔ بی‌نامِ آمادهٔ ارسال. */
type RumSample = {
  route: string;
  lcp?: number;
  cls?: number;
  inp?: number;
  mobile: boolean;
  ts: number;
};

/**
 * یکسان‌سازی مسیر: حذف شناسه‌های عددی تا یک مسیر، یک الگوی پایدار بماند.
 * ورودی: pathname. خروجی: pathname بدون قطعهٔ عددی.
 */
function normalizeRoute(pathname: string): string {
  const segments = pathname.split('/');
  const normalized = segments.map((segment) => (NUMERIC_SEGMENT.test(segment) ? ':id' : segment));
  return normalized.join('/') || '/';
}

/** ساخت نمونهٔ نهایی — فقط کلید‌های مجاز و مقادیر گِردشده. */
function buildSample(input: {
  pathname: string;
  width: number;
  lcp: number | null;
  cls: number | null;
  inp: number | null;
  ts: number;
}): RumSample {
  const sample: RumSample = {
    route: normalizeRoute(input.pathname),
    mobile: input.width <= MOBILE_MAX_WIDTH,
    ts: input.ts,
  };
  if (input.lcp !== null && Number.isFinite(input.lcp)) sample.lcp = Math.round(input.lcp);
  if (input.cls !== null && Number.isFinite(input.cls)) sample.cls = Math.round(input.cls * 1000) / 1000;
  if (input.inp !== null && Number.isFinite(input.inp)) sample.inp = Math.round(input.inp);
  return sample;
}

/**
 * راه‌اندازی جمع‌آورندهٔ سنجهٔ میدانی.
 *
 * فراخوانی دوباره بی‌اثر است (idempotent)؛ تابع پاکسازی برمی‌گرداند تا
 * کامپوننت بتواند در `useEffect` آن را برگرداند.
 *
 * @returns تابع پاکسازی (بدون اثر اگر جمع‌آورنده فعال نشده باشد).
 */
export function initRum(): () => void {
  // SSR: در سرور هیچ‌کدام از این‌ها وجود ندارد.
  if (typeof window === 'undefined') return () => {};
  // پیش‌فرض خاموش — تا وقتی صریحاً روشن نشود هیچ داده‌ای جمع نمی‌شود.
  if (process.env.NEXT_PUBLIC_RUM_ENABLED !== '1') return () => {};
  // فراخوانی دوباره نباید دو جمع‌آورنده بسازد.
  if (initialized) return () => {};
  initialized = true;

  let lcp: number | null = null;
  let cls = 0;
  let inp: number | null = null;

  const supported = (() => {
    try {
      return new Set(PerformanceObserver.supportedEntryTypes ?? []);
    } catch {
      return new Set<string>();
    }
  })();

  const observers: PerformanceObserver[] = [];

  const observe = (type: string, handler: (entry: PerformanceEntry) => void) => {
    if (!supported.has(type)) return;
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) handler(entry);
      });
      observer.observe({ type, buffered: true });
      observers.push(observer);
    } catch {
      // مرورگر این نوع را پشتیبانی نمی‌کند — بی‌صدا رد می‌شویم.
    }
  };

  // LCP: بزرگ‌ترین عنصر محتوایی که رندر شده.
  observe('largest-contentful-paint', (entry) => {
    const lcpEntry = entry as LcpEntry;
    const value = lcpEntry.renderTime ?? lcpEntry.loadTime ?? lcpEntry.startTime;
    if (Number.isFinite(value)) lcp = Math.max(lcp ?? 0, value);
  });

  // CLS: جابه‌جایی چیدمان، بدون جابه‌جایی‌های ناشی از تعامل کاربر.
  observe('layout-shift', (entry) => {
    const shift = entry as LayoutShiftEntry;
    if (shift.hadRecentInput) return;
    if (Number.isFinite(shift.value)) cls += shift.value;
  });

  // INP (تقریبی): بلندترین کار طولانی — نزدیک‌ترین سیگنال در دسترس
  // بدون دسترسی به Event Timing API.
  observe('longtask', (entry) => {
    const task = entry as LongTaskEntry;
    if (!Number.isFinite(task.duration)) return;
    inp = Math.max(inp ?? 0, task.duration);
  });

  let timer: ReturnType<typeof setInterval> | null = null;

  const flush = () => {
    try {
      const sample = buildSample({
        pathname: window.location.pathname,
        width: window.innerWidth,
        lcp,
        cls,
        inp,
        ts: Date.now(),
      });
      const blob = new Blob([JSON.stringify(sample)], { type: 'application/json' });
      navigator.sendBeacon('/api/perf', blob);
    } catch {
      // ارسال ناموفق — بی‌اثر بر تجربهٔ کاربر.
    }
  };

  const onPageHide = () => flush();

  timer = setInterval(flush, FLUSH_INTERVAL_MS);
  window.addEventListener('pagehide', onPageHide);

  return () => {
    initialized = false;
    if (timer !== null) clearInterval(timer);
    window.removeEventListener('pagehide', onPageHide);
    for (const observer of observers) {
      try {
        observer.disconnect();
      } catch {
        // بی‌اهمیت.
      }
    }
  };
}
