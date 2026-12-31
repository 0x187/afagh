import { NextRequest, NextResponse } from 'next/server';
import { examError } from '../../../_lib';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { touchAttemptHeartbeat } from '@/lib/online-exam-attempt-engine';
import { rateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * ضربان حضور دانشجو (هر ~۲۵ ثانیه از رانر).
 *
 * چرا: داشبورد مراقب «آنلاین» را از تازگی `lastHeartbeatAt` می‌سنجد (پنجرهٔ
 * ۴۵ ثانیه). بدون این ضربان، دانشجویی که فقط مشغول خواندن سؤال است پس از
 * ۴۵ ثانیه آفلاین نشان داده می‌شد. بدنه ندارد؛ همان گارد SEB اجرا را دارد.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return examError('AUTH_REQUIRED', { message: 'برای ادامه باید وارد سامانه شوید.', nextStep: 'دوباره وارد شوید و صفحهٔ آزمون را تازه‌سازی کنید.', code: 'AUTH_REQUIRED', status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return examError('VALIDATION', { message: 'شناسهٔ تلاش نامعتبر است.', nextStep: 'صفحهٔ آزمون را تازه‌سازی کنید و دوباره تلاش کنید.', code: 'VALIDATION', status: 400 });
    }

    const rl = await rateLimit(`exam:heartbeat:u${user.id}:a${attemptId}`, 30, 60);
    if (!rl.ok) {
      return NextResponse.json({ ok: false, error: 'تعداد درخواست‌های ضربان بیش از حد مجاز است.', retryAfterSec: rl.retryAfterSec }, {
        status: 429,
        headers: { 'Retry-After': String(rl.retryAfterSec) },
      });
    }

    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url });
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    const r = await touchAttemptHeartbeat(user.id, attemptId);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return examError("ثبت ضربان ناموفق بود.", { message: "ثبت ضربان ناموفق بود.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
  }
}
