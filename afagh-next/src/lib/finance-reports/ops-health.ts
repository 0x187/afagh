/**
 * ══════════════════════════════════════════════════════════════════════
 *  گزارش عملیاتی مالی: تشخیص چک/پرداخت مشکوک + سلامت قواعد شهریه
 * ══════════════════════════════════════════════════════════════════════
 *  این ماژول **کاملاً خالص** است: بدون DB، بدون Next، بدون React.
 *  ورودی‌ها ردیف‌های همان جدول‌ها (پس از اسکوپ دانشگاه در لایهٔ داده) هستند
 *  و خروجی «یافته‌های قابل دفاع» با کد، شدت و **معیار صریح** است.
 *
 *  قواعد طراحی:
 *   ۱) هر یافته معیار دقیق خود را در فیلد `criteria` حمل می‌کند.
 *   ۲) تشخیص تکراری‌ها **در محدودهٔ یک دانشجو** انجام می‌شود (به‌جز
 *      ledgerTxnId مشترک که خودش نقض یکتایی مرجع دفتر است).
 *   ۳) تاریخ‌ها با تقویم تهران (`Asia/Tehran`) به «روز» تبدیل می‌شوند تا
 *      مرز نیمه‌شب UTC هشدار کاذب نسازد.
 *   ۴) خروجی CSV از همان گارد تزریق فرمول (`csv-injection`) عبور می‌کند.
 * ══════════════════════════════════════════════════════════════════════
 */

import { csvQuote } from '../csv-injection';
import { resolveTuitionRule, type TuitionRuleContext, type TuitionRuleLike } from '../tuition-resolver';

// ══════════════════════════════════════════════════════════════════════
//  انواع مشترک
// ══════════════════════════════════════════════════════════════════════

export type FindingSeverity = 'high' | 'medium' | 'low';
export type OpsCategory = 'CHEQUE' | 'PAYMENT' | 'FORMULA';
export type OpsEntity = 'PAYMENT_CHEQUE' | 'PAYMENT_TRANSACTION' | 'LEDGER_PAYMENT' | 'TUITION_RULE';

export interface OpsDetailRow {
  entity: OpsEntity;
  id: number;
  status?: string | null;
  amount?: number | null;
  occurredOn?: string | null;
  reference?: string | null;
  note?: string | null;
}

export interface OpsFinding {
  /** کلید پایدار یافته (برای ارجاع/لینک drill-down) */
  id: string;
  category: OpsCategory;
  /** کد ماشینی یافته؛ مستقل از متن نمایشی */
  code: string;
  severity: FindingSeverity;
  title: string;
  /** معیار صریح تشخیص — هیچ یافته‌ای بدون آن ساخته نمی‌شود */
  criteria: string;
  /** موضوع متنی (مثلاً برچسب قاعده یا بافت) */
  subject: string | null;
  studentId: number | null;
  studentCode: string | null;
  studentName: string | null;
  amount: number | null;
  occurredOn: string | null;
  entityIds: number[];
  details: OpsDetailRow[];
}

export interface OpsHealthSummary {
  total: number;
  cheque: number;
  payment: number;
  formula: number;
  bySeverity: { high: number; medium: number; low: number };
  scanned: {
    cheques: number;
    paymentTransactions: number;
    ledgerPayments: number;
    tuitionRules: number;
    activeTuitionRules: number;
  };
  scanLimited: boolean;
}

export interface OpsHealthReport {
  generatedAt: string;
  scope: { universityId: number | null; studentId: number | null };
  summary: OpsHealthSummary;
  findings: OpsFinding[];
}

// ══════════════════════════════════════════════════════════════════════
//  توابع کمکی خالص
// ══════════════════════════════════════════════════════════════════════

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const LATIN_DIGITS = '0123456789';

/** تبدیل ارقام فارسی/عربی به لاتین (بدون تغییر سایر کاراکترها) */
export function normalizeDigits(v: unknown): string {
  return String(v ?? '').replace(/[۰-۹٠-٩]/g, (ch) => {
    const i = PERSIAN_DIGITS.indexOf(ch);
    if (i >= 0) return LATIN_DIGITS[i];
    const j = ARABIC_DIGITS.indexOf(ch);
    return j >= 0 ? LATIN_DIGITS[j] : ch;
  });
}

/** هنجارسازی مرجع (شماره چک/فیش/بانکی): ارقام لاتین، بدون فاصله/خط‌تیره/نیم‌فاصله */
export function normalizeReference(v: unknown): string {
  return normalizeDigits(v)
    .replace(/[\s\u200c\u200e\u200f\-_./\\]+/g, '')
    .toLowerCase();
}

const normalizeText = (v: unknown): string => normalizeDigits(v).trim().toLowerCase();

function parseNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const raw = normalizeDigits(v).trim();
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function isPresent(v: unknown): boolean {
  return v !== null && v !== undefined && String(v).trim() !== '';
}

function toDate(v: Date | string | number | null | undefined): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const TEHRAN_DAY_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Tehran',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** روز تقویمی تهران به شکل YYYY-MM-DD؛ برای مقدار تهی/نامعتبر '' */
export function calendarDayTehran(v: Date | string | number | null | undefined): string {
  const d = toDate(v);
  if (!d) return '';
  const parts = TEHRAN_DAY_FMT.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function pushFinding(list: OpsFinding[], finding: OpsFinding, cap: number): void {
  if (list.length < cap) list.push(finding);
}

function groupBy<T>(rows: T[], keyOf: (r: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const k = keyOf(r);
    if (k === null) continue;
    const cur = map.get(k);
    if (cur) cur.push(r);
    else map.set(k, [r]);
  }
  return map;
}

function sortById<T extends { id: number }>(rows: T[] | undefined): T[] {
  return [...(rows ?? [])].sort((a, b) => a.id - b.id);
}

function detailFromRow(entity: OpsEntity, r: {
  id: number;
  status?: string | null;
  amount?: number | null;
  day?: string | null;
  reference?: string | null;
  note?: string | null;
}): OpsDetailRow {
  return {
    entity,
    id: r.id,
    status: r.status ?? null,
    amount: r.amount ?? null,
    occurredOn: r.day || null,
    reference: r.reference ?? null,
    note: r.note ?? null,
  };
}

const DEFAULT_MAX_FINDINGS = 2000;

export interface DetectorOptions {
  /** سقف یافته‌های هر بخش (محافظ حافظه؛ پیش‌فرض ۲۰۰۰) */
  maxFindings?: number;
}

// ══════════════════════════════════════════════════════════════════════
//  ۱) چک‌های مشکوک/تکراری (payment_cheques)
// ══════════════════════════════════════════════════════════════════════

export interface ChequeRow {
  id: number;
  studentId: number;
  studentCode?: string | null;
  studentName?: string | null;
  chequeNo?: string | null;
  bankName?: string | null;
  branchCode?: string | null;
  amount?: number | string | null;
  dueDate?: Date | string | null;
  status?: string | null;
  createdAt?: Date | string | null;
  universityId?: number | null;
}

export const CHEQUE_CRITERIA = {
  duplicateReference:
    'همان دانشجو + شمارهٔ چک یکسان (پس از تبدیل ارقام فارسی/عربی به لاتین و حذف فاصله/خط‌تیره) در بیش از یک چک غیرباطل‌شده (status ≠ CANCELLED)',
  duplicateAmountDue:
    'همان دانشجو + مبلغ یکسان و بزرگ‌تر از صفر + تاریخ سررسید در همان روز تقویمی تهران در بیش از یک چک غیرباطل‌شده، بدون شمارهٔ چک مشترک',
  invalidAmount:
    'چک غیرباطل‌شده (status ≠ CANCELLED) با مبلغ تهی، غیرعددی، صفر یا منفی',
} as const;

/**
 * تشخیص چک‌های تکراری/مشکوک — فقط بر پایهٔ معیارهای صریح بالا.
 * چک‌های CANCELLED در همهٔ بررسی‌ها نادیده گرفته می‌شوند (باطل‌شده = بی‌اثر).
 */
export function detectSuspiciousCheques(rows: ChequeRow[], opts: DetectorOptions = {}): OpsFinding[] {
  const cap = Math.max(1, Math.floor(opts.maxFindings ?? DEFAULT_MAX_FINDINGS));
  const findings: OpsFinding[] = [];
  const all = sortById(rows).filter((r) => Number.isFinite(r.id) && Number.isFinite(r.studentId));
  const active = all.filter((r) => normalizeText(r.status) !== 'cancelled');

  // ── ۱) شماره چک تکراری برای یک دانشجو ──
  const refGroups = groupBy(active, (r) => {
    const ref = normalizeReference(r.chequeNo);
    return ref ? `${r.studentId}|${ref}` : null;
  });
  const coveredByRef = new Set<number>();
  for (const members of refGroups.values()) {
    if (members.length < 2) continue;
    for (const m of members) coveredByRef.add(m.id);
    const first = members[0];
    const amounts = members.map((m) => parseNumber(m.amount)).filter((n): n is number => n !== null);
    const days = members.map((m) => calendarDayTehran(m.dueDate)).filter(Boolean).sort();
    pushFinding(findings, {
      id: `CHEQUE:DUPLICATE_CHEQUE_REFERENCE:${first.studentId}:${normalizeReference(first.chequeNo)}`,
      category: 'CHEQUE',
      code: 'DUPLICATE_CHEQUE_REFERENCE',
      severity: 'high',
      title: 'شمارهٔ چک تکراری برای یک دانشجو',
      criteria: CHEQUE_CRITERIA.duplicateReference,
      subject: `شماره چک ${normalizeReference(first.chequeNo)}`,
      studentId: first.studentId,
      studentCode: first.studentCode ?? null,
      studentName: first.studentName ?? null,
      amount: amounts.length ? amounts.reduce((a, b) => a + b, 0) : null,
      occurredOn: days.length ? days[days.length - 1] : null,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => detailFromRow('PAYMENT_CHEQUE', {
        id: m.id,
        status: m.status ?? null,
        amount: parseNumber(m.amount),
        day: calendarDayTehran(m.dueDate),
        reference: m.chequeNo ?? null,
        note: [m.bankName, m.branchCode].filter(Boolean).join(' / ') || null,
      })),
    }, cap);
  }

  // ── ۲) مبلغ + سررسید یکسان (بدون شماره چک مشترک) ──
  const dueGroups = groupBy(active, (r) => {
    const amount = parseNumber(r.amount);
    const day = calendarDayTehran(r.dueDate);
    if (amount === null || amount <= 0 || !day) return null;
    return `${r.studentId}|${amount}|${day}`;
  });
  for (const members of dueGroups.values()) {
    if (members.length < 2) continue;
    if (members.every((m) => coveredByRef.has(m.id))) continue;
    const first = members[0];
    const amount = parseNumber(first.amount) as number;
    const day = calendarDayTehran(first.dueDate);
    pushFinding(findings, {
      id: `CHEQUE:DUPLICATE_CHEQUE_AMOUNT_DUE:${first.studentId}:${amount}:${day}`,
      category: 'CHEQUE',
      code: 'DUPLICATE_CHEQUE_AMOUNT_DUE',
      severity: 'medium',
      title: 'چک‌های هم‌مبلغ با سررسید یکسان برای یک دانشجو',
      criteria: CHEQUE_CRITERIA.duplicateAmountDue,
      subject: `مبلغ ${amount} ریال — سررسید ${day}`,
      studentId: first.studentId,
      studentCode: first.studentCode ?? null,
      studentName: first.studentName ?? null,
      amount: members.reduce((a, m) => a + (parseNumber(m.amount) ?? 0), 0),
      occurredOn: day,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => detailFromRow('PAYMENT_CHEQUE', {
        id: m.id,
        status: m.status ?? null,
        amount: parseNumber(m.amount),
        day: calendarDayTehran(m.dueDate),
        reference: m.chequeNo ?? null,
        note: [m.bankName, m.branchCode].filter(Boolean).join(' / ') || null,
      })),
    }, cap);
  }

  // ── ۳) مبلغ نامعتبر ──
  for (const r of active) {
    const amount = parseNumber(r.amount);
    if (amount !== null && amount > 0) continue;
    pushFinding(findings, {
      id: `CHEQUE:INVALID_CHEQUE_AMOUNT:${r.id}`,
      category: 'CHEQUE',
      code: 'INVALID_CHEQUE_AMOUNT',
      severity: 'medium',
      title: 'مبلغ چک نامعتبر است',
      criteria: CHEQUE_CRITERIA.invalidAmount,
      subject: r.chequeNo ? `شماره چک ${r.chequeNo}` : `چک #${r.id}`,
      studentId: r.studentId,
      studentCode: r.studentCode ?? null,
      studentName: r.studentName ?? null,
      amount: null,
      occurredOn: calendarDayTehran(r.dueDate) || null,
      entityIds: [r.id],
      details: [detailFromRow('PAYMENT_CHEQUE', {
        id: r.id,
        status: r.status ?? null,
        amount: null,
        day: calendarDayTehran(r.dueDate),
        reference: r.chequeNo ?? null,
        note: `مبلغ خام: ${String(r.amount ?? '—')}`,
      })],
    }, cap);
  }

  return findings;
}

// ══════════════════════════════════════════════════════════════════════
//  ۲) پرداخت‌های مشکوک/تکراری (payment_transactions + student_ledger)
// ══════════════════════════════════════════════════════════════════════

export interface PaymentTxnRow {
  id: number;
  studentId: number;
  studentCode?: string | null;
  studentName?: string | null;
  amount?: number | string | null;
  status?: string | null;
  authority?: string | null;
  bankRefId?: string | null;
  gatewayId?: number | null;
  gatewayTitle?: string | null;
  ledgerTxnId?: number | null;
  createdAt?: Date | string | null;
  verifiedAt?: Date | string | null;
  universityId?: number | null;
}

export interface LedgerPaymentRow {
  id: number;
  studentId: number;
  studentCode?: string | null;
  studentName?: string | null;
  amount?: number | string | null;
  transactionType?: string | null;
  description?: string | null;
  depositType?: string | null;
  depositDate?: Date | string | null;
  receiptNo?: string | null;
  voucherNo?: string | null;
  referenceId?: number | null;
  bankName?: string | null;
  createdAt?: Date | string | null;
}

export const PAYMENT_CRITERIA = {
  duplicateBankRef:
    'همان دانشجو + همان مرجع بانکی (bankRefId) پس از هنجارسازی، در بیش از یک تراکنش با وضعیت VERIFIED',
  duplicateSameDay:
    'همان دانشجو + همان مبلغ بزرگ‌تر از صفر + همان روز تقویمی تهران (verifiedAt یا createdAt) در بیش از یک تراکنش VERIFIED بدون مرجع بانکی مشترک',
  verifiedWithoutLedger:
    'تراکنش با وضعیت VERIFIED که ledgerTxnId ندارد (پرداخت تأییدشده در دفتر مالی ثبت نشده است)',
  sharedLedgerTxn:
    'ledgerTxnId غیرخالی و مثبت در بیش از یک تراکنش پرداخت (نقض یکتایی مرجع دفتر مالی)',
  invalidAmount:
    'تراکنش پرداخت غیرپایان‌یافته (status ∉ FAILED/CANCELLED/EXPIRED) با مبلغ تهی، غیرعددی، صفر یا منفی',
  duplicateLedgerReceipt:
    'همان دانشجو + همان شمارهٔ فیش (receiptNo) پس از هنجارسازی در بیش از یک ردیف PAYMENT/POS_PAYMENT دفتر مالی',
  duplicateLedgerSameDay:
    'همان دانشجو + همان مبلغ بزرگ‌تر از صفر + همان روز تقویمی تهران (depositDate یا createdAt) + همان نوع واریز (depositType) در بیش از یک ردیف PAYMENT/POS_PAYMENT بدون شمارهٔ فیش مشترک',
  invalidLedgerAmount:
    'ردیف PAYMENT/POS_PAYMENT دفتر مالی با مبلغ تهی، غیرعددی، صفر یا منفی',
} as const;

const FAILED_TXN_STATUSES = new Set(['FAILED', 'CANCELLED', 'EXPIRED']);
const LEDGER_PAYMENT_TYPES = new Set(['PAYMENT', 'POS_PAYMENT']);

/** تشخیص تراکنش‌های درگاه پرداخت مشکوک/تکراری */
export function detectSuspiciousPaymentTransactions(
  rows: PaymentTxnRow[],
  opts: DetectorOptions = {},
): OpsFinding[] {
  const cap = Math.max(1, Math.floor(opts.maxFindings ?? DEFAULT_MAX_FINDINGS));
  const findings: OpsFinding[] = [];
  const all = sortById(rows).filter((r) => Number.isFinite(r.id) && Number.isFinite(r.studentId));
  const verified = all.filter((r) => normalizeText(r.status) === 'verified');

  // ── ۱) مرجع بانکی تکراری در تراکنش‌های تأییدشده ──
  const refGroups = groupBy(verified, (r) => {
    const ref = normalizeReference(r.bankRefId);
    return ref ? `${r.studentId}|${ref}` : null;
  });
  const coveredByRef = new Set<number>();
  for (const members of refGroups.values()) {
    if (members.length < 2) continue;
    for (const m of members) coveredByRef.add(m.id);
    const first = members[0];
    const amounts = members.map((m) => parseNumber(m.amount)).filter((n): n is number => n !== null);
    pushFinding(findings, {
      id: `PAYMENT:DUPLICATE_PAYMENT_BANK_REF:${first.studentId}:${normalizeReference(first.bankRefId)}`,
      category: 'PAYMENT',
      code: 'DUPLICATE_PAYMENT_BANK_REF',
      severity: 'high',
      title: 'مرجع بانکی تکراری در چند تراکنش تأییدشده',
      criteria: PAYMENT_CRITERIA.duplicateBankRef,
      subject: `مرجع بانکی ${normalizeReference(first.bankRefId)}`,
      studentId: first.studentId,
      studentCode: first.studentCode ?? null,
      studentName: first.studentName ?? null,
      amount: amounts.length ? amounts.reduce((a, b) => a + b, 0) : null,
      occurredOn: members.map((m) => calendarDayTehran(m.verifiedAt ?? m.createdAt)).filter(Boolean).sort().pop() ?? null,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => detailFromRow('PAYMENT_TRANSACTION', {
        id: m.id,
        status: m.status ?? null,
        amount: parseNumber(m.amount),
        day: calendarDayTehran(m.verifiedAt ?? m.createdAt),
        reference: m.bankRefId ?? m.authority ?? null,
        note: m.gatewayTitle ?? null,
      })),
    }, cap);
  }

  // ── ۲) تراکنش‌های تأییدشده هم‌مبلغ در یک روز ──
  const dayGroups = groupBy(verified, (r) => {
    const amount = parseNumber(r.amount);
    const day = calendarDayTehran(r.verifiedAt ?? r.createdAt);
    if (amount === null || amount <= 0 || !day) return null;
    return `${r.studentId}|${amount}|${day}`;
  });
  for (const members of dayGroups.values()) {
    if (members.length < 2) continue;
    if (members.every((m) => coveredByRef.has(m.id))) continue;
    const first = members[0];
    const amount = parseNumber(first.amount) as number;
    const day = calendarDayTehran(first.verifiedAt ?? first.createdAt);
    pushFinding(findings, {
      id: `PAYMENT:DUPLICATE_PAYMENT_SAME_DAY:${first.studentId}:${amount}:${day}`,
      category: 'PAYMENT',
      code: 'DUPLICATE_PAYMENT_SAME_DAY',
      severity: 'medium',
      title: 'چند پرداخت تأییدشده هم‌مبلغ در یک روز',
      criteria: PAYMENT_CRITERIA.duplicateSameDay,
      subject: `مبلغ ${amount} ریال — روز ${day}`,
      studentId: first.studentId,
      studentCode: first.studentCode ?? null,
      studentName: first.studentName ?? null,
      amount: members.reduce((a, m) => a + (parseNumber(m.amount) ?? 0), 0),
      occurredOn: day,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => detailFromRow('PAYMENT_TRANSACTION', {
        id: m.id,
        status: m.status ?? null,
        amount: parseNumber(m.amount),
        day: calendarDayTehran(m.verifiedAt ?? m.createdAt),
        reference: m.bankRefId ?? m.authority ?? null,
        note: m.gatewayTitle ?? null,
      })),
    }, cap);
  }

  // ── ۳) تأییدشده بدون ثبت در دفتر مالی ──
  for (const r of verified) {
    const lid = parseNumber(r.ledgerTxnId);
    if (lid !== null && lid > 0) continue;
    pushFinding(findings, {
      id: `PAYMENT:VERIFIED_WITHOUT_LEDGER:${r.id}`,
      category: 'PAYMENT',
      code: 'VERIFIED_WITHOUT_LEDGER',
      severity: 'high',
      title: 'پرداخت تأییدشده بدون ثبت در دفتر مالی',
      criteria: PAYMENT_CRITERIA.verifiedWithoutLedger,
      subject: r.authority ? `شناسه پرداخت ${r.authority}` : `تراکنش #${r.id}`,
      studentId: r.studentId,
      studentCode: r.studentCode ?? null,
      studentName: r.studentName ?? null,
      amount: parseNumber(r.amount),
      occurredOn: calendarDayTehran(r.verifiedAt ?? r.createdAt) || null,
      entityIds: [r.id],
      details: [detailFromRow('PAYMENT_TRANSACTION', {
        id: r.id,
        status: r.status ?? null,
        amount: parseNumber(r.amount),
        day: calendarDayTehran(r.verifiedAt ?? r.createdAt),
        reference: r.bankRefId ?? r.authority ?? null,
        note: r.gatewayTitle ?? null,
      })],
    }, cap);
  }

  // ── ۴) ledgerTxnId مشترک بین چند تراکنش ──
  const ledgerGroups = groupBy(all, (r) => {
    const lid = parseNumber(r.ledgerTxnId);
    return lid !== null && lid > 0 ? String(lid) : null;
  });
  for (const members of ledgerGroups.values()) {
    if (members.length < 2) continue;
    const first = members[0];
    const sameStudent = members.every((m) => m.studentId === first.studentId);
    const amounts = members.map((m) => parseNumber(m.amount)).filter((n): n is number => n !== null);
    const ledgerId = parseNumber(first.ledgerTxnId);
    pushFinding(findings, {
      id: `PAYMENT:SHARED_PAYMENT_LEDGER_TXN:${ledgerId}`,
      category: 'PAYMENT',
      code: 'SHARED_PAYMENT_LEDGER_TXN',
      severity: 'high',
      title: 'چند تراکنش پرداخت به یک ردیف دفتر مالی اشاره می‌کنند',
      criteria: PAYMENT_CRITERIA.sharedLedgerTxn,
      subject: `ledgerTxnId=${ledgerId}`,
      studentId: sameStudent ? first.studentId : null,
      studentCode: sameStudent ? first.studentCode ?? null : null,
      studentName: sameStudent ? first.studentName ?? null : null,
      amount: amounts.length ? amounts.reduce((a, b) => a + b, 0) : null,
      occurredOn: members.map((m) => calendarDayTehran(m.verifiedAt ?? m.createdAt)).filter(Boolean).sort().pop() ?? null,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => detailFromRow('PAYMENT_TRANSACTION', {
        id: m.id,
        status: m.status ?? null,
        amount: parseNumber(m.amount),
        day: calendarDayTehran(m.verifiedAt ?? m.createdAt),
        reference: m.bankRefId ?? m.authority ?? null,
        note: `دانشجو ${m.studentId}${m.gatewayTitle ? ` — ${m.gatewayTitle}` : ''}`,
      })),
    }, cap);
  }

  // ── ۵) مبلغ نامعتبر ──
  for (const r of all) {
    if (FAILED_TXN_STATUSES.has(normalizeText(r.status).toUpperCase())) continue;
    const amount = parseNumber(r.amount);
    if (amount !== null && amount > 0) continue;
    pushFinding(findings, {
      id: `PAYMENT:INVALID_PAYMENT_AMOUNT:${r.id}`,
      category: 'PAYMENT',
      code: 'INVALID_PAYMENT_AMOUNT',
      severity: 'medium',
      title: 'مبلغ تراکنش پرداخت نامعتبر است',
      criteria: PAYMENT_CRITERIA.invalidAmount,
      subject: r.authority ? `شناسه پرداخت ${r.authority}` : `تراکنش #${r.id}`,
      studentId: r.studentId,
      studentCode: r.studentCode ?? null,
      studentName: r.studentName ?? null,
      amount: null,
      occurredOn: calendarDayTehran(r.createdAt) || null,
      entityIds: [r.id],
      details: [detailFromRow('PAYMENT_TRANSACTION', {
        id: r.id,
        status: r.status ?? null,
        amount: null,
        day: calendarDayTehran(r.createdAt),
        reference: r.authority ?? null,
        note: `مبلغ خام: ${String(r.amount ?? '—')}`,
      })],
    }, cap);
  }

  return findings;
}

/** تشخیص ردیف‌های پرداخت دفتر مالی مشکوک/تکراری */
export function detectSuspiciousLedgerPayments(
  rows: LedgerPaymentRow[],
  opts: DetectorOptions = {},
): OpsFinding[] {
  const cap = Math.max(1, Math.floor(opts.maxFindings ?? DEFAULT_MAX_FINDINGS));
  const findings: OpsFinding[] = [];
  const all = sortById(rows).filter(
    (r) => Number.isFinite(r.id) && Number.isFinite(r.studentId)
      && LEDGER_PAYMENT_TYPES.has(normalizeText(r.transactionType ?? 'PAYMENT').toUpperCase()),
  );

  // ── ۱) شمارهٔ فیش تکراری برای یک دانشجو ──
  const receiptGroups = groupBy(all, (r) => {
    const ref = normalizeReference(r.receiptNo);
    return ref ? `${r.studentId}|${ref}` : null;
  });
  const coveredByReceipt = new Set<number>();
  for (const members of receiptGroups.values()) {
    if (members.length < 2) continue;
    for (const m of members) coveredByReceipt.add(m.id);
    const first = members[0];
    const amounts = members.map((m) => parseNumber(m.amount)).filter((n): n is number => n !== null);
    pushFinding(findings, {
      id: `PAYMENT:DUPLICATE_LEDGER_RECEIPT:${first.studentId}:${normalizeReference(first.receiptNo)}`,
      category: 'PAYMENT',
      code: 'DUPLICATE_LEDGER_RECEIPT',
      severity: 'high',
      title: 'شمارهٔ فیش پرداخت تکراری برای یک دانشجو',
      criteria: PAYMENT_CRITERIA.duplicateLedgerReceipt,
      subject: `شماره فیش ${normalizeReference(first.receiptNo)}`,
      studentId: first.studentId,
      studentCode: first.studentCode ?? null,
      studentName: first.studentName ?? null,
      amount: amounts.length ? amounts.reduce((a, b) => a + b, 0) : null,
      occurredOn: members.map((m) => calendarDayTehran(m.depositDate ?? m.createdAt)).filter(Boolean).sort().pop() ?? null,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => detailFromRow('LEDGER_PAYMENT', {
        id: m.id,
        status: m.transactionType ?? null,
        amount: parseNumber(m.amount),
        day: calendarDayTehran(m.depositDate ?? m.createdAt),
        reference: m.receiptNo ?? null,
        note: [m.depositType, m.bankName].filter(Boolean).join(' / ') || m.description || null,
      })),
    }, cap);
  }

  // ── ۲) ردیف‌های هم‌مبلغ/هم‌روز/هم‌نوع واریز ──
  const dayGroups = groupBy(all, (r) => {
    const amount = parseNumber(r.amount);
    const day = calendarDayTehran(r.depositDate ?? r.createdAt);
    if (amount === null || amount <= 0 || !day) return null;
    const depositType = normalizeText(r.depositType);
    return `${r.studentId}|${amount}|${day}|${depositType}`;
  });
  for (const members of dayGroups.values()) {
    if (members.length < 2) continue;
    if (members.every((m) => coveredByReceipt.has(m.id))) continue;
    const first = members[0];
    const amount = parseNumber(first.amount) as number;
    const day = calendarDayTehran(first.depositDate ?? first.createdAt);
    const depositType = normalizeText(first.depositType) || 'نامشخص';
    pushFinding(findings, {
      id: `PAYMENT:DUPLICATE_LEDGER_PAYMENT_SAME_DAY:${first.studentId}:${amount}:${day}:${normalizeText(first.depositType)}`,
      category: 'PAYMENT',
      code: 'DUPLICATE_LEDGER_PAYMENT_SAME_DAY',
      severity: 'medium',
      title: 'چند ردیف پرداخت هم‌مبلغ در یک روز با یک نوع واریز',
      criteria: PAYMENT_CRITERIA.duplicateLedgerSameDay,
      subject: `مبلغ ${amount} ریال — روز ${day} — نوع ${depositType}`,
      studentId: first.studentId,
      studentCode: first.studentCode ?? null,
      studentName: first.studentName ?? null,
      amount: members.reduce((a, m) => a + (parseNumber(m.amount) ?? 0), 0),
      occurredOn: day,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => detailFromRow('LEDGER_PAYMENT', {
        id: m.id,
        status: m.transactionType ?? null,
        amount: parseNumber(m.amount),
        day: calendarDayTehran(m.depositDate ?? m.createdAt),
        reference: m.receiptNo ?? m.voucherNo ?? null,
        note: [m.depositType, m.description].filter(Boolean).join(' / ') || null,
      })),
    }, cap);
  }

  // ── ۳) مبلغ نامعتبر ──
  for (const r of all) {
    const amount = parseNumber(r.amount);
    if (amount !== null && amount > 0) continue;
    pushFinding(findings, {
      id: `PAYMENT:INVALID_LEDGER_PAYMENT_AMOUNT:${r.id}`,
      category: 'PAYMENT',
      code: 'INVALID_LEDGER_PAYMENT_AMOUNT',
      severity: 'medium',
      title: 'مبلغ ردیف پرداخت دفتر مالی نامعتبر است',
      criteria: PAYMENT_CRITERIA.invalidLedgerAmount,
      subject: r.receiptNo ? `شماره فیش ${r.receiptNo}` : `ردیف #${r.id}`,
      studentId: r.studentId,
      studentCode: r.studentCode ?? null,
      studentName: r.studentName ?? null,
      amount: null,
      occurredOn: calendarDayTehran(r.depositDate ?? r.createdAt) || null,
      entityIds: [r.id],
      details: [detailFromRow('LEDGER_PAYMENT', {
        id: r.id,
        status: r.transactionType ?? null,
        amount: null,
        day: calendarDayTehran(r.depositDate ?? r.createdAt),
        reference: r.receiptNo ?? null,
        note: `مبلغ خام: ${String(r.amount ?? '—')}`,
      })],
    }, cap);
  }

  return findings;
}

/** تشخیص ترکیبی پرداخت‌ها (تراکنش درگاه + دفتر مالی) */
export function detectSuspiciousPayments(
  input: { transactions?: PaymentTxnRow[]; ledgerPayments?: LedgerPaymentRow[] },
  opts: DetectorOptions = {},
): OpsFinding[] {
  return [
    ...detectSuspiciousPaymentTransactions(input.transactions ?? [], opts),
    ...detectSuspiciousLedgerPayments(input.ledgerPayments ?? [], opts),
  ];
}

// ══════════════════════════════════════════════════════════════════════
//  ۳) سلامت قواعد شهریه (tuition_rules): پارامتر ناقص/نامعتبر/همپوشان
// ══════════════════════════════════════════════════════════════════════

export interface TuitionRuleHealthRow {
  id: number;
  code?: string | null;
  title?: string | null;
  degreeLevelId?: number | null;
  majorId?: number | null;
  facultyId?: number | null;
  termType?: string | null;
  offeringType?: string | null;
  entryYearFrom?: number | null;
  entryYearTo?: number | null;
  termFrom?: string | null;
  termTo?: string | null;
  entryTermId?: number | null;
  currentTermId?: number | null;
  clinicalPhase?: string | null;
  fixedAmount?: number | string | null;
  perUnitTheory?: number | string | null;
  perUnitPractical?: number | string | null;
  perUnitGeneral?: number | string | null;
  minSummerUnits?: number | string | null;
  percentUnderMin?: number | string | null;
  priority?: number | string | null;
  isActive?: number | null;
  universityId?: number | null;
  note?: string | null;
}

export interface TuitionContextInput {
  label?: string | null;
  degreeLevelId: number | null;
  majorId?: number | null;
  facultyId?: number | null;
  entryYear?: number | null;
  termType?: string | null;
  offeringType?: string | null;
  clinicalPhase?: string | null;
  entryTermId?: number | null;
  currentTermId?: number | null;
  termCode?: string | null;
}

export interface FormulaHealthOptions extends DetectorOptions {
  contexts?: TuitionContextInput[];
  universityId?: number | null;
}

export const FORMULA_CRITERIA = {
  noActiveRules: 'هیچ ردیف فعالی (isActive = 1 یا تهی) در قواعد شهریه یافت نشد',
  invalidYearRange: 'entryYearFrom و entryYearTo هر دو مقدار دارند ولی entryYearFrom > entryYearTo',
  invalidTermRange: 'termFrom/termTo باید عدد نیمسال باشند و termFrom ≤ termTo',
  invalidRate: 'نرخ ثابت/نظری/عملی/عمومی (یا درصد/حداقل واحد تابستان) غیرعددی یا منفی است',
  missingRates: 'هر چهار نرخ fixedAmount/perUnitTheory/perUnitPractical/perUnitGeneral صفر یا خالی‌اند',
  incompleteSummer:
    'تنها یکی از دو پارامتر تابستان (minSummerUnits و percentUnderMin) تعریف شده و جفتش خالی است',
  invalidSummerPercent: 'percentUnderMin باید عددی بین ۰ تا ۱۰۰ باشد',
  invalidSummerUnits: 'minSummerUnits باید عدد صحیح نامنفی باشد',
  duplicateCode: 'بیش از یک قاعدهٔ فعال کد یکسان (پس از هنجارسازی) دارند',
  identicalScope:
    'بیش از یک قاعدهٔ فعال همهٔ کلیدهای دامنه (مقطع/رشته/دانشکده/نوع ترم/نوع درس/فاز بالینی/نیمسال ورود و جاری/بازهٔ سال و نیمسال) را یکسان دارند',
  overlappingRange:
    'دو قاعدهٔ فعال دامنهٔ ساختاری یکسان دارند، دامنهٔ کاملشان یکسان نیست، و بازهٔ سال ورود و بازهٔ نیمسال آن‌ها همپوشانی دارد',
  missingContext:
    'برای بافت دانشجو (مقطع/رشته/دانشکده/ورودی/…) هیچ قاعدهٔ فعالی مطابق resolver شهریه پیدا نشد',
} as const;

const yearOf = (v: unknown): number | null => {
  const n = parseNumber(v);
  return n === null ? null : n;
};

function ruleLabel(r: TuitionRuleHealthRow): string {
  const code = String(r.code ?? '').trim();
  const title = String(r.title ?? '').trim();
  if (code && title) return `${code} — ${title}`;
  return code || title || `قاعده #${r.id}`;
}

function ruleDetail(r: TuitionRuleHealthRow, note?: string | null): OpsDetailRow {
  return {
    entity: 'TUITION_RULE',
    id: r.id,
    status: 'ACTIVE',
    amount: null,
    occurredOn: null,
    reference: r.code ?? null,
    note: note ?? r.title ?? null,
  };
}

function baseScopeKey(r: TuitionRuleHealthRow): string {
  return [
    r.degreeLevelId ?? '',
    r.majorId ?? '',
    r.facultyId ?? '',
    normalizeText(r.termType),
    normalizeText(r.offeringType),
    normalizeText(r.clinicalPhase),
    r.entryTermId ?? '',
    r.currentTermId ?? '',
  ].join('|');
}

function fullScopeKey(r: TuitionRuleHealthRow): string {
  return [
    baseScopeKey(r),
    r.entryYearFrom ?? '',
    r.entryYearTo ?? '',
    normalizeText(r.termFrom),
    normalizeText(r.termTo),
  ].join('|');
}

function yearRangeValid(r: TuitionRuleHealthRow): boolean {
  const from = yearOf(r.entryYearFrom);
  const to = yearOf(r.entryYearTo);
  return !(from !== null && to !== null && from > to);
}

function termRangeValid(r: TuitionRuleHealthRow): boolean {
  const parseTerm = (v: unknown): number | null => (isPresent(v) ? parseNumber(v) : null);
  const fromRaw = r.termFrom;
  const toRaw = r.termTo;
  if (isPresent(fromRaw) && parseTerm(fromRaw) === null) return false;
  if (isPresent(toRaw) && parseTerm(toRaw) === null) return false;
  const from = parseTerm(fromRaw);
  const to = parseTerm(toRaw);
  return !(from !== null && to !== null && from > to);
}

function rangesOverlap(
  aFrom: number | null, aTo: number | null,
  bFrom: number | null, bTo: number | null,
): boolean {
  const aLo = aFrom ?? -Infinity;
  const aHi = aTo ?? Infinity;
  const bLo = bFrom ?? -Infinity;
  const bHi = bTo ?? Infinity;
  return aLo <= bHi && bLo <= aHi;
}

function ruleCoversTermCode(r: TuitionRuleHealthRow, termCode: string | null | undefined): boolean {
  if (!termCode) return true;
  const code = parseNumber(termCode);
  if (code === null) return true;
  const from = isPresent(r.termFrom) ? parseNumber(r.termFrom) : null;
  const to = isPresent(r.termTo) ? parseNumber(r.termTo) : null;
  if (from !== null && code < from) return false;
  if (to !== null && code > to) return false;
  return true;
}

function isActiveRule(r: TuitionRuleHealthRow): boolean {
  return r.isActive === null || r.isActive === undefined || Number(r.isActive) === 1;
}

/**
 * بررسی سلامت قواعد شهریه:
 *   • نبود قاعدهٔ فعال / نبود قاعده برای بافت دانشجو (پوشش)
 *   • بازه‌های سال/نیمسال نامعتبر، نرخ منفی/غیرعددی، قاعدهٔ بدون هیچ نرخ
 *   • پارامترهای ناقص تابستان
 *   • کد تکراری، دامنهٔ یکسان (قاعدهٔ تکراری) و همپوشانی بازه‌ها
 */
export function checkTuitionFormulaHealth(
  rules: TuitionRuleHealthRow[],
  opts: FormulaHealthOptions = {},
): OpsFinding[] {
  const cap = Math.max(1, Math.floor(opts.maxFindings ?? DEFAULT_MAX_FINDINGS));
  const findings: OpsFinding[] = [];
  const all = sortById(rules).filter((r) => Number.isFinite(r.id));
  const active = all.filter(isActiveRule);

  const push = (f: OpsFinding) => pushFinding(findings, f, cap);

  if (active.length === 0) {
    push({
      id: 'FORMULA:NO_ACTIVE_RULES',
      category: 'FORMULA',
      code: 'NO_ACTIVE_RULES',
      severity: 'high',
      title: 'هیچ قاعدهٔ شهریهٔ فعالی وجود ندارد',
      criteria: FORMULA_CRITERIA.noActiveRules,
      subject: null,
      studentId: null, studentCode: null, studentName: null,
      amount: null, occurredOn: null,
      entityIds: [], details: [],
    });
    return findings;
  }

  // ── بررسی‌های تک‌قاعده‌ای ──
  for (const r of active) {
    const label = ruleLabel(r);

    // بازهٔ سال ورود
    if (!yearRangeValid(r)) {
      push({
        id: `FORMULA:INVALID_YEAR_RANGE:${r.id}`,
        category: 'FORMULA', code: 'INVALID_YEAR_RANGE', severity: 'high',
        title: 'بازهٔ سال ورود قاعده نامعتبر است',
        criteria: FORMULA_CRITERIA.invalidYearRange,
        subject: label,
        studentId: null, studentCode: null, studentName: null,
        amount: null, occurredOn: null,
        entityIds: [r.id],
        details: [ruleDetail(r, `entryYearFrom=${r.entryYearFrom} > entryYearTo=${r.entryYearTo}`)],
      });
    }

    // بازهٔ نیمسال
    if (!termRangeValid(r)) {
      push({
        id: `FORMULA:INVALID_TERM_RANGE:${r.id}`,
        category: 'FORMULA', code: 'INVALID_TERM_RANGE', severity: 'high',
        title: 'بازهٔ نیمسال قاعده نامعتبر است',
        criteria: FORMULA_CRITERIA.invalidTermRange,
        subject: label,
        studentId: null, studentCode: null, studentName: null,
        amount: null, occurredOn: null,
        entityIds: [r.id],
        details: [ruleDetail(r, `termFrom=${r.termFrom ?? '—'} — termTo=${r.termTo ?? '—'}`)],
      });
    }

    // نرخ‌ها
    const rawRates = [r.fixedAmount, r.perUnitTheory, r.perUnitPractical, r.perUnitGeneral];
    const rates = rawRates.map((x) => parseNumber(x) ?? 0);
    const badRate = rawRates.some((raw, i) => (isPresent(raw) && parseNumber(raw) === null) || (isPresent(raw) && (parseNumber(raw) as number) < 0));
    if (badRate) {
      push({
        id: `FORMULA:INVALID_RULE_RATE:${r.id}`,
        category: 'FORMULA', code: 'INVALID_RULE_RATE', severity: 'high',
        title: 'نرخ شهریهٔ قاعده نامعتبر یا منفی است',
        criteria: FORMULA_CRITERIA.invalidRate,
        subject: label,
        studentId: null, studentCode: null, studentName: null,
        amount: null, occurredOn: null,
        entityIds: [r.id],
        details: [ruleDetail(
          r,
          `ثابت=${String(r.fixedAmount ?? '—')}، نظری=${String(r.perUnitTheory ?? '—')}، عملی=${String(r.perUnitPractical ?? '—')}، عمومی=${String(r.perUnitGeneral ?? '—')}`,
        )],
      });
    } else if (rates.every((n) => n === 0)) {
      push({
        id: `FORMULA:MISSING_RULE_RATES:${r.id}`,
        category: 'FORMULA', code: 'MISSING_RULE_RATES', severity: 'medium',
        title: 'قاعدهٔ فعال هیچ نرخی ندارد',
        criteria: FORMULA_CRITERIA.missingRates,
        subject: label,
        studentId: null, studentCode: null, studentName: null,
        amount: null, occurredOn: null,
        entityIds: [r.id],
        details: [ruleDetail(r, 'هر چهار نرخ صفر یا خالی است')],
      });
    }

    // پارامترهای تابستان
    const hasMin = isPresent(r.minSummerUnits);
    const hasPct = isPresent(r.percentUnderMin);
    if (hasMin !== hasPct) {
      push({
        id: `FORMULA:INCOMPLETE_SUMMER_PARAMS:${r.id}`,
        category: 'FORMULA', code: 'INCOMPLETE_SUMMER_PARAMS', severity: 'medium',
        title: 'پارامترهای تابستان قاعده ناقص است',
        criteria: FORMULA_CRITERIA.incompleteSummer,
        subject: label,
        studentId: null, studentCode: null, studentName: null,
        amount: null, occurredOn: null,
        entityIds: [r.id],
        details: [ruleDetail(r, `minSummerUnits=${String(r.minSummerUnits ?? '—')} — percentUnderMin=${String(r.percentUnderMin ?? '—')}`)],
      });
    }
    if (hasPct) {
      const pct = parseNumber(r.percentUnderMin);
      if (pct === null || pct < 0 || pct > 100) {
        push({
          id: `FORMULA:INVALID_SUMMER_PERCENT:${r.id}`,
          category: 'FORMULA', code: 'INVALID_SUMMER_PERCENT', severity: 'medium',
          title: 'درصد تابستان قاعده نامعتبر است',
          criteria: FORMULA_CRITERIA.invalidSummerPercent,
          subject: label,
          studentId: null, studentCode: null, studentName: null,
          amount: null, occurredOn: null,
          entityIds: [r.id],
          details: [ruleDetail(r, `percentUnderMin=${String(r.percentUnderMin ?? '—')}`)],
        });
      }
    }
    if (hasMin) {
      const minUnits = parseNumber(r.minSummerUnits);
      if (minUnits === null || minUnits < 0 || !Number.isInteger(minUnits)) {
        push({
          id: `FORMULA:INVALID_SUMMER_UNITS:${r.id}`,
          category: 'FORMULA', code: 'INVALID_SUMMER_UNITS', severity: 'medium',
          title: 'حداقل واحد تابستان قاعده نامعتبر است',
          criteria: FORMULA_CRITERIA.invalidSummerUnits,
          subject: label,
          studentId: null, studentCode: null, studentName: null,
          amount: null, occurredOn: null,
          entityIds: [r.id],
          details: [ruleDetail(r, `minSummerUnits=${String(r.minSummerUnits ?? '—')}`)],
        });
      }
    }
  }

  // ── کد تکراری ──
  const codeGroups = groupBy(active, (r) => {
    const code = normalizeText(r.code);
    return code ? code : null;
  });
  for (const members of codeGroups.values()) {
    if (members.length < 2) continue;
    push({
      id: `FORMULA:DUPLICATE_RULE_CODE:${normalizeText(members[0].code)}`,
      category: 'FORMULA', code: 'DUPLICATE_RULE_CODE', severity: 'medium',
      title: 'کد قاعدهٔ شهریه تکراری است',
      criteria: FORMULA_CRITERIA.duplicateCode,
      subject: normalizeText(members[0].code),
      studentId: null, studentCode: null, studentName: null,
      amount: null, occurredOn: null,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => ruleDetail(m)),
    });
  }

  // ── دامنهٔ کاملاً یکسان (قاعدهٔ تکراری) ──
  const scopeGroups = groupBy(active, (r) => fullScopeKey(r));
  for (const members of scopeGroups.values()) {
    if (members.length < 2) continue;
    push({
      id: `FORMULA:IDENTICAL_RULE_SCOPE:${fullScopeKey(members[0])}`,
      category: 'FORMULA', code: 'IDENTICAL_RULE_SCOPE', severity: 'medium',
      title: 'چند قاعدهٔ فعال دامنهٔ کاملاً یکسان دارند',
      criteria: FORMULA_CRITERIA.identicalScope,
      subject: members.map(ruleLabel).join(' ↔ '),
      studentId: null, studentCode: null, studentName: null,
      amount: null, occurredOn: null,
      entityIds: members.map((m) => m.id),
      details: members.map((m) => ruleDetail(m, `priority=${String(m.priority ?? '—')}`)),
    });
  }

  // ── همپوشانی بازه‌ها در دامنهٔ ساختاری یکسان ──
  const baseGroups = groupBy(active, (r) => baseScopeKey(r));
  let pairChecks = 0;
  const MAX_PAIR_CHECKS = 10000;
  outer: for (const members of baseGroups.values()) {
    if (members.length < 2) continue;
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        if (pairChecks >= MAX_PAIR_CHECKS) break outer;
        pairChecks += 1;
        const a = members[i];
        const b = members[j];
        if (fullScopeKey(a) === fullScopeKey(b)) continue; // در IDENTICAL_RULE_SCOPE پوشش داده شد
        if (!yearRangeValid(a) || !yearRangeValid(b) || !termRangeValid(a) || !termRangeValid(b)) continue;
        const yearsOverlap = rangesOverlap(
          yearOf(a.entryYearFrom), yearOf(a.entryYearTo),
          yearOf(b.entryYearFrom), yearOf(b.entryYearTo),
        );
        if (!yearsOverlap) continue;
        const aFrom = isPresent(a.termFrom) ? parseNumber(a.termFrom) : null;
        const aTo = isPresent(a.termTo) ? parseNumber(a.termTo) : null;
        const bFrom = isPresent(b.termFrom) ? parseNumber(b.termFrom) : null;
        const bTo = isPresent(b.termTo) ? parseNumber(b.termTo) : null;
        if (!rangesOverlap(aFrom, aTo, bFrom, bTo)) continue;
        const [loId, hiId] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
        push({
          id: `FORMULA:OVERLAPPING_RULE_RANGE:${loId}:${hiId}`,
          category: 'FORMULA', code: 'OVERLAPPING_RULE_RANGE', severity: 'medium',
          title: 'همپوشانی بازهٔ دو قاعدهٔ فعال',
          criteria: FORMULA_CRITERIA.overlappingRange,
          subject: `${ruleLabel(a)} ↔ ${ruleLabel(b)}`,
          studentId: null, studentCode: null, studentName: null,
          amount: null, occurredOn: null,
          entityIds: [loId, hiId],
          details: [ruleDetail(a), ruleDetail(b)],
        });
      }
    }
  }

  // ── پوشش بافت‌های دانشجویی (در صورت ارائه) ──
  const contexts = opts.contexts ?? [];
  for (let i = 0; i < contexts.length; i += 1) {
    const ctx = contexts[i];
    const label = String(ctx.label ?? '').trim() || `بافت #${i + 1}`;
    const eligible = active.filter((r) => ruleCoversTermCode(r, ctx.termCode));
    const canonical: TuitionRuleLike[] = eligible.map((r) => ({
      id: r.id,
      degreeLevelId: r.degreeLevelId ?? null,
      majorId: r.majorId ?? null,
      facultyId: r.facultyId ?? null,
      termType: r.termType ?? null,
      offeringType: r.offeringType ?? null,
      clinicalPhase: r.clinicalPhase ?? null,
      entryYearFrom: r.entryYearFrom ?? null,
      entryYearTo: r.entryYearTo ?? null,
      entryTermId: r.entryTermId ?? null,
      currentTermId: r.currentTermId ?? null,
      fixedAmount: r.fixedAmount ?? 0,
      perUnitTheory: r.perUnitTheory ?? 0,
      perUnitPractical: r.perUnitPractical ?? 0,
      perUnitGeneral: r.perUnitGeneral ?? 0,
      minSummerUnits: r.minSummerUnits ?? null,
      percentUnderMin: r.percentUnderMin ?? null,
      priority: parseNumber(r.priority),
      isActive: r.isActive ?? null,
      universityId: r.universityId ?? null,
    }));
    const ruleCtx: TuitionRuleContext = {
      degreeLevelId: ctx.degreeLevelId ?? null,
      majorId: ctx.majorId ?? null,
      facultyId: ctx.facultyId ?? null,
      entryYear: ctx.entryYear ?? null,
      termType: ctx.termType ?? null,
      offeringType: ctx.offeringType ?? null,
      clinicalPhase: ctx.clinicalPhase ?? null,
      entryTermId: ctx.entryTermId ?? null,
      currentTermId: ctx.currentTermId ?? null,
      universityId: opts.universityId ?? null,
    };
    if (resolveTuitionRule(canonical, ruleCtx)) continue;
    push({
      id: `FORMULA:MISSING_RULE_FOR_CONTEXT:${i}:${label}`,
      category: 'FORMULA', code: 'MISSING_RULE_FOR_CONTEXT', severity: 'high',
      title: 'قاعدهٔ شهریه‌ای برای این بافت دانشجو یافت نشد',
      criteria: FORMULA_CRITERIA.missingContext,
      subject: label,
      studentId: null, studentCode: null, studentName: null,
      amount: null, occurredOn: null,
      entityIds: [], details: [],
    });
  }

  return findings;
}

// ══════════════════════════════════════════════════════════════════════
//  ۴) ساخت گزارش یکپارچه + خروجی CSV کنترل‌شده
// ══════════════════════════════════════════════════════════════════════

export interface OpsHealthInput {
  universityId: number | null;
  studentId?: number | null;
  /** هر بخشی که `undefined` باشد اصلاً اسکن نمی‌شود (فیلتر بخش در لایهٔ داده) */
  cheques?: ChequeRow[];
  paymentTransactions?: PaymentTxnRow[];
  ledgerPayments?: LedgerPaymentRow[];
  tuitionRules?: TuitionRuleHealthRow[];
  contexts?: TuitionContextInput[];
  scanLimited?: boolean;
  generatedAt?: string;
  maxFindings?: number;
}

const SEVERITY_RANK: Record<FindingSeverity, number> = { high: 0, medium: 1, low: 2 };
const CATEGORY_RANK: Record<OpsCategory, number> = { CHEQUE: 0, PAYMENT: 1, FORMULA: 2 };

export function sortOpsFindings(findings: OpsFinding[]): OpsFinding[] {
  return [...findings].sort((a, b) => {
    const s = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (s !== 0) return s;
    const c = CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category];
    if (c !== 0) return c;
    const sa = a.studentId ?? Number.MAX_SAFE_INTEGER;
    const sb = b.studentId ?? Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function buildOpsHealthReport(input: OpsHealthInput): OpsHealthReport {
  const maxFindings = input.maxFindings ?? DEFAULT_MAX_FINDINGS;
  const cheques = input.cheques ?? [];
  const transactions = input.paymentTransactions ?? [];
  const ledgerPayments = input.ledgerPayments ?? [];
  const rules = input.tuitionRules ?? [];

  let findings: OpsFinding[] = [];
  if (input.cheques !== undefined) {
    findings.push(...detectSuspiciousCheques(cheques, { maxFindings }));
  }
  if (input.paymentTransactions !== undefined || input.ledgerPayments !== undefined) {
    findings.push(...detectSuspiciousPayments(
      { transactions: input.paymentTransactions, ledgerPayments: input.ledgerPayments },
      { maxFindings },
    ));
  }
  if (input.tuitionRules !== undefined) {
    findings.push(...checkTuitionFormulaHealth(rules, {
      contexts: input.contexts,
      universityId: input.universityId,
      maxFindings,
    }));
  }

  // 🔒 در drill-down یک دانشجو، یافته‌های سایر دانشجویان هرگز برنمی‌گردند.
  if (input.studentId) {
    findings = findings.filter((f) => f.category === 'FORMULA' || f.studentId === input.studentId);
  }
  findings = sortOpsFindings(findings);

  const bySeverity = { high: 0, medium: 0, low: 0 };
  for (const f of findings) bySeverity[f.severity] += 1;
  const activeTuitionRules = rules.filter(isActiveRule).length;

  return {
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    scope: { universityId: input.universityId, studentId: input.studentId ?? null },
    summary: {
      total: findings.length,
      cheque: findings.filter((f) => f.category === 'CHEQUE').length,
      payment: findings.filter((f) => f.category === 'PAYMENT').length,
      formula: findings.filter((f) => f.category === 'FORMULA').length,
      bySeverity,
      scanned: {
        cheques: input.cheques !== undefined ? cheques.length : 0,
        paymentTransactions: input.paymentTransactions !== undefined ? transactions.length : 0,
        ledgerPayments: input.ledgerPayments !== undefined ? ledgerPayments.length : 0,
        tuitionRules: input.tuitionRules !== undefined ? rules.length : 0,
        activeTuitionRules: input.tuitionRules !== undefined ? activeTuitionRules : 0,
      },
      scanLimited: input.scanLimited === true,
    },
    findings,
  };
}

// ── خروجی CSV ──

const CATEGORY_FA: Record<OpsCategory, string> = {
  CHEQUE: 'چک',
  PAYMENT: 'پرداخت',
  FORMULA: 'قاعدهٔ شهریه',
};

const SEVERITY_FA: Record<FindingSeverity, string> = {
  high: 'زیاد',
  medium: 'متوسط',
  low: 'کم',
};

const ENTITY_FA: Record<OpsEntity, string> = {
  PAYMENT_CHEQUE: 'چک',
  PAYMENT_TRANSACTION: 'تراکنش پرداخت',
  LEDGER_PAYMENT: 'ردیف پرداخت دفتر کل',
  TUITION_RULE: 'قاعدهٔ شهریه',
};

export const OPS_HEALTH_CSV_COLUMNS = [
  { key: 'category', title: 'دسته' },
  { key: 'severity', title: 'شدت' },
  { key: 'code', title: 'کد یافته' },
  { key: 'title', title: 'عنوان' },
  { key: 'criteria', title: 'معیار تشخیص' },
  { key: 'subject', title: 'موضوع' },
  { key: 'studentId', title: 'شناسه دانشجو' },
  { key: 'studentCode', title: 'شماره دانشجویی' },
  { key: 'studentName', title: 'نام دانشجو' },
  { key: 'amount', title: 'مبلغ (ریال)' },
  { key: 'occurredOn', title: 'تاریخ' },
  { key: 'entityIds', title: 'شناسه‌های ردیف' },
  { key: 'details', title: 'جزئیات' },
] as const;

function detailLine(d: OpsDetailRow): string {
  const bits: string[] = [`${ENTITY_FA[d.entity]}#${d.id}`];
  if (d.status) bits.push(`وضعیت=${d.status}`);
  if (d.amount !== null && d.amount !== undefined) bits.push(`مبلغ=${d.amount}`);
  if (d.occurredOn) bits.push(`تاریخ=${d.occurredOn}`);
  if (d.reference) bits.push(`مرجع=${d.reference}`);
  if (d.note) bits.push(d.note);
  return bits.join(' | ');
}

/** یک سلول CSV: تبدیل خط جدید به فاصله + گارد تزریق فرمول + نقل‌قول */
function csvCell(v: unknown): string {
  const clean = String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
  return csvQuote(clean);
}

/**
 * ساخت CSV کنترل‌شدهٔ یافته‌ها (بدون BOM؛ مسیر خروجی BOM را اضافه می‌کند).
 * هر سلول از گارد `csvQuote` (OWASP CSV Injection) عبور می‌کند.
 */
export function buildOpsHealthCsv(report: OpsHealthReport): string {
  const header = OPS_HEALTH_CSV_COLUMNS.map((c) => csvCell(c.title)).join(',');
  const lines = report.findings.map((f) => OPS_HEALTH_CSV_COLUMNS.map((c) => {
    switch (c.key) {
      case 'category': return csvCell(CATEGORY_FA[f.category]);
      case 'severity': return csvCell(SEVERITY_FA[f.severity]);
      case 'code': return csvCell(f.code);
      case 'title': return csvCell(f.title);
      case 'criteria': return csvCell(f.criteria);
      case 'subject': return csvCell(f.subject ?? '');
      case 'studentId': return csvCell(f.studentId ?? '');
      case 'studentCode': return csvCell(f.studentCode ?? '');
      case 'studentName': return csvCell(f.studentName ?? '');
      case 'amount': return csvCell(f.amount ?? '');
      case 'occurredOn': return csvCell(f.occurredOn ?? '');
      case 'entityIds': return csvCell(f.entityIds.join(' | '));
      case 'details': return csvCell(f.details.map(detailLine).join(' ; '));
      default: return csvCell('');
    }
  }).join(','));
  return [header, ...lines].join('\r\n');
}

