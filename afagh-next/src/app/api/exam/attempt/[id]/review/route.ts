import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getAttemptReview } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * برگهٔ بازبینی تفصیلی دانشجو — هر قلم دقیقاً طبق ماتریس بازخورد آزمون و
 * مرحلهٔ زمانی (immediate/open/closed) سمت سرور پالایش می‌شود؛ محتوای
 * غیرمجاز اصلاً در پاسخ نمی‌آید (پالایش فقط-کلاینت نیست).
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'برای مشاهدهٔ برگهٔ بازبینی باید وارد سامانه شوید.' }, { status: 401 });
  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسهٔ تلاش نامعتبر است.' }, { status: 400 });
    }
    const r = await getAttemptReview(user.id, attemptId);
    if (!r.ok) return NextResponse.json(r, { status: 400 });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خواندن برگهٔ بازبینی ناموفق بود.' }, { status: 400 });
  }
}
