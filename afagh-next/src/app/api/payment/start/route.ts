import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { payment_gateways, payment_transactions } from '@/db/schema';
import { getSessionUser, getStudentByUser, requireRole, type SessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { requestClientIp } from '@/lib/request-context';
import { appendAudit } from '@/lib/audit';
import { getPaymentCallbackUrl } from '@/lib/settings';
import { MAX_RIALS } from '@/lib/money';
import { resolveGatewayAdapter } from '@/lib/payment-gateway';
import { fail, internalErrorMessage, isNextRedirect, paymentLog, toEnDigits } from '../_lib/core';
import { PAYMENT_KINDS, computePaymentPlan, type PaymentKind } from '../_lib/amount';
import { jsonObjectSchema, parseJsonBody } from '@/lib/api-validation';

export const dynamic = 'force-dynamic';

/**
 * ══════════════════════════════════════════════════════════════════════
 *  POST /api/payment/start — آغاز پرداخت آنلاین شهریه
 * ══════════════════════════════════════════════════════════════════════
 *
 *  ورودی:  { kind: 'FIXED' | 'ADVANCE' | 'BALANCE', termId?, financialTermId?,
 *            payerName?, payerMobile?, payerEmail? }
 *  خروجی:  { ok: true, redirectUrl, ref, amount, description }
 *           یا { ok: false, error: '<پیام فارسی>' }
 *
 *  🔒 مبلغ هرگز از کلاینت گرفته نمی‌شود؛ کلاینت فقط «نوع» را می‌فرستد و
 *     مبلغِ معتبر از وضعیت مالیِ دانشجو محاسبه می‌شود (`_lib/amount.ts`).
 */

const MOBILE_RE = /^09\d{9}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type StartBody = {
  kind?: unknown;
  termId?: unknown;
  financialTermId?: unknown;
  /** مبلغِ دلخواهِ دانشجو (اختیاری) — فقط برای پرداختِ جزئی؛ سقفش مبلغِ محاسبه‌شده است. */
  amount?: unknown;
  payerName?: unknown;
  payerMobile?: unknown;
  payerEmail?: unknown;
};

function parseKind(v: unknown): PaymentKind | null {
  const k = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return (PAYMENT_KINDS as readonly string[]).includes(k) ? (k as PaymentKind) : null;
}

/** شناسهٔ اختیاریِ مثبت — نبودنش خطا نیست، ولی مقدارِ نامعتبر خطا هست. */
function parseOptionalId(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (v === undefined || v === null || v === '') return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) return { ok: false };
  return { ok: true, value: n };
}

/**
 * مبلغِ اختیاریِ ریالی — فقط عددِ صحیحِ مثبت. رشتهٔ عددی هم پذیرفته می‌شود
 * (کلاینت ممکن است رقمِ فارسی/جداکننده بفرستد، ولی اینجا فقط مقدارِ خالص
 * معتبر است). نبودنش یعنی «مبلغِ کاملِ محاسبه‌شده».
 */
function parseOptionalAmount(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (v === undefined || v === null || v === '') return { ok: true, value: null };
  const n = typeof v === 'string' ? Number(v.trim()) : Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) return { ok: false };
  return { ok: true, value: n };
}

/** متنِ اختیاری با سقف طول — مقدارِ غیررشته‌ای نادیده گرفته می‌شود. */
function parseOptionalText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, max);
}

/**
 * ستون `gatewayId` در `payment_transactions` NOT NULL و دارای قیدِ خارجی به
 * `payment_gateways` است؛ ولی `resolveGatewayAdapter` وقتی ردیفِ درگاهی برای
 * دانشگاه تعریف نشده، آداپتورِ تنظیمات را با `gatewayId = 0` برمی‌گرداند.
 * در آن حالت یک ردیفِ درگاهِ هم‌کد برای دانشگاه بازیابی (یا ساخته) می‌شود تا
 * قیدِ دیتابیس رعایت شود؛ آداپتورِ فعال همچنان همان آداپتورِ تنظیمات است.
 */
async function resolveGatewayRowId(universityId: number, code: string): Promise<number | null> {
  if (!code) return null;
  const find = async (): Promise<number | null> => {
    const [row] = await db
      .select({ id: payment_gateways.id })
      .from(payment_gateways)
      .where(and(eq(payment_gateways.universityId, universityId), eq(payment_gateways.code, code)))
      .limit(1);
    return row?.id ?? null;
  };
  const existing = await find();
  if (existing) return existing;
  try {
    const [row] = await db
      .insert(payment_gateways)
      .values({ universityId, code, title: code, isActive: 1, isSandbox: 1, config: {} })
      .onConflictDoNothing({ target: [payment_gateways.universityId, payment_gateways.code] })
      .returning({ id: payment_gateways.id });
    if (row) return row.id;
  } catch (e) {
    paymentLog.warn('gateway_row_autocreate_failed', { code, error: String((e as Error)?.message ?? e) });
  }
  return find();
}

/** ثبتِ حسابرسی — خطای لاگ نباید جریانِ پرداخت را متوقف کند. */
async function auditPayment(
  actorUserId: number | null,
  action: string,
  entityId: number,
  details: Record<string, unknown>,
): Promise<void> {
  try {
    await db.transaction((tx) =>
      appendAudit(tx, {
        actorUserId,
        action,
        entityType: 'payment_transactions',
        entityId,
        details: JSON.stringify(details),
      }),
    );
  } catch (e) {
    paymentLog.warn('payment_audit_failed', { action, entityId, error: String((e as Error)?.message ?? e) });
  }
}

/**
 * گاردِ نشستِ دانشجو — فقط دانشجوی واردشده.
 *
 * `requireRole` برای نبودِ نشست یا نقشِ نادرست «redirect» پرتاب می‌کند؛ در
 * مسیرِ API این باید به پاسخِ JSON تبدیل شود (همان الگوی
 * `src/app/api/admin/finance/base-data/route.ts`).
 */
async function guardStudent(): Promise<SessionUser | null> {
  const session = await getSessionUser();
  if (!session) return null;
  try {
    return await requireRole(['STUDENT']);
  } catch (e) {
    if (!isNextRedirect(e)) {
      paymentLog.warn('payment_start_guard_failed', { error: String((e as Error)?.message ?? e) });
    }
    return null;
  }
}

export async function POST(req: NextRequest) {
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  const user = await guardStudent();
  if (!user) {
    const session = await getSessionUser();
    return session
      ? fail('این بخش فقط برای دانشجویان در دسترس است.', 403)
      : fail('برای آغاز پرداخت آنلاین باید وارد سامانه شوید.', 401);
  }

  const parsed = await parseJsonBody(req, jsonObjectSchema, {
    message: 'بدنهٔ درخواست نامعتبر است.',
  });
  if (!parsed.ok) return fail('بدنهٔ درخواست نامعتبر است.', 400);
  const body: StartBody = parsed.data;

  // ── اعتبارسنجی ورودی ──
  const kind = parseKind(body.kind);
  if (!kind) {
    return fail('نوع پرداخت نامعتبر است؛ یکی از «شهریهٔ ثابت»، «علیالحساب مقطع» یا «ماندهٔ بدهی» را انتخاب کنید.', 400);
  }

  const termId = parseOptionalId(body.termId);
  if (!termId.ok) return fail('شناسهٔ نیمسال نامعتبر است.', 400);
  const financialTermId = parseOptionalId(body.financialTermId);
  if (!financialTermId.ok) return fail('شناسهٔ نیمسال مالی نامعتبر است.', 400);
  const requestedAmount = parseOptionalAmount(body.amount);
  if (!requestedAmount.ok) return fail('مبلغ پرداخت نامعتبر است؛ یک عددِ مثبت وارد کنید.', 400);

  const payerName = parseOptionalText(body.payerName, 100);
  const payerMobileRaw = parseOptionalText(body.payerMobile, 20);
  const payerEmail = parseOptionalText(body.payerEmail, 100);
  let payerMobile: string | null = null;
  if (payerMobileRaw) {
    const normalized = toEnDigits(payerMobileRaw).replace(/[\s-]/g, '');
    if (!MOBILE_RE.test(normalized)) {
      return fail('شمارهٔ موبایل پرداخت‌کننده معتبر نیست؛ مثال: ۰۹۱۲۰۰۰۰۰۰۰', 400);
    }
    payerMobile = normalized;
  }
  if (payerEmail && !EMAIL_RE.test(payerEmail)) {
    return fail('نشانی ایمیل پرداخت‌کننده معتبر نیست.', 400);
  }

  // ── دانشجوی خودِ کاربر (نه هر دانشجویی) ──
  const student = await getStudentByUser(user.id);
  if (!student) {
    return fail('پروندهٔ دانشجویی برای این حساب یافت نشد؛ امکان پرداخت آنلاین وجود ندارد.', 403);
  }
  const universityId = student.universityId ?? null;
  if (!universityId) {
    return fail('دانشگاهِ دانشجو مشخص نیست؛ امکان پرداخت آنلاین وجود ندارد.', 400);
  }

  // ── مبلغِ معتبر از سمت سرور ──
  let planResult;
  try {
    planResult = await computePaymentPlan({
      studentId: student.id,
      userId: user.id,
      universityId,
      degreeLevelId: student.degreeLevelId,
      kind,
      termId: termId.value,
      financialTermId: financialTermId.value,
    });
  } catch (e) {
    paymentLog.error('payment_plan_failed', { error: String((e as Error)?.message ?? e) });
    return fail(internalErrorMessage('محاسبهٔ مبلغ پرداخت'), 500);
  }
  if (!planResult.ok) return fail(planResult.error, 400);

  const plan = planResult.plan;
  // 🔒 سقفِ مبلغ همیشه مبلغِ محاسبه‌شدهٔ سرور است؛ دانشجو فقط می‌تواند
  // کم‌تر بپردازد (پرداخت جزئی). callback مبلغِ واقعیِ تراکنش را به دفتر می‌زند.
  const amount = requestedAmount.value ?? plan.amount;
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_RIALS) {
    return fail('مبلغ پرداخت نامعتبر است؛ لطفاً دوباره تلاش کنید.', 400);
  }
  if (amount > plan.amount) {
    return fail(`مبلغ واردشده از سقفِ قابل پرداخت (${plan.amount.toLocaleString('fa-IR')} ریال) بیشتر است.`, 400);
  }
  const isPartial = amount < plan.amount;
  const description = isPartial
    ? `${plan.description} — پرداخت جزئی`
    : plan.description;

  // ── درگاه پرداخت ──
  let resolved: Awaited<ReturnType<typeof resolveGatewayAdapter>>;
  try {
    resolved = await resolveGatewayAdapter(universityId);
  } catch (e) {
    paymentLog.error('gateway_resolve_failed', { error: String((e as Error)?.message ?? e) });
    return fail(internalErrorMessage('اتصال به درگاه پرداخت'), 500);
  }
  if ('error' in resolved) return fail(resolved.error, 400);

  const { adapter, gatewayId, code } = resolved;

  let configured = false;
  try {
    configured = await adapter.isConfigured();
  } catch {
    configured = false;
  }
  if (!configured) {
    return fail('درگاه پرداخت پیکربندی نشده است؛ لطفاً به مدیر سامانه اطلاع دهید.', 400);
  }

  const gatewayRowId = gatewayId > 0 ? gatewayId : await resolveGatewayRowId(universityId, code);
  if (!gatewayRowId) {
    return fail('درگاه پرداخت پیکربندی نشده است؛ لطفاً به مدیر سامانه اطلاع دهید.', 400);
  }

  // ── ردیفِ تراکنش (status=INITIATED) ──
  const clientIp = await requestClientIp();
  const userAgent = (req.headers.get('user-agent') ?? '').slice(0, 300) || null;
  // `authority` در دیتابیس NOT NULL+UNIQUE است ولی فقط پس از `start` معلوم می‌شود؛
  // تا آن لحظه یک مرجعِ موقتِ یکتا می‌نویسیم و بعداً با مرجعِ واقعی جایگزین می‌شود.
  const placeholderAuthority = `PEND-${Date.now()}-${randomUUID().slice(0, 8)}`;

  let txnId: number;
  try {
    const [row] = await db
      .insert(payment_transactions)
      .values({
        universityId,
        studentId: student.id,
        termId: plan.termId,
        financialTermId: plan.financialTermId,
        gatewayId: gatewayRowId,
        authority: placeholderAuthority,
        amount: String(amount),
        description,
        status: 'INITIATED',
        payerName: payerName || null,
        payerMobile,
        payerEmail: payerEmail || null,
        clientIp,
        userAgent,
      })
      .returning({ id: payment_transactions.id });
    txnId = row.id;
  } catch (e) {
    paymentLog.error('payment_txn_create_failed', { error: String((e as Error)?.message ?? e) });
    return fail(internalErrorMessage('ثبت تراکنش پرداخت'), 500);
  }

  // ── آغاز پرداخت در درگاه ──
  let callbackUrl: string;
  try {
    callbackUrl = await getPaymentCallbackUrl();
  } catch {
    callbackUrl = new URL('/api/payment/callback', req.url).toString();
  }

  let startResult: Awaited<ReturnType<typeof adapter.start>>;
  try {
    startResult = await adapter.start({
      amount,
      description,
      orderId: String(txnId),
      callbackUrl,
      mobile: payerMobile,
      email: payerEmail || null,
    });
  } catch (e) {
    paymentLog.error('gateway_start_failed', { txnId, code, error: String((e as Error)?.message ?? e) });
    startResult = { ok: false, error: 'ارتباط با درگاه پرداخت برقرار نشد؛ لطفاً چند لحظه بعد دوباره تلاش کنید.' };
  }

  if (!startResult.ok) {
    await db
      .update(payment_transactions)
      .set({ status: 'FAILED', gatewayStatus: 'START_FAILED', updatedAt: new Date() })
      .where(eq(payment_transactions.id, txnId));
    await auditPayment(user.id, 'PAYMENT_START_FAILED', txnId, { amount, planAmount: plan.amount, isPartial, kind, gatewayCode: code });
    return fail(startResult.error, 400);
  }

  try {
    await db
      .update(payment_transactions)
      .set({ status: 'REDIRECTED', authority: startResult.authority, updatedAt: new Date() })
      .where(eq(payment_transactions.id, txnId));
  } catch (e) {
    paymentLog.error('payment_authority_update_failed', { txnId, error: String((e as Error)?.message ?? e) });
    await db
      .update(payment_transactions)
      .set({ status: 'FAILED', updatedAt: new Date() })
      .where(eq(payment_transactions.id, txnId));
    return fail(internalErrorMessage('ثبت مرجع پرداخت در سامانه'), 500);
  }

  await auditPayment(user.id, 'PAYMENT_STARTED', txnId, {
    amount,
    planAmount: plan.amount,
    isPartial,
    kind,
    gatewayCode: code,
    termId: plan.termId,
    financialTermId: plan.financialTermId,
  });

  return NextResponse.json({
    ok: true,
    redirectUrl: startResult.redirectUrl,
    ref: txnId,
    amount,
    description,
  });
}
