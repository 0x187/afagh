import 'server-only';

import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { presentError, type ErrorCode } from '@/lib/error-engine';

/**
 * ابزار مشترک routeهای پرداخت (start / callback / status)
 */

export const paymentLog = createLogger({ mod: 'api.payment' });

export function isNextRedirect(e: unknown): boolean {
  const digest = (e as { digest?: unknown } | null)?.digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
}

type FailOptions = {
  status?: number;
  nextStep?: string;
  code?: ErrorCode;
  referenceCode?: string;
};

/** پاسخ خطای استاندارد API پرداخت */
export function fail(message: string, statusOrOptions: number | FailOptions = 400): NextResponse {
  const opts = typeof statusOrOptions === 'number' ? { status: statusOrOptions } : statusOrOptions;
  const p = presentError({ message }, { message, nextStep: opts.nextStep, code: opts.code });
  return NextResponse.json(
    {
      ok: false,
      error: p.message,
      nextStep: p.nextStep,
      errorCode: p.code,
      ...(opts.referenceCode ? { referenceCode: opts.referenceCode } : {}),
    },
    { status: opts.status ?? 400 },
  );
}

export function failFrom(err: unknown, options: FailOptions & { message?: string } = {}): NextResponse {
  const p = presentError(err, { message: options.message, nextStep: options.nextStep, code: options.code });
  return NextResponse.json(
    {
      ok: false,
      error: p.message,
      nextStep: p.nextStep,
      errorCode: p.code,
      ...(options.referenceCode ? { referenceCode: options.referenceCode } : {}),
    },
    { status: options.status ?? 400 },
  );
}

/** ماسک PAN کارت */
export function maskPan(pan: string | null | undefined): string | null {
  if (!pan) return null;
  const digits = String(pan).replace(/\D/g, '');
  if (digits.length < 10) return '****';
  return `${digits.slice(0, 6)}******${digits.slice(-4)}`;
}

export function toEnDigits(input: string): string {
  return input
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function internalErrorMessage(what: string): string {
  return `${what} با خطا مواجه شد. لطفاً دوباره تلاش کنید.`;
}
