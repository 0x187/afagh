// ═══ Wave C finance/accounting API (GL 0142, base data 0138, payments,
// reconciliation, desk, course-tuition 0136, legacy/ops-health reports) ═══
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { jalaliMonthLength, toGregorian, toJalali } from '@/lib/calendar';
import { faDigits, toEnDigits } from '@/lib/fa';

// ── Jalali date helpers (Next clients enter Shamsi dates, APIs take ISO) ──

/** ISO Gregorian (YYYY-MM-DD) → Shamsi display string with Persian digits. */
export function isoToJalaliFa(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return faDigits(iso);
  const { jy, jm, jd } = toJalali(Number(m[1]), Number(m[2]), Number(m[3]));
  return faDigits(`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`);
}

/** Shamsi input (۱۴۰۵/۰۱/۰۱ or 1405-1-1) → ISO Gregorian, or null if invalid. */
export function jalaliInputToIso(input: string): string | null {
  const s = toEnDigits(input).trim().replace(/[-.]/g, '/');
  const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (!m) return null;
  const jy = Number(m[1]);
  const jm = Number(m[2]);
  const jd = Number(m[3]);
  if (jm < 1 || jm > 12 || jd < 1 || jd > jalaliMonthLength(jy, jm)) return null;
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  return `${gy}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
}

/** Today's Shamsi date as an input value (Latin digits). */
export function todayJalaliInput(): string {
  const now = new Date();
  const { jy, jm, jd } = toJalali(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return `${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
}

/** Parse a rial input string (Persian digits/separators) → number or null. */
export function parseRialInput(input: string): number | null {
  const s = toEnDigits(input).replace(/[\s,٬،]/g, '');
  if (!s) return 0;
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

// ── GL accounting ──

export type GlAccount = {
  id: number; code: string; name: string; type: string; normalSide: string;
  parentId: number | null; level: number; isActive: boolean; isPostable: boolean;
};
export type GlPeriod = {
  id: number; title: string; startDate: string; endDate: string;
  status: 'OPEN' | 'CLOSED'; closedAt: string | null;
};
export type GlVoucherLine = {
  id: number; accountCode: string; accountName: string; debit: number; credit: number;
  description: string | null; studentLabel: string | null; termCode: string | null;
};
export type GlVoucher = {
  id: number; voucherNo: number; voucherDate: string; description: string | null;
  status: string; source: string; totalDebit: number; totalCredit: number;
  lineCount: number; lines: GlVoucherLine[];
};
export type GlRule = {
  eventKey: string; debitAccountCode: string; creditAccountCode: string;
  debitName: string | null; creditName: string | null; isActive: boolean;
};
export type GlReconciliation = {
  ledgerRows: number; postedVouchers: number; unmatchedLedgerRows: number;
  unbalancedVouchers: number; closedPeriodViolations: number; duplicateSourceRefs: number;
};
export type AccountingPageData = {
  locked: boolean; universityTitle: string; todayIso: string; canReopen: boolean;
  openingThisMonth: boolean; accounts: GlAccount[]; periods: GlPeriod[];
  vouchers: GlVoucher[]; rules: GlRule[]; reconciliation: GlReconciliation | null;
  trial: {
    periodTitle: string | null; from: string | null; to: string | null;
    debit: number; credit: number; accountCount: number;
    rows: { code: string; name: string; type: string; debit: number; credit: number; balance: number }[];
  };
};
export type GlLineInput = { accountId: number | null; debit: string; credit: string; description?: string };
export type GlBackfillResult = {
  dryRun: boolean;
  result: {
    scanned: number; posted: number; skipped: number; failed: number;
    unmatchedTypes: { transactionType: string; rows: number }[];
    samples: { ledgerId: number; error: string }[]; durationMs: number;
  };
  reconciliation: GlReconciliation | null;
};

export const getAccountingPage = () =>
  apiGet<{ ok: boolean; data: AccountingPageData }>('/admin/accounting').then((r) => r.data);
export const glCreateAccount = (body: {
  code: string; name: string; type: string; normalSide: string;
  parentId: number | null; isPostable: boolean;
}) => apiPost<{ ok: boolean; id: number }>('/admin/accounting/accounts', body);
export const glSetAccountFlag = (body: { id: number; field: 'isActive' | 'isPostable'; value: boolean }) =>
  apiPost<{ ok: boolean }>('/admin/accounting/accounts/flag', body);
export const glSaveRule = (body: {
  eventKey: string; debitAccountCode: string; creditAccountCode: string; isActive: boolean;
}) => apiPost<{ ok: boolean }>('/admin/accounting/rules', body);
export const glClosePeriod = (body: { periodId: number; reason: string }) =>
  apiPost<{ ok: boolean }>('/admin/accounting/periods/close', body);
export const glReopenPeriod = (body: { periodId: number; reason: string }) =>
  apiPost<{ ok: boolean }>('/admin/accounting/periods/reopen', body);
export const glManualVoucher = (body: { date: string; description: string; lines: GlLineInput[] }) =>
  apiPost<{ ok: boolean; voucherId: number; voucherNo: number }>('/admin/accounting/vouchers/manual', body);
export const glReverseVoucher = (body: { voucherId: number; reason: string }) =>
  apiPost<{ ok: boolean; voucherNo: number }>('/admin/accounting/vouchers/reverse', body);
export const glOpeningBalance = (body: { date: string; description: string; lines: GlLineInput[] }) =>
  apiPost<{ ok: boolean; voucherId: number; voucherNo: number }>('/admin/accounting/vouchers/opening', body);
export const glBackfill = (body: {
  dryRun: boolean; confirm?: boolean; fromVoucherDate?: string; toVoucherDate?: string;
  termCode?: string; maxRows?: number;
}) => apiPost<{ ok: boolean; data: GlBackfillResult }>('/admin/accounting/backfill', body).then((r) => r.data);

export { apiDelete, apiPatch };
// ── Finance base data entity registry — port of lib/finance-base/entities.ts ──

export type BaseFieldKind =
  | 'text' | 'textarea' | 'money' | 'number' | 'date' | 'select' | 'ref' | 'term' | 'termCode';

export interface BaseFieldSpec {
  name: string;
  label: string;
  kind: BaseFieldKind;
  required?: boolean;
  options?: { value: string; label: string }[];
  ref?: 'contractors' | 'contracts' | 'inventory-items';
  maxLength?: number;
  hint?: string;
}

export interface BaseEntitySpec {
  key: string;
  table: string;
  title: string;
  icon: string;
  feeds: string[];
  fields: BaseFieldSpec[];
  list: string[];
  orderBy?: string;
}

export const BASE_ENTITIES: BaseEntitySpec[] = [
  {
    key: 'budgets',
    table: 'financial_budgets',
    title: 'بودجهٔ مصوب',
    icon: '📊',
    feeds: ['budget-variance', 'income-statement', 'revenue-hierarchy'],
    orderBy: 'id',
    list: ['termCode', 'category', 'lineItem', 'direction', 'amount'],
    fields: [
      { name: 'termCode', label: 'نیمسال', kind: 'termCode', hint: 'خالی = بودجهٔ سالانه' },
      { name: 'category', label: 'گروه بودجه', kind: 'text', required: true, maxLength: 80, hint: 'مثلاً آموزشی، اداری، پشتیبانی' },
      { name: 'lineItem', label: 'عنوان قلم', kind: 'text', required: true, maxLength: 160 },
      { name: 'direction', label: 'جهت', kind: 'select', required: true, options: [{ value: 'EXPENSE', label: 'هزینه' }, { value: 'REVENUE', label: 'درآمد' }] },
      { name: 'amount', label: 'مبلغ مصوب (ریال)', kind: 'money', required: true },
      { name: 'description', label: 'توضیح', kind: 'textarea', maxLength: 2000 },
    ],
  },
  {
    key: 'contractors',
    table: 'financial_contractors',
    title: 'پیمانکاران و تأمین‌کنندگان',
    icon: '🏗️',
    feeds: ['contractor-report', 'contractor-settlement', 'company-expenses'],
    orderBy: 'id',
    list: ['name', 'identifier', 'category', 'phone', 'email'],
    fields: [
      { name: 'name', label: 'نام', kind: 'text', required: true, maxLength: 160 },
      { name: 'identifier', label: 'شناسهٔ ملی / اقتصادی', kind: 'text', maxLength: 40 },
      { name: 'category', label: 'نوع', kind: 'text', maxLength: 60, hint: 'پیمانکار، مشاور، تأمین‌کننده…' },
      { name: 'phone', label: 'تلفن', kind: 'text', maxLength: 40 },
      { name: 'email', label: 'ایمیل', kind: 'text', maxLength: 120 },
      { name: 'address', label: 'نشانی', kind: 'textarea', maxLength: 1000 },
      { name: 'notes', label: 'یادداشت', kind: 'textarea', maxLength: 2000 },
    ],
  },
  {
    key: 'contracts',
    table: 'financial_contracts',
    title: 'قرارداد‌ها',
    icon: '📝',
    feeds: ['contractor-report', 'contractor-settlement', 'balance-sheet'],
    orderBy: 'id',
    list: ['contractNo', 'contractorId', 'subject', 'amount', 'paidAmount', 'status'],
    fields: [
      { name: 'contractorId', label: 'پیمانکار', kind: 'ref', ref: 'contractors', required: true },
      { name: 'contractNo', label: 'شمارهٔ قرارداد', kind: 'text', maxLength: 60 },
      { name: 'subject', label: 'موضوع', kind: 'text', maxLength: 240 },
      { name: 'termId', label: 'نیمسال', kind: 'term', hint: 'خالی = قرارداد سالانه' },
      { name: 'signedAt', label: 'تاریخ انعقاد', kind: 'date' },
      { name: 'amount', label: 'مبلغ قرارداد (ریال)', kind: 'money', required: true },
      { name: 'paidAmount', label: 'پرداخت‌شده (ریال)', kind: 'money' },
      { name: 'status', label: 'وضعیت', kind: 'select', required: true, options: [{ value: 'DRAFT', label: 'پیش‌نویس' }, { value: 'ACTIVE', label: 'جاری' }, { value: 'SETTLED', label: 'تسویه‌شده' }, { value: 'TERMINATED', label: 'فسخ‌شده' }] },
      { name: 'notes', label: 'یادداشت', kind: 'textarea', maxLength: 2000 },
    ],
  },
  {
    key: 'contract-invoices',
    table: 'financial_contract_invoices',
    title: 'صورت‌حساب پیمانکاران',
    icon: '🧾',
    feeds: ['contractor-settlement', 'vat-report'],
    orderBy: 'id',
    list: ['invoiceNo', 'contractId', 'invoiceDate', 'grossAmount', 'vatAmount', 'paidAmount'],
    fields: [
      { name: 'contractId', label: 'قرارداد', kind: 'ref', ref: 'contracts', required: true },
      { name: 'invoiceNo', label: 'شمارهٔ صورت‌حساب', kind: 'text', maxLength: 60 },
      { name: 'invoiceDate', label: 'تاریخ', kind: 'date' },
      { name: 'description', label: 'شرح', kind: 'textarea', maxLength: 2000 },
      { name: 'grossAmount', label: 'مبلغ بدون مالیات (ریال)', kind: 'money', required: true },
      { name: 'vatAmount', label: 'مالیات ارزش افزوده (ریال)', kind: 'money' },
      { name: 'paidAmount', label: 'پرداخت‌شده (ریال)', kind: 'money' },
    ],
  },
  {
    key: 'expenses',
    table: 'financial_expenses',
    title: 'هزینه‌های شرکت',
    icon: '💸',
    feeds: ['company-expenses', 'income-statement', 'costing-report', 'allocation-report', 'cash-flow'],
    orderBy: 'id',
    list: ['category', 'title', 'expenseDate', 'netAmount', 'vatAmount', 'paidAmount'],
    fields: [
      { name: 'category', label: 'گروه هزینه', kind: 'text', required: true, maxLength: 80, hint: 'اداری، تأسیسات، فناوری…' },
      { name: 'title', label: 'شرح هزینه', kind: 'text', required: true, maxLength: 240 },
      { name: 'termId', label: 'نیمسال', kind: 'term', hint: 'خالی = سالانه' },
      { name: 'expenseDate', label: 'تاریخ', kind: 'date' },
      { name: 'documentNo', label: 'شمارهٔ سند/فاکتور', kind: 'text', maxLength: 60 },
      { name: 'netAmount', label: 'مبلغ بدون مالیات (ریال)', kind: 'money', required: true },
      { name: 'vatAmount', label: 'مالیات ارزش افزوده (ریال)', kind: 'money' },
      { name: 'paidAmount', label: 'پرداخت‌شده (ریال)', kind: 'money' },
      { name: 'description', label: 'توضیح', kind: 'textarea', maxLength: 2000 },
    ],
  },
  {
    key: 'vat',
    table: 'financial_vat_entries',
    title: 'مالیات بر ارزش افزوده',
    icon: '🧮',
    feeds: ['vat-report', 'balance-sheet'],
    orderBy: 'id',
    list: ['source', 'documentNo', 'entryDate', 'netAmount', 'rate', 'vatAmount'],
    fields: [
      { name: 'source', label: 'منبع سند', kind: 'select', required: true, options: [{ value: 'INVOICE', label: 'فاکتور فروش' }, { value: 'CONTRACT', label: 'صورت‌حساب پیمانکار' }, { value: 'EXPENSE', label: 'هزینه' }] },
      { name: 'documentNo', label: 'شمارهٔ سند', kind: 'text', maxLength: 60 },
      { name: 'entryDate', label: 'تاریخ', kind: 'date' },
      { name: 'termId', label: 'نیمسال', kind: 'term' },
      { name: 'netAmount', label: 'مبلغ مشمول (ریال)', kind: 'money', required: true },
      { name: 'rate', label: 'نرخ (درصد)', kind: 'number', hint: 'مثلاً ۱۰' },
      { name: 'vatAmount', label: 'مبلغ مالیات (ریال)', kind: 'money' },
    ],
  },
  {
    key: 'inventory-items',
    table: 'inventory_items',
    title: 'کالا و ملزومات',
    icon: '📦',
    feeds: ['inventory-report'],
    orderBy: 'id',
    list: ['code', 'name', 'category', 'unitName', 'unitPrice'],
    fields: [
      { name: 'code', label: 'کد کالا', kind: 'text', maxLength: 40 },
      { name: 'name', label: 'نام کالا', kind: 'text', required: true, maxLength: 160 },
      { name: 'category', label: 'گروه', kind: 'text', maxLength: 80 },
      { name: 'unitName', label: 'واحد شمارش', kind: 'text', maxLength: 30, hint: 'عدد، کیلوگرم، بسته…' },
      { name: 'unitPrice', label: 'بهای واحد (ریال)', kind: 'money' },
      { name: 'notes', label: 'یادداشت', kind: 'textarea', maxLength: 2000 },
    ],
  },
  {
    key: 'inventory-movements',
    table: 'inventory_movements',
    title: 'گردش کالا',
    icon: '🔁',
    feeds: ['inventory-report'],
    orderBy: 'id',
    list: ['itemId', 'direction', 'quantity', 'unitPrice', 'movementDate', 'documentNo'],
    fields: [
      { name: 'itemId', label: 'کالا', kind: 'ref', ref: 'inventory-items', required: true },
      { name: 'direction', label: 'جهت', kind: 'select', required: true, options: [{ value: 'IN', label: 'ورود' }, { value: 'OUT', label: 'خروج' }] },
      { name: 'quantity', label: 'مقدار', kind: 'number', required: true },
      { name: 'unitPrice', label: 'بهای واحد (ریال)', kind: 'money' },
      { name: 'movementDate', label: 'تاریخ', kind: 'date' },
      { name: 'documentNo', label: 'شمارهٔ سند', kind: 'text', maxLength: 60 },
      { name: 'description', label: 'توضیح', kind: 'textarea', maxLength: 2000 },
    ],
  },
  {
    key: 'course-modes',
    table: 'course_modes',
    title: 'کد‌های دوره و شهریه‌پردازی',
    icon: '🎓',
    feeds: ['tuition-charging', 'finance-desk'],
    orderBy: 'code',
    list: ['code', 'title', 'appliesTuition'],
    fields: [
      { name: 'code', label: 'کد دوره', kind: 'text', required: true, maxLength: 20, hint: 'همان مقدار studyingMode در پروندهٔ دانشجو (مثل روزانه، DAILY، شبانه)' },
      { name: 'title', label: 'عنوان دوره', kind: 'text', required: true, maxLength: 60 },
      { name: 'appliesTuition', label: 'شهریهپرداز', kind: 'select', required: true, options: [
        { value: '1', label: 'مشمول شهریه' },
        { value: '0', label: 'معاف از شهریه' },
      ], hint: 'کد معاف اقلام شارژ شهریه در دفتر مالی نمیگیرد' },
      { name: 'note', label: 'یادداشت', kind: 'textarea', maxLength: 400 },
    ],
  },
  {
    key: 'legal-cases',
    table: 'legal_cases',
    title: 'پرونده‌های حقوقی',
    icon: '⚖️',
    feeds: ['legal-report'],
    orderBy: 'id',
    list: ['caseNo', 'subject', 'caseType', 'partyName', 'status', 'amount'],
    fields: [
      { name: 'caseNo', label: 'شمارهٔ پرونده', kind: 'text', maxLength: 60 },
      { name: 'subject', label: 'موضوع', kind: 'text', required: true, maxLength: 240 },
      { name: 'caseType', label: 'نوع پرونده', kind: 'text', maxLength: 60 },
      { name: 'partyName', label: 'طرف پرونده', kind: 'text', maxLength: 160 },
      { name: 'status', label: 'وضعیت', kind: 'select', required: true, options: [{ value: 'OPEN', label: 'باز' }, { value: 'IN_PROGRESS', label: 'در جریان' }, { value: 'CLOSED', label: 'مختومه' }, { value: 'SUSPENDED', label: 'متوقف' }] },
      { name: 'amount', label: 'مبلغ مورد دعوا (ریال)', kind: 'money' },
      { name: 'openedAt', label: 'تاریخ گشایش', kind: 'date' },
      { name: 'closedAt', label: 'تاریخ اختتام', kind: 'date' },
      { name: 'description', label: 'توضیح', kind: 'textarea', maxLength: 2000 },
    ],
  },
];

export type BaseDataPayload = {
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
  refs: Record<string, { value: number; label: string }[]>;
  terms: { value: string; label: string }[];
};

export const getBaseData = (entity: string, page: number) =>
  apiGet<BaseDataPayload>(`/admin/finance/base-data?entity=${encodeURIComponent(entity)}&page=${page}`);
export const createBaseData = (entity: string, body: Record<string, string>) =>
  apiPost<{ ok: boolean; id: number }>(`/admin/finance/base-data?entity=${encodeURIComponent(entity)}`, body);
export const updateBaseData = (entity: string, id: number, body: Record<string, string>) =>
  apiPatch<{ ok: boolean; id: number }>(
    `/admin/finance/base-data?entity=${encodeURIComponent(entity)}&id=${id}`, body);
export const deleteBaseData = (entity: string, id: number) =>
  apiDelete<{ ok: boolean }>(`/admin/finance/base-data?entity=${encodeURIComponent(entity)}&id=${id}`);
