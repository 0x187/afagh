#!/usr/bin/env node
/**
 * بنچمارک فشار pool اتصال — «bench:pool».
 *
 * چرا: latency سطح پروتکل (pgbench) فقط میانگین میدهد و نمیداند اتصالات اپ در
 * زیر بار چقدر درگیرند یا آیا صف انتظار تشکیل شده است. این اسکریپت یک نردبان
 * concurrency اجرا میکند و همزمان pg_stat_activity را نمونهگیری میکند.
 *
 * اجرا:
 *   DATABASE_URL=postgres://…/afagh_bench \
 *     BENCH_POOL_CLIENTS=5,10,20,40 BENCH_POOL_ITERATIONS=200 \
 *     BENCH_OUT=/tmp/pool.json node scripts/bench-pool.mjs
 *
 * خروجی: ردیفهای استاندارد pool:latency · pool:active · pool:waits (اختیاری).
 * کد خروجی: 0 موفق · 1 خطای اجرا · 2 خطای پیکربندی/محافظ.
 */
import pg from 'pg';
import { performance } from 'node:perf_hooks';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { summarize } from './lib/bench-stats.mjs';

const die = (msg, code = 2) => { console.error(msg); process.exit(code); };

const DB_URL = (process.env.DATABASE_URL || '').trim();
if (!DB_URL) die('❌ DATABASE_URL الزامی است.');

const PROD_DB = 'afagh_db';
const PROD_ADDR = '100.70.187.120';
const allowProd = process.env.ALLOW_PROD_BENCH === '1';

let parsed;
try { parsed = new URL(DB_URL); } catch { die('❌ DATABASE_URL قابل تجزیه نیست.'); }
const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
const host = parsed.hostname;
if ((dbName === PROD_DB || host === PROD_ADDR) && !allowProd) {
  die(`⛔ دیتابیس production شناسایی شد (${dbName} @ ${host}) — اجرای bench ممنوع است.`);
}

const cli = (name, fallback) => {
  const raw = (process.env[name] ?? '').trim();
  return raw === '' ? fallback : raw;
};
const CLIENTS = cli('BENCH_POOL_CLIENTS', '5,10,20,40')
  .split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
if (CLIENTS.length === 0) die('❌ BENCH_POOL_CLIENTS نامعتبر است.');
const ITERATIONS = Math.max(1, Math.min(10_000, Number(cli('BENCH_POOL_ITERATIONS', '200')) || 200));
const POOL_MAX = Math.max(1, Math.min(100, Number(cli('BENCH_POOL_MAX', '20')) || 20));
const OUT = cli('BENCH_OUT', '');

console.log(`🔌 bench:pool · clients=${CLIENTS.join('/')} · iterations=${ITERATIONS} · pool.max=${POOL_MAX}`);

const monitor = new pg.Client({ connectionString: DB_URL, connectionTimeoutMillis: 5000 });
const pool = new pg.Pool({ connectionString: DB_URL, max: POOL_MAX, idleTimeoutMillis: 10_000 });

try {
  await monitor.connect();
  const identity = (await monitor.query(
    "SELECT current_database() AS db, coalesce(inet_server_addr()::text,'') AS addr",
  )).rows[0];
  if ((identity?.db === PROD_DB || identity?.addr?.startsWith(PROD_ADDR)) && !allowProd) {
    die(`⛔ production شناسایی شد: ${identity?.db} @ ${identity?.addr} — اجرا متوقف شد.`);
  }
  console.log(`✅ محیط bench: ${identity?.db} @ ${identity?.addr || '(محلی)'}`);

  const rows = [];
  const latencySamples = [];
  const activeSamples = [];
  const waitSamples = [];
  const ladder = [];

  for (const clients of CLIENTS) {
    let sampling = true;
    const sampleOnce = async () => {
      try {
        const r = await monitor.query(
          `SELECT count(*) FILTER (WHERE state = 'active')::int AS active,
                  count(*) FILTER (WHERE state = 'idle in transaction')::int AS idle_txn,
                  count(*) FILTER (WHERE state = 'active' AND wait_event_type IS NOT NULL)::int AS waiting
           FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`,
        );
        const s = r.rows[0];
        activeSamples.push(Number(s.active));
        waitSamples.push(Number(s.waiting));
      } catch { /* نمونهگیری نباید benchmark را بشکند */ }
    };
    const sampler = (async () => {
      while (sampling) {
        await sampleOnce();
        await new Promise((r) => setTimeout(r, 10));
      }
    })();

    const t0 = performance.now();
    const workers = Array.from({ length: clients }, async () => {
      const client = await pool.connect();
      try {
        for (let i = 0; i < ITERATIONS; i++) {
          const s = performance.now();
          await client.query('SELECT 1');
          latencySamples.push(performance.now() - s);
        }
      } finally {
        client.release();
      }
    });
    await Promise.all(workers);
    const elapsedMs = performance.now() - t0;
    sampling = false;
    await sampler;
    await sampleOnce();

    const p95 = latencySamples.slice().sort((a, b) => a - b)[Math.ceil(0.95 * latencySamples.length) - 1] ?? 0;
    ladder.push({ clients, elapsedMs, queries: clients * ITERATIONS, p95Ms: p95 });
    console.log(`  clients=${String(clients).padStart(2)} → ${clients * ITERATIONS} کوئری در ${(elapsedMs / 1000).toFixed(2)}s`);
  }

  rows.push(summarize('pool:latency', latencySamples, {
    label: 'pool:latency', unit: 'ms',
    clients: CLIENTS, iterations: ITERATIONS, poolMax: POOL_MAX,
    ladder,
    note: 'تأخیر SELECT 1 در نردبان concurrency؛ ردیف واحد نمایندهٔ تمام سطوح است.',
  }));

  if (activeSamples.some((x) => x > 0)) {
    rows.push(summarize('pool:active', activeSamples, {
      unit: 'count', service: 'postgres', source: 'pg_stat_activity',
      note: 'تعداد backends active روی دیتابیس bench هنگام فشار pool.',
    }));
  }
  if (waitSamples.some((x) => x > 0)) {
    rows.push(summarize('pool:waits', waitSamples, {
      unit: 'count', service: 'postgres', source: 'pg_stat_activity',
      note: 'تعداد جلسات دارای wait_event — صف انتظار/قفل.',
    }));
  } else {
    console.log('  ℹ pool:waits حذف شد (هیچ wait_event مشاهده نشد؛ صفر برای gate نامناسب است).');
  }

  for (const r of rows) {
    console.log(`  ${r.label.padEnd(14)} p50=${r.p50.toFixed(2)}${r.unit === 'ms' ? 'ms' : ''} p95=${r.p95.toFixed(2)} n=${r.samples}`);
  }

  if (OUT) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(rows, null, 2) + '\n');
    console.log(`📄 خروجی JSON: ${OUT}`);
  }
} finally {
  await pool.end().catch(() => {});
  await monitor.end().catch(() => {});
}
