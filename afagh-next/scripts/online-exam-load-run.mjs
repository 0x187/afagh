#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  بار-آزمایی HTTP آزمون آنلاین — سناریوی «۲۰۰۰ دانشجوی هم‌زمان» (فاز ۶)
 *
 *  هر دانشجو (worker) دقیقاً همان مسیر واقعی رانر را طی می‌کند:
 *    POST /api/exam/start                      (شروع تلاش)
 *    GET  /api/exam/attempt/:id                (گرفتن وضعیت/شناسهٔ سؤال‌ها)
 *    PATCH /api/exam/attempt/:id/answer        (autosave هر ۲۰ ثانیه)
 *    POST  /api/exam/attempt/:id/heartbeat     (ضربان هر ۲۵ ثانیه)
 *    POST  /api/exam/attempt/:id/submit        (ارسال پایانی)
 *
 *  فقط از ماژول‌های استاندارد Node استفاده می‌کند (بدون وابستگی تازه).
 *  نشست‌ها از قبل با `online-exam-load-seed.mjs` ساخته شده‌اند؛ توکن خام در
 *  فایل نگاشت است (پس از تست پاک شود).
 *
 *  اجرا (روی همان سرور، با سقف فایل باز بالا):
 *    ulimit -n 65536
 *    LOAD_URL=http://127.0.0.1:8080 node scripts/online-exam-load-run.mjs
 *
 *  متغیرها:
 *    LOAD_URL       پیش‌فرض http://127.0.0.1:8080
 *    LOAD_MAP       پیش‌فرض /tmp/online-exam-load-sessions.json
 *    LOAD_STUDENTS  پیش‌فرض 2000 (زیرمجموعهٔ نگاشت)
 *    LOAD_RAMP_SEC  پیش‌فرض 60  (ورود پله‌ای؛ نه ضربهٔ هم‌زمان)
 *    LOAD_MINUTES   پیش‌فرض 5   (طول پاسخ‌دهی هر دانشجو)
 *    LOAD_SAVE_SEC  پیش‌فرض 20
 *    LOAD_HB_SEC    پیش‌فرض 25
 *    LOAD_OUT       پیش‌فرض benchmarks/online-exam-load.json
 *    LOAD_P95_MS    پیش‌فرض 300 (دروازهٔ پذیرش)
 *    LOAD_MAX_ERR   پیش‌فرض 0.01 (کسر خطا)
 *    LOAD_SOCKET_TIMEOUT_MS  پیش‌فرض 60000 (keep-alive)
 *    LOAD_REQUEST_TIMEOUT_MS پیش‌فرض 30000
 *
 *  ⚠ محافظ production: مقصد b.afagh.ac.ir / 100.70.187.120 بدون
 *    ALLOW_PROD_LOAD=1 مسدود است (هم‌رفتار با http-load-run).
 * ════════════════════════════════════════════════════════════════════════
 */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const envNum = (name, fallback, { min = 0 } = {}) => {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min) {
    console.error(`❌ ${name} نامعتبر است: «${raw}»`);
    process.exit(2);
  }
  return v;
};

const BASE = (process.env.LOAD_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
const MAP_FILE = process.env.LOAD_MAP || '/tmp/online-exam-load-sessions.json';
const OUT = process.env.LOAD_OUT || 'benchmarks/online-exam-load.json';
const N = Math.floor(envNum('LOAD_STUDENTS', 2000, { min: 1 }));
const RAMP_SEC = envNum('LOAD_RAMP_SEC', 60);
const MINUTES = envNum('LOAD_MINUTES', 5, { min: 0.1 });
const SAVE_SEC = envNum('LOAD_SAVE_SEC', 20, { min: 1 });
const HB_SEC = envNum('LOAD_HB_SEC', 40, { min: 1 }); // هم‌سو با AttemptRunner (فاز ۶)
const P95_GATE = envNum('LOAD_P95_MS', 300, { min: 1 });
const MAX_ERR = envNum('LOAD_MAX_ERR', 0.01);

const base = new URL(BASE);
const PROD_HOSTS = new Set(['b.afagh.ac.ir', '100.70.187.120']);
if (PROD_HOSTS.has(base.hostname.toLowerCase()) && process.env.ALLOW_PROD_LOAD !== '1') {
  console.error('⛔ محافظ production: بارسنجی روی میزبان production بدون ALLOW_PROD_LOAD=1 ممنوع است.');
  process.exit(2);
}

if (!fs.existsSync(MAP_FILE)) {
  console.error(`❌ فایل نگاشت پیدا نشد: ${MAP_FILE} — اول online-exam-load-seed.mjs را اجرا کنید.`);
  process.exit(2);
}
const map = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));
const examId = Number(process.env.LOAD_EXAM_ID || map.examId);
if (!Number.isFinite(examId) || examId <= 0) {
  console.error('❌ examId در نگاشت نیست.');
  process.exit(2);
}
const pool = (map.students ?? []).slice(0, N);
if (pool.length < N) {
  console.error(`❌ نگاشت فقط ${pool.length} دانشجو دارد (درخواست ${N}).`);
  process.exit(2);
}

// اتصالِ پایدار (keep-alive): بدون آن هر درخواست یک سوکت/TCP تازه می‌ساخت و
// در ۲۰۰۰ هم‌زمان، چرخهٔ connect/TIME_WAIT و hang-up باعث خطای کاذب می‌شد.
const KEEPALIVE_TIMEOUT_MS = envNum('LOAD_SOCKET_TIMEOUT_MS', 60_000, { min: 1000 });
const REQUEST_TIMEOUT_MS = envNum('LOAD_REQUEST_TIMEOUT_MS', 30_000, { min: 1000 });
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: Infinity, maxFreeSockets: 1024, timeout: KEEPALIVE_TIMEOUT_MS });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: Infinity, maxFreeSockets: 1024, timeout: KEEPALIVE_TIMEOUT_MS });
const cookieOf = (token) => `token=${token}`;

/** یک درخواست با اندازه‌گیری دقیق؛ هرگز throw نمی‌کند. */
function call(method, path, token, body) {
  return new Promise((resolve) => {
    const started = performance.now();
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const url = new URL(BASE + path);
    const mod = url.protocol === 'https:' ? https : http;
    const agent = url.protocol === 'https:' ? httpsAgent : httpAgent;
    const headers = { Cookie: cookieOf(token), Accept: 'application/json' };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const req = mod.request(url, { method, headers, agent, timeout: REQUEST_TIMEOUT_MS }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const ms = performance.now() - started;
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { /* غیر JSON */ }
        const status = res.statusCode ?? 0;
        const ok = status >= 200 && status < 300 && (json === null || json.ok !== false);
        resolve({ ms, status, ok, json, error: ok ? null : (json?.error ?? `HTTP ${status}`) });
      });
      res.on('error', (e) => resolve({ ms: performance.now() - started, status: 0, ok: false, json: null, error: String(e?.message ?? e) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ ms: performance.now() - started, status: 0, ok: false, json: null, error: String(e?.message ?? e) }));
    if (payload) req.write(payload);
    req.end();
  });
}

const stats = new Map(); // endpoint → { lat: [], count, errors, firstError }
const getStats = (ep) => {
  let s = stats.get(ep);
  if (!s) { s = { lat: [], count: 0, errors: 0, firstError: null, statuses: new Map() }; stats.set(ep, s); }
  return s;
};
function record(ep, r) {
  const s = getStats(ep);
  s.count++;
  s.statuses.set(r.status, (s.statuses.get(r.status) ?? 0) + 1);
  if (r.ok) s.lat.push(r.ms);
  else { s.errors++; if (!s.firstError) s.firstError = `${r.status}: ${r.error}`; }
}

let aborted = false;
let circuitReason = null;
function checkCircuit() {
  let count = 0, errors = 0;
  for (const s of stats.values()) { count += s.count; errors += s.errors; }
  if (!aborted && count >= 300 && errors / count > 0.25) {
    aborted = true;
    circuitReason = `نرخ خطا ${(errors / count * 100).toFixed(1)}٪ در ${count} درخواست — توقف برای جلوگیری از فشار بیشتر`;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const startedAt = Date.now();
const t0 = performance.now();

function progressLine() {
  let count = 0, errors = 0;
  for (const s of stats.values()) { count += s.count; errors += s.errors; }
  const sec = ((performance.now() - t0) / 1000).toFixed(0);
  console.log(`⏱  ${sec}s · درخواست=${count} · خطا=${errors} · rps=${(count / Math.max(1, Number(sec))).toFixed(1)}`);
}

async function student(i, s) {
  // ورود پله‌ای: دانشجوی i در i/N از پنجرهٔ ramp وارد می‌شود.
  await sleep(RAMP_SEC * 1000 * (i / pool.length));

  if (aborted) return;
  const rStart = await call('POST', '/api/exam/start', s.token, { examId });
  record('start', rStart);
  checkCircuit();
  if (!rStart.ok || aborted) return;
  const attemptId = Number(rStart.json?.attemptId);
  if (!Number.isFinite(attemptId) || attemptId <= 0) return;

  const rState = await call('GET', `/api/exam/attempt/${attemptId}`, s.token);
  record('state', rState);
  checkCircuit();
  if (aborted) return;
  const questionIds = Array.isArray(rState.json?.questions)
    ? rState.json.questions.map((q) => Number(q.id)).filter((x) => Number.isFinite(x) && x > 0)
    : [];
  if (questionIds.length === 0) return;

  const deadline = Date.now() + MINUTES * 60_000;
  let nextSave = Date.now() + SAVE_SEC * 1000;
  let nextHb = Date.now() + HB_SEC * 1000;
  let answerIdx = 0;

  while (!aborted && Date.now() < deadline) {
    const now = Date.now();
    const due = Math.min(nextSave, nextHb);
    if (now < due) {
      await sleep(Math.min(due - now, deadline - now));
      continue;
    }
    if (nextSave <= now) {
      const qid = questionIds[answerIdx++ % questionIds.length];
      const r = await call('PATCH', `/api/exam/attempt/${attemptId}/answer`, s.token, {
        attemptQuestionId: qid,
        answer: { kind: 'CHOICE', selected: ['A'] },
      });
      record('answer', r);
      nextSave = now + SAVE_SEC * 1000;
    }
    if (nextHb <= now) {
      const r = await call('POST', `/api/exam/attempt/${attemptId}/heartbeat`, s.token);
      record('heartbeat', r);
      nextHb = now + HB_SEC * 1000;
    }
    checkCircuit();
    if (aborted) return;
  }

  if (!aborted) {
    const rSubmit = await call('POST', `/api/exam/attempt/${attemptId}/submit`, s.token, { reason: 'MANUAL' });
    record('submit', rSubmit);
  }
}

const percentile = (arr, p) => {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
};
const round = (n) => Math.round(n * 100) / 100;

console.log('════════ بار-آزمایی آزمون آنلاین ════════');
console.log(`   مقصد=${BASE} · آزمون=${examId} · دانشجو=${pool.length}`);
console.log(`   ramp=${RAMP_SEC}s · مدت پاسخ‌دهی=${MINUTES}m · save=${SAVE_SEC}s · heartbeat=${HB_SEC}s`);
console.log(`   دروازه: p95 < ${P95_GATE}ms · نرخ خطا ≤ ${(MAX_ERR * 100).toFixed(2)}٪`);
console.log('   (توقف اضطراری اگر نرخ خطا در ۳۰۰ درخواست اول از ۲۵٪ بگذرد)');

const progressTimer = setInterval(progressLine, 15_000);
const workers = pool.map((s, i) => student(i, s));

await Promise.allSettled(workers);
clearInterval(progressTimer);
const elapsedSec = (performance.now() - t0) / 1000;

// ── تجمیع ─────────────────────────────────────────────────────────────
const allLat = [];
let totalCount = 0, totalErrors = 0;
const endpoints = {};
for (const [ep, s] of [...stats.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  allLat.push(...s.lat);
  totalCount += s.count;
  totalErrors += s.errors;
  endpoints[ep] = {
    count: s.count,
    errors: s.errors,
    errorRate: s.count ? round(s.errors / s.count) : 0,
    p50: round(percentile(s.lat, 0.5)),
    p90: round(percentile(s.lat, 0.9)),
    p95: round(percentile(s.lat, 0.95)),
    p99: round(percentile(s.lat, 0.99)),
    statuses: Object.fromEntries([...s.statuses.entries()].sort((a, b) => a[0] - b[0])),
    firstError: s.firstError,
  };
}
const errorRate = totalCount ? totalErrors / totalCount : 1;
const summary = {
  url: BASE,
  examId,
  students: pool.length,
  rampSec: RAMP_SEC,
  answerMinutes: MINUTES,
  saveSec: SAVE_SEC,
  heartbeatSec: HB_SEC,
  elapsedSec: round(elapsedSec),
  count: totalCount,
  errors: totalErrors,
  errorRate: round(errorRate),
  rps: round(totalCount / Math.max(1, elapsedSec)),
  p50: round(percentile(allLat, 0.5)),
  p90: round(percentile(allLat, 0.9)),
  p95: round(percentile(allLat, 0.95)),
  p99: round(percentile(allLat, 0.99)),
  aborted,
  circuitReason,
  endpoints,
  capturedAt: new Date().toISOString(),
  nodeVersion: process.version,
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n', 'utf8');

console.log('\n📊 نتیجه');
console.log(`   کل درخواست=${summary.count} · خطا=${summary.errors} (${(summary.errorRate * 100).toFixed(2)}٪) · مدت=${summary.elapsedSec}s · rps=${summary.rps}`);
console.log(`   تأخیر کل: p50=${summary.p50} · p90=${summary.p90} · p95=${summary.p95} · p99=${summary.p99} ms`);
for (const [ep, e] of Object.entries(endpoints)) {
  console.log(`   ${ep.padEnd(10)} n=${String(e.count).padStart(6)} err=${e.errors} p95=${e.p95}ms p99=${e.p99}ms ${e.firstError ? '← ' + e.firstError : ''}`);
}
console.log(`   📄 ${OUT}`);

const gates = [
  [`p95 < ${P95_GATE}ms`, summary.p95 < P95_GATE, `p95=${summary.p95}ms`],
  [`خطا ≤ ${(MAX_ERR * 100).toFixed(2)}٪`, errorRate <= MAX_ERR, `${(errorRate * 100).toFixed(2)}٪`],
  ['حداقل ۱۰۰۰ درخواست', totalCount >= 1000, `${totalCount}`],
  ['بدون توقف اضطراری', !aborted, circuitReason ?? '—'],
];
let ok = true;
console.log('\n🚦 دروازه‌های پذیرش');
for (const [name, pass, detail] of gates) {
  console.log(`   ${pass ? '✓' : '✗'} ${name} (${detail})`);
  if (!pass) ok = false;
}
console.log(ok ? '\n✅ فاز ۶ — بار ۲۰۰۰: قبول' : '\n❌ فاز ۶ — بار ۲۰۰۰: رد');
process.exitCode = ok ? 0 : 1;
