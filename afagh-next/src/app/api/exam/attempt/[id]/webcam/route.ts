import { NextRequest, NextResponse } from 'next/server';
import { examError } from '../../../_lib';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { rateLimit } from '@/lib/rateLimit';
import { readBodyWithLimit } from '@/lib/api-validation';
import { checkRunAccess, saveWebcamShot } from '@/lib/online-exam-proctor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * دریافت snapshot وب‌کم.
 *
 * قرارداد:
 *   · فقط تلاشی که `webcamRequiredAtStart=1` دارد و رضایتش ثبت شده.
 *   · فقط JPEG/PNG/WebP کم‌حجم (سقف ۵۱۲KB؛ کلاینت ۶۴۰×۴۸۰ می‌فرستد).
 *   · حداقل ۲۰ ثانیه فاصله — تا این endpoint به فضای ذخیره‌سازی رایگان تبدیل نشود.
 *   · در STRICT هدرهای SEB لازم است (همان گارد اجرا).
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

    const rl = await rateLimit(`exam:webcam:u${user.id}:a${attemptId}`, 30, 60);
    if (!rl.ok) {
      return NextResponse.json({ ok: false, error: 'تعداد تصاویر بیش از حد مجاز است؛ تصویر بعدی به‌صورت خودکار گرفته می‌شود.', retryAfterSec: rl.retryAfterSec }, {
        status: 429,
        headers: { 'Retry-After': String(rl.retryAfterSec) },
      });
    }

    const rawBody = await readBodyWithLimit(req, 1024 * 1024);
    if (!rawBody.ok) {
      return NextResponse.json({ ok: false, error: rawBody.error }, { status: rawBody.status });
    }
    const raw = rawBody.buffer;
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    const form = await new Response(new Uint8Array(raw), {
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
    }).formData();
    const file = form.get('file');
    const triggerRaw = String(form.get('trigger') ?? 'PERIODIC').toUpperCase();
    const trigger = triggerRaw === 'EVENT' || triggerRaw === 'MANUAL' ? triggerRaw : 'PERIODIC';

    if (!(file instanceof File)) {
      return examError("تصویری ارسال نشده است.", { message: "تصویری ارسال نشده است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }
    const mime = file.type || 'image/jpeg';
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length === 0) return examError("تصویر خالی است.", { message: "تصویر خالی است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });

    const r = await saveWebcamShot(user.id, attemptId, { buffer: buf, mime }, trigger);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return examError("ثبت تصویر ناموفق بود.", { message: "ثبت تصویر ناموفق بود.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
  }
}
