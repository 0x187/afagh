'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSwipeToClose } from '@/components/ui/useSwipeToClose';
import SheetBottomGrip from '@/components/ui/SheetBottomGrip';
import { groupedModules, navModules } from '@/lib/admin-modules';
import { normalizeFa, faIncludes } from '@/lib/persian-search';
import type { UniTheme } from '@/lib/university-theme';
import Icon from '@/components/ui/Icon';
import ThemeToggle from '@/components/ThemeToggle';
import { logoutAction } from '@/app/login/actions';
import { useFocusTrap } from '@/components/ui/useFocusTrap';

/**
 * منوی کارتابل مدیریت — دکمهٔ ثابت بالا-راست + شیت بالای صفحه در موبایل
 * (الگوی یکسان با استاد/دانشجو) و سایدبار دائمی در دسکتاپ؛ با جست‌وجو.
 *
 * بازطراحیِ بصری (بدونِ تغییرِ داده، نقش یا مسیر):
 * • شمارندهٔ «تعدادِ ماژولِ هر دسته» از کنارِ برچسب‌ها حذف شد؛ عددِ تزئینی
 * بود و اسکنِ فهرست را کند می‌کرد. شمارش فقط در کارت‌های دسته در داشبورد
 * می‌ماند. هیچ نشانهٔ «کارِ باقی‌مانده» در این فهرست وجود ندارد.
 * • سطحِ روشن (هم‌خانوادهٔ کارت‌های سفیدِ بدنه) + نوارِ رنگیِ برند در هدر از
 * همان توکنِ `navPanel`؛ ردیف‌ها یک کاشیِ ۲۴px برای آیکون دارند تا چشم روی
 * یک محورِ عمودی بماند و اسکن سریع‌تر شود.
 * • جست‌وجو در بالای پنل می‌ماند (sticky) و نتیجه‌ها تخت هستند؛ نامِ دسته
 * زیرِ هر نتیجه به‌عنوان زیرنویس می‌آید، نه سرستون.
 */

/* ── کلاس‌های پایهٔ ردیف‌ها ───────────────────────────────────────────────
 ارتفاعِ کف ۳۶px (`min-h-9`) برای هدفِ لمس، ولی padding عمودی کم تا ردیف‌های
 بیشتری در همان ارتفاعِ دید جا شوند. گذار `ui-t` است (۱۴۰ms روی رنگ/سایه)،
 نه `transition-all`؛ هیچ انیمیشنی روی عرض/ارتفاع نیست. */
const ITEM =
 'group relative flex min-h-[44px] items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] leading-5 ui-t ' +
 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70 ' +
 'focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900';
const ITEM_IDLE =
 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/70 dark:hover:text-white';
const ITEM_ACTIVE =
 'bg-indigo-50 font-extrabold text-indigo-800 ring-1 ring-inset ring-indigo-200 ' +
 'dark:bg-indigo-950/60 dark:text-indigo-100 dark:ring-indigo-800/70';
const TILE = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-md ring-1 ring-inset';
const TILE_IDLE = 'bg-slate-100 text-slate-500 ring-slate-200/80 group-hover:bg-white dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700 dark:group-hover:bg-slate-700/70';
const TILE_ACTIVE = 'bg-white text-indigo-700 ring-indigo-200 dark:bg-indigo-900/60 dark:text-indigo-200 dark:ring-indigo-700/70';
/** مقصدهای پرتکرار شیت موبایل مدیریت — همان الگوی استاد/دانشجو (`PINNED_QUICK`):
 * روزانه/مهلت‌دار (پروندهٔ دانشجو و میز مالی روزانه‌اند؛ آزمون آنلاین و
 * اعتراض مهلت دارند). فقط ماژول‌هایی که کاربر مجوزشان را دارد حل و نشان
 * داده می‌شوند؛ آیکون از رجیستری ماژول‌ها می‌آید تا با سایدبار یکی بماند. */
const PINNED_QUICK: { href: string; label: string }[] = [
 { href: '/admin/students', label: 'دانشجویان' },
 { href: '/admin/online-exams', label: 'آزمون آنلاین' },
 { href: '/admin/exam-reviews', label: 'اعتراض و بازبینی' },
 { href: '/admin/finance/desk', label: 'میز مالی' },
 { href: '/admin/messages', label: 'پیام‌ها' },
];
/* سرستونِ کوچکِ کم‌رنگ با خطِ جداکنندهٔ نازک — ۸px فاصله در بالا و پایین. */
const SECTION =
 'mb-2 mt-2 border-t border-slate-200/80 pt-2 text-3xs font-black text-slate-500 dark:border-slate-700/70 dark:text-slate-400';

/** نوارِ لهجهٔ ۳px در لبهٔ inline-start ردیفِ فعال. */
function AccentBar() {
 return (
 <span
 aria-hidden
 className="pointer-events-none absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-indigo-600 dark:bg-indigo-400"
 />
 );
}

export default function AdminNav({ roles, permissions, theme, mobileTools, navLabel = 'منوی مدیریت' }: { roles: string[]; permissions?: string[]; theme?: UniTheme; mobileTools?: ReactNode; navLabel?: string }) {
 const th: UniTheme = theme ?? {
 header: 'bg-indigo-950', badge: 'bg-indigo-900/90 hover:bg-indigo-900 border-indigo-600/60',
 ring: 'border-indigo-700/60', soft: 'bg-indigo-900/80 text-indigo-200',
 navPanel: 'bg-indigo-600 text-white border-indigo-500 dark:bg-indigo-950 dark:border-indigo-700/50', navBorder: 'border-indigo-200',
 navHover: 'hover:bg-indigo-500 dark:hover:bg-indigo-900/70', navActive: 'bg-indigo-700 font-bold',
 navMuted: 'text-indigo-200 dark:text-indigo-400',
 navInput: 'bg-white border-indigo-200 dark:bg-indigo-900/70 dark:border-indigo-700/60 placeholder:text-indigo-400 focus:border-indigo-500 dark:focus:border-indigo-400',
 };
 const pathname = usePathname();
 const [open, setOpen] = useState(false);
 const swipe = useSwipeToClose(open, () => setOpen(false));
 const [q, setQ] = useState('');
 const panelRef = useRef<HTMLDivElement>(null);
 const searchInputRef = useRef<HTMLInputElement>(null);

 // با عوض‌شدن مسیر، کشو بسته شود
 useEffect(() => { setOpen(false); }, [pathname]);
 /* کشوی موبایل (`role="dialog"`): دام فوکوس + Escape + قفل اسکرول +
    بازگردانی فوکوس به دکمهٔ «منو» هنگام بسته‌شدن (P0-3). در دسکتاپ
    `open` همیشه false است و پنل سایدبارِ دائمی است، پس دام فعال نمی‌شود.
    فوکوس اولیه روی جست‌وجوی بخش است (همان `autoFocus` پیشین). */
 useFocusTrap(panelRef, open, () => setOpen(false), 'input');

 /* میانبرِ فوکوسِ جست‌وجوی بخش: `/` یا Ctrl+K / Cmd+K از هر جای صفحه
    (به‌جز داخل ورودی/متن متمم/انتخاب) فوکوس را به ورودیِ جست‌وجو می‌برد.
    در دسکتاپ (`lg+`) سایدبار همیشه پیداست، پس این میانبر مستقل از وضعیتِ
    کشوی موبایل (`open`) کار می‌کند؛ وقتی کشو باز است و دامِ فوکوس فعال،
    ورودی داخلِ همان دام است و تعارضی نیست. کلیدهای Alt/AltGr (که در بعضی
    چیدمان‌ها `Ctrl+Alt` می‌سازند) و حالتِ ترکیبِ IME نادیده گرفته
    می‌شوند تا حرفِ عادیِ کاربر خورده نشود. */
 useEffect(() => {
 const onKeyDown = (e: KeyboardEvent) => {
 if (e.altKey || e.getModifierState('AltGraph') || e.isComposing) return;
 const isSlash = e.key === '/';
 const isCtrlK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
 if (!isSlash && !isCtrlK) return;
 try {
   if (window.localStorage.getItem('afagh:admin-shortcuts-disabled') === '1') return;
 } catch {
   // ignore
 }
 const target = e.target as HTMLElement | null;
 if (
 target &&
 (target.isContentEditable ||
 target.tagName === 'INPUT' ||
 target.tagName === 'TEXTAREA' ||
 target.tagName === 'SELECT')
 ) return;
 e.preventDefault();
 searchInputRef.current?.focus();
 };
 window.addEventListener('keydown', onKeyDown);
 return () => window.removeEventListener('keydown', onKeyDown);
 }, []);

 const modules = useMemo(() => navModules(roles, permissions), [roles, permissions]);
 const grouped = useMemo(() => groupedModules(roles, permissions), [roles, permissions]);
 /* نوار پایین موبایل (P1-1): داشبورد + حداکثر ۳ بخشِ اول + «بیشتر» = حداکثر
    ۵ مقصد ثابت. باقی بخش‌ها در شیتِ «بیشتر» (با جست‌وجو) می‌آیند تا هر
    ماژول حداکثر دو کلیک فاصله داشته باشد. در دسکتاپ سایدبار دست‌نخورده است. */
 const bottomGroups = grouped.slice(0, 3);
 const bottomGroupKeys = new Set(bottomGroups.map(g => g.group.key));
 // دستهٔ فعال: چون ماژول‌ها دیگر در منو نیستند، باید از روی مسیرِ جاری بفهمیم
 // کاربر داخل کدام دسته است تا همان ردیف برجسته شود. بلندترین href اول بررسی
 // می‌شود تا `/admin/x/y` به‌اشتباه با `/admin/x` تطبیق داده نشود؛ `/admin`
 // خودش (داشبورد) از این محاسبه کنار گذاشته می‌شود چون پیشوندِ همه‌چیز است.
 const activeGroup = useMemo(() => {
 const hit = modules
 .filter(m => m.href !== '/admin')
 .sort((a, b) => b.href.length - a.href.length)
 .find(m => pathname === m.href || pathname.startsWith(m.href + '/'));
 return hit?.group;
 }, [modules, pathname]);
 const filtered = useMemo(() => {
 const t = normalizeFa(q);
 if (!t) return modules;
 return modules.filter(m => faIncludes(m.title, t) || faIncludes(m.desc, t));
 }, [modules, q]);
 // نامِ دسته برای زیرنویسِ نتیجه‌های جست‌وجو (همان دادهٔ `groupedModules`).
 const groupTitles = useMemo(
 () => new Map(grouped.map(g => [g.group.key, g.group.title] as const)),
 [grouped],
 );
 const searching = q.trim() !== '';
 /* پرتکرارهای موبایل فقط از ماژول‌های مجازِ همین کاربر حل می‌شوند (همان
    فیلتر نقش/مجوز سایدبار)؛ در جست‌وجو پنهان‌اند چون جای خود را به نتایج می‌دهند. */
 const pinnedQuick = useMemo(
 () => PINNED_QUICK.flatMap(p => {
 const m = modules.find(x => x.href === p.href);
 return m ? [{ href: p.href, label: p.label, icon: m.icon }] : [];
 }),
 [modules],
 );

 return (
 <>
 {/* دکمهٔ ثابت بالا-راست (موبایل) */}
 <button
 onClick={() => setOpen(o => !o)}
 aria-label={open ? 'بستن منو' : `باز کردن ${navLabel}`}
 aria-haspopup="dialog"
 aria-expanded={open}
 className={`lg:hidden fixed top-3 right-3 z-[70] flex min-h-[44px] items-center gap-1.5 rounded-xl ${th.badge} px-3 py-2 text-xs font-bold text-white shadow-lg transition-colors`}
 >
 <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
 <path d="M4 7h16M4 12h16M4 17h16" />
 </svg>
 منو
 </button>

 {/* نوار پایین موبایل (P1-1): حداکثر ۵ مقصد ثابت (داشبورد + ۳ بخش + «بیشتر»).
     دکمهٔ «بیشتر» همان شیتِ جست‌وجو/بخش‌های باقی‌مانده را باز می‌کند. */}
 <nav
 aria-label="ناوبری سریع مدیریت"
 className="ui-bottom-nav lg:hidden fixed inset-x-0 bottom-0 z-40 print:hidden"
 style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
 >
 <div className="max-w-md mx-auto flex items-stretch justify-around px-1 py-1.5">
 <Link
 href="/admin"
 prefetch={false}
 aria-current={pathname === '/admin' ? 'page' : undefined}
 style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
 className={`flex min-h-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition active:scale-95 ${
 pathname === '/admin'
 ? 'bg-indigo-50 font-extrabold text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
 : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
 }`}
 >
 <span className="text-lg leading-none" aria-hidden>🏠</span>
 <span className="text-2xs leading-tight text-center">داشبورد</span>
 </Link>
 {bottomGroups.map(g => {
 const href = `/admin/c/${g.group.key}`;
 const active = pathname === href || pathname.startsWith(href + '/') || activeGroup === g.group.key;
 return (
 <Link
 key={g.group.key}
 href={href}
 prefetch={false}
 aria-current={active ? 'page' : undefined}
 title={g.group.title}
 style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
 className={`flex min-h-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition active:scale-95 ${
 active
 ? 'bg-indigo-50 font-extrabold text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
 : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
 }`}
 >
 <span className="text-lg leading-none" aria-hidden>{g.group.icon}</span>
 <span className="text-2xs leading-tight text-center truncate max-w-full">{g.group.title}</span>
 </Link>
 );
 })}
 <button
 type="button"
 onClick={() => setOpen(o => !o)}
 aria-haspopup="dialog"
 aria-expanded={open}
 style={{ touchAction: 'manipulation', WebkitTapHighlightColor: 'transparent' }}
 className={`flex min-h-[2.75rem] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition active:scale-95 ${
 open
 ? 'bg-indigo-50 font-extrabold text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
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

 {/* ── پوستهٔ ناوبری ──
 موبایل: کشوی تمام‌قد که فقط با `open` باز می‌شود.
 دسکتاپ (`lg+`): همان محتوا به سایدبارِ دائمیِ چسبان تبدیل می‌شود
 (`lg:static` + `lg:sticky` روی aside) تا کاربر بدون دو کلیک به
 همهٔ ماژول‌ها دسترسی داشته باشد. */}
 <div
 ref={panelRef}
 className={`${open ? 'fixed inset-0 z-50' : 'hidden'} lg:static lg:inset-auto lg:z-auto lg:block lg:shrink-0 print:hidden`}
 {...(open ? { role: 'dialog', 'aria-modal': true as const, 'aria-label': navLabel } : {})}
 >
 {/* پس‌زمینهٔ نیمه‌شفاف (فقط موبایل) */}
 <div className="absolute inset-0 bg-slate-950/60 lg:hidden" onClick={() => setOpen(false)} aria-hidden />
 <aside
 style={swipe.style}
 className={`absolute top-0 inset-x-0 flex max-h-[82dvh] flex-col overflow-hidden rounded-b-3xl bg-white text-slate-800 shadow-2xl pt-[env(safe-area-inset-top,0px)]
 lg:static lg:inset-x-auto lg:bottom-auto lg:top-auto lg:right-auto lg:min-h-[calc(100dvh_-_var(--app-header-h)_-_1.5rem)] lg:max-h-[calc(100dvh_-_var(--app-header-h)_-_1.5rem)] lg:w-64 xl:w-72 lg:max-w-none lg:sticky lg:top-[var(--app-header-h)]
 lg:rounded-2xl lg:border lg:border-slate-200 lg:shadow-e1 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700`}
 >
 {/* دستگیرهٔ شیت — فقط موبایل؛ در دسکتاپ پنل سایدبار است (الگوی یکسان شیت‌ها)؛ کشیدن به بالا شیت را می‌بندد */}
 <div {...swipe.handleProps} className="touch-none cursor-grab active:cursor-grabbing select-none py-3.5 -mt-1 lg:hidden">
   <div aria-hidden className="mx-auto h-[5px] w-12 shrink-0 rounded-full bg-slate-400 dark:bg-slate-500" />
 </div>
 {/* هدر — نوارِ رنگیِ برند (همان توکنِ `navPanel` که مدیرِ دانشگاه تنظیم می‌کند).
     در موبایل عنوان/دکمهٔ × حذف شده‌اند: دکمهٔ سه‌خطِ شناور بالای شیت می‌ماند
     (z-[70]) و همان با لمس دوباره شیت را می‌بندد؛ سمت راست برای آن رزرو است.
     در دسکتاپ همان عنوانِ سایدبار سر جایش می‌ماند. */}
 <div className={`${th.navPanel} flex items-center justify-end gap-2 border-b py-2.5 pl-3 pr-24 lg:justify-between lg:rounded-t-[15px] lg:pr-3`}>
 <p className="hidden min-w-0 items-center gap-2 text-[13px] font-extrabold lg:flex">
 <Icon emoji="🧭" className="h-4 w-4" />
 <span className="truncate">{navLabel}</span>
 </p>
 <div className="flex items-center gap-1.5 lg:hidden">
 <div className="grid h-11 w-11 place-items-center rounded-xl border border-white/25 bg-white/10 transition-colors hover:bg-white/20 [&>button]:h-11 [&>button]:w-11 [&>button]:rounded-xl [&>button]:border-0 [&>button]:bg-transparent [&>button]:text-white">
 <ThemeToggle />
 </div>
 <form action={logoutAction}>
 <button type="submit" aria-label="خروج از سامانه" title="خروج از سامانه" className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white transition hover:bg-rose-500/30">
 <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden focusable="false"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>
 </button>
 </form>
 </div>
 </div>

 {/* نوار ابزار موبایل (الگوی یکسان شیت استاد/دانشجو): سوییچرهای هدر روی
     موبایل این‌جایند؛ در دسکتاپ (`lg+`) همان‌ها در هدر دیده می‌شوند. */}
 {mobileTools && (
 <div className="relative flex flex-wrap items-center gap-1.5 bg-slate-900 px-2 py-1.5 border-b border-slate-100 dark:border-slate-800 lg:hidden">
 {mobileTools}
 </div>
 )}
 {/* جست‌وجو — چسبیده به بالای پنل و بیرون از ناحیهٔ اسکرول */}
 <div className={`sticky top-0 z-10 border-b ${th.navBorder} bg-white px-2.5 py-2 dark:border-slate-700 dark:bg-slate-900`}>
 <div className="relative" title="میانبر: / یا Ctrl+K">
 <Icon emoji="🔍" className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
 <input
 ref={searchInputRef}
 value={q}
 onChange={e => setQ(e.target.value)}
 placeholder="جست‌وجوی بخش…"
 aria-label="جست‌وجوی بخش"
 className={`w-full min-h-[44px] rounded-lg border py-2 ps-8 pe-2.5 text-xs focus:outline-none ${th.navInput}`}
 />
 </div>
 </div>

 {/* لیست بخش‌های اصلی (اسکرول‌پذیر)
 ────────────────────────────────────────────────────────────
 ⚠ بازطراحیِ عملکردی: پیش‌تر این‌جا هر ۵۱ ماژول (و زیرماژول) به‌صورت
 فهرستِ آکاردئونی رندر می‌شد. روی دسکتاپ این پنل همیشه باز است
 (`lg:block`)، پس هر ۵۱ لینک در viewport بودند و Next.js برای همه‌شان
 prefetch می‌فرستاد: در HAR یک بارگذاریِ `/admin`، **۱۶۲ درخواست
 `_rsc` برای ۵۱ صفحهٔ متمایز** ثبت شد — یعنی ۵۱ رندرِ کاملِ RSC با
 تمام کوئری‌های دیتابیس، فقط برای اینکه کاربر شاید یکی را کلیک کند.
 شاهدِ قاطع: یک فایل **استاتیک** (`/_next/static/chunks/…js`) ۲٫۲ ثانیه
 در صف ماند؛ دیتابیس نمی‌تواند فایل استاتیک را کند کند، پس گلوگاه
 اشباعِ event-loop نود بود.

 حالا فقط ۸ بخشِ اصلی لینک دارند و هر کدام به صفحهٔ کاشی‌های همان
 دسته (`/admin/c/<key>`) می‌رود؛ ماژول‌ها یک کلیک عقب‌ترند. `prefetch`
 هم عمداً خاموش است تا هیچ رندری در پس‌زمینه اجرا نشود. جست‌وجو باقی
 مانده تا مسیرِ «یک‌کلیکی» به ماژولِ خاص از دست نرود — نتیجهٔ جست‌وجو
 حداکثر چند لینک است، نه ۵۱. */}
 <nav aria-label={`ناوبری ${navLabel}`} className="flex-1 min-h-0 space-y-0.5 overflow-y-auto overflow-x-hidden overscroll-contain px-2 py-2">
 <Link
 href="/admin"
 prefetch={false}
 aria-current={pathname === '/admin' ? 'page' : undefined}
 className={`${ITEM} ${pathname === '/admin' ? ITEM_ACTIVE : ITEM_IDLE} max-lg:hidden`}
 >
 {pathname === '/admin' && <AccentBar />}
 <span aria-hidden className={`${TILE} ${pathname === '/admin' ? TILE_ACTIVE : TILE_IDLE}`}>
 <Icon emoji="🏠" className="h-4 w-4" />
 </span>
 <span className="min-w-0 flex-1 truncate">داشبورد</span>
 </Link>

 {/* ردیف پرتکرارها — فقط موبایل و فقط وقتی جست‌وجو فعال نیست (همان الگوی استاد/دانشجو) */}
 {!searching && pinnedQuick.length > 0 && (
 <div className="pb-1 lg:hidden">
 <p className="px-3 pb-1.5 text-2xs font-black text-slate-400 dark:text-slate-500">پرتکرارها</p>
 <div className="grid grid-cols-5 gap-1.5">
 {pinnedQuick.map(n => {
 const active = pathname === n.href || pathname.startsWith(n.href + '/');
 return (
 <Link
 key={n.href}
 href={n.href}
 prefetch={false}
 onClick={() => setOpen(false)}
 aria-current={active ? 'page' : undefined}
 className={`flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-center transition active:scale-95 ${
 active
 ? 'bg-indigo-700 text-white shadow-md'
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

 {searching ? (
 /* حالت جست‌وجو: فهرستِ تخت با نامِ دسته به‌عنوان زیرنویس (بدون prefetch) */
 filtered.length > 0 ? (
 <>
 <p className={SECTION}>نتایج جست‌وجو</p>
 {filtered.map(m => {
 const active = pathname === m.href || pathname.startsWith(m.href + '/');
 const groupTitle = m.group ? groupTitles.get(m.group) : undefined;
 return (
 <Link
 key={m.href}
 href={m.href}
 prefetch={false}
 title={`${m.title} — ${m.desc}`}
 aria-current={active ? 'page' : undefined}
 className={`${ITEM} ${active ? ITEM_ACTIVE : ITEM_IDLE}`}
 >
 {active && <AccentBar />}
 <span aria-hidden className={`${TILE} ${active ? TILE_ACTIVE : TILE_IDLE}`}>{m.icon}</span>
 <span className="min-w-0 flex-1">
 <span className="block truncate">{m.title}</span>
 <span className="block truncate text-3xs font-normal text-slate-500 dark:text-slate-400">
 {groupTitle ?? m.desc}
 </span>
 </span>
 </Link>
 );
 })}
 </>
 ) : (
 <p className="px-2.5 py-6 text-center text-xs text-slate-500 dark:text-slate-400">ماژولی یافت نشد.</p>
 )
 ) : (
 /* حالت عادی: سرستونِ کم‌رنگ + ۸ بخشِ اصلی، بدونِ شمارندهٔ تعداد */
 grouped.length > 0 && (
 <>
 <p className={SECTION}>بخش‌های کارتابل</p>
 {grouped.map(g => {
 const href = `/admin/c/${g.group.key}`;
 const active = pathname === href || pathname.startsWith(href + '/') || activeGroup === g.group.key;
 return (
 <Link
 key={g.group.key}
 href={href}
 prefetch={false}
 title={`${g.group.title} — ${g.group.desc}`}
 aria-current={active ? 'page' : undefined}
 className={`${ITEM} ${active ? ITEM_ACTIVE : ITEM_IDLE} ${bottomGroupKeys.has(g.group.key) ? 'max-lg:hidden' : ''}`}
 >
 {active && <AccentBar />}
 <span aria-hidden className={`${TILE} ${active ? TILE_ACTIVE : TILE_IDLE}`}>{g.group.icon}</span>
 <span className="min-w-0 flex-1 truncate">{g.group.title}</span>
 </Link>
 );
 })}
 </>
 )
 )}
 </nav>

 {/* راهنمای کارتابل مدیریت */}
 <div className={`border-t ${th.navBorder} p-2 dark:border-slate-700`}>
 <Link
 href="/help/admin"
 prefetch={false}
 title="راهنمای کاربری کارتابل مدیریت و PDF"
 className={`${ITEM} border border-emerald-200 bg-emerald-50 font-bold text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-900/50`}
 >
 <span aria-hidden className={`${TILE} bg-emerald-100 text-emerald-700 ring-emerald-200/80 dark:bg-emerald-900/60 dark:text-emerald-200 dark:ring-emerald-800/70`}>
 <Icon emoji="📖" className="h-4 w-4" />
 </span>
 <span className="min-w-0 flex-1 truncate">راهنمای کاربری و PDF</span>
 </Link>
 </div>
 <SheetBottomGrip {...swipe.handleProps} />
 </aside>
 </div>
 </>
 );
}
