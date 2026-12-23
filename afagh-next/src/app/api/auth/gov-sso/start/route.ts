import { NextResponse } from 'next/server';
import { beginGovSso } from '@/lib/gov-sso';

export const dynamic = 'force-dynamic';

/**
 * شروع ورود با پنجرهٔ واحد خدمات دولت:
 * `GET /api/auth/gov-sso/start?next=/professor`
 * → redirect به URL مجوز سمت بیرونی با `state` امضاشده.
 * اگر env پیکربندی نشده باشد، به صفحهٔ ورود برمی‌گردیم (دکمه هم پنهان است).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = url.searchParams.get('next');
  const started = await beginGovSso(next);
  if ('error' in started) {
    return NextResponse.redirect(new URL('/login', url.origin));
  }
  return NextResponse.redirect(started.url);
}
