import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { polls, poll_options, poll_votes } from '@/db/schema';
import {
  canDeletePoll,
  canEditOptions,
  canEditWindow,
  canViewResults,
  evaluateVote,
  isAudienceEligible,
  normalizePollAudience,
  normalizePollKind,
  normalizePollStatus,
  normalizeResultsVisibility,
  pollPhase,
  summarizeVotes,
  type PollAudience,
  type PollKind,
  type PollStatus,
  type ResultsVisibility,
} from '@/lib/polls-core';

/**
 * لایهٔ خواندنِ «نظرسنجی عمومی/انتخابات» (P3-02).
 *
 * قرارداد ناشناسی: خروجیِ این ماژول هرگز شاملِ شناسهٔ رأی‌دهنده نمی‌شود؛
 * رأی‌ها فقط تجمیعی شمرده می‌شوند. تنها استثنا `myVoteOptionIds` است که
 * متعلق به خودِ بیننده است و فقط برای نشان‌دادن «رأی شما ثبت شد» به کار می‌رود.
 *
 * خواندنِ رأی‌گیری/گزینه از استخر مالک انجام می‌شود (همان الگوی اعلان‌ها)؛
 * نوشتنِ رأی در اکشن مربوطه با `withUserRls` می‌رود تا سیاستِ RLSِ جدول
 * `poll_votes` (فقط-ردیف-خودِ-کاربر) اعمال شود.
 */

export type PollOptionDto = { id: number; title: string; votes: number; percent: number };

export type PollDto = {
  id: number;
  kind: PollKind;
  title: string;
  description: string;
  audience: PollAudience;
  status: PollStatus;
  /** فازِ نمایشی: پیش‌نویس/زمان‌بندی‌شده/باز/پایان‌یافته/بسته */
  phase: PollStatus | 'SCHEDULED' | 'ENDED';
  maxChoices: number;
  showResults: ResultsVisibility;
  startsAt: string | null;
  endsAt: string | null;
  options: PollOptionDto[];
  totalVotes: number;
  /** آیا نتایج تجمیعی برای این بیننده قابل نمایش است؟ */
  resultsVisible: boolean;
  /** رأیِ خودِ بیننده (خالی اگر رأی نداده یا بیننده مدیر باشد) */
  myVoteOptionIds: number[];
  /** آیا بیننده همین حالا می‌تواند رأی دهد؟ */
  canVote: boolean;
  /** دلیل فارسیِ عدم امکان رأی (خالی وقتی مجاز است یا بیننده مدیر است) */
  voteDenial: string | null;
  /** گزینه‌ها فقط پیش از ثبتِ اولین رأی قابل ویرایش‌اند */
  editableOptions: boolean;
  /** پنجرهٔ زمانی فقط در پیش‌نویس قابل ویرایش است */
  editableWindow: boolean;
  /** حذف فقط برای پیش‌نویسِ بدون رأی */
  deletable: boolean;
};

type PollRow = typeof polls.$inferSelect;

type Viewer = { userId: number; roles: string[] };

function toIso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * ساختِ DTOها از سطرهای رأی‌گیری + گزینه‌ها + شمارش‌ها (سه کوئری، نه N+1).
 * `viewer === null` یعنی بیننده مدیر است: نتایج همیشه دیده می‌شود و رأیِ شخصی ندارد.
 */
async function hydrate(rows: PollRow[], now: Date, viewer: Viewer | null): Promise<PollDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map(r => r.id);

  const optRows = await db
    .select()
    .from(poll_options)
    .where(inArray(poll_options.pollId, ids))
    .orderBy(asc(poll_options.sortOrder), asc(poll_options.id));

  const countRows = viewer === null || rows.some(r => canViewResults(r, now))
    ? await db
        .select({
          pollId: poll_votes.pollId,
          optionId: poll_votes.optionId,
          n: sql<number>`count(*)::int`,
        })
        .from(poll_votes)
        .where(inArray(poll_votes.pollId, ids))
        .groupBy(poll_votes.pollId, poll_votes.optionId)
    : [];

  const myRows = viewer
    ? await db
        .select({ pollId: poll_votes.pollId, optionId: poll_votes.optionId })
        .from(poll_votes)
        .where(and(inArray(poll_votes.pollId, ids), eq(poll_votes.userId, viewer.userId)))
    : [];

  const byPollOptions = new Map<number, { id: number; title: string }[]>();
  for (const o of optRows) {
    const list = byPollOptions.get(o.pollId) ?? [];
    list.push({ id: o.id, title: o.title });
    byPollOptions.set(o.pollId, list);
  }

  const counts = new Map<number, Record<number, number>>();
  for (const c of countRows) {
    const m = counts.get(c.pollId) ?? {};
    m[c.optionId] = Number(c.n) || 0;
    counts.set(c.pollId, m);
  }

  const myVotes = new Map<number, number[]>();
  for (const v of myRows) {
    const list = myVotes.get(v.pollId) ?? [];
    list.push(v.optionId);
    myVotes.set(v.pollId, list);
  }

  return rows.map(row => {
    const options = byPollOptions.get(row.id) ?? [];
    const optionIds = options.map(o => o.id);
    const resultsVisible = viewer === null || canViewResults(row, now);
    const summary = summarizeVotes(options, counts.get(row.id) ?? {});
    const myVote = myVotes.get(row.id) ?? [];
    const castCount = myVote.length;

    // دروازهٔ رأی: همان موتور قواعد، با یک گزینهٔ معتبر به‌مثابهٔ «کاوش» تا
    // پیامِ فارسیِ دلیلِ عدمِ امکان رأی (هنوز باز نشده/پایان یافته/…) یکسان باشد.
    let canVote = false;
    let voteDenial: string | null = null;
    if (!viewer) {
      voteDenial = null;
    } else if (optionIds.length === 0) {
      voteDenial = 'گزینه‌ای برای این رأی‌گیری ثبت نشده است.';
    } else {
      const probe = evaluateVote({
        poll: row,
        roles: viewer.roles,
        now,
        optionIds: [optionIds[0]],
        knownOptionIds: optionIds,
        castCount,
      });
      canVote = probe.ok;
      voteDenial = probe.ok ? null : probe.message;
    }

    return {
      id: row.id,
      kind: normalizePollKind(row.kind) ?? 'POLL',
      title: row.title ?? '',
      description: row.description ?? '',
      audience: normalizePollAudience(row.audience) ?? 'STUDENT',
      status: normalizePollStatus(row.status) ?? 'DRAFT',
      phase: pollPhase(row, now),
      maxChoices: Number(row.maxChoices ?? 1) || 1,
      showResults: normalizeResultsVisibility(row.showResults) ?? 'AFTER_CLOSE',
      startsAt: toIso(row.startsAt),
      endsAt: toIso(row.endsAt),
      options: resultsVisible
        ? summary.options
        : options.map(o => ({ id: o.id, title: o.title, votes: 0, percent: 0 })),
      totalVotes: resultsVisible ? summary.total : 0,
      resultsVisible,
      myVoteOptionIds: myVote,
      canVote,
      voteDenial,
      editableOptions: canEditOptions(castCount),
      editableWindow: canEditWindow(row),
      deletable: canDeletePoll(row, castCount),
    };
  });
}

/** فهرست همهٔ رأی‌گیری‌های دانشگاه برای پنل مدیر (با نتایج کامل). */
export async function listPollsForUniversity(universityId: number, now: Date = new Date()): Promise<PollDto[]> {
  const rows = await db
    .select()
    .from(polls)
    .where(eq(polls.universityId, universityId))
    .orderBy(desc(polls.startsAt), desc(polls.id));
  return hydrate(rows, now, null);
}

/**
 * فهرست رأی‌گیری‌های قابلِ نمایش برای یک کاربرِ ورودکرده:
 * دانشگاهِ خودش، غیرِپیش‌نویس و مطابق با مخاطبِ تعیین‌شده.
 */
export async function listPollsForViewer(params: {
  userId: number;
  universityId: number | null;
  roles: string[];
  now?: Date;
}): Promise<PollDto[]> {
  const now = params.now ?? new Date();
  if (!params.universityId) return [];
  const rows = await db
    .select()
    .from(polls)
    .where(
      and(
        eq(polls.universityId, params.universityId),
        ne(polls.status, 'DRAFT'),
      ),
    )
    .orderBy(desc(polls.startsAt), desc(polls.id));
  const eligible = rows.filter(r => isAudienceEligible(normalizePollAudience(r.audience) ?? 'STUDENT', params.roles));
  return hydrate(eligible, now, { userId: params.userId, roles: params.roles });
}

/** زمینهٔ ثبتِ رأی: رأی‌گیری + گزینه‌ها + تعداد رأیِ خودِ کاربر (برای گارد سرور). */
export async function getVoteContext(
  pollId: number,
  userId: number,
): Promise<{ poll: PollRow | null; options: { id: number; title: string }[]; castCount: number }> {
  const [poll] = await db.select().from(polls).where(eq(polls.id, pollId)).limit(1);
  if (!poll) return { poll: null, options: [], castCount: 0 };
  const optRows = await db
    .select({ id: poll_options.id, title: poll_options.title })
    .from(poll_options)
    .where(eq(poll_options.pollId, poll.id))
    .orderBy(asc(poll_options.sortOrder), asc(poll_options.id));
  const [mine] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(poll_votes)
    .where(and(eq(poll_votes.pollId, poll.id), eq(poll_votes.userId, userId)));
  return { poll, options: optRows, castCount: Number(mine?.n ?? 0) || 0 };
}
