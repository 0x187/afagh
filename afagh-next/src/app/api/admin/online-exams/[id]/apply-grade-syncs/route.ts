import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { ALLOWED, isPrivileged } from '@/lib/online-exam-access';
import { applyPendingGradeSyncs } from '@/lib/online-exam-grading-engine';
import { guardedRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** اعمال دستی نمرهٔ آزمون (حالت MANUAL_APPLY) در کارنامه — فقط نقش‌های مدیریتی. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "برای ادامه باید وارد سامانه شوید.", nextStep: "دوباره وارد شوید و سپس این عملیات را انجام دهید.", errorCode: "AUTH_REQUIRED" }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;
  if (!ALLOWED.some(r => user.roles.includes(r))) {
    return NextResponse.json({ ok: false, error: "شما دسترسی لازم برای این عملیات را ندارید.", nextStep: "در صورت نیاز با مدیر سامانه دربارهٔ سطح دسترسی هماهنگ کنید.", errorCode: "FORBIDDEN" }, { status: 403 });
  }
  if (!isPrivileged(user)) {
    return NextResponse.json({ ok: false, error: "اعمال نمره در کارنامه فقط برای مدیر/کارشناس آموزش مجاز است.", nextStep: "درخواست را به مدیر یا کارشناس آموزش ارجاع دهید.", errorCode: "FORBIDDEN" }, { status: 403 });
  }
  try {
    const { id } = await ctx.params;
    const examId = Number(id);
    if (!Number.isFinite(examId) || examId <= 0) {
      return NextResponse.json({ ok: false, error: "شناسهٔ درخواست نامعتبر است.", nextStep: "صفحه را تازه‌سازی کنید و دوباره تلاش کنید.", errorCode: "VALIDATION" }, { status: 400 });
    }
    const rl = await guardedRateLimit(`exam:grade-sync:u${user.id}`, 10, 60);
    if (!rl.ok) return NextResponse.json({ ok: false, error: rl.error, errorCode: 'RATE_LIMITED' }, { status: 429 });

    const r = await applyPendingGradeSyncs(user, examId);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'اعمال نمره در کارنامه ناموفق بود.' }, { status: 400 });
  }
}
