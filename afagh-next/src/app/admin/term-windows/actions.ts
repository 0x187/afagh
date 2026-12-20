'use server';

import { revalidatePath } from 'next/cache';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { term_windows } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { isValidTermWindowAudience, isValidTermWindowKind } from '@/lib/term-windows-core';
import { validateWindowForSave } from '@/lib/term-windows';

const PATH = '/admin/term-windows';
const ROLES = ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'] as const;

type SaveInput = {
  id?: number;
  termId: number;
  kind: string;
  title: string;
  audience: string;
  startsAt: string;
  endsAt: string;
  allowAdminOverride: boolean;
  isActive: boolean;
};

function parseDate(raw: string): Date | null {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function saveTermWindowAction(input: SaveInput): Promise<{ ok: boolean; error?: string }> {
  await requireRole([...ROLES]);
  const uni = await getCurrentUniversity().catch(() => null);
  const universityId = uni?.id ?? null;
  if (!universityId) return { ok: false, error: 'دانشگاه فعال شناسایی نشد.' };

  const termId = Number(input.termId);
  if (!Number.isFinite(termId) || termId <= 0) return { ok: false, error: 'ترم نامعتبر است.' };

  const kind = String(input.kind || '').trim();
  const audience = String(input.audience || '').trim();
  const title = String(input.title || '').trim();
  if (!isValidTermWindowKind(kind)) return { ok: false, error: 'نوع پنجره نامعتبر است.' };
  if (!isValidTermWindowAudience(audience)) return { ok: false, error: 'مخاطب پنجره نامعتبر است.' };
  if (!title) return { ok: false, error: 'عنوان پنجره الزامی است.' };
  if (title.length > 150) return { ok: false, error: 'عنوان پنجره خیلی طولانی است.' };

  const startsAt = parseDate(input.startsAt);
  const endsAt = parseDate(input.endsAt);
  if (!startsAt || !endsAt) return { ok: false, error: 'تاریخ شروع یا پایان نامعتبر است.' };

  // تداخل فقط برای ردیف‌های فعال بررسی می‌شود.
  if (input.isActive) {
    const v = await validateWindowForSave({
      universityId,
      termId,
      kind,
      audience,
      startsAt,
      endsAt,
      ignoreId: input.id,
    });
    if (!v.ok) return v;
  } else {
    // حتی برای غیرفعال هم بازه باید معتبر باشد
    if (startsAt.getTime() >= endsAt.getTime()) {
      return { ok: false, error: 'زمان شروع باید قبل از زمان پایان باشد.' };
    }
  }

  const values = {
    universityId,
    termId,
    kind,
    title,
    audience,
    startsAt,
    endsAt,
    allowAdminOverride: input.allowAdminOverride ? 1 : 0,
    isActive: input.isActive ? 1 : 0,
    updatedAt: new Date(),
  };

  if (input.id) {
    const [existing] = await db
      .select({ id: term_windows.id })
      .from(term_windows)
      .where(and(eq(term_windows.id, input.id), eq(term_windows.universityId, universityId)))
      .limit(1);
    if (!existing) return { ok: false, error: 'پنجره پیدا نشد.' };
    await db.update(term_windows).set(values).where(eq(term_windows.id, input.id));
  } else {
    await db.insert(term_windows).values(values);
  }

  revalidatePath(PATH);
  return { ok: true };
}

export async function toggleTermWindowAction(input: { id: number; isActive: boolean }): Promise<{ ok: boolean; error?: string }> {
  await requireRole([...ROLES]);
  const uni = await getCurrentUniversity().catch(() => null);
  const universityId = uni?.id ?? null;
  if (!universityId) return { ok: false, error: 'دانشگاه فعال شناسایی نشد.' };

  const [existing] = await db
    .select()
    .from(term_windows)
    .where(and(eq(term_windows.id, input.id), eq(term_windows.universityId, universityId)))
    .limit(1);
  if (!existing) return { ok: false, error: 'پنجره پیدا نشد.' };

  // اگر قرار است فعال شود، تداخل را چک کن.
  if (input.isActive) {
    const v = await validateWindowForSave({
      universityId,
      termId: existing.termId,
      kind: existing.kind,
      audience: existing.audience,
      startsAt: existing.startsAt,
      endsAt: existing.endsAt,
      ignoreId: existing.id,
    });
    if (!v.ok) return v;
  }

  await db
    .update(term_windows)
    .set({ isActive: input.isActive ? 1 : 0, updatedAt: new Date() })
    .where(eq(term_windows.id, existing.id));

  revalidatePath(PATH);
  return { ok: true };
}
