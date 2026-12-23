#!/usr/bin/env node
/**
 * اجرای سناریوهای HTTP چندمرحله‌ای — «bench:scenario».
 *
 * چرا: هارنس بار فقط GET تکی می‌زند و کوکی ثابت می‌دهد؛ مسیرهایی که واقعاً کند
 * می‌شوند (ورود، داشبورد نقش‌ها، کارتابل) چند مرحله‌اند و به کوکی/توکن مرحلهٔ قبل
 * وابسته‌اند. این اجراکننده همان زنجیره را با آمار هر مرحله اجرا می‌کند.
 *
 * سناریوها JSON ساده‌اند (نمونه در benchmarks/scenarios/):
 *   {
 *     "name": "public",
 *     "steps": [
 *       { "name": "login", "method": "GET", "path": "/login", "expect": [200] },
 *       { "name": "dash", "method": "GET", "path": "/dashboard", "expect": [200, 307],
 *         "capture": { "uid": { "json": "user.id" } } },
 *       { "name": "detail", "method": "GET", "path": "/users/${uid}" }
 *     ]
 *   }
 *
 * اجرا:
 *   LOAD_URL=http://127.0.0.1:8080 node scripts/bench-scenarios.mjs
 *   LOAD_URL=… LOAD_COOKIE='token=…' node scripts/bench-scenarios.mjs --runs 3
 *   node scripts/bench-scenarios.mjs --scenario benchmarks/scenarios/public-pages.json --dry-run
 *
 * خروجی: benchmarks/out/scenario.json (آرایهٔ ردیف) + کد 0/1/2.
 * ⚠️ فقط GET/HEAD به‌طور پیش‌فرض؛ برای POST باید --allow-write بدهید.
 * ⚠️ میزبان production مسدود است مگر ALLOW_PROD_LOAD=1.
 */
import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarize } from './lib/bench-stats.mjs';
import { startResourceSampler } from './lib/bench-resources.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const HELP = `
📊 bench:scenario — سناریوهای HTTP چندمرحله‌ای

استفاده:
  node scripts/bench-scenarios.mjs [options]

گزینه‌ها:
  --scenario <path>   فایل یا پوشهٔ سناریو (پیش‌فرض benchmarks/scenarios)
  --runs <n>          تعداد تکرار هر سناریو (پیش‌فرض 1)
  --out <path>        خروجی JSON (پیش‌فرض benchmarks/out/scenario.json)
  --allow-write       اجازهٔ POST/PUT/PATCH/DELETE (پیش‌فرض فقط GET/HEAD)
  --dry-run           فقط نمایش سناریوها و مراحل
  -h, --help          همین راهنما

متغیرهای محیطی:
  LOAD_URL      الزامی — آدرس پایه، مثال http://127.0.0.1:8080
  LOAD_COOKIE   اختیاری — کوکی اولیه (مثال token=<hex>)
  LOAD_TIMEOUT  اختیاری — مهلت هر درخواست به ms (پیش‌فرض 15000)

⚠️ محافظ: میزبان b.afagh.ac.ir یا 100.70.187.120 بدون ALLOW_PROD_LOAD=1 مسدود است.
`.trim();

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

const opt = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};

const ALLOW_WRITE = argv.includes('--allow-write');
const DRY_RUN = argv.includes('--dry-run');
const RUNS = Math.max(1, Number(opt('runs', 1)) || 1);
const TIMEOUT_MS = Number(process.env.LOAD_TIMEOUT || 15_000);

const scenarioPath = resolve(ROOT, opt('scenario', 'benchmarks/scenarios'));
const outPath = resolve(ROOT, opt('out', 'benchmarks/out/scenario.json'));

// ── بارگذاری سناریوها ─────────────────────────────────────────────────────
function listScenarioFiles(target) {
  if (!existsSync(target)) {
    console.error(`❌ مسیر سناریو یافت نشد: ${target}`);
    process.exit(2);
  }
  if (statSync(target).isFile()) return [target];
  return readdirSync(target)
    .filter((f) => extname(f) === '.json')
    .map((f) => join(target, f))
    .sort();
}

function validateScenario(sc, file) {
  if (!sc || typeof sc !== 'object' || !Array.isArray(sc.steps) || sc.steps.length === 0) {
    console.error(`❌ سناریوی نامعتبر (steps خالی): ${file}`);
    process.exit(2);
  }
  if (typeof sc.name !== 'string' || !sc.name.trim()) {
    console.error(`❌ سناریو باید name داشته باشد: ${file}`);
    process.exit(2);
  }
  for (const [i, step] of sc.steps.entries()) {
    if (!step.path || typeof step.path !== 'string') {
      console.error(`❌ سناریو ${sc.name}: مرحلهٔ ${i} فاقد path است.`);
      process.exit(2);
    }
    const method = (step.method || 'GET').toUpperCase();
    if (!ALLOW_WRITE && method !== 'GET' && method !== 'HEAD') {
      console.error(`❌ سناریو ${sc.name}: مرحلهٔ «${step.name ?? i}» از ${method} استفاده می‌کند.`);
      console.error('   برای سناریوهای نوشتنی صریحاً --allow-write بدهید (و فقط روی bench).');
      process.exit(2);
    }
  }
  return sc;
}

const files = listScenarioFiles(scenarioPath);
if (files.length === 0) {
  console.error(`❌ هیچ فایل سناریویی در ${scenarioPath} نبود.`);
  process.exit(2);
}
const scenarios = files.map((file) => validateScenario(JSON.parse(readFileSync(file, 'utf8')), file));

// سناریوی نیازمند احراز هویت بدون کوکی اجرا نمی‌شود؛ وگرنه همه‌جا 404/401 می‌دهد و
// gate را بی‌دلیل قرمز می‌کند.
const runnable = scenarios.filter((sc) => {
  if (sc.requiresAuth && !process.env.LOAD_COOKIE) {
    console.log(`⏭  سناریو «${sc.name}» نیازمند LOAD_COOKIE است — رد شد.`);
    return false;
  }
  return true;
});

if (DRY_RUN) {
  for (const sc of scenarios) {
    console.log(`\n▶ ${sc.name}${sc.description ? ` — ${sc.description}` : ''}`);
    for (const step of sc.steps) {
      console.log(`   ${(step.method || 'GET').toUpperCase().padEnd(6)} ${step.path}`);
    }
  }
  console.log(`\n${scenarios.length} سناریو · ${scenarios.reduce((n, s) => n + s.steps.length, 0)} مرحله · runs=${RUNS}`);
  process.exit(0);
}

// ── پیکربندی مقصد و محافظ production ──────────────────────────────────────
const baseRaw = (process.env.LOAD_URL || '').trim();
if (!baseRaw) {
  console.error('❌ LOAD_URL الزامی است، مثال: LOAD_URL=http://127.0.0.1:8080');
  process.exit(2);
}
let base;
try {
  base = new URL(baseRaw);
} catch {
  console.error(`❌ LOAD_URL نامعتبر است: «${baseRaw}»`);
  process.exit(2);
}

const PROD_HOSTS = new Set(['b.afagh.ac.ir', '100.70.187.120']);
if (PROD_HOSTS.has(base.hostname.toLowerCase()) && process.env.ALLOW_PROD_LOAD !== '1') {
  console.error('⛔ محافظ production: اجرای سناریو روی میزبان production ممنوع است.');
  console.error(`   host = ${base.hostname}`);
  console.error('   از سرور/دیتابیس غیرproduction استفاده کنید یا ALLOW_PROD_LOAD=1 تنظیم نمایید.');
  process.exit(2);
}

// ── HTTP ──────────────────────────────────────────────────────────────────
const httpAgent = new http.Agent({ keepAlive: true });
const httpsAgent = new https.Agent({ keepAlive: true });

function requestOnce(target, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolveResult) => {
    const started = performance.now();
    const mod = target.startsWith('https:') ? https : http;
    const req = mod.request(
      target,
      { method, headers, agent: target.startsWith('https:') ? httpsAgent : httpAgent },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolveResult({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            ms: performance.now() - started,
            error: null,
          });
        });
        res.on('error', (e) => resolveResult({ status: 0, headers: {}, body: '', ms: performance.now() - started, error: String(e?.message ?? e) }));
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`timeout ${TIMEOUT_MS}ms`)));
    req.on('error', (e) => resolveResult({ status: 0, headers: {}, body: '', ms: performance.now() - started, error: String(e?.message ?? e) }));
    if (body) req.write(body);
    req.end();
  });
}

// ── کوکی و متغیر ──────────────────────────────────────────────────────────
function parseInitialCookie(raw) {
  const jar = new Map();
  for (const part of (raw || '').split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) jar.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
  }
  return jar;
}

function absorbSetCookie(jar, setCookie) {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const item of list) {
    const first = String(item).split(';')[0];
    const eq = first.indexOf('=');
    if (eq > 0) jar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
}

const cookieHeader = (jar) =>
  [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

const substitute = (text, vars) =>
  String(text).replace(/\$\{([a-zA-Z0-9_]+)\}/g, (whole, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole,
  );

function readPath(source, dotted) {
  let cursor = source;
  for (const key of String(dotted).split('.')) {
    if (cursor === null || typeof cursor !== 'object') return undefined;
    cursor = cursor[key];
  }
  return cursor;
}

function captureValue(step, response, vars) {
  const spec = step.capture;
  if (!spec) return;
  for (const [name, rule] of Object.entries(spec)) {
    let value;
    if (rule.json) {
      try {
        value = readPath(JSON.parse(response.body), rule.json);
      } catch {
        value = undefined;
      }
    } else if (rule.regex) {
      const match = response.body.match(new RegExp(rule.regex));
      value = match?.[1] ?? match?.[0];
    } else if (rule.header) {
      value = response.headers[String(rule.header).toLowerCase()];
    }
    if (value !== undefined) vars[name] = Array.isArray(value) ? value[0] : value;
  }
}

// ── اجرا ──────────────────────────────────────────────────────────────────
const sampler = startResourceSampler();
const rows = [];
const failures = [];
const initialJar = parseInitialCookie(process.env.LOAD_COOKIE);

if (runnable.length === 0) {
  console.log('⏭  هیچ سناریوی قابل اجرایی نبود (همه نیازمند LOAD_COOKIE بودند).');
  process.exit(0);
}

console.log(`🚀 سناریوها: ${runnable.length} از ${scenarios.length} · runs=${RUNS} · مقصد=${base.origin}`);

for (const sc of runnable) {
  const stepSamples = new Map(sc.steps.map((s, i) => [i, []]));
  const scenarioSamples = [];

  for (let run = 0; run < RUNS; run++) {
    const jar = new Map(initialJar);
    const vars = {};
    const runStart = performance.now();

    for (const [index, step] of sc.steps.entries()) {
      const method = (step.method || 'GET').toUpperCase();
      const path = substitute(step.path, vars);
      const target = new URL(path, base).toString();

      const headers = { ...(step.headers || {}) };
      const cookie = cookieHeader(jar);
      if (cookie) headers.cookie = cookie;

      let body = null;
      if (step.body !== undefined) {
        body = typeof step.body === 'string' ? substitute(step.body, vars) : JSON.stringify(step.body);
        headers['content-type'] = headers['content-type'] || 'application/json';
        headers['content-length'] = Buffer.byteLength(body);
      }

      const res = await requestOnce(target, { method, headers, body });
      stepSamples.get(index).push(res.ms);

      const expected = step.expect || [200];
      const statusOk = expected.includes(res.status);
      if (!statusOk) {
        failures.push({
          scenario: sc.name,
          step: step.name ?? `#${index}`,
          run,
          status: res.status,
          expected,
          error: res.error,
        });
        console.log(`   ✗ ${sc.name} / ${step.name ?? index}: ${res.status} (انتظار ${expected.join('/')})`);
      }

      if (res.error === null) {
        absorbSetCookie(jar, res.headers['set-cookie']);
        captureValue(step, res, vars);
      }
    }

    scenarioSamples.push(performance.now() - runStart);
  }

  for (const [index, step] of sc.steps.entries()) {
    const samples = stepSamples.get(index);
    if (samples.length === 0) continue;
    rows.push(summarize(`scn:${sc.name}/${step.name ?? index}`, samples, {
      scenario: sc.name,
      step: step.name ?? `#${index}`,
      method: (step.method || 'GET').toUpperCase(),
      path: step.path,
      runs: samples.length,
    }));
  }

  rows.push(summarize(`scn:${sc.name}`, scenarioSamples, {
    scenario: sc.name,
    steps: sc.steps.length,
    runs: scenarioSamples.length,
    note: 'زمان کل یک دور کامل سناریو (همهٔ مراحل پشت سر هم).',
  }));
}

const resources = sampler.stop();
httpAgent.destroy();
httpsAgent.destroy();

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(rows, null, 2) + '\n', 'utf8');

console.log('\n──────────── خلاصه ────────────');
for (const row of rows) {
  console.log(`  ${row.label.padEnd(34)} p50=${row.p50.toFixed(1)}ms p95=${row.p95.toFixed(1)}ms n=${row.samples}`);
}
console.log(
  `\nمنابع: peakRss=${resources.peakRssMB.toFixed(1)}MB · heapΔ=${resources.heapUsedDeltaMB.toFixed(1)}MB · ` +
  `gc=${resources.gcMs.toFixed(0)}ms/${resources.gcCount} · lagMax=${resources.eventLoopLagMaxMs.toFixed(0)}ms`,
);
console.log(`📄 خروجی JSON: ${outPath}`);

if (failures.length > 0) {
  console.error(`\n❌ ${failures.length} مرحله ناموفق بود:`);
  for (const f of failures.slice(0, 10)) {
    console.error(`   • ${f.scenario} / ${f.step} (run ${f.run}): status=${f.status}${f.error ? ` error=${f.error}` : ''}`);
  }
  process.exit(1);
}

console.log('\n✅ همهٔ مراحل سناریوها موفق بودند.');
process.exit(0);
