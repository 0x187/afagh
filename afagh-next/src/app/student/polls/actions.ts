'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { withUserRls } from '@/db';
import { poll_options, poll_votes } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { getVoteContext } from '@/lib/polls';
import { evaluateVote } from '@/lib/polls-core';

/**
 * ثبتِ رأیِ کاربر (P3-02) — دانشجو/استاد، مطابق مخاطبِ رأی‌گیری.
 *
 * سه لایهٔ گارد:
 *  ۱) موتور قواعد `polls-core` (وضعیت، پنجره، مخاطب، تکرار، اعتبار گزینه‌ها)؛
 *  ۲) بررسی دوباره داخلِ تراکنش (تا رأیِ هم‌زمان از دو تب جا نماند)؛
 *  ۳) نوشتن با `withUserRls` ⇒ سیاست RLSِ `poll_votes` در سطح DB هم تأیید می‌کند
 *     که ردیف فقط به نامِ خودِ کاربر درج شود.
 *
 * ناشناسی: هیچ auditی برای رأی ثبت نمی‌شود تا «چه کسی رأی داد» در لاگِ مدیران
 * نیفتد؛ خودِ ردیف رأی فقط برای جلوگیری از رأیِ تکراری است و در خروجی‌ها
 * تجمیعی خوانده می‌شود.
 */

export type VoteResult = { ok: boolean; error?: string };

const REVALIDATE = ['/student/polls', '/professor/polls'];

export async function votePollAction(pollId: number, optionIds: number[]): Promise<VoteResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: 'ابتدا وارد شوید.' };
  if (!user.universityId) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const id = Number(pollId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: 'شناسهٔ رأی‌گیری نامعتبر است.' };

  const rawIds = Array.isArray(optionIds) ? optionIds.map(Number).filter(Number.isInteger) : [];
  const ids = Array.from(new Set(rawIds));

  // زمینه از استخر مالک خوانده می‌شود (همان الگوی خواندنِ فهرست‌ها).
  const ctx = await getVoteContext(id, user.id);
  if (!ctx.poll || ctx.poll.universityId !== user.universityId) {
    return { ok: false, error: 'نظرسنجی یافت نشد.' };
  }

  const evaluation = evaluateVote({
    poll: ctx.poll,
    roles: user.roles,
    now: new Date(),
    optionIds: ids,
    knownOptionIds: ctx.options.map(o => o.id),
    castCount: ctx.castCount,
  });
  if (!evaluation.ok) return { ok: false, error: evaluation.message };

  try {
    await withUserRls(user.id, async tx => {
      // گارد تکرار داخلِ تراکنش (شمارش ردیف‌های خودِ کاربر زیر RLS)
      const [mine] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(poll_votes)
        .where(and(eq(poll_votes.pollId, id), eq(poll_votes.userId, user.id)));
      if (Number(mine?.n ?? 0) > 0) throw new Error('ALREADY_VOTED');

      // تعلقِ گزینه‌ها به همین رأی‌گیری (زیر RLS؛ دانشگاهِ کاربر هم اعمال می‌شود)
      const owned = await tx
        .select({ id: poll_options.id })
        .from(poll_options)
        .where(and(eq(poll_options.pollId, id), inArray(poll_options.id, ids)));
      if (owned.length !== ids.length) throw new Error('INVALID_OPTION');

      await tx.insert(poll_votes).values(
        ids.map(optionId => ({
          pollId: id,
          optionId,
          userId: user.id,
          universityId: user.universityId,
          createdAt: new Date(),
        })),
      );
    });
  } catch (e: unknown) {
    const err = e as { message?: string; code?: string; cause?: { code?: string } };
    const code = String(err?.code ?? err?.cause?.code ?? '');
    const msg = err?.message ?? '';
    if (msg === 'ALREADY_VOTED' || code === '23505') {
      return { ok: false, error: 'شما قبلاً در این رأی‌گیری شرکت کرده‌اید.' };
    }
    if (msg === 'INVALID_OPTION') return { ok: false, error: 'گزینهٔ انتخاب‌شده معتبر نیست.' };
    return { ok: false, error: 'ثبت رأی انجام نشد؛ لطفاً دوباره تلاش کنید.' };
  }

  for (const p of REVALIDATE) revalidatePath(p);
  return { ok: true };
}
