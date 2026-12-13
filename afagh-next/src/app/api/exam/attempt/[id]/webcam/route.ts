import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { clientIp, guardedRateLimit } from '@/lib/rateLimit';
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
  if (!user) return NextResponse.json({ ok: false, error: 'ابتدا وارد شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  const rl = await guardedRateLimit(`exam:webcam:${await clientIp()}`, 20, 60);
  if (!rl.ok) return NextResponse.json({ ok: false, error: rl.error }, { status: 429 });

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return NextResponse.json({ ok: false, error: 'شناسه نامعتبر است.' }, { status: 400 });
    }

    const raw = Buffer.from(await req.arrayBuffer());
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    const form = await new Response(raw, {
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
    }).formData();
    const file = form.get('file');
    const triggerRaw = String(form.get('trigger') ?? 'PERIODIC').toUpperCase();
    const trigger = triggerRaw === 'EVENT' || triggerRaw === 'MANUAL' ? triggerRaw : 'PERIODIC';

    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: 'تصویری ارسال نشده است.' }, { status: 400 });
    }
    const mime = file.type || 'image/jpeg';
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length === 0) return NextResponse.json({ ok: false, error: 'تصویر خالی است.' }, { status: 400 });

    const r = await saveWebcamShot(user.id, attemptId, { buffer: buf, mime }, trigger);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'ثبت تصویر ناموفق بود.' }, { status: 400 });
  }
}
