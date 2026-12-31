import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { submitAttempt } from '@/lib/online-exam-attempt-engine';
import { examError } from '../../../_lib';
import { jsonObjectSchema, parseJsonBody, readBodyWithLimit } from '@/lib/api-validation';
import { rateLimit } from '@/lib/rateLimit';
import { normalizeStudentSubmitReason } from '@/lib/online-exam-wave1-policy';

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

    const rl = await rateLimit(`exam:submit:u${user.id}:a${attemptId}`, 20, 60);
    if (!rl.ok) {
      return NextResponse.json(
        { ok: false, error: 'تعداد تلاش‌های ارسال بیش از حد مجاز است؛ کمی صبر کنید و دوباره تلاش کنید.', retryAfterSec: rl.retryAfterSec },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      );
    }

    const rawRes = await readBodyWithLimit(req, 64 * 1024);
    if (!rawRes.ok) {
      return NextResponse.json({ ok: false, error: rawRes.error }, { status: rawRes.status });
    }
    const raw = rawRes.buffer.toString('utf8');
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return examError(access.error, { message: access.error || 'دسترسی به ارسال این آزمون مجاز نیست.', nextStep: 'شرایط دسترسی آزمون را بررسی کنید یا با مراقب/استاد تماس بگیرید.', status: access.status }, { reason: (access as any).reason });
    }

    const parsed = await parseJsonBody(req, jsonObjectSchema, { rawText: raw, allowEmptyBody: true, maxBytes: 64 * 1024 });
    if (!parsed.ok) return parsed.response;
    // فقط MANUAL یا TIMEOUT مجاز است — FORCED/PROCTOR فقط از مسیر مراقب ثبت می‌شوند.
    const reason: 'MANUAL' | 'TIMEOUT' = normalizeStudentSubmitReason(parsed.data.reason);
    const r = await submitAttempt(user.id, attemptId, reason);
    if (!r.ok) {
      return NextResponse.json({ ...r, error: (r as any).error || 'ارسال آزمون انجام نشد.', nextStep: (r as any).nextStep || 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.' }, { status: 400 });
    }
    return NextResponse.json(r, { status: 200 });
  } catch (e) {
    return examError(e, { message: 'ارسال آزمون انجام نشد.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.', code: 'INTERNAL', status: 400 });
  }
}
