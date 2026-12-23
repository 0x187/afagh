import 'server-only';

import { and, eq, or, isNull, sql } from 'drizzle-orm';
import { db } from '@/db';
import { academic_terms, degree_level_configs, students, student_ledger } from '@/db/schema';
import { getSetting } from '@/lib/settings';
import { ledgerBalance, CREDIT_LEDGER_TYPES } from '@/lib/ledger-balance';
import { computeTermTuition } from '@/lib/tuition-engine';

/**
 * ══════════════════════════════════════════════════════════════════════
 *  موتور «سیاست قفل مالی انتخاب واحد» — یک منبعِ حقیقت برای هر چهار مدل
 * ══════════════════════════════════════════════════════════════════════
 *
 *  دانشگاه‌ها قفلِ انتخاب واحد را با سیاست‌های متفاوتی اعمال می‌کنند:
 *   • FIXED_TUITION        — شهریهٔ ثابتِ همان ترم باید پرداخت شده باشد.
 *   • ADVANCE_BY_DEGREE    — مبلغِ علیالحسابِ مقطعِ دانشجو باید پرداخت شده باشد.
 *   • PREVIOUS_DEBT_AND_NEW— بدهیِ ترم‌های قبل تا آستانه تسویه + (ثابت یا علیالحسابِ ترم جدید).
 *   • NONE                 — بدون قفلِ پرداخت؛ رفتارِ کلاسیک (تسویه‌حسابِ دستیِ ادمین + آستانهٔ بدهی).
 *
 *  قراردادِ علامت (`src/lib/ledger-balance.ts`): مثبت = بدهی؛ ردیفِ پرداخت
 *  با مبلغِ **مثبت** ذخیره می‌شود و تراز را کم می‌کند. پس:
 *   • previousDebt = ledgerBalance(ردیف‌های خارج از ترم جاری)
 *   • fixedPaid    = مجموعِ ردیف‌های اعتباریِ ترم جاری (PAYMENT/CREDIT/…)
 *   • advancePaid  = max(0, fixedPaid − currentFixedTuition) — پولِ اضافه = علیالحساب
 *
 *  در سیاست‌های غیر-NONE، الزامِ «تسویه‌حسابِ دستیِ ادمین» حذف می‌شود — چون هدف
 *  دقیقاً این است که پرداختِ خودِ دانشجو انتخاب واحد را فعال کند. آستانهٔ بدهی
 *  (`ENROLLMENT_DEBT_THRESHOLD`) در همهٔ سیاست‌ها به‌عنوان نگهبانِ سراسری می‌ماند.
 */

export type EnrollmentPaymentPolicy =
  | 'NONE'
  | 'FIXED_TUITION'
  | 'ADVANCE_BY_DEGREE'
  | 'PREVIOUS_DEBT_AND_NEW';

const POLICIES: readonly EnrollmentPaymentPolicy[] = ['NONE', 'FIXED_TUITION', 'ADVANCE_BY_DEGREE', 'PREVIOUS_DEBT_AND_NEW'];

/** برچسبِ فارسیِ هر سیاست — برای بنر دانشجو و پنل ادمین. */
export const PAYMENT_POLICY_LABELS: Record<EnrollmentPaymentPolicy, string> = {
  NONE: 'بدون قفل مالی (تسویه‌حساب دستی)',
  FIXED_TUITION: 'پرداخت شهریهٔ ثابت همان ترم',
  ADVANCE_BY_DEGREE: 'پرداخت علیالحسابِ مقطع',
  PREVIOUS_DEBT_AND_NEW: 'تسویهٔ بدهی قبلی + شهریهٔ ثابت یا علیالحسابِ جدید',
};

export interface PaymentPolicyState {
  policy: EnrollmentPaymentPolicy;
  allowed: boolean;
  error: string | null;
  previousDebt: number;
  currentFixedTuition: number;
  advanceRequired: number;
  advancePaid: number;
  fixedPaid: number;
  requiredAmount: number;
  universityId: number | null;
}

const fa = (n: number) => Math.round(n).toLocaleString('fa-IR');

/** انواعِ اعتبارِ دفتر (کاهش بدهی) — مبلغِ مثبت ذخیره می‌شود. */
const CREDIT_SET: ReadonlySet<string> = new Set(CREDIT_LEDGER_TYPES.map((t) => t.toUpperCase()));

type LedgerRow = { termId: number | null; transactionType: string | null; amount: number | string | null };

/**
 * تابعِ خالصِ ارزیابی — بدون DB؛ واحدِ تستِ واحد.
 * ورودی‌ها همان مقادیری است که لایهٔ DB از دفتر/شهریه/مقطع می‌خواند.
 */
export function evaluatePaymentPolicy(input: {
  policy: EnrollmentPaymentPolicy;
  previousDebt: number;
  currentFixedTuition: number;
  advanceRequired: number;
  fixedPaid: number;
  advancePaid: number;
  debtThreshold: number;
}): PaymentPolicyState {
  const { policy, previousDebt, currentFixedTuition, advanceRequired, fixedPaid, advancePaid, debtThreshold } = input;
  const base: PaymentPolicyState = {
    policy,
    allowed: true,
    error: null,
    previousDebt: Math.max(0, Math.round(previousDebt)),
    currentFixedTuition: Math.max(0, Math.round(currentFixedTuition)),
    advanceRequired: Math.max(0, Math.round(advanceRequired)),
    advancePaid: Math.max(0, Math.round(advancePaid)),
    fixedPaid: Math.max(0, Math.round(fixedPaid)),
    requiredAmount: 0,
    universityId: null,
  };

  if (policy === 'NONE') return base;

  const debtOk = base.previousDebt <= Math.max(0, Math.round(debtThreshold));
  const fixedOk = base.currentFixedTuition > 0 && base.fixedPaid >= base.currentFixedTuition;
  const advanceOk = base.advanceRequired > 0 && base.advancePaid >= base.advanceRequired;

  if (policy === 'FIXED_TUITION') {
    if (base.currentFixedTuition <= 0) {
      // شهریهٔ ثابتِ ترم صفر است ⇒ قفلی نیست
      return { ...base, allowed: debtOk, requiredAmount: 0 };
    }
    base.requiredAmount = Math.max(0, base.currentFixedTuition - base.fixedPaid);
    if (!debtOk) {
      base.allowed = false;
      base.error = `ماندهٔ بدهیِ نیمسال‌های قبل شما (${fa(base.previousDebt)} ریال) بیش از حدِ مجاز (${fa(debtThreshold)} ریال) است. ابتدا آن را تسویه کنید.`;
    } else if (!fixedOk) {
      base.allowed = false;
      base.error = `برای فعال شدن انتخاب واحد باید ${fa(base.requiredAmount)} ریال از شهریهٔ ثابتِ این ترم را پرداخت کنید (پرداخت‌شده: ${fa(base.fixedPaid)} از ${fa(base.currentFixedTuition)} ریال). از کارتابل «امور مالی و شهریه» پرداخت آنلاین را انجام دهید.`;
    }
    return base;
  }

  if (policy === 'ADVANCE_BY_DEGREE') {
    if (base.advanceRequired <= 0) {
      // علیالحسابِ مقطع تعریف نشده ⇒ قفلی اعمال نمی‌شود (fail-openِ عمدی با پیام به ادمین در لاگ)
      return { ...base, allowed: debtOk, requiredAmount: 0 };
    }
    base.requiredAmount = Math.max(0, base.advanceRequired - base.advancePaid);
    if (!debtOk) {
      base.allowed = false;
      base.error = `ماندهٔ بدهیِ نیمسال‌های قبل شما (${fa(base.previousDebt)} ریال) بیش از حدِ مجاز (${fa(debtThreshold)} ریال) است. ابتدا آن را تسویه کنید.`;
    } else if (!advanceOk) {
      base.allowed = false;
      base.error = `برای فعال شدن انتخاب واحد باید مبلغِ علیالحسابِ مقطع شما (${fa(base.advanceRequired)} ریال) پرداخت شود (پرداخت‌شده: ${fa(base.advancePaid)} ریال). از کارتابل «امور مالی و شهریه» پرداخت آنلاین را انجام دهید.`;
    }
    return base;
  }

  // PREVIOUS_DEBT_AND_NEW — بدهی قبلی + (ثابت یا علیالحسابِ جدید)
  base.requiredAmount = Math.max(
    0,
    Math.max(base.advanceRequired - base.advancePaid, base.currentFixedTuition - base.fixedPaid),
  );
  if (!debtOk) {
    base.allowed = false;
    base.error = `ماندهٔ بدهیِ نیمسال‌های قبل شما (${fa(base.previousDebt)} ریال) بیش از حدِ مجاز (${fa(debtThreshold)} ریال) است. ابتدا آن را تسویه کنید.`;
    return base;
  }
  if (!fixedOk && !advanceOk) {
    base.allowed = false;
    const needFixed = base.currentFixedTuition > 0 ? `شهریهٔ ثابتِ این ترم (${fa(base.currentFixedTuition)} ریال)` : null;
    const needAdvance = base.advanceRequired > 0 ? `علیالحسابِ مقطع (${fa(base.advanceRequired)} ریال)` : null;
    const what = [needFixed, needAdvance].filter(Boolean).join(' یا ');
    base.error = `برای فعال شدن انتخاب واحد باید ${what || 'شهریهٔ ترم'} را پرداخت کنید. از کارتابل «امور مالی و شهریه» پرداخت آنلاین را انجام دهید.`;
  }
  return base;
}

/**
 * سیاستِ فعال — از تنظیمات؛ مقدارِ ناشناخته/خالی ⇒ NONE (رفتارِ امروز حفظ می‌شود).
 */
export async function getEnrollmentPaymentPolicy(_universityId?: number | null): Promise<EnrollmentPaymentPolicy> {
  const raw = (await getSetting('ENROLLMENT_PAYMENT_POLICY').catch(() => 'NONE')) ?? 'NONE';
  const v = String(raw).trim().toUpperCase() as EnrollmentPaymentPolicy;
  return POLICIES.includes(v) ? v : 'NONE';
}

/** علیالحسابِ مقطع — ردیفِ هم‌دانشگاه ترجیح دارد، وگرنه ردیفِ سراسری. */
async function resolveAdvanceRequired(degreeLevelId: number | null, universityId: number | null): Promise<number> {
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
  } catch {
    // ستون هنوز مهاجرت نشده ⇒ ۰ (بدون قفلِ علیالحساب)
    return 0;
  }
}

/**
 * ارزیابیِ کاملِ سیاست برای یک دانشجو — لایهٔ DB.
 * در فراخوانی از گیتِ انتخاب واحد، `termId` ترمِ ارائهٔ هدف است.
 */
export async function evaluateEnrollmentPaymentPolicy(params: {
  studentId: number;
  termId: number;
  universityId?: number | null;
}): Promise<PaymentPolicyState> {
  const { studentId, termId } = params;
  const universityId = params.universityId ?? null;
  const policy = await getEnrollmentPaymentPolicy(universityId);

  const [stu] = await db
    .select({ degreeLevelId: students.degreeLevelId, universityId: students.universityId })
    .from(students)
    .where(eq(students.id, studentId))
    .limit(1);
  const uni = stu?.universityId ?? universityId;
  const thresholdRaw = await getSetting('ENROLLMENT_DEBT_THRESHOLD').catch(() => '0');
  const debtThreshold = Math.max(0, Number(thresholdRaw ?? 0) || 0);

  const rows = (await db
    .select({ termId: student_ledger.termId, transactionType: student_ledger.transactionType, amount: student_ledger.amount })
    .from(student_ledger)
    .where(eq(student_ledger.studentId, studentId))
    .limit(5000)) as LedgerRow[];

  const previousRows = rows.filter((r) => r.termId === null || r.termId !== termId);
  const previousDebt = Math.max(0, Math.round(ledgerBalance(previousRows)));

  const currentFixedTuition = Math.max(
    0,
    Math.round((await computeTermTuition(studentId, termId, { includeFixed: true })).fixedTuitionAfterCoeff || 0),
  );

  const fixedPaid = rows
    .filter((r) => r.termId === termId && CREDIT_SET.has(String(r.transactionType ?? '').trim().toUpperCase()))
    .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);

  const advanceRequired = await resolveAdvanceRequired(stu?.degreeLevelId ?? null, uni);
  const advancePaid = Math.max(0, Math.round(fixedPaid - currentFixedTuition));

  return evaluatePaymentPolicy({
    policy,
    previousDebt,
    currentFixedTuition,
    advanceRequired,
    fixedPaid,
    advancePaid,
    debtThreshold,
  });
}

/** ترمِ جاریِ دانشگاه — برای صفحاتِ ادمین و پیش‌نمایشِ سیاست. */
export async function resolveCurrentTermId(universityId: number | null): Promise<number | null> {
  const scope = universityId === null
    ? isNull(academic_terms.universityId)
    : or(eq(academic_terms.universityId, universityId), isNull(academic_terms.universityId));
  const [current] = await db
    .select({ id: academic_terms.id })
    .from(academic_terms)
    .where(and(eq(academic_terms.isCurrent, 1), scope))
    .orderBy(sql`"sortOrder" DESC NULLS LAST, "id" DESC`)
    .limit(1);
  if (current) return current.id;
  const [latest] = await db
    .select({ id: academic_terms.id })
    .from(academic_terms)
    .where(scope)
    .orderBy(sql`"id" DESC`)
    .limit(1);
  return latest?.id ?? null;
}
