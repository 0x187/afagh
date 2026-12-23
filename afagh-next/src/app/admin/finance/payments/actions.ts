'use server';

import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  payment_gateways, payment_transactions, student_ledger,
} from '@/db/schema';
import { requireRoleOrPermission } from '@/lib/permissions-enforcer';
import { assertServerActionOrigin } from '@/lib/security';
import { getCurrentUniversity } from '@/lib/university-scope';
import { createLogger } from '@/lib/logger';

/**
 * ══════════════════════════════════════════════════════════════════════
 *  اقدامات مدیر مالی — تراکنش‌ها و درگاه‌های پرداخت آنلاین
 * ══════════════════════════════════════════════════════════════════════
 *
 *  🔒db "تأیید دستی" دقیقاً همانقراردادِ `callback` پرداخت را رعایت میکند:
 *     درجِ **یکبار** در student_ledger با مبلغِ **مثبت** (اعتبار = کاهش بدهی)،
 *     `referenceId = payment_transactions.id`، و قفل سطری تراکنش تا دو مسیر
 *     (callback و تأیید دستی) نتوانند دوبار پول را به دفتر بزنند.
 */
const log = createLogger({ mod: 'admin.payments' });
const ADMIN_GUARD = async () => {
  await requireRoleOrPermission(['ADMIN', 'FINANCE', 'FINANCE_EXPERT'], ['finance:view', 'finance:settings']);
  const og = await assertServerActionOrigin();
  if (!og.ok) return og.error;
  return null;
};

export async function verifyPaymentManually(paymentId: number): Promise<{ ok: boolean; error?: string; already?: boolean }> {
  const denied = await ADMIN_GUARD();
  if (denied) return { ok: false, error: denied };
  if (!Number.isInteger(paymentId) || paymentId <= 0) return { ok: false, error: 'شناسهٔ تراکنش معتبر نیست.' };

  return db.transaction(async (tx) => {
    const [txn] = await tx.select().from(payment_transactions).where(eq(payment_transactions.id, paymentId)).for('update');
    if (!txn) return { ok: false, error: 'تراکنش یافت نشد.' };
    if (txn.status === 'VERIFIED') return { ok: true, already: true };
    if (txn.status === 'CANCELLED' || txn.status === 'FAILED') {
      return { ok: false, error: 'تراکنش لغو/ناموفق را نمیتوان تأیید کرد.' };
    }
    const amount = Math.round(Number(txn.amount) || 0);
    if (amount <= 0) return { ok: false, error: 'مبلغ تراکنش معتبر نیست.' };

    // idempotency: وجود ردیف دفتر با همان مرجع ⇒ فقط وضعیت را تأیید میکنیم
    const [existing] = await tx
      .select({ id: student_ledger.id })
      .from(student_ledger)
      .where(and(
        eq(student_ledger.referenceId, txn.id),
        eq(student_ledger.transactionType, 'PAYMENT'),
      ))
      .limit(1);

    let ledgerId = existing?.id ?? null;
    if (!ledgerId) {
      const [row] = await tx.insert(student_ledger).values({
        studentId: txn.studentId,
        universityId: txn.universityId,
        termId: txn.termId,
        financialTermId: txn.financialTermId,
        transactionType: 'PAYMENT',
        // قرارداد علامت دفتر: پرداخت = اعتبار با مبلغ مثبت (تراز را کم میکند)
        amount: String(amount),
        description: `${txn.description ?? 'پرداخت آنلاین شهریه'} — تأیید دستی تراکنش #${txn.id}`,
        referenceId: txn.id,
        depositType: 'ONLINE',
        depositDate: new Date(),
      }).returning({ id: student_ledger.id });
      ledgerId = row?.id ?? null;
    }
    if (!ledgerId) return { ok: false, error: 'ثبت در دفتر مالی ممکن نشد.' };

    await tx.update(payment_transactions)
      .set({ status: 'VERIFIED', verifiedAt: new Date(), ledgerTxnId: ledgerId, gatewayStatus: 'MANUAL_VERIFY' })
      .where(eq(payment_transactions.id, txn.id));

    log.info('manual_verified', { paymentId: txn.id, studentId: txn.studentId, amount });
    return { ok: true };
  });
}

export async function cancelPayment(paymentId: number): Promise<{ ok: boolean; error?: string }> {
  const denied = await ADMIN_GUARD();
  if (denied) return { ok: false, error: denied };
  if (!Number.isInteger(paymentId) || paymentId <= 0) return { ok: false, error: 'شناسهٔ تراکنش معتبر نیست.' };
  const [txn] = await db.select().from(payment_transactions).where(eq(payment_transactions.id, paymentId)).limit(1);
  if (!txn) return { ok: false, error: 'تراکنش یافت نشد.' };
  if (txn.status !== 'INITIATED' && txn.status !== 'REDIRECTED') {
    return { ok: false, error: 'فقط تراکنش معلق قابل ابطال است.' };
  }
  await db.update(payment_transactions)
    .set({ status: 'CANCELLED', gatewayStatus: 'MANUAL_CANCEL' })
    .where(eq(payment_transactions.id, paymentId));
  log.info('manual_cancelled', { paymentId });
  return { ok: true };
}

export async function saveGateway(input: {
  id?: number;
  code: string;
  title: string;
  isActive: boolean;
  isSandbox: boolean;
  config: string;
}): Promise<{ ok: boolean; error?: string }> {
  const denied = await ADMIN_GUARD();
  if (denied) return { ok: false, error: denied };
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni?.id) return { ok: false, error: 'دانشگاه جاری مشخص نیست.' };
  const code = String(input.code ?? '').trim().toUpperCase();
  const title = String(input.title ?? '').trim();
  if (!/^[A-Z0-9_]{2,40}$/.test(code)) return { ok: false, error: 'کد درگاه فقط حروف لاتین، عدد و زیرخط (۲ تا ۴۰ کاراکتر) مجاز است.' };
  if (!title) return { ok: false, error: 'عنوان درگاه الزامی است.' };
  let config: Record<string, unknown>;
  try {
    const parsed = JSON.parse(input.config || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
    config = parsed as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'تنظیمات درگاه باید JSON معتبر باشد.' };
  }
  const values = {
    universityId: uni.id,
    code,
    title,
    isActive: input.isActive ? 1 : 0,
    isSandbox: input.isSandbox ? 1 : 0,
    config,
    updatedAt: new Date(),
  };
  if (input.id && Number.isInteger(input.id) && input.id > 0) {
    const [row] = await db.update(payment_gateways).set(values)
      .where(and(eq(payment_gateways.id, input.id), eq(payment_gateways.universityId, uni.id)))
      .returning({ id: payment_gateways.id });
    if (!row) return { ok: false, error: 'درگاه یافت نشد.' };
  } else {
    await db.insert(payment_gateways).values({ ...values, createdAt: new Date() })
      .onConflictDoUpdate({
        target: [payment_gateways.universityId, payment_gateways.code],
        set: values,
      });
  }
  log.info('gateway_saved', { code, universityId: uni.id });
  return { ok: true };
}
