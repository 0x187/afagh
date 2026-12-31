import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { toEnDigits } from '@/lib/persian-search';
import type { Channel } from './messaging';

// ═══════════════════════════════════════════════════════════════
//  هستهٔ ورود با کد یک‌بارمصرف (OTP) — توابع خالص، بدون DB و بدون I/O
//
//  قواعد:
//   • کد ۶ رقمی، اعتبار ۵ دقیقه، حداکثر ۵ تلاش سپس باطل‌سازی
//   • فقط هش HMAC ذخیره می‌شود (کد خام هرگز در DB/لاگ نمی‌نشیند)
//   • ارسال فقط از پیام‌رسان‌های ثبت‌شده — بدون پیامک (پیکربندی ناقص
//     سرویس‌دهنده) و بدون پیام درون‌سامانه (متنش ماسک می‌شود و به‌درد
//     خواندن کد نمی‌خورد)
//   • پاسخ درخواست کد همیشه عمومی است تا وجود/نبود حساب افشا نشود
// ═══════════════════════════════════════════════════════════════

/** مدت اعتبار کد ورود (دقیقه) */
export const LOGIN_OTP_TTL_MINUTES = 5;

/** حداکثر تلاش برای هر کد؛ پس از این تعداد، کد باطل می‌شود */
export const LOGIN_OTP_MAX_ATTEMPTS = 5;

/** ستون targetType ردیف‌های OTP ورود در verification_otps */
export const LOGIN_OTP_TARGET_TYPE = 'LOGIN_OTP';

/**
 * رویداد اعلان — باید حاوی «OTP» باشد تا `messaging` متن پیام (حاوی کد)
 * را در notifications/notification_deliveries ماسک کند (`OTP_EVENT_RE`).
 */
export const LOGIN_OTP_EVENT = 'LOGIN_OTP';

/** پاسخ عمومیِ همیشگی درخواست کد — وجود حساب را افشا نمی‌کند */
export const LOGIN_OTP_PUBLIC_MSG =
  'اگر این شناسه در سامانه فعال باشد و راه ارتباطی (پیام‌رسان) برای آن ثبت شده باشد، کد تأیید برای شما ارسال می‌شود.';

/** پیام واحدِ خطای کد (نادرست/منقضی/باطل‌شده) — بدون تفکیک برای جلوگیری از oracle */
export const LOGIN_OTP_INVALID_MSG = 'کد تأیید نادرست یا منقضی شده است.';

/** پیام واحدِ عبور از سقف نرخ درخواست/تلاش */
export const LOGIN_OTP_RATE_MSG = 'تعداد تلاش‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.';

/**
 * کلید HMAC — از راز مشترک سیستم ولی با پسوند زمینهٔ اختصاصی ساخته می‌شود
 * تا کد ورود با کد بازیابی رمز قابل‌تعویض نباشد.
 *
 * در production بدون `AFAGH_OTP_SECRET`/`TICKET_TOKEN_SECRET` **fail-closed**
 * است (همان الگوی `otp.ts`): کلید ثابت یعنی هرکس سورس را دارد کدهای ورود را
 * جعل می‌کند. مصرف‌کننده‌ها (`requestLoginOtp`/`loginWithOtp`) خطا را به
 * پاسخ عمومی تبدیل می‌کنند.
 */
function otpKey(): string {
  const base =
    (process.env.AFAGH_OTP_SECRET ?? '').trim() ||
    (process.env.TICKET_TOKEN_SECRET ?? '').trim();
  if (base) return `${base}:login-otp:v1`;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[login-otp] AFAGH_OTP_SECRET یا TICKET_TOKEN_SECRET در production ست نشده است — ورود با OTP متوقف شد (fail-closed).');
  }
  console.error('⚠ [login-otp] راز OTP ست نشده است — از مقدار توسعه استفاده می‌شود (فقط محیط محلی).');
  return 'afagh-dev-login-otp-key:login-otp:v1';
}

/** کد ۶ رقمی تصادفی (ارقام انگلیسی؛ صفرهای پیشرو حفظ می‌شوند) */
export function generateLoginOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** قالب معتبر: دقیقاً ۶ رقم — ارقام فارسی/عربی پذیرفته و نرمال می‌شوند */
export function isLoginOtpFormat(value: string): boolean {
  return /^\d{6}$/.test(toEnDigits(String(value ?? '').trim()));
}

/** هش HMAC کد ورود برای یک کاربر — کد خام هرگز ذخیره نمی‌شود */
export function hashLoginOtp(userId: number, otp: string): string {
  return createHmac('sha256', otpKey()).update(`${userId}:${otp}`).digest('hex');
}

/** مقایسهٔ امن دو هش هگزادسیمال (بدون نشت زمانی) */
export function loginOtpHashEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length > 0 && ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * کانال‌های مجاز برای ارسال کد ورود: فقط پیام‌رسان‌ها.
 * پیامک حذف می‌شود (تصمیم: بدون SMS، فقط پیام‌رسان) و پیام درون‌سامانه هم
 * حذف می‌شود چون متن OTP در آن ماسک می‌شود و کاربر نمی‌تواند کد را بخواند.
 */
export function loginOtpChannels(channels: readonly string[]): Channel[] {
  const out: Channel[] = [];
  for (const raw of channels) {
    const ch = String(raw ?? '').trim().toUpperCase();
    if (!ch || ch === 'SMS' || ch === 'INAPP') continue;
    if (!out.includes(ch as Channel)) out.push(ch as Channel);
  }
  return out;
}

/** نرمال‌سازی شماره موبایل برای تطبیق (فقط رقم، ارقام فارسی → انگلیسی) */
export function normalizeMobile(value: string | null | undefined): string {
  return toEnDigits(String(value ?? '')).replace(/\D/g, '');
}

/** آیا متن واردشده شبیه شماره موبایل ایران است؟ (برای هشدار سمت کلاینت) */
export function looksLikeMobile(value: string | null | undefined): boolean {
  return /^09\d{9}$/.test(normalizeMobile(value));
}
