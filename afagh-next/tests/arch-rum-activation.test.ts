/**
 * گارد F-P1-6: فعال‌سازی تدریجی RUM با حفظ گارد حریم خصوصی و آستانه‌های p75.
 * اجرا: npx tsx tests/arch-rum-activation.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.resolve(ROOT, '..', p), 'utf8');
let pass = 0;
const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); pass++; };

function main() {
  const dockerfile = read('afagh-next/Dockerfile');
  const compose = read('docker-compose.yml');
  const collector = read('afagh-next/src/lib/rum/collector.ts');
  const perf = read('afagh-next/src/app/api/perf/route.ts');
  const thresholds = JSON.parse(read('afagh-next/benchmarks/rum-thresholds.json'));

  // گیت کد (حریم خصوصی) دست‌نخورده
  ok(/NEXT_PUBLIC_RUM_ENABLED !== '1'/.test(collector), 'گارد Only-Opt-In کد RUM حفظ شده است');
  ok(!/document\.cookie|localStorage|userAgent/i.test(collector), 'جمع‌آورنده بی‌نام است');
  ok(/\.strict\(\)/.test(perf) && /status: 204/.test(perf), 'مسیر perf اکید و بدون پاسخ دارای داده است');

  // پیش‌فرض فعال‌سازی تدریجی در لایهٔ بیلد
  ok(/ARG NEXT_PUBLIC_RUM_ENABLED=1/.test(dockerfile), 'پیش‌فرض ARG بیلد RUM برابر ۱ است');
  ok(/NEXT_PUBLIC_RUM_ENABLED: \$\{NEXT_PUBLIC_RUM_ENABLED:-1\}/.test(compose),
    'پیش‌فرض بیلد آرگومان Compose RUM برابر ۱ است');

  // آستانه‌های p75
  ok(thresholds.percentile === 75, 'آستانه‌ها بر مبنای صدک p75اند');
  ok(thresholds.thresholds.lcp.value === 2500 && thresholds.thresholds.inp.value === 200
    && thresholds.thresholds.cls.value === 0.1, 'آستانه‌های LCP/INP/CLS مطابق Core Web Vitalsاند');

  console.log(`✓ arch-rum-activation — ${pass} ادعا`);
}

main();
