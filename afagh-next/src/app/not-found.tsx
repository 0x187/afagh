import Link from 'next/link';

/**
 * صفحهٔ یافت‌نشدن (404).
 */
export default function NotFound() {
  return (
    <main className="min-h-screen bg-slate-100 flex items-center justify-center p-4" dir="rtl">
      <div className="bg-white rounded-3xl shadow-xl max-w-lg w-full p-8 text-center space-y-5 border border-slate-200">
        <div className="text-5xl" aria-hidden="true">؟</div>
        <div>
          <h1 className="text-2xl font-black text-slate-900">این صفحه پیدا نشد</h1>
          <p className="text-sm text-slate-600 mt-3 font-bold leading-7">
            ممکن است نشانی را اشتباه وارد کرده باشید یا این صفحه جابه‌جا شده باشد.
          </p>
          <p className="text-xs text-slate-500 mt-2 leading-6">
            اگر از یک لینک قدیمی آمده‌اید، از منوی اصلی وارد بخش موردنظر شوید.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 justify-center">
          <Link prefetch={false} href="/" className="px-5 py-2.5 rounded-2xl bg-indigo-900 hover:bg-indigo-950 text-white font-black text-xs shadow-md transition">
            صفحه اصلی
          </Link>
          <Link prefetch={false} href="/login" className="px-5 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs transition">
            ورود به سامانه
          </Link>
        </div>
      </div>
    </main>
  );
}
