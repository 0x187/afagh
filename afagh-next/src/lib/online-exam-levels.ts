/**
 * تعیین سطح آزمون (Placement) — خالص و قابل تست.
 *
 * `levelCuts` در `online_exam_defs` ذخیره می‌شود: آرایه‌ای از برش‌ها که
 * «حداقل درصد» را به یک برچسب سطح نگاشت می‌کند (A1…C2 یا هر نام کوتاه).
 * نتیجهٔ هر تلاش در `online_exam_attempts.levelResult` قفل می‌شود؛ بنابراین
 * تغییر بعدی برش‌ها سطح تلاش‌های گذشته را عوض نمی‌کند (همان سیاست snapshot).
 *
 * این فایل هیچ وابستگی به DB/Next ندارد.
 */
import type { LevelCut, LevelResult } from '@/lib/online-exam-types';

const LABEL_MAX = 24;
const MAX_CUTS = 20;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * پاک‌سازی ورودی JSON به برش‌های معتبر + شمارش ردیف‌های نامعتبر.
 * - برچسب خالی/بلندتر از ۲۴ نویسه و درصد خارج از ۰..۱۰۰ «نامعتبر» و حذف می‌شود.
 * - درصدها دو رقم اعشار و بر اساس نزولی مرتب می‌شوند تا جست‌وجو قطعی باشد.
 * - برش با درصد تکراری (پس از گرد کردن) تکرار محسوب می‌شود، نه خطا؛
 *   اولین ردیف نگه داشته می‌شود.
 */
export function parseLevelCuts(raw: unknown): { cuts: LevelCut[]; invalid: number } {
  if (!Array.isArray(raw)) return { cuts: [], invalid: 0 };

  const seen = new Set<number>();
  const out: LevelCut[] = [];
  let invalid = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object') { invalid++; continue; }
    const rec = item as Record<string, unknown>;
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const minPercent = Number(rec.minPercent);
    if (!label || label.length > LABEL_MAX) { invalid++; continue; }
    if (!Number.isFinite(minPercent) || minPercent < 0 || minPercent > 100) { invalid++; continue; }

    const rounded = round2(minPercent);
    if (seen.has(rounded)) continue;
    seen.add(rounded);
    out.push({ label, minPercent: rounded });
  }

  const cuts = out
    .sort((a, b) => b.minPercent - a.minPercent || a.label.localeCompare(b.label))
    .slice(0, MAX_CUTS);
  return { cuts, invalid };
}

/** فقط برش‌های معتبر (بدون نیاز به شمارش خطا). */
export function normalizeLevelCuts(raw: unknown): LevelCut[] {
  return parseLevelCuts(raw).cuts;
}

/**
 * سطح متناظر با یک درصد.
 * - `null` وقتی برشی تعریف نشده یا درصد از همهٔ برش‌ها پایین‌تر است.
 * - برش با بالاترین `minPercent` که `<= percentage` باشد انتخاب می‌شود.
 */
export function resolveLevel(cuts: unknown, percentage: number | null | undefined): LevelResult | null {
  if (percentage == null || !Number.isFinite(percentage)) return null;
  const pct = round2(Math.min(100, Math.max(0, percentage)));
  const normalized = normalizeLevelCuts(cuts);
  const hit = normalized.find(c => c.minPercent <= pct);
  if (!hit) return null;
  return { label: hit.label, minPercent: hit.minPercent, percentage: pct };
}

/** خواندن امن `levelResult` ذخیره‌شده در دیتابیس (JSONB نامطمئن). */
export function asLevelResult(raw: unknown): LevelResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const label = typeof rec.label === 'string' ? rec.label.trim() : '';
  const minPercent = Number(rec.minPercent);
  const percentage = Number(rec.percentage);
  if (!label || label.length > LABEL_MAX) return null;
  if (!Number.isFinite(minPercent) || minPercent < 0 || minPercent > 100) return null;
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) return null;
  return { label, minPercent: round2(minPercent), percentage: round2(percentage) };
}

/**
 * توزیع سطح‌ها برای گزارش — ترتیب صعودی بر اساس برش‌های تعریف‌شده
 * (A1…C2 برای خوانایی نمودار)، و برچسب‌های ناشناخته در پایان. تلاش‌های بدون
 * سطح شمرده نمی‌شوند.
 */
export function levelDistribution(
  entries: readonly (LevelResult | null | undefined)[],
  cuts: unknown,
): { label: string; count: number; minPercent: number | null }[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const lvl = asLevelResult(e);
    if (lvl) counts.set(lvl.label, (counts.get(lvl.label) ?? 0) + 1);
  }

  const ordered: { label: string; minPercent: number | null; count: number }[] =
    normalizeLevelCuts(cuts).map(c => ({
      label: c.label,
      minPercent: c.minPercent,
      count: counts.get(c.label) ?? 0,
    })).reverse();
  const known = new Set(ordered.map(o => o.label));
  for (const [label, count] of counts) {
    if (!known.has(label)) ordered.push({ label, minPercent: null, count });
  }
  return ordered;
}
