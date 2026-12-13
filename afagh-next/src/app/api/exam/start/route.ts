import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { clientIp } from '@/lib/rateLimit';
import { startAttempt } from '@/lib/online-exam-attempt-engine';
import { checkStartAccess } from '@/lib/online-exam-proctor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    // بدنهٔ خام را پیش از گارد می‌خوانیم: هش درخواست SEB روی «URL + بدنه» است.
    // اگر بدنه را به گارد ندهیم، SEB 3.x درخواست را REQUEST_MISMATCH می‌بیند.
    const raw = await req.text();
    const body = raw ? JSON.parse(raw) : {};
    const examId = Number(body?.examId);
    if (!Number.isFinite(examId) || examId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسهٔ آزمون نامعتبر است.' }, { status: 400 });
    }

    // در STRICT تلاش نباید از مرورگر عادی ساخته شود (گارد پس از ساخت هم دیر است:
    // دانشجو زمان می‌سوزاند و رخداد SEB_MISMATCH بی‌دلیل انبار می‌شود).
    const access = await checkStartAccess(examId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });

    const r = await startAttempt(user.id, examId, {
      ip: await clientIp(),
      ua: req.headers.get('user-agent'),
    });
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'شروع آزمون ناموفق بود.' }, { status: 400 });
  }
}
