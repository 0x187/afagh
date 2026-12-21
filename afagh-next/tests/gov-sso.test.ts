import {
  GOV_SSO_ENV_KEYS,
  buildAuthorizeUrl,
  decodeJwtPayload,
  extractNationalCode,
  govSsoConfigFrom,
  nationalCodeFromTokenResponse,
  normalizeNationalCode,
  safeNextPath,
  tokenExchangeBody,
} from '../src/lib/gov-sso-core';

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

console.log('gov-sso');

// ── کلیدهای env (فقط نام‌ها؛ مقدارها هرگز در تست چاپ نمی‌شوند) ──
ok('کلید client_id تعریف شده', GOV_SSO_ENV_KEYS.includes('AFAGH_GOV_SSO_CLIENT_ID'));
ok('کلید client_secret تعریف شده', GOV_SSO_ENV_KEYS.includes('AFAGH_GOV_SSO_CLIENT_SECRET'));
ok('کلید auth_url تعریف شده', GOV_SSO_ENV_KEYS.includes('AFAGH_GOV_SSO_AUTH_URL'));
ok('کلید token_url تعریف شده', GOV_SSO_ENV_KEYS.includes('AFAGH_GOV_SSO_TOKEN_URL'));
ok('کلید redirect_uri تعریف شده', GOV_SSO_ENV_KEYS.includes('AFAGH_GOV_SSO_REDIRECT_URI'));

// ── اعتبارسنجی پیکربندی (وجود/طول/قالب؛ بدون بازتاب مقدار) ──
eq('بدون env → پیکربندی ناقص', govSsoConfigFrom({}), null);
eq('URL نامعتبر → رد', govSsoConfigFrom({
  AFAGH_GOV_SSO_AUTH_URL: 'not-a-url',
  AFAGH_GOV_SSO_TOKEN_URL: 'https://sso.example.gov.ir/token',
  AFAGH_GOV_SSO_CLIENT_ID: 'c1',
  AFAGH_GOV_SSO_CLIENT_SECRET: 'secret-1234567890123456',
  AFAGH_GOV_SSO_REDIRECT_URI: 'https://b.example.ir/cb',
}), null);
eq('secret کوتاه → رد', govSsoConfigFrom({
  AFAGH_GOV_SSO_AUTH_URL: 'https://sso.example.gov.ir/authorize',
  AFAGH_GOV_SSO_TOKEN_URL: 'https://sso.example.gov.ir/token',
  AFAGH_GOV_SSO_CLIENT_ID: 'c1',
  AFAGH_GOV_SSO_CLIENT_SECRET: 'short',
  AFAGH_GOV_SSO_REDIRECT_URI: 'https://b.example.ir/cb',
}), null);
eq('clientId خالی → رد', govSsoConfigFrom({
  AFAGH_GOV_SSO_AUTH_URL: 'https://sso.example.gov.ir/authorize',
  AFAGH_GOV_SSO_TOKEN_URL: 'https://sso.example.gov.ir/token',
  AFAGH_GOV_SSO_CLIENT_ID: '  ',
  AFAGH_GOV_SSO_CLIENT_SECRET: 'secret-1234567890123456',
  AFAGH_GOV_SSO_REDIRECT_URI: 'https://b.example.ir/cb',
}), null);

const goodEnv: Record<string, string | undefined> = {
  AFAGH_GOV_SSO_AUTH_URL: 'https://sso.example.gov.ir/authorize',
  AFAGH_GOV_SSO_TOKEN_URL: 'https://sso.example.gov.ir/token',
  AFAGH_GOV_SSO_CLIENT_ID: 'afagh-client',
  AFAGH_GOV_SSO_CLIENT_SECRET: 'test-secret-value-1234567890',
  AFAGH_GOV_SSO_REDIRECT_URI: 'https://b.example.ir/api/auth/gov-sso/callback',
};
const cfg = govSsoConfigFrom(goodEnv);
ok('پیکربندی کامل پذیرفته می‌شود', cfg !== null);
eq('scope پیش‌فرض openid', cfg?.scope, 'openid');
eq('scope سفارشی حفظ می‌شود', govSsoConfigFrom({ ...goodEnv, AFAGH_GOV_SSO_SCOPE: 'openid profile' })?.scope, 'openid profile');
eq('فضای اضافی trim می‌شود', govSsoConfigFrom({ ...goodEnv, AFAGH_GOV_SSO_CLIENT_ID: '  afagh-client  ' })?.clientId, 'afagh-client');

// ── نرمال‌سازی کد ملی ──
eq('۱۰ رقم انگلیسی پذیرفته', normalizeNationalCode('0012345678'), '0012345678');
eq('صفرهای پیشرو حفظ می‌شوند', normalizeNationalCode('0076543210'), '0076543210');
eq('ارقام فارسی نرمال می‌شود', normalizeNationalCode('۰۰۱۲۳۴۵۶۷۸'), '0012345678');
eq('ارقام عربی نرمال می‌شود', normalizeNationalCode('٠٠١٢٣٤٥٦٧٨'), '0012345678');
eq('۹ رقم رد می‌شود', normalizeNationalCode('123456789'), null);
eq('۱۱ رقم رد می‌شود', normalizeNationalCode('12345678901'), null);
eq('حروف رد می‌شود', normalizeNationalCode('123456789a'), null);
eq('فضای داخلی رد می‌شود', normalizeNationalCode('1234 567890'), null);
eq('null رد می‌شود', normalizeNationalCode(null), null);

// ── استخراج claim ──
eq('claim با نام underscore', extractNationalCode({ national_code: '0012345678' }), '0012345678');
eq('claim با نام camelCase', extractNationalCode({ nationalCode: '0012345678' }), '0012345678');
eq('claim national_id', extractNationalCode({ national_id: '۰۰۱۲۳۴۵۶۷۸' }), '0012345678');
eq('claim id_number', extractNationalCode({ id_number: '0012345678' }), '0012345678');
eq('claim نامعتبر → null', extractNationalCode({ national_code: '123' }), null);
eq('بدون claim → null', extractNationalCode({ sub: 'x' }), null);
eq('غیر شیء → null', extractNationalCode('0012345678'), null);

// ── decode id_token ──
const fakeJwt = ['hdr', Buffer.from(JSON.stringify({ national_code: '0012345678' })).toString('base64url'), 'sig'].join('.');
eq('payload وسط JWT خوانده می‌شود', decodeJwtPayload(fakeJwt)?.national_code, '0012345678');
eq('JWT خراب → null', decodeJwtPayload('not-a-jwt'), null);
eq('غیر رشته → null', decodeJwtPayload(null), null);

// ── کد ملی از پاسخ تبادل توکن ──
eq('claim تخت پاسخ', nationalCodeFromTokenResponse({ access_token: 'x', national_code: '0012345678' }), '0012345678');
eq('claim داخل id_token', nationalCodeFromTokenResponse({ access_token: 'x', id_token: fakeJwt }), '0012345678');
eq('بدون کد ملی → null', nationalCodeFromTokenResponse({ access_token: 'x' }), null);

// ── مسیر بازگشت امن (مانع open redirect) ──
eq('مسیر داخلی حفظ می‌شود', safeNextPath('/professor'), '/professor');
eq('query حفظ می‌شود', safeNextPath('/login?x=1'), '/login?x=1');
eq('مسیر خالی → /', safeNextPath(''), '/');
eq('مطلق خارجی → /', safeNextPath('https://evil.example'), '/');
eq('protocol-relative → /', safeNextPath('//evil.example'), '/');
eq('backslash-variant → /', safeNextPath('/\\evil.example'), '/');
eq('javascript: → /', safeNextPath('javascript:alert(1)'), '/');
eq('شامل newline → /', safeNextPath('/professor\nSet-Cookie: x'), '/');
eq('null → /', safeNextPath(null), '/');

// ── URL مجوز ──
const authUrl = new URL(buildAuthorizeUrl(cfg!, 'STATE_TOKEN_VALUE'));
eq('response_type=code', authUrl.searchParams.get('response_type'), 'code');
eq('client_id ارسال می‌شود', authUrl.searchParams.get('client_id'), 'afagh-client');
eq('redirect_uri ارسال می‌شود', authUrl.searchParams.get('redirect_uri'), goodEnv.AFAGH_GOV_SSO_REDIRECT_URI);
eq('scope ارسال می‌شود', authUrl.searchParams.get('scope'), 'openid');
eq('state ارسال می‌شود', authUrl.searchParams.get('state'), 'STATE_TOKEN_VALUE');
eq('مسیر auth_url حفظ می‌شود', authUrl.pathname, '/authorize');

// ── بدنهٔ تبادل code — secret فقط در body؛ مقدارش اینجا چاپ نمی‌شود ──
const body = tokenExchangeBody(cfg!, 'AUTH_CODE_VALUE');
eq('grant_type صحیح', body.grant_type, 'authorization_code');
eq('code عیناً ارسال می‌شود', body.code, 'AUTH_CODE_VALUE');
eq('redirect_uri تطبیق دارد', body.redirect_uri, goodEnv.AFAGH_GOV_SSO_REDIRECT_URI);
eq('client_id ارسال می‌شود', body.client_id, 'afagh-client');
ok('secret در body هست و حداقل ۱۶ کاراکتر است', typeof body.client_secret === 'string' && body.client_secret.length >= 16);
ok('secret عیناً همان مقدار env است (بدون چاپ مقدار)', body.client_secret === goodEnv.AFAGH_GOV_SSO_CLIENT_SECRET);

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail > 0) process.exit(1);
