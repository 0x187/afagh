'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useFocusTrap } from '@/components/ui/useFocusTrap';
import { STUDENT_GROUPS } from '@/lib/portal-nav';
import TermSwitcher from '@/components/TermSwitcher';
import PanelSwitcher from '@/components/PanelSwitcher';
import ThemeToggle from '@/components/ThemeToggle';
import NotificationBell from '@/components/notifications/NotificationBell';
import { logoutAction } from '@/app/login/actions';
import type { TermScope } from '@/lib/term-scope';
import type { SiblingAccount } from '@/lib/account-switch';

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

/** مقصد‌های نوار پایین موبایل — ۳–۵ مقصدِ پرتکرار ثابت + دکمهٔ «بیشتر»؛
 *  دکمهٔ شناور بالای راست هم همان شیت را باز می‌کند (الگوی یکسان موبایل
 *  همهٔ کارتابل‌ها). بقیهٔ مقصدها در شیتِ «بیشتر» با همان گروه‌های سایدبار
 *  دسکتاپ می‌آیند تا هر ۲۱ مقصد حداکثر با دو کلیک در دسترس باشند (P1-1). */
const BOTTOM_TAB_HREFS = ['/student', '/student/enroll', '/student/transcript', '/student/finance'];

/** برچسب نوار پایین — نام کامل خدمت (پیش‌تر فقط کلمهٔ اول بریده می‌شد:
 *  «انتخاب»، «امور»، «میز» که نامخدمت را نامفهوم می‌کرد) */
const TAB_LABELS: Record<string, string> = {
  '/student': 'داشبورد',
  '/student/enroll': 'انتخاب واحد',
  '/student/transcript': 'کارنامه',
  '/student/finance': 'امور مالی',
};

export default function StudentNav({
  isPostgraduate = true,
  terms,
  selectedId,
  roles,
  permissionCount = 0,
  siblings = [],
}: {
  isPostgraduate?: boolean;
  terms: TermScope[];
  selectedId: number | null;
  roles: string[];
  permissionCount?: number;
  siblings?: SiblingAccount[];
}) {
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
  /* P0-2 موبایل: در مسیر تلاش آزمون، قرص «منو» و نوار پایین پنهان می‌شوند.
     نوار نظارت آزمون (`ExamGuard`) پایین صفحه با `z-30` می‌آید و نوار پایین
     `z-50` روی آن می‌نشست یعنی دکمهٔ «تمام‌صفحه» در بحرانی‌ترین لحظه پوشیده
     می‌شد؛ قرص `top-3 right-3` هم روی سربرگ چسبان آزمون (عنوان/تایمر) می‌نشست.
     در جریان آزمونِ قفل‌شده ناوبری داخلی لازم نیست و خروج با back مرورگر یا
     کنترل‌های خودِ آزمون انجام می‌شود. */
  const inExamAttempt = pathname.startsWith('/student/online-exams/attempt/');
  /* شیتِ «بیشتر» گروه‌بندی‌شده (نقشهٔ موبایل P1-1): نوار پایین ۵ مقصدِ ثابت
     دارد و بقیه این‌جا با همان گروه‌های سایدبار دسکتاپ می‌آیند تا مقصد در
     حداکثر دو کلیک پیدا شود. مقصدهایی که در گروه‌ها نیستند در «سایر خدمات»
     می‌مانند تا چیزی از شیت حذف نشود. */
  const navByHref = new Map(navItems.map(n => [n.href, n] as const));
  const bottomHrefSet = new Set(BOTTOM_TAB_HREFS);
  const groupedNav = STUDENT_GROUPS
    .map(g => ({
      key: g.key,
      title: g.title,
      items: g.items
        .map(i => navByHref.get(i.href))
        .filter((n): n is (typeof NAV_ITEMS)[number] => !!n && !bottomHrefSet.has(n.href)),
    }))
    .filter(g => g.items.length > 0);
  const groupedHrefs = new Set(groupedNav.flatMap(g => g.items.map(n => n.href)));
  const leftoverNav = navItems.filter(n => !groupedHrefs.has(n.href) && !bottomHrefSet.has(n.href));

  const renderSheetItem = (n: (typeof NAV_ITEMS)[number]) => {
    const active = isActive(n);
    return (
      <Link prefetch={false}
        key={n.href}
        href={n.href}
        onClick={() => setOpen(false)}
        className={`flex min-h-[44px] items-center justify-between px-3 py-3 rounded-xl font-bold transition-all ${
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

      {/* P0-2 موبایل: در مسیر تلاش آزمون قرص «منو» و نوار پایین پنهان می‌شوند
          تا نوار نظارت آزمون زیر آن‌ها نرود و قرص روی سربرگ آزمون ننشیند. */}
      {!inExamAttempt && (
      <>
      {/* دکمهٔ منوی شناور بالا-راست — الگوی یکسان موبایل هر سه کارتابل
          (استاد/مدیریت همین را دارند؛ دانشجو پیش‌تر «منو» را در نوار پایین
          داشت و این‌جا یکی شد تا جای دکمه ثابت باشد). */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="باز کردن منوی دانشجو"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="lg:hidden fixed top-3 right-3 z-40 flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white shadow-lg transition hover:bg-emerald-600 active:scale-95"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        منو
      </button>

      <nav
        className="ui-bottom-nav lg:hidden fixed inset-x-0 bottom-0 z-50 pb-[env(safe-area-inset-bottom,0px)] print:hidden"
        style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
        aria-label="ناوبری اصلی دانشجو"
      >
        <div className="max-w-md mx-auto flex items-stretch justify-around px-1 py-1.5">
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
                className={`flex min-h-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition active:scale-95 ${
                  active
                    ? 'bg-emerald-50 text-emerald-800 font-extrabold border border-emerald-200/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 active:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <span className="text-lg leading-none" aria-hidden>{n.icon}</span>
                <span className="text-2xs leading-tight text-center">
                  {TAB_LABELS[n.href] ?? n.label}
                </span>
              </Link>
            );
          })}
          {/* دکمهٔ «بیشتر»: پنجمین جای نوار پایین (۴ مقصد ثابت + بیشتر)؛
              شیتِ باقی مقصدها را باز می‌کند — دسترسی حداکثر دو کلیک (P1-1). */}
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={open}
            style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
            className={`flex min-h-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition active:scale-95 ${
              open
                ? 'bg-emerald-50 text-emerald-800 font-extrabold border border-emerald-200/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 active:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
              <circle cx="5" cy="12" r="1.7" />
              <circle cx="12" cy="12" r="1.7" />
              <circle cx="19" cy="12" r="1.7" />
            </svg>
            <span className="text-2xs leading-tight text-center">بیشتر</span>
          </button>
        </div>
      </nav>
      </>
      )}

      {open && (
        <div ref={sheetRef} className="lg:hidden fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="منوی دانشجو">
          <div className="absolute inset-0 bg-slate-950/50" onClick={() => setOpen(false)} />
          <aside className="absolute bottom-0 inset-x-0 max-h-[82vh] overflow-y-auto rounded-t-3xl bg-white shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom,0px)]">
            <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <div className="flex items-center gap-2">
                <p className="font-extrabold text-slate-900 dark:text-white">منوی دانشجو</p>
                <div className="flex items-center gap-1.5">
                  {/* P0-4 موبایل: ورودی مرکز اعلان در شیت (پیش‌تر فقط زیر lg) */}
                  <NotificationBell variant="panel" />
                  <div className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 bg-slate-100 transition-colors hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 [&>button]:h-11 [&>button]:w-11 [&>button]:rounded-xl [&>button]:border-0 [&>button]:bg-transparent">
                    <ThemeToggle />
                  </div>
                  <form action={logoutAction}>
                    <button
                      type="submit"
                      aria-label="خروج از سامانه"
                      title="خروج از سامانه"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600 transition hover:bg-rose-100 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-950"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden focusable="false">
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                        <polyline points="16 17 21 12 16 7" />
                        <line x1="21" y1="12" x2="9" y2="12" />
                      </svg>
                    </button>
                  </form>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="بستن منو"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                ×
              </button>
            </div>
            {/* نوار ابزار (الگوی یکسان با استاد): نیمسال و کارتابل در یک ردیف
                تیره — روی موبایل سوییچرها در هدر پنهان‌اند و این‌جایند.
                `relative` تا پنل بازشوی هر سوییچر نسبت به کل عرض شیت باز شود. */}
            <div className="relative flex items-center gap-1.5 bg-slate-900 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <TermSwitcher terms={terms} selectedId={selectedId} />
              </div>
              <PanelSwitcher
                roles={roles}
                current="student"
                permissionCount={permissionCount}
                siblings={siblings}
              />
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
                className="flex min-h-[44px] items-center justify-between px-3 py-3 rounded-xl text-sm font-bold text-slate-600 hover:text-emerald-800 hover:bg-emerald-50 transition"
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
