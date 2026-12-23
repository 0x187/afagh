import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * گارد ایستای سنجهٔ میدانی (RUM / Core Web Vitals).
 *
 * هدف: تضمین اینکه این مسیرِ «دادهٔ کاربر» هرگز به دادهٔ شخصی تبدیل نشود و
 * اینکه ساختار لازم (mount در layout، آستانه‌ها، نبود دسترسی دیتابیس)
 * به‌هم نریزد.
 */
async function main(): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const read = (p: string) => fs.readFileSync(path.join(here, '..', p), 'utf8');
  let okCount = 0;
  const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); okCount += 1; };

  const collector = read('src/lib/rum/collector.ts');
  const perfRoute = read('src/app/api/perf/route.ts');
  const component = read('src/components/RumCollector.tsx');
  const layout = read('src/app/layout.tsx');

  /**
   * حذف کامنت‌ها — گارد باید «کد» را بسنجد نه توضیح کد.
   * (توضیح فارسیِ «این فایل IP را جمع نمی‌کند» نباید گارد را رد کند.)
   */
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  const collectorCode = stripComments(collector);
  const perfCode = stripComments(perfRoute);
  const thresholds = JSON.parse(read('benchmarks/rum-thresholds.json')) as {
    percentile: number;
    source: string;
    thresholds: Record<string, { value: number; unit: string }>;
  };

  // ── ۱) جمع‌آورنده هیچ دادهٔ شخصی جمع نمی‌کند ────────────────────────────
  ok(!/document\.cookie/.test(collectorCode), 'جمع‌آورنده document.cookie را نمی‌خواند');
  ok(!/\blocalStorage\b/.test(collectorCode), 'جمع‌آورنده localStorage را نمی‌خواند');
  ok(!/\bsessionStorage\b/.test(collectorCode), 'جمع‌آورنده sessionStorage را نمی‌خواند');
  ok(!/navigator\.userAgent/.test(collectorCode), 'جمع‌آورنده userAgent خام را نمی‌خواند');
  ok(!/\bip\b|remoteAddress|x-forwarded-for/i.test(collectorCode), 'جمع‌آورنده نشانی IP را جمع نمی‌کند');
  ok(!/authorization|bearer/i.test(collectorCode), 'جمع‌آورنده توکن/هدر احراز هویت را جمع نمی‌کند');

  // mobile فقط یک boolean از عرض viewport است — نه رشتهٔ عامل کاربر
  ok(/mobile:\s*input\.width\s*<=\s*MOBILE_MAX_WIDTH/.test(collectorCode), 'mobile یک boolean از عرض صفحه است');
  ok(!/userAgent/i.test(collectorCode), 'هیچ اشاره‌ای به userAgent نشده است');

  // ── ۲) فیلدهای مجاز beacon ──────────────────────────────────────────────
  const sampleBody = /type RumSample = \{([\s\S]*?)\n\};/.exec(collectorCode)?.[1] ?? '';
  const allowed = ['route', 'lcp', 'cls', 'inp', 'mobile', 'ts'];
  for (const key of allowed) {
    ok(new RegExp(`\\b${key}\\??:`).test(sampleBody), `فیلد «${key}» در نمونهٔ ارسالی هست`);
  }
  ok(!/\buserId\b|\bemail\b|\bmobile\b(?!:)/i.test(sampleBody.replace(/mobile\??:/g, '')), 'فیلد شناسهٔ کاربر/ایمیل در نمونه نیست');

  // ── ۳) بی‌نام‌سازی مسیر: قطعهٔ عددی → :id و حذف query string ─────────────
  ok(/NUMERIC_SEGMENT/.test(collectorCode) && /':id'/.test(collectorCode), 'قطعهٔ تماماً عددی مسیر با :id جایگزین می‌شود');
  ok(/window\.location\.pathname/.test(collectorCode), 'مسیر از pathname خوانده می‌شود (نه search)');
  ok(!/location\.search|URLSearchParams/.test(collectorCode), 'رشتهٔ پرس‌وجو جمع نمی‌شود');

  // ── ۴) SSR-safe و پیش‌فرض خاموش ──────────────────────────────────────────
  ok(/typeof window === 'undefined'/.test(collectorCode), 'در SSR بی‌اثر است');
  const moduleLevel = collectorCode.split('export function initRum')[0] ?? '';
  ok(!/\bwindow\.|\bdocument\.|\bnavigator\./.test(moduleLevel), 'در سطح ماژول هیچ دسترسی به مرورگر نیست');
  ok(/NEXT_PUBLIC_RUM_ENABLED !== '1'/.test(collectorCode), 'جمع‌آوری فقط با NEXT_PUBLIC_RUM_ENABLED=1 فعال می‌شود');
  ok(/let initialized = false/.test(collectorCode) && /if \(initialized\) return/.test(collectorCode), 'جمع‌آورنده idempotent است');

  // ── ۵) مسیر API: اعتبارسنجی، بدون دیتابیس، ۲۰۴ و ۴۰۵ ──────────────────
  ok(!/from '@\/db'|from "drizzle-orm"|from 'pg'/.test(perfCode), 'مسیر perf هیچ import دیتابیسی ندارد');
  ok(/from 'zod'/.test(perfCode), 'ورودی با zod اعتبارسنجی می‌شود');
  ok(/\.strict\(\)/.test(perfCode), 'schema اکید است — کلید اضافه رد می‌شود');
  ok(/z\.number\(\)\.nonnegative\(\)/.test(perfCode), 'مقادیر عددی غیرمنفی الزامی است');
  ok(/max\(MAX\)/.test(perfCode) && /const MAX = 200/.test(perfCode), 'سقف طول route برابر ۲۰۰ کاراکتر است');
  ok(/status: 204/.test(perfCode), 'پاسخ بدنهٔ معتبر ۲۰۴ است');
  ok(/status: 405/.test(perfCode), 'GET روی این مسیر ۴۰۵ می‌دهد');
  ok(/msg: 'rum'/.test(perfCode), 'لاگ خط JSON با msg=rum نوشته می‌شود');
  ok(!/\bconsole\.log\(/.test(perfCode.replace(/console\.log\(\s*JSON\.stringify\(/g, '')), 'فقط یک خط لاگ JSON نوشته می‌شود');

  // ── ۶) کامپوننت کلاینت و mount در layout ─────────────────────────────────
  ok(/^'use client'/.test(component.trim()), 'کامپوننت RumCollector کلاینت است');
  ok(/initRum\(\)/.test(component) && /useEffect/.test(component), 'کامپوننت در useEffect جمع‌آورنده را راه می‌اندازد');
  ok(/return null/.test(component), 'کامپوننت هیچ خروجی رندر نمی‌کند');
  ok(/import RumCollector from '@\/components\/RumCollector'/.test(layout), 'layout کامپوننت را import می‌کند');
  ok(/<RumCollector \/>/.test(layout), 'layout کامپوننت را mount می‌کند');

  // ── ۷) آستانه‌ها ─────────────────────────────────────────────────────────
  ok(thresholds.percentile === 75, 'صدک آستانه p75 است');
  ok(!!thresholds.source && /^https?:\/\//.test(thresholds.source), 'منبع آستانه‌ها یک لینک است');
  ok(thresholds.thresholds.lcp?.value === 2500, 'آستانهٔ LCP برابر ۲۵۰۰ms است');
  ok(thresholds.thresholds.inp?.value === 200, 'آستانهٔ INP برابر ۲۰۰ms است');
  ok(thresholds.thresholds.cls?.value === 0.1, 'آستانهٔ CLS برابر ۰٫۱ است');
  for (const metric of ['lcp', 'cls', 'inp']) {
    ok(!!thresholds.thresholds[metric]?.unit, `واحد متریک «${metric}» تعریف شده است`);
  }

  console.log(`✓ rum-guard — ${okCount} ادعا`);
}

main().catch((err) => { console.error(err); process.exit(1); });
