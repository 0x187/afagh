/**
 * سازگاری عقب‌رو: منبع اصلی اکنون error-engine است.
 */
import {
  actionFail,
  actionOk,
  errorMessage,
  errorNextStep,
  presentError,
  type ErrorPresentation,
} from './error-engine';

export type UserFacingError = {
  message: string;
  nextStep?: string;
};

export function toUserFacingError(err: unknown, fallback?: UserFacingError): UserFacingError {
  const p = presentError(err, fallback ? { message: fallback.message, nextStep: fallback.nextStep } : undefined);
  return { message: p.message, nextStep: p.nextStep };
}

export function friendlyErrorMessage(err: unknown, fallback = 'در انجام این عملیات مشکلی پیش آمد.'): string {
  return errorMessage(err, fallback);
}

export function friendlyErrorNextStep(err: unknown, fallback = 'لطفاً دوباره تلاش کنید. اگر مشکل ادامه داشت، با پشتیبانی سامانه تماس بگیرید.'): string {
  return errorNextStep(err, fallback);
}

export function formatActionError(err: unknown, fallback?: UserFacingError): { ok: false; error: string; nextStep?: string } {
  const r = actionFail(err, fallback ? { message: fallback.message, nextStep: fallback.nextStep } : undefined);
  return { ok: false, error: r.error, nextStep: r.nextStep };
}

export function formatActionSuccess<T extends Record<string, unknown>>(data?: T): { ok: true } & T {
  return actionOk(data);
}

export type { ErrorPresentation };
