import 'server-only';

import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { payment_gateways } from '@/db/schema';
import { getBool, getPaymentCallbackUrl, getSetting } from '@/lib/settings';
import { MAX_RIALS } from '@/lib/money';
import { createLogger } from '@/lib/logger';

// ══════════════════════════════════════════════════════════════════════
//  لایهٔ درگاه پرداخت آنلاین
//
//  سه قطعه دارد:
//   ۱) آداپتور‌ها (MOCK و ZARINPAL) که با درگاه حرف می‌زنند
//   ۲) شروع تراکنش  (start) → نشانی ریدایرکت + Authority
//   ۳) تأیید       (verify) → نتیجهٔ نهایی پرداخت
//
//  ⚠ واحد مبلغ: همه‌جا **ریال**. مبلغی که به این ماژول داده می‌شود و
//    مبلغی که به درگاه فرستاده می‌شود هر دو ریال است (سازگار با
//    `student_ledger` و ستون `payment_transactions.amount`).
//    اگر جایی تومان داشتید، پیش از فراخوانی این ماژول ×۱۰ کنید.
//
//  ⚠ نشت اطلاعات: هیچ کلید/کد درگاهی (merchant/terminal/apiKey/pin) هرگز
//    در متن خطایی که به کلاینت می‌رود ظاهر نمی‌شود؛ پیام‌های خام درگاه
//    هم پیش از نمایش از این رشته‌ها پاک می‌شوند.
// ══════════════════════════════════════════════════════════════════════

const log = createLogger({ mod: 'payment-gateway' });

// ── انواع قرارداد (قرارداد مشترک §۳) ────────────────────────────────

export interface GatewayRequest {
  /** مبلغ به ریال */
  amount: number;
  description: string;
  /** شناسهٔ تراکنش در سامانه (Authority برای MOCK از همین ساخته می‌شود) */
  orderId: string;
  /** نشانی بازگشت (callback) که درگاه پس از پرداخت به آن می‌آید */
  callbackUrl: string;
  mobile?: string | null;
  email?: string | null;
}

export type GatewayStartResult =
  | { ok: true; redirectUrl: string; authority: string }
  | { ok: false; error: string };

export type GatewayVerifyResult =
  | { ok: true; status: string; message?: string; refId?: string; cardPan?: string }
  | { ok: false; status: string; error: string };

export interface PaymentGatewayAdapter {
  /** کد درگاه: 'ZARINPAL' | 'MOCK' | ... */
  code: string;
  /** آیا درگاه با تنظیمات فعلی قابل استفاده است؟ */
  isConfigured(): Promise<boolean>;
  /** شروع تراکنش → نشانی ریدایرکت و Authority */
  start(req: GatewayRequest): Promise<GatewayStartResult>;
  /** تأیید تراکنش پس از بازگشت از درگاه */
  verify(p: { authority: string; amount: number; status?: string | null }): Promise<GatewayVerifyResult>;
}

/** پیکربندی یک درگاه — از ردیف `payment_gateways.config` یا از تنظیمات سامانه */
export interface GatewayConfig {
  /** شناسهٔ پذیرنده‌ای که واقعاً به درگاه فرستاده می‌شود */
  merchantId?: string | null;
  terminalId?: string | null;
  callbackUrl?: string | null;
  apiKey?: string | null;
  pin?: string | null;
  isSandbox?: boolean | null;
}

/** نتیجهٔ resolveGatewayAdapter */
export interface ResolvedGateway {
  adapter: PaymentGatewayAdapter;
  /** شناسهٔ ردیف `payment_gateways` — صفر یعنی از تنظیمات ساخته شده */
  gatewayId: number;
  code: string;
  /** 'database' = از ردیف ذخیره‌شده، 'settings' = از تنظیمات سامانه */
  source?: 'database' | 'settings';
  /** توضیح فارسی برای مصرف‌کننده (مثلاً نبودِ درگاه ذخیره‌شده) */
  notice?: string;
}

export type ResolveGatewayResult = ResolvedGateway | { error: string };

// ── ثابت‌های درگاه ────────────────────────────────────────────────────

const ZARINPAL_API_BASE = 'https://api.zarinpal.com';
const ZARINPAL_SANDBOX_BASE = 'https://sandbox.zarinpal.com';
/** مهلت ارتباط با درگاه (۱۵ ثانیه) */
const GATEWAY_TIMEOUT_MS = 15_000;
/** حداکثر طول توضیح پرداخت در درگاه */
const MAX_DESCRIPTION = 255;

// ══════════════════════════════════════════════════════════════════════
//  نرمال‌سازی و اعتبارسنجی مبلغ
// ══════════════════════════════════════════════════════════════════════

export type GatewayAmountResult =
  | { ok: true; amount: number }
  | { ok: false; error: string };

/**
 * مبلغ پرداخت را به ریالِ صحیح تبدیل می‌کند یا پیام فارسیِ خطا می‌دهد.
 *
 * چرا سخت‌گیرانه: مبلغی که به درگاه می‌رود باید دقیقاً همان مبلغی باشد که
 * در `payment_transactions` ثبت می‌شود؛ مبلغِ اعشاری یا صفر/منفی باعث
 * اختلاف در تأیید (verify) و درخواست‌های ناموفق می‌شود.
 *
 * @param amount مبلغ خام (ریال)
 */
export function normalizeGatewayAmount(amount: unknown): GatewayAmountResult {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return { ok: false, error: 'مبلغ پرداخت نامعتبر است — مبلغ باید یک عدد (به ریال) باشد.' };
  }
  if (!Number.isInteger(amount)) {
    return { ok: false, error: 'مبلغ پرداخت نامعتبر است — مبلغ باید عدد صحیح و بدون اعشار (به ریال) باشد.' };
  }
  if (amount <= 0) {
    return { ok: false, error: 'مبلغ پرداخت باید بزرگ‌تر از صفر باشد.' };
  }
  if (amount > MAX_RIALS) {
    return {
      ok: false,
      error: `مبلغ پرداخت بیشتر از حد مجاز سامانه (${MAX_RIALS.toLocaleString('fa-IR')} ریال) است.`,
    };
  }
  return { ok: true, amount };
}

// ══════════════════════════════════════════════════════════════════════
//  ابزار‌های کمکی
// ══════════════════════════════════════════════════════════════════════

/** افزودن پارامتر‌های پرس‌وجو به نشانی (اگر از قبل پرس‌وجو دارد، با & اضافه می‌شود) */
function withQuery(base: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return base.includes('?') ? `${base}&${qs}` : `${base}?${qs}`;
}

/** حذف هر رشتهٔ حساس از متن پیام درگاه (کلید/کد هرگز به کلاینت نشت نکند) */
function redact(text: string, secrets: (string | null | undefined)[]): string {
  let out = text;
  for (const s of secrets) {
    const v = (s ?? '').trim();
    if (v.length >= 4) out = out.split(v).join('***');
  }
  return out;
}

/** پیام خطای درگاه را از ساختار‌های مختلف پاسخ ZarinPal بیرون می‌کشد */
function gatewayMessage(json: any): string {
  const candidates: unknown[] = [
    json?.data?.errors?.message,
    Array.isArray(json?.data?.errors) ? json?.data?.errors?.[0]?.message : undefined,
    json?.data?.message,
    json?.errors?.message,
    Array.isArray(json?.errors) ? json?.errors?.[0]?.message : undefined,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

/** کد خطای درگاه (اگر عدد یا رشته باشد) به‌صورت رشته */
function gatewayCode(json: any): string | null {
  const code = json?.data?.code;
  return typeof code === 'number' || typeof code === 'string' ? String(code) : null;
}

// ══════════════════════════════════════════════════════════════════════
//  آداپتور MOCK — همیشه موفق (تست/دمو)
// ══════════════════════════════════════════════════════════════════════

function createMockAdapter(): PaymentGatewayAdapter {
  return {
    code: 'MOCK',

    async isConfigured() {
      return true;
    },

    async start(req: GatewayRequest): Promise<GatewayStartResult> {
      const amount = normalizeGatewayAmount(req.amount);
      if (!amount.ok) return { ok: false, error: amount.error };

      const callbackUrl = String(req.callbackUrl ?? '').trim();
      if (!callbackUrl) {
        return { ok: false, error: 'نشانی بازگشت از درگاه پرداخت مشخص نشده است.' };
      }
      const orderId = String(req.orderId ?? '').trim();
      if (!orderId) {
        return { ok: false, error: 'شناسهٔ تراکنش پرداخت مشخص نشده است.' };
      }

      const authority = `MOCK-${orderId}`;
      return {
        ok: true,
        authority,
        redirectUrl: withQuery(callbackUrl, { Authority: authority, Status: 'OK' }),
      };
    },

    async verify(p): Promise<GatewayVerifyResult> {
      const amount = normalizeGatewayAmount(p.amount);
      if (!amount.ok) return { ok: false, status: 'FAILED', error: amount.error };

      const authority = String(p.authority ?? '').trim();
      if (!authority) {
        return { ok: false, status: 'FAILED', error: 'شناسهٔ پرداخت (Authority) از درگاه دریافت نشد.' };
      }

      return {
        ok: true,
        status: 'OK',
        message: 'پرداخت آزمایشی با موفقیت تأیید شد.',
        refId: authority,
      };
    },
  };
}

// ══════════════════════════════════════════════════════════════════════
//  آداپتور ZARINPAL — REST واقعی
// ══════════════════════════════════════════════════════════════════════

function createZarinpalAdapter(config: GatewayConfig = {}): PaymentGatewayAdapter {
  /**
   * پیکربندی مؤثر: مقدار صریح (ردیف درگاه) وگرنه مقدار تنظیمات سامانه.
   * کلیدی که در ردیف درگاه نیست `undefined` است و از تنظیمات خوانده می‌شود.
   */
  async function effectiveConfig(): Promise<GatewayConfig> {
    const [merchantId, terminalId, callbackUrl, sandbox] = await Promise.all([
      getSetting('PAY_MERCHANT_ID').catch(() => ''),
      getSetting('PAY_TERMINAL_ID').catch(() => ''),
      getPaymentCallbackUrl().catch(() => ''),
      getBool('PAY_SANDBOX').catch(() => true),
    ]);
    return {
      // قرارداد مشترک §۳: `merchant_id = PAY_TERMINAL_ID || PAY_MERCHANT_ID`
      merchantId: config.merchantId ?? (terminalId.trim() || merchantId.trim()),
      terminalId: config.terminalId ?? terminalId,
      callbackUrl: config.callbackUrl ?? callbackUrl,
      apiKey: config.apiKey ?? null,
      pin: config.pin ?? null,
      isSandbox: config.isSandbox ?? sandbox,
    };
  }

  function baseUrl(cfg: GatewayConfig): string {
    return cfg.isSandbox ? ZARINPAL_SANDBOX_BASE : ZARINPAL_API_BASE;
  }

  /** درگاه StartPay برای ساخت لینک ریدایرکت وقتی خودِ درگاه لینک نمی‌دهد */
  function startPayUrl(cfg: GatewayConfig, authority: string): string {
    const base = cfg.isSandbox ? ZARINPAL_SANDBOX_BASE : 'https://www.zarinpal.com';
    return `${base}/pg/StartPay/${authority}`;
  }

  return {
    code: 'ZARINPAL',

    async isConfigured() {
      const cfg = await effectiveConfig();
      return String(cfg.merchantId ?? '').trim().length > 0;
    },

    async start(req: GatewayRequest): Promise<GatewayStartResult> {
      const amount = normalizeGatewayAmount(req.amount);
      if (!amount.ok) return { ok: false, error: amount.error };

      const cfg = await effectiveConfig();
      const merchantId = String(cfg.merchantId ?? '').trim();
      if (!merchantId) {
        return {
          ok: false,
          error: 'درگاه پرداخت پیکربندی نشده است — شناسهٔ پذیرنده یا ترمینال برای درگاه ثبت نشده است.',
        };
      }

      const callbackUrl = String(req.callbackUrl ?? '').trim() || String(cfg.callbackUrl ?? '').trim();
      if (!callbackUrl) {
        return { ok: false, error: 'نشانی بازگشت از درگاه پرداخت مشخص نشده است.' };
      }

      const body: Record<string, unknown> = {
        merchant_id: merchantId,
        amount: amount.amount,
        callback_url: callbackUrl,
        description: String(req.description ?? '').slice(0, MAX_DESCRIPTION),
      };
      const email = String(req.email ?? '').trim();
      const mobile = String(req.mobile ?? '').trim();
      if (email || mobile) {
        body.metadata = { ...(email ? { email } : {}), ...(mobile ? { mobile } : {}) };
      }

      let json: any;
      try {
        const res = await fetch(`${baseUrl(cfg)}/pg/v4/payment/request.json`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
          cache: 'no-store',
          signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
        });
        json = await res.json().catch(() => null);
        if (!res.ok) {
          log.warn('payment_gateway_start_failed', { gateway: 'ZARINPAL', httpStatus: res.status });
          return {
            ok: false,
            error: 'درگاه پرداخت پاسخ مناسبی برنگرداند. لطفاً چند دقیقه بعد دوباره تلاش کنید.',
          };
        }
      } catch (e) {
        log.error('payment_gateway_start_network_error', { gateway: 'ZARINPAL', err: e });
        return {
          ok: false,
          error: 'ارتباط با درگاه پرداخت برقرار نشد. لطفاً اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.',
        };
      }

      if (json?.data?.code === 100) {
        const authority = String(json?.data?.authority ?? '').trim();
        if (!authority) {
          log.error('payment_gateway_start_no_authority', { gateway: 'ZARINPAL' });
          return {
            ok: false,
            error: 'درگاه پرداخت شناسهٔ تراکنش برنگرداند. لطفاً دوباره تلاش کنید.',
          };
        }
        const redirectUrl =
          typeof json?.data?.redirect_url === 'string' && json.data.redirect_url.trim()
            ? json.data.redirect_url.trim()
            : startPayUrl(cfg, authority);
        return { ok: true, redirectUrl, authority };
      }

      const rawMsg = gatewayMessage(json);
      const code = gatewayCode(json);
      log.warn('payment_gateway_start_rejected', { gateway: 'ZARINPAL', code });
      return {
        ok: false,
        error: rawMsg
          ? `درگاه پرداخت درخواست را نپذیرفت: ${redact(rawMsg, [merchantId, cfg.terminalId, cfg.apiKey, cfg.pin])}`
          : 'درگاه پرداخت درخواست را نپذیرفت. لطفاً کمی بعد دوباره تلاش کنید.',
      };
    },

    async verify(p): Promise<GatewayVerifyResult> {
      const amount = normalizeGatewayAmount(p.amount);
      if (!amount.ok) return { ok: false, status: 'FAILED', error: amount.error };

      const authority = String(p.authority ?? '').trim();
      if (!authority) {
        return { ok: false, status: 'FAILED', error: 'شناسهٔ پرداخت (Authority) از درگاه دریافت نشد.' };
      }

      // وضعیت برگشتیِ ناموفق (مثل NOK) یعنی کاربر پرداخت را لغو کرده یا درگاه
      // پرداخت را ناموفق اعلام کرده است — نیازی به تماس با API درگاه نیست.
      const returned = String(p.status ?? '').trim().toUpperCase();
      if (returned && returned !== 'OK') {
        return {
          ok: false,
          status: returned,
          error: 'پرداخت توسط کاربر لغو شد یا در درگاه پرداخت ناموفق بود.',
        };
      }

      const cfg = await effectiveConfig();
      const merchantId = String(cfg.merchantId ?? '').trim();
      if (!merchantId) {
        return {
          ok: false,
          status: 'FAILED',
          error: 'درگاه پرداخت پیکربندی نشده است — شناسهٔ پذیرنده یا ترمینال برای درگاه ثبت نشده است.',
        };
      }

      let json: any;
      try {
        const res = await fetch(`${baseUrl(cfg)}/pg/v4/payment/verify.json`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ merchant_id: merchantId, amount: amount.amount, authority }),
          cache: 'no-store',
          signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
        });
        json = await res.json().catch(() => null);
        if (!res.ok) {
          log.warn('payment_gateway_verify_failed', { gateway: 'ZARINPAL', httpStatus: res.status });
          return {
            ok: false,
            status: 'FAILED',
            error: 'درگاه پرداخت پاسخ مناسبی برنگرداند. لطفاً چند دقیقه بعد دوباره تلاش کنید.',
          };
        }
      } catch (e) {
        log.error('payment_gateway_verify_network_error', { gateway: 'ZARINPAL', err: e });
        return {
          ok: false,
          status: 'FAILED',
          error: 'ارتباط با درگاه پرداخت برقرار نشد. لطفاً اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.',
        };
      }

      if (json?.data?.code === 100) {
        const refId = json?.data?.ref_id != null ? String(json.data.ref_id) : undefined;
        const cardPan = typeof json?.data?.card_pan === 'string' ? json.data.card_pan : undefined;
        return {
          ok: true,
          status: 'OK',
          message: 'پرداخت با موفقیت تأیید شد.',
          ...(refId ? { refId } : {}),
          ...(cardPan ? { cardPan } : {}),
        };
      }

      const rawMsg = gatewayMessage(json);
      const code = gatewayCode(json);
      log.warn('payment_gateway_verify_rejected', { gateway: 'ZARINPAL', code });
      return {
        ok: false,
        status: code ?? 'FAILED',
        error: rawMsg
          ? `تأیید پرداخت در درگاه انجام نشد: ${redact(rawMsg, [merchantId, cfg.terminalId, cfg.apiKey, cfg.pin])}`
          : 'تأیید پرداخت در درگاه انجام نشد. اگر مبلغ از حساب شما کسر شده است، با امور مالی دانشگاه تماس بگیرید.',
      };
    },
  };
}

// ══════════════════════════════════════════════════════════════════════
//  کارخانهٔ آداپتور‌ها
// ══════════════════════════════════════════════════════════════════════

/** ساخت آداپتور با پیکربندی صریح (ردیف `payment_gateways`) */
function adapterForCode(code: string, config?: GatewayConfig): PaymentGatewayAdapter | null {
  const norm = String(code ?? '').trim().toUpperCase();
  if (norm === 'MOCK') return createMockAdapter();
  if (norm === 'ZARINPAL') return createZarinpalAdapter(config ?? {});
  return null;
}

/**
 * آداپتور یک کد درگاه — بدون پیکربندی صریح (تنظیمات سامانه خوانده می‌شود).
 *
 * @param code کد درگاه؛ 'ZARINPAL' و 'MOCK' پشتیبانی می‌شوند
 * @returns آداپتور، یا `null` برای کد ناشناخته
 */
export function getGatewayAdapter(code: string): PaymentGatewayAdapter | null {
  return adapterForCode(code);
}

/** کلید‌های متداول در JSON پیکربندی درگاه */
const CONFIG_KEYS = {
  merchantId: ['merchantId', 'merchant_id', 'mid', 'MID', 'merchant'],
  terminalId: ['terminalId', 'terminal_id', 'tid', 'TID', 'terminal'],
  callbackUrl: ['callbackUrl', 'callback_url', 'callback', 'returnUrl', 'return_url'],
  apiKey: ['apiKey', 'api_key', 'key', 'secret'],
  pin: ['pin', 'Pin', 'PIN'],
  isSandbox: ['isSandbox', 'is_sandbox', 'sandbox', 'sandboxMode'],
};

/** مقدار رشته‌ای از پیکربندی — اگر نبود `undefined` (تا از تنظیمات خوانده شود) */
function pickString(src: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = src[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

/** مقدار بولی از پیکربندی — اگر نبود `undefined` */
function pickBool(src: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const k of keys) {
    const v = src[k];
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number' && (v === 0 || v === 1)) return v === 1;
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase();
      if (['1', 'true', 'yes', 'on'].includes(s)) return true;
      if (['0', 'false', 'no', 'off'].includes(s)) return false;
    }
  }
  return undefined;
}

/** `config` درگاه هم می‌تواند آبجکت باشد و هم رشتهٔ JSON */
function parseConfig(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      /* پیکربندی خراب ⇒ خالی در نظر گرفته می‌شود */
    }
  }
  return {};
}

/** ردیف فعالِ درگاه برای یک دانشگاه: بیشترین `sortOrder` و سپس کمترین `id` */
async function findActiveGateway(universityId: number) {
  try {
    const rows = await db
      .select()
      .from(payment_gateways)
      .where(and(eq(payment_gateways.universityId, universityId), eq(payment_gateways.isActive, 1)))
      .orderBy(sql`"sortOrder" DESC NULLS LAST`, asc(payment_gateways.id))
      .limit(1);
    return rows[0] ?? null;
  } catch (e) {
    log.error('payment_gateway_list_failed', { err: e });
    return null;
  }
}

/**
 * آداپتور درگاه پرداختِ دانشگاه.
 *
 * ترتیب تصمیم:
 *   ۱) ردیف فعالِ `payment_gateways` همین دانشگاه (بیشترین `sortOrder`،
 *      سپس کمترین `id`)
 *   ۲) اگر ردیفی نبود ولی تنظیمات سامانه شناسهٔ پذیرنده/ترمینال دارد ⇒
 *      آداپتور «تنظیماتی» با `gatewayId = 0`
 *   ۳) وگرنه ⇒ خطای فارسیِ قابل نمایش به دانشجو
 *
 * @param universityId شناسهٔ دانشگاه (اگر نباشد، فقط تنظیمات سامانه بررسی می‌شود)
 */
export async function resolveGatewayAdapter(universityId?: number | null): Promise<ResolveGatewayResult> {
  // ── تنظیمات سامانه (پشتیبان مسیر «بدون درگاه ذخیره‌شده») ────────────
  const [providerRaw, settingMerchantId, settingTerminalId, settingCallbackUrl, settingSandbox] =
    await Promise.all([
      getSetting('PAY_PROVIDER').catch(() => ''),
      getSetting('PAY_MERCHANT_ID').catch(() => ''),
      getSetting('PAY_TERMINAL_ID').catch(() => ''),
      getPaymentCallbackUrl().catch(() => ''),
      getBool('PAY_SANDBOX').catch(() => true),
    ]);

  let row: Awaited<ReturnType<typeof findActiveGateway>> = null;
  if (typeof universityId === 'number' && Number.isFinite(universityId) && universityId > 0) {
    row = await findActiveGateway(universityId);
  }

  if (row) {
    const cfgRaw = parseConfig(row.config);
    // کلیدی که در `config` ردیف نیست `undefined` می‌ماند تا از تنظیمات سامانه خوانده شود.
    const rowMerchantId = pickString(cfgRaw, CONFIG_KEYS.merchantId);
    const rowTerminalId = pickString(cfgRaw, CONFIG_KEYS.terminalId);
    const cfg: GatewayConfig = {
      // ردیفِ دانشگاه مقدم است؛ در هر سطح «ترمینال» بر «پذیرنده» مقدم
      // (قرارداد مشترک §۳: `merchant_id = PAY_TERMINAL_ID || PAY_MERCHANT_ID`)
      merchantId:
        rowTerminalId || rowMerchantId || settingTerminalId.trim() || settingMerchantId.trim() || null,
      terminalId: rowTerminalId ?? settingTerminalId,
      callbackUrl: pickString(cfgRaw, CONFIG_KEYS.callbackUrl) ?? settingCallbackUrl,
      apiKey: pickString(cfgRaw, CONFIG_KEYS.apiKey) ?? null,
      pin: pickString(cfgRaw, CONFIG_KEYS.pin) ?? null,
      // sandbox صریحِ ردیف بر تنظیمات سراسری مقدم است.
      isSandbox: pickBool(cfgRaw, CONFIG_KEYS.isSandbox) ?? row.isSandbox === 1,
    };
    const adapter = adapterForCode(row.code, cfg);
    if (!adapter) {
      return {
        error: `درگاه «${row.title || row.code}» در سامانه پشتیبانی نمی‌شود. لطفاً با پشتیبانی سامانه تماس بگیرید.`,
      };
    }
    return { adapter, gatewayId: row.id, code: adapter.code, source: 'database' };
  }

  // ── مسیر تنظیمات سامانه ──────────────────────────────────────────────
  const provider = String(providerRaw ?? '').trim().toUpperCase() || 'ZARINPAL';
  const cfg: GatewayConfig = {
    merchantId: settingTerminalId.trim() || settingMerchantId.trim() || null,
    terminalId: settingTerminalId || null,
    callbackUrl: settingCallbackUrl || null,
    apiKey: null,
    pin: null,
    isSandbox: settingSandbox,
  };

  const hasMerchant = provider === 'MOCK' || String(cfg.merchantId ?? '').trim().length > 0;
  if (!hasMerchant) {
    return {
      error:
        'درگاه پرداخت پیکربندی نشده است. لطفاً از پنل مدیر ← «تنظیمات ← درگاه پرداخت» شناسهٔ پذیرنده و ترمینال را وارد کنید، ' +
        'یا در بخش «درگاه‌های پرداخت» یک درگاه فعال برای دانشگاه تعریف کنید.',
    };
  }

  const adapter = adapterForCode(provider, cfg);
  if (!adapter) {
    return {
      error:
        `درگاه «${provider}» در سامانه پشتیبانی نمی‌شود. در حال حاضر فقط درگاه‌های «ZARINPAL» و «MOCK» فعال هستند؛ ` +
        'لطفاً با پشتیبانی سامانه تماس بگیرید.',
    };
  }

  return {
    adapter,
    gatewayId: 0,
    code: adapter.code,
    source: 'settings',
    notice:
      'هیچ درگاه ذخیره‌شده‌ای برای این دانشگاه تعریف نشده است؛ تنظیمات عمومی سامانه (PAY_*) مبنای پرداخت قرار گرفت.',
  };
}
