#!/usr/bin/env node
/**
 * اجرای ایمن بنچمارک SQL سطح پروتکل (pgbench) برای afagh-next.
 *
 * اجرا:  DATABASE_URL=… node scripts/pgbench-run.mjs [گزینهها]
 * مثال:  DATABASE_URL=postgres://…/afagh_bench TERM_ID=1405 \
 *          node scripts/pgbench-run.mjs --file=gate.sql --clients=20 --duration=60
 * ساخت یکبارهِ جدولهای pgbench (جدا از اجرای اصلی):
 *          node scripts/pgbench-run.mjs --init
 *
 * کد خروجی: 0 = موفقیت · 1 = خطای pgbench · 2 = خطای پیکربندی/محافظ.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const SCRIPTS = join(ROOT, 'scripts', 'pgbench');
const ALLOWED_SCRIPTS = new Set(['gate.sql', 'term_load.sql']);
const PROD_DB = 'afagh_db';
const PROD_ADDR = '100.70.187.120';

const fail = (msg) => { console.error(msg); process.exit(2); };
const num = (v, name, dflt, min = 1) => {
  if (v === undefined || v === '') return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) fail(`❌ ${name} باید عدد صحیح و ≥ ${min} باشد (دادهشده: ${v}).`);
  return n;
};

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`استفاده:
  DATABASE_URL=… node scripts/pgbench-run.mjs [گزینهها]

گزینهها:
  --init                   فقط جدولهای pgbench را میسازد (pgbench -i) و خارج میشود.
                           بدون این فلش، -i هرگز اجرا نمیشود.
  --file=NAME              gate.sql (پیشفرض) یا term_load.sql
  --clients=N              تعداد کلاینتها (پیشفرض ۲۰)
  --jobs=N                 تعداد رشتهها (پیشفرض ۴)
  --duration=N             مدت تست به ثانیه (پیشفرض ۶۰)
  --scale=N                scale factor (پیشفرض ۱)
  --mode=simple|extended|prepared    حالت پروتکل (پیشفرض simple)
  --term-id=N              شناسه ترم (پیشفرض: TERM_ID یا 1405)
  --staff-id=N             تثبیت استاد (پیشفرض: تصادفی ۱..۱۵۰۰)

متغیرهای محیطی:
  DATABASE_URL             الزامی؛ باید به دیتابیس bench اشاره کند.
  BENCH_DB                 نام دیتابیس هدف (پیشفرض afagh_bench)
  TERM_ID                  شناسه ترم (پیشفرض 1405)
  PGBENCH_CLIENTS/JOBS/DURATION/SCALE/SCRIPT   پیشفرض گزینههای بالا
  ALLOW_PROD_BENCH=1       تنها با آگاهی کامل، عبور از محافظ production
  BENCH_SQL_OUT            مسیر ذخیره خلاصه JSON (اختیاری)

قوانین ایمنی:
  • محافظ production پیش از هر اجرا، هویت دیتابیس را با psql بررسی میکند.
  • pgbench -i فقط با --init و فقط روی دیتابیس bench مجاز است.
`);
  process.exit(0);
}

// ── ۱) پیکربندی ──────────────────────────────────────────────────────────
const getOpt = (name) => {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return undefined;
  if (hit === `--${name}`) {
    const i = argv.indexOf(hit);
    return argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : '';
  }
  return hit.slice(name.length + 3);
};

const DO_INIT = argv.includes('--init');
const SCRIPT = getOpt('file') ?? process.env.PGBENCH_SCRIPT ?? 'gate.sql';
if (!ALLOWED_SCRIPTS.has(SCRIPT)) fail(`❌ اسکریپت مجاز نیست: ${SCRIPT} — فقط gate.sql یا term_load.sql.`);
const CLIENTS = num(getOpt('clients') ?? process.env.PGBENCH_CLIENTS, 'clients', 20);
const JOBS = num(getOpt('jobs') ?? process.env.PGBENCH_JOBS, 'jobs', 4);
const DURATION = num(getOpt('duration') ?? process.env.PGBENCH_DURATION, 'duration', 60);
const SCALE = num(getOpt('scale') ?? process.env.PGBENCH_SCALE, 'scale', 1);
const MODE = getOpt('mode') ?? 'simple';
if (!['simple', 'extended', 'prepared'].includes(MODE)) fail(`❌ حالت پروتکل نامعتبر: ${MODE}.`);
const TERM_ID = num(getOpt('term-id') ?? process.env.TERM_ID, 'term-id', 1405);
const STAFF_ID_RAW = getOpt('staff-id') ?? process.env.STAFF_ID;
const STAFF_ID = STAFF_ID_RAW === undefined || STAFF_ID_RAW === '' ? null : num(STAFF_ID_RAW, 'staff-id', 0);
const BENCH_DB = process.env.BENCH_DB || 'afagh_bench';
const DB_URL = process.env.DATABASE_URL;

// ── ۲) محافظ production قبل از هر چیز (بدون نیاز به اتصال) ──────────────
// حتی وقتی دیتابیس دردسترس نیست، مسیر fail-closed طی میشود.
if (!DB_URL) fail('❌ DATABASE_URL الزامی است. مثال: postgres://user:pass@127.0.0.1:5432/afagh_bench');

let u;
try { u = new URL(DB_URL); } catch { fail('❌ DATABASE_URL قابل تجزیه نیست.'); }
const dbFromUrl = decodeURIComponent(u.pathname.replace(/^\//, ''));
const hostFromUrl = u.hostname;
const isProd = (db, host) => db === PROD_DB || host === PROD_ADDR;
const allowProd = process.env.ALLOW_PROD_BENCH === '1';

if (isProd(dbFromUrl, hostFromUrl) && !allowProd) {
  console.error('⛔ production در DATABASE_URL شناسایی شد — اجرای bench ممنوع است.');
  console.error(`   current_database=${dbFromUrl || '(نامشخص)'} · server_addr=${hostFromUrl || '(نامشخص)'}`);
  console.error(`   از دیتابیس جدای ${BENCH_DB} استفاده کنید یا ALLOW_PROD_BENCH=1 تنظیم نمایید.`);
  process.exit(2);
}
// نام دیتابیس مقصد باید دقیقاً BENCH_DB باشد (پیششرط -i).
if (dbFromUrl && dbFromUrl !== BENCH_DB && !allowProd) {
  console.error('⛔ دیتابیس مقصد با BENCH_DB مطابقت ندارد — اجرا متوقف شد.');
  console.error(`   DATABASE_URL → ${dbFromUrl} · BENCH_DB=${BENCH_DB}`);
  process.exit(2);
}

// ── ۳) وجود ابزارهای کلاینت PostgreSQL ──────────────────────────────────
const toolCandidates = (name) => {
  const custom = process.env[name.toUpperCase() + '_BIN'];
  const list = [custom, name, name + '.exe'];
  if (process.platform === 'win32') {
    for (const v of [18, 17, 16, 15, 14]) list.push(`C:\\Program Files\\PostgreSQL\\${v}\\bin\\${name}.exe`);
  } else {
    for (const v of [18, 17, 16, 15, 14]) list.push(`/usr/lib/postgresql/${v}/bin/${name}`);
    list.push(`/usr/bin/${name}`, `/usr/local/bin/${name}`);
  }
  return list.filter(Boolean);
};
const findTool = (name) => {
  for (const c of toolCandidates(name)) {
    const r = spawnSync(c, ['--version'], { cwd: ROOT, encoding: 'utf8', timeout: 10000, windowsHide: true });
    if (r.status === 0) return c;
  }
  return null;
};
const PGBENCH = findTool('pgbench');
const PSQL = findTool('psql');
if (!PGBENCH || !PSQL) {
  console.error('❌ pgbench/psql روی این میزبان نصب نیست.');
  console.error(`   pgbench=${PGBENCH ?? 'یافت نشد'} · psql=${PSQL ?? 'یافت نشد'}`);
  console.error('   بستهٔ postgresql-client را نصب کنید.');
  process.exit(2);
}

// ── ۴) محافظ زنده با psql (الگوی assert-bench-db.mjs) ───────────────────
{
  const r = spawnSync(PSQL, [
    '-X', '-q', '-t', '-A', '-F', '|',
    '-c', 'SELECT current_database() AS db, coalesce(inet_server_addr()::text, \'\') AS addr',
    DB_URL,
  ], { cwd: ROOT, encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (r.status !== 0) {
    console.error('❌ هویت دیتابیس با psql شناسایی نشد — اجرا متوقف شد (fail-closed).');
    if (r.stderr?.trim()) console.error(r.stderr.trim());
    process.exit(2);
  }
  const [db, addr = ''] = (r.stdout || '').trim().split('|');
  if (!db) {
    console.error('❌ کوئری شناسایی دیتابیس بدون نتیجه بود — اجرا متوقف شد.');
    process.exit(2);
  }
  if (isProd(db, addr) && !allowProd) {
    console.error('⛔ دیتابیس production شناسایی شد — اجرای bench ممنوع است.');
    console.error(`   current_database=${db} · server_addr=${addr || '(محلی)'}`);
    console.error(`   از دیتابیس جدای ${BENCH_DB} استفاده کنید یا ALLOW_PROD_BENCH=1 تنظیم نمایید.`);
    process.exit(2);
  }
  if (db !== BENCH_DB && !allowProd) {
    console.error('⛔ دیتابیس متصل با BENCH_DB مطابقت ندارد — اجرا متوقف شد.');
    console.error(`   current_database=${db} · BENCH_DB=${BENCH_DB}`);
    process.exit(2);
  }
  console.log(`✅ محیط bench مجاز: current_database=${db} · server_addr=${addr || '(محلی)'}`);
}

// ── ۵) اجرای pgbench ─────────────────────────────────────────────────────
const scriptPath = join(SCRIPTS, SCRIPT);
if (!existsSync(scriptPath)) fail(`❌ فایل اسکریپت یافت نشد: ${scriptPath}`);

const DEFINE = ['-D', `term_id=${TERM_ID}`];
if (STAFF_ID !== null) DEFINE.push('-D', 'staff_pinned=1', '-D', `staff_id=${STAFF_ID}`);
else DEFINE.push('-D', 'staff_pinned=0');

const run = (args) => {
  console.log(`▶  ${PGBENCH} ${args.join(' ')}`);
  return spawnSync(PGBENCH, args, {
    cwd: ROOT, encoding: 'utf8', timeout: (DURATION + 120) * 1000, windowsHide: true,
  });
};

if (DO_INIT) {
  const r = run(['-i', '-s', String(SCALE), DB_URL]);
  if (r.stdout?.trim()) console.log(r.stdout.trim());
  if (r.status !== 0) {
    console.error('❌ pgbench -i ناموفق بود.');
    if (r.stderr?.trim()) console.error(r.stderr.trim());
    process.exit(1);
  }
  console.log(`✅ جدولهای pgbench در ${BENCH_DB} ساخته شد. اکنون اجرای معمولی را انجام دهید.`);
  process.exit(0);
}

const r = run([
  '-c', String(CLIENTS), '-j', String(JOBS), '-T', String(DURATION),
  '-s', String(SCALE), '-M', MODE, '-f', scriptPath,
  ...DEFINE, DB_URL,
]);
const out = (r.stdout || '') + (r.stderr || '');
if (out.trim()) console.log(out.trim());
if (r.status !== 0) {
  console.error(`❌ pgbench با کد ${r.status} خارج شد.`);
  process.exit(1);
}

// ── ۶) خلاصهٔ فارسی ─────────────────────────────────────────────────────
const last = (re, text) => { const m = [...text.matchAll(re)]; return m.length ? m[m.length - 1] : null; };
const tpsM = last(/^\s*tps\s*[:=]\s*([\d.]+)/gm, out);
const latM = last(/^\s*latency average\s*[:=]\s*([\d.]+)\s*ms/gm, out);
const xactM = last(/^\s*number of transactions actually processed:\s*(\d+)/gm, out);
const failM = last(/^\s*number of failed transactions:\s*(\d+)/gm, out);
const tps = tpsM ? Number(tpsM[1]) : null;
const latency = latM ? Number(latM[1]) : null;
const transactions = xactM ? Number(xactM[1]) : null;
const failed = failM ? Number(failM[1]) : null;
const f = (v) => v === null ? '—' : v.toFixed(3);

console.log('\n════════════ خلاصه بنچمارک SQL (پروتکل pgbench) ════════════');
console.log('┌────────────────────────────────┬──────────────────────┐');
console.log('│ سنجه                           │ مقدار                │');
console.log('├────────────────────────────────┼──────────────────────┤');
const row = (k, v) => console.log(`│ ${k.padEnd(32)} │ ${String(v).padEnd(20)} │`);
row('TPS (تراکنش بر ثانیه)', f(tps));
row('میانگین تأخیر (ms)', f(latency));
row('تعداد تراکنشها', transactions ?? '—');
row('تراکنشهای ناموفق', failed ?? '—');
row('دیتابیس / اسکریپت', `${BENCH_DB} / ${SCRIPT}`);
row('کلاینت / رشته / مدت(s)', `${CLIENTS} / ${JOBS} / ${DURATION}`);
row('ترم / استاد', `${TERM_ID} / ${STAFF_ID ?? 'تصادفی'}`);
console.log('└────────────────────────────────┴──────────────────────┘');

if (process.env.BENCH_SQL_OUT) {
  const target = resolve(process.env.BENCH_SQL_OUT);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify({
    at: new Date().toISOString(), database: BENCH_DB, script: SCRIPT,
    clients: CLIENTS, jobs: JOBS, duration: DURATION, scale: SCALE, mode: MODE,
    termId: TERM_ID, staffId: STAFF_ID,
    tps, latencyMs: latency, transactions, failedTransactions: failed,
    // ردیف استاندارد برای compare/baseline. pgbench فقط میانگین تأخیر می دهد،
    // پس صدک ها تقریبی و برابر میانگین اند (پرچم percentilesApproximate).
    rows: latency === null ? [] : [{
      label: `sql:${SCRIPT}`,
      unit: 'ms',
      samples: transactions ?? 1,
      p50: latency, p95: latency, p99: latency, mean: latency,
      sd: 0, cv: 0, rawCv: 0,
      singleRun: true,
      percentilesApproximate: true,
      tps,
      transactions,
      failedTransactions: failed,
      clients: CLIENTS, jobs: JOBS, durationSec: DURATION, mode: MODE,
      note: 'pgbench فقط میانگین تأخیر می دهد؛ p50/p95/p99 تقریبی و برابر میانگین اند.',
    }],
  }, null, 2) + '\n', 'utf8');
  console.log(`📄 خلاصه JSON در ${target} ذخیره شد.`);
}
