import { NextRequest, NextResponse } from 'next/server';
import { examError } from '../../../_lib';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { rateLimit } from '@/lib/rateLimit';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { logEvents } from '@/lib/online-exam-attempt-engine';
import { jsonObjectSchema, parseJsonBody, readBodyWithLimit } from '@/lib/api-validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return examError('AUTH_REQUIRED', { message: 'برای ادامه باید وارد سامانه شوید.', nextStep: 'دوباره وارد شوید و صفحهٔ آزمون را تازه‌سازی کنید.', code: 'AUTH_REQUIRED', status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return examError('VALIDATION', { message: 'شناسهٔ تلاش نامعتبر است.', nextStep: 'صفحهٔ آزمون را تازه‌سازی کنید و دوباره تلاش کنید.', code: 'VALIDATION', status: 400 });
    }

    // سطل ریت‌لیمیت بر پایهٔ کاربر+تلاش است (نه فقط IP) تا ۲۰۰۰ دانشجو پشت NAT
    // یک دانشگاه به هم نخورند و هیچ دانشجویی باکت همکلاسی‌اش را مصرف نکند.
    const rl = await rateLimit(`exam:events:u${user.id}:a${attemptId}`, 240, 60);
    if (!rl.ok) {
      return NextResponse.json(
        { ok: false, error: 'تعداد درخواست‌های رخداد بیش از حد مجاز است.', retryAfterSec: rl.retryAfterSec },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      );
    }

    // رخداد هم باید از همان کانال معتبر بیاید؛ وگرنه مهاجم می‌توانست با
    // فرستادن رخداد جعلی «امتیاز یکپارچگی» دانشجو را خراب کند.
    // خواندن بدنه با سقف سخت ۱۲۸KB پیش از ساخت رشته/JSON.
    const rawBody = await readBodyWithLimit(req, 128 * 1024);
    if (!rawBody.ok) {
      return NextResponse.json({ ok: false, error: rawBody.error }, { status: rawBody.status });
    }
    const raw = rawBody.buffer.toString('utf8');
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    const parsed = await parseJsonBody(req, jsonObjectSchema, { rawText: raw, allowEmptyBody: true, maxBytes: 128 * 1024 });
    if (!parsed.ok) return parsed.response;
    const events = Array.isArray(parsed.data.events) ? parsed.data.events : [];
    const r = await logEvents(user.id, attemptId, events);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return examError("ثبت رخداد ناموفق بود.", { message: "ثبت رخداد ناموفق بود.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
  }
}
