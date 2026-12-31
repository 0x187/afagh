import HeaderHeightSync from '@/components/HeaderHeightSync';
import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { alumniOf } from '@/lib/alumni';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getSetting } from '@/lib/settings';
import MessengerOnboardBanner from '@/components/MessengerOnboardBanner';
import PortalNav from '@/components/portal/PortalNav';
import MobilePortalNav from '@/components/portal/MobilePortalNav';
import { ALUMNI_GROUPS } from '@/lib/portal-nav';
import { logoutAction } from '../login/actions';

export const dynamic = 'force-dynamic';

// پورتال دانش‌آموختگان — ناحیهٔ ایزولهٔ چهارم سامانه
export default async function AlumniLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole(['STUDENT']);
  const [me, curUni, globalLogo] = await Promise.all([alumniOf(user.id), getCurrentUniversity().catch(() => null), getSetting('UNIVERSITY_LOGO').catch(() => '')]);
  const uniLogoUrl = curUni?.logoUrl || globalLogo || null;
  if (!me) redirect('/student');

  return (
    <div className="app-page min-h-screen bg-slate-100 flex flex-col" dir="rtl">
      <header className="bg-indigo-900 text-white shadow-md sticky top-0 z-40 print:hidden"><HeaderHeightSync />
        <div className="max-w-[var(--portal-shell-max)] mx-auto flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            {/* رزروِ جای دکمهٔ منوی شناور (MobilePortalNav: fixed top-3 right-3)
                — فقط زیرِ `lg` که آن دکمه دیده می‌شود (عیناً مثل استاد/دانشجو). */}
            <div aria-hidden className="w-20 shrink-0 lg:hidden" />
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold leading-tight">پورتال دانش‌آموختگان دانشگاه آفاق</p>
              <p className="truncate text-xs leading-tight text-indigo-200">{me.fullName} — {me.majorName ?? '—'} / {me.degreeTitle ?? '—'}</p>
            </div>
          </div>
          {/* در موبایل لینکِ پنل استاد (برای حسابِ دوقلو) و خروج داخلِ
              شیتِ منو می‌آیند؛ از `lg` همان‌ها در هدر می‌مانند. */}
          <div className="hidden flex-wrap items-center gap-2 lg:flex">
            {/* ── کاربرِ دوقلو (دانش‌آموخته + استاد، یک حساب): سوییچ بدون رمز به پنل استاد ── */}
            {user.roles.includes('PROFESSOR') && (
              <a
                href="/professor"
                className="inline-flex min-h-[44px] items-center text-xs bg-amber-400 hover:bg-amber-300 text-slate-950 border border-amber-300 px-3 py-1.5 rounded-lg font-black"
                title="این حساب هم پروندهٔ استادی دارد — بدون ورود مجدد به کارتابل استاد بروید"
              >
                <span aria-hidden>👨‍🏫</span> پنل استاد
              </a>
            )}
            <form action={logoutAction}>
              <button className="inline-flex min-h-[44px] items-center text-xs bg-indigo-950/90 hover:bg-black text-indigo-100 border border-indigo-700/60 px-3 py-1.5 rounded-lg font-medium">
                خروج از حساب
              </button>
            </form>
          </div>
          {/* نشان دانشگاه — سمت چپ هدر (بازخورد کاربر) */}
                  {uniLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={uniLogoUrl} alt="نشان دانشگاه" className="h-9 w-9 shrink-0 rounded-xl bg-white object-contain p-0.5 shadow-inner" />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-700 text-base shadow-inner" title={curUni?.title ?? 'دانشگاه'} aria-hidden>🏛️</div>
                  )}
        </div>
      </header>
      <div className="mx-auto w-full max-w-[var(--portal-shell-max)] px-4 pt-3 print:hidden">
        <MessengerOnboardBanner />
      </div>
      {/* بدنهٔ دوستونه در دسکتاپ: سایدبارِ مشترکِ پورتال‌ها + محتوا
          (نقشهٔ دسکتاپ P0-5 — پیش‌ازاین دانش‌آموخته هیچ ناوبری داخلی
          نداشت و فقط «خروج» در سربرگ بود). */}
      <div className="mx-auto flex w-full max-w-[var(--portal-shell-max)] flex-1 items-start gap-4 p-3 pb-24 sm:p-5 lg:gap-6 lg:pb-6">
        <PortalNav groups={ALUMNI_GROUPS} surface="alumni" />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-x-hidden scroll-mt-[var(--app-header-h)]">{children}</main>
      </div>
      {/* ناوبریِ موبایل: دکمهٔ شناورِ «منو» + شیت با همان گروهِ سایدبار.
          این پورتال تک‌صفحه‌ای است؛ شیت عمدتاً جایِ یکدستِ خروج/تم و —
          برای حسابِ دوقلو — لینکِ پنل استاد در موبایل است. */}
      <MobilePortalNav
        surface="alumni"
        groups={ALUMNI_GROUPS}
        title="منوی دانش‌آموخته"
        triggerAriaLabel="باز کردن منوی دانش‌آموخته"
        mobileTools={user.roles.includes('PROFESSOR') ? (
          <a
            href="/professor"
            className="inline-flex min-h-[44px] items-center text-xs bg-amber-400 hover:bg-amber-300 text-slate-950 border border-amber-300 px-3 py-1.5 rounded-lg font-black"
            title="این حساب هم پروندهٔ استادی دارد — بدون ورود مجدد به کارتابل استاد بروید"
          >
            <span aria-hidden>👨‍🏫</span> پنل استاد
          </a>
        ) : undefined}
      />
      <footer className="text-center text-2xs text-slate-400 py-4">
        ارتباط شما با دانشگاه پس از فراغت از تحصیل قطع نمی‌شود.
      </footer>
    </div>
  );
}
