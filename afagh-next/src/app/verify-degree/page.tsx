import Link from 'next/link';

export const dynamic = 'force-dynamic';

/**
 * درگاه استعلام دانشنامه/گواهینامهٔ تحصیلی.
 *
 * پیش از این فقط ‎/verify-degree/[code]‎ وجود داشت؛ یعنی هر کسی که روی پیوند
 * صفحهٔ ‎/verify‎ کلیک می‌کرد (یا کد را از روی مدرک داشت و آدرس را دستی می‌زد)
 * به صفحهٔ ۴۰۴ می‌رسید. این صفحه همان درگاهِ ورودِ کد است.
 */
export default function VerifyDegreeIndexPage() {
  return (
    <main className="min-h-screen bg-slate-100 font-sans flex flex-col items-center justify-center py-12 px-4" dir="rtl">
      <div className="bg-white p-8 rounded-3xl shadow-xl max-w-md w-full border border-slate-200 text-center space-y-5">
        <div className="w-16 h-16 bg-gradient-to-tr from-indigo-950 to-indigo-800 rounded-full flex items-center justify-center mx-auto shadow-lg text-white font-black text-2xl border-2 border-amber-400">
          آ
        </div>

        <div>
          <h1 className="text-xl font-black text-slate-900">استعلام اصالت مدرک تحصیلی</h1>
          <p className="text-xs text-slate-500 mt-1 font-bold">دانشگاه غیرانتفاعی آفاق ارومیه</p>
        </div>

        <form action="/verify-degree/search" method="GET" className="space-y-3">
          <label className="block text-right">
            <span className="mb-1 block text-2xs font-bold text-slate-600">کد استعلام مدرک</span>
            <input
              type="text"
              name="code"
              placeholder="کد درج‌شده روی مدرک"
              className="w-full min-h-[44px] border border-slate-300 rounded-2xl p-3 text-center font-mono font-bold text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 lg:min-h-0"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              required
            />
          </label>
          <button
            type="submit"
            className="w-full min-h-[44px] py-3 rounded-2xl bg-indigo-900 hover:bg-indigo-950 text-white font-black text-xs shadow-md transition lg:min-h-0"
          >
            
            <span aria-hidden="true">🎓</span> استعلام دانشنامه / گواهینامهٔ موقت
          </button>
        </form>

        <div className="text-2xs text-slate-500 pt-3 border-t border-slate-100 space-y-2">
          <p className="font-bold">
            کد استعلام زیر کد QR روی دانشنامه، گواهینامهٔ موقت یا ریزنمرات رسمی چاپ شده است.
            نتیجهٔ استعلام مستقیماً از پایگاه دادهٔ رسمی دانشگاه خوانده می‌شود.
          </p>
          <div className="flex flex-wrap gap-2 justify-center pt-1">
            <Link prefetch={false} href="/verify" className="inline-flex min-h-[44px] items-center px-2 text-indigo-600 hover:underline lg:min-h-0">استعلام سایر مدارک</Link>
            <span className="text-slate-300">·</span>
            <Link prefetch={false} href="/verify-certificate" className="inline-flex min-h-[44px] items-center px-2 text-indigo-600 hover:underline lg:min-h-0">گواهینامهٔ دورهٔ آزاد</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
