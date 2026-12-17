import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { ALLOWED } from '@/lib/online-exam-access';
import { getExamMonitorReport } from '@/lib/online-exam-monitor-report-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * گزارش پایش آزمون — فقط خواندنی (GET).
 *
 * دامنهٔ دانشگاه و مالکیت استاد در `getExamMonitorReport` → `loadExamForUser`
 * اعمال می‌شود. این مسیر هیچ متد تغییری (POST/PUT/PATCH/DELETE) ندارد تا نمای
 * گزارش هرگز عملیات destructive در دسترس نداشته باشد.
 */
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
      return NextResponse.json({ ok: false, error: 'شناسهٔ آزمون نامعتبر است.' }, { status: 400 });
    }
    const r = await getExamMonitorReport(user, examId);
    return NextResponse.json(r, { status: r.ok ? 200 : r.status });
  } catch {
    return NextResponse.json({ ok: false, error: 'خواندن گزارش ناموفق بود.' }, { status: 400 });
  }
}
