// ═══ Student online payment client — Go gateway (internal/payment) ═══
// Amount is always computed/capped server-side; the client only sends the
// kind, term and an optional partial amount (≤ server plan amount).
import { apiGet, apiPost } from './api';

export type PaymentKind = 'FIXED' | 'ADVANCE' | 'BALANCE';

export type PaymentConfig = { configured: boolean; message: string };

export async function getPaymentConfig(): Promise<PaymentConfig> {
  const res = await apiGet<{ ok: boolean; configured: boolean; message: string }>('/payment/config');
  return { configured: res.configured, message: res.message ?? '' };
}

export type PaymentStartResult = {
  redirectUrl: string;
  ref: number;
  amount: number;
  description: string;
};

export async function startPayment(input: {
  kind: PaymentKind;
  termId: number;
  amount: number;
}): Promise<PaymentStartResult> {
  return apiPost<PaymentStartResult & { ok: boolean }>('/payment/start', input);
}

export async function getPaymentStatus(ref: number): Promise<{
  status: string;
  amount: number;
  gatewayStatus: string | null;
  createdAt: string | null;
}> {
  return apiGet(`/payment/status?ref=${ref}`);
}

/** Parse a rial amount typed with Persian/Arabic digits or separators. */
export function parseAmountInput(raw: string): number {
  const faToEn = raw
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const cleaned = faToEn.replace(/[^\d]/g, '');
  if (!cleaned) return Number.NaN;
  return Number(cleaned);
}
