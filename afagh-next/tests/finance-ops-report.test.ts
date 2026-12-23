/**
 * تست گزارش عملیاتی مالی (P1-04): تشخیص چک/پرداخت تکراری مشکوک + سلامت
 * قواعد شهریه + خروجی CSV کنترل‌شده + گاردهای امنیتی مسیر/صفحه.
 *
 * اجرا: npx tsx tests/finance-ops-report.test.ts
 * (وابسته به DB نیست؛ ماژول اصلی کاملاً خالص است.)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildOpsHealthReport,
  buildOpsHealthCsv,
  calendarDayTehran,
  checkTuitionFormulaHealth,
  detectSuspiciousCheques,
  detectSuspiciousLedgerPayments,
  detectSuspiciousPaymentTransactions,
  normalizeReference,
  OPS_HEALTH_CSV_COLUMNS,
  CHEQUE_CRITERIA,
  PAYMENT_CRITERIA,
  FORMULA_CRITERIA,
  type ChequeRow,
  type LedgerPaymentRow,
  type OpsFinding,
  type PaymentTxnRow,
  type TuitionRuleHealthRow,
} from '../src/lib/finance-reports/ops-health.ts';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const eq = (name: string, got: unknown, want: unknown) => {
  const same = JSON.stringify(got) === JSON.stringify(want);
  ok(name, same, `got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
};
const codes = (fs: OpsFinding[]) => fs.map((f) => f.code).sort();
const byCode = (fs: OpsFinding[], code: string) => fs.filter((f) => f.code === code);

const ROOT = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// ─────────────────────────────────────────────────────────────────────
console.log('\n۱) هنجارسازی مرجع و روز تقویمی تهران');
eq('ارقام فارسی و خط‌تیره/فاصله حذف می‌شوند',
  normalizeReference(' ۱۲۳-۴۵۶ '), '123456');
eq('ارقام عربی هم به لاتین تبدیل می‌شوند',
  normalizeReference('١٢٣۴۵۶'), '123456');
eq('روز تهران برای ۲۰:۰۰ UTC همان روز است',
  calendarDayTehran('2026-02-10T20:00:00.000Z'), '2026-02-10');
eq('روز تهران برای ۲۱:۰۰ UTC روز بعد است',
  calendarDayTehran('2026-02-10T21:00:00.000Z'), '2026-02-11');
eq('تاریخ تهی/نامعتبر رشتهٔ خالی می‌دهد',
  [calendarDayTehran(null), calendarDayTehran('not-a-date')], ['', '']);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۲) چک‌ها — شمارهٔ چک تکراری (معیار صریح)');
const chequesRef: ChequeRow[] = [
  { id: 1, studentId: 10, studentCode: 'S10', studentName: 'الف', chequeNo: '۱۲۳۴۵۶', amount: '5000000', dueDate: '2026-03-01T08:00:00Z', status: 'PENDING' },
  { id: 2, studentId: 10, studentCode: 'S10', studentName: 'الف', chequeNo: '123-456', amount: '5000000', dueDate: '2026-03-01T09:00:00Z', status: 'CLEARED' },
  { id: 3, studentId: 10, chequeNo: '123456', amount: '5000000', dueDate: '2026-03-01T09:00:00Z', status: 'CANCELLED' },
  { id: 4, studentId: 20, chequeNo: '123456', amount: '5000000', dueDate: '2026-03-01T09:00:00Z', status: 'PENDING' },
  { id: 5, studentId: 10, chequeNo: '999999', amount: '7000000', dueDate: '2026-03-05T08:00:00Z', status: 'PENDING' },
];
const fRef = detectSuspiciousCheques(chequesRef);
eq('فقط یک یافتهٔ مرجع تکراری (چک باطل و دانشجوی دیگر حذف)', codes(fRef), ['DUPLICATE_CHEQUE_REFERENCE']);
eq('شناسه‌های ردیف فقط چک‌های غیرباطل همان دانشجو', fRef[0]?.entityIds, [1, 2]);
eq('شدت یافتهٔ مرجع تکراری زیاد است', fRef[0]?.severity, 'high');
eq('معیار صریح چک تکراری حمل می‌شود', fRef[0]?.criteria, CHEQUE_CRITERIA.duplicateReference);
eq('مبلغ یافته جمع مبالغ گروه است', fRef[0]?.amount, 10_000_000);
eq('یافته برای چک تکراری، هم‌مبلغ/هم‌روز جداگانه نمی‌سازد', byCode(fRef, 'DUPLICATE_CHEQUE_AMOUNT_DUE').length, 0);

const fCancelled = detectSuspiciousCheques([
  { id: 1, studentId: 10, chequeNo: '555', amount: 1000, dueDate: '2026-03-01T08:00:00Z', status: 'CANCELLED' },
  { id: 2, studentId: 10, chequeNo: '555', amount: 1000, dueDate: '2026-03-01T08:00:00Z', status: 'CANCELLED' },
]);
eq('دو چک باطل‌شده تکراری محسوب نمی‌شوند', codes(fCancelled), []);

console.log('\n۳) چک‌ها — هم‌مبلغ/هم‌سررسید بدون شمارهٔ مشترک + مبلغ نامعتبر');
const chequesAmt: ChequeRow[] = [
  { id: 11, studentId: 10, studentName: 'الف', chequeNo: '111', amount: 3000000, dueDate: '2026-04-01T08:00:00Z', status: 'PENDING' },
  { id: 12, studentId: 10, studentName: 'الف', chequeNo: '222', amount: '3000000', dueDate: '2026-04-01T15:00:00Z', status: 'PENDING' },
  { id: 13, studentId: 10, chequeNo: '333', amount: 3000000, dueDate: '2026-04-02T08:00:00Z', status: 'PENDING' },
  { id: 14, studentId: 20, chequeNo: '444', amount: 3000000, dueDate: '2026-04-01T08:00:00Z', status: 'PENDING' },
];
const fAmt = detectSuspiciousCheques(chequesAmt);
eq('هم‌مبلغ/هم‌سررسید همان دانشجو تشخیص داده می‌شود', codes(fAmt), ['DUPLICATE_CHEQUE_AMOUNT_DUE']);
eq('شناسه‌های گروه مبلغ/سررسید', fAmt[0]?.entityIds, [11, 12]);
eq('شدت متوسط و معیار صریح', [fAmt[0]?.severity, fAmt[0]?.criteria], ['medium', CHEQUE_CRITERIA.duplicateAmountDue]);

const fBad = detectSuspiciousCheques([
  { id: 21, studentId: 10, chequeNo: 'A', amount: 0, dueDate: '2026-04-01T08:00:00Z', status: 'PENDING' },
  { id: 22, studentId: 10, chequeNo: 'B', amount: -5, dueDate: '2026-04-01T08:00:00Z', status: 'PENDING' },
  { id: 23, studentId: 10, chequeNo: 'C', amount: null, dueDate: '2026-04-01T08:00:00Z', status: 'PENDING' },
  { id: 24, studentId: 10, chequeNo: 'D', amount: 0, dueDate: '2026-04-01T08:00:00Z', status: 'CANCELLED' },
]);
eq('مبلغ صفر/منفی/تهی چک غیرباطل تشخیص می‌شود', codes(fBad), ['INVALID_CHEQUE_AMOUNT', 'INVALID_CHEQUE_AMOUNT', 'INVALID_CHEQUE_AMOUNT']);
eq('ردیف چک باطل با مبلغ نامعتبر نادیده گرفته می‌شود', fBad.map((f) => f.entityIds[0]).sort(), [21, 22, 23]);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۴) تراکنش پرداخت — مرجع بانکی تکراری');
const txnsRef: PaymentTxnRow[] = [
  { id: 31, studentId: 10, studentCode: 'S10', studentName: 'الف', amount: 100000, status: 'VERIFIED', bankRefId: 'REF-1', ledgerTxnId: 901, createdAt: '2026-02-10T08:00:00Z', verifiedAt: '2026-02-10T08:01:00Z', gatewayTitle: 'زرین‌پال' },
  { id: 32, studentId: 10, studentCode: 'S10', studentName: 'الف', amount: 100000, status: 'VERIFIED', bankRefId: ' ref1 ', ledgerTxnId: 902, createdAt: '2026-02-10T08:05:00Z', verifiedAt: '2026-02-10T08:06:00Z', gatewayTitle: 'زرین‌پال' },
  { id: 33, studentId: 10, amount: 100000, status: 'FAILED', bankRefId: 'ref1', ledgerTxnId: null, createdAt: '2026-02-10T08:07:00Z' },
  { id: 34, studentId: 20, amount: 100000, status: 'VERIFIED', bankRefId: 'ref1', ledgerTxnId: 903, createdAt: '2026-02-10T08:08:00Z', verifiedAt: '2026-02-10T08:09:00Z' },
];
const fTxnRef = detectSuspiciousPaymentTransactions(txnsRef);
eq('مرجع بانکی تکراری فقط برای همان دانشجو', codes(fTxnRef), ['DUPLICATE_PAYMENT_BANK_REF']);
eq('شناسه‌های تراکنش تکراری', fTxnRef[0]?.entityIds, [31, 32]);
eq('معیار و شدت مرجع بانکی', [fTxnRef[0]?.severity, fTxnRef[0]?.criteria], ['high', PAYMENT_CRITERIA.duplicateBankRef]);

console.log('\n۵) تراکنش پرداخت — هم‌مبلغ/هم‌روز، تأیید بدون دفتر، دفتر مشترک، مبلغ نامعتبر');
const txnsDay: PaymentTxnRow[] = [
  { id: 41, studentId: 10, amount: 200000, status: 'VERIFIED', bankRefId: 'B41', ledgerTxnId: 911, createdAt: '2026-02-10T08:00:00Z', verifiedAt: '2026-02-10T08:01:00Z' },
  { id: 42, studentId: 10, amount: 200000, status: 'VERIFIED', bankRefId: 'B42', ledgerTxnId: 912, createdAt: '2026-02-10T09:00:00Z', verifiedAt: '2026-02-10T09:01:00Z' },
  { id: 43, studentId: 10, amount: 200000, status: 'VERIFIED', bankRefId: 'B43', ledgerTxnId: 913, createdAt: '2026-02-11T08:00:00Z', verifiedAt: '2026-02-11T08:01:00Z' },
  { id: 44, studentId: 20, amount: 200000, status: 'VERIFIED', bankRefId: 'B44', ledgerTxnId: 914, createdAt: '2026-02-10T08:00:00Z', verifiedAt: '2026-02-10T08:01:00Z' },
];
const fTxnDay = detectSuspiciousPaymentTransactions(txnsDay);
eq('پرداخت هم‌مبلغ در یک روز (بدون مرجع مشترک)', codes(fTxnDay), ['DUPLICATE_PAYMENT_SAME_DAY']);
eq('شناسه‌های گروه هم‌روز', fTxnDay[0]?.entityIds, [41, 42]);
eq('معیار صریح هم‌روز', fTxnDay[0]?.criteria, PAYMENT_CRITERIA.duplicateSameDay);

const fNoLedger = detectSuspiciousPaymentTransactions([
  { id: 51, studentId: 10, amount: 1000, status: 'VERIFIED', bankRefId: 'B51', ledgerTxnId: null, createdAt: '2026-02-10T08:00:00Z' },
]);
eq('پرداخت تأییدشده بدون ledgerTxnId', codes(fNoLedger), ['VERIFIED_WITHOUT_LEDGER']);
eq('شناسهٔ تراکنش بدون دفتر', fNoLedger[0]?.entityIds, [51]);

const fShared = detectSuspiciousPaymentTransactions([
  { id: 61, studentId: 10, amount: 1000, status: 'VERIFIED', bankRefId: 'A61', ledgerTxnId: 777, createdAt: '2026-02-10T08:00:00Z' },
  { id: 62, studentId: 20, amount: 2000, status: 'VERIFIED', bankRefId: 'A62', ledgerTxnId: 777, createdAt: '2026-02-10T09:00:00Z' },
]);
eq('ledgerTxnId مشترک بین چند تراکنش', codes(fShared), ['SHARED_PAYMENT_LEDGER_TXN']);
eq('گروه مشترک چنددانشجویی studentId ندارد', [fShared[0]?.studentId, fShared[0]?.entityIds], [null, [61, 62]]);

const fTxnBad = detectSuspiciousPaymentTransactions([
  { id: 71, studentId: 10, amount: 0, status: 'INITIATED', ledgerTxnId: null, createdAt: '2026-02-10T08:00:00Z' },
  { id: 72, studentId: 10, amount: -5, status: 'VERIFIED', ledgerTxnId: 800, bankRefId: 'B72', createdAt: '2026-02-10T08:00:00Z' },
  { id: 73, studentId: 10, amount: 0, status: 'FAILED', ledgerTxnId: null, createdAt: '2026-02-10T08:00:00Z' },
]);
eq('مبلغ نامعتبر تراکنش (FAILED نادیده)', codes(fTxnBad), ['INVALID_PAYMENT_AMOUNT', 'INVALID_PAYMENT_AMOUNT']);
eq('ردیف‌های مبلغ نامعتبر تراکنش', fTxnBad.map((f) => f.entityIds[0]).sort(), [71, 72]);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۶) دفتر مالی — فیش تکراری، هم‌مبلغ/هم‌روز/هم‌نوع، مبلغ نامعتبر');
const ledgerRef: LedgerPaymentRow[] = [
  { id: 81, studentId: 10, amount: 500000, transactionType: 'PAYMENT', receiptNo: 'R-100', depositType: 'CASH', depositDate: '2026-02-10T08:00:00Z' },
  { id: 82, studentId: 10, amount: 500000, transactionType: 'PAYMENT', receiptNo: 'r 100', depositType: 'CASH', depositDate: '2026-02-10T08:05:00Z' },
  { id: 83, studentId: 20, amount: 500000, transactionType: 'PAYMENT', receiptNo: 'R-100', depositType: 'CASH', depositDate: '2026-02-10T08:05:00Z' },
];
const fLedgerRef = detectSuspiciousLedgerPayments(ledgerRef);
eq('فیش تکراری فقط برای همان دانشجو', codes(fLedgerRef), ['DUPLICATE_LEDGER_RECEIPT']);
eq('شناسه‌های فیش تکراری', fLedgerRef[0]?.entityIds, [81, 82]);
eq('معیار صریح فیش تکراری', fLedgerRef[0]?.criteria, PAYMENT_CRITERIA.duplicateLedgerReceipt);

const ledgerDay: LedgerPaymentRow[] = [
  { id: 91, studentId: 10, amount: 400000, transactionType: 'PAYMENT', receiptNo: 'A1', depositType: 'CASH', depositDate: '2026-02-10T08:00:00Z' },
  { id: 92, studentId: 10, amount: 400000, transactionType: 'PAYMENT', receiptNo: 'A2', depositType: 'CASH', depositDate: '2026-02-10T09:00:00Z' },
  { id: 93, studentId: 10, amount: 400000, transactionType: 'PAYMENT', receiptNo: 'A3', depositType: 'ONLINE', depositDate: '2026-02-10T09:00:00Z' },
  { id: 94, studentId: 10, amount: 400000, transactionType: 'POS_PAYMENT', receiptNo: 'A4', depositType: 'CASH', depositDate: '2026-02-11T09:00:00Z' },
];
const fLedgerDay = detectSuspiciousLedgerPayments(ledgerDay);
eq('هم‌مبلغ/هم‌روز/هم‌نوع واریز در دفتر', codes(fLedgerDay), ['DUPLICATE_LEDGER_PAYMENT_SAME_DAY']);
eq('شناسه‌های گروه هم‌روز دفتر', fLedgerDay[0]?.entityIds, [91, 92]);
eq('معیار صریح هم‌روز دفتر', fLedgerDay[0]?.criteria, PAYMENT_CRITERIA.duplicateLedgerSameDay);

const ledgerBad = detectSuspiciousLedgerPayments([
  { id: 101, studentId: 10, amount: 0, transactionType: 'PAYMENT', createdAt: '2026-02-10T08:00:00Z' },
  { id: 102, studentId: 10, amount: null, transactionType: 'POS_PAYMENT', createdAt: '2026-02-10T08:00:00Z' },
  { id: 103, studentId: 10, amount: 0, transactionType: 'LOAN', createdAt: '2026-02-10T08:00:00Z' },
]);
eq('مبلغ نامعتبر فقط برای PAYMENT/POS_PAYMENT', codes(ledgerBad), ['INVALID_LEDGER_PAYMENT_AMOUNT', 'INVALID_LEDGER_PAYMENT_AMOUNT']);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۷) سلامت قواعد شهریه — نبود قاعده، پارامتر نامعتبر/ناقص');

const baseRule = (over: Partial<TuitionRuleHealthRow> = {}): TuitionRuleHealthRow => ({
  id: 1, code: 'R1', title: 'قاعدهٔ پایه',
  degreeLevelId: 1, majorId: 10, facultyId: 2, termType: 'ODD', offeringType: null,
  entryYearFrom: 1400, entryYearTo: 1405, termFrom: null, termTo: null,
  entryTermId: null, currentTermId: null, clinicalPhase: 'NORMAL',
  fixedAmount: 1_000_000, perUnitTheory: 100_000, perUnitPractical: 120_000, perUnitGeneral: 80_000,
  minSummerUnits: null, percentUnderMin: null, priority: 100, isActive: 1, universityId: null,
  ...over,
});

eq('قاعدهٔ سالم یافته‌ای ندارد', codes(checkTuitionFormulaHealth([baseRule()])), []);
eq('نبود هیچ قاعده‌ای → NO_ACTIVE_RULES',
  codes(checkTuitionFormulaHealth([])), ['NO_ACTIVE_RULES']);
eq('فقط قاعدهٔ غیرفعال → NO_ACTIVE_RULES (بدون بررسی پارامترهایش)',
  codes(checkTuitionFormulaHealth([baseRule({ id: 2, isActive: 0, fixedAmount: -1 })])), ['NO_ACTIVE_RULES']);
eq('معیار NO_ACTIVE_RULES صریح است',
  checkTuitionFormulaHealth([])[0]?.criteria, FORMULA_CRITERIA.noActiveRules);

eq('بازهٔ سال ورود معکوس → INVALID_YEAR_RANGE',
  codes(checkTuitionFormulaHealth([baseRule({ id: 201, entryYearFrom: 1405, entryYearTo: 1400 })])), ['INVALID_YEAR_RANGE']);
eq('بازهٔ نیمسال معکوس → INVALID_TERM_RANGE',
  codes(checkTuitionFormulaHealth([baseRule({ id: 202, termFrom: '14054', termTo: '14031' })])), ['INVALID_TERM_RANGE']);
eq('بازهٔ نیمسال غیرعددی → INVALID_TERM_RANGE',
  codes(checkTuitionFormulaHealth([baseRule({ id: 203, termFrom: 'abc' })])), ['INVALID_TERM_RANGE']);
eq('نرخ منفی → INVALID_RULE_RATE',
  codes(checkTuitionFormulaHealth([baseRule({ id: 204, fixedAmount: -1 })])), ['INVALID_RULE_RATE']);
eq('نرخ غیرعددی → INVALID_RULE_RATE',
  codes(checkTuitionFormulaHealth([baseRule({ id: 205, perUnitTheory: 'abc' })])), ['INVALID_RULE_RATE']);
eq('همهٔ نرخ‌ها صفر → MISSING_RULE_RATES',
  codes(checkTuitionFormulaHealth([baseRule({ id: 206, fixedAmount: 0, perUnitTheory: 0, perUnitPractical: 0, perUnitGeneral: 0 })])), ['MISSING_RULE_RATES']);

eq('تابستان ناقص (فقط حداقل واحد) → INCOMPLETE_SUMMER_PARAMS',
  codes(checkTuitionFormulaHealth([baseRule({ id: 207, minSummerUnits: 12, percentUnderMin: null })])), ['INCOMPLETE_SUMMER_PARAMS']);
eq('تابستان ناقص (فقط درصد) → INCOMPLETE_SUMMER_PARAMS',
  codes(checkTuitionFormulaHealth([baseRule({ id: 208, percentUnderMin: 50 })])), ['INCOMPLETE_SUMMER_PARAMS']);
eq('درصد تابستان بیرون بازه → INVALID_SUMMER_PERCENT',
  codes(checkTuitionFormulaHealth([baseRule({ id: 209, minSummerUnits: 12, percentUnderMin: 150 })])), ['INVALID_SUMMER_PERCENT']);
eq('حداقل واحد تابستان غیرصحیح → INVALID_SUMMER_UNITS',
  codes(checkTuitionFormulaHealth([baseRule({ id: 210, minSummerUnits: 1.5, percentUnderMin: 50 })])), ['INVALID_SUMMER_UNITS']);
eq('تابستان کامل و معتبر یافته‌ای ندارد',
  codes(checkTuitionFormulaHealth([baseRule({ id: 211, minSummerUnits: 12, percentUnderMin: 50 })])), []);

console.log('\n۸) قواعد شهریه — تکراری/همپوشان و پوشش بافت دانشجو');
const fIdentical = checkTuitionFormulaHealth([baseRule({ id: 301, code: 'A' }), baseRule({ id: 302, code: 'B' })]);
eq('دامنهٔ کاملاً یکسان → IDENTICAL_RULE_SCOPE', codes(fIdentical), ['IDENTICAL_RULE_SCOPE']);
eq('شناسه‌های قاعدهٔ تکراری', fIdentical[0]?.entityIds, [301, 302]);

const fDupCode = checkTuitionFormulaHealth([
  baseRule({ id: 311, code: 'DUP', majorId: 10 }),
  baseRule({ id: 312, code: ' dup ', majorId: 11 }),
]);
eq('کد قاعدهٔ تکراری (حتی با دامنهٔ متفاوت) → DUPLICATE_RULE_CODE', codes(fDupCode), ['DUPLICATE_RULE_CODE']);
eq('شناسه‌های کد تکراری', fDupCode[0]?.entityIds, [311, 312]);

const fOverlap = checkTuitionFormulaHealth([
  baseRule({ id: 321, code: 'O1', entryYearFrom: 1400, entryYearTo: 1405 }),
  baseRule({ id: 322, code: 'O2', entryYearFrom: 1403, entryYearTo: 1408 }),
]);
eq('همپوشانی بازهٔ سال → OVERLAPPING_RULE_RANGE', codes(fOverlap), ['OVERLAPPING_RULE_RANGE']);
eq('شناسه‌های همپوشانی', fOverlap[0]?.entityIds, [321, 322]);
eq('معیار صریح همپوشانی', fOverlap[0]?.criteria, FORMULA_CRITERIA.overlappingRange);

eq('بازه‌های سال بدون همپوشانی → بدون یافته',
  codes(checkTuitionFormulaHealth([
    baseRule({ id: 331, code: 'N1', entryYearFrom: 1400, entryYearTo: 1402 }),
    baseRule({ id: 332, code: 'N2', entryYearFrom: 1403, entryYearTo: 1405 }),
  ])), []);
eq('سال همپوشان ولی بازهٔ نیمسال مجزا → بدون یافته',
  codes(checkTuitionFormulaHealth([
    baseRule({ id: 341, code: 'T1', termFrom: '14011', termTo: '14012' }),
    baseRule({ id: 342, code: 'T2', termFrom: '14031', termTo: '14032' }),
  ])), []);
eq('دامنهٔ ساختاری متفاوت (رشته) → بدون همپوشانی',
  codes(checkTuitionFormulaHealth([
    baseRule({ id: 351, code: 'M1', majorId: 10 }),
    baseRule({ id: 352, code: 'M2', majorId: 11 }),
  ])), []);
eq('یک قاعده بدون محدودیت نیمسال با قاعدهٔ بازه‌دار همپوشان است',
  codes(checkTuitionFormulaHealth([
    baseRule({ id: 361, code: 'W1' }),
    baseRule({ id: 362, code: 'W2', termFrom: '14031', termTo: '14032' }),
  ])), ['OVERLAPPING_RULE_RANGE']);

const covRule = baseRule({ id: 401, code: 'COV1' });
const fCoverage = checkTuitionFormulaHealth([covRule], {
  contexts: [
    { label: 'ok', degreeLevelId: 1, majorId: 10, facultyId: 2, entryYear: 1402, clinicalPhase: 'NORMAL' },
    { label: 'wrongMajor', degreeLevelId: 1, majorId: 11, facultyId: 2, entryYear: 1402, clinicalPhase: 'NORMAL' },
    { label: 'oldYear', degreeLevelId: 1, majorId: 10, facultyId: 2, entryYear: 1399, clinicalPhase: 'NORMAL' },
    { label: 'wrongPhase', degreeLevelId: 1, majorId: 10, facultyId: 2, entryYear: 1402, clinicalPhase: 'CLINICAL' },
  ],
});
eq('فقط بافت‌های بدون قاعدهٔ منطبق یافته می‌سازند',
  codes(fCoverage), ['MISSING_RULE_FOR_CONTEXT', 'MISSING_RULE_FOR_CONTEXT', 'MISSING_RULE_FOR_CONTEXT']);
eq('برچسب بافت‌های پوشش‌داده‌نشده', fCoverage.map((f) => f.subject).sort(), ['oldYear', 'wrongMajor', 'wrongPhase']);
eq('بافت منطبق یافته ندارد', fCoverage.some((f) => f.subject === 'ok'), false);
eq('معیار صریح بافت بدون قاعده', fCoverage[0]?.criteria, FORMULA_CRITERIA.missingContext);

const termRule = baseRule({ id: 402, code: 'COV2', termFrom: '14031', termTo: '14032' });
const fTermCov = checkTuitionFormulaHealth([termRule], {
  contexts: [
    { label: 'inRange', degreeLevelId: 1, majorId: 10, facultyId: 2, entryYear: 1402, clinicalPhase: 'NORMAL', termCode: '14031' },
    { label: 'outRange', degreeLevelId: 1, majorId: 10, facultyId: 2, entryYear: 1402, clinicalPhase: 'NORMAL', termCode: '14034' },
  ],
});
eq('بازهٔ نیمسال در بررسی پوشش رعایت می‌شود', fTermCov.map((f) => f.subject), ['outRange']);

const uniRule = baseRule({ id: 403, code: 'UNI2', universityId: 2 });
const uniCtx = [{ label: 'ctx', degreeLevelId: 1, majorId: 10, facultyId: 2, entryYear: 1402, clinicalPhase: 'NORMAL' }];
eq('قاعدهٔ دانشگاه دیگر پوشش نمی‌دهد',
  codes(checkTuitionFormulaHealth([uniRule], { contexts: uniCtx, universityId: 1 })), ['MISSING_RULE_FOR_CONTEXT']);
eq('قاعدهٔ همان دانشگاه پوشش می‌دهد',
  codes(checkTuitionFormulaHealth([uniRule], { contexts: uniCtx, universityId: 2 })), []);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۹) گزارش یکپارچه — جمع‌بندی، اسکوپ دانشجو و فیلتر بخش');
const mixedInput = {
  universityId: 7,
  cheques: [
    { id: 1, studentId: 10, studentName: 'الف', chequeNo: '123', amount: 5000, dueDate: '2026-03-01T08:00:00Z', status: 'PENDING' },
    { id: 2, studentId: 10, studentName: 'الف', chequeNo: '123', amount: 5000, dueDate: '2026-03-01T08:00:00Z', status: 'PENDING' },
    { id: 3, studentId: 10, studentName: 'الف', chequeNo: '777', amount: 0, dueDate: '2026-03-02T08:00:00Z', status: 'PENDING' },
  ] as ChequeRow[],
  paymentTransactions: [
    { id: 31, studentId: 10, amount: 1000, status: 'VERIFIED', ledgerTxnId: null, bankRefId: 'B31', createdAt: '2026-02-10T08:00:00Z' },
  ] as PaymentTxnRow[],
  ledgerPayments: [] as LedgerPaymentRow[],
  tuitionRules: [baseRule({ id: 501, code: 'VALID' })],
  contexts: [{ label: 'ok', degreeLevelId: 1, majorId: 10, facultyId: 2, entryYear: 1402, clinicalPhase: 'NORMAL' }],
  generatedAt: '2026-12-17T00:00:00.000Z',
  scanLimited: true,
};
const report = buildOpsHealthReport(mixedInput);
eq('ترتیب یافته‌ها: شدت زیاد قبل از متوسط', report.findings.map((f) => f.code),
  ['DUPLICATE_CHEQUE_REFERENCE', 'VERIFIED_WITHOUT_LEDGER', 'INVALID_CHEQUE_AMOUNT']);
eq('جمع‌بندی تعدادها', [report.summary.total, report.summary.cheque, report.summary.payment, report.summary.formula], [3, 2, 1, 0]);
eq('جمع‌بندی شدت‌ها', report.summary.bySeverity, { high: 2, medium: 1, low: 0 });
eq('شمارش اسکن‌شده‌ها', report.summary.scanned,
  { cheques: 3, paymentTransactions: 1, ledgerPayments: 0, tuitionRules: 1, activeTuitionRules: 1 });
eq('پرچم محدودیت اسکن منتقل می‌شود', report.summary.scanLimited, true);
eq('زمان تولید و اسکوپ', [report.generatedAt, report.scope], ['2026-12-17T00:00:00.000Z', { universityId: 7, studentId: null }]);
ok('همهٔ یافته‌ها معیار غیرخالی دارند', report.findings.every((f) => f.criteria.trim().length > 10));

const reportOtherStudent = buildOpsHealthReport({ ...mixedInput, studentId: 999 });
eq('drill-down دانشجوی دیگر یافته‌های چک/پرداخت را برنمی‌گرداند', reportOtherStudent.summary.total, 0);

const formulaOnly = buildOpsHealthReport({ universityId: 7, tuitionRules: [] });
eq('بخش قواعد بدون ورودی چک/پرداخت فقط NO_ACTIVE_RULES می‌دهد',
  [codes(formulaOnly.findings), formulaOnly.summary.scanned.cheques, formulaOnly.summary.scanned.tuitionRules],
  [['NO_ACTIVE_RULES'], 0, 0]);
const chequeOnly = buildOpsHealthReport({ universityId: 7, cheques: [] });
eq('بخش چک بدون ورودی قواعد، یافتهٔ فرمولی نمی‌سازد',
  [chequeOnly.findings.length, chequeOnly.summary.scanned.tuitionRules], [0, 0]);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۱۰) خروجی CSV کنترل‌شده — گارد تزریق فرمول و خط جدید');
const injReport = buildOpsHealthReport({
  universityId: 7,
  cheques: [
    { id: 1, studentId: 10, studentName: '=HYPERLINK("http://evil","x")', chequeNo: '123', amount: 5000, dueDate: '2026-03-01T08:00:00Z', status: 'PENDING' },
    { id: 2, studentId: 10, studentName: '=HYPERLINK("http://evil","x")', chequeNo: '123', amount: 5000, dueDate: '2026-03-01T08:00:00Z', status: 'PENDING' },
  ],
});
const csv = buildOpsHealthCsv(injReport);
ok('سازندهٔ CSV خودش BOM اضافه نمی‌کند (مسیر خروجی اضافه می‌کند)', !csv.startsWith('\ufeff'));
const csvLines = csv.split('\r\n');
eq('تعداد خطوط CSV = هدر + یافته‌ها', csvLines.length, injReport.findings.length + 1);
ok('هدر شامل ستون «معیار تشخیص» است', csvLines[0]?.includes('"معیار تشخیص"') === true);
ok('تعداد ستون‌های هدر با تعریف هم‌خوان است', csvLines[0]?.split(',').length === OPS_HEALTH_CSV_COLUMNS.length);
ok('فرمول =HYPERLINK با تک‌کوتیشن خنثی شده', csv.includes(`"'=HYPERLINK`));
ok('هیچ سلولی با = به‌صورت خام شروع نمی‌شود', !/,"=/.test(csv));

const nlReport = buildOpsHealthReport({
  universityId: 7,
  cheques: [
    { id: 1, studentId: 10, studentName: 'خط اول\nخط دوم', chequeNo: '123', amount: 0, dueDate: '2026-03-01T08:00:00Z', status: 'PENDING' },
  ],
});
const csvNl = buildOpsHealthCsv(nlReport);
eq('خط جدید داخل سلول به فاصله تبدیل شده و سطر نمی‌شکند', csvNl.split('\r\n').length, nlReport.findings.length + 1);
ok('متن دو خطی در یک سلول باقی می‌ماند', csvNl.includes('خط اول خط دوم'));

// ─────────────────────────────────────────────────────────────────────
console.log('\n۱۱) گاردهای امنیتی مسیر/لایهٔ داده/صفحه (تست ایستا)');
const apiSrc = read('src/app/api/admin/finance/reports/ops-health/route.ts');
const dataSrc = read('src/lib/finance-reports/ops-health-data.ts');
const pageSrc = read('src/app/admin/finance/reports/ops-health/page.tsx');
const hubSrc = read('src/app/admin/finance/reports/page.tsx');

ok('API نقش‌های مجاز مالی را الزام می‌کند',
  /requireRole\(ROLES\)/.test(apiSrc) && /'ADMIN',\s*'FINANCE_EXPERT',\s*'FINANCE',\s*'CASHIER'/.test(apiSrc));
ok('API دانشگاه فعال واقعی را الزام می‌کند',
  /getCurrentUniversity\(\)/.test(apiSrc) && /isRealUniversityId\(uni\.id\)/.test(apiSrc));
ok('API فقط فرمت‌های json/csv را می‌پذیرد',
  /FORMATS = \['json', 'csv'\]/.test(apiSrc) && /فرمت خروجی نامعتبر است/.test(apiSrc));
ok('API فقط بخش‌های سفید را می‌پذیرد',
  /OPS_HEALTH_SECTIONS[^\n]*\.includes\(sectionRaw\)/.test(apiSrc) && /بخش گزارش نامعتبر است/.test(apiSrc));
ok('API studentId را با regex عدد مثبت اعتبارسنجی می‌کند',
  /parsePositiveInt/.test(apiSrc) && /\^\\d\+\$/.test(apiSrc));
ok('API خروجی را از لایهٔ دادهٔ اسکوپ‌شده می‌گیرد',
  /loadOpsHealthReport\(\{ universityId: uni\.id, studentId, section \}\)/.test(apiSrc));
ok('API خروجی CSV را با attachment و نام امن و BOM می‌دهد',
  /attachment; filename\*=UTF-8''/.test(apiSrc) && /makeExportFilename/.test(apiSrc)
  && /buildOpsHealthCsv\(report\)/.test(apiSrc) && /new Response\('[^']*' \+ csv/.test(apiSrc));
ok('API هدرهای no-store و nosniff دارد',
  /'Cache-Control': 'no-store'/.test(apiSrc) && /no-store/.test(apiSrc) && /nosniff/.test(apiSrc));
ok('API خطای خام را لو نمی‌دهد', /خطای داخلی سرور/.test(apiSrc) && !/err\.message/.test(apiSrc));

ok('لایهٔ داده همهٔ کوئری‌ها را به دانشگاه دانشجو اسکوپ می‌کند',
  /eq\(students\.universityId, universityId\)/.test(dataSrc)
  && /payment_cheques/.test(dataSrc) && /payment_transactions/.test(dataSrc)
  && /student_ledger/.test(dataSrc) && /tuition_rules/.test(dataSrc));
ok('لایهٔ داده مالکیت دانشجو را در drill-down بررسی می‌کند',
  /eq\(students\.id, studentId\), eq\(students\.universityId, universityId\)/.test(dataSrc));
ok('لایهٔ داده فقط پرداخت‌های دفتر را می‌خواند',
  /inArray\(student_ledger\.transactionType, \['PAYMENT', 'POS_PAYMENT'\]\)/.test(dataSrc));
ok('قواعد شهریه فقط همین دانشگاه + مشترک',
  /or\(eq\(tuition_rules\.universityId, universityId\), isNull\(tuition_rules\.universityId\)\)/.test(dataSrc));
ok('لایهٔ داده سقف اسکن دارد', /OPS_HEALTH_MAX_SCAN_ROWS = \d+/.test(dataSrc));

ok('صفحه نقش‌ها را الزام و از لایهٔ امن داده می‌خواند',
  /requireRole\(ROLES\)/.test(pageSrc) && /loadOpsHealthReport\(\{ universityId: uni\.id, studentId, section \}\)/.test(pageSrc));
ok('صفحه دانشگاه غیرواقعی را رد می‌کند', /isRealUniversityId\(uni\.id\)/.test(pageSrc));
function linkTags(src: string): string[] {
  const tags: string[] = [];
  const re = /<Link\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    let j = re.lastIndex;
    let depth = 0;
    while (j < src.length) {
      const c = src[j];
      if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      else if (c === '>' && depth === 0) break;
      j += 1;
    }
    tags.push(src.slice(m.index, j + 1));
    re.lastIndex = j + 1;
  }
  return tags;
}
const pageLinks = linkTags(pageSrc);
ok('همهٔ لینک‌های صفحهٔ گزارش prefetch={false} دارند',
  pageLinks.length >= 2 && pageLinks.every((t) => /prefetch\s*=\s*\{\s*false\s*\}/.test(t)),
  pageLinks.filter((t) => !/prefetch\s*=\s*\{\s*false\s*\}/.test(t)).join('\n'));
ok('مرکز گزارش‌های مالی به گزارش عملیاتی لینک دارد',
  hubSrc.includes("href: '/admin/finance/reports/ops-health'"));

// ─────────────────────────────────────────────────────────────────────
console.log(`\nنتیجه: ${pass} ✓ / ${fail} ✗`);
if (fail > 0) process.exit(1);

