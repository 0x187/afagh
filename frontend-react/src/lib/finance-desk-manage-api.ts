// Finance desk embedded editing (port of Next FinanceStudentClient actions).
import { apiGet, apiPost } from './api';

export interface ManageTerm { id: number; termTitle: string; isCurrent: number | null }
export interface ManageDiscountType {
  id: number; title: string; kind: string; maxPercent: number | null; requiresApproval: boolean;
  isActive: boolean;
}
export interface ManageSponsor { id: number; title: string }
export interface ManageLoanProduct { id: number; title: string; maxAmount: number | null }
export interface ManageWelfareFund { id: number; title: string }
export interface ManageDiscount {
  id: number; termId: number | null; typeTitle: string | null; kind: string;
  percent: number; amount: number; appliesTo: string; status: string;
  reason: string | null;
}
export interface ManageSponsorship {
  id: number; termId: number | null; sponsorTitle: string | null; coverageKind: string;
  fixedPercent: number; variablePercent: number; amount: number;
  appliesTo: string; referenceNo: string | null; status: string;
}
export interface ManageCheque {
  id: number; termId: number | null; chequeNo: string | null; bankName: string | null;
  branchCode: string | null; amount: number; dueDate: string | null; status: string;
  clearedAt: string | null; note: string | null;
}
export interface ManageLoan {
  id: number; termId: number | null; productTitle: string | null;
  welfareFundTitle: string | null; welfareFundId: number | null; lender: string;
  loanCode: string | null; amount: number; installments: number | null;
  firstDueDate: string | null; status: string; note: string | null;
}
export interface ManageFormula {
  formulaId: number | null; title: string | null; mode: string; termTitle: string;
  theoryUnits: number; practicalUnits: number; generalUnits: number;
  theoryRate: number; practicalRate: number; generalRate: number;
  fixedAmount: number; variableAmount: number; total: number;
}
export interface ManageEnhanced {
  termTitle: string; fixed: number; variable: number;
  fixedCoefficient: number; variableCoefficient: number;
  fixedAfterCoefficient: number; variableAfterCoefficient: number;
  subjectAdditive: number; subjectDeductive: number; subjectFeesTotal: number;
  total: number; overrideReason: string | null;
}
export interface DeskManage {
  studentId: number;
  terms: ManageTerm[];
  discountTypes: ManageDiscountType[];
  sponsors: ManageSponsor[];
  loanProducts: ManageLoanProduct[];
  welfareFunds: ManageWelfareFund[];
  discounts: ManageDiscount[];
  sponsorships: ManageSponsorship[];
  cheques: ManageCheque[];
  loans: ManageLoan[];
  formula: ManageFormula | null;
  enhanced: ManageEnhanced | null;
}

export const getDeskManage = (studentId: number) =>
  apiGet<{ data: DeskManage }>(`/admin/finance/desk/manage?studentId=${studentId}`)
    .then((r) => r.data);

type Ok = { ok: true };
const post = (path: string, body: unknown) => apiPost<Ok>(path, body);

export const addDeskDiscount = (b: {
  studentId: number; termId: number | null; discountTypeId: number; kind: string;
  percent: number | null; amount: number | null; appliesTo: string; reason: string;
}) => post('/admin/finance/desk/discount', b);
export const setDeskDiscountStatus = (id: number, status: string) =>
  post('/admin/finance/desk/discount/status', { id, status });
export const deleteDeskDiscount = (id: number) =>
  post('/admin/finance/desk/discount/delete', { id });

export const addDeskSponsorship = (b: {
  studentId: number; termId: number | null; sponsorId: number; coverageKind: string;
  percent: number | null; amount: number | null; appliesTo: string; referenceNo: string;
}) => post('/admin/finance/desk/sponsorship', b);
export const setDeskSponsorshipStatus = (id: number, status: string) =>
  post('/admin/finance/desk/sponsorship/status', { id, status });
export const deleteDeskSponsorship = (id: number) =>
  post('/admin/finance/desk/sponsorship/delete', { id });

export const addDeskCheque = (b: {
  studentId: number; termId: number | null; chequeNo: string; bankName: string;
  branchCode: string; amount: number; dueDate: string; note: string;
}) => post('/admin/finance/desk/cheque', b);
export const clearDeskCheque = (id: number) => post('/admin/finance/desk/cheque/clear', { id });
export const setDeskChequeStatus = (id: number, status: string) =>
  post('/admin/finance/desk/cheque/status', { id, status });
export const deleteDeskCheque = (id: number) => post('/admin/finance/desk/cheque/delete', { id });

export const addDeskLoan = (b: {
  studentId: number; termId: number | null; loanProductId: number | null;
  welfareFundId: number | null; lender: string; loanCode: string; amount: number;
  installments: number | null; firstDueDate: string; note: string;
}) => post('/admin/finance/desk/loan', b);
export const setDeskLoanStatus = (id: number, status: string) =>
  post('/admin/finance/desk/loan/status', { id, status });
export const reviewDeskLoan = (id: number) => post('/admin/finance/desk/loan/review', { id });
export const deleteDeskLoan = (id: number) => post('/admin/finance/desk/loan/delete', { id });

export const chargeDeskFormula = (studentId: number, termId: number) =>
  apiPost<{ ok: true; amount: number }>('/admin/finance/desk/charge-formula',
    { studentId, termId });

export type SpecialTermPreview = {
  special: {
    kind: string; statusTitle: string; note: string;
    charge: { fixed: number; variable: number; total: number; formula: string };
  } | null;
  exempt: boolean;
};
export const previewSpecialTerm = (studentId: number, termId: number) =>
  apiPost<{ ok: true; preview: SpecialTermPreview }>('/admin/finance/desk/special-term/preview',
    { studentId, termId });
export const chargeSpecialTerm = (studentId: number, termId: number) =>
  apiPost<{ ok: true; amount: number; exempt: boolean }>('/admin/finance/desk/special-term/charge',
    { studentId, termId });
