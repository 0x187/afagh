import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from 'crypto';
import { cache } from 'react';
import { promisify } from 'util';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { sessionTransport, UNKNOWN_CLIENT_IP } from '@/lib/proxy-trust';
import { homeFor as homeForRoute } from '@/lib/home-route';
import { and, asc, desc, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { decryptPii, piiUserFields, userNcBlindIndex } from '@/lib/pii';
import { ensureBaseReferenceData } from '@/lib/base-data';
import { clearPermissionCache } from '@/lib/permissions-enforcer';
import { getRateLimitCount, progressiveDelay, rateLimit, releaseRateLimit } from '@/lib/rateLimit';
import { requestClientIp } from '@/lib/request-context';
import { checkNewPassword, PASSWORD_MIN_LENGTH_STAFF, PASSWORD_MIN_LENGTH_STUDENT } from '@/lib/password-policy';
import { SESSION_COOKIE, SESSION_COOKIE_HOST, sessionCookieNamesToWrite } from '@/lib/session-cookie-policy';
import { filterActiveRoles } from '@/lib/role-validity-core';
import Redis from 'ioredis';
import {
  degree_level_configs,
  educational_regulations,
  majors,
  roles,
  sessions,
  staff,
  departments,
  students,
  universities,
  user_roles,
  users,
} from '@/db/schema';

const scrypt = promisify(_scrypt) as (p: string, s: string, k: number, o: object) => Promise<Buffer>;

/**
 * ─── پارامترهای scrypt — هم‌راستا با OWASP (Cheat Sheet: scrypt) ─────────────
 * OWASP حداقلِ `N=2^17, r=8, p=1` را توصیه می‌کند (حافظهٔ ~128MB). این مقادیر
 * فقط «هدف» هش‌های تازه‌اند؛ هش‌های قدیمی با پارامترهای نسخهٔ خودشان verify
 * می‌شوند و هنگام ورود موفق، بی‌صدا به پارامتر تازه rehash می‌شوند (rehash-on-login).
 * قالب جدید: `v2:N:r:p:salt:hash` (hex) — پارامترها داخل رشته ذخیره می‌شوند تا
 * تغییر پارامتر (مثلاً از طریق env) در آینده، هش‌های موجود را باطل نکند.
 * قالب قدیمی `salt:hash` با N فعلیِ env (و کف 16384) خوانده می‌شود.
 * `AFAGH_SCRYPT_N` هنوز قابل override است ولی کف OWASP یعنی 131072 و حد بالای
 * ایمنی حافظه (2^20) اعمال می‌شود؛ پایین‌تر از کف در production = fail-closed.
 */
const SCRYPT_DEFAULT_N = 2 ** 17; // 131072 — کف OWASP
const SCRYPT_MIN_N = 2 ** 17; // زیر آن = ضعیف‌تر از OWASP
const SCRYPT_MAX_N = 2 ** 20; // سقف ایمنی حافظه
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;
const SCRYPT_MAXMEM = 1024 * 1024 * 1024; // 1GB — پوشش N تا 2^20 با r=8
const SCRYPT_N_RAW = Number(process.env.AFAGH_SCRYPT_N || SCRYPT_DEFAULT_N);
if (!Number.isInteger(SCRYPT_N_RAW) || SCRYPT_N_RAW < SCRYPT_MIN_N || SCRYPT_N_RAW > SCRYPT_MAX_N) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`[auth] AFAGH_SCRYPT_N خارج از بازهٔ مجاز OWASP [${SCRYPT_MIN_N}..${SCRYPT_MAX_N}] در production است — سامانه بالا نمی‌آید (fail-closed).`);
  }
  console.error(`⚠ [auth] AFAGH_SCRYPT_N نامعتبر (${process.env.AFAGH_SCRYPT_N}) — از کف OWASP (${SCRYPT_MIN_N}) استفاده می‌شود.`);
}
const CURRENT_SCRYPT_N = Number.isInteger(SCRYPT_N_RAW) && SCRYPT_N_RAW >= SCRYPT_MIN_N && SCRYPT_N_RAW <= SCRYPT_MAX_N ? Math.floor(SCRYPT_N_RAW) : SCRYPT_MIN_N;
// هش‌های قدیمی (بدون نسخه) با این پارامتر خوانده می‌شوند — همان کف قبلی (16384) بود؛
// با پارامتر تازه هم خوانده نمی‌شوند، پس برای verify قدیمی‌ها مقدار صریح می‌ماند:
const LEGACY_SCRYPT_N = 16384;
export const sha256 = (t: string) => createHash('sha256').update(t).digest('hex');

/** هش ساختگی با فرمت معتبر v2 — فقط برای پدینگ زمان‌ثابت در مسیر «کاربر یافت نشد». */
const DUMMY_PASSWORD_HASH = `v2:${SCRYPT_DEFAULT_N}:${SCRYPT_R}:${SCRYPT_P}:${'0'.repeat(32)}:${'0'.repeat(64)}`;

type ParsedHash =
  | { version: 2; N: number; r: number; p: number; salt: string; hash: string }
  | { version: 1; salt: string; hash: string };

function parsePasswordHash(stored: string): ParsedHash | null {
  if (typeof stored !== 'string' || !stored) return null;
  if (stored.startsWith('v2:')) {
    const parts = stored.split(':');
    if (parts.length !== 6) return null;
    const [, nStr, rStr, pStr, salt, hash] = parts;
    const N = Number(nStr), r = Number(rStr), p = Number(pStr);
    if (!Number.isInteger(N) || N <= 1 || (N & (N - 1)) !== 0) return null; // N باید توان ۲ باشد
    if (!Number.isInteger(r) || r < 1 || !Number.isInteger(p) || p < 1) return null;
    if (!/^[0-9a-fA-F]{32}$/.test(salt) || !/^[0-9a-fA-F]{64}$/.test(hash)) return null;
    return { version: 2, N, r, p, salt, hash };
  }
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return null;
  return { version: 1, salt, hash };
}

/** آیا این هش با پارامترهای جاری تولید شده؟ (اگر نه، هنگام ورود موفق rehash می‌شود) */
export function passwordHashNeedsRehash(stored: string): boolean {
  const p = parsePasswordHash(stored);
  if (!p) return false; // هش نامعتبر — verify خودش رد می‌کند؛ rehash هم مجاز نیست
  if (p.version === 1) return true;
  return p.N < CURRENT_SCRYPT_N || p.r !== SCRYPT_R || p.p !== SCRYPT_P;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const buf = await scrypt(password, salt, SCRYPT_KEYLEN, { N: CURRENT_SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM });
  return `v2:${CURRENT_SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt}:${buf.toString('hex')}`;
}

/**
 * verify با پشتیبانی از دو قالب:
 *  • قدیمی `salt:hash` — پارامتر LEGACY (16384) + اگر env قدیمیِ بزرگ‌تر بود،
 *    تلاش دوم با N فعلیِ env هم انجام می‌شود تا هش‌های تولیدشده با AFAGH_SCRYPT_N بالا نشکنند.
 *  • تازه `v2:N:r:p:salt:hash` — پارامتر از خود رشته.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parsePasswordHash(stored);
  if (!parsed) return false;
  const known = Buffer.from(parsed.hash, 'hex');
  if (parsed.version === 2) {
    const calc = await scrypt(password, parsed.salt, SCRYPT_KEYLEN, { N: parsed.N, r: parsed.r, p: parsed.p, maxmem: SCRYPT_MAXMEM });
    return calc.length === known.length && timingSafeEqual(calc, known);
  }
  const legacy = await scrypt(password, parsed.salt, SCRYPT_KEYLEN, { N: LEGACY_SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM });
  if (legacy.length === known.length && timingSafeEqual(legacy, known)) return true;
  // هش قدیمی ممکن است با AFAGH_SCRYPT_N سفارشی (≥16384) ساخته شده باشد:
  if (CURRENT_SCRYPT_N !== LEGACY_SCRYPT_N) {
    const alt = await scrypt(password, parsed.salt, SCRYPT_KEYLEN, { N: CURRENT_SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM });
    return alt.length === known.length && timingSafeEqual(alt, known);
  }
  return false;
}

/**
 * rehash-on-login — اگر verify موفق بود و هش هنوز پارامتر جاری ندارد، هش تازه بساز.
 * هرگز فقط بر اساس «حدس» rehash نکند: فراخوان باید رمز خامِ verify‌شده را داده باشد.
 * خروجی null = نیازی نیست یا ساخت هش ممکن نبود (ورود نباید به‌خاطر rehash بشکند).
 */
export async function rehashPasswordIfNeeded(password: string, stored: string): Promise<string | null> {
  if (!passwordHashNeedsRehash(stored)) return null;
  try {
    return await hashPassword(password);
  } catch {
    return null;
  }
}

export type SessionUser = { id: number; name: string; roles: string[]; mustChangePassword: boolean; rememberDevice: boolean; universityId: number | null };

/**
 * نام‌های کوکی نشست (از ماژول خالص `session-cookie-policy` بازصدور می‌شوند):
 *  • `SESSION_COOKIE = 'token'` — نام قدیمی.
 *  • `SESSION_COOKIE_HOST = '__Host-afagh_session'` — نام مهاجرت؛ پیشوند
 *    `__Host-` مرورگر را ملزم می‌کند کوکی فقط با Secure + Path=/ و بدون Domain
 *    ذخیره شود (همان چیزی که `sessionCookieOptions` می‌دهد).
 */
export { SESSION_COOKIE, SESSION_COOKIE_HOST };

/** نوع استور کوکی Next — نتیجهٔ `await cookies()`. */
type CookieStore = Awaited<ReturnType<typeof cookies>>;
/**
 * سقف مطلق نشست (۴ ساعت) — بدون تمدید لغزان.
 * انقضای کوکی و sessions.expiresAt هر دو همین سقف‌اند؛ هیچ ستون createdAt
 * وجود ندارد و افزودن آن تغییر schema است، پس تمدید بر اساس «زمان ساخت»
 * ممکن/مجاز نیست. ورود دوباره تنها راه شروع نشست تازه است.
 * (پیشتر ۱۲ ساعت بود؛ به‌دلیل امنیت کاهش یافت — در صورت نیاز env AFAGH_SESSION_MAX_AGE.)
 */
const SESSION_MAX_HOURS_RAW = Number(process.env.AFAGH_SESSION_MAX_HOURS || 4);
const SESSION_MAX_HOURS = Number.isFinite(SESSION_MAX_HOURS_RAW) && SESSION_MAX_HOURS_RAW >= 1 && SESSION_MAX_HOURS_RAW <= 24
  ? Math.floor(SESSION_MAX_HOURS_RAW)
  : 4;
const SESSION_MAX_AGE = SESSION_MAX_HOURS * 3600;

/**
 * ── ویژگی‌های کوکی نشست ──────────────────────────────────────────────
 *  • httpOnly: همیشه true؛ جاوااسکریپت صفحه (و XSS) به توکن دسترسی ندارد.
 *  • path: '/'؛ نشست در همهٔ مسیر‌های برنامه لازم است (کوکی باریک‌تر یعنی
 *    قطع شدن گاردها در بخش‌های دیگر). مسیر باریک‌تر فقط برای کوکی‌های
 *    ترجیحی/فیلتر (مثل afagh_students_nc_filter) مناسب است.
 *  • domain: عمداً ست نمی‌شود (host-only) تا کوکی به زیردامنه‌ها سرایت نکند.
 *  • maxAge: ۴ ساعت مطلق پیش‌فرض (SESSION_MAX_AGE — قابل تنظیم با
 *    AFAGH_SESSION_MAX_HOURS در بازهٔ ۱ تا ۲۴) — بدون sliding renewal.
 *  • secure / sameSite: فقط از sessionTransport در proxy-trust.ts؛ ماتریس
 *    کامل تصمیم و قاعدهٔ «SameSite=None بدون Secure ممنوع» همان‌جاست.
 *
 * ── مهاجرت به پیشوند __Host- (اکنون پیاده شده، پیش‌فرض خاموش) ──────────
 *  پیشوند `__Host-` امن‌تر است (Secure + Path=/ + بدون Domain را الزام می‌کند
 *  و جلوی cookie tossing از زیردامنه را می‌گیرد)، اما در محیط HTTP محلی
 *  مجاز نیست (مرورگر کوکی `__Host-` بدون Secure را رد می‌کند). بنابراین
 *  مهاجرت پشت گیت `AFAGH_SESSION_COOKIE_PREFIX=host` قرار دارد:
 *
 *    • DUAL-READ — وقتی گیت روشن است، توکن ابتدا از `__Host-afagh_session`
 *      و در نبودش از نام قدیمی `token` خوانده می‌شود (`readSessionToken`).
 *      وقتی گیت خاموش است فقط `token` خوانده می‌شود (پیش‌فرض امن قبلی).
 *    • DUAL-READ در لبه — `proxy.ts` هر دو نام کوکی را بررسی می‌کند (شکل ۶۴
 *      کاراکتر hex؛ معتبر اگر هر یک معتبر باشد)، پس فعال‌کردن گیت نشست‌های
 *      `__Host-` را به اشتباه به `/login` ریدایرکت نمی‌کند.
 *    • نوشتن شرطی (پس از بازنشستگی dual-write در لبه) — هنگام ورود، اگر گیت
 *      روشن و انتقال Secure باشد (`writeSessionCookie` / `sessionCookieNamesToWrite`)
 *      فقط `__Host-afagh_session` نوشته می‌شود و کوکی قدیمی `token` (با Path=/)
 *      حذف می‌شود تا کوکی کهنه کنار نشست جدید نماند. روی HTTP غیر-Secure یا
 *      وقتی گیت خاموش است فقط نام قدیمی `token` نوشته می‌شود.
 *    • پاک‌سازی — خروج و پایان نشست هر دو نام را حذف می‌کنند
 *      (`clearSessionCookies`).
 *
 *  گام نهاییِ پیشنهادی مهاجرت (بعد از یک دورهٔ انقضای کامل نشست‌ها): حذف
 *  پشتیبانی از نام قدیمی `token` از `readSessionToken` و `proxy.ts`.
 *
 * فلگ‌های ENV: AFAGH_COOKIE_SECURE=auto|true|false ،
 *              AFAGH_COOKIE_SAMESITE=auto|lax|none|strict ،
 *              AFAGH_SESSION_COOKIE_PREFIX=host (اختیاری؛ پیش‌فرض خاموش)
 */
export async function sessionCookieOptions(maxAgeSec?: number): Promise<{
  httpOnly: true; path: string; maxAge: number; secure: boolean; sameSite: 'lax' | 'none' | 'strict';
}> {
  const env = {
    NODE_ENV: process.env.NODE_ENV,
    AFAGH_PUBLIC_BASE_URL: process.env.AFAGH_PUBLIC_BASE_URL,
    AFAGH_COOKIE_SECURE: process.env.AFAGH_COOKIE_SECURE,
    AFAGH_COOKIE_SAMESITE: process.env.AFAGH_COOKIE_SAMESITE,
  };
  const { secure, sameSite } = sessionTransport(env);
  // maxAgeSec فقط برای نشستِ «به‌خاطرسپرده» بزرگ‌تر می‌شود (SESSION_REMEMBER_DAYS)؛
  // نشست عادی همان سقف مطلق ۴ ساعته را دارد.
  return { httpOnly: true, path: '/', maxAge: maxAgeSec ?? SESSION_MAX_AGE, secure, sameSite };
}

/**
 * گیتِ مهاجرت به نام کوکی `__Host-afagh_session`.
 * پیش‌فرض خاموش است؛ فقط مقدار دقیق `host` (بی‌توجه به بزرگی/کوچکی حرف)
 * آن را روشن می‌کند. خاموش‌بودن یعنی رفتار قبلی، بدون هیچ تغییری.
 */
export function hostSessionCookieEnabled(): boolean {
  return (process.env.AFAGH_SESSION_COOKIE_PREFIX ?? '').trim().toLowerCase() === 'host';
}

/**
 * خواندن توکن نشست — DUAL-READ.
 *
 * اولویت با نام جدید (`__Host-afagh_session`) است و اگر نبود، نام قدیمی
 * (`token`) خوانده می‌شود. بنابراین پس از فعال‌کردن گیت، هم نشست‌های تازه
 * (که ممکن است فقط نام جدید را داشته باشند) و هم نشست‌های زندهٔ قبلی که هنوز
 * کوکی قدیمی دارند معتبر می‌مانند.
 *
 * وقتی گیت خاموش است، فقط نام قدیمی خوانده می‌شود (رفتار قبلی).
 */
export function readSessionToken(cookieStore: CookieStore): string | undefined {
  if (hostSessionCookieEnabled()) {
    const hostToken = cookieStore.get(SESSION_COOKIE_HOST)?.value;
    if (hostToken) return hostToken;
  }
  return cookieStore.get(SESSION_COOKIE)?.value;
}

/**
 * نوشتن کوکی نشست — نوشتن تک‌نام شرطی پشت گیت.
 *
 * • گیت روشن + Secure: فقط `__Host-afagh_session` نوشته و `token` قدیمی حذف
 *   می‌شود. پروکسی لبه (`proxy.ts`) هر دو نام را می‌خواند پس حذف `token` لبه را
 *   نمی‌شکند. `path: '/'` صریح در حذف لازم است تا کوکیِ Path=/ واقعاً پاک شود.
 * • گیت خاموش یا HTTP غیر-Secure: فقط `token` نوشته می‌شود؛ مرورگر کوکی
 *   `__Host-` بدون Secure را رد می‌کند.
 */
async function writeSessionCookie(cookieStore: CookieStore, token: string, maxAgeSec?: number): Promise<void> {
  const opts = await sessionCookieOptions(maxAgeSec);
  const plan = sessionCookieNamesToWrite(opts.secure, hostSessionCookieEnabled());
  for (const name of plan.write) {
    // path='/' و نبودِ domain از sessionCookieOptions تأمین می‌شود — الزام __Host-
    cookieStore.set(name, token, opts);
  }
  for (const name of plan.delete) {
    cookieStore.delete({ name, path: '/' });
  }
}

/** حذف هر دو نام کوکی نشست (قدیمی + جدید) — خروج و پایان نشست. */
function clearSessionCookies(cookieStore: CookieStore): void {
  cookieStore.delete({ name: SESSION_COOKIE_HOST, path: '/' });
  cookieStore.delete({ name: SESSION_COOKIE, path: '/' });
}

/**
 * نشستِ کاربری که باید رمزش را عوض کند فقط برای جریان تغییر رمز (و خروج) معتبر است؛
 * بقیهٔ گاردها (APIها، اکشن‌ها، layout ها) آن را «بدون نشست» می‌بینند.
 *
 * ═══ چرا cache() و چرا کلیدِ بولی ═══
 * این تابع در **هر** درخواست چند بار صدا زده می‌شود: هر layout یک‌بار، خودِ صفحه
 * یک‌بار، `requireRoleOrPermission` یک‌بار، و بعضی بخش‌های async داخل Suspense هم
 * یک‌بار. هر فراخوانی یک JOIN چهار-جدولی روی
 * sessions × users × user_roles × roles است، آن هم با `leftJoin` که برای هر
 * کاربر به تعدادِ نقش‌هایش سطر تولید می‌کند. در صفحهٔ `/admin` اندازه‌گیری شد:
 * همان کوئریِ یکسان **چهار بار** در یک درخواست اجرا می‌شد.
 *
 * `cache()` ری‌اکت، نتیجه را در محدودهٔ **همان درخواست** نگه می‌دارد (نه بین
 * درخواست‌ها)، پس امن است و با پایانِ رندر دور ریخته می‌شود.
 *
 * ⚠ نکتهٔ ظریف: کلیدِ کش در `cache()` بر اساسِ **هویتِ ارجاعیِ** آرگومان‌هاست.
 * اگر مستقیماً `{ allowPendingPasswordChange: true }` می‌گرفتیم، هر فراخوانی یک
 * آبجکتِ تازه می‌ساخت و کش هرگز برخورد نمی‌کرد — یعنی هیچ سودی نداشت. برای همین
 * تابعِ کش‌شده فقط یک **بولی** می‌گیرد تا کلید همیشه یکتا باشد.
 */
/**
 * کش نشست per-worker + ابطال میان‌ورکری (B-P1-5 — هم‌سانی ۸ ورکر):
 *   · TTL کوتاه و کران‌دار (پیش‌فرض ۳۰۰۰ms، AFAGH_SESSION_CACHE_TTL_MS در بازهٔ
 *     ۱۰۰۰..۱۵۰۰۰ms) ⇒ حداکثر تأخیر ابطال حتی بدون Redis ≤۳ ثانیه (پیش‌تر ۱۵s).
 *   · ابطال فوری با Redis Pub/Sub: هر ورکر کانال مشترک را subscribe می‌کند و
 *     هر حذف/ابطال نشست، پیامی منتشر می‌کند تا تمام ورکرها همان لحظه کش خود را
 *     پاک کنند. DB مرجع نهایی است؛ قطعی Redis فقط به TTL کوتاه تکیه می‌دهد و
 *     هرگز کرش نمی‌دهد (best-effort، شنوندهٔ error + unref روی socket).
 *   · در NEXT_PHASE / NODE_ENV=test / AFAGH_DISABLE_SESSION_PUBSUB=1 subscribe
 *     ساخته نمی‌شود تا بیلد و تست‌ها socket باز نگذارند.
 */
const TTL_ENV = Number(process.env.AFAGH_SESSION_CACHE_TTL_MS);
const SESSION_CACHE_TTL_MS = Math.max(1000, Math.min(15000, Number.isFinite(TTL_ENV) && TTL_ENV > 0 ? TTL_ENV : 3000));
const sessionLookupCache = new Map<string, { at: number; user: SessionUser }>();
const SESSION_INVALIDATION_CHANNEL = 'afagh:session:invalidate';

type SessionInvalidation =
  | { scope: 'all' }
  | { scope: 'user'; userId: number }
  | { scope: 'token'; tokenHash: string };

type SessionPubSubGlobals = {
  __afaghSessionPubSub?: Redis;
  __afaghSessionSub?: Redis;
};

function pubSubDisabled(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.NEXT_PHASE) ||
    process.env.AFAGH_DISABLE_SESSION_PUBSUB === '1';
}

function evictSessionCache(ev: SessionInvalidation): void {
  if (ev.scope === 'all') {
    sessionLookupCache.clear();
    return;
  }
  if (ev.scope === 'token') {
    sessionLookupCache.delete(ev.tokenHash);
    return;
  }
  for (const [hash, entry] of sessionLookupCache) {
    if (entry.user.id === ev.userId) sessionLookupCache.delete(hash);
  }
}

/** راه‌اندازی تنبل Pub/Sub (یک publisher + یک subscriber per-process) */
function sessionInvalidationClients(): { pub: Redis; sub: Redis } | null {
  if (pubSubDisabled()) return null;
  const g = globalThis as unknown as SessionPubSubGlobals;
  if (g.__afaghSessionPubSub && g.__afaghSessionSub) {
    return { pub: g.__afaghSessionPubSub, sub: g.__afaghSessionSub };
  }
  try {
    const url = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
    const opts = {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 1000,
      retryStrategy: (t: number) => Math.min(t * 200, 2000),
    };
    const pub = new Redis(url, opts);
    const sub = pub.duplicate();
    // قطعی موقت Redis نباید Node را کرش کند — کش منقضی می‌شود، مرجع نهایی DB است.
    pub.on('error', () => {});
    sub.on('error', () => {});
    pub.on('connect', () => { pub.stream?.unref?.(); });
    sub.on('connect', () => { sub.stream?.unref?.(); });
    sub.on('message', (channel, message) => {
      if (channel !== SESSION_INVALIDATION_CHANNEL) return;
      try {
        evictSessionCache(JSON.parse(message) as SessionInvalidation);
      } catch { /* پیام نامعتبر را نادیده می‌گیریم */ }
    });
    sub.subscribe(SESSION_INVALIDATION_CHANNEL).catch(() => {});
    g.__afaghSessionPubSub = pub;
    g.__afaghSessionSub = sub;
    return { pub, sub };
  } catch {
    return null;
  }
}

/** ابطال محلی + انتشار به همهٔ ورکرها (best-effort، بدون پرتاب خطا) */
function publishSessionInvalidation(ev: SessionInvalidation): void {
  evictSessionCache(ev);
  const clients = sessionInvalidationClients();
  if (!clients) return;
  clients.pub.publish(SESSION_INVALIDATION_CHANNEL, JSON.stringify(ev)).catch(() => {});
}

/**
 * مدتِ «این دستگاه را به خاطر بسپار» (روز) — ۰ یعنی گزینه در صفحهٔ ورود نمایش
 * داده نمی‌شود. سقف ۳۶۵ روز تا نشست عملاً ابدی نشود.
 */
export async function rememberDeviceDays(): Promise<number> {
  const { getNumber } = await import('@/lib/settings');
  const n = await getNumber('SESSION_REMEMBER_DAYS', 30).catch(() => 30);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), 365);
}

/**
 * آیا اجبارِ تغییر رمزِ اولیه برای این نقش‌ها اعمال شود؟
 * • کارکنان (هر ترکیبی که «فقط دانشجو» نباشد) همیشه ملزم‌اند.
 * • برای دانشجوی محض، تنظیم STUDENT_FORCE_PASSWORD_CHANGE تصمیم می‌گیرد
 *   (پیش‌فرض روشن = رفتار قبلی). در خطای خواندن تنظیمات، امن‌تر آن است که اجبار بماند.
 */
async function mustChangeEnforced(userRoles: string[]): Promise<boolean> {
  const studentOnly = userRoles.length > 0 && userRoles.every((r) => r === 'STUDENT');
  if (!studentOnly) return true;
  const { getBool } = await import('@/lib/settings');
  return getBool('STUDENT_FORCE_PASSWORD_CHANGE').catch(() => true);
}

const getSessionUserCached = cache(async (allowPendingPasswordChange: boolean): Promise<SessionUser | null> => {
  const cookieStore = await cookies();
  // DUAL-READ: نام جدید (__Host-afagh_session) در اولویت، سپس نام قدیمی token
  const token = readSessionToken(cookieStore);
  if (!token) return null;

  // 🚀 کش درون-پروسه‌ای (فاز ۶ — بار ۲۰۰۰ نفر): کوئری چهارتاییِ نشست گرم‌ترین
  //    نقطهٔ هر درخواست runtime بود (join چهارتایی + sha256 در هر heartbeat/
  //    autosave). کش per-worker با TTL کوتاه، ~۹۹٪ ضربه‌ها را حذف میکند.
  //    امنیت (B-P1-5): ابطال نشست از طریق Redis Pub/Sub فوراً به all workers
  //    میرسد؛ در نبود Redis حداکثر تأخیر=self TTL (پیشفرض ۳s، سقف ۱۵s) است.
  //    ورودی نامعتبر کش نمیشود.
  sessionInvalidationClients(); // تضمین اشتراک هر ورکر حتی اگر خودش نشستی صادر نکند
  const tokenHash = sha256(token);
  const hit = sessionLookupCache.get(tokenHash);
  if (hit && Date.now() - hit.at < SESSION_CACHE_TTL_MS) {
    const u = hit.user;
    if (!allowPendingPasswordChange && u.mustChangePassword) return null;
    return u;
  }

  const rows = await db
    .select({
      id: users.id, firstName: users.firstName, lastName: users.lastName, role: roles.code,
      mustChangePassword: users.mustChangePassword, isActive: users.isActive, universityId: users.universityId,
      rememberDevice: sessions.rememberDevice,
      // اعتبار زمانی نقش (بخش B — ردیف ۱۳): تهی = بدون محدودیت
      roleValidFrom: user_roles.validFrom,
      roleValidUntil: user_roles.validUntil,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(user_roles, eq(user_roles.userId, users.id))
    .leftJoin(roles, eq(roles.id, user_roles.roleId))
    .where(and(eq(sessions.token, tokenHash), gt(sessions.expiresAt, new Date())));
  if (!rows.length) return null;
  // ⛔ غیرفعال‌سازیِ «کامل» کاربر: نشستِ باز هم بی‌اعتبار است، نه فقط ورودِ بعدی.
  //    اینجا همهٔ کانال‌های مبتنی بر کوکی (وب، کارتابل، اکشن‌ها و APIها) قطع می‌شوند.
  if (rows[0].isActive !== 1) {
    await db.delete(sessions).where(eq(sessions.token, sha256(token)));
    publishSessionInvalidation({ scope: 'token', tokenHash });
    return null;
  }
  // 🔒 تغییر اجباری رمز: تا تغییر رمز، هیچ گارد عمومی نشست معتبر نمی‌بیند.
  //    (برای دانشجویان، مدیر می‌تواند این اجبار را از تنظیمات خاموش کند.)
  // یک نقش ممکن است چند سطر user_roles داشته باشد — تکراری‌ها را حذف می‌کنیم
  // تا نشان‌های نقش در هدر دو بار نمایش داده نشوند.
  // 🔐 اعتبار زمانی نقش (بخش B — ردیف ۱۳): نقش‌های منقضی/شروع‌نشده اینجا حذف
  //    می‌شوند و به هیچ گاردی نمی‌رسند. رفتار پیشین برای ردیف‌های بدون بازه حفظ است.
  //    هر سطر همانا یک ردیف user_roles است (role + بازهٔ اعتبار همان سطر).
  const activeRoles = [
    ...new Set(
      filterActiveRoles(
        rows.map(r => ({ role: r.role, validFrom: r.roleValidFrom, validUntil: r.roleValidUntil })),
        new Date(),
      )
        .map(r => r.role)
        .filter(Boolean),
    ),
  ] as string[];
  const mustChange = rows[0].mustChangePassword === 1
    ? await mustChangeEnforced(activeRoles)
    : false;
  if (mustChange && !allowPendingPasswordChange) return null;
  const sessionUser: SessionUser = {
    id: rows[0].id,
    name: rows[0].firstName + ' ' + rows[0].lastName,
    roles: activeRoles,
    mustChangePassword: mustChange,
    rememberDevice: rows[0].rememberDevice === 1,
    universityId: rows[0].universityId ?? null,
  };
  // 🚀 فقط نشستِ سالم کش میشود (isActive/mustChange از قبل فیلتر شدهاند)
  sessionLookupCache.set(tokenHash, { at: Date.now(), user: sessionUser });
  if (sessionLookupCache.size > 5000) {
    // سقف حافظه: قدیمیترینها را دور بریز (بار ۲۰۰۰ نفر × چند ورکر امن است)
    for (const k of sessionLookupCache.keys()) {
      if (sessionLookupCache.size <= 4000) break;
      sessionLookupCache.delete(k);
    }
  }
  return sessionUser;
});

/** امضای عمومی — بدون تغییر برای ۱۱۹ نقطهٔ فراخوانیِ موجود. */
export async function getSessionUser(opts?: { allowPendingPasswordChange?: boolean }): Promise<SessionUser | null> {
  return getSessionUserCached(opts?.allowPendingPasswordChange === true);
}

/**
 * 🔒 حالت دمو (DEMO_MODE) — پیش‌فرض خاموش (opt-in) + fail-closed در production:
 *   • فقط با `AFAGH_DEMO_MODE=1` صریح فعال می‌شود؛ در غیر این صورت false.
 *   • در production همیشه false — هیچ ENVای آن را فعال نمی‌کند.
 */
let demoGateWarned = false;
export function isDemoMode(): boolean {
  // 🔒 قفل build-time (بازبینی — بند ۵): در ایمیج تولید، NEXT_PUBLIC_AFAGH_DEMO_LOCK=1
  // هنگام build در Dockerfile ست می‌شود و Next آن را در باندل جای‌گذاری می‌کند؛
  // یعنی «کد دمو در build تولید اساساً غیرفعال است» — نه فقط با ENV قابل خاموش‌کردن.
  if (process.env.NEXT_PUBLIC_AFAGH_DEMO_LOCK === '1') return false;
  const env = (process.env.AFAGH_DEMO_MODE ?? process.env.DEMO_MODE ?? '').trim().toLowerCase();
  if (!env) return false; // 🔒 پیش‌فرض خاموش — فعال‌سازی فقط با ENV صریح (opt-in)
  const enabled = env === '1' || env === 'true';
  if (!enabled) return false;
  if (process.env.NODE_ENV === 'production') {
    // 🔒 fail-closed: دمو در production هرگز فعال نمی‌شود — حتی با ENV صریح.
    if (enabled && !demoGateWarned) {
      demoGateWarned = true;
      console.error('⛔ CRITICAL [demo] درخواست حالت دمو در production رد شد — دمو در محیط تولید همیشه غیرفعال است (fail-closed).');
    }
    return false;
  }
  return true;
}

/**
 * رمز حساب‌های دمو — فقط از AFAGH_DEMO_PASSWORD صریح خوانده می‌شود؛
 * هرگز تولید تصادفی و هرگز چاپ در stdout/لاگ.
 * اگر حالت دمو فعال باشد ولی متغیر ست نشده باشد، با خطای صریح fail می‌کند.
 */
const __demoPwGlobal = globalThis as unknown as { __afaghDemoPw?: string };
function resolveDemoPassword(): string {
  if (__demoPwGlobal.__afaghDemoPw) return __demoPwGlobal.__afaghDemoPw;
  const fromEnv = (process.env.AFAGH_DEMO_PASSWORD || '').trim();
  if (fromEnv) {
    __demoPwGlobal.__afaghDemoPw = fromEnv;
    return fromEnv;
  }
  // 🔒 بدون رمز صریح، حساب دمو ساخته نمی‌شود — هیچ رمزی تولید/چاپ نمی‌شود.
  // ensureDemoUser قبل از مصرف این مقدار isDemoMode را چک می‌کند، پس این خطا
  // فقط وقتی رخ می‌دهد که دمو واقعاً نیاز به رمز داشته باشد.
  throw new Error('[demo] حالت دمو فعال است ولی AFAGH_DEMO_PASSWORD ست نشده است — برای ساخت حساب‌های دمو باید رمز صریح در ENV بدهید.');
}
/** رمز دمو — lazy: فقط وقتی خوانده می‌شود که دمو واقعاً نیازش داشته باشد. */
export function getDemoPassword(): string {
  return resolveDemoPassword();
}

export const DEMO_ACCOUNTS: Record<string, { firstName: string; lastName: string; role: string; staffCode?: string; departmentCode?: string; isStudent?: boolean }> = {
  '0000000001': { firstName: 'مدیر', lastName: 'سامانه', role: 'ADMIN' },
  '0011111111': { firstName: 'محمد', lastName: 'رضایی', role: 'PROFESSOR', staffCode: 'F-101' },
  '0022222222': { firstName: 'زهرا', lastName: 'احمدی', role: 'PROFESSOR', staffCode: 'F-102' },
  '0033333333': { firstName: 'حسین', lastName: 'کاظمی', role: 'PROFESSOR', staffCode: 'F-103' },
  '0044444444': { firstName: 'سیدامیر', lastName: 'موسوی', role: 'DEP_HEAD', staffCode: 'F-201', departmentCode: '3' }, // گروه علوم کامپیوتر
  // ── دو کاربر دموی «مدیر گروه» (فاز ۱۱): هرکدام به یک گروهٔ واقعی متصل می‌شوند ──
  '0041111111': { firstName: 'احمدرضا', lastName: 'توکلی', role: 'DEP_HEAD', staffCode: 'F-202', departmentCode: '1' }, // گروه مهندسی کامپیوتر
  '0042222222': { firstName: 'لیلا', lastName: 'فرهادی', role: 'DEP_HEAD', staffCode: 'F-203', departmentCode: '2' }, // گروه مهندسی برق
  '0055555555': { firstName: 'فاطمه', lastName: 'محمدی', role: 'EDU_EXPERT', staffCode: 'S-301' },
  '0066666666': { firstName: 'علی', lastName: 'نیک‌پور', role: 'VICE_EDU', staffCode: 'S-401' },
  '0077777777': { firstName: 'مریم', lastName: 'صادقی', role: 'FINANCE_EXPERT', staffCode: 'S-501' },
  '0088888888': { firstName: 'ناصر', lastName: 'کریمی', role: 'MILITARY_OFFICER', staffCode: 'S-601' },
  '0099999999': { firstName: 'لیلا', lastName: 'آقایی', role: 'ARCHIVE_EXPERT', staffCode: 'S-701' },
  '0012121212': { firstName: 'علیرضا', lastName: 'مراقب‌زاده', role: 'PROCTOR', staffCode: 'P-801' },
  '0034343434': { firstName: 'سعید', lastName: 'مخزنی', role: 'VAULT_MANAGER', staffCode: 'V-901' },
  '1010101010': { firstName: 'علی', lastName: 'رضایی اصل', role: 'STUDENT', isStudent: true },
  '31412001': { firstName: 'علی', lastName: 'رضایی اصل', role: 'STUDENT', isStudent: true },
  '0012345678': { firstName: 'علی', lastName: 'رضایی اصل', role: 'STUDENT', isStudent: true },
};

/**
 * ساخت/تکمیل رکورد «دانشجوی دمو» — حتی اگر کاربر از قبل موجود باشد.
 *
 * 🔴 دلیل وجود این تابع (رفع باگ «پروندهٔ دانشجویی یافت نشد.»):
 * استقرار Docker سرویس migrator را اجرا می‌کند که فقط جدول‌ها را می‌سازد
 * (drizzle-kit push) و هیچ دادهٔ پایه‌ای seed نمی‌کند؛ در نتیجه روی نصب تازه
 * جدول‌های degree_level_configs و educational_regulations خالی‌اند و
 * ensureDemoUser قدیمی شرط «degree && regulation» را رد می‌کرد و ردیف
 * students ساخته نمی‌شد — دانشجوی دمو وارد می‌شد ولی پورتالش «پروندهٔ
 * دانشجویی یافت نشد.» می‌داد. این تابع ابتدا دادهٔ پایه را تضمین می‌کند
 * (ensureBaseReferenceData — idempotent) و سپس رکورد دانشجو را می‌سازد.
 */
async function ensureDemoStudentRecord(userId: number, nationalCode: string): Promise<void> {
  const [existing] = await db.select({ id: students.id }).from(students).where(eq(students.userId, userId)).limit(1);
  if (existing) return; // پرونده موجود است — کاری نیست

  await ensureBaseReferenceData();

  const [degree] = await db.select({ id: degree_level_configs.id }).from(degree_level_configs).limit(1);
  const [regulation] = await db.select({ id: educational_regulations.id }).from(educational_regulations).limit(1);
  if (!degree || !regulation) return; // غیرممکن پس از ensureBaseReferenceData — فقط محافظت

  // رشتهٔ پیش‌فرض دمو: مهندسی نرم‌افزار (کد 412)؛ اگر موجود نبود، اولین رشته
  const [major] = await db.select({ id: majors.id }).from(majors).where(eq(majors.majorCode, '412')).limit(1);

  await db.insert(students).values({
    userId,
    studentCode: nationalCode === '0012345678' ? '31412001' : nationalCode,
    degreeLevelId: degree.id,
    regulationId: regulation.id,
    majorId: major?.id ?? null,
    status: 'ACTIVE',
    entryYear: 1403,
    currentTermNo: 3,
  }).onConflictDoNothing({ target: students.userId });
}

/** یافتن شناسهٔ گروه بر اساس کد گروه seed-base ('1'=کامپیوتر، '2'=برق، …) */
async function resolveDepartmentId(departmentCode: string): Promise<number | null> {
  const [dep] = await db.select({ id: departments.id }).from(departments).where(eq(departments.departmentCode, departmentCode)).limit(1);
  return dep?.id ?? null;
}

/** idempotent: اگر استافِ دمو گروه نداشت، به گروهٔ واقعی متصل می‌شود */
async function linkDemoDepHead(staffId: number, departmentCode: string): Promise<void> {
  const [row] = await db.select({ departmentId: staff.departmentId }).from(staff).where(eq(staff.id, staffId)).limit(1);
  if (row?.departmentId) return;
  const depId = await resolveDepartmentId(departmentCode);
  if (depId) await db.update(staff).set({ departmentId: depId }).where(eq(staff.id, staffId));
}

async function ensureDemoUser(nc: string) {
  const demo = DEMO_ACCOUNTS[nc];
  if (!demo || !isDemoMode()) return null; // 🔒 در production هرگز پروویژن خودکار دمو

  const ncBlind = userNcBlindIndex(nc);
  let [u] = await db.select().from(users).where(ncBlind
    ? eq(users.nationalCodeBlindIndex, ncBlind)
    : sql`1 = 0`).limit(1);
  if (!u && demo.isStudent) {
    const [st] = await db
      .select({ user: users })
      .from(students)
      .innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.studentCode, nc))
      .limit(1);
    if (st) u = st.user;
  }

  if (u) {
    // 🔒 حسابِ دستیِ غیرفعال‌شده هرگز خودکار فعال نمی‌شود (provision-only):
    //    فعال‌سازی مجدد فقط با فلگ صریح AFAGH_DEMO_REACTIVATE=1 (پیش‌فرض خاموش).
    //    در غیر این صورت null برمی‌گردد تا ورود ناموفق بماند.
    if (!u.isActive) {
      const allowRe = (process.env.AFAGH_DEMO_REACTIVATE || '').trim().toLowerCase();
      if (allowRe !== '1' && allowRe !== 'true') return null;
      await db.update(users).set({ isActive: 1 }).where(eq(users.id, u.id));
      u.isActive = 1;
    }
    // 🔴 قبلاً اینجا بدون هیچ ترمیمی برمی‌گشتیم — ردیف students هرگز ساخته نمی‌شد
    if (demo.isStudent) await ensureDemoStudentRecord(u.id, nc);
    // 🔗 فاز ۱۱: اتصال گروه در ورود‌های بعدی هم idempotent اعمال می‌شود
    if (demo.staffCode && demo.departmentCode) {
      const [stRow] = await db.select({ id: staff.id }).from(staff).where(eq(staff.userId, u.id)).limit(1);
      if (stRow) await linkDemoDepHead(stRow.id, demo.departmentCode);
    }
    return u;
  }

  // Provision missing demo user — رمز فقط از ENV صریح؛ اگر نباشد خطای واضح می‌دهد
  const passwordHash = await hashPassword(getDemoPassword());
  const [created] = await db
    .insert(users)
    .values({
      ...piiUserFields(nc),
      firstName: demo.firstName,
      lastName: demo.lastName,
      passwordHash,
      isActive: 1,
    })
    .returning();

  if (created) {
    let [roleRow] = await db.select().from(roles).where(eq(roles.code, demo.role)).limit(1);
    if (!roleRow) {
      const [newRole] = await db.insert(roles).values({ code: demo.role, title: demo.role }).returning();
      roleRow = newRole;
    }
    if (roleRow) {
      await db.insert(user_roles).values({ userId: created.id, roleId: roleRow.id }).catch(() => {});
      clearPermissionCache();
    }

    if (demo.staffCode) {
      const [staffRow] = await db.insert(staff).values({
        userId: created.id,
        staffCode: demo.staffCode,
        staffType: demo.role === 'PROFESSOR' ? 'هیئت علمی' : 'اداری',
        // فاز ۱۱: مدیر گروه دمو مستقیم به گروهٔ واقعی متصل می‌شود (پنل مدیر گروه بدون no-dept)
        departmentId: demo.departmentCode ? (await resolveDepartmentId(demo.departmentCode)) : null,
      }).returning({ id: staff.id });
      if (demo.departmentCode && staffRow?.id) {
        await linkDemoDepHead(staffRow.id, demo.departmentCode);
      }
    } else if (demo.isStudent) {
      await ensureDemoStudentRecord(created.id, nc);
    }
  }

  return created ?? null;
}

/** سقف نشست همزمان — منسوخ: issueSessionFor اکنون همهٔ نشست‌های قبلی کاربر را باطل می‌کند (ضد fixation). نگه‌داشته برای سازگاری. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const MAX_SESSIONS_PER_USER = 8;

/**
 * گسترش هم‌شخصیِ ورود — دیگر نقشهٔ خام کد ملی در سورس وجود ندارد:
 *  ۱) مسیر دیتابیسی: شناسه → Blind Index کد ملی (از `users`ِ متصل به کد پرسنلی،
 *     یا مستقیم اگر شناسه خودش کد ملی ۱۰ رقمی باشد) → همهٔ کدهای پرسنلیِ
 *     حساب‌های با همان Blind Index.
 *  ۲) مسیر legacy اختیاری (`staff-nc-legacy`): فایل سمت سرور اگر پیکربندی شده باشد.
 * شناسه کد پرسنلی باشد → همهٔ کدهای همان شخص؛ شناسه کد ملی باشد → کدهای او.
 * ورود به هر حساب همچنان رمزِ همان حساب را می‌خواهد.
 */
import { legacyLinkedStaffCodes, legacyNcForCode } from '@/lib/staff-nc-legacy';
import { toEnDigits } from '@/lib/persian-search';

/** فقط مسیر legacy (همگام) — برای مصرف‌کننده‌هایی که نسخهٔ async را نمی‌خواهند */
export function linkedStaffCodes(identifier: string): string[] {
  return legacyLinkedStaffCodes(toEnDigits(String(identifier ?? '').trim()));
}

/** مسیر کامل: legacy + دیتابیس (Blind Index) */
export async function linkedStaffCodesAsync(identifier: string): Promise<string[]> {
  const clean = toEnDigits(String(identifier ?? '').trim());
  const out = new Set<string>(legacyLinkedStaffCodes(clean));
  if (!clean) return [...out];
  try {
    const blinds = new Set<string>();
    // شناسه خودش کد ملی باشد
    if (/^\d{10}$/.test(clean)) {
      const b = userNcBlindIndex(clean);
      if (b) blinds.add(b);
    }
    // کد ملی legacyِ همین کد پرسنلی
    const legacyNc = legacyNcForCode(clean);
    if (legacyNc) {
      const b = userNcBlindIndex(legacyNc);
      if (b) blinds.add(b);
    }
    // حساب‌های متصل به کد پرسنلیِ واردشده → Blind Index خودشان در دیتابیس
    const directUsers = await db
      .select({ blind: users.nationalCodeBlindIndex })
      .from(staff)
      .innerJoin(users, eq(users.id, staff.userId))
      .where(eq(staff.staffCode, clean));
    for (const r of directUsers) if (r.blind) blinds.add(r.blind);
    if (blinds.size) {
      const siblingStaff = await db
        .select({ code: staff.staffCode })
        .from(staff)
        .innerJoin(users, eq(users.id, staff.userId))
        .where(inArray(users.nationalCodeBlindIndex, [...blinds]));
      for (const r of siblingStaff) if (r.code) out.add(r.code);
    }
  } catch {
    // گسترش هم‌شخصی نباید ورود مستقیم را بشکند؛ فقط مسیر legacy برمی‌گردد
  }
  return [...out];
}

export type LoginCandidate = {
  id: number; name: string; staffCodes: string[]; universityTitle: string | null; roles: string[];
};

/** صدور نشست برای کاربرِ مشخص (پس از احراز هویت) — تنها محل ساخت sessions */
export async function issueSessionFor(userId: number, opts?: { remember?: boolean }): Promise<{ mustChange: boolean }> {
  const [u] = await db.select({ mustChangePassword: users.mustChangePassword }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) throw new Error('کاربر یافت نشد.');
  const token = randomBytes(32).toString('hex');

  // ── «این دستگاه را به خاطر بسپار» ──
  // فقط وقتی تنظیمات اجازه بدهد (SESSION_REMEMBER_DAYS > 0) و کاربر خواسته باشد؛
  // در غیر این صورت همان سقف مطلقِ کوتاه (۴ ساعت) اعمال می‌شود.
  const rememberDays = opts?.remember ? await rememberDeviceDays().catch(() => 0) : 0;
  const remember = rememberDays > 0;
  const ttlSec = remember ? rememberDays * 86400 : SESSION_MAX_AGE;

  // ── ضد تثبیت نشست (session fixation): نشست‌های قبلی همان دستگاه باطل می‌شود ──
  //    تا کوکیِ مهاجم‌نشانی‌شده پس از ورود قربانی قابل سوءاستفاده نباشد.
  //    استثنا: نشستِ «به‌خاطرسپرده» (گوشی شخصی) با ورود روی دستگاه دیگر باطل نمی‌شود؛
  //    وگرنه همان شکایتِ «هر بار باید دوباره وارد شوم» برمی‌گشت.
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  if (remember) {
    await db.delete(sessions).where(and(eq(sessions.userId, userId), eq(sessions.rememberDevice, 0)));
  } else {
    await db.delete(sessions).where(eq(sessions.userId, userId));
  }
  // ابطال نشست‌های پیشین همان کاربر در تمام ورکرها (ضد تثبیت نشست)
  publishSessionInvalidation({ scope: 'user', userId });

  await db.insert(sessions).values({
    token: sha256(token),
    userId,
    rememberDevice: remember ? 1 : 0,
    expiresAt: new Date(Date.now() + ttlSec * 1000),
  });
  const cookieStore = await cookies();
  // writeSessionCookie طبق AFAGH_SESSION_COOKIE_PREFIX و sessionCookieNamesToWrite
  // تصمیم می‌گیرد (__Host-afagh_session فقط وقتی گیتِ host روشن و Secure است)؛
  // خواندن dual-read است و نام قدیمی token تا پایان انتقال پشتیبانی می‌شود.
  await writeSessionCookie(cookieStore, token, ttlSec);
  // 🔓 ورودِ موفق یعنی احراز هویت تازه: هر قفل بیکاریِ باقی‌مانده از نشست/دستگاه
  // قبلی باید پاک شود، وگرنه کاربر بلافاصله بعد از لاگین همان «صفحه قفل» را
  // می‌بیند و مجبور است رمز را دوباره بزند (قفل per-user بود، نه per-session).
  // import پویا: auth نباید وابستگیِ ثابت به ماژول server-onlyِ قفل داشته باشد.
  const { clearSessionLock } = await import('@/lib/session-lock');
  await clearSessionLock(userId).catch(() => {});
  // حساب تازه‌پذیرش‌شده با رمز پیش‌فرض → اجبار به تغییر رمز در اولین ورود
  // (برای دانشجویان تابع تنظیم STUDENT_FORCE_PASSWORD_CHANGE؛ کارکنان همیشه)
  let mustChange = false;
  if (u.mustChangePassword === 1) {
    const rls = await db.select({ code: roles.code }).from(user_roles)
      .innerJoin(roles, eq(roles.id, user_roles.roleId)).where(eq(user_roles.userId, userId));
    mustChange = await mustChangeEnforced(rls.map((r) => r.code).filter(Boolean) as string[]);
  }
  return { mustChange };
}

/** خلاصهٔ نمایشی حساب‌ها برای صفحهٔ «انتخاب حساب» (فقط حساب‌هایی که رمز درست بوده) */
export async function candidateSummaries(userIds: number[]): Promise<LoginCandidate[]> {
  const out: LoginCandidate[] = [];
  for (const id of userIds) {
    const [u] = await db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, universityId: users.universityId })
      .from(users).where(eq(users.id, id)).limit(1);
    if (!u) continue;
    const sts = await db.select({ staffCode: staff.staffCode }).from(staff).where(eq(staff.userId, id));
    const rls = await db.select({ code: roles.code }).from(user_roles)
      .innerJoin(roles, eq(roles.id, user_roles.roleId)).where(eq(user_roles.userId, id));
    let uniTitle: string | null = null;
    if (u.universityId) {
      const [t] = await db.select({ title: universities.title }).from(universities).where(eq(universities.id, u.universityId)).limit(1);
      uniTitle = t?.title ?? null;
    }
    out.push({
      id: u.id,
      name: `${u.firstName || ''} ${u.lastName || ''}`.trim() || '—',
      staffCodes: sts.map((s) => s.staffCode),
      universityTitle: uniTitle,
      roles: rls.map((r) => r.code).filter(Boolean) as string[],
    });
  }
  return out;
}

const LOGIN_FAILED_MSG = 'شناسه یا رمز نادرست است.';

/** سقف ورود از یک IP تمام شده — login.actions آن را به پیام عمومی تبدیل می‌کند. */
export class LoginRateLimitError extends Error {
  constructor(public retryAfterSec: number) {
    super('LOGIN_RATE_LIMITED');
  }
}

export async function login(
  identifier: string, password: string, remember = false,
): Promise<{ ok: boolean; error?: string; mustChange?: boolean; needChoice?: boolean; token?: string; candidates?: LoginCandidate[] }> {
  // ── M-1: محدودیت تلاش ورود — دو لایه تا قفل یک حساب به حساب دیگر سرایت نکند:
  //   ۱) per-IP (۱۰۰/۱۰دقیقه؛ بالای سقف، رد سخت با LoginRateLimitError)
  //   ۲) per-account (۵/۱۰دقیقه + تأخیر تصاعدی؛ قفل همان پیام عمومی رمز نادرست را می‌دهد)
  // هر تلاش «پیش از scrypt» رزرو می‌شود (INCR) و فقط در صورت موفقیت آزاد می‌شود —
  // بدین ترتیب درخواست‌های همزمان نمی‌توانند از سقف عبور کنند.
  // شناسه ممکن است با کیبورد فارسی تایپ شده باشد (ارقام ۰-۹)؛ همهٔ کد‌های
  // سیستمی انگلیسی‌اند پس اول نرمال می‌کنیم تا ورود اول شکست نخورد.
  const clean = toEnDigits(identifier.trim());
  // IP فقط از مسیر HMAC-احراز‌شدهٔ پروکسی خوانده می‌شود؛ هدر جعل‌پذیر هرگز.
  const ip = (await requestClientIp()) ?? UNKNOWN_CLIENT_IP;
  // کلید IP هش می‌شود چون IP از هدر پروکسی می‌آید و نباید خام در Redis بنشیند.
  const ipKey = `login:ip:${sha256(ip).slice(0, 24)}`;
  const accKey = `login:acc:${sha256(clean).slice(0, 24)}`;
  const releaseReservation = async () => {
    await releaseRateLimit(ipKey);
    await releaseRateLimit(accKey);
  };

  const ipRl = await rateLimit(ipKey, 100, 10 * 60);
  if (!ipRl.ok) throw new LoginRateLimitError(ipRl.retryAfterSec);

  const priorFails = await getRateLimitCount(accKey).catch(() => 0);
  if (priorFails > 0) await progressiveDelay(priorFails).catch(() => {});
  const accRl = await rateLimit(accKey, 5, 10 * 60);
  if (!accRl.ok) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH).catch(() => false);
    return { ok: false, error: LOGIN_FAILED_MSG };
  }

  // شناسه می‌تواند «کد پرسنلی/کاربری» یا «شماره دانشجویی» باشد.
  // 🔒 ورود با کدملی حذف شد (کدملی روی حساب‌های چندگانهٔ یک نفر تکراری است و
  // تعارض ورود می‌ساخت) — حتی در حالت دمو؛ حساب‌های دمو با کد پرسنلی/دانشجویی
  // وارد می‌شوند. کدپرسنلی در سطح دانشگاه یکتاست؛ یک نفر ممکن
  // است چند حساب داشته باشد — همهٔ کاندیدا‌ها را به ترتیب id امتحان می‌کنیم.
  const cands: typeof users.$inferSelect[] = [];
  const seen = new Set<number>();
  const byStaff = await db
    .select({ user: users })
    .from(staff)
    .innerJoin(users, eq(users.id, staff.userId))
    .where(eq(staff.staffCode, clean))
    .orderBy(asc(users.id))
    .then((rows) => rows.map((r) => r.user));
  for (const c of byStaff) if (!seen.has(c.id)) { seen.add(c.id); cands.push(c); }
  if (!cands.length) {
    // جستجو بر اساس شماره دانشجویی
    const stuRows = await db
      .select({ user: users })
      .from(students)
      .innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.studentCode, clean))
      .orderBy(asc(users.id))
      .then((rows) => rows.map((r) => r.user));
    for (const c of stuRows) if (!seen.has(c.id)) { seen.add(c.id); cands.push(c); }
  }
  // rehash-on-login: فقط روی رمز خامِ verify‌شده و فقط برای تک‌حسابِ انتخاب‌شده
  // (مسیر انتخاب حساب rehash نمی‌کند، چون رمز خام نزد آن نیست) — اشتباه اینجا می‌تواند
  // هش کاربر دیگری را با رمز این کاربر overwrite کند، پس نه در حلقه، نه حدسی.
  const maybeRehash = async (userId: number, usedPw: string, storedHash: string) => {
    try {
      const fresh = await rehashPasswordIfNeeded(usedPw, storedHash);
      if (fresh) await db.update(users).set({ passwordHash: fresh }).where(eq(users.id, userId));
    } catch { /* rehash-on-login هرگز نباید ورود را بشکند */ }
  };

  // ── گسترش هم‌شخصی: اگر شناسه کدملی/کدپرسنلیِ یک نفرِ دوکده باشد،
  // حساب‌های linked او هم کاندیدا می‌شوند؛ ورود به هر حساب فقط با رمزِ همان حساب.
  // (مثلاً با کدملی 2754765824 و رمزِ 901101 وارد کارتابلِ 901101 می‌شوی.)
  const linkedCodes = new Set(await linkedStaffCodesAsync(clean));
  if (linkedCodes.size) {
    const linked = await db
      .select({ user: users })
      .from(staff)
      .innerJoin(users, eq(users.id, staff.userId))
      .where(inArray(staff.staffCode, [...linkedCodes]))
      .orderBy(asc(users.id))
      .then((rows) => rows.map((r) => r.user));
    for (const c of linked) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        cands.push(c);
      }
    }
  }
  const matchedById = new Map<number, { cand: (typeof cands)[number]; pw: string }>();
  // گذرواژه عیناً چک می‌شود؛ اگر با ارقام فارسی تایپ شده بود، فرم نرمال‌شده هم
  // پذیرفته می‌شود (فقط پذیرش بیشتر، بدون تغییر هش‌های موجود).
  const passwordVariants = [password];
  const normPass = toEnDigits(password);
  if (normPass !== password) passwordVariants.push(normPass);
  // پدینگ زمان‌ثابت: وقتی کاندیدای فعالی نیست، یک verify ساختگی می‌زنیم تا
  // زمان پاسخِ «ناموجود» و «نادرست» یکسان شود.
  if (!cands.some((c) => c.isActive)) await verifyPassword(password, DUMMY_PASSWORD_HASH).catch(() => false);
  for (const cand of cands) {
    if (!cand.isActive) continue;
    for (const pw of passwordVariants) {
      if (await verifyPassword(pw, cand.passwordHash)) { matchedById.set(cand.id, { cand, pw }); break; }
    }
  }
  const matched = [...matchedById.values()].map(x => x.cand);
  if (!matched.length) {
    // شمارش از پیش رزرو شده است (کاربر ناموجود هم همین کلید را می‌سوزاند تا
    // شمارش حساب‌ها از روی پیام/قفل ممکن نباشد). پیام یکتا برای همه.
    return { ok: false, error: LOGIN_FAILED_MSG };
  }
  await releaseReservation();
  if (matched.length === 1) {
    const only = matchedById.get(matched[0].id)!;
    // rehash-on-login: فقط برای همین حساب و فقط با رمز خامی که verify شد.
    await maybeRehash(only.cand.id, only.pw, only.cand.passwordHash);
    const { mustChange } = await issueSessionFor(matched[0].id, { remember });
    return { ok: true, mustChange };
  }
  // یک شناسه، چند حسابِ هم‌رمز → کاربر خودش انتخاب می‌کند وارد کدام کارتابل شود.
  const { signToken } = await import('@/lib/verification');
  let token: string;
  try {
    token = await signToken({ uids: matched.map((m) => m.id).join(','), ident: clean }, 5 * 60);
  } catch (e) {
    // اگر امضای توکن به هر دلیل (مثلاً نبود کلید) شکست خورد، به‌جای ۵۰۰،
    // خطای قابل‌فهم بده + راه جایگزین (ورود جداگانه با کد هر حساب).
    try {
      const { createLogger } = await import('@/lib/logger');
      createLogger({ mod: 'auth' }).error('login_choice_sign_failed', { error: (e as Error)?.message ?? String(e) });
    } catch { /* لاگ اختیاری است */ }
    return { ok: false, error: 'خطای داخلی در آماده‌سازی انتخاب حساب. لطفاً با کد پرسنلی/دانشجویی هر حساب جداگانه وارد شوید.' };
  }
  const candidates = await candidateSummaries(matched.map((m) => m.id));
  return { ok: false, needChoice: true, token, candidates };
}

/** انتخاب حساب پس از مرحلهٔ «چند حساب با یک شناسه» — توکن امضاشدهٔ ۵دقیقه‌ای */
export async function chooseLoginAccount(
  token: string, userId: number, remember = false,
): Promise<{ ok: boolean; error?: string; mustChange?: boolean }> {
  const rl = await rateLimit(`choose:${(await requestClientIp()) ?? UNKNOWN_CLIENT_IP}`, 10, 10 * 60);
  if (!rl.ok) {
    return { ok: false, error: 'تلاش بیش از حد مجاز. چند دقیقه دیگر دوباره تلاش کنید.' };
  }
  const { verifyTokenSignature } = await import('@/lib/verification');
  const v = await verifyTokenSignature<{ uids: string; ident: string }>(token);
  if (!v.ok) return { ok: false, error: 'نشست انتخاب حساب منقضی شده است. دوباره وارد شوید.' };
  const allowed = String(v.payload.uids || '').split(',').map(Number).filter(Boolean);
  if (!allowed.includes(userId)) return { ok: false, error: 'حساب معتبر نیست.' };
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!u || !u.isActive) return { ok: false, error: 'حساب غیرفعال است.' };
  const { mustChange } = await issueSessionFor(userId, { remember });
  return { ok: true, mustChange };
}

/** تغییر رمز عبور کاربر جاری (با تأیید رمز فعلی) — حلقهٔ «تغییر اجباری رمز» */
export async function changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean; error?: string }> {
  const me = await getSessionUser({ allowPendingPasswordChange: true });
  if (!me) return { ok: false, error: 'برای تغییر رمز ابتدا وارد شوید.' };
  const [u] = await db.select().from(users).where(eq(users.id, me.id)).limit(1);
  if (!u) return { ok: false, error: 'کاربر یافت نشد.' };
  if (!(await verifyPassword(currentPassword, u.passwordHash))) {
    // اغماض حالت کیبورد: رمز فعلی با ارقام فارسی تایپ شده باشد
    const normCur = toEnDigits(currentPassword);
    if (normCur === currentPassword || !(await verifyPassword(normCur, u.passwordHash)))
      return { ok: false, error: 'رمز فعلی نادرست است.' };
  }
  const trimmed = newPassword.trim();
  const isEndUser = me.roles.length > 0 && me.roles.every(r => r === 'STUDENT' || r === 'PROFESSOR');
  const policyError = checkNewPassword(trimmed, {
    minLength: isEndUser ? PASSWORD_MIN_LENGTH_STUDENT : PASSWORD_MIN_LENGTH_STAFF,
    identifiers: [decryptPii(u.nationalCodeEnc)],
  });
  if (policyError) return { ok: false, error: policyError };
  if (trimmed === currentPassword) return { ok: false, error: 'رمز جدید نباید با رمز فعلی یکسان باشد.' };
  const passwordHash = await hashPassword(trimmed);
  await db.update(users).set({ passwordHash, mustChangePassword: 0 }).where(eq(users.id, u.id));

  // ── M-4/بازبینی: ابطال همهٔ نشست‌های دیگر کاربر (تغییر رمز = سوءظن یا اشتراک دستگاه) ──
  //    نشست جاری حفظ می‌شود تا کاربر وسط کار اخراج نشود.
  const cookieStore = await cookies();
  const currentToken = readSessionToken(cookieStore) ?? '';
  await db.delete(sessions).where(and(eq(sessions.userId, u.id), ne(sessions.token, sha256(currentToken))));
  publishSessionInvalidation({ scope: 'user', userId: u.id });
  return { ok: true };
}

/** ابطال همهٔ نشست‌های یک کاربر — برای رویداد‌های حساس (غیرفعال‌سازی، تغییر نقش، ریست رمز توسط ادمین) */
export async function invalidateUserSessions(userId: number): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
  publishSessionInvalidation({ scope: 'user', userId });
}

export async function logout() {
  const cookieStore = await cookies();
  const u = await getSessionUser({ allowPendingPasswordChange: true });
  if (u) await db.delete(sessions).where(eq(sessions.userId, u.id)); // logout everywhere
  const token = readSessionToken(cookieStore);
  if (token) await db.delete(sessions).where(eq(sessions.token, sha256(token))); // fallback
  if (u) publishSessionInvalidation({ scope: 'user', userId: u.id });
  else if (token) publishSessionInvalidation({ scope: 'token', tokenHash: sha256(token) });
  // قفل بیکاری را هم پاک کن: کاربری که خارج شده نباید در ورودِ بعدی قفل ببیند
  if (u) {
    const { clearSessionLock } = await import('@/lib/session-lock');
    await clearSessionLock(u.id).catch(() => {});
  }
  clearSessionCookies(cookieStore);
  return { ok: true };
}

/**
 * بستن نشستِ همین دستگاه (نه همهٔ دستگاه‌ها).
 * برای «غیبت طولانی» استفاده می‌شود: نشست همین مرورگر باطل و قفل بیکاری پاک
 * می‌شود تا کاربر به صفحهٔ ورود برود — به‌جای نمایش صفحهٔ قفل روی دادهٔ کهنهٔ
 * چند ساعت پیش.
 *
 * ⚠ کوکی این‌جا حذف نمی‌شود: این تابع از داخل رندر layout (Server Component)
 * صدا زده می‌شود و Next.js فقط در Server Action / Route Handler اجازهٔ تغییر
 * کوکی می‌دهد. کوکیِ کهنه به نشستِ حذف‌شده اشاره می‌کند، پس getSessionUser آن
 * را نامعتبر می‌بیند و صفحهٔ ورود نمایش داده می‌شود؛ ورود بعدی کوکی را
 * بازنویسی می‌کند.
 */
export async function endCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = readSessionToken(cookieStore) ?? '';
  // کاربر را پیش از حذف نشست بخوان (وگرنه getSessionUser دیگر چیزی پیدا نمی‌کند)
  const u = await getSessionUser({ allowPendingPasswordChange: true }).catch(() => null);
  if (token) {
    try {
      await db.delete(sessions).where(eq(sessions.token, sha256(token)));
      publishSessionInvalidation({ scope: 'token', tokenHash: sha256(token) });
    } catch { /* نشست شاید قبلاً حذف شده — بی‌اثر */ }
  }
  if (u) {
    const { clearSessionLock } = await import('@/lib/session-lock');
    await clearSessionLock(u.id).catch(() => {});
  }
}

/**
 * عمر نشستِ جاری به دقیقه — از `sessions.createdAt` (ردیف دیتابیس).
 *
 * چرا دیتابیس و نه Redis: کلید فعالیت (`sessseen:{userId}`) per-user است و
 * لمسِ پس از ورود ممکن است در workerِ دیگری گم شود و مقدار کهنهٔ پیش از
 * لاگین باقی بماند؛ layout با آن مقدارِ کهنه نشستِ تازه را منقضی می‌کرد
 * («ورود زدم، بلافاصله بیرونم کرد»). ردیف نشست و `createdAt` آن تنها
 * سیگنالی است که ساختِ همین نشست را بی‌ابهام ثابت می‌کند.
 */
export async function currentSessionAgeMinutes(): Promise<number | null> {
  const cookieStore = await cookies();
  const token = readSessionToken(cookieStore);
  if (!token) return null;
  const [row] = await db
    .select({ createdAt: sessions.createdAt })
    .from(sessions)
    .where(eq(sessions.token, sha256(token)))
    .limit(1);
  if (!row?.createdAt) return null;
  const ms = Date.now() - new Date(row.createdAt).getTime();
  return Number.isFinite(ms) ? Math.max(0, ms / 60_000) : null;
}

/**
 * ترمیم نشستِ تازه پیش از هر ارزیابی قفل — پیش از هر ارزیابی قفل صدا زده می‌شود:
 * اگر نشست جاری تازه‌تر از سقفِ reauth (و دست‌کم سقفِ قفل بیکاری) است،
 * یعنی همین حالا با رمز/کد تأیید وارد شده و هر مقدارِ کهنه‌ای در Redis
 * (هم زمان فعالیت و هم پرچم صریح قفلِ نشست قبلی) «قفل/غیبت» نیست؛ کل قفل
 * با نوشتن اجباری برداشته می‌شود (`clearSessionLock`) تا ارزیابی‌های بعدی
 * روی مقدار درست تصمیم بگیرند. نشستِ قدیمی (غیبت واقعی) دست‌نخورده
 * می‌ماند و مثل قبل منقضی/قفل می‌شود.
 */
export async function healFreshSessionActivity(userId: number, lockMin: number): Promise<void> {
  const age = await currentSessionAgeMinutes().catch(() => null);
  if (age == null) return;
  const { resolveReauthMinutes, clearSessionLock } = await import('@/lib/session-lock');
  const reauthMin = await resolveReauthMinutes(lockMin).catch(() => 0);
  const threshold = Math.max(reauthMin, lockMin);
  if (threshold > 0 && age < threshold) await clearSessionLock(userId).catch(() => {});
}

/** گیت نقش در layout ها — ریدایرکت به پورتال درست (سه داشبورد ایزوله — سند §۲۸۶۵) */
export async function requireRole(allowed: string[]): Promise<SessionUser> {
  const u = await getSessionUser({ allowPendingPasswordChange: true });
  if (!u) redirect('/login');
  // قبل از هر چیزی: رمز پیش‌فرض باید عوض شود (حساب‌های پذیرش‌شده)
  if (u.mustChangePassword) redirect('/change-password');
  if (!u.roles.some(r => allowed.includes(r) || r === 'ADMIN')) redirect(homeFor(u.roles));
  return u;
}

/**
 * «بعد از ورود کدام کارتابل؟» — پیاده‌سازی در `home-route.ts` است تا خالص و
 * تست‌پذیر بماند. اینجا فقط دوباره صادر می‌شود تا همهٔ ایمپورت‌های موجود
 * (`from '@/lib/auth'`) دست‌نخورده کار کنند.
 */
export const homeFor = homeForRoute;

/** 🚀 کش پروندهٔ دانشجو (فاز ۶ — بار ۲۰۰۰ نفر): گرم‌ترین مسیر runtime
 *    (heartbeat/autosave/state) در هر درخواست این را میخواهد؛ رکورد دانشجو
 *    در طول آزمون ثابت است. TTL=۵ دقیقه، per-worker. */
const STUDENT_CACHE_TTL_MS = 5 * 60_000;
type StudentRow = typeof students.$inferSelect;
const studentByUserCache = new Map<number, { at: number; row: StudentRow }>();

export async function getStudentByUser(userId: number) {
  const hit = studentByUserCache.get(userId);
  if (hit && Date.now() - hit.at < STUDENT_CACHE_TTL_MS) return hit.row;
  // یک کاربر می‌تواند چند پروندهٔ دانشجویی داشته باشد (مثلاً یک NO_SHOW قدیمی
  // + یک ACTIVE جدید). بدون ترتیب، limit(1) پروندهٔ اشتباه را برمی‌دارد و پنل
  // در همهٔ ترم‌ها خالی نشان می‌دهد — پس ACTIVE اول، بعد جدیدترین.
  const [s] = await db.select().from(students).where(eq(students.userId, userId))
    .orderBy(sql`CASE WHEN ${students.status} = 'ACTIVE' THEN 0 ELSE 1 END`, desc(students.id)).limit(1);
  if (s) {
    studentByUserCache.set(userId, { at: Date.now(), row: s });
    if (studentByUserCache.size > 6000) {
      for (const k of studentByUserCache.keys()) {
        if (studentByUserCache.size <= 5000) break;
        studentByUserCache.delete(k);
      }
    }
    return s;
  }
  // ── خودترمیم: اگر کاربر دمو است ولی رکورد دانشجویی ندارد (مشکل شناخته‌شدهٔ
  //    نصب تازه)، پرونده را همان لحظه می‌سازیم تا صفحه‌ها «پرونده یافت نشد» ندهند.
  try {
    const [u] = await db.select({ nationalCodeEnc: users.nationalCodeEnc }).from(users).where(eq(users.id, userId)).limit(1);
    const uNc = decryptPii(u?.nationalCodeEnc) || '';
    if (isDemoMode() && u && DEMO_ACCOUNTS[uNc]?.isStudent) {
      await ensureDemoStudentRecord(userId, uNc);
      const [s2] = await db.select().from(students).where(eq(students.userId, userId))
        .orderBy(sql`CASE WHEN ${students.status} = 'ACTIVE' THEN 0 ELSE 1 END`, desc(students.id)).limit(1);
      return s2 ?? null;
    }
  } catch (err: any) {
    try { const { createLogger } = await import('@/lib/logger'); createLogger({ mod: 'auth' }).error('student_record_selfheal_failed', { error: String(err?.message ?? err) }); } catch { /* ignore */ }
  }
  return null;
}
export async function getStaffByUser(userId: number) {
  const [s] = await db.select().from(staff).where(eq(staff.userId, userId)).limit(1);
  return s ?? null;
}
