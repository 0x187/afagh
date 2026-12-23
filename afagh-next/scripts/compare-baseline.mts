#!/usr/bin/env tsx
/**
 * مقایسهٔ خروجی بنچمارک با baseline — دروازهٔ تشخیص رگرسیون در CI.
 *
 * نکتهٔ آماری: CV scale-invariant است و کندی ۱٪/۱۰٪ را نمی‌بیند؛ gate CV فقط کیفیت
 * اندازه‌گیری است. تشخیص رگرسیون‌ها از مقایسهٔ mean/p50/p95 با baseline است.
 * مقایسهٔ dev↔runner تقریبی است؛ baseline فقط signal است و حالت warn-only پیش‌فرض است.
 *
 * اجرا:
 *   npm run bench:compare -- --current /tmp/current.json --metric mean --max-regression 10 --warn-only
 *   npm run bench:compare -- --current micro.json,db.json,http.json --strict
 *   npm run bench:compare -- --strict        # رگرسیون → exit 1
 *
 * چند فایلی: --current می‌تواند چند بار بیاید یا با کاما جدا شود؛ ردیف‌ها بر اساس
 * label ادغام می‌شوند. متادیتای محیط از اولین فایلی که meta دارد برداشته می‌شود.
 *
 * سازگاری محیط (baseline v2): اگر هر دو طرف پاکت {schemaVersion, meta, rows} باشند،
 * اثر انگشت دیتاست و seed بررسی می‌شود؛ ناسازگاری دیتاست مقایسه را نامعتبر می‌کند
 * (exit 2) مگر --allow-env-mismatch بدهید. تفاوت میزبان/نسخهٔ Node/PostgreSQL فقط
 * هشدار است. فایل آرایه‌ای قدیمی هم پشتیبانی می‌شود (بدون بررسی محیط).
 *
 * خروجی: 0 = بدون رگرسیون (یا حالت warn-only) · 1 = رگرسیون در حالت strict · 2 = ورودی نامعتبر (fail-closed).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Metric = 'p50' | 'p95' | 'mean';
const METRICS: Metric[] = ['p50', 'p95', 'mean'];
type Row = { label: string; value: number; rawCv?: number; cv?: number; unit?: string };
type Meta = Record<string, unknown>;
type Loaded = { rows: Row[]; meta: Meta | null };

const die = (message: string): never => {
  console.error(`❌ ${message}`);
  process.exit(2);
};

// ── پارس آرگومان‌ها ────────────────────────────────────────────────────────
let baselinePath = 'benchmarks/baseline.json';
const currentPaths: string[] = [];
let metric: Metric = 'mean';
let maxRegression = 10;
let allowEnvMismatch = false;
let strictNoise = false;
// آستانهٔ نویز: ردیفی که اندازه‌گیری‌اش این‌قدر پراکنده است، شایستهٔ «حکم رگرسیون» نیست.
const NOISE_LIMIT = Number(process.env.BENCH_NOISE_LIMIT || 0.10);
// نویز ردیفهای زمانسنجی با CV مقاوم (MAD) سنجیده میشود؛ برای ردیفهای شمارشی
// (unit=count) که MAD صفر میشود، rawCv ملاک است.
const noiseOf = (row: Row): number | undefined => (row.unit === 'count' ? row.rawCv : (row.cv ?? row.rawCv));
let strict = false; // پیش‌فرض warn-only

const addCurrent = (value: string): void => {
  for (const part of value.split(',')) {
    const trimmed = part.trim();
    if (trimmed) currentPaths.push(trimmed);
  }
};

if (process.env.BENCH_OUT) addCurrent(process.env.BENCH_OUT);

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const flag = argv[i];
  if (flag === '--warn-only') { strict = false; continue; }
  if (flag === '--strict') { strict = true; continue; }
  if (flag === '--allow-env-mismatch') { allowEnvMismatch = true; continue; }
  if (flag === '--strict-noise') { strictNoise = true; continue; }
  if (flag === '--baseline' || flag === '--current' || flag === '--metric' || flag === '--max-regression') {
    const value = argv[++i];
    if (!value || value.startsWith('--')) die(`مقدار ${flag} مشخص نشد.`);
    if (flag === '--baseline') baselinePath = value;
    else if (flag === '--current') addCurrent(value);
    else if (flag === '--metric') {
      if (!METRICS.includes(value as Metric)) die(`--metric نامعتبر است: ${value} (مجاز: ${METRICS.join(', ')}).`);
      metric = value as Metric;
    } else {
      const n = Number(value);
      if (!Number.isFinite(n)) die(`--max-regression نامعتبر است: ${value}`);
      maxRegression = n;
    }
    continue;
  }
  die(`آرگومان ناشناخته: ${flag}`);
}
if (currentPaths.length === 0) die('مسیر خروجی فعلی مشخص نشد: --current یا متغیر BENCH_OUT الزامی است.');

// ── خواندن fail-closed ────────────────────────────────────────────────────
function loadRows(path: string, role: string, positiveOnly: boolean): Loaded {
  if (!existsSync(path)) die(`فایل ${role} یافت نشد: ${resolve(path)}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    die(`فایل ${role} JSON معتبر نیست: ${resolve(path)} (${error instanceof Error ? error.message : String(error)})`);
  }
  // پاکت v2: { schemaVersion, meta, rows } — وگرنه آرایهٔ قدیمی.
  const envelope = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as { rows?: unknown; meta?: unknown })
    : null;
  const rawRows = envelope ? envelope.rows : parsed;
  const meta: Meta | null = envelope && envelope.meta && typeof envelope.meta === 'object'
    ? (envelope.meta as Meta)
    : null;
  if (!Array.isArray(rawRows) || rawRows.length === 0) die(`فایل ${role} خالی یا آرایه نیست: ${resolve(path)}`);

  const seen = new Set<string>();
  const rows = rawRows.map((item: unknown, index: number) => {
    if (typeof item !== 'object' || item === null) die(`ردیف ${index} در فایل ${role} شیء نیست.`);
    const record = item as Record<string, unknown>;
    if (typeof record.label !== 'string' || record.label.trim() === '') {
      die(`ردیف ${index} در فایل ${role} فاقد label معتبر است.`);
    }
    if (seen.has(record.label)) die(`label تکراری در فایل ${role}: ${record.label}`);
    seen.add(record.label);
    const value = record[metric];
    if (typeof value !== 'number' || !Number.isFinite(value) || (positiveOnly && value <= 0)) {
      die(`مقدار ${metric} برای «${record.label}» در فایل ${role} نامعتبر است: ${String(value)}`);
    }
    const rawCv = typeof record.rawCv === 'number' && Number.isFinite(record.rawCv) ? record.rawCv : undefined;
    const cv = typeof record.cv === 'number' && Number.isFinite(record.cv) ? record.cv : undefined;
    const unit = typeof record.unit === 'string' ? record.unit : undefined;
    return { label: record.label, value, rawCv, cv, unit };
  });
  return { rows, meta };
}

const baselineLoaded = loadRows(baselinePath, 'baseline', true);
const baselineRows = baselineLoaded.rows;

// ── ادغام چند فایل خروجی (micro + db + http + sql) ────────────────────────
const currentLabelOwner = new Map<string, string>();
const currentRows: Row[] = [];
let currentMeta: Meta | null = null;

for (const path of currentPaths) {
  const loaded = loadRows(path, `current(${path})`, false);
  if (!currentMeta && loaded.meta) currentMeta = loaded.meta;
  for (const row of loaded.rows) {
    const owner = currentLabelOwner.get(row.label);
    if (owner) die(`label «${row.label}» در دو فایل خروجی تکرار شده است: ${owner} و ${path}`);
    currentLabelOwner.set(row.label, path);
    currentRows.push(row);
  }
}

const baselineByLabel = new Map(baselineRows.map(row => [row.label, row.value]));

// ── سازگاری محیط (baseline v2) ────────────────────────────────────────────
const getPath = (source: unknown, path: string): unknown => {
  let cursor: unknown = source;
  for (const key of path.split('.')) {
    if (cursor === null || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return cursor;
};

function envCheck(base: Meta | null, current: Meta | null): { blocking: string[]; warnings: string[] } {
  const blocking: string[] = [];
  const warnings: string[] = [];

  if (!base || !current) {
    warnings.push('یکی از دو فایل متادیتای محیط ندارد (baseline قدیمی یا خروجی خام) — بررسی سازگاری انجام نشد.');
    return { blocking, warnings };
  }

  // تفاوت دیتاست یعنی حجم/شکل داده عوض شده؛ مقایسه زمان بی معنا است.
  const baseFp = getPath(base, 'dataset.fingerprint');
  const curFp = getPath(current, 'dataset.fingerprint');
  if (typeof baseFp === 'string' && typeof curFp === 'string' && baseFp !== curFp) {
    blocking.push(`اثر انگشت دیتاست متفاوت است (baseline=${baseFp} · current=${curFp})`);
  }

  if ((typeof baseFp === 'string') !== (typeof curFp === 'string')) {
    warnings.push('اثر انگشت دیتاست فقط در یکی از دو فایل ثبت شده — بررسی سازگاری داده انجام نشد.');
  }

  const baseSeed = getPath(base, 'dataset.seed');
  const curSeed = getPath(current, 'dataset.seed');
  if (typeof baseSeed === 'number' && typeof curSeed === 'number' && baseSeed !== curSeed) {
    blocking.push(`seed دیتاست متفاوت است (baseline=${baseSeed} · current=${curSeed})`);
  }

  const basePg = getPath(base, 'db.version');
  const curPg = getPath(current, 'db.version');
  if (typeof basePg === 'string' && typeof curPg === 'string' && basePg.split('.')[0] !== curPg.split('.')[0]) {
    warnings.push(`نسخه major PostgreSQL متفاوت است (${basePg} ↔ ${curPg})`);
  }

  const baseNode = getPath(base, 'runtime.node');
  const curNode = getPath(current, 'runtime.node');
  if (typeof baseNode === 'string' && typeof curNode === 'string' && baseNode.split('.')[0] !== curNode.split('.')[0]) {
    warnings.push(`نسخه major Node متفاوت است (${baseNode} ↔ ${curNode})`);
  }

  const baseHost = getPath(base, 'host.hostname');
  const curHost = getPath(current, 'host.hostname');
  if (typeof baseHost === 'string' && typeof curHost === 'string' && baseHost !== curHost) {
    warnings.push(`میزبان متفاوت است (${baseHost} ↔ ${curHost}) — مقایسه تقریبی است`);
  }

  return { blocking, warnings };
}

const env = envCheck(baselineLoaded.meta, currentMeta);
if (env.blocking.length > 0) {
  if (allowEnvMismatch) {
    console.log('⚠ ناسازگاری محیط نادیده گرفته شد (--allow-env-mismatch):');
    for (const item of env.blocking) console.log(`   • ${item}`);
  } else {
    console.error('❌ مقایسه نامعتبر است — دیتاست یا محیط تغییر کرده:');
    for (const item of env.blocking) console.error(`   • ${item}`);
    console.error('   baseline را با همان دیتاست بازسازی کنید: npm run bench:baseline -- --force');
    console.error('   یا در صورت آگاهی کامل --allow-env-mismatch بدهید.');
    process.exit(2);
  }
}
for (const item of env.warnings) console.log(`⚠ ${item}`);

const baseSha = getPath(baselineLoaded.meta, 'git.shortSha');
const curSha = getPath(currentMeta, 'git.shortSha');
if (typeof baseSha === 'string' && typeof curSha === 'string') {
  console.log(`   git: ${baseSha} → ${curSha}`);
}

// ── جدول مقایسه ───────────────────────────────────────────────────────────
const mode = strict ? 'strict' : 'warn-only';
console.log(`\n📊 مقایسهٔ بنچمارک — متریک: ${metric} · آستانهٔ رگرسیون: ${maxRegression}% · حالت: ${mode}`);
console.log(`   baseline: ${resolve(baselinePath)}`);
for (const path of currentPaths) console.log(`   current : ${resolve(path)}`);
console.log(`   ردیف‌ها: ${currentRows.length} (${currentLabelOwner.size} از فایل‌های فعلی)`);
console.log('');
console.log(`برچسب${' '.repeat(14)}baseline(ms)${' '.repeat(3)}current(ms)${' '.repeat(4)}تغییر٪     وضعیت`);
console.log('─'.repeat(76));

let regressions = 0;
let withoutBaseline = 0;
let noiseSkipped = 0;
for (const row of currentRows) {
  const base = baselineByLabel.get(row.label);
  if (base === undefined) {
    withoutBaseline++;
    console.log(
      `${row.label.padEnd(20)}${'—'.padStart(13)}  ${row.value.toFixed(3).padStart(11)}  ${'—'.padStart(9)}   ⚠ بدون baseline`,
    );
    continue;
  }
  // کندی = مثبت؛ بهبود (منفی) مشکلی نیست.
  // baseline صفر (مثلاً pool:waits=0) نمیتواند مخرج تقسیم شود؛ هر مقدار مثبت
  // در مقابل صفر، ۱۰۰٪ رگرسیون محسوب میشود و صفر در برابر صفر تغییری ندارد.
  const change = base === 0 ? (row.value === 0 ? 0 : 100) : ((row.value - base) / base) * 100;
  const over = change > maxRegression;
  // اگر خود اندازه‌گیری پرنویز باشد، «رگرسیون» گفتن از داده فراتر رفتن است.
  const noiseValue = noiseOf(row);
  const noisy = noiseValue !== undefined && noiseValue > NOISE_LIMIT;
  const excludedAsNoise = over && noisy && !strictNoise;
  if (excludedAsNoise) noiseSkipped++;
  else if (over) regressions++;
  const status = !over
    ? '✅'
    : excludedAsNoise
      ? '⚠ پرنویز (نامعتبر)'
      : strict
        ? '❌ رگرسیون'
        : '⚠ رگرسیون';
  const pct = `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`;
  console.log(
    `${row.label.padEnd(20)}${base.toFixed(3).padStart(13)}  ${row.value.toFixed(3).padStart(11)}  ${pct.padStart(9)}   ${status}`,
  );
}
console.log('─'.repeat(76));

const noisyRows = currentRows.filter(row => { const n = noiseOf(row); return n !== undefined && n > NOISE_LIMIT; });
if (noisyRows.length > 0) {
  console.log(`⚠ ${noisyRows.length} مورد: اندازه‌گیری فعلی پرنویز است؛ مقایسه ممکن است قابل‌اتکا نباشد (cv > 10%؛ این ردیف‌ها در gate حساب نمی‌شوند مگر --strict-noise).`);
}

if (withoutBaseline > 0) {
  console.log(`⚠ ${withoutBaseline} بنچمارک جدید بدون baseline یافت شد؛ از مقایسه صرف‌نظر شد (exit 0).`);
}
console.log(`خلاصه: ${regressions} رگرسیون · ${withoutBaseline} بدون baseline · حالت ${mode}`);
console.log(`ℹ مقایسه بر اساس ${metric} است، نه CV. مقایسهٔ dev↔runner تقریبی است؛ baseline فقط signal است و حالت warn-only پیش‌فرض است؛ CV کیفیت اندازه‌گیری است، رگرسیون با mean/p50 سنجیده می‌شود.`);

if (noiseSkipped > 0) {
  console.log(`⚠ ${noiseSkipped} ردیف به دلیل پرنویزی (cv > ${(NOISE_LIMIT * 100).toFixed(0)}%) در gate حساب نشد؛ برای اعمال اجباری: --strict-noise`);
}

if (regressions === 0) process.exit(0);
if (strict) {
  console.error(`❌ ${regressions} رگرسیون بالای آستانهٔ ${maxRegression}% — دروازهٔ CI شکست خورد (exit 1).`);
  process.exit(1);
}
console.log(`⚠ هشدار: ${regressions} رگرسیون بالای آستانهٔ ${maxRegression}% ثبت شد، ولی حالت warn-only است (exit 0).`);
console.log('   برای شکست دادن CI از --strict استفاده کنید.');
process.exit(0);
