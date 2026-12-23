// Finance desk embedded editing (port of Next FinanceStudentClient actions).
import { apiGet, apiPost } from './api';

export interface ManageTerm { id: number; title: string; isCurrent: number }
export interface ManageDiscountType {
  id: number; title: string; maxPercent: number | null; requiresApproval: number;
  appliesTo: string | null; isActive: number;
}
export interface ManageSponsor { id: number; title: string }
export interface ManageLoanProduct { id: number; title: string; maxAmount: number | null }
export interface ManageWelfareFund { id: number; code: string; title: string }
export interface ManageDiscount {
  id: number; termId: number | null; typeTitle: string | null; kind: string;
  percent: number | null; amount: number | null; appliesTo: string; status: string;
  reason: string | null; createdAt: string | null;
}
export interface ManageSponsorship {
  id: number; termId: number | null; sponsorTitle: string | null; coverageKind: string;
  fixedPercent: number | null; variablePercent: number | null; amount: number | null;
  appliesTo: string; referenceNo: string | null; status: string; createdAt: string | null;
}
export interface ManageCheque {
  id: number; termId: number | null; chequeNo: string; bankName: string | null;
  branchCode: string | null; amount: number; dueDate: string; status: string;
  clearedAt: string | null; note: string | null; createdAt: string | null;
}
export interface ManageLoan {
  id: number; termId: number | null; productTitle: string | null;
  welfareFundTitle: string | null; welfareFundId: number | null; lender: string;
  loanCode: string | null; amount: number; installments: number | null;
  firstDueDate: string | null; status: string; note: string | null; createdAt: string | null;
}
export interface ManageFormula {
  formulaId: number | null; title: string; mode: string; termTitle: string;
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
  apiGet<{ manage: DeskManage }>(`/admin/finance/desk/manage?studentId=${studentId}`)
    .then((r) => r.manage);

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
