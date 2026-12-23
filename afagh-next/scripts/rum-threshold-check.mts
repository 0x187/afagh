#!/usr/bin/env tsx
/**
 * دروازهٔ آستانهٔ Core Web Vitals بر پایهٔ دادهٔ میدانی (Field).
 *
 * دادهٔ RUM از مرورگر کاربران جمع می‌شود؛ هر نمونه شامل route/lcp/cls/inp است.
 * برای هر متریک، صدک p75 محاسبه و با آستانهٔ «خوب» مقایسه می‌شود:
 *   LCP ≤ 2500ms · INP ≤ 200ms · CLS ≤ 0.1   (منبع: https://web.dev/articles/vitals)
 *
 * اجرا:
 *   npx tsx scripts/rum-threshold-check.mts --current samples.json
 *   RUM_SAMPLES=samples.json npx tsx scripts/rum-threshold-check.mts
 *   npx tsx scripts/rum-threshold-check.mts --current samples.json --strict
 *
 * خروجی: 0 = بدون نقض (یا حالت warn-only) · 1 = نقض آستانه در حالت strict
 *        · 2 = ورودی نامعتبر/خالی/بدون نمونه (fail-closed).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Metric = 'lcp' | 'cls' | 'inp';

const METRICS: Metric[] = ['lcp', 'cls', 'inp'];
const METRIC_LABEL: Record<Metric, string> = {
  lcp: 'LCP (ms)',
  cls: 'CLS',
  inp: 'INP (ms)',
};

type Sample = { route: string; lcp?: number; cls?: number; inp?: number };
type ThresholdDef = { value: number; unit: string; label: string };
type ThresholdFile = {
  percentile: number;
  source: string;
  thresholds: Record<Metric, ThresholdDef>;
};

const HERE = dirname(fileURLToPath(import.meta.url));
const THRESHOLDS_PATH = resolve(HERE, '..', 'benchmarks', 'rum-thresholds.json');

const die = (message: string): never => {
  console.error(`❌ ${message}`);
  process.exit(2);
};

// ── پیکربندی ────────────────────────────────────────────────────────────────
let currentPath = process.env.RUM_SAMPLES ?? '';
let strict = false;

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const flag = argv[i];
  if (flag === '--strict') { strict = true; continue; }
  if (flag === '--warn-only') { strict = false; continue; }
  if (flag === '--current') {
    const value = argv[++i];
    if (!value || value.startsWith('--')) die('مقدار --current مشخص نشد.');
    currentPath = value;
    continue;
  }
  die(`آرگومان ناشناخته: ${flag}`);
}
if (!currentPath) die('مسیر نمونه‌ها مشخص نشد: --current یا متغیر RUM_SAMPLES الزامی است.');

// ── آستانه‌ها ───────────────────────────────────────────────────────────────
if (!existsSync(THRESHOLDS_PATH)) die(`فایل آستانه‌ها یافت نشد: ${THRESHOLDS_PATH}`);
let thresholds: ThresholdFile;
try {
  thresholds = JSON.parse(readFileSync(THRESHOLDS_PATH, 'utf8')) as ThresholdFile;
} catch (error) {
  die(`فایل آستانه‌ها JSON معتبر نیست: ${THRESHOLDS_PATH} (${error instanceof Error ? error.message : String(error)})`);
}
if (!thresholds?.thresholds || thresholds.percentile !== 75) {
  die('فایل آستانه‌ها معتبر نیست: کلید thresholds و percentile=75 لازم است.');
}
for (const metric of METRICS) {
  const def = thresholds.thresholds[metric];
  if (!def || typeof def.value !== 'number' || !Number.isFinite(def.value)) {
    die(`آستانهٔ «${metric}» در فایل آستانه‌ها نامعتبر یا غایب است.`);
  }
}

// ── نمونه‌ها ────────────────────────────────────────────────────────────────
if (!existsSync(currentPath)) die(`فایل نمونه‌ها یافت نشد: ${resolve(currentPath)}`);
let parsed: unknown;
try {
  parsed = JSON.parse(readFileSync(currentPath, 'utf8'));
} catch (error) {
  die(`فایل نمونه‌ها JSON معتبر نیست: ${resolve(currentPath)} (${error instanceof Error ? error.message : String(error)})`);
}
if (!Array.isArray(parsed) || parsed.length === 0) {
  die(`فایل نمونه‌ها خالی یا آرایه نیست: ${resolve(currentPath)}`);
}

const samples: Sample[] = [];
for (const [index, item] of parsed.entries()) {
  if (typeof item !== 'object' || item === null) die(`نمونهٔ ${index} شیء نیست.`);
  const record = item as Record<string, unknown>;
  if (typeof record.route !== 'string' || record.route.trim() === '') {
    die(`نمونهٔ ${index} فاقد route معتبر است.`);
  }
  // تکرار route طبیعی است: هر بار بارگذاری صفحه یک نمونهٔ جداگانه است.

  const sample: Sample = { route: record.route };
  for (const metric of METRICS) {
    const value = record[metric];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      die(`مقدار ${metric} در نمونهٔ ${index} نامعتبر است: ${String(value)}`);
    }
    sample[metric] = value;
  }
  samples.push(sample);
}
if (samples.length === 0) die('هیچ نمونهٔ معتبری یافت نشد.');

// ── محاسبهٔ p75 (روش nearest-rank) ──────────────────────────────────────────
const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
};

const p75 = thresholds.percentile;
const rows: { metric: Metric; value: number; limit: number; unit: string; ok: boolean; n: number }[] = [];

for (const metric of METRICS) {
  const values = samples.map((s) => s[metric]).filter((v): v is number => typeof v === 'number');
  const def = thresholds.thresholds[metric];
  if (values.length === 0) {
    // هیچ نمونه‌ای این متریک را ندارد — نمی‌توان قضاوت کرد.
    rows.push({ metric, value: NaN, limit: def.value, unit: def.unit, ok: true, n: 0 });
    continue;
  }
  const value = percentile(values, p75);
  rows.push({ metric, value, limit: def.value, unit: def.unit, ok: value <= def.value, n: values.length });
}

// ── گزارش ───────────────────────────────────────────────────────────────────
const mode = strict ? 'strict' : 'warn-only';
console.log(`\n📊 دروازهٔ Core Web Vitals (میدانی) — صدک p${p75} · حالت: ${mode}`);
console.log(`   آستانه‌ها: ${THRESHOLDS_PATH}`);
console.log(`   نمونه‌ها: ${resolve(currentPath)} (${samples.length} مسیر)`);
console.log('');
console.log(`متریک${' '.repeat(12)}p${p75}${' '.repeat(8)}آستانه${' '.repeat(8)}وضعیت${' '.repeat(6)}تعداد`);
console.log('─'.repeat(64));

let violations = 0;
for (const row of rows) {
  const value = row.n === 0 ? '—' : row.value.toFixed(row.metric === 'cls' ? 3 : 1);
  const status = row.n === 0 ? 'ℹ بدون نمونه' : row.ok ? '✅ خوب' : strict ? '❌ نقض' : '⚠ نقض';
  if (!row.ok) violations++;
  console.log(
    `${METRIC_LABEL[row.metric].padEnd(20)}${value.padStart(9)}  ${String(row.limit).padStart(8)}  ${status.padEnd(12)}${row.n}`,
  );
}
console.log('─'.repeat(64));

console.log(`ℹ منبع آستانه‌ها: ${thresholds.source}`);
console.log('ℹ این داده «میدانی» (Field) است — از مرورگر کاربران واقعی جمع شده؛ برای مقایسهٔ رگرسیون باید baseline داشته باشیم (مانند bench:compare).');

if (violations === 0) process.exit(0);
if (strict) {
  console.error(`❌ ${violations} متریک از آستانهٔ p${p75} عبور کرد — دروازهٔ CI شکست خورد (exit 1).`);
  process.exit(1);
}
console.log(`⚠ هشدار: ${violations} متریک از آستانهٔ p${p75} عبور کرد، ولی حالت warn-only است (exit 0).`);
console.log('   برای شکست دادن CI از --strict استفاده کنید.');
process.exit(0);
