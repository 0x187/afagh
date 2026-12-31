import HeaderHeightSync from '@/components/HeaderHeightSync';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { requireRole, getStaffByUser, endCurrentSession, healFreshSessionActivity } from '@/lib/auth';
import { headedDepartments } from '@/lib/group-manager';
import { getSiblingAccounts } from '@/lib/account-switch';
import PanelSwitcher from '@/components/PanelSwitcher';
import HeaderActions from '@/components/HeaderActions';
import { ADMIN_PANEL_ROLES } from '@/lib/panel-links';
import SessionLock from '@/components/SessionLock';
import DeptSwitcher from './DeptSwitcher';
import GroupManagerNav from './GroupManagerNav';
import PortalNav from '@/components/portal/PortalNav';
import { GM_GROUPS } from '@/lib/portal-nav';
import BackToDashboard from '@/components/BackToDashboard';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getSetting } from '@/lib/settings';

export default async function GroupManagerLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole(['DEP_HEAD']);

  // ── ⚡ واکشیِ موازیِ سربرگ ─────────────────────────────────────────────────
  // پیش‌تر: مدتِ قفل → وضعیت قفل → پروندهٔ کارمند → گروه‌های سرپرستی → کوکیِ
  // گروه → مجوز‌های سفارشی → حساب‌های هم‌شخص؛ هفت رفت‌و‌برگشتِ پشتِ سرِ هم.
  const alreadyAdmin = user.roles.some(r => (ADMIN_PANEL_ROLES as readonly string[]).includes(r));
  const { evaluateIdleLock, resolveIdleTimeoutMinutes, idleMinutes, resolveReauthMinutes, logReauthExpiry } = await import('@/lib/session-lock');
  const { getUserCustomPermissionCodes } = await import('@/lib/permissions-enforcer');

  const [lockMin, st, siblings, customCodes, cookieStore] = await Promise.all([
    resolveIdleTimeoutMinutes(user.roles).catch(() => 15),
    getStaffByUser(user.id),
    // حساب‌های هم‌شخصِ همین کدملی (کد پرسنلی/دانشجویی دیگر) در همان سوییچر می‌آیند
    getSiblingAccounts().catch(() => []),
    // فقط مجوز‌های «نقش سفارشی» شمرده می‌شود؛ نقش‌های سیستمی (DEP_HEAD/PROFESSOR/
    // STUDENT) مجوز‌های ذاتی دارند و نباید لینک «داشبورد مدیریت» بسازند.
    alreadyAdmin ? Promise.resolve([] as string[]) : getUserCustomPermissionCodes(user.id).catch(() => [] as string[]),
    cookies(),
  ]);
  const permissionCount = customCodes.length;
  const [curUni, globalLogo] = await Promise.all([
    getCurrentUniversity().catch(() => null),
    getSetting('UNIVERSITY_LOGO').catch(() => ''),
  ]);
  const uniLogoUrl = curUni?.logoUrl || globalLogo || null;

  // غیبت طولانی → نشست همین دستگاه بسته و صفحهٔ ورود (نه قفل روی دادهٔ کهنه)
  // (روی نشست «به‌خاطرسپرده» اعمال نمی‌شود — دستگاه شخصی.)
  // ترمیمِ لمسِ کهنه برای نشستِ تازه، پیش از ارزیابی قفل/reauth (باگ انقضای فوری پس از ورود).
  await healFreshSessionActivity(user.id, lockMin).catch(() => {});
  if (lockMin > 0 && !user.rememberDevice) {
    const reauthMin = await resolveReauthMinutes(lockMin).catch(() => 0);
    const away = reauthMin > 0 ? await idleMinutes(user.id).catch(() => null) : null;
    if (away != null && away >= reauthMin) {
      logReauthExpiry('group-manager', away, reauthMin);
      await endCurrentSession().catch(() => {});
      redirect('/login?expired=1');
    }
  }

  const [lockOn, depts] = await Promise.all([
    user.rememberDevice ? Promise.resolve(false) : evaluateIdleLock(user.id, lockMin).catch(() => false),
    st ? headedDepartments(st.id, st.departmentId ?? null) : Promise.resolve([] as Awaited<ReturnType<typeof headedDepartments>>),
  ]);
  const active = Number(cookieStore.get('gm_dept')?.value || 0) || depts[0]?.id || 0;
  const current = depts.find(d => d.id === active) ?? depts[0] ?? null;

  return (
    <div className="app-page min-h-screen bg-slate-50 print:!bg-white">
      <header className="app-header sticky top-0 z-40 bg-teal-900 text-white print:hidden"><HeaderHeightSync />
        <div className="mx-auto flex max-w-[var(--portal-shell-max)] flex-wrap items-center justify-between gap-2 px-4 py-3">
          {/* هویت: نشانِ کارتابل + عنوان + نام/نقش — هم‌الگو با کارتابل استاد */}
          <div className="flex min-w-0 items-center gap-2.5">
            {/* رزروِ جای دکمهٔ منوی شناور (GroupManagerNav: fixed top-3 right-3)
                — فقط زیرِ `lg` که آن دکمه دیده می‌شود (عیناً مثل استاد/دانشجو). */}
            <div aria-hidden className="w-20 shrink-0 lg:hidden" />
            {uniLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={uniLogoUrl} alt="نشان دانشگاه" className="h-9 w-9 shrink-0 rounded-xl bg-white object-contain p-0.5 ring-1 ring-white/15 shadow-inner" />
            ) : (
              <div
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700/70 text-base ring-1 ring-white/15 shadow-inner"
                title={curUni?.title ?? 'دانشگاه'}
              >
                🏛️
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold leading-tight">
                پنل مدیر گروه
                {current && <span className="ms-2 text-xs font-normal opacity-90">· {current.name}</span>}
              </p>
              <p className="truncate text-xs leading-tight text-teal-100/85">
                {user.name} · نقش‌ها: {user.roles.join('، ')}
              </p>
            </div>
          </div>
          {/* ابزار‌ها در موبایل داخلِ شیتِ منو (تم/خروج در ردیفِ بالای شیت،
              کارتابل‌ها در نوارِ ابزارِ آن) — از `lg` همان‌ها در هدر می‌مانند؛
              عیناً الگوی استاد/دانشجو. `HeaderActions` مشترکِ همهٔ کارتابل‌هاست. */}
          <div className="relative hidden flex-wrap items-center gap-1.5 lg:flex">
            <PanelSwitcher
              roles={user.roles}
              current="group-manager"
              permissionCount={permissionCount}
              siblings={siblings}
              groupTitle={current?.name}
            />
            <HeaderActions helpHref="/help/group-manager" pdfHref="/help/pdfs/group-manager.pdf" />
          </div>
        </div>

        {/* سوییچرِ گروه در موبایل داخلِ شیتِ منو می‌آید (نسخهٔ `sheet` در
            GroupManagerNav)؛ در هدر فقط از `lg` می‌ماند. */}
        {depts.length > 1 && (
          <div className="hidden lg:block">
            <DeptSwitcher depts={depts} activeId={current?.id ?? 0} />
          </div>
        )}
      </header>

      {/* بدنهٔ دوستونه در `lg+`: سایدبارِ مشترکِ پورتال + محتوا */}
      <div className="mx-auto flex w-full max-w-[var(--portal-shell-max)] flex-1 items-start gap-4 p-3 pb-24 sm:p-5 lg:gap-6 lg:pb-6">
        <PortalNav groups={GM_GROUPS} surface="group-manager" />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-x-hidden scroll-mt-[var(--app-header-h)]">
          <BackToDashboard href="/group-manager" label="بازگشت به کارتابل مدیر گروه" />
          {children}
        </main>
      </div>
      {/* ناوبریِ موبایل: دکمهٔ شناورِ «منو» + شیت + نوارِ پایین (الگوی یکسانِ
          استاد؛ در دسکتاپ سایدبارِ مشترکِ بالا کار می‌کند). */}
      <GroupManagerNav
        roles={user.roles}
        permissionCount={permissionCount}
        siblings={siblings}
        groupTitle={current?.name}
        depts={depts}
        activeDeptId={current?.id ?? 0}
      />
      <SessionLock name={user.name} timeoutMin={user.rememberDevice ? 0 : lockMin} initialLocked={lockOn} />
    </div>
  );
}
