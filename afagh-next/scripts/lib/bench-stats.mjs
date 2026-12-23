/**
 * آمار مشترک بنچمارک — یک تعریف واحد برای همهٔ لایه‌ها.
 *
 * چرا: هر اسکریپت قبلاً صدک و CV را جدا حساب می‌کرد و آستانه‌ها هم متفاوت بود.
 * اینجا یک قرارداد واحد داریم تا ردیف‌های micro/db/http/sql قابل مقایسه باشند.
 *
 * قرارداد ردیف:
 *   { label, unit, samples, p50, p95, p99, mean, sd, cv, rawCv, ...extra }
 * - cv: CV مقاوم (MAD-based) — کیفیت اندازه‌گیری.
 * - rawCv: sd/mean خام — برای هشدار نویز.
 * - samples: تعداد نمونه‌های زمان‌سنجی (نه تعداد تکرار اجرا).
 */

export const percentile = (sorted, p) =>
  sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]
    : 0;

export const meanOf = (values) =>
  values.length ? values.reduce((sum, x) => sum + x, 0) / values.length : 0;

export const sdOf = (values, mean = meanOf(values)) =>
  values.length > 1
    ? Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (values.length - 1))
    : 0;

/** CV مقاوم: ۱٫۴۸۲۶ × MAD/median — نسبت به تک‌تک توقف‌های GC/OS مقاوم است. */
export const robustCv = (samples) => {
  const median = percentile([...samples].sort((a, b) => a - b), 0.5);
  const mad = percentile(
    samples.map((x) => Math.abs(x - median)).sort((a, b) => a - b),
    0.5,
  );
  return median > 0 ? (1.4826 * mad) / median : 0;
};

/**
 * خلاصهٔ یک برچسب از نمونه‌های میلی‌ثانیه‌ای.
 * نمونهٔ تکی مجاز است ولی `singleRun: true` می‌خورد تا در گزارش معلوم باشد.
 */
export function summarize(label, samples, extra = {}) {
  const clean = samples.filter((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0);
  if (clean.length === 0) throw new Error(`summarize: هیچ نمونهٔ معتبری برای «${label}» نیست`);

  const sorted = [...clean].sort((a, b) => a - b);
  const mean = meanOf(clean);
  const sd = sdOf(clean, mean);

  return {
    label,
    unit: 'ms',
    samples: clean.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    mean,
    sd,
    cv: robustCv(clean),
    rawCv: mean > 0 ? sd / mean : 0,
    singleRun: clean.length === 1,
    ...extra,
  };
}

/** میانهٔ اعداد — برای تجمیع چند اجرا. */
export const medianOf = (values) => percentile([...values].sort((a, b) => a - b), 0.5);

/**
 * تجمیع چند اجرای مستقل از یک برچسب: میانهٔ هر سنجه.
 * برای وقتی که یک فاز را N بار اجرا کرده‌ایم و می‌خواهیم یک ردیف نماینده بدهیم.
 */
export function medianAcross(label, rows, extra = {}) {
  const pick = (key) => medianOf(rows.map((r) => r[key]).filter((v) => typeof v === 'number'));
  const merged = {
    ...rows[0],
    label,
    runs: rows.length,
    p50: pick('p50'),
    p95: pick('p95'),
    p99: pick('p99'),
    mean: pick('mean'),
    sd: pick('sd'),
    cv: pick('cv'),
    rawCv: pick('rawCv'),
    singleRun: rows.length === 1,
    ...extra,
  };
  return merged;
}
