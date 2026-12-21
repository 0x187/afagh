import 'server-only';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { users, verification_otps } from '@/db/schema';
import { candidateSummaries, issueSessionFor, sha256, type LoginCandidate } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { createLogger } from '@/lib/logger';
import { toEnDigits } from '@/lib/persian-search';
import { getRateLimitCount, hitRateLimit, rateLimit, resetRateLimit } from '@/lib/rateLimit';
import { requestClientIp } from '@/lib/request-context';
import { notifyUserMultichannel } from '@/lib/messaging';
import { getBool } from '@/lib/settings';
import { signToken } from '@/lib/verification';
import { externalChannelsFor, resolveCandidates } from '@/lib/password-reset';
import {
  LOGIN_OTP_EVENT,
  LOGIN_OTP_INVALID_MSG,
  LOGIN_OTP_MAX_ATTEMPTS,
  LOGIN_OTP_PUBLIC_MSG,
  LOGIN_OTP_RATE_MSG,
  LOGIN_OTP_TARGET_TYPE,
  LOGIN_OTP_TTL_MINUTES,
  generateLoginOtp,
  hashLoginOtp,
  isLoginOtpFormat,
  loginOtpChannels,
  loginOtpHashEquals,
  normalizeMobile,
} from '@/lib/login-otp-core';

// ═══════════════════════════════════════════════════════════════
//  ورود با کد یک‌بارمصرف (OTP) — فقط پیام‌رسان، بدون پیامک
//
//  درخواست: ۵/۱۵دقیقه برای هر شناسه و ۳۰/۱۵ برای هر IP؛ پاسخ همیشه عمومی.
//  تأیید:   ۱۰/۱۵دقیقه برای هر شناسه؛ حداکثر ۵ کد اشتباه سپس باطل‌سازی کد.
//  چندحسابی: یک کد برای همهٔ حساب‌های همان شخص → اگر چند حساب معتبر باشند،
//            همان صفحهٔ «انتخاب حساب» ورودِ رمزی (توکن امضاشدهٔ ۵ دقیقه‌ای).
//  هیچ رمز عبوری با OTP تغییر نمی‌کند؛ فقط نشست ساخته می‌شود.
// ═══════════════════════════════════════════════════════════════

const log = createLogger({ mod: 'login-otp' });

async function otpEnabled(): Promise<boolean> {
  return getBool('LOGIN_OTP_ENABLED').catch(() => true);
}

/** مرحلهٔ ۱ — درخواست کد ورود؛ پاسخ عمومی و یکسان چه حسابی باشد چه نباشد */
export async function requestLoginOtp(
  identifier: string,
  mobile?: string,
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const ip = (await requestClientIp()) ?? 'unknown';
  const clean = toEnDigits(String(identifier ?? '').trim());
  if (!clean) return { ok: false, error: 'کد پرسنلی یا شماره دانشجویی را وارد کنید.' };
  if (!(await otpEnabled())) return { ok: false, error: 'ورود با کد یکبارمصرف در حال حاضر فعال نیست.' };

  const ipRl = await rateLimit(`loginotp:ip:${sha256(ip).slice(0, 24)}`, 30, 15 * 60);
  if (!ipRl.ok) return { ok: false, error: LOGIN_OTP_RATE_MSG };
  const idRl = await rateLimit(`loginotp:id:${sha256(clean).slice(0, 24)}`, 5, 15 * 60);
  if (!idRl.ok) return { ok: false, error: LOGIN_OTP_RATE_MSG };

  const { cands } = await resolveCandidates(clean);
  // ── دروازهٔ موبایل (اختیاری): موبایلِ واردشده مقصد ارسال نیست؛ فقط تعیین می‌کند
  //    کدام حساب‌ها واجد شرایط‌اند (همان قاعدهٔ بازیابی رمز). مقصد = کانال‌های
  //    ثبت‌شدهٔ خودِ حساب. مغایرت = بدون ارسال، بدون پیام خطای اختصاصی.
  const wantMobile = normalizeMobile(mobile);
  const targets = wantMobile ? cands.filter((c) => normalizeMobile(c.mobile) === wantMobile) : cands;
  if (wantMobile && cands.length && !targets.length) {
    log.info('login_otp_mobile_mismatch', { candidates: cands.length });
  }

  // یک کد برای همهٔ حساب‌های همان شخص: کدِ حسابِ انتخابی وارد می‌شود و اگر چند
  // حساب معتبر باشند، انتخابِ حساب (با نام دانشگاه) نمایش داده می‌شود.
  const otp = generateLoginOtp();
  const expiresAt = new Date(Date.now() + LOGIN_OTP_TTL_MINUTES * 60 * 1000);
  let issued = 0;
  let sentCount = 0;

  for (const cand of targets) {
    const channels = loginOtpChannels(await externalChannelsFor(cand.id, cand.mobile ?? null));
    if (!channels.length) continue;
    const otpHash = hashLoginOtp(cand.id, otp);

    await db.transaction(async (tx) => {
      await tx.update(verification_otps)
        .set({ isUsed: 1 })
        .where(and(
          eq(verification_otps.targetId, cand.id),
          eq(verification_otps.targetType, LOGIN_OTP_TARGET_TYPE),
          eq(verification_otps.isUsed, 0),
        ));
      await tx.insert(verification_otps).values({
        targetId: cand.id,
        targetType: LOGIN_OTP_TARGET_TYPE,
        otpHash,
        expiresAt,
        isUsed: 0,
      });
      await appendAudit(tx, {
        actorUserId: cand.id,
        action: 'LOGIN_OTP_REQUESTED',
        entityType: 'user',
        entityId: cand.id,
        details: `channels=${channels.join(',')}`,
      });
    });
    issued++;

    const text = `کد ورود آفاق: ${otp}\nاین کد تا ${LOGIN_OTP_TTL_MINUTES} دقیقه معتبر است. اگر شما درخواست نداده‌اید، این پیام را نادیده بگیرید.`;
    const res = await notifyUserMultichannel({
      userId: cand.id,
      eventCode: LOGIN_OTP_EVENT,
      text,
      channels,
      forceExternal: true,
    });
    const sent = res.results.filter((r) => r.status === 'SENT').length;
    sentCount += sent;
    if (!sent) {
      log.warn('login_otp_no_channel_sent', {
        userId: cand.id,
        attempted: res.results.map((r) => `${r.channel}:${r.status}`).join(','),
      });
    }
  }

  // کدِ تازه = بودجهٔ تازه برای تلاش‌های کد اشتباه
  if (issued) await resetRateLimit(`loginotp:try:${sha256(clean).slice(0, 24)}`);

  if (!cands.length) log.info('login_otp_unknown_identifier');
  else if (!issued) log.warn('login_otp_no_reachable_account', { candidates: cands.length });
  else if (!sentCount) log.warn('login_otp_no_delivery', { issued });

  return { ok: true, message: LOGIN_OTP_PUBLIC_MSG };
}

/** مرحلهٔ ۲ — تأیید کد و ساخت نشست (یا بازگرداندن انتخاب حساب در صورت چندحسابی) */
export async function loginWithOtp(
  identifier: string,
  otp: string,
  remember = false,
): Promise<{
  ok: boolean;
  error?: string;
  mustChange?: boolean;
  needChoice?: boolean;
  token?: string;
  candidates?: LoginCandidate[];
}> {
  const ip = (await requestClientIp()) ?? 'unknown';
  const clean = toEnDigits(String(identifier ?? '').trim());
  const cleanOtp = toEnDigits(String(otp ?? '').trim());
  if (!clean) return { ok: false, error: 'شناسهٔ کاربری نامعتبر است.' };
  if (!isLoginOtpFormat(cleanOtp)) return { ok: false, error: 'کد تأیید باید ۶ رقم باشد.' };
  if (!(await otpEnabled())) return { ok: false, error: 'ورود با کد یکبارمصرف در حال حاضر فعال نیست.' };

  const ipRl = await rateLimit(`loginotp-v:ip:${sha256(ip).slice(0, 24)}`, 40, 15 * 60);
  if (!ipRl.ok) return { ok: false, error: LOGIN_OTP_RATE_MSG };
  const idRl = await rateLimit(`loginotp-v:id:${sha256(clean).slice(0, 24)}`, 10, 15 * 60);
  if (!idRl.ok) return { ok: false, error: LOGIN_OTP_RATE_MSG };

  const { cands } = await resolveCandidates(clean);
  if (!cands.length) return { ok: false, error: LOGIN_OTP_INVALID_MSG };
  const ids = cands.map((c) => c.id);
  const attemptsKey = `loginotp:try:${sha256(clean).slice(0, 24)}`;

  const rows = await db
    .select()
    .from(verification_otps)
    .where(and(
      inArray(verification_otps.targetId, ids),
      eq(verification_otps.targetType, LOGIN_OTP_TARGET_TYPE),
      eq(verification_otps.isUsed, 0),
      gt(verification_otps.expiresAt, new Date()),
    ))
    .orderBy(desc(verification_otps.id));

  // هشِ هر ردیف با شناسهٔ همان ردیف بازمحاسبه می‌شود — کدِ حسابِ دیگری
  // برای این حساب پذیرفته نمی‌شود.
  const matchedIds = new Set<number>();
  for (const row of rows) {
    if (loginOtpHashEquals(row.otpHash, hashLoginOtp(row.targetId, cleanOtp))) {
      matchedIds.add(row.targetId);
    }
  }

  if (!matchedIds.size) {
    // هر تلاش ناموفق شمرده می‌شود؛ در سقف پنجم، کدهای باز کاربر باطل می‌شوند
    await hitRateLimit(attemptsKey, 15 * 60);
    const tries = await getRateLimitCount(attemptsKey).catch(() => 0);
    if (tries >= LOGIN_OTP_MAX_ATTEMPTS) {
      await db.update(verification_otps)
        .set({ isUsed: 1 })
        .where(and(
          inArray(verification_otps.targetId, ids),
          eq(verification_otps.targetType, LOGIN_OTP_TARGET_TYPE),
          eq(verification_otps.isUsed, 0),
        ));
      log.info('login_otp_invalidated', { tries });
    }
    return { ok: false, error: LOGIN_OTP_INVALID_MSG };
  }

  const matched = cands.filter((c) => matchedIds.has(c.id));
  if (!matched.length) return { ok: false, error: LOGIN_OTP_INVALID_MSG };

  // موفقیت → کد مصرف می‌شود و شمارندهٔ تلاش پاک می‌شود
  await db.transaction(async (tx) => {
    await tx.update(verification_otps)
      .set({ isUsed: 1 })
      .where(and(
        inArray(verification_otps.targetId, matched.map((m) => m.id)),
        eq(verification_otps.targetType, LOGIN_OTP_TARGET_TYPE),
        eq(verification_otps.isUsed, 0),
      ));
    for (const m of matched) {
      await appendAudit(tx, {
        actorUserId: m.id,
        action: 'LOGIN_OTP_VERIFIED',
        entityType: 'user',
        entityId: m.id,
        details: 'login OTP verified',
      });
    }
  });
  await resetRateLimit(attemptsKey);

  if (matched.length === 1) {
    const { mustChange } = await issueSessionFor(matched[0].id, { remember });
    log.info('login_otp_success', { userId: matched[0].id });
    return { ok: true, mustChange };
  }

  // چند حسابِ یک نفر (چند دانشگاه یا حساب تکراری) → همان انتخاب حسابِ ورود رمزی
  let token: string;
  try {
    token = await signToken({ uids: matched.map((m) => m.id).join(','), ident: clean }, 5 * 60);
  } catch (e) {
    log.error('login_otp_choice_sign_failed', { error: (e as Error)?.message ?? String(e) });
    return { ok: false, error: 'خطای داخلی در آماده‌سازی انتخاب حساب. لطفاً با رمز عبور وارد شوید.' };
  }
  const candidates = await candidateSummaries(matched.map((m) => m.id));
  return { ok: false, needChoice: true, token, candidates };
}
