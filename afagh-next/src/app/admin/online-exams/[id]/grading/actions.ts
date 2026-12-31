'use server';

import { revalidatePath } from 'next/cache';
import { getSessionUser } from '@/lib/auth';
import { answerObjection } from '@/lib/online-exam-review';

/**
 * پاسخ به اعتراض به نمره، مستقیم از «صف تصحیح» آزمون آنلاین.
 * همان منطق `/admin/exam-reviews` را فراخوانی می‌کند: ثبت پاسخ رسمی،
 * audit، اعلان چندکاناله و پیام مرکز پیام به دانشجو — بدون رفتن به صفحهٔ دیگر.
 */
export async function answerObjectionFromGradingAction(
  requestId: number,
  reply: string,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: 'برای ادامه باید وارد سامانه شوید.' };
  const r = await answerObjection(user, requestId, reply);
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath('/admin/exam-reviews');
  revalidatePath('/student/online-exams');
  revalidatePath('/student/transcript');
  return {
    ok: true,
    message: 'پاسخ شما ثبت شد و نتیجه از طریق اعلان و مرکز پیام به دانشجو اعلام شد.',
  };
}
