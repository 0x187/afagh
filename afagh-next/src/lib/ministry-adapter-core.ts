export type MinistryAdapterReason =
  | 'DISABLED_MISSING_CONFIG'
  | 'DISABLED_MISSING_BASE'
  | 'DISABLED_MISSING_KEY'
  | 'READY';

export type MinistryAdapterConfig = {
  /** آیا آداپتر مجاز به تماس شبکه‌ای است (فقط وقتی هر دو env موجود باشند). */
  enabled: boolean;
  /** دلیل وضعیت برای نمایش/لاگ ایمن (بدون مقدار محرمانه). */
  reason: MinistryAdapterReason;
  /** فقط وجود/عدم وجود پایهٔ آدرس (بدون افشای مقدار). */
  basePresent: boolean;
  /** فقط وجود/عدم وجود کلید (بدون افشای مقدار). */
  keyPresent: boolean;
};

export type MinistryNormalizedResponse = {
  received: true;
  /** وضعیت گزارش‌شده توسط سرویس (در صورت وجود)؛ فقط رشتهٔ کوتاه. */
  status: string | null;
  /** پیام گزارش‌شده (در صورت وجود)؛ فقط رشتهٔ کوتاه و سانیتایز شده. */
  message: string | null;
  /** نوع دادهٔ دریافتی برای عیب‌یابی ایمن. */
  rawType: string;
};

export type MinistryQueryResult =
  | { ok: true; data: MinistryNormalizedResponse }
  | { ok: false; error: string; code: MinistryErrorCode };

export type MinistryErrorCode =
  | 'DISABLED'
  | 'INVALID_CONFIG'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'BAD_RESPONSE'
  | 'HTTP_ERROR';

/** سقف طول رشته‌های استخراج‌شده از پاسخ خارجی (جلوگیری از رشد نامحدود/افشای داده). */
const MAX_TEXT = 200;

/** زمان انتظار پیش‌فرض (میلی‌ثانیه). */
export const MINISTRY_TIMEOUT_MS = 5000;

function hasValue(v: string | undefined): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * پیکربندی آداپتر را فقط از env می‌خواند.
 * هیچ مقداری از env برگردانده/ذخیره نمی‌شود؛ فقط وجود/عدم وجود.
 */
export function resolveAdapterConfig(
  env: Record<string, string | undefined>,
): MinistryAdapterConfig {
  const basePresent = hasValue(env.MINISTRY_API_BASE);
  const keyPresent = hasValue(env.MINISTRY_API_KEY);

  if (!basePresent && !keyPresent) {
    return { enabled: false, reason: 'DISABLED_MISSING_CONFIG', basePresent, keyPresent };
  }
  if (!basePresent) {
    return { enabled: false, reason: 'DISABLED_MISSING_BASE', basePresent, keyPresent };
  }
  if (!keyPresent) {
    return { enabled: false, reason: 'DISABLED_MISSING_KEY', basePresent, keyPresent };
  }
  return { enabled: true, reason: 'READY', basePresent, keyPresent };
}

/** پیام فارسیِ وضعیت برای نمایش در UI (بدون افشای مقدار). */
export function ministryStatusLabel(config: MinistryAdapterConfig): string {
  if (config.enabled) return 'پیکربندی‌شده (آمادهٔ تماس در صورت فراخوانی صریح)';
  if (!config.basePresent && !config.keyPresent) return 'تعریف‌نشده — غیرفعال';
  if (!config.basePresent) return 'آدرس سرویس تعریف نشده — غیرفعال';
  return 'کلید دسترسی تعریف نشده — غیرفعال';
}

/** برچسب فارسی دلیل داخلی (ایمن برای نمایش). */
export function ministryReasonLabel(reason: MinistryAdapterReason): string {
  switch (reason) {
    case 'READY':
      return 'پیکربندی کامل';
    case 'DISABLED_MISSING_CONFIG':
      return 'پیکربندی ناقص (آدرس و کلید تعریف نشده)';
    case 'DISABLED_MISSING_BASE':
      return 'پیکربندی ناقص (آدرس تعریف نشده)';
    case 'DISABLED_MISSING_KEY':
      return 'پیکربندی ناقص (کلید تعریف نشده)';
    default:
      return 'نامشخص';
  }
}

function safeShortText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_TEXT);
}

/**
 * نرمال‌سازی پاسخ خارجی به یک پاکت ایمن.
 * فقط فیلدهای غیرحساسِ متادیتا (status/message) استخراج می‌شود؛
 * بدنهٔ دلخواه/PII بازگردانده نمی‌شود.
 */
export function normalizeMinistryResponse(input: unknown): MinistryNormalizedResponse {
  const rawType = Array.isArray(input) ? 'array' : input === null ? 'null' : typeof input;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { received: true, status: null, message: null, rawType };
  }
  const obj = input as Record<string, unknown>;
  const status = safeShortText(obj.status ?? obj.state ?? obj.result);
  const message = safeShortText(obj.message ?? obj.error ?? obj.detail);
  return { received: true, status, message, rawType };
}

/** تبدیل خطا به پیام فارسیِ ایمن (بدون نشت جزئیات داخلی/محرمانه). */
export function toPersianMinistryError(error: unknown, code?: MinistryErrorCode): string {
  if (code === 'DISABLED') return 'استعلام وزارت غیرفعال است (پیکربندی ناقص).';
  if (code === 'INVALID_CONFIG') return 'پیکربندی استعلام وزارت نامعتبر است.';
  if (code === 'TIMEOUT') return 'مهلت پاسخ‌گویی سرویس وزارت به پایان رسید.';
  if (code === 'BAD_RESPONSE') return 'پاسخ دریافتی از سرویس وزارت نامعتبر است.';
  if (code === 'HTTP_ERROR') return 'سرویس وزارت پاسخ ناموفق برگرداند.';

  if (error instanceof Error) {
    const name = error.name.toLowerCase();
    const msg = (error.message || '').toLowerCase();
    if (name === 'aborterror' || msg.includes('aborted') || msg.includes('timeout')) {
      return 'مهلت پاسخ‌گویی سرویس وزارت به پایان رسید.';
    }
    if (msg.includes('fetch') || msg.includes('network') || msg.includes('enotfound') || msg.includes('econn')) {
      return 'ارتباط با سرویس وزارت برقرار نشد.';
    }
  }
  return 'خطای نامشخص در استعلام وزارت رخ داد.';
}

/** تشخیص امنِ خطای timeout. */
export function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const name = error.name.toLowerCase();
  const msg = (error.message || '').toLowerCase();
  return name === 'aborterror' || msg.includes('aborted') || msg.includes('timeout');
}
