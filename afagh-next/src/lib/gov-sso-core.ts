/**
 * هستهٔ خالص «ورود با پنجرهٔ واحد خدمات دولت» — بدون دیتابیس، شبکه، `server-only`
 * یا env سراسری تا در تست بدون سرور هم اجرا شود (الگوی `*-core`).
 *
 * ساختار کلی (مصوب: «ساختار را بساز»):
 *  ۱) دکمهٔ ورود → `GET /api/auth/gov-sso/start` → redirect به `auth_url`
 *     با `state` امضاشده (CSRF + مسیر بازگشت).
 *  ۲) سامانهٔ بیرونی بعد از تأیید هویت، با `code` به `redirect_uri` برمی‌گرداند.
 *  ۳) `GET /api/auth/gov-sso/callback` → تبادل code با `client_secret` روی
 *     `token_url` → استخراج کد ملی از پاسخ → تطبیق با `users.nationalCode`.
 *  ۴) یک حساب → صدور نشست؛ چند حساب → صفحهٔ انتخاب حساب (همان مسیر ورود رمزی)؛
 *     هیچ حساب → پیام خطای عمومی بدون افشاء وجود/نبود حساب.
 *
 * قواعد امنیتی این هسته:
 *  - هیچ مقدار env (به‌ویژه secret) چاپ/لاگ نمی‌شود؛ فقط وجود و طول بررسی می‌شود.
 *  - `next` فقط مسیر داخلیِ `/...` است تا open redirect ساخته نشود.
 *  - کد ملی فقط با قالب دقیق ۱۰ رقم انگلیسی پذیرفته می‌شود (ارقام فارسی/عربی
 *    ابتدا نرمال می‌شوند).
 */

export type GovSsoConfig = {
  authUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scope: string;
};

/** کلیدهای env موردنیاز — فقط نام‌ها؛ مقدارها هرگز خوانده/چاپ نمی‌شوند مگر داخل اعتبارسنجی */
export const GOV_SSO_ENV_KEYS = [
  'AFAGH_GOV_SSO_AUTH_URL',
  'AFAGH_GOV_SSO_TOKEN_URL',
  'AFAGH_GOV_SSO_CLIENT_ID',
  'AFAGH_GOV_SSO_CLIENT_SECRET',
  'AFAGH_GOV_SSO_REDIRECT_URI',
  'AFAGH_GOV_SSO_SCOPE',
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

  if (!isHttpUrl(authUrl) || !isHttpUrl(tokenUrl) || !isHttpUrl(redirectUri)) return null;
  if (!clientId) return null;
  if (clientSecret.length < MIN_SECRET_LEN) return null;
  return { authUrl, tokenUrl, clientId, clientSecret, redirectUri, scope };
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

/** payload وسطِ یک JWT (id_token) به‌صورت base64url — فقط decode؛ راستی‌آزمایی امضا بعداً با JWKS */
export function decodeJwtPayload(token: unknown): Record<string, unknown> | null {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const obj = JSON.parse(json);
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * کد ملی از پاسخِ تبادل توکن: هم claimهای تختِ خودِ پاسخ، هم payload داخلِ
 * `id_token` (اگر پروتکل سمت بیرونی OIDC کلاسیک باشد).
 */
export function nationalCodeFromTokenResponse(resp: unknown): string | null {
  const flat = extractNationalCode(resp);
  if (flat) return flat;
  if (resp && typeof resp === 'object') {
    const idToken = (resp as Record<string, unknown>).id_token;
    const payload = decodeJwtPayload(idToken);
    const nested = extractNationalCode(payload);
    if (nested) return nested;
  }
  return null;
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

/** ساخت URL مجوز (authorize) با پارامترهای استاندارد + state امضاشده */
export function buildAuthorizeUrl(cfg: GovSsoConfig, state: string): string {
  const u = new URL(cfg.authUrl);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', cfg.clientId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('scope', cfg.scope);
  u.searchParams.set('state', state);
  return u.toString();
}

/** بدنهٔ form تبادل code — secret فقط در همین body می‌رود؛ هرگز لاگ نمی‌شود */
export function tokenExchangeBody(cfg: GovSsoConfig, code: string): Record<string, string> {
  return {
    grant_type: 'authorization_code',
    code,
    redirect_uri: cfg.redirectUri,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    scope: cfg.scope,
  };
}
