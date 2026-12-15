'use server';

/**
 * اکشن‌های دانشجو برای دو مسیرِ جدا:
 *  ① اعتراض به نمرهٔ موقت (پیش از نهایی‌شدن) → مستقیم به استاد درس
 *  ② درخواست بازبینی برگه (پس از نهایی‌شدن نمرات) → مدیرگروه → مصحح دوم → شورای آموزشی
 * منطق و گیت‌ها در `@/lib/online-exam-review` است؛ این‌جا فقط لایهٔ نقش دانشجو.
 */

import { requireRole } from '@/lib/auth';
import { createObjectionOffline, createReviewOffline } from '@/lib/online-exam-review';

export async function submitProvisionalObjectionAction(
  enrollmentId: number,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const user = await requireRole(['STUDENT']);
  const r = await createObjectionOffline(user, enrollmentId, reason);
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

export async function submitSheetReviewAction(
  enrollmentId: number,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  const user = await requireRole(['STUDENT']);
  const r = await createReviewOffline(user, enrollmentId, reason);
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}
