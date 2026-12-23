import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { issueSebConfig } from '@/lib/online-exam-proctor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * صدور فایل کانفیگ Safe Exam Browser.
 *
 * `?exam=ID` (پیشنهادی) یا `?attempt=ID`. چرا هر دو: سند پلن مسیر attempt را
 * گفته بود، ولی SEB کوکی نشست مرورگر معمولی را ندارد؛ پس دانشجو باید **داخل**
 * SEB وارد شود. کانفیگِ سطح‌آزمون این توالی را ممکن می‌کند. مسیر attempt برای
 * سازگاری و برای صدور با گذرواژهٔ خروج همان تلاش نگه داشته شده است.
 *
 * فایل حاوی کلیدهای آزمون است ⇒ هرگز کش نمی‌شود و فقط برای دانشجوی همان درس
 * صادر می‌شود (بررسی ثبت‌نام در `issueSebConfig`).
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "برای ادامه باید وارد سامانه شوید.", nextStep: "دوباره وارد شوید و سپس این عملیات را повтор کنید.", errorCode: "AUTH_REQUIRED" }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const examId = Number(sp.get('exam') ?? 0);
  const attemptId = Number(sp.get('attempt') ?? 0);
  if ((!Number.isFinite(examId) || examId <= 0) && (!Number.isFinite(attemptId) || attemptId <= 0)) {
    return NextResponse.json({ ok: false, error: 'شناسهٔ آزمون یا تلاش لازم است.' }, { status: 400 });
  }

  const r = await issueSebConfig(user.id, {
    origin: new URL(req.url).origin,
    examId: Number.isFinite(examId) && examId > 0 ? examId : undefined,
    attemptId: Number.isFinite(attemptId) && attemptId > 0 ? attemptId : undefined,
  });
  if (!r.ok) return NextResponse.json(r, { status: 400 });

  const asciiFallback = 'exam-config.seb';
  return new NextResponse(r.xml, {
    status: 200,
    headers: {
      // octet-stream تا موبایل/اندروید فایل را به‌جای نمایش XML دانلود کند.
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(r.filename)}`,
      'cache-control': 'no-store, max-age=0',
      'x-content-type-options': 'nosniff',
    },
  });
}
