'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useFocusTrap } from '@/components/ui/useFocusTrap';
import { STUDENT_GROUPS } from '@/lib/portal-nav';

export const NAV_ITEMS = [
  { href: '/student', label: 'داشبورد هوشمند', icon: '📊', exact: true },
  { href: '/student/enroll', label: 'انتخاب واحد دروس ارائه‌شده', icon: '🛒', exact: true, badge: 'Redis' },
  { href: '/student/enroll-confirm', label: 'تأییدیهٔ انتخاب واحد', icon: '🧾', exact: false },
  { href: '/student/exam-card', label: 'کارت آزمون و صندلی', icon: '📇', exact: false },
  { href: '/student/online-exams', label: 'آزمون آنلاین', icon: '🧪', exact: false },
  { href: '/student/transcript', label: 'کارنامه کامل', icon: '📜', exact: true },
  { href: '/student/transcript/term', label: 'کارنامه نیمسال', icon: '🧾', exact: false },
  { href: '/student/finance', label: 'امور مالی و شهریه', icon: '💳', exact: false },
  { href: '/student/virtual-classes', label: 'کلاس آنلاین و LMS', icon: '💻', exact: false, badge: 'BBB' },
  { href: '/student/schedule', label: 'برنامه هفتگی و آزمون', icon: '📅', exact: false },
  { href: '/student/chart', label: 'چارت مصوب سرفصل', icon: '🗺️', exact: false },
  { href: '/student/messages', label: 'پیام‌های من', icon: '✉️', exact: false },
  { href: '/student/requests', label: 'میز خدمات و کمیسیون', icon: '📋', exact: false },
  { href: '/student/polls', label: 'نظرسنجی و انتخابات', icon: '🗳️', exact: false },
  { href: '/student/rank', label: 'رتبه و مقایسهٔ معدل', icon: '🏆', exact: false },
  { href: '/student/welfare', label: 'خدمات رفاهی', icon: '🤝', exact: false },
  { href: '/student/access', label: 'دسترسی‌ها و قواعد من', icon: '🔐', exact: false },
  { href: '/student/documents', label: 'مدارک و بایگانی', icon: '📁', exact: false },
  { href: '/student/graduation', label: 'فارغ‌التحصیلی من', icon: '🎓', exact: false },
  { href: '/student/thesis-supervisor', label: 'انتخاب استاد راهنما', icon: '📋', exact: false },
  { href: '/student/thesis-proposal', label: 'پایان‌نامه و پروپوزال من', icon: '🔬', exact: false },
];

/** مقصد‌های نوار پایین موبایل — حداکثر ۵ مقصد پرتکرار + دکمهٔ منو.
 *  «کارت آزمون» از منوی کامل قابل دسترس است؛ جایش دسترسی سریع
 *  «میز خدمات و کمیسیون» آمده چون درخواست‌ها پرتکرارترند. */
const BOTTOM_TAB_HREFS = ['/student', '/student/enroll', '/student/requests', '/student/transcript', '/student/finance'];

/** برچسب نوار پایین — نام کامل خدمت (پیش‌تر فقط کلمهٔ اول بریده می‌شد:
 *  «انتخاب»، «امور»، «میز» که نامخدمت را نامفهوم می‌کرد) */
const TAB_LABELS: Record<string, string> = {
  '/student': 'داشبورد',
  '/student/enroll': 'انتخاب واحد',
  '/student/requests': 'میز خدمات',
  '/student/transcript': 'کارنامه',
  '/student/finance': 'امور مالی',
};

export default function StudentNav({ isPostgraduate = true }: { isPostgraduate?: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  /* شیتِ منو دیالوگ است: دام فوکوس + Escape + قفل اسکرول + بازگشت فوکوس
     به دکمهٔ «منو» (P0-3). */
  useFocusTrap(sheetRef, open, () => setOpen(false));
  // مقصد‌های پایان‌نامه فقط برای مقاطع تحصیلات تکمیلی (ارشد/دکتری)
  const navItems = isPostgraduate
    ? NAV_ITEMS
    : NAV_ITEMS.filter(n => n.href !== '/student/thesis-proposal' && n.href !== '/student/thesis-supervisor');
  const isActive = (n: { href: string; exact?: boolean }) =>
    // guard «/» مثل AdminNav تا پیشوند مشترک دو مقصد، هر دو را فعال نکند
    n.exact
      ? pathname === n.href
      : pathname === n.href || pathname.startsWith(n.href + '/');
  /* شیتِ «بیشتر» گروه‌بندی‌شده (نقشهٔ موبایل P1-1): نوار پایین ۵ مقصدِ ثابت
     دارد و بقیه این‌جا با همان گروه‌های سایدبار دسکتاپ می‌آیند تا مقصد در
     حداکثر دو کلیک پیدا شود. مقصدهایی که در گروه‌ها نیستند در «سایر خدمات»
     می‌مانند تا چیزی از شیت حذف نشود. */
  const navByHref = new Map(navItems.map(n => [n.href, n] as const));
  const groupedNav = STUDENT_GROUPS
    .map(g => ({
      key: g.key,
      title: g.title,
      items: g.items
        .map(i => navByHref.get(i.href))
        .filter((n): n is (typeof NAV_ITEMS)[number] => !!n),
    }))
    .filter(g => g.items.length > 0);
  const groupedHrefs = new Set(groupedNav.flatMap(g => g.items.map(n => n.href)));
  const leftoverNav = navItems.filter(n => !groupedHrefs.has(n.href));

  const renderSheetItem = (n: (typeof NAV_ITEMS)[number]) => {
    const active = isActive(n);
    return (
      <Link prefetch={false}
        key={n.href}
        href={n.href}
        onClick={() => setOpen(false)}
        className={`flex min-h-[44px] items-center justify-between px-3 py-2.5 rounded-xl font-bold transition-all ${
          active
            ? 'bg-emerald-700 text-white shadow-md'
            : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="text-base">{n.icon}</span>
          <span>{n.label}</span>
        </div>
        {n.badge && (
          <span
            className={`shrink-0 text-2xs px-1.5 py-0.5 rounded font-mono font-black ${
              active ? 'bg-emerald-900 text-emerald-100' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {n.badge}
          </span>
        )}
      </Link>
    );
  };

  return (
    <>
      {/* ⚡ نوار پایین بدون backdrop-blur (بلور روی المان fixed = عامل اصلی تأخیر
          لمسی در موبایل) + touch-action:manipulation برای پاسخ فوری تب‌ها */}
      <nav
        className="ui-bottom-nav lg:hidden fixed inset-x-0 bottom-0 z-50 pb-[env(safe-area-inset-bottom,0px)] print:hidden"
        style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
        aria-label="ناوبری اصلی دانشجو"
      >
        <div className="max-w-md mx-auto flex items-center justify-around py-1.5 px-1">
          {BOTTOM_TAB_HREFS.map(href => NAV_ITEMS.find(n => n.href === href))
            .filter((n): n is (typeof NAV_ITEMS)[number] => !!n)
            .map(n => {
            const active = isActive(n);
            return (
              <Link prefetch={false}
                key={n.href}
                href={n.href}
                style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[2.75rem] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 transition-all active:scale-95 ${
                  active
                    ? 'bg-emerald-50 text-emerald-800 font-extrabold border border-emerald-200/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 active:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <span aria-hidden className="text-base">{n.icon}</span>
                <span className="text-3xs leading-tight line-clamp-2 text-center min-h-[24px] flex items-center">
                  {TAB_LABELS[n.href] ?? n.label}
                </span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="باز کردن منوی کامل"
            className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-all"
          >
            <span aria-hidden className="text-base leading-none">☰</span>
            <span className="text-3xs leading-tight">منو</span>
          </button>
        </div>
      </nav>

      {open && (
        <div ref={sheetRef} className="lg:hidden fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="منوی دانشجو">
          <div className="absolute inset-0 bg-slate-950/50" onClick={() => setOpen(false)} />
          <aside className="absolute bottom-0 inset-x-0 max-h-[82vh] overflow-y-auto rounded-t-3xl bg-white shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom,0px)]">
            <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
            <div className="flex items-center justify-between p-4 border-b border-slate-100 sticky top-0 bg-white">
              <p className="font-extrabold text-slate-900">منوی دانشجو</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="بستن منو"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100"
              >
                ×
              </button>
            </div>
            <div className="p-2 space-y-1">
              {groupedNav.map(g => (
                <div key={g.key}>
                  <p className="px-3 pt-3 pb-1 text-2xs font-black text-slate-400">{g.title}</p>
                  <div className="space-y-1">{g.items.map(renderSheetItem)}</div>
                </div>
              ))}
              {leftoverNav.length > 0 && (
                <div>
                  <p className="px-3 pt-3 pb-1 text-2xs font-black text-slate-400">سایر خدمات</p>
                  <div className="space-y-1">{leftoverNav.map(renderSheetItem)}</div>
                </div>
              )}
              <Link prefetch={false}
                href="/help/student"
                onClick={() => setOpen(false)}
                className="flex min-h-[44px] items-center justify-between px-3 py-2.5 rounded-xl text-sm font-bold text-slate-600 hover:text-emerald-800 hover:bg-emerald-50 transition"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden>📖</span>
                  <span>راهنمای دانشجو</span>
                </div>
                <span className="text-3xs bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded">راهنما</span>
              </Link>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
