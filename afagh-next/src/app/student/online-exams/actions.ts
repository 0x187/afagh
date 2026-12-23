'use server';

/**
 * اکشنهای دانشجو: اعتراض به نمره (پیش از نهایی‌شدن — پاسخ استاد) و
 * درخواست بازبینی (پس از نهایی‌شدن — گردشکار مدیرگروه/مصحح دوم/شورا).
 */

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSessionUser } from '@/lib/auth';
import { createObjectionOnline, createReviewOnline } from '@/lib/online-exam-review';

export async function createObjectionAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const attemptId = Number(formData.get('attemptId') ?? 0);
  const reason = String(formData.get('reason') ?? '');
  const r = await createObjectionOnline(user, attemptId, reason);
  const msg = r.ok ? 'اعتراض شما برای استاد درس ارسال شد.' : r.error;
  revalidatePath('/student/online-exams');
  redirect(`/student/online-exams?msg=${encodeURIComponent(msg)}`);
}

export async function createReviewRequestAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const attemptId = Number(formData.get('attemptId') ?? 0);
  const reason = String(formData.get('reason') ?? '');
  const r = await createReviewOnline(user, attemptId, reason);
  const msg = r.ok ? 'درخواست بازبینی شما برای مدیرگروه ارسال شد.' : r.error;
  revalidatePath('/student/online-exams');
  redirect(`/student/online-exams?msg=${encodeURIComponent(msg)}`);
}
