// ═══ Financial reports center + student account statement client ═══
import { apiGet, apiPost } from './api';
import type { DiscountBreakdownItem, FinanceData } from '@/lib/student-api';

export type ReportColumn = {
  key: string;
  title: string;
  format?: 'DATE' | 'DATETIME' | 'MONEY' | 'NUMBER' | 'AMOUNT' | 'YEAR';
  // Two-line physical columns of the Sama forms (fqSumTa).
  pair?: string;
  line?: 'top' | 'bottom';
};

export type ReportResult = {
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  per: number;
  totalPages: number;
  summary?: string;
  // Grand-total row (not part of rows).
  totals?: Record<string, unknown>;
};

export type ReportOptions = {
  terms: { code: string; title: string | null }[];
  degrees: { id: number; title: string }[];
  faculties: { id: number; name: string }[];
  departments: { id: number; name: string; code: string | null }[];
  majors: { id: number; name: string; code: string | null }[];
  entryYears: number[];
  latestTerm: string;
  universities: { id: number; code: string; title: string; kind: string }[];
  universityTitle: string;
  universityLogoUrl: string;
  signers: string[];
  // null = ADMIN (all kinds); otherwise role/permission-filtered kinds.
  allowedKinds: string[] | null;
};

export type ReportFilters = {
  term?: string;
  degreeId?: number;
  facultyId?: number;
  departmentId?: number;
  majorId?: number;
  entryYear?: number;
  entryYearFrom?: number;
  entryYearTo?: number;
  entryTerm?: number;
  gender?: string;
  quotaType?: string;
  statusScope?: string;
  q?: string;
  nationalCode?: string;
  miss?: string;
  page?: number;
  onlyDebtors?: boolean;
  dossierStatus?: string;
  universityId?: number;
  courseCode?: string;
  professorCode?: string;
  status?: string;
  gradeStatus?: string;
  samaCode?: string;
  gpaMode?: string;
  gpaTerm?: string;
  gpaTermFrom?: string;
  topN?: number;
  dateFrom?: string;
  dateTo?: string;
  voucherNo?: string;
  studentCodes?: string;
  scope?: string;
  extraCols?: string;
  terms?: string;
};

export async function getReportOptions(): Promise<ReportOptions> {
  const res = await apiGet<{ ok: boolean; data: ReportOptions }>('/admin/finance/reports/options');
  return res.data;
}

export async function runFinanceReport(kind: string, filters: ReportFilters): Promise<ReportResult> {
  const res = await apiPost<{ ok: boolean; data: ReportResult }>('/admin/finance/reports/run', { kind, filters });
  return res.data;
}

export async function exportFinanceReport(kind: string, filters: ReportFilters): Promise<{ header: string[]; lines: string[][] }> {
  const res = await apiPost<{ ok: boolean; data: { header: string[]; lines: string[][] } }>('/admin/finance/reports/export', { kind, filters });
  return res.data;
}

// ─────────────────── Educational reports center ───────────────────

export async function getEduReportOptions(): Promise<ReportOptions> {
  const res = await apiGet<{ ok: boolean; data: ReportOptions }>('/admin/reports/options');
  return res.data;
}

export async function runEduReport(kind: string, filters: ReportFilters): Promise<ReportResult> {
  const res = await apiPost<{ ok: boolean; data: ReportResult }>('/admin/reports/run', { kind, filters });
  return res.data;
}

export async function exportEduReport(kind: string, filters: ReportFilters): Promise<{ header: string[]; lines: string[][] }> {
  const res = await apiPost<{ ok: boolean; data: { header: string[]; lines: string[][] } }>('/admin/reports/export', { kind, filters });
  return res.data;
}

// ─────────────────── Student account statement ───────────────────

export type PickerStudent = {
  studentId: number;
  studentCode: string | null;
  firstName: string | null;
  lastName: string | null;
  nationalCode: string | null;
  majorTitle: string | null;
  degreeTitle: string | null;
  entryYear: number | null;
  status: string | null;
  balance: number;
  pendingCheques: number;
};

export async function getStatementStudents(): Promise<PickerStudent[]> {
  const res = await apiGet<{ ok: boolean; data: { students: PickerStudent[] } }>('/admin/finance/reports/students');
  return res.data.students;
}

export type StatementRow = {
  termId: number;
  termCode: string;
  termTitle: string;
  statusTitle?: string | null;
  statusCode?: string | null;
  tuitionFixed: number;
  tuitionVariable: number;
  discountFixed: number;
  discountVariable: number;
  subjectAdditive: number;
  subjectDeductive: number;
  sponsorship: number;
  payments: number;
  posPayments: number;
  loans: number;
  charges: number;
  discounts: number;
  discountBreakdown: DiscountBreakdownItem[];
  sponsorships: number;
  sponsorshipsFromDeposits: number;
  charityCoverage: number;
  canonicalPayments: number;
  chequesCleared: number;
  chequesPending: number;
  chequesBounced: number;
  canonicalLoans: number;
  netPayable: number;
  balance: number;
  events: FinanceData['terms'][number]['events'];
  courses: {
    courseCode: string;
    courseTitle: string;
    units: number;
    perUnit: number;
    amount: number;
    grade?: number | null;
    courseNature?: string | null;
    maliType?: number | null;
    offeringType?: string | null;
    theoreticalUnits?: number | null;
    practicalUnits?: number | null;
    selectionType?: string | null;
    gradeStatusCode?: string | null;
    tuitionCoefficient?: number | null;
  }[];
  coursesBasis: 'TARIFF' | 'LEDGER' | string;
  tariffGroupCode: string | null;
  fixedPriceCode: string | null;
  initialFixedPriceCode: string | null;
  variablePriceCode: string | null;
  initialVariablePriceCode: string | null;
};

export type StudentStatementData = {
  rows: StatementRow[];
  totals: {
    charges: number;
    discounts: number;
    discountBreakdown: DiscountBreakdownItem[];
    sponsorships: number;
    sponsorshipsFromDeposits: number;
    charityCoverage: number;
    payments: number;
    chequesCleared: number;
    chequesPending: number;
    chequesBounced: number;
    loans: number;
    balance: number;
  };
  balance: number;
  student: { name: string; code: string; finance: FinanceData['student'] };
  university: FinanceData['university'];
  issuedAt: string;
  cheques: FinanceData['cheques'];
  loans: FinanceData['loans'];
};

export async function getStudentStatement(studentId: number): Promise<StudentStatementData> {
  const res = await apiGet<{ ok: boolean; data: StudentStatementData }>(`/admin/finance/reports/student-statement?studentId=${studentId}`);
  return res.data;
}
