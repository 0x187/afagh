import {
  MINISTRY_TIMEOUT_MS,
  isTimeoutError,
  ministryReasonLabel,
  ministryStatusLabel,
  normalizeMinistryResponse,
  resolveAdapterConfig,
  toPersianMinistryError,
} from '../src/lib/ministry-adapter-core';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
}
function eq(name: string, a: unknown, b: unknown) {
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (same) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n    expected=${JSON.stringify(b)}\n    actual=${JSON.stringify(a)}`); }
}

console.log('ministry-adapter-core');

const SECRET_BASE = 'https://secret-ministry.example.internal/private';
const SECRET_KEY = 'TOPSECRET_MINISTRY_KEY_12345';

function assertNoSecretLeak(name: string, value: unknown) {
  const text = JSON.stringify(value) ?? String(value);
  ok(`${name}: مقدار MINISTRY_API_BASE در خروجی نیست`, !text.includes(SECRET_BASE));
  ok(`${name}: مقدار MINISTRY_API_KEY در خروجی نیست`, !text.includes(SECRET_KEY));
}

// --- بدون env → DISABLED ---
{
  const cfg = resolveAdapterConfig({});
  eq('بدون env: غیرفعال', cfg.enabled, false);
  eq('بدون env: reason', cfg.reason, 'DISABLED_MISSING_CONFIG');
  eq('بدون env: basePresent', cfg.basePresent, false);
  eq('بدون env: keyPresent', cfg.keyPresent, false);
  assertNoSecretLeak('بدون env', cfg);
}

// --- base بدون key → DISABLED ---
{
  const cfg = resolveAdapterConfig({ MINISTRY_API_BASE: SECRET_BASE });
  eq('base بدون key: غیرفعال', cfg.enabled, false);
  eq('base بدون key: reason', cfg.reason, 'DISABLED_MISSING_KEY');
  eq('base بدون key: basePresent', cfg.basePresent, true);
  eq('base بدون key: keyPresent', cfg.keyPresent, false);
  assertNoSecretLeak('base بدون key', cfg);
  const keys = Object.keys(cfg).sort();
  ok('base بدون key: خروجی فقط فیلدهای ایمن دارد', JSON.stringify(keys) === JSON.stringify(['basePresent', 'enabled', 'keyPresent', 'reason']));
}

// --- key بدون base → DISABLED ---
{
  const cfg = resolveAdapterConfig({ MINISTRY_API_KEY: SECRET_KEY });
  eq('key بدون base: غیرفعال', cfg.enabled, false);
  eq('key بدون base: reason', cfg.reason, 'DISABLED_MISSING_BASE');
  eq('key بدون base: basePresent', cfg.basePresent, false);
  eq('key بدون base: keyPresent', cfg.keyPresent, true);
  assertNoSecretLeak('key بدون base', cfg);
}

// --- مقادیر خالی/فضا → DISABLED ---
{
  const cfg = resolveAdapterConfig({ MINISTRY_API_BASE: '   ', MINISTRY_API_KEY: '\n\t' });
  eq('فضای خالی: غیرفعال', cfg.enabled, false);
  eq('فضای خالی: reason', cfg.reason, 'DISABLED_MISSING_CONFIG');
}

// --- هر دو موجود → READY (اما بدون افشای مقدار) ---
{
  const cfg = resolveAdapterConfig({ MINISTRY_API_BASE: SECRET_BASE, MINISTRY_API_KEY: SECRET_KEY });
  eq('هر دو موجود: فعال', cfg.enabled, true);
  eq('هر دو موجود: reason', cfg.reason, 'READY');
  eq('هر دو موجود: basePresent', cfg.basePresent, true);
  eq('هر دو موجود: keyPresent', cfg.keyPresent, true);
  assertNoSecretLeak('هر دو موجود', cfg);
  ok('config مقدار base را ندارد', !('base' in (cfg as Record<string, unknown>)) && !('MINISTRY_API_BASE' in (cfg as Record<string, unknown>)));
  ok('config مقدار key را ندارد', !('key' in (cfg as Record<string, unknown>)) && !('MINISTRY_API_KEY' in (cfg as Record<string, unknown>)));
}

// --- برچسب‌های فارسی وضعیت ---
{
  const disabled = resolveAdapterConfig({});
  ok('برچسب غیرفعال فارسی است', ministryStatusLabel(disabled).includes('غیرفعال'));
  ok('برچسب غیرفعال مقدار secret ندارد', !ministryStatusLabel(disabled).includes(SECRET_KEY));
  const ready = resolveAdapterConfig({ MINISTRY_API_BASE: SECRET_BASE, MINISTRY_API_KEY: SECRET_KEY });
  ok('برچسب آماده فارسی است', ministryStatusLabel(ready).includes('پیکربندی‌شده'));
  assertNoSecretLeak('برچسب آماده', ministryStatusLabel(ready));
  eq('reason فارسی READY', ministryReasonLabel('READY'), 'پیکربندی کامل');
  ok('reason فارسی missing key', ministryReasonLabel('DISABLED_MISSING_KEY').includes('کلید'));
}

// --- نرمال‌سازی پاسخ ---
{
  const n = normalizeMinistryResponse({ status: 'OK', message: 'ثبت شد', nationalId: '0012345678', secret: SECRET_KEY });
  eq('نرمال‌سازی: received', n.received, true);
  eq('نرمال‌سازی: status', n.status, 'OK');
  eq('نرمال‌سازی: message', n.message, 'ثبت شد');
  eq('نرمال‌سازی: rawType', n.rawType, 'object');
  const text = JSON.stringify(n);
  ok('نرمال‌سازی: PII/فیلد اضافی عبور نکرده', !text.includes('0012345678'));
  ok('نرمال‌سازی: secret عبور نکرده', !text.includes(SECRET_KEY));
  ok('نرمال‌سازی: کلید nationalId در خروجی نیست', !('nationalId' in (n as Record<string, unknown>)));
}
{
  const n = normalizeMinistryResponse(null);
  eq('نرمال‌سازی null: rawType', n.rawType, 'null');
  eq('نرمال‌سازی null: status', n.status, null);
}
{
  const n = normalizeMinistryResponse([1, 2, 3]);
  eq('نرمال‌سازی array: rawType', n.rawType, 'array');
  eq('نرمال‌سازی array: status', n.status, null);
}
{
  const n = normalizeMinistryResponse('plain');
  eq('نرمال‌سازی string: rawType', n.rawType, 'string');
}
{
  const long = 'x'.repeat(500);
  const n = normalizeMinistryResponse({ status: long, message: long });
  ok('نرمال‌سازی: status کوتاه می‌شود', (n.status ?? '').length <= 200);
  ok('نرمال‌سازی: message کوتاه می‌شود', (n.message ?? '').length <= 200);
}

// --- خطای فارسی ---
{
  eq('خطای DISABLED فارسی', toPersianMinistryError(null, 'DISABLED'), 'استعلام وزارت غیرفعال است (پیکربندی ناقص).');
  eq('خطای INVALID_CONFIG فارسی', toPersianMinistryError(null, 'INVALID_CONFIG'), 'پیکربندی استعلام وزارت نامعتبر است.');
  eq('خطای TIMEOUT فارسی', toPersianMinistryError(null, 'TIMEOUT'), 'مهلت پاسخ‌گویی سرویس وزارت به پایان رسید.');
  eq('خطای BAD_RESPONSE فارسی', toPersianMinistryError(null, 'BAD_RESPONSE'), 'پاسخ دریافتی از سرویس وزارت نامعتبر است.');
  eq('خطای HTTP_ERROR فارسی', toPersianMinistryError(null, 'HTTP_ERROR'), 'سرویس وزارت پاسخ ناموفق برگرداند.');
}
{
  const abortErr = new Error('The operation was aborted');
  abortErr.name = 'AbortError';
  ok('AbortError → پیام فارسی timeout', toPersianMinistryError(abortErr).includes('مهلت'));
  ok('isTimeoutError تشخیص AbortError', isTimeoutError(abortErr) === true);
}
{
  const netErr = new Error('fetch failed ENOTFOUND secret-host.internal');
  const msg = toPersianMinistryError(netErr);
  ok('خطای شبکه فارسی است', msg.includes('ارتباط'));
  ok('خطای شبکه مقدار میزبان/secret را لو نمی‌دهد', !msg.includes('secret-host') && !msg.includes('ENOTFOUND'));
}
{
  const unknown = toPersianMinistryError(new Error('some internal stack with /etc/secret'));
  ok('خطای ناشناخته فارسی و ایمن', unknown === 'خطای نامشخص در استعلام وزارت رخ داد.');
  ok('خطای ناشناخته جزئیات را لو نمی‌دهد', !unknown.includes('/etc/secret'));
}

// --- ثابت timeout ---
eq('timeout ثابت ۵ ثانیه', MINISTRY_TIMEOUT_MS, 5000);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
