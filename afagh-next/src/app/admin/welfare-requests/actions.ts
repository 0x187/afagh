'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { decideWelfareRequest } from '@/lib/welfare-server';

const ALLOWED_ROLES = ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'] as const;

export async function decideWelfareRequestAction(formData: FormData) {
  const user = await requireRole([...ALLOWED_ROLES]);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || uni.id <= 0) redirect(`/admin/welfare-requests?err=${encodeURIComponent('دانشگاه فعال نامشخص است.')}`);

  const id = Number(formData.get('id') ?? 0);
  const nextStatus = String(formData.get('nextStatus') ?? '');
  const decisionComment = String(formData.get('decisionComment') ?? '');
  const returnTo = String(formData.get('returnTo') ?? '/admin/welfare-requests');

  if (!Number.isFinite(id) || id <= 0) {
    redirect(`/admin/welfare-requests?err=${encodeURIComponent('شناسه درخواست نامعتبر است.')}`);
  }

  const res = await decideWelfareRequest({
    id,
    universityId: uni.id,
    handlerUserId: user.id,
    nextStatus,
    decisionComment,
  });

  const base = returnTo.startsWith('/admin/welfare-requests') ? returnTo : '/admin/welfare-requests';
  const sep = base.includes('?') ? '&' : '?';
  if (!res.ok) {
    redirect(`${base}${sep}err=${encodeURIComponent(res.error)}`);
  }

  revalidatePath('/admin/welfare-requests');
  revalidatePath('/student/welfare');
  redirect(`${base}${sep}ok=1`);
}
