/**
 * منطق خالص «پیگیری عمومی درخواست» (P0-04) — بدون وابستگی به DB/Next.
 * پاسخ عمومی فقط وضعیت حداقلی و مرحلهٔ کلی را نشان می‌دهد؛ هیچ نام/کدملی/موبایلی افشا نمی‌شود.
 */

export const TRACK_CODE_MAX_LENGTH = 30;

/** یکسان‌سازی کد رهگیری ورودی: حذف فاصله‌ها، تبدیل ارقام فارسی/عربی، حروف بزرگ انگلیسی */
export function normalizeTrackingCode(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let s = String(raw).trim();
  if (!s) return '';
  s = s
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\s\u200c\u200f\u200e]/g, '')
    .toUpperCase();
  if (s.length > TRACK_CODE_MAX_LENGTH) s = s.slice(0, TRACK_CODE_MAX_LENGTH);
  return s;
}

/** اعتبارسنجی شکل کد رهگیری (حروف/ارقام/خط تیره) */
export function isValidTrackingCodeShape(code: string): boolean {
  if (!code || code.length < 3 || code.length > TRACK_CODE_MAX_LENGTH) return false;
  return /^[A-Z0-9-]+$/.test(code);
}

export type PublicRequestStage = {
  label: string;
  /** مرحلهٔ کلی (عدد ۱ تا ۵) برای نمایش نوار پیشرفت */
  step: number;
  totalSteps: number;
  description: string;
};

const STAGE_BY_STATUS: Record<string, PublicRequestStage> = {
  DRAFT: {
    label: 'پیش‌نویس',
    step: 1,
    totalSteps: 5,
    description: 'درخواست هنوز به‌طور نهایی ثبت نشده است.',
  },
  SUBMITTED: {
    label: 'ثبت‌شده',
    step: 2,
    totalSteps: 5,
    description: 'درخواست دریافت شده و در صف بررسی کارشناسان است.',
  },
  IN_REVIEW: {
    label: 'در حال بررسی',
    step: 3,
    totalSteps: 5,
    description: 'درخواست در مراحل بررسی و تأیید کارشناسان مربوطه است.',
  },
  RETURNED: {
    label: 'نیازمند اصلاح',
    step: 3,
    totalSteps: 5,
    description: 'درخواست برای تکمیل یا اصلاح به دانشجو بازگردانده شده است.',
  },
  APPROVED: {
    label: 'تأییدشده',
    step: 4,
    totalSteps: 5,
    description: 'درخواست مراحل تأیید را طی کرده است.',
  },
  READY_TO_PRINT: {
    label: 'آمادهٔ دریافت',
    step: 5,
    totalSteps: 5,
    description: 'درخواست نهایی شده و آمادهٔ دریافت یا چاپ است.',
  },
  REJECTED: {
    label: 'ردشده',
    step: 5,
    totalSteps: 5,
    description: 'درخواست پس از بررسی رد شده است.',
  },
  CANCELLED: {
    label: 'لغوشده',
    step: 5,
    totalSteps: 5,
    description: 'درخواست لغو شده است.',
  },
};

export function mapStatusToPublicStage(status: string | null | undefined): PublicRequestStage {
  const key = String(status ?? '').trim().toUpperCase();
  return (
    STAGE_BY_STATUS[key] ?? {
      label: 'در حال پیگیری',
      step: 2,
      totalSteps: 5,
      description: 'وضعیت درخواست در حال به‌روزرسانی است.',
    }
  );
}

/** پیام عمومی واحد برای کد نامعتبر/ناموجود — بدون افشای وجود یا نبودِ کد */
export const TRACK_NOT_FOUND_MESSAGE = 'درخواستی با این کد رهگیری یافت نشد. کد رهگیری را بررسی و دوباره تلاش کنید.';

export const TRACK_RATE_LIMITED_MESSAGE =
  'تعداد پیگیری‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.';
