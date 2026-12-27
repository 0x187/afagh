import { NextRequest, NextResponse } from 'next/server';
import { examError } from '../../../_lib';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { clientIp, rateLimit } from '@/lib/rateLimit';
import { checkRunAccess, recordWebcamConsent } from '@/lib/online-exam-proctor';
import { jsonObjectSchema, parseJsonBody, readBodyWithLimit } from '@/lib/api-validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * ثبت رضایت‌نامهٔ وب‌کم پیش از شروع پاسخ‌دهی.
 *
 * چرا سرور و نه فقط کلاینت: بدون `webcamConsentAt` هیچ عکسی پذیرفته نمی‌شود
 * (`saveWebcamShot`)، پس رضایت یک «تیک UI» نیست؛ یک رخداد ثبت‌شده با زمان است.
 */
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

    // per-user/per-attempt (نه IP مشترک NAT) تا دانشجوهای یک دانشگاه همدیگر را قفل نکنند.
    const rl = await rateLimit(`exam:consent:u${user.id}:a${attemptId}`, 30, 60);
    if (!rl.ok) return NextResponse.json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.', retryAfterSec: rl.retryAfterSec }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } });

    // در STRICT رضایت هم فقط از داخل SEB ثبت می‌شود؛ وگرنه رضایت/اثر انگشت
    // دستگاه از یک مرورگر بیرونی ثبت می‌شد و مدرکِ «داخل SEB بود» ناقص می‌ماند.
    const rawRes = await readBodyWithLimit(req, 8 * 1024);
    if (!rawRes.ok) return NextResponse.json({ ok: false, error: rawRes.error }, { status: rawRes.status });
    const raw = rawRes.buffer.toString('utf8');
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });

    const parsed = await parseJsonBody(req, jsonObjectSchema, { rawText: raw, allowEmptyBody: true, maxBytes: 8 * 1024 });
    if (!parsed.ok) return parsed.response;
    const rawHash = typeof parsed.data.deviceHash === 'string' ? parsed.data.deviceHash.trim().toLowerCase() : '';
    const deviceHash = /^[a-f0-9]{16,64}$/.test(rawHash) ? rawHash : null;

    const ip = await clientIp();
    const r = await recordWebcamConsent(user.id, attemptId, {
      deviceHash,
      ip,
    });
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return examError("ثبت رضایت‌نامه ناموفق بود.", { message: "ثبت رضایت‌نامه ناموفق بود.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
  }
}
