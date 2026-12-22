'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import TermSwitcher from '@/components/TermSwitcher';
import PanelSwitcher from '@/components/PanelSwitcher';
import ThemeToggle from '@/components/ThemeToggle';
import NotificationBell from '@/components/notifications/NotificationBell';
import { logoutAction } from '@/app/login/actions';
import type { TermScope } from '@/lib/term-scope';
import type { SiblingAccount } from '@/lib/account-switch';
import { useFocusTrap } from '@/components/ui/useFocusTrap';
import { PROFESSOR_GROUPS, type NavItem } from '@/lib/portal-nav';

/**
 * منوی موبایل کارتابل استاد — ۵ مقصد پرتکرار در نوار پایین + دکمهٔ «منو» که
 * بقیهٔ مقاصد را در یک bottom sheet باز می‌کند (هم‌راستا با StudentNav).
 *
 * چرا: پیش‌تر MobileTabBar فقط ۴ تب داشت و راهی به قرارداد/اسناد/عملکرد و… در
 * موبایل نبود. این الگو (Material 3 + توصیهٔ NN/g) هم دسترسی شستی می‌دهد و هم
 * همهٔ مقاصد را بدون شلوغی نوار پایین در دسترس نگه می‌دارد.
 *
 * بازخورد موبایل (۱۴۰۵/۰۹): دکمهٔ ☰ از نوار پایین به بالا-راستِ صفحه منتقل
 * شد (شناور) و ابزارهای سربرگ — نیمسال، کارتابل/نقش، تم و خروج — به همین
 * شیت آمدند تا سربرگ موبایل فقط هویت کاربر را نشان دهد و شلوغ نباشد.
 * (در دسکتاپ `lg+` همان ابزارها سر جای خود در سربرگ می‌مانند.)
 */

export const PROFESSOR_NAV = [
  { href: '/professor', label: 'داشبورد', icon: '📊', exact: true },
  { href: '/professor/schedule', label: 'برنامهٔ هفتگی تدریس', icon: '🗓️', exact: false },
  { href: '/professor/attendance', label: 'ثبت حضور و غیاب', icon: '📋', exact: false },
  { href: '/professor/grades', label: 'بارم‌بندی و ثبت نمرات', icon: '📝', exact: false },
  { href: '/professor/finance-documents', label: 'قرارداد، مالی و اسناد', icon: '📑', exact: false },
  { href: '/professor/availability', label: 'اعلام ساعات حضور ترم', icon: '⏰', exact: false },
  { href: '/professor/performance-evaluation', label: 'عملکرد و ارزشیابی', icon: '📊', exact: false },
  { href: '/professor/thesis', label: 'پایان‌نامه‌های من', icon: '🔬', exact: false },
  { href: '/professor/thesis-research-areas', label: 'حوزه‌های پژوهشی من', icon: '🧭', exact: false },
  { href: '/professor/thesis-requests', label: 'درخواست‌های راهنمایی', icon: '📥', exact: false },
  { href: '/professor/broadcast', label: 'پیام به کلاس', icon: '📣', exact: false },
  { href: '/professor/messages', label: 'صندوق پیام‌ها', icon: '✉️', exact: false },
  { href: '/professor/virtual-classes', label: 'کلاس آنلاین', icon: '📡', exact: false },
];

const BOTTOM_TABS: { href: string; label: string }[] = [
  { href: '/professor', label: 'داشبورد' },
  { href: '/professor/schedule', label: 'برنامه' },
  { href: '/professor/attendance', label: 'حضور' },
  { href: '/professor/grades', label: 'نمرات' },
];

export default function ProfessorNav({
  terms,
  selectedId,
  roles,
  permissionCount = 0,
  groupTitle,
  siblings = [],
}: {
  terms: TermScope[];
  selectedId: number | null;
  roles: string[];
  permissionCount?: number;
  groupTitle?: string;
  siblings?: SiblingAccount[];
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  /* شیتِ منو دیالوگ است: دام فوکوس + Escape + قفل اسکرول + بازگشت فوکوس
     به دکمهٔ شناور «منو» (P0-3). */
  useFocusTrap(sheetRef, open, () => setOpen(false));
  const isActive = (n: { href: string; exact?: boolean }) =>
    // guard «/» مثل AdminNav: وگرنه `/professor/thesis-research-areas` و
    // `/professor/thesis-requests` هر دو «پایان‌نامه‌های من» را هم روشن می‌کردند.
    n.exact
      ? pathname === n.href
      : pathname === n.href || pathname.startsWith(n.href + '/');

  /* شیتِ «بیشتر» گروه‌بندی‌شده (نقشهٔ موبایل P1-1): نوار پایین ۴ مقصدِ ثابت
     + «بیشتر» دارد و بقیه با همان گروه‌های سایدبار دسکتاپ می‌آیند (از جمله
     آزمون آنلاین و اعتراض/بازبینی که پیش‌تر فقط در دسکتاپ بودند؛ گاردِ نقشِ
     صفحهٔ مقصد سر جایش است). مقصدهای ثابتِ نوار پایین از شیت حذف می‌شوند
     تا شیت فقط «سایر مقاصد» باشد و هر مقصد حداکثر دو کلیک فاصله داشته باشد. */
  const bottomHrefSet = new Set(BOTTOM_TABS.map(t => t.href));
  const sheetGroups = PROFESSOR_GROUPS
    .map(g => ({ ...g, items: g.items.filter(it => !bottomHrefSet.has(it.href)) }))
    .filter(g => g.items.length > 0);

  const renderSheetItem = (n: NavItem) => {
    const active = isActive(n);
    return (
      <Link prefetch={false}
        key={n.href}
        href={n.href}
        onClick={() => setOpen(false)}
        className={`flex min-h-[44px] items-center gap-2.5 px-3 py-3 rounded-xl font-bold transition-all ${
          active
            ? 'bg-indigo-700 text-white shadow-md'
            : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
        }`}
      >
        <span aria-hidden className="text-base">{n.icon}</span>
        <span>{n.label}</span>
      </Link>
    );
  };

  return (
    <>
      {/* دکمهٔ منوی شناور بالا-راست (موبایل/تبلت) — الگوی یکسان هر سه کارتابل
          (قرصی با متن «منو» مثل مدیریت/دانشجو؛ جایگزین دکمهٔ ☰ نوار پایین) */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="باز کردن منوی استاد"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="lg:hidden fixed top-3 right-3 z-40 flex min-h-[44px] items-center gap-1.5 rounded-xl bg-indigo-700 px-3 py-2 text-xs font-bold text-white shadow-lg transition hover:bg-indigo-600 active:scale-95"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        منو
      </button>

      <nav
        className="ui-bottom-nav lg:hidden fixed inset-x-0 bottom-0 z-50 pb-[env(safe-area-inset-bottom,0px)] print:hidden"
        style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
        aria-label="ناوبری اصلی استاد"
      >
        <div className="max-w-md mx-auto flex items-stretch justify-around px-1 py-1.5">
          {BOTTOM_TABS.map(t => {
            const n = PROFESSOR_NAV.find(x => x.href === t.href)!;
            const active = isActive(n);
            return (
              <Link prefetch={false}
                key={t.href}
                href={t.href}
                style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition active:scale-95 ${
                  active
                    ? 'bg-indigo-50 font-extrabold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <span className="text-lg leading-none" aria-hidden>{n.icon}</span>
                <span className="text-2xs leading-tight text-center">{t.label}</span>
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
                ? 'bg-indigo-50 font-extrabold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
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

      {open && (
        <div ref={sheetRef} className="lg:hidden fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="منوی استاد">
          <div className="absolute inset-0 bg-slate-950/50" onClick={() => setOpen(false)} />
          <aside className="absolute bottom-0 inset-x-0 max-h-[82vh] overflow-y-auto rounded-t-3xl bg-white shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom,0px)]">
            {/* دستگیرهٔ کشیدن — نشانهٔ بصریِ «شیت» و کمک به درکِ بستن */}
            <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
            {/* ردیف بالا — ساختار یکسان با شیت دانشجو: عنوان «منوی استاد» +
                دکمه‌های تم و خروج در یک سمت و × بستن در سمت دیگر. */}
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <div className="flex items-center gap-2">
                <p className="font-extrabold text-slate-900 dark:text-white">منوی استاد</p>
                <div className="flex items-center gap-1.5">
                {/* P0-4 موبایل: ورودی مرکز اعلان در شیت استاد (پیش‌تر فقط زیر lg) */}
                <NotificationBell variant="panel" />
                {/* تم روشن/تیره — قاب ۴۴px هم‌اندازهٔ دکمهٔ خروج؛ خودِ دکمهٔ ThemeToggle
                    با سلکتور فرزند کاملاً داخل قاب کشیده می‌شود تا کل ۴۴px هدف لمسی باشد. */}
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
            {/* نوار ابزار: نیمسال و کارتابل‌ها کنار هم در یک ردیف (بازخورد موبایل:
                کادر نیمسال کوچک‌تر شد تا سوییچر کارتابل هم کنارش جا شود).
                زمینهٔ تیره همانند سربرگ دسکتاپ است تا رنگ‌های سفیدِ این دو
                سوییچر روی شیت سفید خوانا بمانند. خودِ این ردیف `relative` است تا
                پنل بازشوی هر دو سوییچر در موبایل نسبت به کل عرض شیت باز شود. */}
            <div className="relative flex items-center gap-1.5 bg-slate-900 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
              {/* بدون flex-1: کادر نیمسال به اندازهٔ محتوای خود می‌ماند (و با max-w-16
                  عنوان بلند را کوتاه می‌کند) تا دکمهٔ کارتابل دقیقاً کنارش بنشیند، نه
                  ته ردیف. */}
              <div className="min-w-0">
                <TermSwitcher terms={terms} selectedId={selectedId} />
              </div>
              <PanelSwitcher
                roles={roles}
                current="professor"
                permissionCount={permissionCount}
                groupTitle={groupTitle}
                siblings={siblings}
              />
            </div>
            <div className="p-2 space-y-1">
              {sheetGroups.map(g => (
                <div key={g.key}>
                  <p className="px-3 pt-3 pb-1 text-2xs font-black text-slate-400 dark:text-slate-500">{g.title}</p>
                  <div className="space-y-1">{g.items.map(renderSheetItem)}</div>
                </div>
              ))}
              <Link prefetch={false}
                href="/help/professor"
                onClick={() => setOpen(false)}
                className="flex min-h-[44px] items-center justify-between px-3 py-3 rounded-xl text-sm font-bold text-slate-600 hover:text-indigo-800 hover:bg-indigo-50 transition"
              >
                <div className="flex items-center gap-2.5">
                  <span aria-hidden>📖</span>
                  <span>راهنمای استاد</span>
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
