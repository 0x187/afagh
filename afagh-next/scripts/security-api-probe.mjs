#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  پروب دینامیک امنیتی Batch 2 (S09–S17) — سند: docs/SECURITY-TEST-CHECKLIST-20.md
 *
 *  اجرا Against محیط TEST/STAGING (هرگز روی تولید بدون هماهنگی):
 *    BASE=https://staging.example \
 *    COOKIE_STU_A='afagh_session=...' COOKIE_STU_B='afagh_session=...' \
 *    COOKIE_PROF_A='...' COOKIE_ADMIN='...' \
 *    ATTEMPT_A=101 ATTEMPT_B=102 QID_B=55 SECRET_STEM_B='متن محرمانه سؤال B' \
 *    npm run security:probe
 *
 *  ایمنی:
 *   • پیش‌فرض فقط خواندنی (GET) + تست rate-limit است.
 *   • تستهای نوشتن/تحویل/کرون/آپلود فقط با PROBE_WRITE=1 اجرا می‌شوند.
 *   • فراخوان واقعی Cron فقط با PROBE_WRITE=1 و PROBE_ALLOW_CRON=1 اجرا می‌شود.
 *   • متغیرهای نبوده → تست مربوط SKIP می‌شود، نه FAIL کاذب.
 *   • خروجی JSON اختیاری با PROBE_REPORT=path.json
 * ════════════════════════════════════════════════════════════════════════
 */
import { writeFileSync } from 'node:fs';

const BASE = (process.env.BASE || '').replace(/\/+$/, '');
const C = {
  stuA: process.env.COOKIE_STU_A || '',
  stuB: process.env.COOKIE_STU_B || '',
  profA: process.env.COOKIE_PROF_A || '',
  admin: process.env.COOKIE_ADMIN || '',
};
const ATTEMPT_A = process.env.ATTEMPT_A || '';
const ATTEMPT_B = process.env.ATTEMPT_B || '';
const SECRET = process.env.SECRET_STEM_B || '';
const CRON_SECRET = process.env.ONLINE_EXAM_FINALIZE_CRON_SECRET || '';
const WRITE = process.env.PROBE_WRITE === '1';
const ALLOW_CRON = WRITE && process.env.PROBE_ALLOW_CRON === '1';
const results = [];

async function req(path, { method = 'GET', cookie = '', headers = {}, body } = {}) {
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  if (body && !(body instanceof FormData) && typeof body !== 'string') {
    h['content-type'] = 'application/json';
    body = JSON.stringify(body);
  }
  try {
    const res = await fetch(BASE + path, { method, headers: h, body, redirect: 'manual' });
    const text = await res.text().catch(() => '');
    return { status: res.status, text, headers: res.headers };
  } catch (err) {
    return { status: 0, text: '', headers: new Headers(), error: err instanceof Error ? err.message : String(err) };
  }
}

function add(id, name, status, detail) {
  results.push({ id, name, status, detail });
  const mark = status === 'PASS' ? '✓' : status === 'SKIP' ? '·' : '✗';
  console.log(`  ${mark} ${id}  ${name} — ${detail}`);
}
function skip(id, name, why) { add(id, name, 'SKIP', why); }
function expect(id, name, cond, detail) { add(id, name, cond ? 'PASS' : 'FAIL', detail); }

async function main() {
  if (!BASE) {
    console.error('BASE الزامی است (مثال: BASE=http://127.0.0.1:8080 npm run security:probe)');
    process.exit(2);
  }
  console.log(`\nپروب امنیتی دینامیک Batch 2 ← ${BASE}${WRITE ? ' [PROBE_WRITE=1]' : ' [فقط خواندنی]'}\n`);

  // S09 — IDOR افقی بانک سؤالات
  if (C.profA && SECRET) {
    const r = await req('/admin/question-bank', { cookie: C.profA });
    expect('S09', 'بانک استاد A نباید متن سؤال استاد B را ببیند',
      r.status === 200 && !r.text.includes(SECRET), `HTTP ${r.status}`);
  } else skip('S09', 'IDOR بانک سؤالات', 'COOKIE_PROF_A و SECRET_STEM_B لازم است');

  if (C.admin && SECRET) {
    const r = await req('/admin/question-bank', { cookie: C.admin });
    expect('S09b', 'ادمین نباید به بانک سؤالات دسترسی بگیرد',
      [302, 307, 401, 403].includes(r.status) && !r.text.includes(SECRET), `HTTP ${r.status}`);
  }

  // S10 — IDOR افقی تلاش و برگهٔ بازبینی
  if (C.stuA && ATTEMPT_B) {
    const s = await req(`/api/exam/attempt/${ATTEMPT_B}`, { cookie: C.stuA });
    const rv = await req(`/api/exam/attempt/${ATTEMPT_B}/review`, { cookie: C.stuA });
    const leak = SECRET ? (s.text.includes(SECRET) || rv.text.includes(SECRET)) : false;
    expect('S10', 'دانشجو A نباید تلاش/بازبینی B را بخواند',
      [401, 403, 404].includes(s.status) && [401, 403, 404].includes(rv.status) && !leak,
      `state=${s.status} review=${rv.status}${leak ? ' LEAK!' : ''}`);
    if (WRITE) {
      const p = await req(`/api/exam/attempt/${ATTEMPT_B}/answer`, {
        method: 'PATCH', cookie: C.stuA, headers: { origin: BASE }, body: {},
      });
      expect('S10b', 'دانشجو A نباید پاسخ تلاش B را بنویسد',
        [401, 403, 404].includes(p.status), `HTTP ${p.status}`);
    } else skip('S10b', 'نوشتن پاسخ تلاش B', 'PROBE_WRITE=1 لازم است');
  } else skip('S10', 'IDOR تلاش دانشجو', 'COOKIE_STU_A و ATTEMPT_B لازم است');

  // S11 — جداسازی محتوا و هدرهای حساس
  if (C.admin && SECRET) {
    const r = await req(`/admin/online-exams/${process.env.EXAM_ID || '1'}`, { cookie: C.admin });
    expect('S11', 'ادمین نباید متن سؤال را در سازنده ببیند (contentLocked)',
      !r.text.includes(SECRET), `HTTP ${r.status}`);
  } else skip('S11', 'محرمانگی محتوا برای ادمین', 'COOKIE_ADMIN و SECRET_STEM_B لازم است');

  // S12 — عدم تغییر پاسخ پس از تحویل (فقط با explicit submit)
  if (WRITE && C.stuA && ATTEMPT_A && process.env.PROBE_SUBMIT === '1') {
    const s = await req(`/api/exam/attempt/${ATTEMPT_A}/submit`, {
      method: 'POST', cookie: C.stuA, headers: { origin: BASE }, body: {},
    });
    const a = await req(`/api/exam/attempt/${ATTEMPT_A}/answer`, {
      method: 'PATCH', cookie: C.stuA, headers: { origin: BASE }, body: {},
    });
    expect('S12', 'پاسخ پس از تحویل قابل تغییر نیست',
      a.status >= 400, `submit=${s.status} answer=${a.status}`);
  } else skip('S12', 'قفل پاسخ پس از تحویل', 'PROBE_WRITE=1 و PROBE_SUBMIT=1 لازم است');

  // S13 — راز کرون
  {
    const noSecret = await req('/api/cron/online-exam-finalize', { method: 'POST' });
    expect('S13', 'Cron بدون راز رد می‌شود', noSecret.status === 401, `HTTP ${noSecret.status}`);
    if (ALLOW_CRON && CRON_SECRET) {
      const okCron = await req('/api/cron/online-exam-finalize', {
        method: 'POST', headers: { authorization: `Bearer ${CRON_SECRET}` },
      });
      expect('S13b', 'Cron با راز معتبر 200 می‌دهد', okCron.status === 200, `HTTP ${okCron.status}`);
    } else skip('S13b', 'فراخوان Cron با راز', 'PROBE_WRITE=1 و PROBE_ALLOW_CRON=1 و راز لازم است');
  }

  // S14 — CSRF و احراز هویت
  if (C.stuA && ATTEMPT_A) {
    const csrf = await req(`/api/exam/attempt/${ATTEMPT_A}/submit`, {
      method: 'POST', cookie: C.stuA, headers: { origin: 'https://evil.example' }, body: {},
    });
    expect('S14', 'Origin بیگانه در مسیر تغییردهنده آزمون رد می‌شود',
      csrf.status >= 400, `HTTP ${csrf.status}`);
  } else skip('S14', 'CSRF آزمون', 'COOKIE_STU_A و ATTEMPT_A لازم است');
  {
    const anon = await req('/api/exam/attempt/1');
    expect('S14b', 'وضعیت تلاش بدون نشست رد می‌شود', anon.status === 401, `HTTP ${anon.status}`);
  }

  // S15 — Rate limiting روی استعلام عمومی کد ملی (حد ۲۰ در ۱۰ دقیقه)
  {
    let saw429 = false;
    let netError = '';
    for (let i = 0; i < 26; i++) {
      const r = await req('/api/verify/national-id', {
        method: 'POST', body: { token: `probe-${Date.now()}`, value: '0000000000' },
      });
      if (r.status === 429) { saw429 = true; break; }
      if (r.status === 0) { netError = r.error || 'network error'; break; }
    }
    expect('S15', 'سقف نرخ استعلام عمومی فعال است (429)', saw429,
      saw429 ? '429 مشاهده شد' : (netError ? `خطای شبکه: ${netError}` : 'پس از ۲۶ تلاش 429 دیده نشد'));
  }

  // S16 — هدرهای ضدکش و CSP روی پاسخ آزمون
  if (ATTEMPT_A) {
    const r = await req(`/api/exam/attempt/${ATTEMPT_A}`, { cookie: C.stuA });
    const cc = r.headers.get('cache-control') || '';
    const csp = r.headers.get('content-security-policy') || '';
    expect('S16', 'پاسخ آزمون no-store و CSP دارد',
      cc.includes('no-store') && csp.includes("frame-ancestors 'self'"),
      `cache-control="${cc}"`);
  } else skip('S16', 'هدرهای پاسخ آزمون', 'ATTEMPT_A لازم است');

  // S17 — آپلود و سرو فایل
  {
    const t = await req('/api/exam/file?key=../../etc/passwd', { cookie: C.stuA });
    expect('S17', 'کلید فایل خارج از الگو رد می‌شود', t.status === 400, `HTTP ${t.status}`);
  }
  if (WRITE && C.stuA && ATTEMPT_A) {
    const form = new FormData();
    form.set('attemptQuestionId', '1');
    form.set('file', new Blob(['<?php echo 1; ?>'], { type: 'image/png' }), 'payload.php');
    const u = await req(`/api/exam/attempt/${ATTEMPT_A}/upload`, {
      method: 'POST', cookie: C.stuA, headers: { origin: BASE }, body: form,
    });
    expect('S17b', 'آپلود MIME/پسوند ناامن رد می‌شود', u.status >= 400, `HTTP ${u.status}`);
  } else skip('S17b', 'آپلود مخرب', 'PROBE_WRITE=1 لازم است');

  const failed = results.filter(r => r.status === 'FAIL');
  console.log(`\nنتیجه: ${results.length - failed.length}/${results.length} (شکست: ${failed.length})`);
  if (process.env.PROBE_REPORT) {
    writeFileSync(process.env.PROBE_REPORT, JSON.stringify({ base: BASE, results }, null, 2), 'utf8');
  }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
