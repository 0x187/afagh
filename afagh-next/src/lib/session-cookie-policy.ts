/**
 * سیاست خالص نام و قالب کوکی نشست — بدون وابستگی به DB یا ماژول‌های Node-only.
 *
 * این فایل عمداً مستقل است تا هم `proxy.ts` (محیط edge) و هم `auth.ts` بتوانند
 * از آن استفاده کنند و هم تست‌ها بتوانند بدون راه‌اندازی DB آن را تست کنند.
 */

export const SESSION_COOKIE = 'token';
export const SESSION_COOKIE_HOST = '__Host-afagh_session';

/** توکن نشست خروجی randomBytes(32).toString('hex') است — دقیقاً ۶۴ کاراکتر hex کوچک. */
export const SESSION_TOKEN_RE = /^[0-9a-f]{64}$/;

export function isSessionTokenShape(value: string | undefined | null): value is string {
  return !!value && SESSION_TOKEN_RE.test(value);
}

/**
 * تصمیم خالص نوشتن/حذف نام‌های کوکی هنگام ورود (issueSessionFor).
 *
 * • گیت روشن + انتقال Secure: فقط `__Host-afagh_session` نوشته می‌شود و کوکی
 *   قدیمی `token` (Path=/) حذف می‌شود تا نشست قدیمیِ باقی‌مانده کنارش نماند.
 * • گیت خاموش یا HTTP غیر-Secure: فقط نام قدیمی `token` نوشته می‌شود و `__Host-`
 *   نوشته نمی‌شود (مرورگر `__Host-` بدون Secure را رد می‌کند).
 */
export function sessionCookieNamesToWrite(
  secure: boolean,
  hostEnabled: boolean = (process.env.AFAGH_SESSION_COOKIE_PREFIX ?? '').trim().toLowerCase() === 'host',
): { write: string[]; delete: string[] } {
  if (hostEnabled && secure) {
    return { write: [SESSION_COOKIE_HOST], delete: [SESSION_COOKIE] };
  }
  return { write: [SESSION_COOKIE], delete: [] };
}
