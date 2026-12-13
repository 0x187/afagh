import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { clientIp, guardedRateLimit } from '@/lib/rateLimit';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { logEvents } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  const rl = await guardedRateLimit(`exam:events:${await clientIp()}`, 120, 60);
  if (!rl.ok) return NextResponse.json({ ok: false, error: rl.error }, { status: 429 });

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسه نامعتبر است.' }, { status: 400 });
    }

    // رخداد هم باید از همان کانال معتبر بیاید؛ وگرنه مهاجم می‌توانست با
    // فرستادن رخداد جعلی «امتیاز یکپارچگی» دانشجو را خراب کند.
    const raw = await req.text();
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    const body = raw ? JSON.parse(raw) : {};
    const events = Array.isArray(body?.events) ? body.events : [];
    const r = await logEvents(user.id, attemptId, events);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'ثبت رخداد ناموفق بود.' }, { status: 400 });
  }
}
