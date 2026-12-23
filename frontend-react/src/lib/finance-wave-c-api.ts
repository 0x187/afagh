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
