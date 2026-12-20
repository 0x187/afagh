import 'server-only';

import { and, asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { term_windows } from '@/db/schema';
import {
  evaluateTermWindowGate,
  validateTermWindowCandidate,
  type TermWindowAudience,
  type TermWindowKind,
  type TermWindowRow,
} from '@/lib/term-windows-core';

export type TermWindowRecord = typeof term_windows.$inferSelect;

type DbExec = {
  select: (...args: any[]) => any;
  insert?: (...args: any[]) => any;
  update?: (...args: any[]) => any;
};

function toRow(r: TermWindowRecord): TermWindowRow {
  return {
    id: r.id,
    kind: r.kind,
    audience: r.audience,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    allowAdminOverride: r.allowAdminOverride,
    isActive: r.isActive,
    title: r.title,
  };
}

export async function getWindows(args: {
  universityId: number;
  termId?: number;
  kind?: string;
  activeOnly?: boolean;
}, exec: DbExec = db as unknown as DbExec): Promise<TermWindowRecord[]> {
  const conds = [eq(term_windows.universityId, args.universityId)];
  if (args.termId != null) conds.push(eq(term_windows.termId, args.termId));
  if (args.kind) conds.push(eq(term_windows.kind, args.kind));
  if (args.activeOnly) conds.push(eq(term_windows.isActive, 1));

  return exec
    .select()
    .from(term_windows)
    .where(and(...conds))
    .orderBy(asc(term_windows.kind), asc(term_windows.startsAt), asc(term_windows.id));
}

export async function getWindowFor(args: {
  universityId: number;
  termId: number;
  kind: TermWindowKind | string;
  audience?: TermWindowAudience | string;
  activeOnly?: boolean;
}, exec: DbExec = db as unknown as DbExec): Promise<TermWindowRecord[]> {
  const rows = await getWindows(
    {
      universityId: args.universityId,
      termId: args.termId,
      kind: args.kind,
      activeOnly: args.activeOnly ?? true,
    },
    exec,
  );
  if (!args.audience) return rows;
  return rows.filter((r) => r.audience === args.audience || r.audience === 'ALL' || args.audience === 'ALL');
}

/**
 * گیت پنجرهٔ تقویم. بدون ردیف فعال مطابق => باز (رفتار پیشین).
 * اگر بسته باشد و actorIsAdmin و پنجره allowAdminOverride داشته باشد، عبور می‌دهد.
 */
export async function assertWindowOpen(args: {
  universityId: number | null | undefined;
  termId: number | null | undefined;
  kind: TermWindowKind | string;
  audience: TermWindowAudience | 'STUDENT' | 'STAFF' | 'ALL';
  now?: Date;
  actorIsAdmin?: boolean;
}, exec: DbExec = db as unknown as DbExec): Promise<{ ok: true; reason: string; message: string } | { ok: false; reason: string; message: string; error: string }> {
  // بدون scope معتبر: fail-closed نبودن برای رفتار پیشین منطقی نیست؛ اما برای امنیت بهتر deny.
  // با این حال قاعدهٔ مشخص‌شده فقط NO_WINDOW را باز می‌داند. اگر scope نامشخص باشد، پنجره‌ای هم پیدا نمی‌شود.
  if (args.universityId == null || args.termId == null) {
    return { ok: true, reason: 'NO_WINDOW', message: 'پنجره‌ای برای این بازه تعریف نشده است؛ دسترسی مطابق رفتار پیشین باز است.' };
  }

  const rows = await getWindowFor(
    {
      universityId: args.universityId,
      termId: args.termId,
      kind: args.kind,
      activeOnly: true,
    },
    exec,
  );

  const result = evaluateTermWindowGate({
    windows: rows.map(toRow),
    kind: args.kind,
    audience: args.audience,
    now: args.now,
  });

  if (result.open) {
    return { ok: true, reason: result.reason, message: result.message };
  }

  // لایهٔ برنامه: ادمین فقط وقتی override مجاز است می‌تواند رد کند.
  if (args.actorIsAdmin && result.allowAdminOverride) {
    return {
      ok: true,
      reason: 'ADMIN_OVERRIDE',
      message: `عبور ادمین با مجوز override (پنجرهٔ «${args.kind}» خارج از بازه بود).`,
    };
  }

  return { ok: false, reason: result.reason, message: result.message, error: result.message };
}

export async function validateWindowForSave(args: {
  universityId: number;
  termId: number;
  kind: string;
  audience: string;
  startsAt: Date | string;
  endsAt: Date | string;
  ignoreId?: number;
}, exec: DbExec = db as unknown as DbExec): Promise<{ ok: true } | { ok: false; error: string }> {
  const candidate: TermWindowRow = {
    kind: args.kind,
    audience: args.audience,
    startsAt: args.startsAt,
    endsAt: args.endsAt,
    isActive: 1,
  };

  // فقط پنجره‌های همان دانشگاه/ترم/kind را برای بررسی تداخل می‌آوریم.
  const existing = await getWindows(
    { universityId: args.universityId, termId: args.termId, kind: args.kind, activeOnly: true },
    exec,
  );

  return validateTermWindowCandidate({
    existing: existing.map(toRow),
    candidate,
    ignoreId: args.ignoreId,
  });
}
