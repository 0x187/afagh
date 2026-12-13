import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { clientIp } from '@/lib/rateLimit';
import { startAttempt } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const body = await req.json();
    const examId = Number(body?.examId);
    if (!Number.isFinite(examId) || examId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسهٔ آزمون نامعتبر است.' }, { status: 400 });
    }
    const ip = await clientIp();
    const r = await startAttempt(user.id, examId, {
      ip,
      ua: req.headers.get('user-agent'),
    });
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'شروع آزمون ناموفق بود.' }, { status: 400 });
  }
}
