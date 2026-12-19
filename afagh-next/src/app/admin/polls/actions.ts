'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { polls, poll_options, poll_votes } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { writeAuditEntry } from '@/lib/audit-writer';
import { getVoteContext } from '@/lib/polls';
import {
  canDeletePoll,
  canEditOptions,
  canEditWindow,
  canTransition,
  normalizePollStatus,
  summarizeVotes,
  validatePollInput,
  type PollInput,
} from '@/lib/polls-core';

/**
 * اکشن‌های پنل مدیرِ «نظرسنجی عمومی/انتخابات» (P3-02).
 *
 * همه با `requireRole(['ADMIN'])` + دامنهٔ دانشگاهِ فعال + لاگِ audit در یک
 * تراکنش. گذار وضعیت و ویرایش گزینه‌ها از همان قواعدِ ماژول `polls-core`
 * پیروی می‌کنند تا UI و سرور یکی حرف بزنند.
 */

type ActionResult = { ok: boolean; error?: string; id?: number };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const REVALIDATE = ['/admin/polls', '/student/polls', '/professor/polls'];
function revalidatePolls(): void {
  for (const p of REVALIDATE) revalidatePath(p);
}

async function requireAdmin(): Promise<{ id: number } | { error: string }> {
  try {
    return await requireRole(['ADMIN']);
  } catch {
    return { error: 'فقط مدیر سیستم (ADMIN) اجازه این عملیات را دارد.' };
  }
}

async function countVotes(tx: Tx, pollId: number): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(poll_votes)
    .where(eq(poll_votes.pollId, pollId));
  return Number(row?.n ?? 0) || 0;
}

/** ذخیره (ایجاد/ویرایش) رأی‌گیری به‌همراه گزینه‌ها — فقط ADMIN و محدود به دانشگاه فعال */
export async function adminSavePollAction(input: PollInput & { id?: number }): Promise<ActionResult> {
  const actor = await requireAdmin();
  if ('error' in actor) return { ok: false, error: actor.error };

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const validated = validatePollInput(input);
  if (!validated.ok || !validated.value) {
    return { ok: false, error: validated.errors.join(' ') || 'ورودی نامعتبر است.' };
  }
  const value = validated.value;

  const rawId = input.id === undefined || input.id === null ? null : Number(input.id);
  if (rawId !== null && (!Number.isInteger(rawId) || rawId <= 0)) {
    return { ok: false, error: 'شناسهٔ رأی‌گیری نامعتبر است.' };
  }
  if (rawId === null && value.status === 'CLOSED') {
    return { ok: false, error: 'رأی‌گیری جدید نمی‌تواند بسته باشد؛ ابتدا منتشر و سپس ببندید.' };
  }

  const now = new Date();

  try {
    const savedId = await db.transaction(async tx => {
      let id = 0;

      if (rawId !== null) {
        const [existing] = await tx
          .select({ id: polls.id, status: polls.status, startsAt: polls.startsAt, endsAt: polls.endsAt })
          .from(polls)
          .where(and(eq(polls.id, rawId), eq(polls.universityId, uni.id)))
          .limit(1);
        if (!existing) throw new Error('NOT_FOUND');

        const votes = await countVotes(tx, existing.id);
        const status = normalizePollStatus(existing.status) ?? 'DRAFT';

        // صیانت از آرای موجود: گزینه‌ها فقط پیش از ثبتِ اولین رأی عوض می‌شوند.
        if (!canEditOptions(votes)) {
          throw new Error('OPTIONS_LOCKED');
        }
        // پنجرهٔ زمانیِ رأی‌گیریِ منتشرشده دست‌نخورده می‌ماند.
        const windowChanged =
          existing.startsAt.getTime() !== value.startsAt.getTime() ||
          existing.endsAt.getTime() !== value.endsAt.getTime();
        if (windowChanged && !canEditWindow({ status })) {
          throw new Error('WINDOW_LOCKED');
        }

        await tx
          .update(polls)
          .set({
            kind: value.kind,
            title: value.title,
            description: value.description,
            audience: value.audience,
            maxChoices: value.maxChoices,
            showResults: value.showResults,
            startsAt: value.startsAt,
            endsAt: value.endsAt,
            updatedAt: now,
          })
          .where(eq(polls.id, existing.id));

        // جایگزینیِ کاملِ گزینه‌ها (بدون رأی، پس cascade چیزی را پاک نمی‌کند)
        await tx.delete(poll_options).where(eq(poll_options.pollId, existing.id));
        if (value.options.length > 0) {
          await tx.insert(poll_options).values(
            value.options.map((title, i) => ({
              pollId: existing.id,
              universityId: uni.id,
              title,
              sortOrder: i,
              createdAt: now,
            })),
          );
        }
        id = existing.id;
      } else {
        const [inserted] = await tx
          .insert(polls)
          .values({
            universityId: uni.id,
            kind: value.kind,
            title: value.title,
            description: value.description,
            audience: value.audience,
            status: value.status,
            maxChoices: value.maxChoices,
            showResults: value.showResults,
            startsAt: value.startsAt,
            endsAt: value.endsAt,
            createdBy: actor.id,
            createdAt: now,
            updatedAt: now,
          })
          .returning({ id: polls.id });
        id = inserted?.id ?? 0;
        if (!id) throw new Error('INSERT_FAILED');
        await tx.insert(poll_options).values(
          value.options.map((title, i) => ({
            pollId: id,
            universityId: uni.id,
            title,
            sortOrder: i,
            createdAt: now,
          })),
        );
      }

      await writeAuditEntry(tx, {
        actorUserId: actor.id,
        action: rawId !== null ? 'POLL_UPDATE' : 'POLL_CREATE',
        entityType: 'poll',
        entityId: id,
        details: JSON.stringify({
          universityId: uni.id,
          kind: value.kind,
          audience: value.audience,
          showResults: value.showResults,
          startsAt: value.startsAt.toISOString(),
          endsAt: value.endsAt.toISOString(),
          optionCount: value.options.length,
          maxChoices: value.maxChoices,
        }),
      });
      return id;
    });

    revalidatePolls();
    return { ok: true, id: savedId };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : '';
    if (msg === 'NOT_FOUND') return { ok: false, error: 'رأی‌گیری یافت نشد یا متعلق به دانشگاه شما نیست.' };
    if (msg === 'OPTIONS_LOCKED') {
      return { ok: false, error: 'پس از ثبتِ اولین رأی، گزینه‌ها قفل می‌شوند و قابل ویرایش نیستند.' };
    }
    if (msg === 'WINDOW_LOCKED') {
      return { ok: false, error: 'بازهٔ زمانیِ رأی‌گیریِ منتشرشده فقط در پیش‌نویس قابل ویرایش است.' };
    }
    return { ok: false, error: 'ذخیرهٔ رأی‌گیری انجام نشد.' };
  }
}

/** گذار وضعیت (انتشار/بستن) — فقط از مسیر گذارهای مجازِ موتور قواعد */
export async function adminSetPollStatusAction(id: number, nextStatus: string): Promise<ActionResult> {
  const actor = await requireAdmin();
  if ('error' in actor) return { ok: false, error: actor.error };

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const pollId = Number(id);
  if (!Number.isInteger(pollId) || pollId <= 0) return { ok: false, error: 'شناسهٔ رأی‌گیری نامعتبر است.' };

  const from = normalizePollStatus(nextStatus);
  if (!from || from === 'DRAFT') return { ok: false, error: 'وضعیت مقصد نامعتبر است.' };

  try {
    await db.transaction(async tx => {
      const [existing] = await tx
        .select({ id: polls.id, status: polls.status, endsAt: polls.endsAt })
        .from(polls)
        .where(and(eq(polls.id, pollId), eq(polls.universityId, uni.id)))
        .limit(1);
      if (!existing) throw new Error('NOT_FOUND');

      const current = normalizePollStatus(existing.status) ?? 'DRAFT';
      if (!canTransition(current, from)) throw new Error('BAD_TRANSITION');

      if (from === 'OPEN') {
        const [opt] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(poll_options)
          .where(eq(poll_options.pollId, existing.id));
        if (Number(opt?.n ?? 0) < 2) throw new Error('NO_OPTIONS');
        if (existing.endsAt.getTime() < Date.now()) throw new Error('EXPIRED');
      }

      await tx.update(polls).set({ status: from, updatedAt: new Date() }).where(eq(polls.id, existing.id));
      await writeAuditEntry(tx, {
        actorUserId: actor.id,
        action: from === 'OPEN' ? 'POLL_OPEN' : 'POLL_CLOSE',
        entityType: 'poll',
        entityId: existing.id,
        details: JSON.stringify({ universityId: uni.id, from: current, to: from }),
      });
    });

    revalidatePolls();
    return { ok: true };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : '';
    if (msg === 'NOT_FOUND') return { ok: false, error: 'رأی‌گیری یافت نشد یا متعلق به دانشگاه شما نیست.' };
    if (msg === 'BAD_TRANSITION') return { ok: false, error: 'این تغییر وضعیت مجاز نیست.' };
    if (msg === 'NO_OPTIONS') return { ok: false, error: 'برای انتشار دست‌کم دو گزینه لازم است.' };
    if (msg === 'EXPIRED') return { ok: false, error: 'مهلت این رأی‌گیری گذشته است؛ ابتدا پنجرهٔ زمانی را ویرایش کنید.' };
    return { ok: false, error: 'تغییر وضعیت انجام نشد.' };
  }
}

/** حذف رأی‌گیری — فقط پیش‌نویسِ بدون رأی (گزینه‌ها و رأی‌ها با cascade پاک می‌شوند) */
export async function adminDeletePollAction(id: number): Promise<ActionResult> {
  const actor = await requireAdmin();
  if ('error' in actor) return { ok: false, error: actor.error };

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const pollId = Number(id);
  if (!Number.isInteger(pollId) || pollId <= 0) return { ok: false, error: 'شناسهٔ رأی‌گیری نامعتبر است.' };

  try {
    await db.transaction(async tx => {
      const [existing] = await tx
        .select({ id: polls.id, status: polls.status })
        .from(polls)
        .where(and(eq(polls.id, pollId), eq(polls.universityId, uni.id)))
        .limit(1);
      if (!existing) throw new Error('NOT_FOUND');

      const votes = await countVotes(tx, existing.id);
      if (!canDeletePoll({ status: existing.status }, votes)) throw new Error('NOT_DELETABLE');

      await tx.delete(polls).where(eq(polls.id, existing.id));
      await writeAuditEntry(tx, {
        actorUserId: actor.id,
        action: 'POLL_DELETE',
        entityType: 'poll',
        entityId: existing.id,
        details: JSON.stringify({ universityId: uni.id }),
      });
    });

    revalidatePolls();
    return { ok: true };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : '';
    if (msg === 'NOT_FOUND') return { ok: false, error: 'رأی‌گیری یافت نشد یا متعلق به دانشگاه شما نیست.' };
    if (msg === 'NOT_DELETABLE') {
      return { ok: false, error: 'فقط پیش‌نویسِ بدون رأی قابل حذف است؛ رأی‌گیریِ باز یا بسته را ببندید.' };
    }
    return { ok: false, error: 'حذف رأی‌گیری انجام نشد.' };
  }
}

export type PollResultsResult =
  | { ok: true; totalVotes: number; options: { id: number; title: string; votes: number; percent: number }[] }
  | { ok: false; error: string };

/** نتایج تجمیعیِ یک رأی‌گیری برای مدیر (بدون شناسهٔ رأی‌دهنده) */
export async function adminPollResultsAction(id: number): Promise<PollResultsResult> {
  const actor = await requireAdmin();
  if ('error' in actor) return { ok: false, error: actor.error };

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const pollId = Number(id);
  if (!Number.isInteger(pollId) || pollId <= 0) return { ok: false, error: 'شناسهٔ رأی‌گیری نامعتبر است.' };

  try {
    const ctx = await getVoteContext(pollId, actor.id);
    if (!ctx.poll || ctx.poll.universityId !== uni.id) {
      return { ok: false, error: 'رأی‌گیری یافت نشد یا متعلق به دانشگاه شما نیست.' };
    }
    const countRows = await db
      .select({ optionId: poll_votes.optionId, n: sql<number>`count(*)::int` })
      .from(poll_votes)
      .where(eq(poll_votes.pollId, pollId))
      .groupBy(poll_votes.optionId);
    const counts: Record<number, number> = {};
    for (const r of countRows) counts[r.optionId] = Number(r.n) || 0;
    const summary = summarizeVotes(ctx.options, counts);
    return { ok: true, totalVotes: summary.total, options: summary.options };
  } catch {
    return { ok: false, error: 'خواندن نتایج انجام نشد.' };
  }
}
