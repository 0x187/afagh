'use client';

import { useRef, useState, type ReactNode } from 'react';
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
  const sheetGroups = groups
    ?.map(g => ({ ...g, items: g.items.filter(it => !bottomHrefSet.has(it.href)) }))
    .filter(g => g.items.length > 0);
  const sheetFlat = flatItems.filter(it => !bottomHrefSet.has(it.href));

  const renderItem = (n: NavItem) => {
    const active = activeHref === strip(n.href);
    return (
      <Link prefetch={false}
        key={n.href}
        href={n.href}
        onClick={() => setOpen(false)}
        aria-current={active ? 'page' : undefined}
        className={`flex min-h-[44px] items-center gap-2.5 px-3 py-3 rounded-xl font-bold transition-all ${
          active
            ? `${th.active} ring-1 ring-inset shadow-md`
            : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
        }`}
      >
        <span aria-hidden className="text-base">{n.icon}</span>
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
        onClick={() => setOpen(true)}
        aria-label={triggerAriaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`lg:hidden fixed top-3 right-3 z-40 flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold shadow-lg transition active:scale-95 ${th.panel}`}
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
              onClick={() => setOpen(true)}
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
          <aside className="absolute bottom-0 inset-x-0 max-h-[82vh] overflow-y-auto rounded-t-3xl bg-white shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom,0px)]">
            {/* دستگیرهٔ کشیدن — نشانهٔ بصریِ «شیت» */}
            <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
            {/* ردیف بالا — عنوان «منوی …» + تم و خروج + بستن (ساختار یکسانِ شیت استاد/دانشجو) */}
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <div className="flex items-center gap-2">
                <p className="font-extrabold text-slate-900 dark:text-white">{title ?? th.sheetTitle}</p>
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
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="بستن منو"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                ×
              </button>
            </div>
            {/* نوار ابزار (الگوی یکسان با استاد/دانشجو): سوییچرهای هدر روی موبایل
                این‌جایند؛ زمینهٔ تیره تا رنگ‌های سفیدِ سوییچرها خوانا بماند.
                `relative` تا پنل بازشوی سوییچر نسبت به کل عرض شیت باز شود. */}
            {mobileTools && (
              <div className="relative flex flex-wrap items-center gap-1.5 bg-slate-900 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                {mobileTools}
              </div>
            )}
            <div className="p-2 space-y-1">
              {sheetGroups ? sheetGroups.map(g => (
                <div key={g.key}>
                  <p className="px-3 pt-3 pb-1 text-2xs font-black text-slate-400 dark:text-slate-500">{g.title}</p>
                  <div className="space-y-1">{g.items.map(renderItem)}</div>
                </div>
              )) : (
                <div className="space-y-1">{sheetFlat.map(renderItem)}</div>
              )}
              {help && (
                <Link prefetch={false}
                  href={help.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-[44px] items-center justify-between px-3 py-3 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 hover:text-slate-950 transition"
                >
                  <div className="flex items-center gap-2.5">
                    <span aria-hidden>📖</span>
                    <span>{help.label}</span>
                  </div>
                  <span className="text-3xs bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded">راهنما</span>
                </Link>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
