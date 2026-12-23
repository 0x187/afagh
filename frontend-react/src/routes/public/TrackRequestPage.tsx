import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';

import { apiGet } from '@/lib/api';
import { faDigits } from '@/lib/fa';

// ═══ /track-request — public request tracking (port of app/track-request) ═══

type TrackData = {
  found: boolean;
  submitted: boolean;
  limited?: boolean;
  message?: string;
  logo?: string;
  trackingCode?: string;
  processTitle?: string;
  statusLabel?: string;
  step?: number;
  totalSteps?: number;
  description?: string;
  updatedAt?: string | null;
};

function formatFaDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return faDigits(s.slice(0, 16).replace('T', ' '));
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Tehran',
    }).format(d);
  } catch {
    return faDigits(s.slice(0, 16).replace('T', ' '));
  }
}

export function TrackRequestPage() {
  const [params, setParams] = useSearchParams();
  const code = params.get('code') ?? '';
  const [input, setInput] = useState(code);

  const { data } = useQuery({
    queryKey: ['track-request', code],
    queryFn: async () => {
      const res = await apiGet<{ ok: boolean; data: TrackData }>(
        `/public/track-request${code ? `?code=${encodeURIComponent(code)}` : ''}`,
      );
      return res.data;
    },
  });

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-100 px-4 py-12" dir="rtl">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl">
        {data?.logo ? (
          <img src={data.logo} alt="آرم دانشگاه" className="mx-auto h-20 w-20 object-contain" />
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

        {data?.limited ? (
          <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-800">
            {data.message}
          </div>
        ) : data?.submitted && data.found ? (
          <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 text-right">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-600">کد رهگیری</span>
              <span className="font-mono text-xs font-black text-slate-900" dir="ltr">
                {data.trackingCode}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-600">نوع درخواست</span>
              <span className="text-xs font-extrabold text-slate-900">{data.processTitle}</span>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-white p-3">
              <p className="text-[11px] font-bold text-slate-500">وضعیت کلی</p>
              <p className="mt-1 text-base font-black text-emerald-800">{data.statusLabel}</p>
              <p className="mt-1 text-[11px] leading-6 text-slate-600">{data.description}</p>
              <div className="mt-2 flex gap-1" aria-hidden="true">
                {Array.from({ length: data.totalSteps ?? 5 }).map((_, i) => (
                  <span
                    key={i}
                    className={`h-1.5 flex-1 rounded-full ${i < (data.step ?? 0) ? 'bg-emerald-500' : 'bg-slate-200'}`}
                  />
                ))}
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              آخرین به‌روزرسانی: {formatFaDateTime(data.updatedAt)}
            </p>
          </div>
        ) : data?.submitted ? (
          <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-900">
            {data.message}
          </div>
        ) : null}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setParams(input.trim() ? { code: input.trim() } : {});
          }}
          className="space-y-3"
        >
          <label className="block text-right">
            <span className="mb-1 block text-[11px] font-bold text-slate-600">کد رهگیری</span>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="مثلاً CERT-1405-00001"
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              className="min-h-[44px] w-full rounded-2xl border border-slate-300 p-3 text-center font-mono text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 lg:min-h-0"
              dir="ltr"
              required
            />
          </label>
          <button
            type="submit"
            className="min-h-[44px] w-full rounded-2xl bg-indigo-900 py-3 text-xs font-black text-white shadow-md transition hover:bg-indigo-950 lg:min-h-0"
          >
            پیگیری وضعیت
          </button>
        </form>

        <div className="space-y-1 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
          <p className="font-bold">
            در این صفحه فقط وضعیت کلی درخواست نمایش داده می‌شود؛ برای جزئیات بیشتر وارد حساب کاربری خود شوید.
          </p>
          <Link to="/login" className="text-indigo-600 hover:underline">
            ورود به سامانه
          </Link>
        </div>
      </div>
    </div>
  );
}
