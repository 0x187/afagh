#!/usr/bin/env tsx
/**
 * هارنس بار HTTP برای Route Handlerها و Server Actionهای afagh-next.
 *
 * فقط از ماژولهای استاندارد Node استفاده میکند (بدون وابستگی تازه:
 * autocannon نصب نیست). تعداد workerهای همزمان با keep-alive agent مشخص
 * میشود و زمانسنجی هر درخواست با performance.now() انجام میشود.
 *
 * اجرا:
 *   npx tsx scripts/http-load-run.mts --help
 *   LOAD_URL=http://127.0.0.1:8080 npx tsx scripts/http-load-run.mts
 *
 * ⚠️ بارسنجی فقط روی سرور/دیتابیس غیرproduction مجاز است.
 *    محافظ میزبان: b.afagh.ac.ir و 100.70.187.120 مسدوداند مگر
 *    ALLOW_PROD_LOAD=1 صریحاً تنظیم شده باشد (کد خروج 2).
 */
import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { summarize } from './lib/bench-stats.mjs';

const HELP = `
📊 هارنس بار HTTP — afagh-next

استفاده:
  npx tsx scripts/http-load-run.mts [options]

گزینهها:
  -h, --help    نمایش همین راهنما و خروج

متغیرهای محیطی:
  LOAD_URL            الزامی   آدرس مقصد، مثال: http://127.0.0.1:8080
  LOAD_DURATION_SEC   پیشفرض 30   مدت ناحیهٔ اندازهگیری (ثانیه)
  LOAD_CONNECTIONS    پیشفرض 10   تعداد worker/اتصال همزمان
  LOAD_WARMUP         پیشفرض 3    مدت گرمکردن پیش از اندازهگیری (ثانیه)
  LOAD_PATHS          پیشفرض /login  فهرست مسیرها جدا شده با کاما
  LOAD_COOKIE         اختیاری  مقدار خام هدر Cookie، مثال: token=<hex>
  LOAD_OUT            پیشفرض benchmarks/http-load.json   مسیر خروجی JSON

خروجی JSON: url, paths, durationSec, connections, warmupSec, count,
errorRate/non2xxRate (کسر ۰ تا ۱)، mean, sd, p50, p90, p95, p99 (همه به ms)،
capturedAt, nodeVersion.

⚠️ محافظ: میزبان b.afagh.ac.ir یا 100.70.187.120 بدون ALLOW_PROD_LOAD=1
   مسدود است. تشخیص رگرسیون نیازمند مقایسه با baseline است؛ CV فقط کیفیت
   اندازهگیری را نشان میدهد، نه رگرسیون را.
`.trim();

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

const die = (message: string, code = 2): never => {
  console.error(`❌ ${message}`);
  process.exit(code);
};

function envNumber(name: string, fallback: number, opts: { integer?: boolean; min?: number } = {}): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) die(`${name} نامعتبر است: «${raw}» (باید عدد باشد).`);
  if (opts.integer && !Number.isInteger(value)) die(`${name} نامعتبر است: «${raw}» (باید عدد صحیح باشد).`);
  if (opts.min !== undefined && value < opts.min) die(`${name} نامعتبر است: «${raw}» (باید ≥ ${opts.min} باشد).`);
  return value;
}

// ── پیکربندی و محافظ ────────────────────────────────────────────────────────
const LOAD_URL = (process.env.LOAD_URL ?? '').trim();
if (!LOAD_URL) die('LOAD_URL الزامی است، مثال: LOAD_URL=http://127.0.0.1:8080');

function parseBase(raw: string): URL {
  try {
    return new URL(raw);
  } catch {
    console.error(`❌ LOAD_URL نامعتبر است: «${raw}»`);
    process.exit(2);
  }
}
const base = parseBase(LOAD_URL);
if (base.protocol !== 'http:' && base.protocol !== 'https:') {
  die(`LOAD_URL فقط میتواند http یا https باشد: «${LOAD_URL}»`);
}

const HOST = base.hostname.toLowerCase();
const PROD_HOSTS = new Set(['b.afagh.ac.ir', '100.70.187.120']);
if (PROD_HOSTS.has(HOST) && process.env.ALLOW_PROD_LOAD !== '1') {
  console.error('⛔ محافظ production: بارسنجی روی میزبان production ممنوع است.');
  console.error(`   LOAD_URL host = ${HOST}`);
  console.error('   از یک سرور محلی/غیرproduction استفاده کنید یا در صورت آگاهی کامل ALLOW_PROD_LOAD=1 تنظیم نمایید.');
  process.exit(2);
}

const DURATION_SEC = envNumber('LOAD_DURATION_SEC', 30, { min: 0.001 });
const CONNECTIONS = envNumber('LOAD_CONNECTIONS', 10, { integer: true, min: 1 });
const WARMUP_SEC = envNumber('LOAD_WARMUP', 3, { min: 0 });
const PATHS = (process.env.LOAD_PATHS ?? '/login')
  .split(',')
  .map((p) => p.trim())
  .filter(Boolean)
  .map((p) => (p.startsWith('/') ? p : `/${p}`));
if (PATHS.length === 0) die('LOAD_PATHS حداقل باید یک مسیر داشته باشد.');
const COOKIE = (process.env.LOAD_COOKIE ?? '').trim();
// چند اجرای متوالی: نویز میزبان با میانه/توزیع بهتر دیده می شود؛ پیش فرض ۱ (سریع).
const RUNS = Math.max(1, Math.floor(envNumber('LOAD_RUNS', 1, { min: 1 })));
const OUT = (process.env.LOAD_OUT ?? 'benchmarks/http-load.json').trim();
if (!OUT) die('LOAD_OUT نمیتواند خالی باشد.');

const REQUEST_TIMEOUT_MS = 10_000;
const PREFIX = base.origin + base.pathname.replace(/\/+$/, '');
const buildUrl = (path: string): string => PREFIX + path;
const HEADERS: Record<string, string> = COOKIE ? { Cookie: COOKIE } : {};

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: CONNECTIONS, maxFreeSockets: CONNECTIONS });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: CONNECTIONS, maxFreeSockets: CONNECTIONS });
const agentFor = (url: string): http.Agent | https.Agent => (url.startsWith('https:') ? httpsAgent : httpAgent);

type Result = { ms: number; status: number | null; error: string | null };

function requestOnce(target: string): Promise<Result> {
  return new Promise((resolve) => {
    const started = performance.now();
    const mod = target.startsWith('https:') ? https : http;
    const req = mod.request(target, { method: 'GET', headers: HEADERS, agent: agentFor(target) }, (res) => {
      const status = res.statusCode ?? null;
      res.resume();
      res.on('end', () => resolve({ ms: performance.now() - started, status, error: null }));
      res.on('error', (e) => resolve({ ms: performance.now() - started, status, error: String(e?.message ?? e) }));
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error(`timeout ${REQUEST_TIMEOUT_MS}ms`)));
    req.on('error', (e) => resolve({ ms: performance.now() - started, status: null, error: String(e?.message ?? e) }));
    req.end();
  });
}

type Acc = { count: number; errors: number; non2xx: number; samples: number[] };

const emptyAcc = (): Acc => ({ count: 0, errors: 0, non2xx: 0, samples: [] });

function record(acc: Acc, result: Result): void {
  acc.count++;
  if (result.error !== null) {
    acc.errors++;
    return;
  }
  acc.samples.push(result.ms);
  if (result.status === null || result.status < 200 || result.status >= 300) acc.non2xx++;
}

async function phase(deadline: number, acc: Acc | null, perPath: Map<string, Acc> | null): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: CONNECTIONS }, async () => {
    while (Date.now() < deadline) {
      const path = PATHS[cursor++ % PATHS.length];
      const result = await requestOnce(buildUrl(path));
      if (acc) record(acc, result);
      if (perPath) {
        // هر مسیر سبد جدا دارد؛ بدون آن، میانگین یک مسیر کند در همه پنهان می شود.
        let bucket = perPath.get(path);
        if (!bucket) {
          bucket = emptyAcc();
          perPath.set(path, bucket);
        }
        record(bucket, result);
      }
    }
  });
  await Promise.all(workers);
}

const percentile = (sorted: number[], p: number): number =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] : 0;
const round = (n: number): number => Math.round(n * 1000) / 1000;
// نرها کسرند و باید با دقت بالاتری ذخیره شوند؛ گرد ۳رقمیِ ms یک خطا در ۱۰۰۰۰
// درخواست (0.0001) را به صفر تبدیل میکند و آمار گمراهکننده میشود.
const roundRate = (n: number): number => Math.round(n * 1_000_000) / 1_000_000;

async function main(): Promise<void> {
  console.log(`🚀 بار HTTP: ${LOAD_URL} · مسیرها: ${PATHS.join(', ')}`);
  console.log(`   مدت=${DURATION_SEC}s · اتصالها=${CONNECTIONS} · گرمکردن=${WARMUP_SEC}s`);

  const acc = emptyAcc();
  const perPath = new Map<string, Acc>();
  try {
    if (WARMUP_SEC > 0) {
      console.log('♨️  گرمکردن (خارج از ناحیهٔ اندازهگیری)...');
      await phase(Date.now() + WARMUP_SEC * 1000, null, null);
    }
    console.log('📏 اندازهگیری...');
    for (let run = 0; run < RUNS; run++) {
      if (RUNS > 1) console.log(`📏 اجرای ${run + 1}/${RUNS}...`);
      await phase(Date.now() + DURATION_SEC * 1000, acc, perPath);
    }
  } finally {
    httpAgent.destroy();
    httpsAgent.destroy();
  }

  const sorted = [...acc.samples].sort((a, b) => a - b);
  const mean = sorted.length ? sorted.reduce((s, x) => s + x, 0) / sorted.length : 0;
  const sd = sorted.length > 1
    ? Math.sqrt(sorted.reduce((s, x) => s + (x - mean) ** 2, 0) / (sorted.length - 1))
    : 0;

  const rate = (numerator: number, denominator: number): number =>
    denominator ? roundRate(numerator / denominator) : 0;

  // ردیف های استاندارد: یکی برای هر مسیر + یکی برای کل. بدون ردیف مسیر، یک مسیر کند
  // در میانگین کل گم می شود.
  const rows: ReturnType<typeof summarize>[] = [];
  for (const path of PATHS) {
    const bucket = perPath.get(path);
    if (!bucket || bucket.samples.length === 0) continue;
    rows.push(summarize(`http:${path}`, bucket.samples, {
      path,
      count: bucket.count,
      runs: RUNS,
      connections: CONNECTIONS,
      errorRate: rate(bucket.errors, bucket.count),
      non2xxRate: rate(bucket.non2xx, bucket.count),
    }));
  }
  if (acc.samples.length > 0) {
    rows.push(summarize('http:all', acc.samples, {
      paths: PATHS,
      count: acc.count,
      runs: RUNS,
      connections: CONNECTIONS,
      errorRate: rate(acc.errors, acc.count),
      non2xxRate: rate(acc.non2xx, acc.count),
    }));
  }

  const summary = {
    url: LOAD_URL,
    paths: PATHS,
    durationSec: DURATION_SEC,
    connections: CONNECTIONS,
    warmupSec: WARMUP_SEC,
    count: acc.count,
    errorRate: acc.count ? roundRate(acc.errors / acc.count) : 0,
    non2xxRate: acc.count ? roundRate(acc.non2xx / acc.count) : 0,
    mean: round(mean),
    sd: round(sd),
    p50: round(percentile(sorted, 0.5)),
    p90: round(percentile(sorted, 0.9)),
    p95: round(percentile(sorted, 0.95)),
    p99: round(percentile(sorted, 0.99)),
    capturedAt: new Date().toISOString(),
    nodeVersion: process.version,
    runs: RUNS,
    rows,
  };

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log('\n📊 خلاصهٔ بار HTTP');
  console.log(`   درخواستها: ${summary.count} · خطاها: ${acc.errors} (${(summary.errorRate * 100).toFixed(2)}%) · غیر 2xx: ${acc.non2xx} (${(summary.non2xxRate * 100).toFixed(2)}%)`);
  console.log(`   تأخیر (ms): mean=${summary.mean} · sd=${summary.sd} · p50=${summary.p50} · p90=${summary.p90} · p95=${summary.p95} · p99=${summary.p99}`);
  console.log(`   📄 خروجی JSON: ${OUT}`);
  console.log('⚠️ هشدار: تشخیص رگرسیون نیازمند مقایسه با baseline است؛ CV فقط کیفیت اندازهگیری را نشان میدهد و رگرسیون را تشخیص نمیدهد.');

  for (const row of rows) {
    console.log(`   ${row.label.padEnd(22)} p95=${row.p95.toFixed(1)}ms p99=${row.p99.toFixed(1)}ms n=${row.samples}`);
  }

  if (summary.count === 0 || acc.errors === summary.count) {
    console.error('❌ هیچ پاسخی از سرور دریافت نشد (خطای اتصال). LOAD_URL و وضعیت سرور را بررسی کنید.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('❌ اجرای هارنس بار با خطا مواجه شد:', error instanceof Error ? error.message : String(error));
  httpAgent.destroy();
  httpsAgent.destroy();
  process.exitCode = 1;
});
