import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { submitAttempt } from '@/lib/online-exam-attempt-engine';
import { examError } from '../../../_lib';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return examError('AUTH_REQUIRED', { message: 'برای ارسال آزمون باید وارد سامانه شوید.', nextStep: 'دوباره وارد شوید و وضعیت آزمون را بررسی کنید.', code: 'AUTH_REQUIRED', status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return examError('VALIDATION', { message: 'شناسهٔ تلاش نامعتبر است.', nextStep: 'صفحهٔ آزمون را تازه‌سازی کنید.', code: 'VALIDATION', status: 400 });
    }

    const raw = await req.text();
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return examError(access.error, { message: access.error || 'دسترسی به ارسال این آزمون مجاز نیست.', nextStep: 'شرایط دسترسی آزمون را بررسی کنید یا با مراقب/استاد تماس بگیرید.', status: access.status }, { reason: (access as any).reason });
    }

    let reason: 'MANUAL' | 'TIMEOUT' | 'FORCED' | 'PROCTOR' | 'NETWORK' = 'MANUAL';
    try {
      const body = raw ? JSON.parse(raw) : {};
      if (['TIMEOUT', 'FORCED', 'PROCTOR', 'NETWORK'].includes(body?.reason)) reason = body.reason;
    } catch { /* empty body is ok */ }
    const r = await submitAttempt(user.id, attemptId, reason);
    if (!r.ok) {
      return NextResponse.json({ ...r, error: (r as any).error || 'ارسال آزمون انجام نشد.', nextStep: (r as any).nextStep || 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.' }, { status: 400 });
    }
    return NextResponse.json(r, { status: 200 });
  } catch (e) {
    return examError(e, { message: 'ارسال آزمون انجام نشد.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.', code: 'INTERNAL', status: 400 });
  }
}
