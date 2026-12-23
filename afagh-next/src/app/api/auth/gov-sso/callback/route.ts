import { NextResponse } from 'next/server';
import { issueSessionFor } from '@/lib/auth';
import { finishGovSso, GOV_CHOICE_COOKIE } from '@/lib/gov-sso';

export const dynamic = 'force-dynamic';

/**
 * callback ورود با پنجرهٔ واحد خدمات دولت:
 * `GET /api/auth/gov-sso/callback?code=...&state=...`
 *
 * خروجی‌ها:
 *  - یک حساب فعال   → صدور نشست + redirect به مسیر بازگشتِ داخلی (`state`)
 *  - چند حساب       → کوکی httpOnly توکن انتخاب حساب (۵ دقیقه) + redirect به /login
 *  - هیچ حساب/خطا  → /login?e=govsso (پیام عمومی؛ بدون افشاء وجود حساب)
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const denied = url.searchParams.get('error');

  const loginUrl = (query: string) => new URL(`/login${query}`, url.origin);

  // انصراف کاربر یا پاسخ ناقصِ سمت بیرونی — بدون افشاء جزئیات
  if (denied || !code || !state) {
    return NextResponse.redirect(loginUrl('?e=govsso'));
  }

  const out = await finishGovSso(code, state);

  switch (out.status) {
    case 'unconfigured':
      // پیکربندی برداشته شده — دکمه هم پنهان بود؛ سکوت به صفحهٔ ورود
      return NextResponse.redirect(loginUrl(''));

    case 'single': {
      const { mustChange } = await issueSessionFor(out.userId);
      // حساب تازه‌پذیرش‌شده با رمز پیش‌فرض → اول تغییر رمز، بعد ورود
      if (mustChange) return NextResponse.redirect(new URL('/change-password', url.origin));
      return NextResponse.redirect(new URL(out.next, url.origin));
    }

    case 'choice': {
      // توکن انتخاب حساب فقط در کوکی httpOnly می‌رود (نه در URL) تا در
      // history/referer بازتاب نکند؛ صفحهٔ ورود آن را یک بار می‌خواند.
      const res = NextResponse.redirect(loginUrl(''));
      res.cookies.set(GOV_CHOICE_COOKIE, out.token, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 5 * 60,
        secure: url.origin.startsWith('https'),
      });
      return res;
    }

    case 'rate_limited':
      return NextResponse.redirect(loginUrl('?e=govsso'));

    default:
      // bad_state / exchange_failed / no_account — پیام عمومی واحد
      return NextResponse.redirect(loginUrl('?e=govsso'));
  }
}
