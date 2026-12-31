import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms, course_modes, student_ledger, student_term_states, students, tuition_rules,
} from '@/db/schema';
import { appendAudit } from '@/lib/audit';
import { tuitionAppliesForMode } from '@/lib/finance-rules';
import { resolveTuitionRule, ratesOf } from '@/lib/tuition-resolver';
import { termTypeOf } from '@/lib/tuition-rules';
import {
  computeLeaveCharge,
  computeWithdrawalCharge,
  getLeaveWithdrawalRules,
  type TuitionCharge,
  type WithdrawalUnits,
} from '@/lib/leave-tuition';

/**
 * اتصال فرمولِ «مرخصی/انصراف» به صدورِ واقعی فاکتور (`TUITION_CHARGE`).
 *
 * چرا این ماژول:
 *   فرمولِ تعریف‌شده در پنل «تعاریف موتور مالی» (`leave-tuition.ts`) تاکنون
 *   فقط خالص و نمایشی بود. اینجا همان فرمول را به **مبلغی که واقعاً در دفتر
 *   مالی (`student_ledger`) شارژ می‌شود** وصل می‌کند:
 *     • وضعیت نیمسال از `student_term_states` خوانده می‌شود (همان fallbackِ
 *       کارنامه: statusTitle ← normalizedStatusTitle ← sourceStatusTitle ← کدها)
 *       (مرخصی / انصراف — با تحمل املای عربیِ legacy «مرخصي»).
 *     • نرخ‌ها همان نرخ‌هایی‌اند که موتور مالی برای دانشجو resolve می‌کند
 *       (`resolveTuitionRule` + `ratesOf`: ثابت + نظری/عملی/عمومی).
 *     • خروجی، مبلغ و توضیحِ فرمولِ فاکتور است تا سند روشن باشد چرا این مبلغ گرفته شد.
 *
 * نکته: اگر نیمسال وضعیتِ مرخصی/انصراف نداشته باشد → `null` (مسیر عادی بدون تغییر).
 * برای انصراف بدون قاعدهٔ تعریف‌شده هم `null` برمی‌گردد؛ فراخواننده موظف است
 * با `getSpecialTermStatus` از سقوط به شارژ عادی جلوگیری کند (بدون برداشتِ خودکار).
 */

export type SpecialTermStatus = {
  kind: 'LEAVE' | 'WITHDRAWAL';
  statusTitle: string;
};

/** تشخیص وضعیت ویژهٔ نیمسال — منبع واحد برای فاکتور و جلوگیری از شارژ عادی */
export async function getSpecialTermStatus(
  studentId: number,
  termId: number,
): Promise<SpecialTermStatus | null> {
  const [state] = await db
    .select({
      statusTitle: student_term_states.statusTitle,
      normalizedStatusTitle: student_term_states.normalizedStatusTitle,
      sourceStatusTitle: student_term_states.sourceStatusTitle,
      statusCode: student_term_states.statusCode,
      normalizedStatusCode: student_term_states.normalizedStatusCode,
      sourceStatusCode: student_term_states.sourceStatusCode,
    })
    .from(student_term_states)
    .where(and(
      eq(student_term_states.studentId, studentId),
      eq(student_term_states.termId, termId),
    ))
    .limit(1);
  if (!state) return null;
  // هم‌راستا با getStudentFinance (student-detail.ts): عنوان ← نرمال‌شده ← مبدأ ← کدها
  const title = String(
    state.statusTitle || state.normalizedStatusTitle || state.sourceStatusTitle ||
    state.normalizedStatusCode || state.statusCode || state.sourceStatusCode || ''
  );
  const statusText = [
    title,
    state.statusCode,
    state.normalizedStatusCode,
    state.sourceStatusCode,
  ].filter(Boolean).join(' ');
  const isLeave = title.includes('مرخص') || /leave/i.test(statusText);
  const isWithdrawal = title.includes('انصراف') || /withdraw/i.test(statusText);
  if (isLeave) return { kind: 'LEAVE', statusTitle: title };
  if (isWithdrawal) return { kind: 'WITHDRAWAL', statusTitle: title };
  return null;
}

export type SpecialTermCharge = {
  /** نوع وضعیت ویژه */
  kind: 'LEAVE' | 'WITHDRAWAL';
  /** عنوان وضعیت ثبت‌شده برای نیمسال */
  statusTitle: string;
  /** نرخ شهریهٔ ثابت و تک‌واحدیِ resolved */
  rates: { fixed: number; theory: number; practical: number; general: number };
  /** نتیجهٔ محاسبه */
  charge: TuitionCharge;
  /** واحدهای متغیرِ بکاررفته (برای انصراف، به تفکیک نوع درس) */
  units?: WithdrawalUnits;
  /** توضیحɪ کوتاه برای درج در فاکتور */
  note: string;
};

export async function resolveSpecialTermCharge(
  studentId: number,
  termId: number,
): Promise<SpecialTermCharge | null> {
  const status = await getSpecialTermStatus(studentId, termId);
  if (!status) return null;
  const { kind, statusTitle: title } = status;

  const [stu] = await db
    .select({
      degreeLevelId: students.degreeLevelId,
      majorId: students.majorId,
      entryYear: students.entryYear,
      universityId: students.universityId,
    })
    .from(students)
    .where(eq(students.id, studentId))
    .limit(1);
  const [term] = await db
    .select({ id: academic_terms.id, termCode: academic_terms.termCode })
    .from(academic_terms)
    .where(eq(academic_terms.id, termId))
    .limit(1);
  if (!stu || !term) return null;

  const feeRules = await db.select().from(tuition_rules).where(eq(tuition_rules.isActive, 1));
  const rule = resolveTuitionRule(feeRules, {
    degreeLevelId: stu.degreeLevelId,
    majorId: stu.majorId,
    entryYear: stu.entryYear,
    termType: termTypeOf(term),
    termLevelOnly: true,
    universityId: stu.universityId,
  });
  const rates = rule
    ? ratesOf(rule)
    : { fixed: 0, theory: 0, practical: 0, general: 0, minSummerUnits: null, percentUnderMin: null };
  const { leave, withdrawal } = await getLeaveWithdrawalRules();

  if (kind === 'LEAVE') {
    const charge = computeLeaveCharge({
      fixedTuition: rates.fixed,
      perUnitTuition: rates.theory,
      rule: leave,
    });
    return {
      kind,
      statusTitle: title,
      rates,
      charge,
      note: `وضعیت «${title}» — ${charge.formula}`,
    };
  }

  // انصراف: فقط وقتی قاعدهٔ مقطع (یا پیش‌فرض) تعریف شده، برداشت خودکار می‌شود
  const charge = computeWithdrawalCharge({
    degreeLevelId: stu.degreeLevelId,
    fixedTuition: rates.fixed,
    perUnit: { theory: rates.theory, practical: rates.practical, general: rates.general },
    rules: withdrawal,
  });
  if (!charge) return null;
  return {
    kind,
    statusTitle: title,
    rates,
    charge,
    units: charge.units,
    note: `وضعیت «${title}» — ${charge.formula}`,
  };
}

/**
 * صدور/به‌روزرسانیِ فاکتور شهریهٔ مرخصی/انصراف در دفتر مالی (`TUITION_CHARGE`).
 *
 * اتمیک و idempotent دقیقاً مثل `chargeTermTuition`:
 *   • قفل FOR UPDATE روی ردیفِ TUITION_CHARGE همان (دانشجو، ترم) تا شارژ
 *     همزمان دو ردیف نسازد؛
 *   • گیت شمول شهریه (کد دورهٔ معاف اقلام TUITION_* نگیرد)؛
 *   • توضیحِ فاکتور حاوی formulas و وضعیت است تا مشخص باشد چرا این مبلغ گرفته شد؛
 *   • لاگ ممیزی `FINANCE_LEAVE_WITHDRAWAL_CHARGED`.
 *
 * `@/lib/tuition-engine.chargeTermTuition` وقتی وضعیت ترم مرخصی/انصراف باشد،
 * مستقیماً این تابع را فراخوانی می‌کند (تک‌منبعِ صدور فاکتور).
 */
export async function chargeLeaveWithdrawalTuition(
  studentId: number,
  termId: number,
  actorUserId?: number | null,
): Promise<{
  charged: number;
  totalTuition: number;
  special: SpecialTermCharge;
  exempt: boolean;
  ledgerId: number | null;
}> {
  const special = await resolveSpecialTermCharge(studentId, termId);
  if (!special) {
    throw new Error('این نیمسال وضعیت مرخصی/انصرافِ قابلِ شارژ ندارد (یا قاعدهٔ انصراف تعریف نشده است).');
  }

  const amount = Math.max(0, Math.round(special.charge.total));
  const [term] = await db
    .select({ title: academic_terms.title })
    .from(academic_terms)
    .where(eq(academic_terms.id, termId))
    .limit(1);
  const desc = `شهریهٔ وضعیت «${special.statusTitle}» در ترم «${term?.title ?? termId}» — ${special.charge.formula}`;

  return db.transaction(async (tx) => {
    const [stu] = await tx
      .select({ universityId: students.universityId, studyingMode: students.studyingMode })
      .from(students)
      .where(eq(students.id, studentId))
      .limit(1);
    if (!stu) throw new Error('دانشجو یافت نشد');
    if (stu.universityId === null) throw new Error('دانشگاه دانشجو نامشخص است؛ شارژ ممکن نیست');

    const [existing] = await tx
      .select({ id: student_ledger.id })
      .from(student_ledger)
      .where(and(
        eq(student_ledger.studentId, studentId),
        eq(student_ledger.termId, termId),
        eq(student_ledger.transactionType, 'TUITION_CHARGE'),
      ))
      .limit(1)
      .for('update');

    // 🎓 گیت شمول شهریه (ماتریس ۱): کد دورهٔ معاف اقلام TUITION_* نمیگیرد.
    const cmRows = await tx
      .select({ code: course_modes.code, appliesTuition: course_modes.appliesTuition })
      .from(course_modes)
      .where(or(eq(course_modes.universityId, stu.universityId), isNull(course_modes.universityId)));
    if (!tuitionAppliesForMode(stu.studyingMode, cmRows)) {
      const descExempt = `معاف از سیستم شهریه — کد دوره «${stu.studyingMode ?? '—'}»`;
      if (existing) {
        await tx.update(student_ledger)
          .set({ amount: '0', description: descExempt })
          .where(eq(student_ledger.id, existing.id));
      }
      // مبلغ واقعی صورتحساب (۰) در ممیزی ثبت میشود، نه مبلغ محاسبهشدهٔ فرمول.
      await appendAudit(tx, {
        actorUserId: actorUserId ?? null,
        action: 'FINANCE_LEAVE_WITHDRAWAL_CHARGED',
        entityType: 'student_ledger',
        entityId: existing?.id ?? null,
        details: JSON.stringify({
          studentId, termId, amount: 0, exempt: true, kind: special.kind,
          statusTitle: special.statusTitle, formula: special.charge.formula,
          reason: descExempt,
        }),
      });
      return { charged: 0, totalTuition: 0, special, exempt: true, ledgerId: existing?.id ?? null };
    }

    let ledgerId: number;
    if (existing) {
      ledgerId = existing.id;
      await tx.update(student_ledger)
        .set({ amount: String(amount), description: desc })
        .where(eq(student_ledger.id, existing.id));
    } else {
      // ON CONFLICT DO UPDATE اتمیک روی ایندکس جزئی uq_student_ledger_tuition_charge:
      // برخلاف catching 23505 داخل تراکنش، تراکنش PostgreSQL aborted نمیشود.
      const [ins] = await tx.insert(student_ledger).values({
        universityId: stu.universityId,
        studentId,
        termId,
        transactionType: 'TUITION_CHARGE',
        amount: String(amount),
        description: desc,
      }).onConflictDoUpdate({
        target: [student_ledger.studentId, student_ledger.termId, student_ledger.transactionType],
        targetWhere: sql`"transactionType" = 'TUITION_CHARGE'`,
        set: { amount: String(amount), description: desc },
      }).returning({ id: student_ledger.id });
      ledgerId = ins.id;
    }

    await appendAudit(tx, {
      actorUserId: actorUserId ?? null,
      action: 'FINANCE_LEAVE_WITHDRAWAL_CHARGED',
      entityType: 'student_ledger',
      entityId: ledgerId,
      details: JSON.stringify({
        studentId, termId, amount, exempt: false, kind: special.kind,
        statusTitle: special.statusTitle, formula: special.charge.formula,
      }),
    });

    return { charged: amount, totalTuition: amount, special, exempt: false, ledgerId };
  });
}
