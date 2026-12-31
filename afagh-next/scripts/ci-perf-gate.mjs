#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  دروازهٔ ظرفیت و عملکرد CI (B-P2-1) —pure Node، چندسکویی (بدون وابستگی)
 *
 *  پیش‌فرض (`node scripts/ci-perf-gate.mjs` ≡ `--check-config`) تنها پیکربندی
 *  را اعتبارسنجی می‌کند و در CI معمولی اجرا می‌شود:
 *    • آستانه‌های Core Web Vitals (benchmarks/rum-thresholds.json):
 *        p75 · LCP ≤ 2500ms · INP ≤ 200ms · CLS ≤ 0.1
 *    • بودجهٔ اتصالات PostgreSQL در server-cluster.cjs:
 *        ۶۴ اصلی + ۲۴ RLS = ۸۸ + ذخیرهٔ ۵–۱۰ برای migrator/psql/backup ≤ ۱۰۰
 *        ⇒ توصیهٔ max_connections ≥ ۱۰۰
 *    • وجود اسکریپت‌های bench:all / load:http / rum:check در package.json
 *
 *  اجرای اختیاری بنچمارک/بار/RUM روی استیج (هر پرچم صریحاً اجرا می‌شود):
 *    node scripts/ci-perf-gate.mjs --include-bench --include-load
 *    node scripts/ci-perf-gate.mjs --run-rum --rum-samples benchmarks/rum-latest.json
 *    RUM_SAMPLES=benchmarks/rum-latest.json node scripts/ci-perf-gate.mjs --run-rum
 *  `--run-rum` بدون نمونهٔ واقعی fail-closed است (از example به‌عنوان شاهد واقعی
 *  استفاده نمی‌کند). فرمان‌ها با spawnSync(shell:false) اجرا می‌شوند.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NEXT = path.resolve(HERE, '..');

const args = process.argv.slice(2);
const ALLOWED = new Set(['--check-config', '--run-rum', '--include-bench', '--include-load', '--help']);
const used = new Set();
let rumSamples = process.env.RUM_SAMPLES || '';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--rum-samples') {
    rumSamples = args[++i] || '';
    if (!rumSamples || rumSamples.startsWith('--')) fail('--rum-samples بدون مسیر است.');
    continue;
  }
  if (!ALLOWED.has(a)) fail(`آرگومان ناشناخته: ${a}`);
  used.add(a);
}
if (used.has('--help')) {
  console.log('استفاده: node scripts/ci-perf-gate.mjs [--check-config] [--include-bench] [--include-load] [--run-rum --rum-samples <file>]');
  process.exit(0);
}

const runRum = used.has('--run-rum');
const includeBench = used.has('--include-bench');
const includeLoad = used.has('--include-load');
const explicitRun = runRum || includeBench || includeLoad;

const results = [];
function pass(name, detail) {
  results.push({ ok: true, name, detail });
  console.log(`  ✅ ${name}${detail ? ' — ' + detail : ''}`);
}
function fail(name, detail) {
  results.push({ ok: false, name, detail });
  console.error(`  ❌ ${name}${detail ? ' — ' + detail : ''}`);
}
function summaryAndExit() {
  const bad = results.filter((r) => !r.ok);
  const ok = results.length - bad.length;
  console.log('\n' + '─'.repeat(64));
  console.log(`🏁 gate:perf — ${ok} PASS / ${bad.length} FAIL`);
  if (bad.length) {
    console.error('❌ دروازهٔ عملکرد شکست خورد (exit 1).');
    process.exit(1);
  }
  console.log('✅ دروازهٔ عملکرد PASS (exit 0).');
  process.exit(0);
}

function readJson(rel) {
  const p = path.join(NEXT, rel);
  if (!existsSync(p)) fail(`فایل یافت نشد: ${rel}`);
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    fail(`JSON نامعتبر: ${rel}`, e.message);
  }
}

console.log('\n══ ۱) اعتبارسنجی آستانه‌های RUM ══');
const rum = readJson('benchmarks/rum-thresholds.json');
if (rum.percentile !== 75) fail('صدک آستانه‌ها', `انتظار p75، یافت ${rum.percentile}`);
else pass('صدک آستانه‌ها p75', 'field data');
const EXPECT = { lcp: 2500, inp: 200, cls: 0.1 };
for (const [metric, expected] of Object.entries(EXPECT)) {
  const def = rum.thresholds?.[metric];
  if (!def || typeof def.value !== 'number' || !Number.isFinite(def.value)) {
    fail(`آستانهٔ ${metric}`, 'تعریف عددی غایب است');
  } else if (def.value !== expected) {
    fail(`آستانهٔ ${metric}`, `انتظار ${expected}، یافت ${def.value}`);
  } else {
    pass(`آستانهٔ ${metric}`, `${def.value} ${def.unit || ''}`.trim());
  }
}

console.log('\n══ ۲) بودجهٔ اتصالات PostgreSQL ══');
const MAIN_BUDGET = 64;
const RLS_BUDGET = 24;
const RESERVE_MIN = 5; // migrator / psql / backup-db
const RESERVE_MAX = 10; // + DR drill / hand psql
const MAX_CONNECTIONS = 100;
const total = MAIN_BUDGET + RLS_BUDGET;
if (total !== 88) fail('مجموع استخرها', `انتظار 88، یافت ${total}`);
else pass('مجموع استخرها', `${MAIN_BUDGET} اصلی + ${RLS_BUDGET} RLS = ${total}`);
if (total + RESERVE_MAX >= MAX_CONNECTIONS) {
  fail('ذخیرهٔ migrator/psql/backup', `${total} + ${RESERVE_MAX} ≥ ${MAX_CONNECTIONS}`);
} else {
  pass('ذخیرهٔ migrator/psql/backup', `${total} + ${RESERVE_MIN}..${RESERVE_MAX} ≤ ${MAX_CONNECTIONS} — توصیه: max_connections ≥ 100`);
}
const clusterSrcPath = path.join(NEXT, 'server-cluster.cjs');
if (!existsSync(clusterSrcPath)) fail('server-cluster.cjs غایب است');
const clusterSrc = readFileSync(clusterSrcPath, 'utf8');
for (const [label, re] of [
  ['سقف ۸ ورکر', /Math\.min\(cpus,\s*8\)/],
  ['بودجهٔ ۶۴ اصلی', /64 \/ workers/],
  ['بودجهٔ ۲۴ RLS', /24 \/ workers/],
]) {
  if (!re.test(clusterSrc)) fail(`انحراف server-cluster.cjs: ${label}`);
  else pass(`server-cluster.cjs: ${label}`);
}

console.log('\n══ ۳) اسکریپت‌های لازم در package.json ══');
const pkg = readJson('package.json');
for (const name of ['bench:all', 'load:http', 'rum:check']) {
  if (typeof pkg.scripts?.[name] !== 'string' || !pkg.scripts[name].trim()) {
    fail(`اسکریپت ${name}`, 'در package.json تعریف نشده است');
  } else {
    pass(`اسکریپت ${name}`, pkg.scripts[name]);
  }
}

if (!explicitRun) summaryAndExit();

console.log('\n══ ۴) اجرای اختیاری روی استیج ══');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
function runNpm(label, script, extra = []) {
  console.log(`\n▶ ${label}: ${npmCmd} run ${script} ${extra.join(' ')}`.trim());
  const r = spawnSync(npmCmd, ['run', script, ...extra], {
    cwd: NEXT,
    shell: false,
    stdio: 'inherit',
    env: process.env,
  });
  if (r.error) fail(label, r.error.message);
  if (r.status !== 0) fail(label, `exit ${r.status}`);
  pass(label, 'exit 0');
}

if (includeBench) runNpm('bench:all', 'bench:all');
if (includeLoad) runNpm('load:http', 'load:http');
if (runRum) {
  if (!rumSamples.trim()) fail('--run-rum', 'نمونه‌ای معرفی نشد: --rum-samples <file> یا RUM_SAMPLES لازم است (fail-closed).');
  const samplePath = path.resolve(NEXT, rumSamples);
  if (!existsSync(samplePath)) fail('--run-rum', `فایل نمونه یافت نشد: ${samplePath}`);
  runNpm('rum:check (strict)', 'rum:check', ['--', '--current', samplePath, '--strict']);
}

summaryAndExit();
