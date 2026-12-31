/**
 * هستهٔ خالص «ورود با پنجرهٔ واحد خدمات دولت» — بدون دیتابیس، شبکه، `server-only`
 * یا env سراسری تا در تست بدون سرور هم اجرا شود (الگوی `*-core`).
 *
 * ساختار کلی (مصوب: «ساختار را بساز»):
 *  ۱) دکمهٔ ورود → `GET /api/auth/gov-sso/start` → redirect به `auth_url`
 *     با `state` امضاشده (CSRF + مسیر بازگشت).
 *  ۲) سامانهٔ بیرونی بعد از تأیید هویت، با `code` به `redirect_uri` برمی‌گرداند.
 *  ۳) `GET /api/auth/gov-sso/callback` → تبادل code با `client_secret` (+ PKCE
 *     verifier از کوکی httpOnly) روی `token_url` → استخراج کد ملی از پاسخ
 *     (claim تخت، یا داخل `id_token` فقط با امضای معتبر JWKS/HS256) →
 *     تطبیق با Blind Index کد ملی در `users`.
 *  ۴) یک حساب → صدور نشست؛ چند حساب → صفحهٔ انتخاب حساب (همان مسیر ورود رمزی)؛
 *     هیچ حساب → پیام خطای عمومی بدون افشاء وجود/نبود حساب.
 *
 * قواعد امنیتی این هسته:
 *  - هیچ مقدار env (به‌ویژه secret) چاپ/لاگ نمی‌شود؛ فقط وجود و طول بررسی می‌شود.
 *  - `next` فقط مسیر داخلیِ `/...` است تا open redirect ساخته نشود.
 *  - کد ملی فقط با قالب دقیق ۱۰ رقم انگلیسی پذیرفته می‌شود (ارقام فارسی/عربی
 *    ابتدا نرمال می‌شوند).
 */

import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';

export type GovSsoConfig = {
  authUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scope: string;
  /** URL کلیدهای عمومی IdP برای راستی‌آزمایی امضای id_token (RS256) — اختیاری ولی توصیه‌شده */
  jwksUrl?: string;
  /** issuer موردانتظار در claim ‏iss (اگر ست شود سخت‌گیرانه چک می‌شود) */
  issuer?: string;
};

/** کلیدهای env موردنیاز — فقط نام‌ها؛ مقدارها هرگز خوانده/چاپ نمی‌شوند مگر داخل اعتبارسنجی */
export const GOV_SSO_ENV_KEYS = [
  'AFAGH_GOV_SSO_AUTH_URL',
  'AFAGH_GOV_SSO_TOKEN_URL',
  'AFAGH_GOV_SSO_CLIENT_ID',
  'AFAGH_GOV_SSO_CLIENT_SECRET',
  'AFAGH_GOV_SSO_REDIRECT_URI',
  'AFAGH_GOV_SSO_SCOPE',
  'AFAGH_GOV_SSO_JWKS_URL',
  'AFAGH_GOV_SSO_ISSUER',
] as const;

/** حداقل طول secret — کلید کوتاه یعنی پیکربندی ناقص/آزمایشی؛ پذیرفته نمی‌شود */
const MIN_SECRET_LEN = 16;

function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * اعتبارسنجی env — فقط وجود/طول/قالب URL؛ مقدار secret هرگز بازتاب داده نمی‌شود.
 * `null` یعنی «پیکربندی نشده/ناقص» → دکمهٔ ورود دولتی در UI پنهان می‌ماند.
 */
export function govSsoConfigFrom(env: Record<string, string | undefined>): GovSsoConfig | null {
  const authUrl = (env.AFAGH_GOV_SSO_AUTH_URL ?? '').trim();
  const tokenUrl = (env.AFAGH_GOV_SSO_TOKEN_URL ?? '').trim();
  const clientId = (env.AFAGH_GOV_SSO_CLIENT_ID ?? '').trim();
  const clientSecret = (env.AFAGH_GOV_SSO_CLIENT_SECRET ?? '').trim();
  const redirectUri = (env.AFAGH_GOV_SSO_REDIRECT_URI ?? '').trim();
  const scope = (env.AFAGH_GOV_SSO_SCOPE ?? '').trim() || 'openid';
  const jwksUrlRaw = (env.AFAGH_GOV_SSO_JWKS_URL ?? '').trim();
  const issuerRaw = (env.AFAGH_GOV_SSO_ISSUER ?? '').trim();

  if (!isHttpUrl(authUrl) || !isHttpUrl(tokenUrl) || !isHttpUrl(redirectUri)) return null;
  // JWKS اگر ست شده نامعتبر نباشد (پیکربندی ناقص = ردّ صریح، نه نادیده‌گرفتن)
  if (jwksUrlRaw && !isHttpUrl(jwksUrlRaw)) return null;
  if (!clientId) return null;
  if (clientSecret.length < MIN_SECRET_LEN) return null;
  return {
    authUrl, tokenUrl, clientId, clientSecret, redirectUri, scope,
    ...(jwksUrlRaw ? { jwksUrl: jwksUrlRaw } : {}),
    ...(issuerRaw ? { issuer: issuerRaw } : {}),
  };
}

/** نرمال‌سازی کد ملی: ارقام فارسی/عربی → انگلیسی؛ فقط قالب دقیق ۱۰ رقم پذیرفته می‌شود */
export function normalizeNationalCode(raw: unknown): string | null {
  const s = String(raw ?? '')
    .trim()
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  if (!/^\d{10}$/.test(s)) return null;
  return s;
}

/** نام‌های رایج claim برای کد ملی در پاسخ‌های OpenID-گونه */
const NC_CLAIM_KEYS = [
  'national_code',
  'nationalCode',
  'national_id',
  'nationalId',
  'national_number',
  'nationalNumber',
  'id_number',
  'idNumber',
  'person_national_code',
] as const;

/** استخراج کد ملی از claimهای پاسخ — اولین مقدارِ معتبر؛ بدون مقدار نامعتبر → null */
export function extractNationalCode(claims: unknown): string | null {
  if (!claims || typeof claims !== 'object') return null;
  const obj = claims as Record<string, unknown>;
  for (const key of NC_CLAIM_KEYS) {
    const nc = normalizeNationalCode(obj[key]);
    if (nc) return nc;
  }
  return null;
}

/** decode یک بخش base64url از JWT به شیء JSON؛ خراب/غیرشیء → null */
function decodeJwtPart(part: string): Record<string, unknown> | null {
  try {
    const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const obj = JSON.parse(json);
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * payload وسطِ یک JWT (id_token) به‌صورت base64url — فقط decode؛ به‌تنهایی
 * برای اعتماد کافی نیست، راستی‌آزمایی امضا با `verifyJwtSignature` انجام می‌شود.
 */
export function decodeJwtPayload(token: unknown): Record<string, unknown> | null {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3) return null;
  return decodeJwtPart(parts[1]);
}

/** هدر (بخش نخست) JWT — برای خواندن `alg` و `kid` پیش از راستی‌آزمایی */
export function decodeJwtHeader(token: unknown): Record<string, unknown> | null {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3) return null;
  return decodeJwtPart(parts[0]);
}

export type JwtVerifyResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; reason: 'MALFORMED' | 'UNSUPPORTED_ALG' | 'NO_KEY' | 'BAD_SIGNATURE' | 'EXPIRED' | 'BAD_ISSUER' | 'BAD_AUDIENCE' };

/** تلورانس ساعت برای exp/nbf (ثانیه) */
const CLOCK_SKEW_SEC = 60;

/**
 * راستی‌آزمایی کامل امضای id_token:
 *  - RS256 با کلید عمومی از JWKS (`jwks` آرایهٔ JWK)؛ تطبیق با `kid` هدر (یا تنها کلید موجود)
 *  - HS256 با `client_secret` (برای IdPهایی که متقارن امضا می‌کنند)
 *  - `alg=none` و هر الگوریتم دیگر همیشه رد می‌شود
 *  - `exp` اجباری و آینده؛ `nbf` اگر باشد گذشته؛ `iss` اگر در پیکربندی ست شده باشد برابر؛
 *    `aud` اجباری و شامل `clientId`
 * `nowSec` برای تست‌پذیری قابل تزریق است.
 */
export function verifyJwtSignature(
  token: unknown,
  cfg: GovSsoConfig,
  jwks?: readonly Record<string, unknown>[] | null,
  nowSec: number = Math.floor(Date.now() / 1000),
): JwtVerifyResult {
  const raw = String(token ?? '');
  const parts = raw.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1]) return { ok: false, reason: 'MALFORMED' };
  const header = decodeJwtHeader(raw);
  const payload = decodeJwtPayload(raw);
  if (!header || !payload) return { ok: false, reason: 'MALFORMED' };

  const alg = String(header.alg ?? '');
  const signingInput = `${parts[0]}.${parts[1]}`;
  const signature = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');

  if (alg === 'HS256') {
    const expected = createHmac('sha256', cfg.clientSecret).update(signingInput).digest();
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) {
      return { ok: false, reason: 'BAD_SIGNATURE' };
    }
  } else if (alg === 'RS256') {
    const keys = jwks ?? [];
    if (!keys.length) return { ok: false, reason: 'NO_KEY' };
    const kid = typeof header.kid === 'string' ? header.kid : null;
    const jwk = (kid ? keys.find((k) => k.kid === kid) : keys.length === 1 ? keys[0] : undefined);
    if (!jwk) return { ok: false, reason: 'NO_KEY' };
    let okSig = false;
    try {
      // JWK خام از شبکه (Record) است؛ createPublicKey در runtime همان را می‌پذیرد
      const pub = createPublicKey({ key: jwk, format: 'jwk' } as Parameters<typeof createPublicKey>[0]);
      okSig = cryptoVerify('RSA-SHA256', Buffer.from(signingInput), pub, signature);
    } catch {
      return { ok: false, reason: 'NO_KEY' };
    }
    if (!okSig) return { ok: false, reason: 'BAD_SIGNATURE' };
  } else {
    return { ok: false, reason: 'UNSUPPORTED_ALG' };
  }

  // ── claimهای زمانی/مخاطب/ناشر — همه پس از اثبات امضا ──
  const exp = payload.exp;
  if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= nowSec - CLOCK_SKEW_SEC) {
    return { ok: false, reason: 'EXPIRED' };
  }
  const nbf = payload.nbf;
  if (typeof nbf === 'number' && Number.isFinite(nbf) && nbf > nowSec + CLOCK_SKEW_SEC) {
    return { ok: false, reason: 'EXPIRED' };
  }
  if (cfg.issuer && payload.iss !== cfg.issuer) return { ok: false, reason: 'BAD_ISSUER' };
  const aud = payload.aud;
  const audiences = Array.isArray(aud) ? aud.map(String) : typeof aud === 'string' ? [aud] : [];
  if (!audiences.includes(cfg.clientId)) return { ok: false, reason: 'BAD_AUDIENCE' };

  return { ok: true, payload };
}

export type TokenIdentityResult =
  | { nc: string; source: 'flat' | 'id_token' }
  | { nc: null; reason: 'no_claim' | 'bad_id_token' };

/**
 * هویت از پاسخ تبادل توکن با سیاست صریح:
 *  - claim تختِ بدنهٔ پاسخ (مستقیم از token endpoint روی TLS، پس از تبادل
 *    احرازشده با client_secret) پذیرفته می‌شود؛
 *  - claim داخل `id_token` فقط اگر امضا با `verifyJwtSignature` ثابت شود؛
 *  - اگر هر دو باشند، id_token معتبر باشد و کد ملی‌ها ناهمسان باشند → ردّ کامل (نشانهٔ دست‌کاری)؛
 *  - id_token نامعتبر فقط وقتی ردّ کامل است که claim تخت هم نباشد.
 */
export function identityFromTokenResponse(
  resp: unknown,
  cfg: GovSsoConfig,
  jwks?: readonly Record<string, unknown>[] | null,
): TokenIdentityResult {
  const flat = extractNationalCode(resp);
  let nestedNc: string | null = null;
  let idTokenPresent = false;
  if (resp && typeof resp === 'object') {
    const idToken = (resp as Record<string, unknown>).id_token;
    if (typeof idToken === 'string' && idToken.trim()) {
      idTokenPresent = true;
      const v = verifyJwtSignature(idToken, cfg, jwks);
      // id_token نامعتبر فقط وقتی ردّ کامل است که منبع دیگری نباشد؛ claim تختِ
      // همان پاسخِ احرازشده و مستقیم روی TLS به‌تنهایی کافی است.
      if (v.ok) nestedNc = extractNationalCode(v.payload);
      else if (!flat) return { nc: null, reason: 'bad_id_token' };
    }
  }
  if (flat && nestedNc && flat !== nestedNc) return { nc: null, reason: 'bad_id_token' };
  if (nestedNc) return { nc: nestedNc, source: 'id_token' };
  if (flat) return { nc: flat, source: 'flat' };
  return { nc: null, reason: idTokenPresent ? 'bad_id_token' : 'no_claim' };
}

/**
 * کد ملی از پاسخ تبادل توکن — سازگار با امضای قبلی برای مصرف‌کننده‌های قدیمی:
 * بدون `cfg` فقط claim تخت پذیرفته می‌شود و id_tokenِ راستی‌آزمایی‌نشده هرگز
 * پذیرفته نیست. مصرف اصلی باید `identityFromTokenResponse` باشد.
 */
export function nationalCodeFromTokenResponse(
  resp: unknown,
  cfg?: GovSsoConfig,
  jwks?: readonly Record<string, unknown>[] | null,
): string | null {
  const flat = extractNationalCode(resp);
  if (!cfg) {
    if (flat) return flat;
    // بدون پیکربندی امکان راستی‌آزمایی نیست → id_token پذیرفته نمی‌شود
    return null;
  }
  const r = identityFromTokenResponse(resp, cfg, jwks);
  return r.nc;
}

// ── PKCE (RFC 7636, S256) ──

/** تولید verifier تصادفی PKCE (۴۳ کاراکتر base64url از ۳۲ بایت CSPRNG) */
export function generatePkceVerifier(): string {
  return randomBytes(32).toString('base64url');
}

/** challenge متناظر: BASE64URL(SHA256(verifier)) */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(String(verifier ?? ''), 'utf8').digest('base64url');
}

/**
 * مسیر بازگشتِ امن: فقط مسیرهای داخلیِ شروع‌شده با `/` (نه `//host` و نه
 * scheme‌دار)؛ هر چیز دیگری → `/`. مانع open redirect پس از ورود.
 */
export function safeNextPath(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s.startsWith('/')) return '/';
  if (s.startsWith('//') || s.startsWith('/\\')) return '/';
  if (/[\r\n]/.test(s)) return '/';
  return s;
}

/** ساخت URL مجوز (authorize) با پارامترهای استاندارد + state امضاشده (+ PKCE S256 اگر challenge داده شود) */
export function buildAuthorizeUrl(cfg: GovSsoConfig, state: string, pkceChallengeValue?: string): string {
  const u = new URL(cfg.authUrl);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', cfg.clientId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('scope', cfg.scope);
  u.searchParams.set('state', state);
  if (pkceChallengeValue) {
    u.searchParams.set('code_challenge', pkceChallengeValue);
    u.searchParams.set('code_challenge_method', 'S256');
  }
  return u.toString();
}

/** بدنهٔ form تبادل code — secret فقط در همین body می‌رود؛ هرگز لاگ نمی‌شود (+ verifierِ PKCE اگر داده شود) */
export function tokenExchangeBody(cfg: GovSsoConfig, code: string, pkceVerifier?: string): Record<string, string> {
  const body: Record<string, string> = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: cfg.redirectUri,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    scope: cfg.scope,
  };
  if (pkceVerifier) body.code_verifier = pkceVerifier;
  return body;
}
