'use server';

import { actionFail } from '@/lib/error-engine';
import { revalidatePath } from 'next/cache';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { createResearchArea, deactivateResearchArea, updateResearchArea } from '@/lib/thesis/research-areas';

const PATH = '/professor/thesis-research-areas';
const fail = (e: unknown) => actionFail(e, { message: 'خطای نامشخص' });

async function ctx() {
  const user = await requireRole(['PROFESSOR', 'DEP_HEAD']);
  const me = await getStaffByUser(user.id);
  if (!me) throw new Error('پروندهٔ هیئت علمی یافت نشد.');
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || !isRealUniversityId(uni.id)) throw new Error('دانشگاه فعال نامشخص است.');
  return { user, me, uni };
}

function validate(title?: string, description?: string | null) {
  if (title !== undefined) {
    const t = title.trim();
    if (t.length < 3 || t.length > 200) return 'عنوان حوزه باید بین ۳ تا ۲۰۰ نویسه باشد.';
  }
  if (description && description.length > 2000) return 'توضیحات حداکثر ۲۰۰۰ نویسه است.';
  return null;
}

export async function createAreaAction(input: { quotaId: number; title: string; description?: string; keywords?: string; sortOrder?: number }) {
  try {
    const err = validate(input.title, input.description);
    if (err) return { ok: false as const, error: err };
    const { me, uni } = await ctx();
    const res = await createResearchArea({ universityId: uni.id, supervisorStaffId: me.id, ...input });
    if (res.ok) revalidatePath(PATH);
    return res;
  } catch (e) { return fail(e); }
}

export async function updateAreaAction(input: { id: number; title?: string; description?: string | null; keywords?: string | null; isActive?: boolean; sortOrder?: number | null }) {
  try {
    const err = validate(input.title, input.description ?? undefined);
    if (err) return { ok: false as const, error: err };
    const { me, uni } = await ctx();
    const res = await updateResearchArea({ universityId: uni.id, supervisorStaffId: me.id, ...input });
    if (res.ok) revalidatePath(PATH);
    return res;
  } catch (e) { return fail(e); }
}

export async function deactivateAreaAction(input: { id: number }) {
  try {
    const { me, uni } = await ctx();
    const res = await deactivateResearchArea({ universityId: uni.id, supervisorStaffId: me.id, id: input.id });
    if (res.ok) revalidatePath(PATH);
    return res;
  } catch (e) { return fail(e); }
}
