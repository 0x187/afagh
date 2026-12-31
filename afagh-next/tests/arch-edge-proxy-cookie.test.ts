/**
 * تست واحد B-P0-1 — dual-read کوکی نشست در پروکسی لبه + سیاست نوشتن/حذف کوکی.
 *
 * اجرا:
 *   ./node_modules/.bin/tsx tests/arch-edge-proxy-cookie.test.ts
 */
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { proxy, config } from '../src/proxy';
import {
  SESSION_COOKIE,
  SESSION_COOKIE_HOST,
  isSessionTokenShape,
  sessionCookieNamesToWrite,
} from '../src/lib/session-cookie-policy';

let pass = 0, fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg); }
}

const VALID_TOKEN = 'a'.repeat(64);
const VALID_TOKEN_2 = '0123456789abcdef'.repeat(4);

function makeReq(path: string, cookies: Record<string, string> = {}): NextRequest {
  const req = new NextRequest(`https://afagh.example${path}`);
  for (const [k, v] of Object.entries(cookies)) req.cookies.set(k, v);
  return req;
}

function isPassedThrough(res: Response): boolean {
  return res.headers.get('location') === null && res.headers.get('x-middleware-next') === '1';
}

function isRedirectedToLogin(res: Response, expectedNext: string): boolean {
  const loc = res.headers.get('location');
  if (!loc || (res.status !== 307 && res.status !== 308)) return false;
  const u = new URL(loc);
  return u.pathname === '/login' && u.searchParams.get('next') === expectedNext;
}

console.log('\n— شکل توکن —');
ok(isSessionTokenShape(VALID_TOKEN) === true, '۶۴ hex کوچک معتبر است');
ok(isSessionTokenShape('A'.repeat(64)) === false, 'hex بزرگ رد می‌شود');
ok(isSessionTokenShape('a'.repeat(63)) === false, '۶۳ کاراکتر رد می‌شود');
ok(isSessionTokenShape('a'.repeat(65)) === false, '۶۵ کاراکتر رد می‌شود');
ok(isSessionTokenShape('') === false && isSessionTokenShape(undefined) === false, 'خالی/undefined رد می‌شود');

console.log('\n— dual-read در proxy() —');
{
  const res = proxy(makeReq('/student/dashboard', { [SESSION_COOKIE_HOST]: VALID_TOKEN }));
  ok(isPassedThrough(res), 'فقط __Host-afagh_session معتبر → عبور (بدون ریدایرکت /login)');
}
{
  const res = proxy(makeReq('/professor/courses', { [SESSION_COOKIE]: VALID_TOKEN_2 }));
  ok(isPassedThrough(res), 'فقط token قدیمی معتبر → عبور');
}
{
  const res = proxy(makeReq('/admin', { [SESSION_COOKIE_HOST]: VALID_TOKEN, [SESSION_COOKIE]: VALID_TOKEN_2 }));
  ok(isPassedThrough(res), 'هر دو کوکی معتبر → عبور');
}
{
  const res = proxy(makeReq('/student/dashboard', { [SESSION_COOKIE_HOST]: 'bad', [SESSION_COOKIE]: VALID_TOKEN_2 }));
  ok(isPassedThrough(res), 'Host خراب + token قدیمی سالم → عبور (شرط OR لبه)');
}
{
  const res = proxy(makeReq('/student/dashboard', { [SESSION_COOKIE_HOST]: VALID_TOKEN, [SESSION_COOKIE]: 'bad' }));
  ok(isPassedThrough(res), 'Host سالم + token قدیمی خراب → عبور');
}
{
  const res = proxy(makeReq('/student/dashboard?tab=1&next=/evil'));
  ok(isRedirectedToLogin(res, '/student/dashboard'), 'بدون کوکی → /login?next=/student/dashboard (کوئری کهنه حذف می‌شود)');
}
{
  const res = proxy(makeReq('/admin/users', { [SESSION_COOKIE]: 'xyz' }));
  ok(isRedirectedToLogin(res, '/admin/users'), 'token با قالب نامعتبر → ریدایرکت /login');
}
{
  const res = proxy(makeReq('/student/exams', { [SESSION_COOKIE_HOST]: 'B'.repeat(64), [SESSION_COOKIE]: 'short' }));
  ok(isRedirectedToLogin(res, '/student/exams'), 'هر دو کوکی نامعتبر (hex بزرگ/کوتاه) → ریدایرکت /login');
}

console.log('\n— مسیرهای عمومی و ایستا و بین‌پورتالی —');
for (const p of ['/change-password', '/login', '/logout']) {
  ok(isPassedThrough(proxy(makeReq(p))), `${p} بدون کوکی عبور می‌کند`);
}
ok(isPassedThrough(proxy(makeReq('/student/logo.png'))), 'دارایی ایستا (.png) بدون کوکی عبور می‌کند');
ok(isPassedThrough(proxy(makeReq('/fonts/vazir.woff2'))), 'فونت ایستا (.woff2) بدون کوکی عبور می‌کند');
{
  const matcher = config.matcher;
  ok(matcher.includes('/messenger/:path*'), 'matcher مسیر /messenger را حفظ می‌کند');
  ok(isPassedThrough(proxy(makeReq('/messenger', { [SESSION_COOKIE_HOST]: VALID_TOKEN }))), '/messenger با کوکی Host معتبر عبور می‌کند');
  ok(isRedirectedToLogin(proxy(makeReq('/messenger/thread/5')), '/messenger/thread/5'), '/messenger بدون کوکی در لبه محافظت می‌شود');
}

console.log('\n— تصمیم خالص نام‌های کوکی برای نوشتن/حذف —');
assert.deepEqual(sessionCookieNamesToWrite(true, true), {
  write: [SESSION_COOKIE_HOST], delete: [SESSION_COOKIE],
});
ok(true, 'گیت روشن + Secure: فقط __Host- نوشته و token قدیمی حذف می‌شود');

assert.deepEqual(sessionCookieNamesToWrite(false, true), {
  write: [SESSION_COOKIE], delete: [],
});
ok(true, 'گیت روشن + HTTP غیر-Secure: فقط token نوشته و __Host- نوشته نمی‌شود');

assert.deepEqual(sessionCookieNamesToWrite(true, false), {
  write: [SESSION_COOKIE], delete: [],
});
ok(true, 'گیت خاموش + Secure: فقط token نوشته و __Host- نوشته نمی‌شود');

assert.deepEqual(sessionCookieNamesToWrite(false, false), {
  write: [SESSION_COOKIE], delete: [],
});
ok(true, 'گیت خاموش + HTTP: فقط token نوشته می‌شود');

console.log('\n— اثر بر روی cookieStore (mock مطابق امضای Next) —');
{
  const setCalls: Array<{ name: string; value: string; opts?: Record<string, unknown> }> = [];
  const deleteCalls: Array<{ name: string; path?: string }> = [];
  const store = {
    set(name: string, value: string, opts?: Record<string, unknown>) { setCalls.push({ name, value, opts }); },
    delete(arg: string | { name: string; path?: string }) {
      deleteCalls.push(typeof arg === 'string' ? { name: arg } : arg);
    },
  };
  const plan = sessionCookieNamesToWrite(true, true);
  for (const name of plan.write) {
    store.set(name, VALID_TOKEN, { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 14400 });
  }
  for (const name of plan.delete) {
    store.delete({ name, path: '/' });
  }
  ok(setCalls.length === 1 && setCalls[0].name === SESSION_COOKIE_HOST && setCalls[0].value === VALID_TOKEN && setCalls[0].opts?.secure === true && setCalls[0].opts?.path === '/', 'فقط __Host- با Secure و Path=/ نوشته شد');
  ok(deleteCalls.length === 1 && deleteCalls[0].name === SESSION_COOKIE && deleteCalls[0].path === '/', 'token قدیمی با Path=/ صریح حذف شد');
}

if (fail) { console.log(`\n✗ ${fail} failed, ${pass} passed`); process.exit(1); }
console.log(`\n✓ همهٔ آزمون‌ها گذشت (${pass})`);
