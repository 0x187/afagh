import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import { sha256 } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { createLogger } from '@/lib/logger';
import { rateLimit } from '@/lib/rateLimit';
import { requestClientIp } from '@/lib/request-context';
import { signToken, verifyTokenSignature } from '@/lib/verification';
import {
  buildAuthorizeUrl,
  govSsoConfigFrom,
  nationalCodeFromTokenResponse,
  safeNextPath,
  tokenExchangeBody,
  type GovSsoConfig,
} from '@/lib/gov-sso-core';

const log = createLogger({ mod: 'gov-sso' });

/** عمر state امضاشده (CSRF + مسیر بازگشت) — همان پنجرهٔ انتخاب حساب */
const STATE_TTL_SEC = 5 * 60;

/** کوکی httpOnly برای رساندن توکن انتخاب حساب از callback به صفحهٔ ورود */
export const GOV_CHOICE_COOKIE = 'gov_sso_choice';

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
 * مرحلهٔ ۱ — ساخت URL مجوز: `state` امضاشده حاوی مسیر بازگشتِ داخلی.
 * اگر پیکربندی ناقص باشد `error: 'unconfigured'` برمی‌گردد (دکمه هم پنهان است).
 */
export async function beginGovSso(nextRaw: unknown): Promise<{ url: string } | { error: 'unconfigured' }> {
  const cfg = govSsoConfig();
  if (!cfg) return { error: 'unconfigured' };
  const state = await signToken({ k: 'govsso', n: safeNextPath(nextRaw) }, STATE_TTL_SEC);
  return { url: buildAuthorizeUrl(cfg, state) };
}

/**
 * مرحلهٔ ۲ — callback: راستی‌آزمایی state، تبادل code، تطبیق کد ملی با
 * `users.nationalCode` و تصمیم نهایی. هیچ مقدار حساسی (secret/code/کد ملی)
 * لاگ نمی‌شود.
 */
export async function finishGovSso(codeRaw: unknown, stateRaw: unknown): Promise<GovSsoOutcome> {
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
      body: new URLSearchParams(tokenExchangeBody(cfg, String(codeRaw ?? ''))).toString(),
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

  // ── کد ملی از claimها (تخت یا داخل id_token) — بدون چاپ مقدار ──
  const nc = nationalCodeFromTokenResponse(payload);
  if (!nc) {
    log.warn('gov_sso_no_identity');
    await auditGovSso(null, 'GOV_SSO_NO_IDENTITY', 'token response has no valid national code');
    return { status: 'no_account' };
  }

  // ── تطبیق با حساب‌های فعال (کد ملی یکتا نیست: یک شخص ممکن است چند حساب داشته باشد) ──
  const rows = await db
    .select({ id: users.id, isActive: users.isActive })
    .from(users)
    .where(eq(users.nationalCode, nc))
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
