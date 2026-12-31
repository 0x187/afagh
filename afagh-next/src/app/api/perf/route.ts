/**
 * دریافت سنجهٔ میدانی (Field) تجربهٔ کاربر: LCP / INP / CLS.
 *
 * الگو از `src/app/api/client-error/route.ts` کپی شده: بدون احراز هویت،
 * بدون نوشتن در دیتابیس، برش طول فیلد‌ها و پاسخ ۲۰۴ برای هر بدنه.
 *
 * چرا بدون احراز هویت؟ خطای کلاینت ممکن است پیش از ورود رخ دهد و همین
 * مسیر هم قبل از ورود فعال می‌شود؛ ضمناً این مسیر هیچ دادهٔ شخصی نمی‌پذیرد
 * (تنها یک مسیر بی‌نام و چند عدد) و هیچ اثری روی وضعیت سامانه ندارد.
 *
 * ⚠️ این مسیر عمداً `db` یا drizzle را import نمی‌کند: نمونهٔ RUM فقط لاگ
 *    خط JSON است و نباید در دیتابیس ذخیره شود.
 */
import { z } from 'zod';
import { parseJsonBody } from '@/lib/api-validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX = 200;

/**
 * بدنهٔ معتبر: فقط همین پنج کلید. هر کلید اضافی (یا نوع نادرست یا مقدار
 * منفی) کل بدنه را نامعتبر می‌کند تا ورودی ناشناخته بی‌صدا رد شود.
 */
const RumSample = z.object({
  route: z.string().min(1).max(MAX),
  lcp: z.number().nonnegative().optional(),
  cls: z.number().nonnegative().optional(),
  inp: z.number().nonnegative().optional(),
  mobile: z.boolean(),
  ts: z.number().nonnegative(),
}).strict();

function clip(v: unknown): string {
  const s = typeof v === 'string' ? v : v == null ? '' : String(v);
  return s.length > MAX ? `${s.slice(0, MAX)}…` : s;
}

export async function POST(req: Request) {
  try {
    // بدنهٔ خراب/بزرگ/نامعتبر همیشه ۲۰۴ بی‌صدا می‌گیرد تا چرخهٔ reporting کلاینت نشکند.
    const parsed = await parseJsonBody(req, RumSample);
    if (!parsed.ok) return new Response(null, { status: 204 });
    const { route, lcp, cls, inp, mobile } = parsed.data;
    console.log(
      JSON.stringify({
        level: 'info',
        app: 'afagh',
        msg: 'rum',
        mod: 'perf',
        route: clip(route),
        lcp: lcp ?? null,
        cls: cls ?? null,
        inp: inp ?? null,
        mobile,
      }),
    );
  } catch {
    // بدنهٔ نامعتبر یا JSON خراب — بی‌اهمیت
  }
  return new Response(null, { status: 204 });
}

/** فقط POST: خواندن این مسیر معنایی ندارد. */
export async function GET() {
  return new Response(null, { status: 405 });
}
