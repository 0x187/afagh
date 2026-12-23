import { toJalaliFromDate } from '@/lib/calendar';

// Wave C financial-transcript helpers — faithful ports of Next
// scheduling-core.normalizeTermCode, shamsi.toJalaliDisplay,
// finance-rules/statement labels and finance-rules/term-summary.

export interface NormalizedTerm {
  originalCode: string;
  normalizedCode: string;
  academicYear: number;
  semester: number;
  termType: 'NORMAL' | 'SUMMER' | 'EQUIVALENCE' | 'UNKNOWN';
  sortKey: number;
  displayYear: string;
  displaySemester: string;
}

export function normalizeTermCode(raw: string | number | null | undefined): NormalizedTerm | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  let normalized: string;
  if (/^\d{5}$/.test(s)) {
    normalized = s;
  } else if (/^\d{3}$/.test(s)) {
    if (!/^[89]/.test(s)) return null;
    normalized = '13' + s;
  } else if (/^14\d{2}$/.test(s)) {
    const x = parseInt(s.slice(2, 3), 10);
    normalized = String(1400 + x) + s.slice(3, 4);
  } else {
    const digits = s.replace(/\D/g, '');
    if (digits.length >= 5) normalized = digits.slice(0, 5);
    else if (digits.length === 3 && /^[89]/.test(digits)) normalized = '13' + digits;
    else if (digits.length === 4 && /^14/.test(digits)) {
      normalized = String(1400 + parseInt(digits.slice(2, 3), 10)) + digits.slice(3, 4);
    } else {
      return null;
    }
  }

  const academicYear = parseInt(normalized.slice(0, 4), 10);
  const semester = parseInt(normalized.slice(4, 5), 10);
  if (academicYear < 1300 || academicYear > 1420) return null;
  const termType: NormalizedTerm['termType'] =
    semester === 1 || semester === 2 ? 'NORMAL' : semester === 3 ? 'SUMMER' : 'EQUIVALENCE';
  const sortKey = termType === 'EQUIVALENCE'
    ? parseInt(normalized, 10)
    : 100000 + academicYear * 10 + semester;
  const displayYear = `${academicYear}-${academicYear + 1}`;
  let displaySemester: string;
  if (termType === 'EQUIVALENCE') displaySemester = 'معادل‌سازی';
  else if (termType === 'SUMMER') displaySemester = 'نیمسال تابستان';
  else if (semester === 1) displaySemester = 'نیمسال اول';
  else if (semester === 2) displaySemester = 'نیمسال دوم';
  else displaySemester = 'نامشخص';

  return {
    originalCode: s,
    normalizedCode: normalized,
    academicYear,
    semester,
    termType,
    sortKey,
    displayYear,
    displaySemester,
  };
}

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const pad2 = (n: number) => String(n).padStart(2, '0');

function toLatinDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
}

function normalizeExamDate(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const j = toJalaliFromDate(v);
    return `${j.jy}/${pad2(j.jm)}/${pad2(j.jd)}`;
  }
  const s = toLatinDigits(String(v).trim());
  if (!s) return null;
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    if (y < 1600) return `${y}/${pad2(mo)}/${pad2(d)}`;
    const j = toJalaliFromDate(new Date(y, mo - 1, d));
    return `${j.jy}/${pad2(j.jm)}/${pad2(j.jd)}`;
  }
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return null;
  const j = toJalaliFromDate(dt);
  return `${j.jy}/${pad2(j.jm)}/${pad2(j.jd)}`;
}

export function toJalaliDisplay(v: string | Date | null | undefined): string {
  if (v == null || v === '') return '—';
  const j = normalizeExamDate(v instanceof Date ? v : String(v).trim());
  if (!j) return '—';
  return j.replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
}

export interface DiscountBreakdownItem {
  key: string;
  label: string;
  amount: number;
  source: 'LEDGER' | 'TABLE';
}

export const DISCOUNT_BREAKDOWN_ORDER: readonly string[] = [
  'BATES',
  'BATES_FIXED',
  'BATES_VARIABLE',
  'BATES_AMOUNT',
  'DISCOUNT_FIXED',
  'DISCOUNT_VARIABLE',
  'SUBJECT_DEDUCTIVE',
  'TUITION_ADJUST_INC',
];

export const PAY_TYPE_LABELS: Record<number, string> = {
  0: 'نامشخص',
  1: 'نقدی',
  2: 'چک',
  3: 'کارت‌خوان',
  4: 'انتقال',
  6: 'ساتنا',
  7: 'سپرده',
  8: 'سایر',
  102: 'اینترنتی سامان',
  108: 'درگاه بانکی',
  157: 'آنلاین سامان',
  201: 'دستگاه کارت‌خوان',
};

function toNum(v: number | string | null | undefined): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export interface TermSummaryRow {
  key: string;
  label: string;
  value: number;
  cls?: string;
  bold?: boolean;
  onlyIfPositive?: boolean;
  onlyIfNonZero?: boolean;
}

export interface TermSummary {
  rows: TermSummaryRow[];
}

export interface TermSummaryInput {
  charges: number;
  tuitionFixed?: number;
  tuitionVariable?: number;
  discounts: number;
  discountBreakdown?: DiscountBreakdownItem[] | null;
  sponsorships: number;
  charityCoverage?: number;
  netPayable: number;
  payments: number;
  chequesCleared: number;
  chequesPending: number;
  chequesBounced: number;
  loans: number;
  balance: number;
}

export function buildTermSummary(t: TermSummaryInput, priorBalance = 0): TermSummary {
  const charity = toNum(t.charityCoverage);
  const sponsorOnly = Math.max(0, toNum(t.sponsorships) - charity);
  const rows: TermSummaryRow[] = [
    { key: 'charges', label: 'شهریه (بدهی)', value: toNum(t.charges) },
    { key: 'tuitionFixed', label: 'شهریهٔ ثابت', value: toNum(t.tuitionFixed), onlyIfPositive: true },
    { key: 'tuitionVariable', label: 'شهریهٔ متغیر', value: toNum(t.tuitionVariable), onlyIfPositive: true },
    { key: 'discounts', label: 'تخفیف', value: toNum(t.discounts), cls: 'text-violet-700' },
    { key: 'sponsor', label: 'پوشش بنیاد', value: sponsorOnly, cls: 'text-indigo-700' },
    { key: 'charity', label: 'پوشش خیرین', value: charity, cls: 'text-teal-700', onlyIfPositive: true },
    { key: 'net', label: 'خالص', value: toNum(t.netPayable), bold: true },
    { key: 'payments', label: 'پرداخت', value: toNum(t.payments), cls: 'text-emerald-700' },
    { key: 'chequesCleared', label: 'چک وصول‌شده', value: toNum(t.chequesCleared), cls: 'text-emerald-700' },
    { key: 'chequesPending', label: 'چک در انتظار', value: toNum(t.chequesPending), cls: 'text-amber-700', onlyIfPositive: true },
    { key: 'chequesBounced', label: 'چک برگشتی', value: toNum(t.chequesBounced), cls: 'text-rose-700', onlyIfPositive: true },
    { key: 'loans', label: 'مساعده', value: toNum(t.loans), cls: 'text-sky-700' },
  ];
  if (priorBalance !== 0) {
    rows.push({ key: 'prior', label: 'ماندهٔ قبلی (انتقالی)', value: priorBalance, onlyIfNonZero: true });
  }
  rows.push({ key: 'balance', label: 'ماندهٔ ترم', value: toNum(t.balance), bold: true });

  const raw = (t.discountBreakdown || []).filter((d) => d && toNum(d.amount) !== 0);
  const orderOf = (k: string) => {
    const i = DISCOUNT_BREAKDOWN_ORDER.indexOf(k);
    return i === -1 ? DISCOUNT_BREAKDOWN_ORDER.length : i;
  };
  const sorted = [...raw].sort((a, b) => orderOf(a.key) - orderOf(b.key));
  if (sorted.length > 0) {
    const idx = rows.findIndex((r) => r.key === 'discounts');
    if (idx !== -1) {
      rows.splice(
        idx,
        1,
        ...sorted.map((d) => ({
          key: `discount:${d.key}`,
          label: String(d.label || 'تخفیف').trim(),
          value: toNum(d.amount),
          cls: 'text-violet-700',
        })),
      );
    }
  }
  return { rows };
}

export interface FixedSummaryCell {
  label: string;
  value: number;
  cls?: string;
  bold?: boolean;
}

const FIXED_DISCOUNT_KEYS = new Set(['BATES_FIXED', 'BATES_VARIABLE', 'BATES_AMOUNT']);

export function fixedSummaryGrid(summary: TermSummary): FixedSummaryCell[] {
  const byKey = new Map(summary.rows.map((r) => [r.key, r]));
  const valueOf = (key: string) => byKey.get(key)?.value ?? 0;
  const otherDiscounts = summary.rows
    .filter((r) => r.key.startsWith('discount:') && !FIXED_DISCOUNT_KEYS.has(r.key.slice(9)))
    .reduce((sum, r) => sum + r.value, 0);
  const plainDiscount = byKey.get('discounts')?.value ?? 0;
  const cells: FixedSummaryCell[] = [
    { label: 'شهریه (بدهی)', value: valueOf('charges') },
    { label: 'شهریهٔ ثابت', value: valueOf('tuitionFixed') },
    { label: 'شهریهٔ متغیر', value: valueOf('tuitionVariable') },
    { label: 'تخفیف ثابت (سما)', value: valueOf('discount:BATES_FIXED'), cls: 'text-violet-700' },
    { label: 'تخفیف متغیر (سما)', value: valueOf('discount:BATES_VARIABLE'), cls: 'text-violet-700' },
    { label: 'تخفیف مبلغی (سما)', value: valueOf('discount:BATES_AMOUNT'), cls: 'text-violet-700' },
    { label: 'سایر تخفیف‌ها (سما)', value: otherDiscounts + plainDiscount, cls: 'text-violet-700' },
    { label: 'پوشش بنیاد', value: valueOf('sponsor'), cls: 'text-indigo-700' },
    { label: 'پوشش خیرین', value: valueOf('charity'), cls: 'text-teal-700' },
    { label: 'خالص', value: valueOf('net'), bold: true },
    { label: 'پرداخت', value: valueOf('payments'), cls: 'text-emerald-700' },
    { label: 'چک وصولشده', value: valueOf('chequesCleared'), cls: 'text-emerald-700' },
    { label: 'چک در انتظار', value: valueOf('chequesPending'), cls: 'text-amber-700' },
    { label: 'چک برگشتی', value: valueOf('chequesBounced'), cls: 'text-rose-700' },
    { label: 'مساعده', value: valueOf('loans'), cls: 'text-sky-700' },
  ];
  if (valueOf('prior') !== 0) cells.push({ label: 'ماندهٔ قبلی (انتقالی)', value: valueOf('prior') });
  cells.push({ label: 'ماندهٔ ترم', value: valueOf('balance'), bold: true });
  return cells;
}
