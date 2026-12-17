'use server';

import { assertServerActionOrigin } from '@/lib/security';
import { confirmPasswordReset, requestPasswordReset } from '@/lib/password-reset';

/** مرحلهٔ ۱ — درخواست ارسال کد بازیابی رمز */
export async function requestPasswordResetAction(identifier: string) {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  try {
    return await requestPasswordReset(String(identifier ?? ''));
  } catch {
    return { ok: false, error: 'خطا در ارسال کد بازیابی. لطفاً دوباره تلاش کنید.' };
  }
}

/** مرحلهٔ ۲ — تأیید کد و تعیین رمز جدید */
export async function confirmPasswordResetAction(identifier: string, otp: string, newPassword: string) {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  try {
    return await confirmPasswordReset(String(identifier ?? ''), String(otp ?? ''), String(newPassword ?? ''));
  } catch {
    return { ok: false, error: 'خطا در تغییر رمز. لطفاً دوباره تلاش کنید.' };
  }
}
