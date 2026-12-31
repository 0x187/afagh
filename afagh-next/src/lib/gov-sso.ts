import 'server-only';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { userNcBlindIndex } from '@/lib/pii';
import { users } from '@/db/schema';
import { sha256 } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { createLogger } from '@/lib/logger';
import { rateLimit } from '@/lib/rateLimit';
import { requestClientIp } from '@/lib/request-context';
import { signToken, verifyTokenSignature } from '@/lib/verification';
import {
  buildAuthorizeUrl,
  generatePkceVerifier,
  govSsoConfigFrom,
  identityFromTokenResponse,
  pkceChallenge,
  safeNextPath,
  tokenExchangeBody,
  type GovSsoConfig,
} from '@/lib/gov-sso-core';

const log = createLogger({ mod: 'gov-sso' });

/** عمر state امضاشده (CSRF + مسیر بازگشت) — همان پنجرهٔ انتخاب حساب */
const STATE_TTL_SEC = 5 * 60;

/** کوکی httpOnly برای رساندن توکن انتخاب حساب از callback به صفحهٔ ورود */
export const GOV_CHOICE_COOKIE = 'gov_sso_choice';

/** کوکی httpOnly برای رساندن PKCE verifier از start به callback (فقط در تبادل code مصرف می‌شود) */
export const GOV_PKCE_COOKIE = 'gov_sso_pkce';

/** عمر کوکی PKCE — همان پنجرهٔ state */
export const GOV_PKCE_TTL_SEC = 10 * 60;

// ── کش درون‌فرایندی JWKS (۵ دقیقه) — کلیدهای عمومی IdP برای RS256 ──
let jwksCache: { url: string; keys: Record<string, unknown>[]; fetchedAt: number } | null = null;
const JWKS_TTL_MS = 5 * 60 * 1000;

async function fetchJwks(jwksUrl: string): Promise<Record<string, unknown>[] | null> {
  if (jwksCache && jwksCache.url === jwksUrl && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  try {
    const resp = await fetch(jwksUrl, { signal: AbortSignal.timeout(5_000), cache: 'no-store' });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { keys?: unknown };
    if (!Array.isArray(data?.keys)) return null;
    const keys = data.keys.filter((k): k is Record<string, unknown> => !!k && typeof k === 'object');
    jwksCache = { url: jwksUrl, keys, fetchedAt: Date.now() };
    return keys;
  } catch (e) {
    log.warn('gov_sso_jwks_fetch_error', { error: (e as Error)?.name ?? 'unknown' });
    return null;
  }
}

export type GovSsoOutcome =
  | { status: 'unconfigured' }
  | { status: 'bad_state' }
  | { status: 'rate_limited' }
  | { status: 'exchange_failed' }
  | { status: 'no_account' }
  | { status: 'single'; userId: number; next: string }
  | { status: 'choice'; token: string; userIds: number[]; next: string };

/** پیکربندی فعلی — فقط وجود/طول/قالب env؛ مقدار secret هرگز لاگ/چاپ نمی‌شود */
export function govSsoConfig(): GovSsoConfig | null {
  return govSsoConfigFrom(process.env);
}

/** آیا دکمهٔ ورود دولتی باید در UI نمایش داده شود؟ (پیکربندی کامل = روشن) */
export function govSsoEnabled(): boolean {
  return govSsoConfig() !== null;
}

/** ثبت رویداد audit — شکست audit نباید جریان ورود را بشکند */
async function auditGovSso(actorUserId: number | null, action: string, details: string | null): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await appendAudit(tx, {
        actorUserId,
        action,
        entityType: 'user',
        entityId: actorUserId,
        details,
      });
    });
  } catch (e) {
    log.warn('gov_sso_audit_failed', { action, error: (e as Error)?.message ?? 'unknown' });
  }
}

/**
 * مرحلهٔ ۱ — ساخت URL مجوز: `state` امضاشده حاوی مسیر بازگشتِ داخلی + PKCE S256.
 * route استارت باید `pkceVerifier` برگشتی را در کوکی httpOnly بگذارد.
 * اگر پیکربندی ناقص باشد `error: 'unconfigured'` برمی‌گردد (دکمه هم پنهان است).
 */
export async function beginGovSso(nextRaw: unknown): Promise<{ url: string; pkceVerifier: string } | { error: 'unconfigured' }> {
  const cfg = govSsoConfig();
  if (!cfg) return { error: 'unconfigured' };
  const state = await signToken({ k: 'govsso', n: safeNextPath(nextRaw) }, STATE_TTL_SEC);
  const verifier = generatePkceVerifier();
  return { url: buildAuthorizeUrl(cfg, state, pkceChallenge(verifier)), pkceVerifier: verifier };
}

/**
 * مرحلهٔ ۲ — callback: راستی‌آزمایی state، تبادل code (+PKCE verifier از کوکی)،
 * تطبیق کد ملی با Blind Index در `users` و تصمیم نهایی. هیچ مقدار حساسی (secret/code/کد ملی)
 * لاگ نمی‌شود.
 */
export async function finishGovSso(codeRaw: unknown, stateRaw: unknown, pkceVerifierRaw?: unknown): Promise<GovSsoOutcome> {
  const cfg = govSsoConfig();
  if (!cfg) return { status: 'unconfigured' };

  // ── state: امضا + انقضا + برچسب جریان ──
  const v = await verifyTokenSignature<{ k?: string; n?: string }>(String(stateRaw ?? ''));
  if (!v.ok || v.payload.k !== 'govsso') {
    log.warn('gov_sso_bad_state', { reason: v.ok ? 'label' : v.reason });
    return { status: 'bad_state' };
  }
  const next = safeNextPath(v.payload.n);

  // ── سقف تلاش callback (per-IP) ──
  const ip = (await requestClientIp()) ?? 'unknown';
  const rl = await rateLimit(`govsso:cb:${sha256(ip).slice(0, 24)}`, 20, 10 * 60);
  if (!rl.ok) return { status: 'rate_limited' };

  // ── تبادل code با سمت بیرونی — secret فقط در body می‌رود؛ پاسخ خام لاگ نمی‌شود ──
  let resp: Response;
  try {
    resp = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(tokenExchangeBody(cfg, String(codeRaw ?? ''), typeof pkceVerifierRaw === 'string' && pkceVerifierRaw ? pkceVerifierRaw : undefined)).toString(),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
  } catch (e) {
    // فقط نام خطا (مثلاً timeout)؛ متن پاسخ/بدنه حاوی دادهٔ حساس است
    log.warn('gov_sso_exchange_error', { error: (e as Error)?.name ?? 'unknown' });
    return { status: 'exchange_failed' };
  }
  if (!resp.ok) {
    log.warn('gov_sso_exchange_http', { status: resp.status });
    return { status: 'exchange_failed' };
  }
  let payload: unknown;
  try {
    payload = await resp.json();
  } catch {
    return { status: 'exchange_failed' };
  }

  // ── کد ملی از claimها: تختِ پاسخ، یا داخل id_token فقط با امضای معتبر (JWKS/HS256) — بدون چاپ مقدار ──
  const jwks = cfg.jwksUrl ? await fetchJwks(cfg.jwksUrl) : null;
  const identity = identityFromTokenResponse(payload, cfg, jwks);
  if (!identity.nc) {
    if ('reason' in identity && identity.reason === 'bad_id_token') {
      log.warn('gov_sso_bad_id_token');
      await auditGovSso(null, 'GOV_SSO_BAD_ID_TOKEN', 'id_token signature/claims invalid or unverifiable');
      return { status: 'exchange_failed' };
    }
    log.warn('gov_sso_no_identity');
    await auditGovSso(null, 'GOV_SSO_NO_IDENTITY', 'token response has no valid national code');
    return { status: 'no_account' };
  }
  const nc = identity.nc;

  // ── تطبیق با حساب‌های فعال (کد ملی یکتا نیست: یک شخص ممکن است چند حساب داشته باشد) ──
  const ncBlind = userNcBlindIndex(nc);
  const rows = await db
    .select({ id: users.id, isActive: users.isActive })
    .from(users)
    .where(ncBlind
      ? eq(users.nationalCodeBlindIndex, ncBlind)
      : sql`1 = 0`)
    .orderBy(asc(users.id));
  const active = rows.filter((r) => r.isActive);

  if (!active.length) {
    await auditGovSso(null, 'GOV_SSO_NO_ACCOUNT', `matched=${rows.length}`);
    return { status: 'no_account' };
  }
  if (active.length === 1) {
    await auditGovSso(active[0].id, 'GOV_SSO_LOGIN', 'accounts=1');
    return { status: 'single', userId: active[0].id, next };
  }

  // چند حساب → همان توکن انتخاب حسابِ ورود رمزی (فرمت `uids` در chooseLoginAccount)
  const userIds = active.map((r) => r.id);
  const token = await signToken({ uids: userIds.join(','), ident: nc }, STATE_TTL_SEC);
  await auditGovSso(null, 'GOV_SSO_CHOICE', `accounts=${userIds.length}`);
  log.info('gov_sso_choice', { accounts: userIds.length });
  return { status: 'choice', token, userIds, next };
}
