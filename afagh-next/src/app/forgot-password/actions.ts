'use server';

import { assertServerActionOrigin } from '@/lib/security';
import { confirmPasswordReset, requestPasswordReset } from '@/lib/password-reset';
import { actionFail } from '@/lib/error-engine';

/** مرحله ۱ - درخواست کد بازیابی رمز (موبایل اختیاری برای تطبیق سمت سرور) */
export async function requestPasswordResetAction(identifier: string, mobile = '') {
  const og = await assertServerActionOrigin();
  if (!og.ok) return actionFail(og.error, { message: og.error, nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
  try {
    return await requestPasswordReset(String(identifier ?? ''), String(mobile ?? ''));
  } catch (e) {
    return actionFail(e, { message: 'ارسال کد بازیابی انجام نشد.', nextStep: 'چند لحظه بعد دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.' });
  }
}

/** مرحله ۲ - تأیید کد و تنظیم رمز جدید */
export async function confirmPasswordResetAction(identifier: string, otp: string, newPassword: string) {
  const og = await assertServerActionOrigin();
  if (!og.ok) return actionFail(og.error, { message: og.error, nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
  try {
    return await confirmPasswordReset(String(identifier ?? ''), String(otp ?? ''), String(newPassword ?? ''));
  } catch (e) {
    return actionFail(e, { message: 'تغییر رمز انجام نشد.', nextStep: 'کد تأیید و اطلاعات واردشده را بررسی کنید و دوباره تلاش کنید.' });
  }
}
