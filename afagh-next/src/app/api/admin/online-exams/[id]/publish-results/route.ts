import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { ALLOWED } from '@/lib/online-exam-access';
import { publishResults } from '@/lib/online-exam-grading-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;
  if (!ALLOWED.some(r => user.roles.includes(r))) {
    return NextResponse.json({ ok: false, error: 'دسترسی مجاز نیست.' }, { status: 403 });
  }
  try {
    const { id } = await ctx.params;
    const r = await publishResults(user, Number(id));
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'انتشار نتیجه ناموفق بود.' }, { status: 400 });
  }
}
