'use server';

import { redirect } from 'next/navigation';
import { changePassword, chooseLoginAccount, LoginRateLimitError, login, logout } from '@/lib/auth';
import { loginWithOtp, requestLoginOtp } from '@/lib/login-otp';
import { assertServerActionOrigin } from '@/lib/security';
import { actionFail } from '@/lib/error-engine';

/** ورود - خروجی ساختاریافته برای نمایش پیام روشن در کلاینت */
export async function loginAndReport(identifier: string, password: string, remember = false) {
  const og = await assertServerActionOrigin();
  if (!og.ok) return actionFail(og.error, { message: og.error, nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
  try {
    return await login(identifier.trim(), password, remember === true);
  } catch (e) {
    if (e instanceof LoginRateLimitError) {
      return actionFail(e, {
        message: 'به دلیل تلاش‌های ناموفق متوالی، ورود موقتاً محدود شده است.',
        nextStep: 'چند دقیقه صبر کنید و سپس دوباره تلاش کنید. اگر رمز را فراموش کرده‌اید از گزینهٔ بازیابی رمز استفاده کنید.',
      });
    }
    return actionFail(e, {
      message: 'ورود انجام نشد.',
      nextStep: 'اطلاعات ورود را بررسی کنید و دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.',
    });
  }
}

/** درخواست کد یک‌بارمصرف ورود — پاسخ همیشه عمومی است (وجود حساب افشا نمی‌شود) */
export async function requestLoginOtpAction(identifier: string, mobile = '') {
  const og = await assertServerActionOrigin();
  if (!og.ok) return actionFail(og.error, { message: og.error, nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
  try {
    return await requestLoginOtp(identifier, mobile);
  } catch (e) {
    return actionFail(e, {
      message: 'ارسال کد انجام نشد.',
      nextStep: 'چند دقیقه صبر کنید و سپس دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.',
    });
  }
}

/** ورود با کد یک‌بارمصرف — در صورت چندحسابی، همان انتخاب حسابِ ورودِ رمزی */
export async function loginWithOtpAction(identifier: string, otp: string, remember = false) {
  const og = await assertServerActionOrigin();
  if (!og.ok) return actionFail(og.error, { message: og.error, nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
  try {
    return await loginWithOtp(identifier.trim(), otp, remember === true);
  } catch (e) {
    if (e instanceof LoginRateLimitError) {
      return actionFail(e, {
        message: 'به دلیل تلاش‌های ناموفق متوالی، ورود موقتاً محدود شده است.',
        nextStep: 'چند دقیقه صبر کنید و سپس دوباره تلاش کنید.',
      });
    }
    return actionFail(e, {
      message: 'ورود انجام نشد.',
      nextStep: 'کد تأیید را بررسی کنید و دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.',
    });
  }
}

/** انتخاب حساب وقتی بیش از یک حساب با این شناسه وجود دارد */
export async function chooseLoginAccountAction(token: string, userId: number, remember = false) {
  const og = await assertServerActionOrigin();
  if (!og.ok) return actionFail(og.error, { message: og.error, nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
  try {
    return await chooseLoginAccount(token, userId, remember === true);
  } catch (e) {
    return actionFail(e, {
      message: 'انتخاب حساب انجام نشد.',
      nextStep: 'دوباره وارد شوید و حساب موردنظر را انتخاب کنید.',
    });
  }
}

/** تغییر رمز (گام اجباری پس از ورود) */
export async function changePasswordAction(currentPassword: string, newPassword: string) {
  const og = await assertServerActionOrigin();
  if (!og.ok) return actionFail(og.error, { message: og.error, nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
  try {
    return await changePassword(currentPassword, newPassword);
  } catch (e) {
    return actionFail(e, {
      message: 'تغییر رمز انجام نشد.',
      nextStep: 'رمز فعلی و رمز جدید را بررسی کنید و دوباره تلاش کنید.',
    });
  }
}

export async function logoutAction() {
  const og = await assertServerActionOrigin();
  if (!og.ok) throw new Error(og.error);
  await logout();
  redirect('/login');
}
