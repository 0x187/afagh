/**
 * کش گزینه‌های فیلترِ گزارش‌ها — عمداً بیرون از ماژول `'use server'` است.
 *
 * چرا جدا شد؟
 *   `reports/actions.ts` با `'use server'` شروع می‌شود و Next.js اجازه نمی‌دهد
 *   چنین ماژولی تابعِ **همگام** export کند («Server Actions must be async
 *   functions»). پاک‌کردنِ کش یک عملِ همگامِ داخلی است و نباید Server Action
 *   باشد؛ با انتقال به این فایل، هم build سالم می‌ماند و هم `terms/actions.ts`
 *   می‌تواند بدون دور زدنِ گاردِ نقش، کش را پاک کند.
 */
import type { FilterOptions } from './actions';

const TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; value: FilterOptions }>();

/** خواندن از کش (اگر تازه باشد)؛ در غیر این صورت null */
export function readFilterCache(key: string): FilterOptions | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

/** نوشتن در کش با مهرِ زمان */
export function writeFilterCache(key: string, value: FilterOptions): void {
  cache.set(key, { at: Date.now(), value });
}

/** پاک‌کردن کاملِ کش — پس از تغییر ترم/دانشکده/رشته/تنظیمات برند */
export function clearReportFilterCache(): void {
  cache.clear();
}
