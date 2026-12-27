'use client';

import { useRef, useState, type ReactNode } from 'react';
import { useSwipeToClose } from '@/components/ui/useSwipeToClose';
import SheetBottomGrip from '@/components/ui/SheetBottomGrip';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useFocusTrap } from '@/components/ui/useFocusTrap';
import ThemeToggle from '@/components/ThemeToggle';
import { logoutAction } from '@/app/login/actions';
import { PORTAL_THEME, type NavGroup, type NavItem, type PortalSurface } from '@/lib/portal-nav';

/**
 * منوی موبایلِ مشترکِ کارتابل‌های مدیر گروه / مراقب / دانش‌آموخته.
 *
 * چرا مشترک: هر سه کارتابل پیش‌تر الگوی متفاوتی داشتند — مدیر گروه نوارِ
 * قرصیِ چندردیفه در هدر، مراقب یک لینکِ تنها در هدر، و دانش‌آموخته هیچ
 * ناوبریِ موبایلی. این مؤلفه همان الگوی یکسانِ سه کارتابلِ دیگر است
 * (دکمهٔ شناورِ قرصیِ «منو» بالا-راست + شیتِ پایین با دستگیره، ردیفِ
 * عنوان/تم/خروج، ردیفِ ابزارِ سوییچرها و فهرستِ مقاصد) و رنگ/عنوانِ هر
 * کارتابل از `PORTAL_THEME` می‌آید تا سایدبارِ دسکتاپ (`PortalNav`)
 * و دادهٔ گروه‌ها دست‌نخورده بمانند.
 */

const strip = (href: string) => (href.length > 1 ? href.replace(/\/+$/, '') : href);

export default function MobilePortalNav({
  surface,
  groups,
  items,
  pinned,
  bottomTabs,
  help,
  mobileTools,
  title,
  triggerAriaLabel,
}: {
  surface: PortalSurface;
  /** گروه‌های مقاصد — همان داده‌ای که به سایدبارِ دسکتاپ (`PortalNav`) می‌رود. */
  groups?: NavGroup[];
  /** فهرستِ تختِ مقاصد (وقتی کارتابل گروه‌بندیِ نمایشی ندارد، مثل مدیر گروه). */
  items?: NavItem[];
  /** مقصدهای پرتکرارِ ردیف «پرتکرارها» بالای شیت (همان الگوی استاد/دانشجو)؛
   *  آیکون از `items`/`groups` می‌آید و موارد حل‌شده از فهرستِ زیر حذف می‌شوند. */
  pinned?: { href: string; label: string }[];
  /** تب‌های اختیاریِ نوارِ پایین — فقط کارتابل‌هایی که تبِ ثابت دارند. */
  bottomTabs?: { href: string; label: string }[];
  help?: { href: string; label: string };
  /** ابزارهای هدر که در موبایل داخل شیت می‌آیند (سوییچرِ کارتابل/گروه و…). */
  mobileTools?: ReactNode;
  title?: string;
  triggerAriaLabel: string;
}) {
  const th = PORTAL_THEME[surface];
  const pathname = strip(usePathname());
  const [open, setOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const swipe = useSwipeToClose(open, () => setOpen(false));
  /* شیتِ منو دیالوگ است: دام فوکوس + Escape + قفل اسکرول + بازگشت فوکوس
     به دکمهٔ شناور «منو» (عیناً مثل شیتِ استاد/دانشجو). */
  useFocusTrap(sheetRef, open, () => setOpen(false));

  const flatItems: NavItem[] = groups ? groups.flatMap(g => g.items) : (items ?? []);
  /* تطبیقِ مقصدِ فعال با بلندترین پیشوند — همان قانونِ `PortalNav` تا
     در شیت و سایدبار یک مقصدِ واحد روشن بماند. */
  const activeHref = flatItems
    .filter(it => {
      const href = strip(it.href);
      return it.exact ? pathname === href : pathname === href || pathname.startsWith(href + '/');
    })
    .map(it => strip(it.href))
    .sort((a, b) => b.length - a.length)[0];

  /* شیتِ «بیشتر» فقط مقاصدِ خارج از نوار پایین را نشان می‌دهد؛ مقصدهای
     ثابتِ نوار پایین (۳–۵ مورد) در خودِ نوار هستند و شیت با «بیشتر» باز
     می‌شود تا هر مقصد حداکثر دو کلیک فاصله داشته باشد (P1-1). */
  const bottomHrefSet = new Set((bottomTabs ?? []).map(t => t.href));
  /* پرتکرارها: فقط مقصدهایی که در فهرستِ همین کارتابل هست حل می‌شوند و مثل
     بقیهٔ کارتابل‌ها از فهرستِ زیر کنار گذاشته می‌شوند تا تکراری نباشند. */
  const pinnedQuick = (pinned ?? []).flatMap(p => {
    const found = flatItems.find(it => it.href === p.href);
    return found ? [{ href: p.href, label: p.label, icon: found.icon }] : [];
  });
  const pinnedHrefSet = new Set(pinnedQuick.map(p => p.href));
  const sheetGroups = groups
    ?.map(g => ({ ...g, items: g.items.filter(it => !bottomHrefSet.has(it.href) && !pinnedHrefSet.has(it.href)) }))
    .filter(g => g.items.length > 0);
  const sheetFlat = flatItems.filter(it => !bottomHrefSet.has(it.href) && !pinnedHrefSet.has(it.href));

  // نقطهٔ رنگیِ گروه به‌جای آیکون: هر گروه یک رنگ ثابت برای تشخیص سریع در فهرستِ بدون سرعنوان
  const GROUP_DOT_COLORS = ['bg-indigo-500', 'bg-emerald-500', 'bg-amber-500', 'bg-sky-500', 'bg-rose-500', 'bg-violet-500', 'bg-teal-500', 'bg-orange-500'];
  const renderItem = (n: NavItem, dotClass: string) => {
    const active = activeHref === strip(n.href);
    return (
      <Link prefetch={false}
        key={n.href}
        href={n.href}
        onClick={() => setOpen(false)}
        aria-current={active ? 'page' : undefined}
        className={`flex min-h-[44px] items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-bold transition-all ${
          active
            ? `${th.active} ring-1 ring-inset shadow-md`
            : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
        }`}
      >
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${active ? 'bg-white' : dotClass}`} />
        <span className="min-w-0 flex-1">{n.label}</span>
        {typeof n.badge === 'number' && n.badge > 0 && (
          <span
            aria-label={`${n.badge} مورد در انتظار اقدام`}
            className="shrink-0 rounded-full bg-rose-600 px-1.5 py-0.5 text-3xs font-black leading-none text-white tabular-nums"
          >
            {n.badge.toLocaleString('fa-IR')}
          </span>
        )}
      </Link>
    );
  };

  return (
    <>
      {/* دکمهٔ منوی شناور بالا-راست (موبایل/تبلت) — قرصی با متن «منو»؛
          عیناً هم‌شکل با دکمهٔ شناورِ استاد/دانشجو/مدیریت. */}
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-label={open ? 'بستن منو' : triggerAriaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`lg:hidden fixed top-3 right-3 z-[70] flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold shadow-lg transition active:scale-95 ${th.panel}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        منو
      </button>

      {bottomTabs && bottomTabs.length > 0 && (
        <nav
          className="ui-bottom-nav lg:hidden fixed inset-x-0 bottom-0 z-50 pb-[env(safe-area-inset-bottom,0px)] print:hidden"
          style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
          aria-label={th.navLabel}
        >
          <div className="max-w-md mx-auto flex items-stretch justify-around px-1 py-1.5">
            {bottomTabs.slice(0, 4).map(t => {
              const n = flatItems.find(x => x.href === t.href);
              const active = activeHref === strip(t.href);
              return (
                <Link prefetch={false}
                  key={t.href}
                  href={t.href}
                  style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition active:scale-95 ${
                    active
                      ? `${th.active} ring-1 ring-inset font-extrabold`
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  {n && <span className="text-lg leading-none" aria-hidden>{n.icon}</span>}
                  <span className="text-2xs leading-tight text-center">{t.label}</span>
                </Link>
              );
            })}
            {/* دکمهٔ «بیشتر»: پنجمین جای نوار پایین (۴ مقصد ثابت + بیشتر)؛
                شیتِ باقی مقاصد را باز می‌کند — دسترسی حداکثر دو کلیک (P1-1). */}
            <button
              type="button"
              onClick={() => setOpen(o => !o)}
              aria-haspopup="dialog"
              aria-expanded={open}
              style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
              className={`flex min-h-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition active:scale-95 ${
                open
                  ? `${th.active} ring-1 ring-inset font-extrabold`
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
      )}

      {open && (
        <div ref={sheetRef} className="lg:hidden fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={title ?? th.sheetTitle}>
          <div className="absolute inset-0 bg-slate-950/50" onClick={() => setOpen(false)} />
          <aside style={swipe.style} className="absolute top-0 inset-x-0 max-h-[82vh] overflow-y-auto rounded-b-3xl bg-white shadow-2xl flex flex-col pt-[env(safe-area-inset-top,0px)]">
            {/* دستگیرهٔ کشیدن — نشانهٔ بصریِ «شیت»؛ کشیدن به بالا شیت را می‌بندد */}
            <div {...swipe.handleProps} className="touch-none cursor-grab active:cursor-grabbing select-none py-3.5 -mt-1">
              <div aria-hidden className="mx-auto h-[5px] w-12 rounded-full bg-slate-400 dark:bg-slate-500" />
            </div>
            {/* ردیف بالا — فقط ابزارها (تم/خروج)؛ عنوان و × حذف شده‌اند چون دکمهٔ
                سه‌خطِ شناور «منو» بالای شیت می‌ماند و با لمس دوباره می‌بندد.
                سمت راست برای همان دکمه رزرو است تا هم‌پوشانی نشود. */}
            <div onTouchStart={swipe.handleProps.onTouchStart} onTouchMove={swipe.handleProps.onTouchMove} onTouchEnd={swipe.handleProps.onTouchEnd} onTouchCancel={swipe.handleProps.onTouchEnd} className="flex items-center justify-end gap-2 pl-2 pr-24 py-1.5 border-b border-slate-100 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <div className="flex items-center gap-1.5">
                  {/* تم روشن/تیره — قاب ۴۴px هم‌اندازهٔ دکمهٔ خروج؛ خودِ دکمه با
                      سلکتور فرزند کاملاً داخل قاب کشیده می‌شود. */}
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
            {/* نوار ابزار (الگوی یکسان با استاد/دانشجو): سوییچرهای هدر روی موبایل
                این‌جایند؛ زمینهٔ تیره تا رنگ‌های سفیدِ سوییچرها خوانا بماند.
                `relative` تا پنل بازشوی سوییچر نسبت به کل عرض شیت باز شود. */}
            {mobileTools && (
              <div className="relative flex flex-wrap items-center gap-1.5 bg-slate-900 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                {mobileTools}
              </div>
            )}
            {/* ردیف پرتکرارها — همان الگوی استاد/دانشجو (کاشی‌های یکسان؛ فقط رنگ فعالِ کارتابل) */}
            {pinnedQuick.length > 0 && (
            <div className="px-2 pt-2">
              <p className="px-3 pb-1.5 text-2xs font-black text-slate-400 dark:text-slate-500">پرتکرارها</p>
              <div className="grid grid-cols-5 gap-1.5">
                {pinnedQuick.map(n => {
                  const active = activeHref === strip(n.href);
                  return (
                    <Link prefetch={false}
                      key={n.href}
                      href={n.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={`flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-center transition active:scale-95 ${
                        active
                          ? `${th.panel} shadow-md`
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <span aria-hidden className="text-base leading-none">{n.icon}</span>
                      <span className="text-3xs leading-tight font-bold">{n.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
            )}
            <div className="p-2 space-y-0.5">
              {sheetGroups ? sheetGroups.map((g, gi) => (
                <div key={g.key} className="space-y-0.5">
                  {g.items.map(it => renderItem(it, GROUP_DOT_COLORS[gi % GROUP_DOT_COLORS.length]))}
                </div>
              )) : (
                <div className="space-y-0.5">{sheetFlat.map(it => renderItem(it, 'bg-slate-400'))}</div>
              )}
              {help && (
                <Link prefetch={false}
                  href={help.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-[44px] items-center justify-between px-3 py-2 rounded-lg text-[13px] font-bold text-slate-600 hover:bg-slate-100 hover:text-slate-950 transition"
                >
                  <div className="flex items-center">
                    <span>{help.label}</span>
                  </div>
                  <span className="text-3xs bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded">راهنما</span>
                </Link>
              )}
            </div>
            <SheetBottomGrip {...swipe.handleProps} />
          </aside>
        </div>
      )}
    </>
  );
}
