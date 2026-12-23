'use client';

import { useEffect } from 'react';

/**
 * خطای قابل‌بازیابی در سطح بخش/صفحه.
 * پیام برای کاربر روشن و غیر فنی است؛ جزئیات فنی فقط در کنسول توسعه ثبت می‌شود.
 */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[UI error]', error);
  }, [error]);

  return (
    <main className="min-h-screen bg-slate-100 flex items-center justify-center p-4" dir="rtl">
      <div className="bg-white rounded-3xl shadow-xl max-w-lg w-full p-8 text-center space-y-5 border border-slate-200">
        <div className="text-5xl" aria-hidden="true">!</div>
        <div>
          <h1 className="text-2xl font-black text-slate-900">مشکلی در نمایش این صفحه پیش آمد</h1>
          <p className="text-sm text-slate-600 mt-3 font-bold leading-7">
            درخواست شما کامل نشد. این مشکل ممکن است موقتی باشد.
          </p>
          <div className="mt-4 rounded-2xl bg-slate-50 border border-slate-200 p-4 text-right">
            <p className="text-xs font-black text-slate-800 mb-2">چه کار می‌توانید انجام دهید؟</p>
            <ul className="text-xs text-slate-600 leading-7 list-disc pr-5 space-y-1">
              <li>روی «تلاش دوباره» بزنید.</li>
              <li>اگر فرم را پر کرده‌اید، پیش از ادامه از ذخیره بودن اطلاعات مهم مطمئن شوید.</li>
              <li>در صورت ادامه‌دار بودن مشکل، کد پیگیری را به پشتیبانی سامانه بدهید.</li>
            </ul>
          </div>
          {error.digest && (
            <p className="text-xs text-slate-500 mt-4 font-bold">
              کد پیگیری: <span className="font-mono" dir="ltr">{error.digest}</span>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 justify-center">
          <button
            onClick={reset}
            className="px-5 py-2.5 rounded-2xl bg-indigo-900 hover:bg-indigo-950 text-white font-black text-xs shadow-md transition"
          >
            تلاش دوباره
          </button>
          <button
            onClick={() => { if (typeof window !== 'undefined') window.history.back(); }}
            className="px-5 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs transition"
          >
            بازگشت به صفحه قبل
          </button>
          <a href="/" className="px-5 py-2.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-black text-xs transition">
            صفحه اصلی
          </a>
        </div>
      </div>
    </main>
  );
}
