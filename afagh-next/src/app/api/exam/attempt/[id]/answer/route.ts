import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { saveAnswer } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    const body = await req.json();
    const attemptQuestionId = Number(body?.attemptQuestionId);
    if (!Number.isFinite(attemptId) || attemptId <= 0 || !Number.isFinite(attemptQuestionId)) {
      return NextResponse.json({ ok: false, error: 'شناسه نامعتبر است.' }, { status: 400 });
    }
    const r = await saveAnswer(user.id, attemptId, attemptQuestionId, body?.answer);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'ذخیرهٔ پاسخ ناموفق بود.' }, { status: 400 });
  }
}
