#!/usr/bin/env node
/**
 * هماهنگ‌کنندهٔ کامل بنچمارک — «bench:all».
 *
 * چرا وجود دارد: هفت اسکریپت بنچمارک جدا نوشته شده بود ولی هیچ‌کس آن‌ها را به‌ترتیب
 * و با محافظ اجرا نمی‌کرد. نتیجه: بنچمارک دستی، غیرتکرارپذیر و بدون gate بود.
 *
 * ترتیب پیش‌فرض (BENCH_MODE=full):
 *   guard → seed → micro → db → http → sql → compare
 *
 * حالت‌ها:
 *   BENCH_MODE=smoke   فقط micro + compare (بدون دیتابیس؛ مناسب هر PR)
 *   BENCH_MODE=full    همهٔ فازهای ممکن؛ فازهای نیازمند محیط، در نبود پیش‌نیاز «skip» می‌شوند
 *
 * اجرا:
 *   node scripts/bench-all.mjs --mode=smoke
 *   DATABASE_URL=postgres://afagh:afagh@127.0.0.1:5432/afagh_bench \
 *     node scripts/bench-all.mjs --mode=full --strict
 *
 * متغیرهای محیطی مهم:
 *   BENCH_STAGES      فهرست صریح فازها (جدا با کاما) — بر BENCH_MODE اولویت دارد
 *   BENCH_OUT_DIR     پیش‌فرض benchmarks/out
 *   BENCH_SEED_RESET  با 1، seed را از نو می‌سازد (--reset)
 *   BENCH_PHASE       فازهای load-test-run (پیش‌فرض all)
 *   LOAD_URL          برای فاز http الزامی است، وگرنه skip
 *   BENCH_MAX_REGRESSION / BENCH_METRIC   تنظیمات compare
 *
 * کد خروجی: 0 = همهٔ فازهای اجراشده موفق · 1 = شکست یک فاز · 2 = خطای پیکربندی.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT_DIR = process.env.BENCH_OUT_DIR || 'benchmarks/out';

const ALL_STAGES = ['guard', 'seed', 'micro', 'db', 'http', 'scenario', 'sql', 'concurrency', 'infra', 'compare'];
const DEFAULT_STAGES = {
  smoke: ['micro', 'compare'],
  full: ALL_STAGES,
};

const TIMEOUTS = {
  guard: 60_000,
  seed: 30 * 60_000,
  micro: 10 * 60_000,
  db: 30 * 60_000,
  http: 15 * 60_000,
  scenario: 15 * 60_000,
  sql: 30 * 60_000,
  concurrency: 5 * 60_000,
  infra: 5 * 60_000,
  compare: 2 * 60_000,
};

const HELP = `
📊 bench:all — هماهنگ‌کنندهٔ بنچمارک afagh-next

استفاده:
  node scripts/bench-all.mjs [--mode=smoke|full] [--strict] [--reset-seed] [--list]

گزینه‌ها:
  --mode=MODE     smoke (پیش‌فرض) یا full
  --strict        compare در حالت strict اجرا می‌شود (رگرسیون → exit 1)
  --reset-seed    seed دیتاست bench را از نو می‌سازد
  --list          فهرست فازها و پیش‌نیازها و خروج
  -h, --help      همین راهنما

فازها:
  guard    بررسی اینکه دیتابیس production نیست (fail-closed)
  seed     ساخت ۳۰۰۰ دانشجو + ۱۵۰۰ استاد (idempotent)
  micro    میکروبنچمارک موتورهای خالص + نوشتن baseline v2
  db       فازهای موتور حقوق روی PostgreSQL واقعی
  http     بارسنجی HTTP (نیازمند LOAD_URL)
  scenario سناریوهای چندمرحله‌ای HTTP (نیازمند LOAD_URL)
  sql      pgbench سطح پروتکل (نیازمند pgbench)
  concurrency  فشار pool + آزمون همزمانی دروازه‌ها (نیازمند DATABASE_URL)
  infra    Redis / MinIO / PostgreSQL (هر کدام تنظیم نشده باشد skip)
  compare  مقایسه با benchmarks/baseline.json

⚠️ همهٔ فازهای دیتابیسی فقط روی afagh_bench مجازند. محافظ production دست‌نخورده است.
`.trim();

// ── پارس آرگومان‌ها ────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}
if (argv.includes('--list')) {
  console.log('فازها: ' + ALL_STAGES.join(', '));
  console.log('smoke: ' + DEFAULT_STAGES.smoke.join(', '));
  console.log('full : ' + DEFAULT_STAGES.full.join(', '));
  console.log(`پیش‌نیاز دیتابیس: DATABASE_URL · پیش‌نیاز HTTP: LOAD_URL · پیش‌نیاز SQL: pgbench`);
  process.exit(0);
}

const argValue = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};

const MODE = argValue('mode') ?? process.env.BENCH_MODE ?? 'smoke';
if (!DEFAULT_STAGES[MODE]) {
  console.error(`❌ --mode نامعتبر است: «${MODE}» (مجاز: smoke, full)`);
  process.exit(2);
}

const STAGES = process.env.BENCH_STAGES
  ? process.env.BENCH_STAGES.split(',').map((s) => s.trim()).filter(Boolean)
  : DEFAULT_STAGES[MODE];

const unknown = STAGES.filter((s) => !ALL_STAGES.includes(s));
if (unknown.length > 0) {
  console.error(`❌ فاز ناشناخته: ${unknown.join(', ')} (مجاز: ${ALL_STAGES.join(', ')})`);
  process.exit(2);
}

const STRICT = argv.includes('--strict') || process.env.BENCH_STRICT === '1';
const RESET_SEED = argv.includes('--reset-seed') || process.env.BENCH_SEED_RESET === '1';

const DATABASE_URL = process.env.DATABASE_URL || '';
const LOAD_URL = process.env.LOAD_URL || '';

// tsx را مستقیم با node اجرا می‌کنیم تا به npx/.cmd وابسته نباشیم (روی Windows شکننده است).
const TSX_CLI = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const HAS_TSX = existsSync(TSX_CLI);

function tsx(args) {
  if (HAS_TSX) return { cmd: process.execPath, args: [TSX_CLI, ...args] };
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return { cmd: npx, args: ['tsx', ...args], shell: process.platform === 'win32' };
}

mkdirSync(join(ROOT, OUT_DIR), { recursive: true });

// ── اجرای یک فاز ──────────────────────────────────────────────────────────
function exec(cmd, args, { env = {}, timeout, shell = false, capture = false } = {}) {
  const started = Date.now();
  const result = spawnSync(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    timeout,
    shell,
    encoding: 'utf8',
  });
  const durationMs = Date.now() - started;

  if (result.error) {
    if (result.error.code === 'ENOENT') {
      return { status: 'skip', reason: `«${cmd}» در PATH نیست`, durationMs, stdout: null };
    }
    return { status: 'fail', reason: result.error.message, durationMs, exitCode: null, stdout: null };
  }
  if (result.signal) {
    return { status: 'fail', reason: `با سیگنال ${result.signal} متوقف شد (timeout؟)`, durationMs, stdout: result.stdout ?? null };
  }
  return {
    status: result.status === 0 ? 'pass' : 'fail',
    exitCode: result.status,
    durationMs,
    stdout: result.stdout ?? null,
  };
}

const skip = (reason) => ({ status: 'skip', reason, durationMs: 0 });

// ── فازها ─────────────────────────────────────────────────────────────────
const state = { guardOk: null, seedOk: null };
// فقط فایل‌هایی که در همین اجرا تولید شده‌اند مقایسه می‌شوند؛ خروجی کهنهٔ اجرای قبلی
// نباید در gate شرکت کند.
const produced = new Set();

function stageGuard() {
  if (!DATABASE_URL) return skip('DATABASE_URL تنظیم نشده است');
  const res = exec(process.execPath, ['scripts/assert-bench-db.mjs'], { timeout: TIMEOUTS.guard });
  state.guardOk = res.status === 'pass';
  return res;
}

function stageSeed() {
  if (!DATABASE_URL) return skip('DATABASE_URL تنظیم نشده است');
  if (state.guardOk === false) return skip('فاز guard ناموفق بود — seed اجرا نمی‌شود (fail-closed)');
  const args = ['scripts/load-test-seed.mjs'];
  if (RESET_SEED) args.push('--reset');
  const res = exec(process.execPath, args, { timeout: TIMEOUTS.seed });
  state.seedOk = res.status === 'pass';
  return res;
}

function stageMicro() {
  if (!HAS_TSX) return skip('tsx نصب نیست (npm ci را اجرا کنید)');
  const rawName = join(OUT_DIR, 'micro.raw.json');
  const rawPath = join(ROOT, rawName);
  rmSync(rawPath, { force: true });

  const run = tsx(['--conditions=react-server', 'tests/perf/engines.bench.ts']);
  const res = exec(run.cmd, run.args, {
    env: { BENCH_OUT: rawName },
    timeout: TIMEOUTS.micro,
    shell: run.shell ?? false,
  });
  if (res.status !== 'pass') return res;

  // خروجی خام آرایه است؛ آن را در پاکت v2 با متادیتای محیط می‌پیچیم تا compare
  // بتواند شرط اعتبار مقایسه (میزبان/نسخه/دیتاست) را بررسی کند.
  let rows;
  try {
    rows = JSON.parse(readFileSync(rawPath, 'utf8'));
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('آرایهٔ خالی یا نامعتبر');
  } catch (error) {
    return {
      status: 'fail',
      reason: `خروجی micro قابل خواندن نیست: ${error instanceof Error ? error.message : String(error)}`,
      durationMs: res.durationMs,
      exitCode: 1,
    };
  }

  const meta = readEnvMeta();
  const wrapped = { schemaVersion: 2, meta, rows };
  writeFileSync(join(ROOT, OUT_DIR, 'micro.json'), JSON.stringify(wrapped, null, 2) + '\n', 'utf8');
  rmSync(rawPath, { force: true });
  produced.add('micro.json');
  return res;
}

/** متادیتای محیط را از خود اسکریپت bench-env می‌گیریم تا یک منبع حقیقت باشد. */
function readEnvMeta() {
  const res = exec(process.execPath, ['scripts/bench-env.mjs'], {
    timeout: 30_000,
    capture: true,
    env: { DATABASE_URL },
  });
  if (res.status !== 'pass' || !res.stdout) return null;
  try {
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
}

/** خروجی خام هر فاز را در پاکت v2 با متادیتای محیط می‌پیچد. */
function wrapOutput(rawName, outName) {
  const rawPath = join(ROOT, rawName);
  if (!existsSync(rawPath)) return { status: 'skip', reason: `خروجی ${rawName} ساخته نشد`, durationMs: 0 };

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(rawPath, 'utf8'));
  } catch (error) {
    return {
      status: 'fail',
      reason: `JSON نامعتبر: ${error instanceof Error ? error.message : String(error)}`,
      durationMs: 0,
      exitCode: 1,
    };
  }

  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rows) ? parsed.rows : null;
  if (!rows || rows.length === 0) return { status: 'skip', reason: `ردیفی در ${rawName} نبود`, durationMs: 0 };

  writeFileSync(
    join(ROOT, outName),
    JSON.stringify({ schemaVersion: 2, meta: readEnvMeta(), rows }, null, 2) + '\n',
    'utf8',
  );
  rmSync(rawPath, { force: true });
  return { status: 'pass', durationMs: 0, rows: rows.length };
}

function stageDb() {
  if (!DATABASE_URL) return skip('DATABASE_URL تنظیم نشده است');
  if (state.guardOk === false) return skip('فاز guard ناموفق بود — بنچمارک دیتابیس اجرا نمی‌شود');
  if (state.seedOk === false) return skip('فاز seed ناموفق بود — دادهٔ مرجع آماده نیست');
  if (!HAS_TSX) return skip('tsx نصب نیست');

  const rawName = join(OUT_DIR, 'db.raw.json');
  rmSync(join(ROOT, rawName), { force: true });

  const run = tsx(['--conditions=react-server', 'scripts/load-test-run.mts']);
  const dbEnv = { PHASE: process.env.BENCH_PHASE || 'all', BENCH_OUT: rawName };
  if (process.env.BENCH_DB_RUNS) dbEnv.BENCH_RUNS = process.env.BENCH_DB_RUNS;
  const res = exec(run.cmd, run.args, {
    env: dbEnv,
    timeout: TIMEOUTS.db,
    shell: run.shell ?? false,
  });
  if (res.status !== 'pass') return res;

  const wrap = wrapOutput(rawName, join(OUT_DIR, 'db.json'));
  if (wrap.status === 'fail') return { ...wrap, durationMs: res.durationMs };
  if (wrap.status === 'pass') produced.add('db.json');
  return { ...res, rows: wrap.rows ?? 0 };
}

function stageHttp() {
  if (!LOAD_URL) return skip('LOAD_URL تنظیم نشده است');
  if (!HAS_TSX) return skip('tsx نصب نیست');

  const rawName = join(OUT_DIR, 'http.raw.json');
  rmSync(join(ROOT, rawName), { force: true });

  const run = tsx(['scripts/http-load-run.mts']);
  const res = exec(run.cmd, run.args, {
    env: { LOAD_OUT: rawName },
    timeout: TIMEOUTS.http,
    shell: run.shell ?? false,
  });
  if (res.status !== 'pass') return res;

  const wrap = wrapOutput(rawName, join(OUT_DIR, 'http.json'));
  if (wrap.status === 'fail') return { ...wrap, durationMs: res.durationMs };
  if (wrap.status === 'pass') produced.add('http.json');
  return { ...res, rows: wrap.rows ?? 0 };
}

function stageScenario() {
  if (!LOAD_URL) return skip('LOAD_URL تنظیم نشده است');

  const rawName = join(OUT_DIR, 'scenario.raw.json');
  rmSync(join(ROOT, rawName), { force: true });

  const args = ['scripts/bench-scenarios.mjs', '--out', rawName];
  if (process.env.BENCH_SCENARIO) args.push('--scenario', process.env.BENCH_SCENARIO);
  if (process.env.BENCH_SCENARIO_RUNS) args.push('--runs', process.env.BENCH_SCENARIO_RUNS);
  if (process.env.BENCH_ALLOW_WRITE === '1') args.push('--allow-write');

  const res = exec(process.execPath, args, { timeout: TIMEOUTS.scenario });
  if (res.status !== 'pass') return res;

  const wrap = wrapOutput(rawName, join(OUT_DIR, 'scenario.json'));
  if (wrap.status === 'fail') return { ...wrap, durationMs: res.durationMs };
  if (wrap.status === 'pass') produced.add('scenario.json');
  return { ...res, rows: wrap.rows ?? 0 };
}

function stageConcurrency() {
  if (!DATABASE_URL) return skip('DATABASE_URL تنظیم نشده است');
  if (state.guardOk === false) return skip('فاز guard ناموفق بود — آزمون همزمانی اجرا نمی‌شود');

  // ۱) فشار pool: اندازهگیری اتصالات فعال و صف انتظار + ردیفهای استاندارد.
  const rawName = join(OUT_DIR, 'concurrency.raw.json');
  rmSync(join(ROOT, rawName), { force: true });
  const res = exec(process.execPath, ['scripts/bench-pool.mjs'], {
    env: { BENCH_OUT: rawName },
    timeout: TIMEOUTS.concurrency,
  });
  if (res.status !== 'pass') return res;

  const wrap = wrapOutput(rawName, join(OUT_DIR, 'concurrency.json'));
  if (wrap.status === 'fail') return { ...wrap, durationMs: res.durationMs };
  if (wrap.status === 'pass') produced.add('concurrency.json');

  // ۲) آزمون صحت race (اختیاری): ردیف benchmark نمیدهد ولی جلوی دوبار Barrier را میگیرد.
  if (process.env.BENCH_CONCURRENCY_CORRECTNESS === '0') {
    return { ...res, rows: wrap.rows ?? 0, reason: 'correctness race test skipped by env' };
  }
  const check = exec(process.execPath, ['scripts/concurrency-test.mjs'], {
    timeout: TIMEOUTS.concurrency,
  });
  if (check.status !== 'pass') return check;
  return { ...res, rows: wrap.rows ?? 0 };
}

function stageInfra() {
  const rawName = join(OUT_DIR, 'infra.raw.json');
  rmSync(join(ROOT, rawName), { force: true });

  const res = exec(process.execPath, ['scripts/bench-infra.mjs'], {
    env: { BENCH_OUT: rawName },
    timeout: TIMEOUTS.infra,
  });
  if (res.status !== 'pass') return res;

  const wrap = wrapOutput(rawName, join(OUT_DIR, 'infra.json'));
  if (wrap.status === 'fail') return { ...wrap, durationMs: res.durationMs };
  if (wrap.status === 'skip') {
    return { status: 'skip', reason: 'هیچ سرویس زیرساختی تنظیم نشده بود', durationMs: res.durationMs };
  }
  produced.add('infra.json');
  return { ...res, rows: wrap.rows ?? 0 };
}

function stageSql() {
  if (!DATABASE_URL) return skip('DATABASE_URL تنظیم نشده است');
  if (state.guardOk === false) return skip('فاز guard ناموفق بود — pgbench اجرا نمی‌شود');

  const probe = exec('pgbench', ['--version'], { timeout: 15_000, capture: true });
  if (probe.status === 'skip' || probe.status === 'fail') {
    return skip('pgbench نصب نیست (برای اجرای این فاز pgbench را نصب کنید)');
  }

  const rawName = join(OUT_DIR, 'sql.raw.json');
  rmSync(join(ROOT, rawName), { force: true });

  const res = exec(process.execPath, ['scripts/pgbench-run.mjs'], {
    env: { BENCH_SQL_OUT: rawName },
    timeout: TIMEOUTS.sql,
  });
  if (res.status !== 'pass') return res;

  const wrap = wrapOutput(rawName, join(OUT_DIR, 'sql.json'));
  if (wrap.status === 'fail') return { ...wrap, durationMs: res.durationMs };
  if (wrap.status === 'pass') produced.add('sql.json');
  return { ...res, rows: wrap.rows ?? 0 };
}

function stageCompare() {
  if (!HAS_TSX) return skip('tsx نصب نیست');

  // همهٔ لایه‌هایی که خروجی دارند با هم مقایسه می‌شوند؛ ردیف بدون baseline
  // فقط هشدار می‌گیرد و gate را نمی‌شکند.
  const override = process.env.BENCH_COMPARE_CURRENT;
  const candidates = override
    ? override.split(',').map((s) => s.trim()).filter(Boolean)
    : [...produced].map((f) => join(OUT_DIR, f));
  // اجرای تک‌فاز compare (BENCH_STAGES=compare) هم باید کار کند.
  if (candidates.length === 0) candidates.push(join(OUT_DIR, 'micro.json'));

  const existing = candidates.filter((f) => existsSync(join(ROOT, f)));
  if (existing.length === 0) return skip('هیچ خروجی قابل مقایسه‌ای یافت نشد');

  const run = tsx([
    'scripts/compare-baseline.mts',
    '--current',
    existing.join(','),
    '--metric',
    process.env.BENCH_METRIC || 'mean',
    '--max-regression',
    process.env.BENCH_MAX_REGRESSION || '10',
    STRICT ? '--strict' : '--warn-only',
  ]);
  return exec(run.cmd, run.args, { timeout: TIMEOUTS.compare, shell: run.shell ?? false });
}

const RUNNERS = {
  guard: stageGuard,
  seed: stageSeed,
  micro: stageMicro,
  db: stageDb,
  http: stageHttp,
  scenario: stageScenario,
  sql: stageSql,
  concurrency: stageConcurrency,
  infra: stageInfra,
  compare: stageCompare,
};

// ── اجرا ──────────────────────────────────────────────────────────────────
const startedAt = new Date();
console.log('════════════ bench:all ════════════');
console.log(`حالت: ${MODE} · فازها: ${STAGES.join(' → ')} · compare: ${STRICT ? 'strict' : 'warn-only'}`);
console.log(`دیتابیس: ${DATABASE_URL ? 'تنظیم شده' : 'تنظیم نشده (فازهای دیتابیسی skip می‌شوند)'}`);
console.log(`HTTP: ${LOAD_URL ? LOAD_URL : 'تنظیم نشده (فاز http skip می‌شود)'}`);
console.log('');

const results = [];
for (const name of STAGES) {
  process.stdout.write(`▶ ${name} ... `);
  const t0 = Date.now();
  const res = RUNNERS[name]();
  const durationMs = res.durationMs || Date.now() - t0;
  results.push({ stage: name, ...res, durationMs });

  const label = res.status === 'pass' ? '✅ موفق' : res.status === 'skip' ? `⏭  skip (${res.reason})` : `❌ شکست${res.exitCode != null ? ` (exit ${res.exitCode})` : ''}`;
  console.log(label);
  if (res.status === 'fail' && res.reason) console.log(`   دلیل: ${res.reason}`);
}

const finishedAt = new Date();
const failed = results.filter((r) => r.status === 'fail');
const skipped = results.filter((r) => r.status === 'skip');
const passed = results.filter((r) => r.status === 'pass');

console.log('\n──────────── خلاصه ────────────');
for (const r of results) {
  const status = r.status === 'pass' ? 'PASS' : r.status === 'skip' ? 'SKIP' : 'FAIL';
  console.log(`  ${status.padEnd(5)} ${r.stage.padEnd(8)} ${(r.durationMs / 1000).toFixed(1)}s${r.reason ? `  — ${r.reason}` : ''}`);
}
console.log(`\n${passed.length} موفق · ${failed.length} شکست · ${skipped.length} skip`);

const stamp = finishedAt.toISOString().replace(/[:.]/g, '-');
const summaryPath = join(OUT_DIR, `bench-all-${stamp}.json`);
const summary = {
  schemaVersion: 1,
  mode: MODE,
  stages: STAGES,
  strict: STRICT,
  startedAt: startedAt.toISOString(),
  finishedAt: finishedAt.toISOString(),
  durationMs: finishedAt - startedAt,
  counts: { passed: passed.length, failed: failed.length, skipped: skipped.length },
  results,
};
writeFileSync(join(ROOT, summaryPath), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(`📄 گزارش اجرا: ${summaryPath}`);

if (failed.length > 0) {
  console.error(`\n❌ ${failed.length} فاز شکست خورد: ${failed.map((f) => f.stage).join(', ')}`);
  process.exit(1);
}
console.log('\n✅ همهٔ فازهای اجراشده موفق بودند.');
process.exit(0);
