import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { clientIp } from '@/lib/rateLimit';
import { startAttempt } from '@/lib/online-exam-attempt-engine';
import { checkStartAccess } from '@/lib/online-exam-proctor';
import { presentError } from '@/lib/error-engine';
import { z } from 'zod';
import { parseJsonBody, readBodyWithLimit } from '@/lib/api-validation';
import { rateLimit } from '@/lib/rateLimit';

const startBodySchema = z.object({ examId: z.coerce.number().int().positive() }).loose();

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function jerr(err: unknown, fallback: { message: string; nextStep?: string; code?: any; status?: number }) {
  const p = presentError(err, { message: fallback.message, nextStep: fallback.nextStep, code: fallback.code });
  return NextResponse.json({ ok: false, error: p.message, nextStep: p.nextStep, errorCode: p.code }, { status: fallback.status ?? 400 });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return jerr('AUTH_REQUIRED', {
      message: 'برای شروع آزمون باید وارد سامانه شوید.',
      nextStep: 'ابتدا وارد حساب کاربری شوید و دوباره تلاش کنید.',
      code: 'AUTH_REQUIRED',
      status: 401,
    });
  }
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const rl = await rateLimit(`exam:start:u${user.id}`, 20, 60);
    if (!rl.ok) {
      return NextResponse.json(
        { ok: false, error: 'تعداد درخواست‌های شروع بیش از حد مجاز است؛ لطفاً کمی صبر کنید.', retryAfterSec: rl.retryAfterSec },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      );
    }
    const rawRes = await readBodyWithLimit(req, 64 * 1024);
    if (!rawRes.ok) {
      return NextResponse.json({ ok: false, error: rawRes.error }, { status: rawRes.status });
    }
    const raw = rawRes.buffer.toString('utf8');
    const parsed = await parseJsonBody(req, startBodySchema, { rawText: raw, allowEmptyBody: true });
    if (!parsed.ok) {
      return jerr('VALIDATION', {
        message: 'شناسهٔ آزمون نامعتبر است.',
        nextStep: 'صفحهٔ آزمون‌ها را تازه‌سازی کنید و دوباره تلاش کنید.',
        code: 'VALIDATION',
        status: 400,
      });
    }
    const examId = Number(parsed.data.examId);

    const access = await checkStartAccess(examId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return jerr(access.error, {
        message: access.error || 'امکان شروع آزمون وجود ندارد.',
        nextStep: 'شرایط دسترسی آزمون را بررسی کنید. اگر مشکل ادامه داشت با استاد یا پشتیبانی تماس بگیرید.',
        status: access.status,
      });
    }

    const r = await startAttempt(user.id, examId, {
      ip: await clientIp(),
      ua: req.headers.get('user-agent'),
    });
    if (!r.ok) {
      return NextResponse.json({
        ok: false,
        error: (r as any).error || 'شروع آزمون انجام نشد.',
        nextStep: (r as any).nextStep || 'دوباره تلاش کنید. اگر مشکل ادامه داشت با استاد یا پشتیبانی تماس بگیرید.',
        errorCode: (r as any).errorCode,
      }, { status: 400 });
    }
    return NextResponse.json(r, { status: 200 });
  } catch (e) {
    return jerr(e, {
      message: 'شروع آزمون انجام نشد.',
      nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.',
      code: 'INTERNAL',
      status: 400,
    });
  }
}
