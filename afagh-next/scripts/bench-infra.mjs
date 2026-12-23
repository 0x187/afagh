#!/usr/bin/env node
/**
 * بنچمارک زیرساخت — Redis، MinIO و PostgreSQL (اتصال/کوئری ساده).
 *
 * چرا: رگرسیون همیشه در کد نیست؛ گاهی pool اتصال اشباع می‌شود، Redis کند می‌شود یا
 * object storage کند پاسخ می‌دهد. این اسکریپت همان لایه‌ها را با ردیف‌های استاندارد
 * اندازه می‌گیرد تا در همان جدول compare دیده شوند.
 *
 * اجرا:
 *   REDIS_URL=redis://127.0.0.1:6379 \
 *   MINIO_ENDPOINT=127.0.0.1 MINIO_PORT=9000 MINIO_ACCESS_KEY=… MINIO_SECRET_KEY=… MINIO_BUCKET=afagh \
 *   DATABASE_URL=postgres://…/afagh_bench \
 *   node scripts/bench-infra.mjs --runs 5
 *
 * هر سرویسی که تنظیم نشده باشد فقط skip می‌شود (خطا نیست).
 * خروجی: BENCH_OUT (آرایهٔ ردیف) · کد 0 = بدون خطا · 1 = سرویس تنظیم‌شده ولی خراب.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { performance } from 'node:perf_hooks';
import { summarize } from './lib/bench-stats.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};

const RUNS = Math.min(50, Math.max(1, Number(opt('runs', 5)) || 5));
const OUT = (process.env.BENCH_OUT || '').trim();

const rows = [];
const problems = [];
const skipped = [];

async function measureRedis() {
  const url = process.env.REDIS_URL;
  if (!url) {
    skipped.push('redis: REDIS_URL تنظیم نشده');
    return;
  }

  let Redis;
  try {
    Redis = (await import('ioredis')).default;
  } catch {
    skipped.push('redis: پکیج ioredis نصب نیست');
    return;
  }

  const client = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 3000 });
  try {
    await client.connect();
    const samples = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      await client.ping();
      samples.push(performance.now() - t0);
    }
    rows.push(summarize('infra:redis-ping', samples, { service: 'redis', op: 'PING', runs: RUNS }));
  } catch (error) {
    problems.push(`redis: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await client.quit().catch(() => {});
  }
}

async function measureMinio() {
  const endpoint = process.env.MINIO_ENDPOINT;
  const accessKey = process.env.MINIO_ACCESS_KEY;
  const secretKey = process.env.MINIO_SECRET_KEY;
  const bucket = process.env.MINIO_BUCKET;
  if (!endpoint || !accessKey || !secretKey || !bucket) {
    skipped.push('minio: MINIO_ENDPOINT/ACCESS_KEY/SECRET_KEY/BUCKET کامل نیست');
    return;
  }

  let Minio;
  try {
    Minio = await import('minio');
  } catch {
    skipped.push('minio: پکیج minio نصب نیست');
    return;
  }

  const client = new Minio.Client({
    endPoint: endpoint,
    port: Number(process.env.MINIO_PORT || 9000),
    useSSL: process.env.MINIO_SSL === '1',
    accessKey,
    secretKey,
    // داخل Docker با هاست تکبرچسبی (مثلاً `minio`) virtual-host style کار نمیکند.
    pathStyle: process.env.MINIO_PATH_STYLE === '1',
  });

  const key = `bench/${Date.now()}-${Math.random().toString(16).slice(2)}.bin`;
  const payload = Buffer.alloc(64 * 1024, 7); // ۶۴KiB — کوچک ولی قابل اندازه‌گیری

  try {
    const put = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      await client.putObject(bucket, key, payload);
      put.push(performance.now() - t0);
    }
    rows.push(summarize('infra:minio-put', put, { service: 'minio', op: 'putObject', bytes: payload.length, runs: RUNS }));

    const get = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      const stream = await client.getObject(bucket, key);
      await new Promise((resolve, reject) => {
        stream.on('data', () => {});
        stream.on('end', resolve);
        stream.on('error', reject);
      });
      get.push(performance.now() - t0);
    }
    rows.push(summarize('infra:minio-get', get, { service: 'minio', op: 'getObject', bytes: payload.length, runs: RUNS }));
  } catch (error) {
    problems.push(`minio: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await client.removeObject(bucket, key).catch(() => {});
  }
}

async function measurePostgres() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    skipped.push('postgres: DATABASE_URL تنظیم نشده');
    return;
  }

  let pg;
  try {
    pg = (await import('pg')).default;
  } catch {
    skipped.push('postgres: پکیج pg در دسترس نیست');
    return;
  }

  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  try {
    const connectT0 = performance.now();
    await client.connect();
    const connectMs = performance.now() - connectT0;
    rows.push(summarize('infra:pg-connect', [connectMs], { service: 'postgres', op: 'connect', singleRun: true }));

    const samples = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      await client.query('SELECT 1');
      samples.push(performance.now() - t0);
    }
    rows.push(summarize('infra:pg-select1', samples, { service: 'postgres', op: 'SELECT 1', runs: RUNS }));
  } catch (error) {
    problems.push(`postgres: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await client.end().catch(() => {});
  }
}

console.log(`🔌 بنچمارک زیرساخت · runs=${RUNS}`);
await measureRedis();
await measureMinio();
await measurePostgres();

for (const note of skipped) console.log(`⏭  ${note}`);
for (const note of problems) console.error(`❌ ${note}`);

for (const row of rows) {
  console.log(`  ${row.label.padEnd(20)} p50=${row.p50.toFixed(2)}ms p95=${row.p95.toFixed(2)}ms n=${row.samples}`);
}

if (OUT && rows.length > 0) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(rows, null, 2) + '\n', 'utf8');
  console.log(`📄 خروجی JSON: ${OUT}`);
}

if (problems.length > 0) {
  console.error(`\n❌ ${problems.length} سرویس تنظیم‌شده پاسخ نداد.`);
  process.exit(1);
}
if (rows.length === 0) {
  console.log('\nℹ  هیچ سرویس زیرساختی اندازه‌گیری نشد (همه skip شدند).');
}
process.exit(0);
