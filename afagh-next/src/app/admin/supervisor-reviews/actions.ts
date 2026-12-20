'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { SUPERVISOR_REVIEW_PANEL_ROLES, normalizeSupervisorReviewStatus } from '@/lib/supervisor-review-core';
import { submitReview, updateReviewStatus } from '@/lib/supervisor-review-server';

function ensurePanelAccess(user: { roles: string[]; id: number; universityId: number | null } | null) {
  if (!user) redirect('/login');
  const ok = user.roles.some((r) => (SUPERVISOR_REVIEW_PANEL_ROLES as readonly string[]).includes(r));
  if (!ok) redirect('/login');
  return user;
}

export async function submitSupervisorReviewAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  const u = ensurePanelAccess(user);
  const enrollmentId = Number(formData.get('enrollmentId') ?? 0);
  const status = normalizeSupervisorReviewStatus(formData.get('status')) ?? 'SUBMITTED';
  const comment = String(formData.get('comment') ?? '');

  const res = await submitReview(
    { userId: u.id, universityId: u.universityId ?? null, roles: u.roles },
    { enrollmentId, status, comment },
  );

  const msg = res.ok ? 'بازبینی ثبت شد.' : res.error;
  revalidatePath('/admin/supervisor-reviews');
  redirect(`/admin/supervisor-reviews?msg=${encodeURIComponent(msg)}`);
}

export async function updateSupervisorReviewStatusAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  const u = ensurePanelAccess(user);
  const enrollmentId = Number(formData.get('enrollmentId') ?? 0);
  const status = normalizeSupervisorReviewStatus(formData.get('status'));
  const comment = String(formData.get('comment') ?? '');

  if (!status) {
    redirect(`/admin/supervisor-reviews?msg=${encodeURIComponent('وضعیت نامعتبر است.')}`);
  }

  const res = await updateReviewStatus(
    { userId: u.id, universityId: u.universityId ?? null, roles: u.roles },
    { enrollmentId, status, comment },
  );

  const msg = res.ok ? 'وضعیت بازبینی به‌روزرسانی شد.' : res.error;
  revalidatePath('/admin/supervisor-reviews');
  redirect(`/admin/supervisor-reviews?msg=${encodeURIComponent(msg)}`);
}
