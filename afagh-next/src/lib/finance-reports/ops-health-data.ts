/**
 * ══════════════════════════════════════════════════════════════════════
 *  لایهٔ دادهٔ گزارش عملیاتی مالی — اسکوپ‌شده به دانشگاه فعال
 * ══════════════════════════════════════════════════════════════════════
 *  🔒 قواعد امنیتی:
 *   ۱) همهٔ کوئری‌ها با `students.universityId = universityId` اسکوپ
 *      می‌شوند (مالکیت دانشجو مرز حقیقی است، نه ستون دانشگاهِ ردیف).
 *   ۲) در drill-down با `studentId`، ابتدا مالکیت دانشجو در همان دانشگاه
 *      بررسی می‌شود؛ در غیر این صورت `null` برمی‌گردد (بدون افشای وجود).
 *   ۳) قواعد شهریه: فقط قواعد همین دانشگاه + قواعد مشترک (universityId تهی).
 *   ۴) سقف اسکن هر کوئری محدود است و در صورت رسیدن به سقف، `scanLimited`
 *      در گزارش علامت می‌خورد.
 * ══════════════════════════════════════════════════════════════════════
 */

import 'server-only';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  majors,
  payment_cheques,
  payment_gateways,
  payment_transactions,
  student_ledger,
  students,
  tuition_rules,
  users,
} from '@/db/schema';
import {
  buildOpsHealthReport,
  type ChequeRow,
  type LedgerPaymentRow,
  type OpsHealthReport,
  type PaymentTxnRow,
  type TuitionContextInput,
  type TuitionRuleHealthRow,
} from './ops-health';

export type OpsHealthSection = 'all' | 'cheques' | 'payments' | 'formulas';
export const OPS_HEALTH_SECTIONS: readonly OpsHealthSection[] = ['all', 'cheques', 'payments', 'formulas'];

/** سقف ردیف اسکن‌شده از هر جدول (محافظ کارایی/حافظه) */
export const OPS_HEALTH_MAX_SCAN_ROWS = 5000;
/** سقف بافت‌های دانشجویی برای بررسی پوشش قواعد */
export const OPS_HEALTH_MAX_CONTEXTS = 500;

export interface LoadOpsHealthOptions {
  universityId: number;
  studentId?: number | null;
  section?: OpsHealthSection;
  maxRows?: number;
}

interface NamedRow {
  firstName: string | null;
  lastName: string | null;
}

function withStudentName<T extends NamedRow>(row: T): Omit<T, 'firstName' | 'lastName'> & { studentName: string } {
  const { firstName, lastName, ...rest } = row;
  return { ...rest, studentName: `${firstName ?? ''} ${lastName ?? ''}`.trim() };
}

function isSafeId(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

/**
 * بارگذاری گزارش عملیاتی مالی برای یک دانشگاه.
 * اگر `studentId` داده شود و دانشجو متعلق به این دانشگاه نباشد → `null`.
 */
export async function loadOpsHealthReport(opts: LoadOpsHealthOptions): Promise<OpsHealthReport | null> {
  const { universityId } = opts;
  if (!isSafeId(universityId)) return null;
  const studentId = opts.studentId ?? null;
  if (studentId !== null && !isSafeId(studentId)) return null;
  const section: OpsHealthSection = opts.section ?? 'all';
  const maxRows = Math.max(1, Math.min(OPS_HEALTH_MAX_SCAN_ROWS, Math.floor(opts.maxRows ?? OPS_HEALTH_MAX_SCAN_ROWS)));

  // 🔒 drill-down امن: مالکیت دانشجو پیش از هر کوئری دیگری
  if (studentId !== null) {
    const [owned] = await db
      .select({ id: students.id })
      .from(students)
      .where(and(eq(students.id, studentId), eq(students.universityId, universityId)))
      .limit(1);
    if (!owned) return null;
  }

  const wantCheques = section === 'all' || section === 'cheques';
  const wantPayments = section === 'all' || section === 'payments';
  const wantFormulas = section === 'all' || section === 'formulas';

  const universityCond = eq(students.universityId, universityId);
  const studentCond = studentId !== null ? eq(students.id, studentId) : undefined;

  let scanLimited = false;
  let cheques: ChequeRow[] | undefined;
  let transactions: PaymentTxnRow[] | undefined;
  let ledgerPayments: LedgerPaymentRow[] | undefined;
  let tuitionRules: TuitionRuleHealthRow[] | undefined;
  let contexts: TuitionContextInput[] | undefined;

  if (wantCheques) {
    const rows = await db
      .select({
        id: payment_cheques.id,
        studentId: payment_cheques.studentId,
        studentCode: students.studentCode,
        firstName: users.firstName,
        lastName: users.lastName,
        chequeNo: payment_cheques.chequeNo,
        bankName: payment_cheques.bankName,
        branchCode: payment_cheques.branchCode,
        amount: payment_cheques.amount,
        dueDate: payment_cheques.dueDate,
        status: payment_cheques.status,
        createdAt: payment_cheques.createdAt,
      })
      .from(payment_cheques)
      .innerJoin(students, eq(students.id, payment_cheques.studentId))
      .innerJoin(users, eq(users.id, students.userId))
      .where(and(universityCond, studentCond))
      .orderBy(desc(payment_cheques.id))
      .limit(maxRows);
    if (rows.length >= maxRows) scanLimited = true;
    cheques = rows.map(withStudentName);
  }

  if (wantPayments) {
    const txnRows = await db
      .select({
        id: payment_transactions.id,
        studentId: payment_transactions.studentId,
        studentCode: students.studentCode,
        firstName: users.firstName,
        lastName: users.lastName,
        amount: payment_transactions.amount,
        status: payment_transactions.status,
        authority: payment_transactions.authority,
        bankRefId: payment_transactions.bankRefId,
        gatewayId: payment_transactions.gatewayId,
        gatewayTitle: payment_gateways.title,
        ledgerTxnId: payment_transactions.ledgerTxnId,
        createdAt: payment_transactions.createdAt,
        verifiedAt: payment_transactions.verifiedAt,
      })
      .from(payment_transactions)
      .innerJoin(students, eq(students.id, payment_transactions.studentId))
      .innerJoin(users, eq(users.id, students.userId))
      .leftJoin(payment_gateways, eq(payment_gateways.id, payment_transactions.gatewayId))
      .where(and(universityCond, studentCond))
      .orderBy(desc(payment_transactions.id))
      .limit(maxRows);
    if (txnRows.length >= maxRows) scanLimited = true;
    transactions = txnRows.map(withStudentName);

    const ledgerRows = await db
      .select({
        id: student_ledger.id,
        studentId: student_ledger.studentId,
        studentCode: students.studentCode,
        firstName: users.firstName,
        lastName: users.lastName,
        amount: student_ledger.amount,
        transactionType: student_ledger.transactionType,
        description: student_ledger.description,
        depositType: student_ledger.depositType,
        depositDate: student_ledger.depositDate,
        receiptNo: student_ledger.receiptNo,
        voucherNo: student_ledger.voucherNo,
        referenceId: student_ledger.referenceId,
        bankName: student_ledger.bankName,
        createdAt: student_ledger.createdAt,
      })
      .from(student_ledger)
      .innerJoin(students, eq(students.id, student_ledger.studentId))
      .innerJoin(users, eq(users.id, students.userId))
      .where(and(
        universityCond,
        inArray(student_ledger.transactionType, ['PAYMENT', 'POS_PAYMENT']),
        studentCond,
      ))
      .orderBy(desc(student_ledger.id))
      .limit(maxRows);
    if (ledgerRows.length >= maxRows) scanLimited = true;
    ledgerPayments = ledgerRows.map(withStudentName);
  }

  if (wantFormulas) {
    const ruleRows = await db
      .select({
        id: tuition_rules.id,
        code: tuition_rules.code,
        title: tuition_rules.title,
        degreeLevelId: tuition_rules.degreeLevelId,
        majorId: tuition_rules.majorId,
        facultyId: tuition_rules.facultyId,
        termType: tuition_rules.termType,
        offeringType: tuition_rules.offeringType,
        entryYearFrom: tuition_rules.entryYearFrom,
        entryYearTo: tuition_rules.entryYearTo,
        termFrom: tuition_rules.termFrom,
        termTo: tuition_rules.termTo,
        entryTermId: tuition_rules.entryTermId,
        currentTermId: tuition_rules.currentTermId,
        clinicalPhase: tuition_rules.clinicalPhase,
        fixedAmount: tuition_rules.fixedAmount,
        perUnitTheory: tuition_rules.perUnitTheory,
        perUnitPractical: tuition_rules.perUnitPractical,
        perUnitGeneral: tuition_rules.perUnitGeneral,
        minSummerUnits: tuition_rules.minSummerUnits,
        percentUnderMin: tuition_rules.percentUnderMin,
        priority: tuition_rules.priority,
        isActive: tuition_rules.isActive,
        universityId: tuition_rules.universityId,
      })
      .from(tuition_rules)
      .where(or(eq(tuition_rules.universityId, universityId), isNull(tuition_rules.universityId)))
      .orderBy(asc(tuition_rules.priority), asc(tuition_rules.id))
      .limit(maxRows);
    if (ruleRows.length >= maxRows) scanLimited = true;
    tuitionRules = ruleRows;

    // بافت‌های متمایز دانشجویان همین دانشگاه برای بررسی «قاعدهٔ گمشده»
    const ctxRows = await db
      .select({
        degreeLevelId: students.degreeLevelId,
        majorId: students.majorId,
        facultyId: majors.facultyId,
        entryYear: students.entryYear,
      })
      .from(students)
      .leftJoin(majors, eq(majors.id, students.majorId))
      .where(universityCond)
      .groupBy(students.degreeLevelId, students.majorId, majors.facultyId, students.entryYear)
      .orderBy(asc(students.degreeLevelId), asc(students.majorId), asc(students.entryYear))
      .limit(OPS_HEALTH_MAX_CONTEXTS);
    contexts = ctxRows.map((c) => ({
      label: `مقطع ${c.degreeLevelId ?? '—'} / رشته ${c.majorId ?? '—'} / دانشکده ${c.facultyId ?? '—'} / ورود ${c.entryYear ?? '—'}`,
      degreeLevelId: c.degreeLevelId ?? null,
      majorId: c.majorId ?? null,
      facultyId: c.facultyId ?? null,
      entryYear: c.entryYear ?? null,
    }));
  }

  return buildOpsHealthReport({
    universityId,
    studentId,
    cheques,
    paymentTransactions: transactions,
    ledgerPayments,
    tuitionRules,
    contexts,
    scanLimited,
  });
}

/** فقط بررسی مالکیت دانشجو در دانشگاه (برای استفادهٔ مستقیم در مسیرهای دیگر) */
export async function isStudentInUniversity(studentId: number, universityId: number): Promise<boolean> {
  if (!isSafeId(studentId) || !isSafeId(universityId)) return false;
  const [row] = await db
    .select({ id: students.id })
    .from(students)
    .where(and(eq(students.id, studentId), eq(students.universityId, universityId)))
    .limit(1);
  return !!row;
}

/** شمارش سریع یافته‌ها بدون وابستگی به sql خام (برای تست/عیب‌یابی) */
export async function countStudentsInUniversity(universityId: number): Promise<number> {
  if (!isSafeId(universityId)) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(students)
    .where(eq(students.universityId, universityId));
  return Number(row?.n ?? 0);
}
