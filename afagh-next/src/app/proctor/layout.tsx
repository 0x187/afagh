import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireRole, endCurrentSession, healFreshSessionActivity } from '@/lib/auth';
import { getSiblingAccounts } from '@/lib/account-switch';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getSetting } from '@/lib/settings';
import PanelSwitcher from '@/components/PanelSwitcher';
import PortalNav from '@/components/portal/PortalNav';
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

  return (
    <div className="app-page min-h-screen bg-slate-100">
      <header className="sticky top-0 z-40 bg-slate-900 text-white shadow-md print:hidden">
        <div className="mx-auto flex max-w-[var(--portal-shell-max)] flex-wrap items-center justify-between gap-2 p-3.5 px-4">
          <div className="flex min-w-0 items-center gap-3">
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
                <p className="break-words font-extrabold text-sm tracking-wide">سامانه هوشمند مراقبین آزمون دانشگاه آفاق</p>
                <span className="px-2 py-0.5 rounded-full text-3xs font-black bg-indigo-500/80 text-white">
                  پرتال مراقب
                </span>
              </div>
              <p className="break-words text-xs text-slate-400">{user.name} · نقش: مراقب آزمون و کادر اجرایی</p>
            </div>
          </div>
          <div className="relative flex flex-wrap items-center gap-2">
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

        {/* نوار مقصد در موبایل/تبلت می‌ماند؛ در `lg+` سایدبارِ مشترک
            (`PortalNav`) همین مقصد را نشان می‌دهد (P0-5). */}
        <nav className="mx-auto flex max-w-[var(--portal-shell-max)] flex-wrap gap-2 sm:gap-4 px-4 pb-2.5 text-xs sm:text-sm font-medium lg:hidden">
          <Link prefetch={false} href="/proctor" className="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-800/80 text-white border border-indigo-600/50 transition-colors whitespace-nowrap">
            <span aria-hidden>📷</span> حضور و غیاب آزمون با QR-Code
          </Link>
        </nav>
      </header>
      {/* بدنهٔ دوستونه در دسکتاپ: سایدبارِ مشترک + محتوا (همان الگوی
          سه کارتابلِ دیگر)؛ در موبایل سایدبار پنهان است. */}
      <div className="mx-auto flex w-full max-w-[var(--portal-shell-max)] items-start gap-4 p-3 pb-16 sm:p-5 lg:gap-6">
        <PortalNav groups={proctorGroups} surface="proctor" />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 scroll-mt-[var(--app-header-h)]">{children}</main>
      </div>
      <SessionLock name={user.name} timeoutMin={user.rememberDevice ? 0 : lockMin} initialLocked={lockOn} />
    </div>
  );
}
