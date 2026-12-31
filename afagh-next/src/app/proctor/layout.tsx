import HeaderHeightSync from '@/components/HeaderHeightSync';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireRole, endCurrentSession, healFreshSessionActivity } from '@/lib/auth';
import { getSiblingAccounts } from '@/lib/account-switch';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getSetting } from '@/lib/settings';
import PanelSwitcher from '@/components/PanelSwitcher';
import { availablePanels, ROLE_LABELS } from '@/lib/panel-links';
import PortalNav from '@/components/portal/PortalNav';
import MobilePortalNav from '@/components/portal/MobilePortalNav';
import { PROCTOR_GROUPS, type NavGroup } from '@/lib/portal-nav';
import SessionLock from '@/components/SessionLock';
import { logoutAction } from '../login/actions';

export default async function ProctorLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole(['PROCTOR', 'VAULT_MANAGER', 'ADMIN', 'EDU_EXPERT', 'PROFESSOR']);

  // قفل خودکار بیکاری — سرور-محور (مدت به تفکیک نقش؛ ۰ = غیرفعال).
  // منبع حقیقت «زمان آخرین فعالیت» است؛ پس رفرش قفل را دور نمی‌زند و کاربرِ در حال کار بیرون نمی‌افتد.
  const { evaluateIdleLock, resolveIdleTimeoutMinutes, idleMinutes, resolveReauthMinutes, logReauthExpiry } = await import('@/lib/session-lock');
  const lockMin = await resolveIdleTimeoutMinutes(user.roles).catch(() => 15);
  // غیبت طولانی (بیش از SESSION_REAUTH_MINUTES) → نشست همین دستگاه بسته شود و
  // کاربر به صفحهٔ ورود برود؛ نه قفل روی صفحهٔ کهنهٔ چند ساعت پیش.
  // (روی نشست «به‌خاطرسپرده» اعمال نمی‌شود — دستگاه شخصی.)
  // ترمیمِ لمسِ کهنه برای نشستِ تازه، پیش از ارزیابی قفل/reauth (باگ انقضای فوری پس از ورود).
  await healFreshSessionActivity(user.id, lockMin).catch(() => {});
  if (lockMin > 0 && !user.rememberDevice) {
    const reauthMin = await resolveReauthMinutes(lockMin).catch(() => 0);
    const away = reauthMin > 0 ? await idleMinutes(user.id).catch(() => null) : null;
    if (away != null && away >= reauthMin) {
      logReauthExpiry('proctor', away, reauthMin);
      await endCurrentSession().catch(() => {});
      redirect('/login?expired=1');
    }
  }
  const lockOn = user.rememberDevice ? false : await evaluateIdleLock(user.id, lockMin).catch(() => false);
  // نقش‌های دیگر همین کاربر (استاد/ستادی) و حساب‌های هم‌کدملی در سوییچر بالای صفحه
  const [siblings, curUni, globalLogo] = await Promise.all([getSiblingAccounts().catch(() => []), getCurrentUniversity().catch(() => null), getSetting('UNIVERSITY_LOGO').catch(() => '')]);
  const uniLogoUrl = curUni?.logoUrl || globalLogo || null;
  const hasAdminRole = user.roles.some(r => ['ADMIN', 'EDU_EXPERT', 'VAULT_MANAGER'].includes(r));
  /* سایدبار دسکتاپ (P0-5): مقصدِ «مدیریت امتحانات» فقط برای نقش‌های ستادی
     می‌آید — دقیقاً همان گاردی که پیش‌تر لینکِ سربرگ داشت. */
  const proctorGroups: NavGroup[] = hasAdminRole
    ? PROCTOR_GROUPS.map(g => ({
        ...g,
        items: [...g.items, { href: '/admin/exams', label: 'مدیریت امتحانات', icon: '🧪' }],
      }))
    : PROCTOR_GROUPS;
  /* سوییچرِ کارتابل در نسخهٔ موبایلِ هدر (`PanelSwitcher`) فقط وقتی
     مقصدِ دیگری هست چیزی رندر می‌کند؛ همان شرط این‌جا هم هست تا نوارِ
     ابزارِ شیتِ موبایل خالی نماند. */
  const hasOtherPanels = availablePanels(user.roles).filter(l => l.key !== 'proctor').length + siblings.length > 0;

  return (
    <div className="app-page min-h-screen bg-slate-100">
      <header className="sticky top-0 z-40 bg-slate-900 text-white shadow-md print:hidden"><HeaderHeightSync />
        <div className="mx-auto flex max-w-[var(--portal-shell-max)] flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            {/* رزروِ جای دکمهٔ منوی شناور (MobilePortalNav: fixed top-3 right-3)
                — فقط زیرِ `lg` که آن دکمه دیده می‌شود (عیناً مثل استاد/دانشجو). */}
            <div aria-hidden className="w-20 shrink-0 lg:hidden" />
            {uniLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={uniLogoUrl} alt="نشان دانشگاه" className="w-9 h-9 rounded-xl bg-white object-contain p-0.5 shadow-inner shrink-0" />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-base shadow-inner" title={curUni?.title ?? 'دانشگاه'} aria-hidden>
                🏛️
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-extrabold leading-tight">سامانه هوشمند مراقبین آزمون دانشگاه آفاق</p>
                <span className="shrink-0 px-2 py-0.5 rounded-full text-3xs font-black bg-indigo-500/80 text-white">
                  کارتابل مراقب آزمون
                </span>
              </div>
                <p className="truncate text-xs leading-tight text-slate-400">{user.name} · {user.roles.map((r) => ROLE_LABELS[r] ?? r).join('، ')}</p>
            </div>
          </div>
          {/* ابزارها در موبایل داخلِ شیتِ منو (کارتابل‌ها در نوارِ ابزارِ شیت،
              «مدیریت امتحانات» در فهرستِ شیت، خروج در ردیفِ بالای شیت)؛
              از `lg` همان‌ها در هدر می‌مانند (الگوی یکسانِ استاد/دانشجو). */}
          <div className="relative hidden flex-wrap items-center gap-2 lg:flex">
            <PanelSwitcher
              roles={user.roles}
              current="proctor"
              siblings={siblings}
            />
            {hasAdminRole && (
              <Link prefetch={false}
                href="/admin/exams"
                className="inline-flex min-h-[44px] items-center text-xs bg-indigo-900/90 hover:bg-indigo-800 text-indigo-200 border border-indigo-700/60 px-3 py-1.5 rounded-lg transition-colors font-bold"
              >
                مدیریت امتحانات ←
              </Link>
            )}
            <form action={logoutAction}>
              <button className="inline-flex min-h-[44px] items-center text-xs bg-rose-900/80 hover:bg-rose-900 text-rose-200 border border-rose-700/60 px-3 py-1.5 rounded-lg transition-colors font-medium">
                خروج
              </button>
            </form>
          </div>
        </div>

        {/* پیش‌تر نوارِ مقصدِ موبایل این‌جا بود؛ حالا مقصد در شیتِ منوی
            شناور می‌آید (همان گروه‌های `PortalNav`) و در `lg+` سایدبار. */}
      </header>
      {/* بدنهٔ دوستونه در دسکتاپ: سایدبارِ مشترک + محتوا (همان الگوی
          سه کارتابلِ دیگر)؛ در موبایل سایدبار پنهان است. */}
      <div className="mx-auto flex w-full max-w-[var(--portal-shell-max)] flex-1 items-start gap-4 p-3 pb-24 sm:p-5 lg:gap-6 lg:pb-6">
        <PortalNav groups={proctorGroups} surface="proctor" />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-x-hidden scroll-mt-[var(--app-header-h)]">{children}</main>
      </div>
      {/* ناوبریِ موبایل: دکمهٔ شناورِ «منو» + شیت با همان گروه‌های سایدبار
          (برای نقش‌های ستادی، «مدیریت امتحانات» هم در فهرستِ شیت است).
          سوییچرِ کارتابل فقط وقتی مقصدِ دیگری هست به نوارِ ابزار می‌رود. */}
      <MobilePortalNav
        surface="proctor"
        groups={proctorGroups}
        title="منوی مراقب"
        triggerAriaLabel="باز کردن منوی مراقب آزمون"
        mobileTools={hasOtherPanels ? (
          <PanelSwitcher roles={user.roles} current="proctor" siblings={siblings} />
        ) : undefined}
      />
      <SessionLock name={user.name} timeoutMin={user.rememberDevice ? 0 : lockMin} initialLocked={lockOn} />
    </div>
  );
}
