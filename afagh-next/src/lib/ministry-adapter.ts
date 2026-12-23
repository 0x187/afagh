import 'server-only';

import {
  MINISTRY_TIMEOUT_MS,
  isTimeoutError,
  ministryReasonLabel,
  ministryStatusLabel,
  normalizeMinistryResponse,
  resolveAdapterConfig,
  toPersianMinistryError,
  type MinistryAdapterConfig,
  type MinistryQueryResult,
} from '@/lib/ministry-adapter-core';

export type MinistryAdapterStatus = {
  enabled: boolean;
  label: string;
  reasonLabel: string;
  /** فقط وجود/عدم وجود - بدون مقدار. */
  basePresent: boolean;
  /** فقط وجود/عدم وجود - بدون مقدار. */
  keyPresent: boolean;
};

function readConfig(): MinistryAdapterConfig {
  // فقط خواندن env؛ مقدار هرگز به خروجی/لاگ راه نمی‌یابد.
  return resolveAdapterConfig({
    MINISTRY_API_BASE: process.env.MINISTRY_API_BASE,
    MINISTRY_API_KEY: process.env.MINISTRY_API_KEY,
  });
}

/**
 * وضعیت ایمن آداپتر برای نمایش در UI.
 * هیچ مقدار محرمانه‌ای برنمی‌گرداند.
 */
export function getMinistryAdapterStatus(): MinistryAdapterStatus {
  const config = readConfig();
  return {
    enabled: config.enabled,
    label: ministryStatusLabel(config),
    reasonLabel: ministryReasonLabel(config.reason),
    basePresent: config.basePresent,
    keyPresent: config.keyPresent,
  };
}

export type MinistryQueryOptions = {
  /** بدنهٔ درخواست (JSON). ممکن است شامل شناسه‌های حساس باشد؛ لاگ/ذخیره نمی‌شود. */
  body?: unknown;
  /** متد HTTP؛ پیش‌فرض POST. */
  method?: 'POST' | 'GET';
  /** مهلت سفارشی (ms)؛ به سقف امن محدود می‌شود. */
  timeoutMs?: number;
  /**
   * تزریق fetch برای تست‌های واحد ایزوله (اختیاری).
   * در استفادهٔ عادی ارسال نشود.
   */
  fetchImpl?: typeof fetch;
};

function clampTimeout(ms: number | undefined): number {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return MINISTRY_TIMEOUT_MS;
  return Math.min(Math.max(1000, Math.floor(ms)), MINISTRY_TIMEOUT_MS);
}

/**
 * استعلام وزارت (پیکربندی‌گیت‌شده).
 * قفل چندلایه: config.enabled → base موجود → key موجود → fetch با timeout.
 * - بدون env: DISABLED و هیچ درخواست شبکه‌ای.
 * - بدون retry.
 * - بدون ذخیرهٔ داده.
 * - بدون لاگ/افشای secret یا PII.
 */
export async function queryMinistry(options: MinistryQueryOptions = {}): Promise<MinistryQueryResult> {
  const config = readConfig();

  // قفل ۱: غیرفعال بودن پیکربندی
  if (!config.enabled) {
    return { ok: false, code: 'DISABLED', error: toPersianMinistryError(null, 'DISABLED') };
  }

  // قفل ۲ و ۳: بررسی صریح وجود base/key (بدون استفاده از مقدار در پیام خطا)
  const base = process.env.MINISTRY_API_BASE?.trim();
  const key = process.env.MINISTRY_API_KEY?.trim();
  if (!base) {
    return { ok: false, code: 'INVALID_CONFIG', error: toPersianMinistryError(null, 'INVALID_CONFIG') };
  }
  if (!key) {
    return { ok: false, code: 'INVALID_CONFIG', error: toPersianMinistryError(null, 'INVALID_CONFIG') };
  }

  // ساخت URL فقط از env (هیچ endpoint واقعی هاردکد نشده)
  let endpoint: URL;
  try {
    endpoint = new URL(base);
  } catch {
    return { ok: false, code: 'INVALID_CONFIG', error: toPersianMinistryError(null, 'INVALID_CONFIG') };
  }

  const method = options.method === 'GET' ? 'GET' : 'POST';
  const timeoutMs = clampTimeout(options.timeoutMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const fetchFn = options.fetchImpl ?? fetch;

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    // کلید فقط در هدر ارسال می‌شود؛ هرگز لاگ/برگشت داده نمی‌شود.
    headers.Authorization = `Bearer ${key}`;

    const init: RequestInit = {
      method,
      headers,
      signal: controller.signal,
      cache: 'no-store',
    };

    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      // بدنه فقط به سرویس ارسال می‌شود؛ ذخیره/لاگ نمی‌شود.
      init.body = JSON.stringify(options.body ?? {});
    }

    const res = await fetchFn(endpoint.toString(), init);

    if (!res.ok) {
      // بدنهٔ خطا خوانده نمی‌شود (ممکن است حاوی داده حساس باشد)؛ فقط کد وضعیت HTTP.
      return {
        ok: false,
        code: 'HTTP_ERROR',
        error: toPersianMinistryError(null, 'HTTP_ERROR'),
      };
    }

    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      return { ok: false, code: 'BAD_RESPONSE', error: toPersianMinistryError(null, 'BAD_RESPONSE') };
    }

    // فقط پاکت نرمال‌شده و ایمن برگردانده می‌شود.
    return { ok: true, data: normalizeMinistryResponse(parsed) };
  } catch (err) {
    if (isTimeoutError(err)) {
      return { ok: false, code: 'TIMEOUT', error: toPersianMinistryError(err, 'TIMEOUT') };
    }
    // پیام خام خطا (که ممکن است URL/جزئیات داخلی داشته باشد) برگردانده نمی‌شود.
    return { ok: false, code: 'NETWORK', error: toPersianMinistryError(err) };
  } finally {
    clearTimeout(timer);
  }
}
