import { createHash, createHmac, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  GOV_SSO_ENV_KEYS,
  buildAuthorizeUrl,
  decodeJwtHeader,
  decodeJwtPayload,
  extractNationalCode,
  generatePkceVerifier,
  govSsoConfigFrom,
  identityFromTokenResponse,
  nationalCodeFromTokenResponse,
  normalizeNationalCode,
  pkceChallenge,
  safeNextPath,
  tokenExchangeBody,
  verifyJwtSignature,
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

// ── کد ملی از پاسخ تبادل توکن (سیاست جدید: id_token فقط با امضای معتبر) ──
eq('claim تخت پاسخ', nationalCodeFromTokenResponse({ access_token: 'x', national_code: '0012345678' }), '0012345678');
eq('claim داخل id_tokenِ بی‌امضا بدون cfg → رد', nationalCodeFromTokenResponse({ access_token: 'x', id_token: fakeJwt }), null);
eq('بدون کد ملی → null', nationalCodeFromTokenResponse({ access_token: 'x' }), null);

// ── راستی‌آزمایی امضای id_token ──
const nowSec = Math.floor(Date.now() / 1000);
const b64u = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function hs256Token(payload: Record<string, unknown>, secret: string, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }): string {
  const input = `${b64u(header)}.${b64u(payload)}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}
const hsPayload = { national_code: '0012345678', iss: 'https://issuer.example.gov.ir', aud: 'afagh-client', exp: nowSec + 300, iat: nowSec };
const hsGood = hs256Token(hsPayload, 'test-secret-value-1234567890');
eq('هدر JWT خوانده می‌شود', decodeJwtHeader(hsGood)?.alg, 'HS256');
ok('HS256 معتبر پذیرفته می‌شود', verifyJwtSignature(hsGood, cfg!).ok === true);
eq('HS256 با کلید اشتباه رد می‌شود', verifyJwtSignature(hsGood, { ...cfg!, clientSecret: 'wrong-secret-value-0000000000' }).ok, false);
const noneToken = `${b64u({ alg: 'none', typ: 'JWT' })}.${b64u(hsPayload)}.`;
eq('alg=none همیشه رد می‌شود', verifyJwtSignature(noneToken, cfg!).ok, false);
eq('alg=none دلیل UNSUPPORTED_ALG', (verifyJwtSignature(noneToken, cfg!) as { reason?: string }).reason, 'UNSUPPORTED_ALG');
ok('توکن منقضی رد می‌شود', verifyJwtSignature(hs256Token({ ...hsPayload, exp: nowSec - 3600 }, 'test-secret-value-1234567890'), cfg!).ok === false);
ok('aud اشتباه رد می‌شود', verifyJwtSignature(hs256Token({ ...hsPayload, aud: 'other-client' }, 'test-secret-value-1234567890'), cfg!).ok === false);
ok('aud بدون clientId در آرایه رد می‌شود', verifyJwtSignature(hs256Token({ ...hsPayload, aud: ['a', 'b'] }, 'test-secret-value-1234567890'), cfg!).ok === false);
const cfgIssuer = govSsoConfigFrom({ ...goodEnv, AFAGH_GOV_SSO_ISSUER: 'https://issuer.example.gov.ir' })!;
ok('iss برابر پیکربندی پذیرفته می‌شود', verifyJwtSignature(hsGood, cfgIssuer).ok === true);
ok('iss ناهمسان رد می‌شود', verifyJwtSignature(hsGood, { ...cfgIssuer, issuer: 'https://evil.example' }).ok === false);

// RS256 با JWKS
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'test-key-1', alg: 'RS256', use: 'sig' };
function rs256Token(payload: Record<string, unknown>): string {
  const input = `${b64u({ alg: 'RS256', typ: 'JWT', kid: 'test-key-1' })}.${b64u(payload)}`;
  const sig = cryptoSign('RSA-SHA256', Buffer.from(input), privateKey);
  return `${input}.${sig.toString('base64url')}`;
}
const rsGood = rs256Token(hsPayload);
ok('RS256 با JWKS پذیرفته می‌شود', verifyJwtSignature(rsGood, cfg!, [jwk]).ok === true);
eq('RS256 بدون JWKS رد می‌شود (NO_KEY)', (verifyJwtSignature(rsGood, cfg!, null) as { reason?: string }).reason, 'NO_KEY');
eq('RS256 بدون JWKS در resolver رد می‌شود', identityFromTokenResponse({ id_token: rsGood }, cfg!, null).nc, null);
eq('RS256 معتبر در resolver کد ملی می‌دهد', identityFromTokenResponse({ id_token: rsGood }, cfg!, [jwk]).nc, '0012345678');
const rsTampered = `${rsGood.split('.').slice(0, 2).join('.')}.${Buffer.from('forged-signature-bytes').toString('base64url')}`;
ok('RS256 دست‌کاری‌شده رد می‌شود', verifyJwtSignature(rsTampered, cfg!, [jwk]).ok === false);
eq('HS256 معتبر در resolver', identityFromTokenResponse({ id_token: hsGood }, cfg!).nc, '0012345678');
eq('claim تخت بر id_token نامعتبر مقدم است', identityFromTokenResponse({ national_code: '0012345678', id_token: fakeJwt }, cfg!).nc, '0012345678');
eq('ناهمسانی claim تخت و id_token معتبر → رد', identityFromTokenResponse({ national_code: '0098765432', id_token: hsGood }, cfg!).nc, null);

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

// ── PKCE S256 ──
const verifier = generatePkceVerifier();
ok('verifier طول مناسب دارد', verifier.length >= 43);
ok('verifier یکتا تولید می‌شود', generatePkceVerifier() !== verifier);
eq('challenge برابر BASE64URL(SHA256(verifier))', pkceChallenge(verifier), createHash('sha256').update(verifier, 'utf8').digest('base64url'));
const authUrlPkce = new URL(buildAuthorizeUrl(cfg!, 'STATE_TOKEN_VALUE', pkceChallenge(verifier)));
eq('code_challenge در authorize URL', authUrlPkce.searchParams.get('code_challenge'), pkceChallenge(verifier));
eq('code_challenge_method=S256', authUrlPkce.searchParams.get('code_challenge_method'), 'S256');
eq('بدون PKCE پارامتر ارسال نمی‌شود', new URL(buildAuthorizeUrl(cfg!, 'S')).searchParams.get('code_challenge'), null);
eq('code_verifier در تبادل', tokenExchangeBody(cfg!, 'AUTH_CODE_VALUE', verifier).code_verifier, verifier);
eq('بدون verifier در تبادل نیست', tokenExchangeBody(cfg!, 'AUTH_CODE_VALUE').code_verifier, undefined);
// پیکربندی JWKS/issuer اختیاری
eq('JWKS نامعتبر → رد پیکربندی', govSsoConfigFrom({ ...goodEnv, AFAGH_GOV_SSO_JWKS_URL: 'not-a-url' }), null);
eq('JWKS معتبر → پذیرفته و ذخیره', govSsoConfigFrom({ ...goodEnv, AFAGH_GOV_SSO_JWKS_URL: 'https://sso.example.gov.ir/jwks.json' })?.jwksUrl, 'https://sso.example.gov.ir/jwks.json');
ok('کلید JWKS در فهرست env هست', GOV_SSO_ENV_KEYS.includes('AFAGH_GOV_SSO_JWKS_URL'));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail > 0) process.exit(1);
