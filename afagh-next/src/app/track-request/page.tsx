import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { process_definitions, student_requests } from '@/db/schema';
import { getSetting } from '@/lib/settings';
import { clientIp, rateLimit } from '@/lib/rateLimit';
import {
  TRACK_NOT_FOUND_MESSAGE,
  TRACK_RATE_LIMITED_MESSAGE,
  isValidTrackingCodeShape,
  mapStatusToPublicStage,
  normalizeTrackingCode,
} from '@/lib/track-request-core';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'پیگیری درخواست',
  robots: { index: false, follow: false },
};

const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_SEC = 10 * 60;

function formatFaDateTime(d: Date | null): string {
  if (!d) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Tehran',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export default async function TrackRequestPage({
  searchParams,
}: {
  searchParams?: Promise<{ code?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const rawCode = sp.code ?? '';
  const code = normalizeTrackingCode(rawCode);
  const submitted = rawCode.trim().length > 0;

  const logo = await getSetting('UNIVERSITY_LOGO').catch(() => '');

  let limited = false;
  let result:
    | { found: false }
    | {
        found: true;
        trackingCode: string;
        processTitle: string;
        statusLabel: string;
        step: number;
        totalSteps: number;
        description: string;
        updatedAt: Date | null;
      } = { found: false };

  if (submitted) {
    try {
      const ip = await clientIp();
      const r = await rateLimit(`track-request:${ip}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_SEC);
      if (!r.ok) limited = true;
    } catch {
      // خطای سنجه‌گیری نباید مسیر مجاز را ببندد (fail-open)
    }

    if (!limited && isValidTrackingCodeShape(code)) {
      try {
        const [row] = await db
          .select({
            trackingCode: student_requests.trackingCode,
            status: student_requests.status,
            updatedAt: student_requests.updatedAt,
            createdAt: student_requests.createdAt,
            processTitle: process_definitions.title,
          })
          .from(student_requests)
          .innerJoin(process_definitions, eq(process_definitions.id, student_requests.processId))
          .where(eq(student_requests.trackingCode, code))
          .limit(1);

        if (row) {
          const stage = mapStatusToPublicStage(row.status);
          result = {
            found: true,
            trackingCode: row.trackingCode,
            processTitle: row.processTitle || 'درخواست',
            statusLabel: stage.label,
            step: stage.step,
            totalSteps: stage.totalSteps,
            description: stage.description,
            updatedAt: row.updatedAt ?? row.createdAt ?? null,
          };
        }
      } catch {
        result = { found: false };
      }
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-100 px-4 py-12 font-sans" dir="rtl">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl">
        {logo ? (
          <img src={logo} alt="آرم دانشگاه" className="mx-auto h-20 w-20 object-contain" />
        ) : (
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-amber-400 bg-gradient-to-tr from-indigo-950 to-indigo-800 text-2xl font-black text-white shadow-lg">
            آ
          </div>
        )}

        <div>
          <h1 className="text-xl font-black text-slate-900">پیگیری درخواست</h1>
          <p className="mt-1 text-xs font-bold text-slate-500">
            کد رهگیری دریافتی هنگام ثبت درخواست را وارد کنید.
          </p>
        </div>

        {limited ? (
          <div id="track-request-error" role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-2xs font-bold text-rose-800">
            {TRACK_RATE_LIMITED_MESSAGE}
          </div>
        ) : null}

        {submitted && !limited ? (
          result.found ? (
            <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 text-right">
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-bold text-slate-600">کد رهگیری</span>
                <span className="font-mono text-xs font-black text-slate-900" dir="ltr">
                  {result.trackingCode}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-bold text-slate-600">نوع درخواست</span>
                <span className="text-xs font-extrabold text-slate-900">{result.processTitle}</span>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-white p-3">
                <p className="text-2xs font-bold text-slate-500">وضعیت کلی</p>
                <p className="mt-1 text-base font-black text-emerald-800">{result.statusLabel}</p>
                <p className="mt-1 text-2xs leading-6 text-slate-600">{result.description}</p>
                <div className="mt-2 flex gap-1" aria-hidden>
                  {Array.from({ length: result.totalSteps }).map((_, i) => (
                    <span
                      key={i}
                      className={`h-1.5 flex-1 rounded-full ${i < result.step ? 'bg-emerald-500' : 'bg-slate-200'}`}
                    />
                  ))}
                </div>
              </div>
              <p className="text-2xs text-slate-500">
                آخرین به‌روزرسانی: {formatFaDateTime(result.updatedAt)}
              </p>
            </div>
          ) : (
            <div id="track-request-error" role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-2xs font-bold text-amber-900">
              {TRACK_NOT_FOUND_MESSAGE}
            </div>
          )
        ) : null}

        <form action="/track-request" method="GET" className="space-y-3">
          <label className="block text-right">
            <span className="mb-1 block text-2xs font-bold text-slate-600">کد رهگیری</span>
            <input
              type="text"
              name="code"
              defaultValue={rawCode}
              placeholder="مثلاً CERT-1405-00001"
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={(limited || (submitted && !limited && !result.found)) ? 'track-request-error' : undefined}
              className="w-full min-h-[44px] rounded-2xl border border-slate-300 p-3 text-center font-mono text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 lg:min-h-0"
              dir="ltr"
              required
            />
          </label>
          <button
            type="submit"
            className="w-full min-h-[44px] rounded-2xl bg-indigo-900 py-3 text-xs font-black text-white shadow-md transition hover:bg-indigo-950 lg:min-h-0"
          >
            پیگیری وضعیت
          </button>
        </form>

        <div className="space-y-1 border-t border-slate-100 pt-3 text-2xs text-slate-500">
          <p className="font-bold">
            در این صفحه فقط وضعیت کلی درخواست نمایش داده می‌شود؛ برای جزئیات بیشتر وارد حساب کاربری خود شوید.
          </p>
          <Link prefetch={false} href="/login" className="text-indigo-600 hover:underline">
            ورود به سامانه
          </Link>
        </div>
      </div>
    </div>
  );
}
