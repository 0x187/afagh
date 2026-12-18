import { NextRequest, NextResponse } from 'next/server';
import { examError } from '../../../_lib';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { clientIp, guardedRateLimit } from '@/lib/rateLimit';
import { checkRunAccess, recordWebcamConsent } from '@/lib/online-exam-proctor';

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

  const rl = await guardedRateLimit(`exam:consent:${await clientIp()}`, 30, 60);
  if (!rl.ok) return NextResponse.json({ ok: false, error: rl.error }, { status: 429 });

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return examError('VALIDATION', { message: 'شناسهٔ تلاش نامعتبر است.', nextStep: 'صفحهٔ آزمون را تازه‌سازی کنید و دوباره تلاش کنید.', code: 'VALIDATION', status: 400 });
    }

    // در STRICT رضایت هم فقط از داخل SEB ثبت می‌شود؛ وگرنه رضایت/اثر انگشت
    // دستگاه از یک مرورگر بیرونی ثبت می‌شد و مدرکِ «داخل SEB بود» ناقص می‌ماند.
    const raw = await req.text();
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });

    let body: { deviceHash?: unknown } = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    const rawHash = typeof body?.deviceHash === 'string' ? body.deviceHash.trim().toLowerCase() : '';
    const deviceHash = /^[a-f0-9]{16,64}$/.test(rawHash) ? rawHash : null;

    const r = await recordWebcamConsent(user.id, attemptId, {
      deviceHash,
      ip: await clientIp(),
    });
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return examError("ثبت رضایت‌نامه ناموفق بود.", { message: "ثبت رضایت‌نامه ناموفق بود.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
  }
}
