import 'server-only';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { roles, sessions, staff, students, user_roles, users, verification_otps } from '@/db/schema';
import { hashPassword, linkedStaffCodesAsync, sha256 } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { createLogger } from '@/lib/logger';
import { checkNewPassword, PASSWORD_MIN_LENGTH_STAFF, PASSWORD_MIN_LENGTH_STUDENT } from '@/lib/password-policy';
import { toEnDigits } from '@/lib/persian-search';
import { rateLimit } from '@/lib/rateLimit';
import { requestClientIp } from '@/lib/request-context';
import { clearPermissionCache } from '@/lib/permissions-enforcer';
import { listUserChannels, notifyUserMultichannel, type Channel } from '@/lib/messaging';
import { normalizeMobile } from '@/lib/login-otp-core';
import { decryptPii } from '@/lib/pii';

const log = createLogger({ mod: 'password-reset' });

const OTP_TARGET_TYPE = 'PASSWORD_RESET';
const OTP_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS_NOTE = 'کد تأیید نادرست یا منقضی شده است.';
const GENERIC_REQUEST_MSG =
  'اگر این شناسه در سامانه فعال باشد و راه ارتباطی (موبایل یا پیام‌رسان) برای آن ثبت شده باشد، کد تأیید برای شما ارسال می‌شود.';

function otpSecret(): string {
  return (
    (process.env.AFAGH_OTP_SECRET ?? '').trim() ||
    (process.env.TICKET_TOKEN_SECRET ?? '').trim() ||
    'afagh:password-reset-otp:v1'
  );
}

/** هش کد یک‌بارمصرف — HMAC با راز سرور و شناسهٔ کاربر (کد خام هرگز ذخیره نمی‌شود) */
export function hashResetOtp(userId: number, otp: string): string {
  return createHmac('sha256', otpSecret()).update(`${userId}:${otp}`).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * همان منطق یافتن حساب در ورود: کد پرسنلی یا شماره دانشجویی — با گسترش
 * هم‌شخصی (کد ملیِ پرسنلی هم پذیرفته می‌شود، همسان با `login`)
 */
export async function resolveCandidates(identifier: string) {
  const clean = toEnDigits(identifier.trim());
  if (!clean) return { clean, cands: [] as Array<typeof users.$inferSelect> };
  const seen = new Set<number>();
  const cands: Array<typeof users.$inferSelect> = [];

  const staffCodes = [...new Set([clean, ...(await linkedStaffCodesAsync(clean))])];
  const byStaff = await db
    .select({ user: users })
    .from(staff)
    .innerJoin(users, eq(users.id, staff.userId))
    .where(inArray(staff.staffCode, staffCodes))
    .orderBy(asc(users.id))
    .then((rows) => rows.map((r) => r.user));
  for (const c of byStaff) {
    if (c.isActive && !seen.has(c.id)) { seen.add(c.id); cands.push(c); }
  }
  if (!cands.length) {
    const byStudent = await db
      .select({ user: users })
      .from(students)
      .innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.studentCode, clean))
      .orderBy(asc(users.id))
      .then((rows) => rows.map((r) => r.user));
    for (const c of byStudent) {
      if (c.isActive && !seen.has(c.id)) { seen.add(c.id); cands.push(c); }
    }
  }
  return { clean, cands };
}

/** کانال‌های بیرونی قابل استفاده برای این کاربر: پیامک + پیام‌رسان‌های ثبت‌شدهٔ فعال */
export async function externalChannelsFor(userId: number, mobile: string | null): Promise<Channel[]> {
  const out: Channel[] = [];
  if (mobile && mobile.trim()) out.push('SMS');
  const rows = await listUserChannels(userId);
  for (const r of rows) {
    if (r.isActive !== 1 || !r.address) continue;
    const ch = r.channel as Channel;
    if (ch === 'INAPP' || ch === 'SMS') continue;
    if (!out.includes(ch)) out.push(ch);
  }
  // اگر موبایل در پروفایل نبود ولی در کانال‌های ثبت‌شده SMS هست، از همان استفاده می‌شود
  if (!out.includes('SMS') && rows.some((r) => r.isActive === 1 && r.channel === 'SMS' && r.address)) {
    out.unshift('SMS');
  }
  return out;
}

/**
 * مرحلهٔ ۱ — درخواست بازیابی رمز:
 * اگر حساب فعالی با شناسه پیدا شود و راه ارتباطی ثبت‌شده داشته باشد، کد یک‌بارمصرف
 * از طریق پیامک و پیام‌رسان‌های عضو‌شده ارسال می‌شود. پاسخ همیشه عمومی است تا
 * وجود/عدم وجود حساب افشا نشود.
 * @param mobile شمارهٔ موبایلِ اختیاری کاربر — اگر وارد شود، فقط حساب‌هایی که
 *               همان شماره روی پروفایلشان ثبت است کد می‌گیرند (تطبیق سمت سرور؛
 *               مغایرت بدون ارسال و بدون پیام خطای اختصاصی می‌ماند).
 */
export async function requestPasswordReset(
  identifier: string,
  mobile?: string,
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const ip = (await requestClientIp()) ?? 'unknown';
  const clean = toEnDigits(identifier.trim());
  if (!clean) return { ok: false, error: 'کد پرسنلی یا شماره دانشجویی را وارد کنید.' };

  const ipRl = await rateLimit(`pwreset:ip:${sha256(ip).slice(0, 24)}`, 30, 15 * 60);
  if (!ipRl.ok) return { ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.' };
  const idRl = await rateLimit(`pwreset:id:${sha256(clean).slice(0, 24)}`, 5, 15 * 60);
  if (!idRl.ok) return { ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.' };

  const { cands } = await resolveCandidates(clean);
  // ── دروازهٔ تأیید موبایل (اختیاری): موبایلِ واردشده هرگز مقصد ارسال نمی‌شود؛
  // مقصد همان کانال‌های ثبت‌شدهٔ خود حساب است و موبایل فقط تعیین می‌کند کدام
  // حساب‌ها واجد شرایط‌اند. مغایرت = بدون ارسال ولی با همان پاسخ عمومی.
  const wantMobile = normalizeMobile(mobile);
  const targets = wantMobile ? cands.filter((c) => normalizeMobile(c.mobile) === wantMobile) : cands;
  if (wantMobile && cands.length && !targets.length) {
    log.info('password_reset_mobile_mismatch', { candidates: cands.length });
  }
  const ttlMs = OTP_TTL_MINUTES * 60 * 1000;
  let sentCount = 0;

  for (const cand of targets) {
    const channels = await externalChannelsFor(cand.id, cand.mobile ?? null);
    if (!channels.length) continue;

    const otp = generateOtp();
    const otpHash = hashResetOtp(cand.id, otp);
    const expiresAt = new Date(Date.now() + ttlMs);

    await db.transaction(async (tx) => {
      await tx.update(verification_otps)
        .set({ isUsed: 1 })
        .where(and(
          eq(verification_otps.targetId, cand.id),
          eq(verification_otps.targetType, OTP_TARGET_TYPE),
          eq(verification_otps.isUsed, 0),
        ));
      await tx.insert(verification_otps).values({
        targetId: cand.id,
        targetType: OTP_TARGET_TYPE,
        otpHash,
        expiresAt,
        isUsed: 0,
      });
      await appendAudit(tx, {
        actorUserId: cand.id,
        action: 'PASSWORD_RESET_REQUESTED',
        entityType: 'user',
        entityId: cand.id,
        details: `channels=${channels.join(',')}`,
      });
    });

    const text = `کد بازیابی رمز عبور آفاق: ${otp}\nاین کد تا ${OTP_TTL_MINUTES} دقیقه معتبر است. اگر شما درخواست نداده‌اید، این پیام را نادیده بگیرید.`;
    const res = await notifyUserMultichannel({
      userId: cand.id,
      eventCode: 'PASSWORD_RESET_OTP',
      text,
      channels,
      forceExternal: true,
    });
    const sent = res.results.filter((r) => r.status === 'SENT').length;
    sentCount += sent;
    if (!sent) {
      log.warn('password_reset_no_channel_sent', {
        userId: cand.id,
        attempted: res.results.map((r) => `${r.channel}:${r.status}`).join(','),
      });
    }
  }

  if (!cands.length) {
    log.info('password_reset_unknown_identifier');
  } else if (!sentCount && targets.length) {
    log.warn('password_reset_no_delivery', { candidates: targets.length });
  }

  return { ok: true, message: GENERIC_REQUEST_MSG };
}

/**
 * مرحلهٔ ۲ — تأیید کد و تعیین رمز جدید:
 * کد با هش HMAC مقایسه می‌شود، سیاست رمز اعمال می‌شود، همهٔ نشست‌های کاربر باطل
 * و رویداد در audit ثبت می‌شود. رمز جدید هرگز لاگ/ذخیرهٔ خام نمی‌شود.
 */
export async function confirmPasswordReset(
  identifier: string,
  otp: string,
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  const ip = (await requestClientIp()) ?? 'unknown';
  const clean = toEnDigits(identifier.trim());
  const cleanOtp = toEnDigits(String(otp ?? '')).trim();
  if (!clean) return { ok: false, error: 'شناسهٔ کاربری نامعتبر است.' };
  if (!/^\d{6}$/.test(cleanOtp)) return { ok: false, error: 'کد تأیید باید ۶ رقم باشد.' };

  const ipRl = await rateLimit(`pwreset-verify:ip:${sha256(ip).slice(0, 24)}`, 40, 15 * 60);
  if (!ipRl.ok) return { ok: false, error: 'تعداد تلاش‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.' };
  const idRl = await rateLimit(`pwreset-verify:id:${sha256(clean).slice(0, 24)}`, 10, 15 * 60);
  if (!idRl.ok) return { ok: false, error: 'تعداد تلاش‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.' };

  const { cands } = await resolveCandidates(clean);
  if (!cands.length) return { ok: false, error: OTP_MAX_ATTEMPTS_NOTE };

  const ids = cands.map((c) => c.id);
  const rows = await db
    .select()
    .from(verification_otps)
    .where(and(
      inArray(verification_otps.targetId, ids),
      eq(verification_otps.targetType, OTP_TARGET_TYPE),
      eq(verification_otps.isUsed, 0),
      gt(verification_otps.expiresAt, new Date()),
    ))
    .orderBy(desc(verification_otps.id));

  const expectedByUser = new Map<number, string>();
  for (const c of cands) expectedByUser.set(c.id, hashResetOtp(c.id, cleanOtp));
  let matchedUserId: number | null = null;
  for (const row of rows) {
    const expected = expectedByUser.get(row.targetId);
    if (expected && safeEqualHex(row.otpHash, expected)) {
      matchedUserId = row.targetId;
      break;
    }
  }
  if (matchedUserId == null) return { ok: false, error: OTP_MAX_ATTEMPTS_NOTE };

  const [u] = await db.select().from(users).where(eq(users.id, matchedUserId)).limit(1);
  if (!u || !u.isActive) return { ok: false, error: OTP_MAX_ATTEMPTS_NOTE };

  const userRoles = await db
    .select({ code: roles.code })
    .from(user_roles)
    .innerJoin(roles, eq(roles.id, user_roles.roleId))
    .where(eq(user_roles.userId, u.id));
  const roleCodes = userRoles.map((r) => r.code).filter(Boolean) as string[];
  const isEndUser = roleCodes.length > 0 && roleCodes.every((r) => r === 'STUDENT' || r === 'PROFESSOR');
  const trimmed = newPassword.trim();
  const policyError = checkNewPassword(trimmed, {
    minLength: isEndUser ? PASSWORD_MIN_LENGTH_STUDENT : PASSWORD_MIN_LENGTH_STAFF,
    identifiers: [decryptPii(u.nationalCodeEnc), clean, u.mobile ?? ''],
  });
  if (policyError) return { ok: false, error: policyError };

  const passwordHash = await hashPassword(trimmed);

  await db.transaction(async (tx) => {
    await tx.update(users)
      .set({ passwordHash, mustChangePassword: 0 })
      .where(eq(users.id, u.id));
    await tx.update(verification_otps)
      .set({ isUsed: 1 })
      .where(and(
        eq(verification_otps.targetId, u.id),
        eq(verification_otps.targetType, OTP_TARGET_TYPE),
        eq(verification_otps.isUsed, 0),
      ));
    // ابطال همهٔ نشست‌ها پس از تغییر رمز از مسیر بازیابی
    await tx.delete(sessions).where(eq(sessions.userId, u.id));
    await appendAudit(tx, {
      actorUserId: u.id,
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'user',
      entityId: u.id,
      details: 'forgot-password OTP verified; sessions invalidated',
    });
  });

  clearPermissionCache();
  try {
    const { clearSessionLock } = await import('@/lib/session-lock');
    await clearSessionLock(u.id);
  } catch { /* غیرحیاتی */ }

  return { ok: true };
}
