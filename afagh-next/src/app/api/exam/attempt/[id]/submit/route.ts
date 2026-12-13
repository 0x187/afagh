import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { submitAttempt } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

    // ارسال هم از همان کانال: در STRICT، مرورگر عادی نمی‌تواند آزمون را ببندد.
    // اگر SEB دانشجو از کار بیفتد، مراقب از داشبورد «ارسال اجباری» می‌زند.
    const raw = await req.text();
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    let reason: 'MANUAL' | 'TIMEOUT' | 'FORCED' | 'PROCTOR' | 'NETWORK' = 'MANUAL';
    try {
      const body = raw ? JSON.parse(raw) : {};
      if (['TIMEOUT', 'FORCED', 'PROCTOR', 'NETWORK'].includes(body?.reason)) reason = body.reason;
    } catch { /* بدنهٔ خالی مجاز است */ }
    const r = await submitAttempt(user.id, attemptId, reason);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'ارسال آزمون ناموفق بود.' }, { status: 400 });
  }
}
