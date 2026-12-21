import Link from 'next/link';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { departments, users, universities } from '@/db/schema';
import { getStaffByUser, requireRole, endCurrentSession, healFreshSessionActivity } from '@/lib/auth';
import { headedDepartments } from '@/lib/group-manager';
import { getSiblingAccounts } from '@/lib/account-switch';
import PanelSwitcher from '@/components/PanelSwitcher';
import { ADMIN_PANEL_ROLES } from '@/lib/panel-links';
import SessionLock from '@/components/SessionLock';
import TermSwitcher from '@/components/TermSwitcher';
import HeaderActions from '@/components/HeaderActions';
import UserAvatar from '@/components/UserAvatar';
import BackToDashboard from '@/components/BackToDashboard';
import ProfessorNav from './ProfessorNav';
import PortalNav from '@/components/portal/PortalNav';
import { PROFESSOR_GROUPS } from '@/lib/portal-nav';
import RoleTour from '@/components/tour/RoleTour';
import { professorTermFilter } from '@/lib/professor-term-filter';
import { getSetting } from '@/lib/settings';
import { countPendingSupervisorRequests } from '@/lib/thesis/request-engine';

const faNum = (n: any) => (n === null || n === undefined ? '—' : String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]));

export default async function ProfessorLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole(['PROFESSOR']);
  const me = await getStaffByUser(user.id);

  // ── ⚡ واکشیِ موازیِ سربرگ ─────────────────────────────────────────────────
  // پیش‌تر این زنجیره پشتِ سرِ هم اجرا می‌شد: عکس → گروه → سرپرستیِ گروه‌ها →
  // مجوز‌های سفارشی → حساب‌های هم‌شخص → مدتِ قفل → وضعیت قفل → فیلتر نیمسال →
  // ارم دانشگاه → تنظیماتِ ارم؛ یعنی تا ۱۰ رفت‌و‌برگشتِ دیتابیس که تأخیرشان
  // جمع می‌شد و کاربر «لگ» حس می‌کرد. همهٔ این‌ها فقط به `user` و `me` وابسته‌اند،
  // پس یک‌جا و با هم اجرا می‌شوند.
  const alreadyAdmin = user.roles.some(r => (ADMIN_PANEL_ROLES as readonly string[]).includes(r));
  const universityId = me?.universityId ?? null;
  const { evaluateIdleLock, resolveIdleTimeoutMinutes, idleMinutes, resolveReauthMinutes, logReauthExpiry } = await import('@/lib/session-lock');
  const { getUserCustomPermissionCodes } = await import('@/lib/permissions-enforcer');

  const [
    photoRows,
    deptRows,
    headed,
    customCodes,
    siblings,
    lockMin,
    termFilter,
    uniRow,
    logoSetting,
    pendingThesisRequests,
  ] = await Promise.all([
    // عکس پرسنلی استاد (برای آواتار هدر) — کلید شیء، نمایش از مسیر امن
    db.select({ photoKey: users.photoKey }).from(users).where(eq(users.id, user.id)).limit(1),
    // نام گروه آموزشی واقعی
    me?.departmentId
      ? db.select({ name: departments.name }).from(departments).where(eq(departments.id, me.departmentId)).limit(1)
      : Promise.resolve([] as { name: string }[]),
    // ادغام کارتابل استاد و مدیر گروه: استادی که مدیر یک یا چند گروه است نباید
    // دو حساب/دو ورود جدا داشته باشد؛ پنل گروه از همین‌جا یک کلیک فاصله دارد.
    user.roles.includes('DEP_HEAD') && me
      ? headedDepartments(me.id, me.departmentId ?? null)
      : Promise.resolve([] as Awaited<ReturnType<typeof headedDepartments>>),
    // فقط مجوز‌های «نقش سفارشی» شمرده می‌شود؛ نقش‌های سیستمی (DEP_HEAD/PROFESSOR/
    // STUDENT) مجوز‌های ذاتی دارند و نباید لینک «داشبورد مدیریت» بسازند.
    alreadyAdmin ? Promise.resolve([] as string[]) : getUserCustomPermissionCodes(user.id).catch(() => [] as string[]),
    // حساب‌های هم‌شخص (کد پرسنلی/دانشجویی دیگرِ همین کدملی) برای بنر جابه‌جایی
    getSiblingAccounts().catch(() => []),
    // قفل خودکار بیکاری — سرور-محور (مدت به تفکیک نقش؛ ۰ = غیرفعال).
    resolveIdleTimeoutMinutes(user.roles).catch(() => 15),
    // فهرست نیمسال‌ها برای سوییچر سربرگ (کشِ کوتاه‌مدت در term-scope)
    professorTermFilter(universityId),
    universityId
      ? db.select({ title: universities.title, logoUrl: universities.logoUrl }).from(universities).where(eq(universities.id, universityId)).limit(1)
      : Promise.resolve([] as { title: string; logoUrl: string | null }[]),
    getSetting('UNIVERSITY_LOGO').catch(() => ''),
    // شمارِ درخواست‌های در انتظارِ پاسخِ استاد — نشانِ کنارِ برچسبِ سایدبار.
    me ? countPendingSupervisorRequests({ supervisorStaffId: me.id }).catch(() => 0) : Promise.resolve(0),
  ]);

  const [photoRow] = photoRows;
  const deptName = deptRows?.[0]?.name ?? '—';
  const permissionCount = customCodes.length;

  /* نشانِ «درخواست‌های در انتظارِ پاسخ» کنارِ برچسبِ سایدبار — بدونِ آن استاد
     نمی‌فهمد درخواستی ثبت شده یا نه (همان گزارشی که از سامانه آمد). */
  const professorNavGroups = pendingThesisRequests > 0
    ? PROFESSOR_GROUPS.map((g) => ({
        ...g,
        items: g.items.map((it) =>
          it.href === '/professor/thesis-requests' ? { ...it, badge: pendingThesisRequests } : it,
        ),
      }))
    : PROFESSOR_GROUPS;
  // ترمیمِ لمسِ کهنه برای نشستِ تازه، پیش از ارزیابی قفل (باگ انقضای فوری پس از ورود).
  await healFreshSessionActivity(user.id, lockMin).catch(() => {});
  const lockOn = user.rememberDevice ? false : await evaluateIdleLock(user.id, lockMin).catch(() => false);
  const termScope = { terms: termFilter.terms, selectedId: termFilter.selectedTerm?.id ?? null };
  const universityLogoUrl = uniRow?.[0]?.logoUrl || logoSetting || null;

  // غیبت طولانی (بیش از SESSION_REAUTH_MINUTES) → نشست همین دستگاه بسته شود و
  // کاربر به صفحهٔ ورود برود؛ نه قفل روی صفحهٔ کهنهٔ چند ساعت پیش.
  // (روی نشست «به‌خاطرسپرده» اعمال نمی‌شود — دستگاه شخصی.)
  if (lockMin > 0 && !user.rememberDevice) {
    const reauthMin = await resolveReauthMinutes(lockMin).catch(() => 0);
    const away = reauthMin > 0 ? await idleMinutes(user.id).catch(() => null) : null;
    if (away != null && away >= reauthMin) {
      logReauthExpiry('professor', away, reauthMin);
      await endCurrentSession().catch(() => {});
      redirect('/login?expired=1');
    }
  }

  return (
    <div className="app-page min-h-screen bg-slate-50 print:!bg-white" dir="rtl">
      <header className="app-header print:hidden bg-slate-900 text-white sticky top-0 z-40">
        <div className="mx-auto flex max-w-[var(--portal-shell-max)] flex-wrap items-center gap-2 p-4">
          {/* تک‌ردیفه مثل پنل مدیر: ارم + هویت + همهٔ ابزار‌ها (نیمسال/نقش/راهنما/خروج) */}
          <div className="flex flex-wrap items-center gap-2 min-w-0 w-full">
            {/* رزروِ جای دکمهٔ منوی شناور «☰» (ProfessorNav: fixed top-3 right-3)
                — فقط زیرِ `lg` که آن دکمه دیده می‌شود؛ تا با ارم/آواتار هم‌پوشانی نداشته باشد. */}
            <div aria-hidden className="w-20 shrink-0 lg:hidden" />
            <div className="flex items-center gap-3 min-w-0 flex-1">
              {/* ارم دانشگاه جای حرف ثابت «آفاق» — اگر ارمی ثبت نشده باشد،
                  همان حرف به‌عنوان fallback نمایش داده می‌شود */}
              {universityLogoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={universityLogoUrl}
                  alt="نشان دانشگاه"
                  className="w-9 h-9 rounded-xl bg-white object-contain p-0.5 shadow shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-base text-white shadow shrink-0" title="دانشگاه" aria-hidden>
                  🏛️
                </div>
              )}
              <UserAvatar userId={user.id} hasPhoto={!!photoRow?.photoKey} name={user.name} className="w-9 h-9 shrink-0" fallbackClass="bg-indigo-500" />
              <div className="min-w-0">
                {/* متن خوش‌آمدگویی = لینک بازگشت به کارتابل استاد.
                    کاربر گفت «در کارتابل استاد در هدر نوشته‌ای که روش می‌زدیم و
                    به کارتابل برمی‌گشتیم نیست» — در پنل مدیر این عنوان لینک بود
                    ولی اینجا متن ساده بود و راهی به /professor نداشت. */}
                <Link prefetch={false} href="/professor" title="بازگشت به کارتابل استاد" className="block hover:opacity-90 transition-opacity">
                  <p className="font-extrabold text-sm sm:text-base truncate">
                    {/* در موبایل سلامِ کوتاه‌تر تا نام استاد کامل دیده شود */}
                    <span className="sm:hidden">استاد {user.name}</span>
                    <span className="hidden sm:inline">خوش آمدید، استاد گرامی {user.name}</span>
                  </p>
                </Link>
                <p className="text-xs text-slate-400 truncate">
                  کد پرسنلی: {me ? faNum(me.staffCode) : '—'}
                  {me?.academicRank ? ` · مرتبه علمی: ${me.academicRank}` : ''}
                  {` · گروه: ${deptName}`}
                </p>
              </div>
            </div>
            {/* ابزارهای سربرگ (نیمسال/نقش/راهنما/خروج) در موبایل به منوی
                شناورِ بالا-راست رفتند تا سربرگ فقط هویت کاربر را نشان دهد؛
                از `lg` به بالا (دسکتاپ با سایدبار) همان‌جا می‌مانند. */}
            <div className="hdr-controls hidden lg:flex lg:w-auto lg:shrink-0 flex-wrap items-center gap-2">
              <TermSwitcher
                terms={termScope.terms}
                selectedId={termScope.selectedId}
              />
              <PanelSwitcher
                roles={user.roles}
                current="professor"
                permissionCount={permissionCount}
                siblings={siblings}
                groupTitle={
                  headed.length === 1
                    ? headed[0].name
                    : headed.length > 1
                      ? `${headed.length.toLocaleString('fa-IR')} گروه`
                      : undefined
                }
              />
              {/* ابزار‌های یکسان با بقیهٔ کارتابل‌ها — از `HeaderActions`.
                  (پیش‌تر هر کارتابل اندازه/آیکون/برچسب خودش را داشت.) */}
              <HeaderActions helpHref="/help/professor" pdfHref="/help/pdfs/professor.pdf" />
            </div>
          </div>

          {/* ⓘ کاشی‌های چهارگانهٔ وضعیت از اینجا حذف شدند: در موبایل دو ردیف
              کامل از سربرگ را می‌بلعیدند و کاربر مجبور بود برای دیدن محتوا
              اسکرول کند. همان چهار عدد حالا در داشبورد (/professor) به شکل
              یک نوارِ چهارکاشیِ فشرده نمایش داده می‌شوند — جای طبیعی آمار. */}

        </div>

      </header>

      {/* بدنهٔ دوستونه در `lg+`: سایدبارِ مشترکِ پورتال + محتوا.
          پیش‌تر در دسکتاپ هیچ ناوبری‌ای نبود (نوار پایین `md:hidden` بود)؛
          اکنون `lg` به بالا سایدبار می‌گیرد و زیرِ آن همان نوار پایین/شیت. */}
      <div className="mx-auto flex w-full max-w-[var(--portal-shell-max)] items-start gap-4 p-3 pb-24 sm:p-6 lg:gap-6 lg:pb-10">
        <PortalNav
          groups={professorNavGroups}
          surface="professor"
          help={{ href: '/help/professor', label: 'راهنمای استاد' }}
        />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 overflow-x-hidden scroll-mt-[var(--app-header-h)]">
          {/* دکمهٔ بازگشت به کارتابل استاد — روی همهٔ زیرصفحه‌ها (نه خودِ /professor)
              رنگ از `lib/back-button.ts` می‌آید تا با بقیهٔ پنل‌ها یکی بماند. */}
          <BackToDashboard href="/professor" label="بازگشت به کارتابل استاد" />
          {children}
        </main>
      </div>
      <ProfessorNav
        terms={termScope.terms}
        selectedId={termScope.selectedId}
        roles={user.roles}
        permissionCount={permissionCount}
        siblings={siblings}
        groupTitle={
          headed.length === 1
            ? headed[0].name
            : headed.length > 1
              ? `${headed.length.toLocaleString('fa-IR')} گروه`
              : undefined
        }
      />
      <SessionLock name={user.name} timeoutMin={user.rememberDevice ? 0 : lockMin} initialLocked={lockOn} />
      {/* تور آشناییِ نخستین ورود — فقط صفحهٔ /professor و فقط یک بار (نسخهٔ v1). */}
      <RoleTour surface="professor" />
    </div>
  );
}
