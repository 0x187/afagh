import 'server-only';

import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { db, withUserRls } from '@/db';
import { academic_terms, financial_terms, student_ledger } from '@/db/schema';
import { computeTermTuition } from '@/lib/tuition-engine';
import { CREDIT_LEDGER_TYPES, ledgerBalance } from '@/lib/ledger-balance';
import { paymentLog } from './core';

/**
 * ══════════════════════════════════════════════════════════════════════
 *  محاسبهٔ مبلغ پرداخت — منبعِ واحدِ سمت سرور
 * ══════════════════════════════════════════════════════════════════════
 *
 *  ⚠ قاعدهٔ کلیدی: **مبلغ از کلاینت نمی‌آید**. کلاینت فقط «نوع پرداخت»
 *  (`kind`) را می‌فرستد و مبلغِ معتبر اینجا از وضعیت مالیِ دانشجو محاسبه
 *  می‌شود:
 *    • FIXED   → شهریهٔ ثابتِ ترم − پرداختی‌های همان ترم
 *    • ADVANCE → علیالحسابِ مقطع (`degree_level_configs.advanceAmount`)
 *                − پولِ اضافهٔ پرداختیِ همان ترم
 *    • BALANCE → ماندهٔ بدهیِ ترم‌های قبل (قراردادِ علامت: مثبت = بدهی)
 *
 *  قراردادِ علامتِ دفتر (`src/lib/ledger-balance.ts`): مثبت = بدهی.
 *  بنابراین «پرداختیِ ترم» = مجموعِ ردیف‌های اعتباریِ همان ترم.
 *
 *  ── وابستگیِ اختیاری به «موتور سیاست قفل» ──
 *  این ماژول عمداً به `src/lib/enrollment-payment-policy.ts` وابسته نیست تا
 *  مسیرِ پرداخت پیش از آماده‌شدنِ آن سالم بماند. منطقِ «پرداختیِ ترم» و
 *  «علیالحسابِ پرداخت‌شده» عیناً همان قواعدِ قراردادنامه است
 *  (`fixedPaid` / `advancePaid = max(0, paidCurrent − currentFixedTuition)`)،
 *  پس با اضافه‌شدنِ آن موتور فقط باید همین دو تابع جایگزین شوند.
 */

/** انواع پرداختی که دانشجو می‌تواند آغاز کند. */
export type PaymentKind = 'FIXED' | 'ADVANCE' | 'BALANCE';

export const PAYMENT_KINDS: readonly PaymentKind[] = ['FIXED', 'ADVANCE', 'BALANCE'];

/** برچسبِ فارسیِ هر نوع — برای پیام‌های خطا. */
export const PAYMENT_KIND_LABELS: Record<PaymentKind, string> = {
  FIXED: 'شهریهٔ ثابت نیمسال',
  ADVANCE: 'علیالحسابِ مقطع',
  BALANCE: 'ماندهٔ بدهی نیمسال‌های قبل',
};

/** انواعِ «اعتبار» دفتر — پرداخت/تخفیف/پوشش (مانده را کم می‌کنند). */
const CREDIT_SET: ReadonlySet<string> = new Set(CREDIT_LEDGER_TYPES.map((t) => t.toUpperCase()));

export interface PaymentPlan {
  /** مبلغِ نهایی به ریال — همیشه از محاسبهٔ سرور. */
  amount: number;
  /** توضیحِ فارسی — هم در دفتر مالی و هم در صفحهٔ تراکنش‌ها. */
  description: string;
  /** ترمِ تحصیلیِ هدف (ترمِ جاری اگر دانشجو ترمی نفرستاد). */
  termId: number | null;
  /** ترمِ مالیِ هدف. */
  financialTermId: number | null;
}

export type AmountResult = { ok: true; plan: PaymentPlan } | { ok: false; error: string };

/** دامنهٔ نیمسال‌های قابل‌استفاده برای دانشجوی یک دانشگاه (ترمِ سراسری هم هست). */
function termScope(universityId: number | null) {
  return universityId === null
    ? isNull(academic_terms.universityId)
    : or(eq(academic_terms.universityId, universityId), isNull(academic_terms.universityId));
}

/**
 * ترمِ هدف: نیمسالِ خواسته‌شده (اگر متعلق به دانشگاهِ دانشجو باشد) وگرنه
 * نیمسالِ جاریِ دانشگاه و در نهایت تازه‌ترین نیمسال.
 */
async function resolveTargetTerm(
  universityId: number | null,
  requestedTermId: number | null,
): Promise<{ id: number; title: string } | null> {
  if (requestedTermId) {
    const [row] = await db
      .select({ id: academic_terms.id, title: academic_terms.title, universityId: academic_terms.universityId })
      .from(academic_terms)
      .where(eq(academic_terms.id, requestedTermId))
      .limit(1);
    if (!row) return null;
    // 🔒 نیمسالِ دانشگاهِ دیگر قابل‌پرداخت نیست
    if (row.universityId !== null && row.universityId !== universityId) return null;
    return { id: row.id, title: row.title };
  }
  const [current] = await db
    .select({ id: academic_terms.id, title: academic_terms.title })
    .from(academic_terms)
    .where(and(eq(academic_terms.isCurrent, 1), termScope(universityId)))
    .orderBy(sql`"sortOrder" DESC NULLS LAST, "id" DESC`)
    .limit(1);
  if (current) return current;
  const [latest] = await db
    .select({ id: academic_terms.id, title: academic_terms.title })
    .from(academic_terms)
    .where(termScope(universityId))
    .orderBy(desc(academic_terms.id))
    .limit(1);
  return latest ?? null;
}

/**
 * ترمِ مالیِ هدف: خواستهٔ دانشجو (اگر متعلق به دانشگاهش باشد) وگرنه
 * نخستین ترمِ مالیِ فعالِ دانشگاه (همان قاعدهٔ `pos-actions.ts`).
 */
async function resolveFinancialTermId(
  universityId: number | null,
  requested: number | null,
): Promise<number | null> {
  if (universityId === null) return null;
  if (requested && Number.isSafeInteger(requested) && requested > 0) {
    const [row] = await db
      .select({ id: financial_terms.id })
      .from(financial_terms)
      .where(and(eq(financial_terms.id, requested), eq(financial_terms.universityId, universityId)))
      .limit(1);
    if (row) return row.id;
  }
  const [row] = await db
    .select({ id: financial_terms.id })
    .from(financial_terms)
    .where(and(eq(financial_terms.universityId, universityId), eq(financial_terms.isActive, 1)))
    .orderBy(sql`"sortOrder" ASC NULLS LAST`)
    .limit(1);
  return row?.id ?? null;
}

/**
 * مبلغِ علیالحسابِ مقطع — از `degree_level_configs.advanceAmount`.
 *
 * ⚠ این ستون تازه‌افزوده‌شده است (مهاجرتِ سیاستِ قفل). تا وقتی مهاجرت آن
 * روی دیتابیس اعمال نشده باشد، کوئری خطا می‌دهد و مقدارِ صفر برگردانده
 * می‌شود ⇒ مبلغِ «ADVANCE» صفر می‌ماند و پرداختی انجام نمی‌شود
 * (fail-closed: مبلغ هرگز از کلاینت گرفته نمی‌شود).
 */
async function resolveAdvanceRequired(
  degreeLevelId: number | null,
  universityId: number | null,
): Promise<number> {
  if (!degreeLevelId) return 0;
  try {
    const res = await db.execute(sql`
      SELECT "advanceAmount"::text AS "advanceAmount"
      FROM degree_level_configs
      WHERE "id" = ${degreeLevelId}
        AND ("universityId" = ${universityId ?? -1} OR "universityId" IS NULL)
      ORDER BY ("universityId" IS NULL) ASC
      LIMIT 1
    `);
    const raw = (res.rows[0] as { advanceAmount?: string | null } | undefined)?.advanceAmount ?? null;
    const n = Number(raw ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  } catch (e) {
    paymentLog.warn('advance_amount_unavailable', { error: String((e as Error)?.message ?? e) });
    return 0;
  }
}

/**
 * محاسبهٔ مبلغِ پرداخت برای یک دانشجو.
 *
 * @param userId شناسهٔ کاربرِ نشست‌دار — داده‌های دانشجو از مسیرِ RLSِ خودِ
 *               او (`withUserRls`) خوانده می‌شود، نه از اتصالِ مدیر.
 */
export async function computePaymentPlan(params: {
  studentId: number;
  userId: number;
  universityId: number | null;
  degreeLevelId: number | null;
  kind: PaymentKind;
  termId?: number | null;
  financialTermId?: number | null;
}): Promise<AmountResult> {
  const { studentId, userId, universityId, degreeLevelId, kind } = params;

  const term = await resolveTargetTerm(universityId, params.termId ?? null);
  if (params.termId && !term) {
    return { ok: false, error: 'نیمسال انتخابی معتبر نیست یا متعلق به دانشگاه شما نیست.' };
  }
  const termId = term?.id ?? null;
  const financialTermId = await resolveFinancialTermId(universityId, params.financialTermId ?? null);

  // ── دفترِ مالیِ همان دانشجو (RLS-محور) ──
  let ledgerRows: { termId: number | null; transactionType: string | null; amount: string | null }[] = [];
  try {
    ledgerRows = await withUserRls(userId, (tx) =>
      tx
        .select({
          termId: student_ledger.termId,
          transactionType: student_ledger.transactionType,
          amount: student_ledger.amount,
        })
        .from(student_ledger)
        .where(eq(student_ledger.studentId, studentId))
        .limit(5000),
    );
  } catch (e) {
    paymentLog.error('ledger_read_failed', { error: String((e as Error)?.message ?? e) });
    return { ok: false, error: 'خواندن وضعیت مالی شما ممکن نشد؛ لطفاً کمی بعد دوباره تلاش کنید.' };
  }

  /** مجموعِ اعتبار‌های یک ترم (پرداخت/تخفیف/پوشش) — قراردادِ `fixedPaid`. */
  const paidForTerm = (t: number): number =>
    ledgerRows
      .filter((r) => r.termId === t && CREDIT_SET.has(String(r.transactionType ?? '').trim().toUpperCase()))
      .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);

  if (kind === 'BALANCE') {
    // ماندهٔ بدهیِ نیمسال‌های قبل (شامل ردیف‌های بدون ترم) — مثبت = بدهی
    const previousRows = termId
      ? ledgerRows.filter((r) => r.termId === null || r.termId !== termId)
      : ledgerRows;
    const debt = Math.max(0, Math.round(ledgerBalance(previousRows)));
    if (debt <= 0) {
      return { ok: false, error: 'بدهیِ تسویه‌نشده‌ای برای نیمسال‌های قبل ثبت نشده است.' };
    }
    return {
      ok: true,
      plan: {
        amount: debt,
        description: 'پرداخت آنلاین ماندهٔ بدهی نیمسال‌های قبل',
        termId,
        financialTermId,
      },
    };
  }

  if (!termId) {
    return { ok: false, error: 'نیمسال جاری برای شما مشخص نیست؛ مبلغ پرداخت قابل محاسبه نیست.' };
  }

  // شهریهٔ ثابتِ ترم (پس از ضریب نیمسال) — منبعِ واحد: موتورِ شهریه
  let fixedTuition: number;
  try {
    const tuition = await computeTermTuition(studentId, termId, { includeFixed: true });
    fixedTuition = Math.max(0, Math.round(tuition.fixedTuitionAfterCoeff));
  } catch (e) {
    paymentLog.error('term_tuition_failed', { studentId, termId, error: String((e as Error)?.message ?? e) });
    return { ok: false, error: 'محاسبهٔ شهریهٔ نیمسال ممکن نشد؛ لطفاً کمی بعد دوباره تلاش کنید.' };
  }

  const paid = paidForTerm(termId);

  if (kind === 'FIXED') {
    if (fixedTuition <= 0) {
      return { ok: false, error: 'شهریهٔ ثابت برای نیمسال انتخاب‌شده تعیین نشده است؛ لطفاً با مدیر مالی تماس بگیرید.' };
    }
    const amount = Math.max(0, fixedTuition - paid);
    if (amount <= 0) {
      return { ok: false, error: 'شهریهٔ ثابت نیمسال انتخاب‌شده قبلاً پرداخت شده است؛ مبلغی برای پرداخت باقی نمانده است.' };
    }
    return {
      ok: true,
      plan: {
        amount,
        description: `پرداخت آنلاین شهریهٔ ثابت نیمسال «${term?.title ?? termId}»`,
        termId,
        financialTermId,
      },
    };
  }

  // ADVANCE — علیالحسابِ مقطع
  const advanceRequired = await resolveAdvanceRequired(degreeLevelId, universityId);
  if (advanceRequired <= 0) {
    return {
      ok: false,
      error: 'مبلغ علیالحسابِ مقطع در سامانه پیکربندی نشده است؛ لطفاً به مدیر سامانه اطلاع دهید.',
    };
  }
  // پولِ اضافهٔ پرداختیِ ترم جاری = علیالحسابِ پرداخت‌شده
  const advancePaid = Math.max(0, paid - fixedTuition);
  const amount = Math.max(0, advanceRequired - advancePaid);
  if (amount <= 0) {
    return { ok: false, error: 'علیالحسابِ مقطع شما قبلاً پرداخت شده است؛ مبلغی برای پرداخت باقی نمانده است.' };
  }
  return {
    ok: true,
    plan: {
      amount,
      description: `پرداخت آنلاین علیالحسابِ مقطع (نیمسال «${term?.title ?? termId}»)`,
      termId,
      financialTermId,
    },
  };
}
