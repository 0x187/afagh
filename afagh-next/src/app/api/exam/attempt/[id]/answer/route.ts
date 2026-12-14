import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { saveAnswer } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const t0 = Date.now();
  const user = await getSessionUser();
  const t1 = Date.now();
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسه نامعتبر است.' }, { status: 400 });
    }

    // در STRICT بدون هدر SEB هیچ پاسخی ذخیره نمی‌شود (سند §۳٫۱۰).
    // بدنهٔ خام هم به گارد داده می‌شود: هش درخواست SEB روی «URL + بدنه» است.
    const raw = await req.text();
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    const t2 = Date.now();
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    const body = raw ? JSON.parse(raw) : {};
    const attemptQuestionId = Number(body?.attemptQuestionId);
    if (!Number.isFinite(attemptQuestionId)) {
      return NextResponse.json({ ok: false, error: 'شناسه نامعتبر است.' }, { status: 400 });
    }
    const r = await saveAnswer(user.id, attemptId, attemptQuestionId, body?.answer);
    const t3 = Date.now();
    if (t3 - t0 > 50) {
      console.log(`[perf-ans] total=${t3 - t0} sess=${t1 - t0} access=${t2 - t1} engine=${t3 - t2}`);
    }
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'ذخیرهٔ پاسخ ناموفق بود.' }, { status: 400 });
  }
}
