import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { ALLOWED } from '@/lib/online-exam-access';
import { getExamAnalysis } from '@/lib/online-exam-grading-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "برای ادامه باید وارد سامانه شوید.", nextStep: "دوباره وارد شوید و سپس این عملیات را повтор کنید.", errorCode: "AUTH_REQUIRED" }, { status: 401 });
  if (!ALLOWED.some(r => user.roles.includes(r))) {
    return NextResponse.json({ ok: false, error: "شما دسترسی لازم برای این عملیات را ندارید.", nextStep: "در صورت نیاز با مدیر سامانه دربارهٔ سطح دسترسی هماهنگ کنید.", errorCode: "FORBIDDEN" }, { status: 403 });
  }
  try {
    const { id } = await ctx.params;
    const r = await getExamAnalysis(user, Number(id));
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'خطا در تحلیل.' }, { status: 400 });
  }
}
