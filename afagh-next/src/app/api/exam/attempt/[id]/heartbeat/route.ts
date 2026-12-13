import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { touchAttemptHeartbeat } from '@/lib/online-exam-attempt-engine';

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
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسه نامعتبر است.' }, { status: 400 });
    }

    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url });
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    const r = await touchAttemptHeartbeat(user.id, attemptId);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'ثبت ضربان ناموفق بود.' }, { status: 400 });
  }
}
