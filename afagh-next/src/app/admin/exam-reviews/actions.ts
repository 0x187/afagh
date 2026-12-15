'use server';

/**
 * اکشنهای صف اعتراض/بازبینی — استاد (پاسخ به اعتراض)، مدیرگروه (تعیین مصحح
 * دوم / رد)، مصحح دوم (ثبت نمرهٔ پیشنهادی)، ادمین (حکم شورای آموزشی).
 */

import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { students } from '@/db/schema';
import { grantReviewWindow, revokeReviewWindow } from '@/lib/review-window';
import { revalidatePath } from 'next/cache';
import { getSessionUser, requireRole } from '@/lib/auth';
import {
  answerObjection, assignSecondGrader, decideCouncil, rejectReview, submitRegradeProposal,
} from '@/lib/online-exam-review';
import { PRIVILEGED } from '@/lib/online-exam-access';

export async function answerObjectionAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const requestId = Number(formData.get('requestId') ?? 0);
  const reply = String(formData.get('reply') ?? '');
  const r = await answerObjection(user, requestId, reply);
  const msg = r.ok ? 'پاسخ شما ثبت شد.' : r.error;
  redirect(`/admin/exam-reviews?msg=${encodeURIComponent(msg)}`);
}

export async function assignGraderAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const requestId = Number(formData.get('requestId') ?? 0);
  const staffId = Number(formData.get('assignedStaffId') ?? 0);
  const r = await assignSecondGrader(user, requestId, staffId);
  const msg = r.ok ? 'مصحح دوم تعیین شد.' : r.error;
  revalidatePath('/admin/exam-reviews');
  redirect(`/admin/exam-reviews?msg=${encodeURIComponent(msg)}`);
}

export async function rejectReviewAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const requestId = Number(formData.get('requestId') ?? 0);
  const note = String(formData.get('note') ?? '');
  const r = await rejectReview(user, requestId, note);
  const msg = r.ok ? 'درخواست رد شد.' : r.error;
  revalidatePath('/admin/exam-reviews');
  redirect(`/admin/exam-reviews?msg=${encodeURIComponent(msg)}`);
}

export async function submitRegradeAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const requestId = Number(formData.get('requestId') ?? 0);
  const proposed = Number(formData.get('proposedTotal') ?? NaN);
  const note = String(formData.get('note') ?? '');
  const r = await submitRegradeProposal(user, requestId, proposed, note);
  const msg = r.ok
    ? (r.data.status === 'COUNCIL'
      ? 'پیشنهاد شما ثبت شد و به دلیل تفاوت نمره، به شورای آموزشی ارجاع گردید.'
      : 'پیشنهاد شما ثبت شد — بدون تغییر نمره؛ پرونده مختومه شد.')
    : r.error;
  revalidatePath('/admin/exam-reviews');
  redirect(`/admin/exam-reviews?msg=${encodeURIComponent(msg)}`);
}

export async function councilDecisionAction(formData: FormData): Promise<void> {
  const user = await requireRole(PRIVILEGED);
  const requestId = Number(formData.get('requestId') ?? 0);
  const decision = String(formData.get('decision') ?? '') as 'APPLY_CHANGE' | 'KEEP_ORIGINAL';
  const note = String(formData.get('note') ?? '');
  const r = await decideCouncil(user, requestId, decision, note);
  const msg = r.ok ? 'حکم شورا ثبت شد.' : r.error;
  revalidatePath('/admin/exam-reviews');
  redirect(`/admin/exam-reviews?msg=${encodeURIComponent(msg)}`);
}

/** 🔓 بازکردن پنجرهٔ بازبینی برگه برای دانشجوی خاص (موارد خاص — نیمسال‌های قدیمی‌تر از مهلت نگهداری برگه) */
export async function openReviewWindowAction(formData: FormData): Promise<void> {
  const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
  const studentCode = String(formData.get('studentCode') ?? '').trim();
  const validUntilRaw = String(formData.get('validUntil') ?? '').trim();
  const note = String(formData.get('note') ?? '').trim() || null;
  if (!studentCode) redirect('/admin/exam-reviews?msg=' + encodeURIComponent('شمارهٔ دانشجویی الزامی است.'));
  if (!validUntilRaw) redirect('/admin/exam-reviews?msg=' + encodeURIComponent('تاریخ پایان پنجره الزامی است.'));

  const uniFilter = user.universityId ? eq(students.universityId, user.universityId) : undefined;
  const [stu] = await db.select({ id: students.id, universityId: students.universityId })
    .from(students)
    .where(uniFilter ? and(eq(students.studentCode, studentCode), uniFilter) : eq(students.studentCode, studentCode))
    .limit(1);
  if (!stu) redirect('/admin/exam-reviews?msg=' + encodeURIComponent('دانشجویی با این شماره یافت نشد.'));

  const until = new Date(`${validUntilRaw}T23:59:59`);
  if (Number.isNaN(until.getTime()) || until.getTime() < Date.now()) {
    redirect('/admin/exam-reviews?msg=' + encodeURIComponent('تاریخ پایان پنجره باید در آینده باشد.'));
  }

  const r = await grantReviewWindow({
    studentId: stu.id,
    universityId: stu.universityId ?? null,
    validUntil: until,
    note,
    grantedByUserId: user.id,
  });
  const msg = r.ok
    ? `پنجرهٔ بازبینی برگه برای دانشجوی ${studentCode} تا ${validUntilRaw} باز شد.`
    : (r.error ?? 'ثبت پنجره ناموفق بود.');
  revalidatePath('/admin/exam-reviews');
  redirect(`/admin/exam-reviews?msg=${encodeURIComponent(msg)}`);
}

/** لغو پنجرهٔ بازبینی بازشده */
export async function revokeReviewWindowAction(formData: FormData): Promise<void> {
  const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
  const grantId = Number(formData.get('grantId') ?? 0);
  await revokeReviewWindow(grantId);
  revalidatePath('/admin/exam-reviews');
  redirect('/admin/exam-reviews?msg=' + encodeURIComponent('پنجرهٔ بازبینی لغو شد.'));
}
