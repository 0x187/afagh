// ═══ Student-request actions (parity cluster 5) ═══
// Cancel own in-flight request, approved-document QR/render, and the
// finance-expert official statement link. Server guards are authoritative;
// CANCELABLE_STATUSES only mirrors them for button visibility.
import { apiPost } from './api';

export const CANCELABLE_STATUSES = ['SUBMITTED', 'IN_REVIEW', 'RETURNED'] as const;

export function isCancelableStatus(status: string): boolean {
  return (CANCELABLE_STATUSES as readonly string[]).includes(status);
}

export async function cancelStudentRequest(requestId: number): Promise<void> {
  await apiPost('/student/requests/cancel', { requestId });
}

export type ApprovedTranscriptToken = { url: string; qr: string; expiresAt: string };

export async function issueApprovedTranscriptToken(requestId: number): Promise<ApprovedTranscriptToken> {
  return apiPost<ApprovedTranscriptToken & { ok: boolean }>('/student/requests/transcript-token', { requestId });
}

export type EnrollmentCertificateQr = { url: string; qr: string; code: string };

export async function issueEnrollmentCertificateQr(requestId: number): Promise<EnrollmentCertificateQr> {
  return apiPost<EnrollmentCertificateQr & { ok: boolean }>('/student/requests/certificate-qr', { requestId });
}

export type ApprovedCertificateDoc = { kind: 'HTML' | 'DOCX' | 'FALLBACK'; html?: string };

export async function renderApprovedCertificateDoc(requestId: number): Promise<ApprovedCertificateDoc> {
  return apiPost<ApprovedCertificateDoc & { ok: boolean }>('/student/requests/certificate-doc', { requestId });
}

export type FinanceStatementIssued = { token: string; verifyUrl: string; expiresAt: string };

/** صدور لینک استعلام رسمی کارنامهٔ مالی توسط کارشناس مالی (ADMIN/FINANCE_EXPERT/FINANCE). */
export async function issueFinanceStatementToken(studentId: number): Promise<FinanceStatementIssued> {
  return apiPost<FinanceStatementIssued & { ok: boolean }>('/admin/finance/statement-token', { studentId });
}
