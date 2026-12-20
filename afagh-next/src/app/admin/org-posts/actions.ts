'use server';

import { revalidatePath } from 'next/cache';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { org_post_assignments, org_posts, users } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import {
  assignmentsToDeactivateOnNew,
  validateAssignmentInput,
  validateOrgPostInput,
  type AssignmentInput,
  type OrgPostInput,
} from '@/lib/org-posts-core';

export type ActionResult<T = undefined> =
  | { ok: true; data?: T; message?: string }
  | { ok: false; error: string };

async function guardOrgPostsAdmin() {
  let actor: { id: number };
  try {
    actor = await requireRole(['ADMIN', 'EDU_EXPERT']);
  } catch {
    return { ok: false as const, error: 'دسترسی مجاز نیست.' };
  }
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || !uni.id) return { ok: false as const, error: 'دانشگاه فعال نامعتبر است.' };
  return { ok: true as const, actor, uni };
}

export async function saveOrgPostAction(
  input: OrgPostInput & { id?: number },
): Promise<ActionResult<{ id: number }>> {
  const g = await guardOrgPostsAdmin();
  if (!g.ok) return g;

  const validated = validateOrgPostInput(input);
  if (!validated.ok || !validated.value) {
    return { ok: false, error: validated.errors.join(' ') || 'ورودی نامعتبر است.' };
  }

  const rawId =
    input.id === undefined || input.id === null || (input.id as unknown) === ''
      ? null
      : Number(input.id);
  if (rawId !== null && (!Number.isInteger(rawId) || rawId <= 0)) {
    return { ok: false, error: 'شناسهٔ پست نامعتبر است.' };
  }

  const now = new Date();
  const values = {
    universityId: g.uni.id,
    code: validated.value.code,
    title: validated.value.title,
    description: validated.value.description || null,
    isActive: validated.value.isActive,
    updatedAt: now,
  };

  try {
    const id = await db.transaction(async (tx) => {
      if (rawId !== null) {
        const [existing] = await tx
          .select({ id: org_posts.id })
          .from(org_posts)
          .where(and(eq(org_posts.id, rawId), eq(org_posts.universityId, g.uni.id)))
          .limit(1);
        if (!existing) throw new Error('NOT_FOUND');

        const [dup] = await tx
          .select({ id: org_posts.id })
          .from(org_posts)
          .where(
            and(
              eq(org_posts.universityId, g.uni.id),
              eq(org_posts.code, values.code),
              sql`${org_posts.id} <> ${existing.id}`,
            ),
          )
          .limit(1);
        if (dup) throw new Error('DUP_CODE');

        await tx.update(org_posts).set(values).where(eq(org_posts.id, existing.id));
        return existing.id;
      }

      const [dup] = await tx
        .select({ id: org_posts.id })
        .from(org_posts)
        .where(and(eq(org_posts.universityId, g.uni.id), eq(org_posts.code, values.code)))
        .limit(1);
      if (dup) throw new Error('DUP_CODE');

      const [inserted] = await tx
        .insert(org_posts)
        .values({ ...values, createdAt: now })
        .returning({ id: org_posts.id });
      return inserted?.id ?? 0;
    });

    revalidatePath('/admin/org-posts');
    return { ok: true, data: { id }, message: rawId ? 'پست ویرایش شد.' : 'پست ایجاد شد.' };
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NOT_FOUND') return { ok: false, error: 'پست یافت نشد.' };
    if (e instanceof Error && e.message === 'DUP_CODE') return { ok: false, error: 'کد پست در این دانشگاه تکراری است.' };
    return { ok: false, error: 'ذخیرهٔ پست انجام نشد.' };
  }
}

export async function deleteOrgPostAction(id: number): Promise<ActionResult> {
  const g = await guardOrgPostsAdmin();
  if (!g.ok) return g;
  const postId = Number(id);
  if (!Number.isInteger(postId) || postId <= 0) return { ok: false, error: 'شناسهٔ پست نامعتبر است.' };

  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: org_posts.id })
        .from(org_posts)
        .where(and(eq(org_posts.id, postId), eq(org_posts.universityId, g.uni.id)))
        .limit(1);
      if (!existing) throw new Error('NOT_FOUND');
      await tx.delete(org_posts).where(eq(org_posts.id, existing.id));
    });
    revalidatePath('/admin/org-posts');
    return { ok: true, message: 'پست حذف شد.' };
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NOT_FOUND') return { ok: false, error: 'پست یافت نشد.' };
    return { ok: false, error: 'حذف پست انجام نشد.' };
  }
}

export async function createOrgPostAssignmentAction(
  input: AssignmentInput,
): Promise<ActionResult<{ id: number; deactivated: number }>> {
  const g = await guardOrgPostsAdmin();
  if (!g.ok) return g;

  const validated = validateAssignmentInput(input);
  if (!validated.ok || !validated.value) {
    return { ok: false, error: validated.errors.join(' ') || 'ورودی تخصیص نامعتبر است.' };
  }
  const v = validated.value;

  try {
    const result = await db.transaction(async (tx) => {
      const [post] = await tx
        .select({ id: org_posts.id, isActive: org_posts.isActive })
        .from(org_posts)
        .where(and(eq(org_posts.id, v.postId), eq(org_posts.universityId, g.uni.id)))
        .limit(1);
      if (!post) throw new Error('POST_NOT_FOUND');

      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, v.userId), eq(users.universityId, g.uni.id)))
        .limit(1);
      if (!user) throw new Error('USER_NOT_FOUND');

      const existing = await tx
        .select({
          id: org_post_assignments.id,
          userId: org_post_assignments.userId,
          postId: org_post_assignments.postId,
          universityId: org_post_assignments.universityId,
          startsAt: org_post_assignments.startsAt,
          endsAt: org_post_assignments.endsAt,
          isActive: org_post_assignments.isActive,
        })
        .from(org_post_assignments)
        .where(
          and(
            eq(org_post_assignments.userId, v.userId),
            eq(org_post_assignments.universityId, g.uni.id),
          ),
        );

      const toDeactivate = assignmentsToDeactivateOnNew(existing, {
        userId: v.userId,
        universityId: g.uni.id,
        startsAt: v.startsAt,
        endsAt: v.endsAt,
      });

      if (toDeactivate.length > 0) {
        await tx
          .update(org_post_assignments)
          .set({ isActive: 0 })
          .where(
            and(
              eq(org_post_assignments.universityId, g.uni.id),
              sql`${org_post_assignments.id} in (${sql.join(toDeactivate.map((x) => sql`${x}`), sql`, `)})`,
            ),
          );
      }

      const [inserted] = await tx
        .insert(org_post_assignments)
        .values({
          userId: v.userId,
          postId: v.postId,
          universityId: g.uni.id,
          startsAt: v.startsAt,
          endsAt: v.endsAt,
          isActive: v.isActive,
          createdAt: new Date(),
        })
        .returning({ id: org_post_assignments.id });

      return { id: inserted?.id ?? 0, deactivated: toDeactivate.length };
    });

    revalidatePath('/admin/org-posts');
    return {
      ok: true,
      data: result,
      message:
        result.deactivated > 0
          ? `تخصیص ثبت شد و ${result.deactivated} تخصیص قبلی غیرفعال شد.`
          : 'تخصیص ثبت شد.',
    };
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'POST_NOT_FOUND') return { ok: false, error: 'پست انتخاب‌شده یافت نشد.' };
    if (e instanceof Error && e.message === 'USER_NOT_FOUND') return { ok: false, error: 'کاربر انتخاب‌شده در این دانشگاه یافت نشد.' };
    return { ok: false, error: 'ثبت تخصیص انجام نشد.' };
  }
}

export async function deactivateOrgPostAssignmentAction(id: number): Promise<ActionResult> {
  const g = await guardOrgPostsAdmin();
  if (!g.ok) return g;
  const assignmentId = Number(id);
  if (!Number.isInteger(assignmentId) || assignmentId <= 0) return { ok: false, error: 'شناسهٔ تخصیص نامعتبر است.' };

  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: org_post_assignments.id })
        .from(org_post_assignments)
        .where(and(eq(org_post_assignments.id, assignmentId), eq(org_post_assignments.universityId, g.uni.id)))
        .limit(1);
      if (!existing) throw new Error('NOT_FOUND');
      await tx.update(org_post_assignments).set({ isActive: 0 }).where(eq(org_post_assignments.id, existing.id));
    });
    revalidatePath('/admin/org-posts');
    return { ok: true, message: 'تخصیص غیرفعال شد.' };
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NOT_FOUND') return { ok: false, error: 'تخصیص یافت نشد.' };
    return { ok: false, error: 'غیرفعال‌سازی تخصیص انجام نشد.' };
  }
}

export type UserSearchItem = { id: number; name: string };

export async function searchOrgPostUsersAction(query: string): Promise<ActionResult<UserSearchItem[]>> {
  const g = await guardOrgPostsAdmin();
  if (!g.ok) return g;
  const q = String(query ?? '').trim();
  if (q.length < 2) return { ok: true, data: [] };

  const pattern = `%${q}%`;
  const rows = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
    })
    .from(users)
    .where(
      and(
        eq(users.universityId, g.uni.id),
        eq(users.isActive, 1),
        or(
          ilike(users.firstName, pattern),
          ilike(users.lastName, pattern),
          ilike(sql`concat(${users.firstName}, ' ', ${users.lastName})`, pattern),
        ),
      ),
    )
    .orderBy(desc(users.id))
    .limit(20);

  return {
    ok: true,
    data: rows.map((r) => ({
      id: r.id,
      name: `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim() || `کاربر ${r.id}`,
    })),
  };
}
