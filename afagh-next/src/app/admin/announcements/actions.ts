'use server';

import { revalidatePath } from 'next/cache';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { announcements } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { validateAnnouncementInput, type AnnouncementInput } from '@/lib/announcements-core';
import { writeAuditEntry } from '@/lib/audit-writer';

export type AnnouncementSaveResult =
  | { ok: true; id: number }
  | { ok: false; error: string };

/** ذخیره (ایجاد/ویرایش) اعلان زمان‌بندی‌شده — فقط ADMIN و محدود به دانشگاه فعال */
export async function adminSaveAnnouncementAction(
  input: AnnouncementInput & { id?: number }
): Promise<AnnouncementSaveResult> {
  let actor: { id: number };
  try {
    actor = await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: 'فقط مدیر سیستم (ADMIN) اجازه این عملیات را دارد.' };
  }

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const validated = validateAnnouncementInput(input);
  if (!validated.ok || !validated.value) {
    return { ok: false, error: validated.errors.join(' ') || 'ورودی نامعتبر است.' };
  }

  const rawId = input.id === undefined || input.id === null ? null : Number(input.id);
  if (rawId !== null && (!Number.isInteger(rawId) || rawId <= 0)) {
    return { ok: false, error: 'شناسه اعلان نامعتبر است.' };
  }

  const now = new Date();
  const values = {
    universityId: uni.id,
    title: validated.value.title,
    body: validated.value.body,
    audience: validated.value.audience,
    startsAt: validated.value.startsAt,
    endsAt: validated.value.endsAt,
    isActive: validated.value.isActive,
    updatedAt: now,
  };

  try {
    const savedId = await db.transaction(async tx => {
      let id = 0;
      if (rawId !== null) {
        const [existing] = await tx
          .select({ id: announcements.id })
          .from(announcements)
          .where(and(eq(announcements.id, rawId), eq(announcements.universityId, uni.id)))
          .limit(1);
        if (!existing) throw new Error('NOT_FOUND');
        await tx.update(announcements).set(values).where(eq(announcements.id, existing.id));
        id = existing.id;
      } else {
        const [inserted] = await tx
          .insert(announcements)
          .values({ ...values, createdBy: actor.id, createdAt: now })
          .returning({ id: announcements.id });
        id = inserted?.id ?? 0;
      }
      await writeAuditEntry(tx, {
        actorUserId: actor.id,
        action: rawId !== null ? 'ANNOUNCEMENT_UPDATE' : 'ANNOUNCEMENT_CREATE',
        entityType: 'announcement',
        entityId: id,
        details: JSON.stringify({
          universityId: uni.id,
          audience: values.audience,
          startsAt: values.startsAt.toISOString(),
          endsAt: values.endsAt.toISOString(),
          isActive: values.isActive,
        }),
      });
      return id;
    });

    revalidatePath('/admin/announcements');
    revalidatePath('/student');
    revalidatePath('/professor');
    return { ok: true, id: savedId };
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NOT_FOUND') {
      return { ok: false, error: 'اعلان یافت نشد یا متعلق به دانشگاه شما نیست.' };
    }
    return { ok: false, error: 'ذخیرهٔ اعلان انجام نشد.' };
  }
}

/** حذف اعلان — فقط ADMIN و محدود به دانشگاه فعال */
export async function adminDeleteAnnouncementAction(id: number): Promise<{ ok: boolean; error?: string }> {
  let actor: { id: number };
  try {
    actor = await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: 'فقط مدیر سیستم (ADMIN) اجازه این عملیات را دارد.' };
  }
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const announcementId = Number(id);
  if (!Number.isInteger(announcementId) || announcementId <= 0) {
    return { ok: false, error: 'شناسه اعلان نامعتبر است.' };
  }

  try {
    await db.transaction(async tx => {
      const [existing] = await tx
        .select({ id: announcements.id, title: announcements.title })
        .from(announcements)
        .where(and(eq(announcements.id, announcementId), eq(announcements.universityId, uni.id)))
        .limit(1);
      if (!existing) throw new Error('NOT_FOUND');
      await tx.delete(announcements).where(eq(announcements.id, existing.id));
      await writeAuditEntry(tx, {
        actorUserId: actor.id,
        action: 'ANNOUNCEMENT_DELETE',
        entityType: 'announcement',
        entityId: existing.id,
        details: JSON.stringify({ universityId: uni.id }),
      });
    });
    revalidatePath('/admin/announcements');
    revalidatePath('/student');
    revalidatePath('/professor');
    return { ok: true };
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NOT_FOUND') {
      return { ok: false, error: 'اعلان یافت نشد یا متعلق به دانشگاه شما نیست.' };
    }
    return { ok: false, error: 'حذف اعلان انجام نشد.' };
  }
}
