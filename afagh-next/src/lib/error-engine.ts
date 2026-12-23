/**
 * موتور مرکزی خطا/پیام کاربر.
 * همهٔ خطاهای قابل‌نمایش باید از اینجا نرمال‌سازی شوند تا:
 * - پیام فارسی، روشن و قابل اقدام باشد
 * - جزئیات فنی/حساس لو نرود
 * - شکل خروجی یکدست بماند
 */

export type ErrorCode =
  | 'VALIDATION'
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL';

export type ErrorPresentation = {
  code: ErrorCode;
  message: string;
  nextStep: string;
  /** کد مرجع برای پشتیبانی (مثلاً digest)؛ نه جزئیات فنی */
  referenceCode?: string;
};

export type ActionFailure = {
  ok: false;
  error: string;
  nextStep?: string;
  errorCode?: ErrorCode;
  referenceCode?: string;
};

export type ActionSuccess<T extends Record<string, unknown> = Record<string, never>> = { ok: true } & T;

const DEFAULT_NEXT_STEP = 'لطفاً دوباره تلاش کنید. اگر مشکل ادامه داشت، با پشتیبانی سامانه تماس بگیرید.';

const CATALOG: Record<ErrorCode, { message: string; nextStep: string }> = {
  VALIDATION: {
    message: 'برخی اطلاعات واردشده معتبر نیست.',
    nextStep: 'فیلدهای مشخص‌شده را بررسی و اصلاح کنید، سپس دوباره تلاش کنید.',
  },
  AUTH_REQUIRED: {
    message: 'برای ادامه باید وارد سامانه شوید.',
    nextStep: 'ابتدا وارد حساب کاربری شوید و سپس دوباره تلاش کنید.',
  },
  FORBIDDEN: {
    message: 'شما دسترسی لازم برای انجام این عملیات را ندارید.',
    nextStep: 'اگر فکر می‌کنید این دسترسی باید برای شما فعال باشد، با مدیر سامانه تماس بگیرید.',
  },
  NOT_FOUND: {
    message: 'اطلاعات موردنظر پیدا نشد.',
    nextStep: 'صفحه را تازه‌سازی کنید یا از مسیر درست دوباره وارد شوید.',
  },
  CONFLICT: {
    message: 'این عملیات با وضعیت فعلی اطلاعات سازگار نیست.',
    nextStep: 'صفحه را تازه‌سازی کنید و وضعیت فعلی را بررسی کنید، سپس دوباره تلاش کنید.',
  },
  RATE_LIMIT: {
    message: 'تعداد تلاش‌های شما بیش از حد مجاز بوده است.',
    nextStep: 'چند دقیقه صبر کنید و سپس دوباره تلاش کنید.',
  },
  TIMEOUT: {
    message: 'پاسخ‌گیری از سامانه بیشتر از زمان مجاز طول کشید.',
    nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.',
  },
  NETWORK: {
    message: 'ارتباط با سامانه برقرار نشد.',
    nextStep: 'اتصال اینترنت را بررسی کنید و پس از چند لحظه دوباره تلاش کنید.',
  },
  SERVICE_UNAVAILABLE: {
    message: 'این سرویس در حال حاضر در دسترس نیست.',
    nextStep: 'چند دقیقه بعد دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.',
  },
  INTERNAL: {
    message: 'در انجام این عملیات مشکلی پیش آمد.',
    nextStep: DEFAULT_NEXT_STEP,
  },
};

const TECHNICAL_PATTERNS = [
  /\bECONN/i,
  /\bETIMEDOUT\b/i,
  /\bENOTFOUND\b/i,
  /\bEAI_AGAIN\b/i,
  /\bfetch failed\b/i,
  /\bTypeError\b/i,
  /\bReferenceError\b/i,
  /\bSyntaxError\b/i,
  /\bSQL\b/,
  /\bdrizzle\b/i,
  /\bpostgres\b/i,
  /\bduplicate key\b/i,
  /\bviolates\b/i,
  /\brelation\b/i,
  /\bcolumn\b/i,
  /\bJWT\b/,
  /\bstack\b/i,
  /\bsecret\b/i,
  /\bapikey\b/i,
  /Bearer\s+/i,
];

const RULES: Array<{ code: ErrorCode; test: (s: string) => boolean }> = [
  { code: 'RATE_LIMIT', test: (s) => /rate.?limit|too many|429|محدودیت تعداد/i.test(s) },
  { code: 'AUTH_REQUIRED', test: (s) => /unauthorized|unauthenticated|401|ورود .*نیاز|لطفاً وارد/i.test(s) },
  { code: 'FORBIDDEN', test: (s) => /forbidden|permission|access denied|403|دسترسی .*ندار|مجاز نیست/i.test(s) },
  { code: 'NOT_FOUND', test: (s) => /not found|404|یافت نشد/i.test(s) },
  { code: 'TIMEOUT', test: (s) => /timeout|timed out|ETIMEDOUT|زمان.?بر شد|پاسخ.?گیری.*طول کشید/i.test(s) },
  { code: 'NETWORK', test: (s) => /network|fetch|failed to fetch|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ارتباط|اتصال/i.test(s) },
  { code: 'CONFLICT', test: (s) => /conflict|409|تداخل|قبلاً ثبت|تکراری|هم‌پوشانی|already exists/i.test(s) },
  { code: 'SERVICE_UNAVAILABLE', test: (s) => /service unavailable|503|در دسترس نیست|سرویس .*فعال نیست/i.test(s) },
  { code: 'VALIDATION', test: (s) => /validation|invalid|نامعتبر|الزامی|ضروری|وارد کنید|انتخاب کنید/i.test(s) },
];

const GENERIC_MESSAGES = new Set([
  'خطا',
  'خطای نامشخص',
  'ناموفق',
  'ناموفق بود',
  'عملیات ناموفق بود',
  'خطایی رخ داد',
  'خطایی رخ داده است',
  'درخواست ناموفق بود',
  'خطا در پردازش',
]);

export class AppError extends Error {
  code: ErrorCode;
  nextStep: string;
  referenceCode?: string;
  expose: boolean;

  constructor(input: { code: ErrorCode; message?: string; nextStep?: string; referenceCode?: string; expose?: boolean; cause?: unknown }) {
    const preset = CATALOG[input.code];
    super(input.message ?? preset.message, input.cause ? { cause: input.cause } : undefined);
    this.name = 'AppError';
    this.code = input.code;
    this.nextStep = input.nextStep ?? preset.nextStep;
    this.referenceCode = input.referenceCode;
    this.expose = input.expose ?? true;
  }
}

function extractMessage(err: unknown): string {
  if (typeof err === 'string') return err.trim();
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    for (const key of ['message', 'error', 'detail', 'description']) {
      const v = rec[key];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return '';
}

function looksTechnical(message: string): boolean {
  return TECHNICAL_PATTERNS.some((p) => p.test(message));
}

function looksSafePersian(message: string): boolean {
  if (!message) return false;
  if (message.length > 220) return false;
  if (looksTechnical(message)) return false;
  if (!/[\u0600-\u06FF]/.test(message)) return false;
  if (/[{}<>`]|https?:\/\/|\\/.test(message)) return false;
  if (GENERIC_MESSAGES.has(message.trim())) return false;
  return true;
}

function detectCode(message: string): ErrorCode {
  for (const rule of RULES) {
    if (rule.test(message)) return rule.code;
  }
  return 'INTERNAL';
}

export function presentError(
  err: unknown,
  fallback?: Partial<ErrorPresentation>,
): ErrorPresentation {
  if (err instanceof AppError) {
    return {
      code: err.code,
      message: err.message,
      nextStep: err.nextStep,
      referenceCode: err.referenceCode ?? fallback?.referenceCode,
    };
  }

  const raw = extractMessage(err);
  const fallbackCode = fallback?.code ?? 'INTERNAL';
  const fallbackPreset = CATALOG[fallbackCode];

  if (looksSafePersian(raw)) {
    const code = detectCode(raw);
    const preset = CATALOG[code];
    return {
      code,
      message: raw,
      nextStep: fallback?.nextStep ?? preset.nextStep ?? fallbackPreset.nextStep,
      referenceCode: fallback?.referenceCode,
    };
  }

  const code = raw ? detectCode(raw) : fallbackCode;
  const preset = CATALOG[code];
  return {
    code,
    message: fallback?.message ?? preset.message,
    nextStep: fallback?.nextStep ?? preset.nextStep,
    referenceCode: fallback?.referenceCode,
  };
}

export function actionFail(err: unknown, fallback?: Partial<ErrorPresentation>): ActionFailure {
  const p = presentError(err, fallback);
  return { ok: false, error: p.message, nextStep: p.nextStep, errorCode: p.code, referenceCode: p.referenceCode };
}

export function actionOk<T extends Record<string, unknown> = Record<string, never>>(data?: T): ActionSuccess<T> {
  return { ok: true, ...(data ?? ({} as T)) };
}

export function errorMessage(err: unknown, fallback = CATALOG.INTERNAL.message): string {
  return presentError(err, { code: 'INTERNAL', message: fallback }).message;
}

export function errorNextStep(err: unknown, fallback = CATALOG.INTERNAL.nextStep): string {
  return presentError(err, { code: 'INTERNAL', nextStep: fallback }).nextStep;
}

// Helpers for throwing typed errors in server logic.
export const Errors = {
  validation: (message: string, nextStep?: string) => new AppError({ code: 'VALIDATION', message, nextStep }),
  authRequired: (message?: string, nextStep?: string) => new AppError({ code: 'AUTH_REQUIRED', message, nextStep }),
  forbidden: (message?: string, nextStep?: string) => new AppError({ code: 'FORBIDDEN', message, nextStep }),
  notFound: (message?: string, nextStep?: string) => new AppError({ code: 'NOT_FOUND', message, nextStep }),
  conflict: (message: string, nextStep?: string) => new AppError({ code: 'CONFLICT', message, nextStep }),
  rateLimit: (message?: string, nextStep?: string) => new AppError({ code: 'RATE_LIMIT', message, nextStep }),
  internal: (message?: string, nextStep?: string) => new AppError({ code: 'INTERNAL', message, nextStep, expose: false }),
};
