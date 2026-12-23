import { NextResponse } from 'next/server';
import { presentError, type ErrorCode } from '@/lib/error-engine';

export function examError(
  err: unknown,
  fallback: { message: string; nextStep?: string; code?: ErrorCode; status?: number },
  extra?: Record<string, unknown>,
) {
  const p = presentError(err, { message: fallback.message, nextStep: fallback.nextStep, code: fallback.code });
  return NextResponse.json(
    { ok: false, error: p.message, nextStep: p.nextStep, errorCode: p.code, ...(extra ?? {}) },
    { status: fallback.status ?? 400 },
  );
}

export function examOk(data: Record<string, unknown>, status = 200) {
  return NextResponse.json({ ok: true, ...data }, { status });
}
