import { NextRequest, NextResponse } from 'next/server';
import { examError } from '../../_lib';
import { getSessionUser } from '@/lib/auth';
import { getAttemptState } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * وضعیت تلاش.
 *
 * ⚠ این مسیر در STRICT **هدر SEB نمی‌خواهد** — عمدی. اگر می‌خواست، دانشجویی که
 * مرورگر عادی باز کرده هیچ راهی نداشت بفهمد «باید در SEB باز کنی»؛ صفحهٔ راهنما
 * خودش از همین پاسخ ساخته می‌شود (`lockdown.policy.requireSeb`). خودِ پاسخ‌دهی،
 * ارسال و رخداد در مسیرهای دیگر با گارد SEB محافظت می‌شوند.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return examError('AUTH_REQUIRED', { message: 'برای ادامه باید وارد سامانه شوید.', nextStep: 'دوباره وارد شوید و صفحهٔ آزمون را تازه‌سازی کنید.', code: 'AUTH_REQUIRED', status: 401 });
  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return examError("شناسهٔ تلاش نامعتبر است.", { message: "شناسهٔ تلاش نامعتبر است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }
    const state = await getAttemptState(user.id, attemptId, { ua: req.headers.get('user-agent') });
    return NextResponse.json({ ok: true, ...state });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'خواندن تلاش ناموفق بود.';
    const status = msg === 'تلاش پیدا نشد.' ? 404 : 400;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}
