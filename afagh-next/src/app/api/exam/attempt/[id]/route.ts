import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getAttemptState } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسهٔ تلاش نامعتبر است.' }, { status: 400 });
    }
    const state = await getAttemptState(user.id, attemptId);
    return NextResponse.json({ ok: true, ...state });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'خواندن تلاش ناموفق بود.';
    const status = msg === 'تلاش پیدا نشد.' ? 404 : 400;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}
