import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { ALLOWED } from '@/lib/online-exam-access';
import { listGrading } from '@/lib/online-exam-grading-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  if (!ALLOWED.some(r => user.roles.includes(r))) {
    return NextResponse.json({ ok: false, error: 'دسترسی مجاز نیست.' }, { status: 403 });
  }
  try {
    const { id } = await ctx.params;
    const examId = Number(id);
    if (!Number.isFinite(examId) || examId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسه نامعتبر است.' }, { status: 400 });
    }
    const r = await listGrading(user, examId);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'خطا در صف تصحیح.' }, { status: 400 });
  }
}
