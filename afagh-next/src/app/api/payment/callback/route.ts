import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { payment_gateways, payment_transactions, student_ledger } from '@/db/schema';
import { appendAudit } from '@/lib/audit';
import { getGatewayAdapter, resolveGatewayAdapter } from '@/lib/payment-gateway';
import { maskPan, paymentLog } from '../_lib/core';

export const dynamic = 'force-dynamic';

/**
 * ══════════════════════════════════════════════════════════════════════
 *  GET /api/payment/callback — بازگشتِ درگاه پرداخت (بدون نشست)
 * ══════════════════════════════════════════════════════════════════════
 *
 *  پارامتر‌ها: `Authority`/`authority` و `Status`/`status`.
 *  خروجی: ریدایرکت به `/student/finance?pay=success|failed|cancelled&ref=<id>`.
 *
 *  🔒 idempotency: پیش از درجِ دفتر، هم وضعیتِ تراکنش و هم وجودِ ردیفِ دفتر با
 *     همان `referenceId` بررسی می‌شود ⇒ بازگشتِ دوبارهٔ درگاه پول را دوباره
 *     کسر نمی‌کند.
 *
 *  ⚠ قراردادِ علامتِ دفتر مالی (`src/lib/ledger-balance.ts`): مثبت = بدهی،
 *     پس «پرداخت» یک ردیفِ **اعتبار** با مبلغِ مثبت است — دقیقاً همان کاری
 *     که `recordLedgerAction` با نوع `PAYMENT` می‌کند.
 */

/** وضعیت‌هایی که یعنی درگاه پرداخت را لغو کرده است. */
const CANCEL_STATUSES = new Set([
  'NOK', 'CANCEL', 'CANCELLED', 'CANCELED', 'FAILED', 'FAIL', 'ERROR', 'DECLINED',
]);

/** نوعِ آداپتور — از خودِ ماژولِ درگاه گرفته می‌شود (قراردادِ مشترک). */
type GatewayAdapter = NonNullable<ReturnType<typeof getGatewayAdapter>>;

function redirectToFinance(req: NextRequest, params: Record<string, string>): NextResponse {
  const target = new URL('/student/finance', req.url);
  for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
  return NextResponse.redirect(target);
}

/**
 * آداپتورِ متناظر با تراکنش: اگر ردیفِ درگاهِ واقعی دارد، همان کد استفاده
 * می‌شود؛ وگرنه آداپتورِ فعالِ دانشگاه (که ممکن است از تنظیمات ساخته شده
 * باشد) به کار می‌رود.
 */
async function resolveAdapter(txn: { universityId: number; gatewayId: number }) {
  if (txn.gatewayId > 0) {
    const [row] = await db
      .select({ code: payment_gateways.code })
      .from(payment_gateways)
      .where(eq(payment_gateways.id, txn.gatewayId))
      .limit(1);
    if (row) {
      const adapter = getGatewayAdapter(row.code);
      if (adapter) return { adapter };
    }
  }
  const resolved = await resolveGatewayAdapter(txn.universityId);
  if ('error' in resolved) return null;
  return { adapter: resolved.adapter };
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const authority = (url.searchParams.get('Authority') ?? url.searchParams.get('authority') ?? '').trim();
  const gwStatus = (url.searchParams.get('Status') ?? url.searchParams.get('status') ?? '').trim();

  if (!authority) {
    paymentLog.warn('payment_callback_without_authority');
    return redirectToFinance(req, { pay: 'failed' });
  }

  let found;
  try {
    const [row] = await db
      .select()
      .from(payment_transactions)
      .where(eq(payment_transactions.authority, authority))
      .limit(1);
    found = row;
  } catch (e) {
    paymentLog.error('payment_callback_lookup_failed', { error: String((e as Error)?.message ?? e) });
    return redirectToFinance(req, { pay: 'failed' });
  }
  if (!found) {
    paymentLog.warn('payment_callback_unknown_authority');
    return redirectToFinance(req, { pay: 'failed' });
  }
  // const ⇒ نگه‌داشتِ narrowing درونِ closureها
  const txn = found;

  const ref = String(txn.id);

  // ── لغو از سمت درگاه (Status=NOK و ...) ──
  if (gwStatus && CANCEL_STATUSES.has(gwStatus.toUpperCase())) {
    if (txn.status !== 'VERIFIED') {
      await db
        .update(payment_transactions)
        .set({ status: 'CANCELLED', gatewayStatus: gwStatus.slice(0, 50), updatedAt: new Date() })
        .where(eq(payment_transactions.id, txn.id));
    }
    return redirectToFinance(req, { pay: 'cancelled', ref });
  }

  // ── idempotency (۱): تراکنش پیش‌تر تأیید شده است ──
  if (txn.status === 'VERIFIED') {
    return redirectToFinance(req, { pay: 'success', ref });
  }

  let adapterInfo: { adapter: GatewayAdapter } | null = null;
  try {
    adapterInfo = await resolveAdapter(txn);
  } catch (e) {
    paymentLog.error('payment_adapter_resolve_failed', { txnId: txn.id, error: String((e as Error)?.message ?? e) });
    adapterInfo = null;
  }
  if (!adapterInfo) {
    await db
      .update(payment_transactions)
      .set({ status: 'FAILED', updatedAt: new Date() })
      .where(eq(payment_transactions.id, txn.id));
    return redirectToFinance(req, { pay: 'failed', ref });
  }

  const adapter = adapterInfo.adapter;
  const amount = Number(txn.amount);

  // ── استعلام از درگاه ──
  let verify: Awaited<ReturnType<typeof adapter.verify>>;
  try {
    verify = await adapter.verify({ authority, amount, status: gwStatus || null });
  } catch (e) {
    paymentLog.error('payment_verify_failed', { txnId: txn.id, error: String((e as Error)?.message ?? e) });
    verify = { ok: false, status: 'EXCEPTION', error: 'استعلام از درگاه پرداخت ممکن نشد.' };
  }

  if (!verify.ok) {
    await db
      .update(payment_transactions)
      .set({
        status: 'FAILED',
        gatewayStatus: (verify.status ?? '').slice(0, 50) || null,
        updatedAt: new Date(),
      })
      .where(eq(payment_transactions.id, txn.id));
    try {
      await db.transaction((tx) =>
        appendAudit(tx, {
          action: 'PAYMENT_VERIFY_FAILED',
          entityType: 'payment_transactions',
          entityId: txn.id,
          details: JSON.stringify({ amount, gatewayStatus: verify.status ?? null }),
        }),
      );
    } catch (e) {
      paymentLog.warn('payment_audit_failed', { action: 'PAYMENT_VERIFY_FAILED', error: String((e as Error)?.message ?? e) });
    }
    return redirectToFinance(req, { pay: 'failed', ref });
  }

  // ── ثبتِ idempotent در دفتر مالی + تأیید تراکنش (اتمیک) ──
  try {
    await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(payment_transactions)
        .where(eq(payment_transactions.id, txn.id))
        .limit(1)
        .for('update');
      if (!locked) return;

      // idempotency (۲): تراکنش در همین تراکنش تأیید شده است
      if (locked.status === 'VERIFIED') return;

      // idempotency (۳): ردیفِ دفتر با همین مرجع از قبل ثبت شده است
      const [existingLedger] = await tx
        .select({ id: student_ledger.id })
        .from(student_ledger)
        .where(
          and(
            eq(student_ledger.referenceId, locked.id),
            eq(student_ledger.studentId, locked.studentId),
            eq(student_ledger.transactionType, 'PAYMENT'),
          ),
        )
        .limit(1);
      if (existingLedger) {
        await tx
          .update(payment_transactions)
          .set({
            status: 'VERIFIED',
            ledgerTxnId: existingLedger.id,
            verifiedAt: locked.verifiedAt ?? new Date(),
            updatedAt: new Date(),
          })
          .where(eq(payment_transactions.id, locked.id));
        return;
      }

      const [ledgerRow] = await tx
        .insert(student_ledger)
        .values({
          universityId: locked.universityId,
          studentId: locked.studentId,
          termId: locked.termId,
          financialTermId: locked.financialTermId,
          transactionType: 'PAYMENT',
          // پرداخت = اعتبار ⇒ مبلغِ مثبت (قراردادِ `ledgerBalance`: مثبت = بدهی)
          amount: String(amount),
          description: `پرداخت آنلاین — ${locked.description ?? 'شهریه'} (تراکنش #${locked.id})`,
          referenceId: locked.id,
          depositType: 'ONLINE',
          depositDate: new Date(),
        })
        .returning({ id: student_ledger.id });

      await tx
        .update(payment_transactions)
        .set({
          status: 'VERIFIED',
          bankRefId: verify.refId ? String(verify.refId).slice(0, 50) : null,
          cardPan: maskPan(verify.cardPan),
          gatewayStatus: (verify.status ?? '').slice(0, 50) || null,
          verifiedAt: new Date(),
          ledgerTxnId: ledgerRow.id,
          updatedAt: new Date(),
        })
        .where(eq(payment_transactions.id, locked.id));

      await appendAudit(tx, {
        action: 'PAYMENT_VERIFIED',
        entityType: 'payment_transactions',
        entityId: locked.id,
        details: JSON.stringify({
          studentId: locked.studentId,
          amount,
          ledgerTxnId: ledgerRow.id,
          gatewayStatus: verify.status ?? null,
        }),
      });
    });
  } catch (e) {
    paymentLog.error('payment_ledger_write_failed', { txnId: txn.id, error: String((e as Error)?.message ?? e) });
    return redirectToFinance(req, { pay: 'failed', ref });
  }

  return redirectToFinance(req, { pay: 'success', ref });
}
