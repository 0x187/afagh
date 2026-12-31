import HeaderHeightSync from '@/components/HeaderHeightSync';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users, universities, degree_level_configs } from '@/db/schema';
import { getStudentByUser, requireRole, endCurrentSession, healFreshSessionActivity } from '@/lib/auth';
import { getSetting } from '@/lib/settings';
import { studentDebtRials } from '@/lib/verification';
import { alumniOf } from '@/lib/alumni';
import { getSiblingAccounts } from '@/lib/account-switch';
import PanelSwitcher from '@/components/PanelSwitcher';
import { ADMIN_PANEL_ROLES } from '@/lib/panel-links';
import SessionLock from '@/components/SessionLock';
import TermSwitcher from '@/components/TermSwitcher';
import { getTermScope, termOrdinalForEntry } from '@/lib/term-scope';
import HeaderActions from '@/components/HeaderActions';
import StudentNav from './StudentNav';
import PortalNav from '@/components/portal/PortalNav';
import { STUDENT_GROUPS } from '@/lib/portal-nav';
import UserAvatar from '@/components/UserAvatar';
import BackToDashboard from '@/components/BackToDashboard';
import RoleTour from '@/components/tour/RoleTour';
import NotificationBell from '@/components/notifications/NotificationBell';
import PwaOfflineSync from '@/components/PwaOfflineSync';

export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole(['STUDENT']);

  // پس از صدور مدرک، حساب کاربر از پورتال دانشجویی به پورتال دانش‌آموختگان منتقل می‌شود
  if (await alumniOf(user.id)) redirect('/alumni');

  const me = await getStudentByUser(user.id);

  // ── ⚡ واکشیِ موازیِ سربرگ ─────────────────────────────────────────────────
  // پیش‌تر: عکس → دانشگاه/مقطع → تنظیماتِ ارم → بدهی → فهرست ترم‌ها → دمو →
  // حساب‌های هم‌شخص → مجوز‌ها → مدتِ قفل → وضعیت قفل؛ یعنی تا ۹ رفت‌و‌برگشتِ
  // دیتابیس پشتِ سرِ هم که تأخیرشان جمع می‌شد. همه فقط به `user` و `me` وابسته‌اند
  // و یک‌جا اجرا می‌شوند.
  const hasStaffRole = user.roles.some(r => r !== 'STUDENT');
  const alreadyAdmin = user.roles.some(r => (ADMIN_PANEL_ROLES as readonly string[]).includes(r));
  const { evaluateIdleLock, resolveIdleTimeoutMinutes, idleMinutes, resolveReauthMinutes, logReauthExpiry } = await import('@/lib/session-lock');
  const { getUserCustomPermissionCodes } = await import('@/lib/permissions-enforcer');

  const [
    userRows,
    uniRow,
    levelRow,
    logoSetting,
    debtRials,
    termScope,
    siblings,
    customCodes,
    lockMin,
  ] = await Promise.all([
    // عکس پرسنلی کاربر (آواتار هدر) + جنسیت (چیپ نظام وظیفه فقط برای مردان)
    db
      .select({ photoKey: users.photoKey, gender: users.gender })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1),
    // داده‌های سربرگ ادغام‌شده: نشان دانشگاه
    me?.universityId
      ? db.select({ title: universities.title, logoUrl: universities.logoUrl }).from(universities).where(eq(universities.id, me.universityId)).limit(1)
      : Promise.resolve([] as { title: string; logoUrl: string | null }[]),
    // مقطع تحصیلی
    me?.degreeLevelId
      ? db.select({ title: degree_level_configs.title, isGraduate: degree_level_configs.isGraduate }).from(degree_level_configs).where(eq(degree_level_configs.id, me.degreeLevelId)).limit(1)
      : Promise.resolve([] as { title: string; isGraduate: number | null }[]),
    getSetting('UNIVERSITY_LOGO').catch(() => ''),
    // وضعیت مالی — یک کوئری سبک روی دفتر تراکنش (همان محاسبهٔ بدهی کارت آزمون)
    me ? studentDebtRials(me.id).catch(() => null) : Promise.resolve(null),
    getTermScope(me?.universityId ?? null),
    // حساب‌های هم‌شخص (شماره دانشجویی/کد پرسنلی دیگرِ همین کدملی) برای سوییچر بالای صفحه
    getSiblingAccounts().catch(() => []),
    // دانشجو معمولاً یک نقش دارد؛ فقط وقتی نقش/مجوز دیگری هم دارد سراغ RBAC می‌رویم
    // تا یک کوئری اضافه به هر بارگذاری پنل دانشجو تحمیل نشود.
    hasStaffRole && !alreadyAdmin
      ? getUserCustomPermissionCodes(user.id).catch(() => [] as string[])
      : Promise.resolve([] as string[]),
    resolveIdleTimeoutMinutes(user.roles).catch(() => 15),
  ]);

  const [userRow] = userRows;
  const universityLogoUrl = uniRow?.[0]?.logoUrl || logoSetting || null;
  // رشته (major) عمداً خوانده/نمایش داده نمی‌شود؛ در هدر موبایل فقط نام و مقطع کافی است.
  const levelTitle = levelRow?.[0]?.title ?? null;
  // «پایان‌نامه و پروپوزال» فقط برای مقاطع تحصیلات تکمیلی (ارشد/دکتری) معنا دارد.
  const isPostgraduate =
    levelRow?.[0]?.isGraduate === 1 ||
    (levelRow?.[0]?.isGraduate == null && /ارشد|دکتری|تکمیلی/.test(levelTitle ?? ''));

  // فهرست ناوبریِ دانشجو با حذفِ مقصد‌های مقطع‌محور (برای کاردانی/کارشناسی)
  const studentNavGroups = isPostgraduate
    ? STUDENT_GROUPS
    : STUDENT_GROUPS
        .map(g => ({
          ...g,
          items: g.items.filter(
            it => it.href !== '/student/thesis-proposal' && it.href !== '/student/thesis-supervisor',
          ),
        }))
        .filter(g => g.items.length > 0);

  const financialLabel =
    debtRials == null
      ? 'نامشخص'
      : debtRials === 0
        ? 'تسویه کامل (تراز ۰ ریال)'
        : `بدهی ${debtRials.toLocaleString('fa-IR')} ریال`;

  const permissionCount = customCodes.length;

  // شمارهٔ «ترم» هدر = وضعیتِ تحصیلیِ فعلیِ دانشجو، نه ترمِ در حال مرور.
  // پیش‌تر از «ترمِ انتخاب‌شده» حساب می‌شد؛ با مرورِ یک نیمسال قدیمی‌تر شماره
  // اشتباهاً کم می‌شد (مثلاً ترم ۴ → ترم ۲). حالا همیشه از «ترمِ جاریِ مؤثر»
  // محاسبه می‌شود و سوییچر نیمسال فقط فهرست‌ها را فیلتر می‌کند.
  const currentTermForOrdinal =
    termScope.terms.find(t => t.id === termScope.effectiveId) ??
    termScope.terms.find(t => t.isEffectiveCurrent) ??
    null;
  const studentTermOrdinal = currentTermForOrdinal && me
    ? termOrdinalForEntry({
        entryYear: me.entryYear,
        entryTerm: me.entryTerm,
        terms: [],
        targetTermCode: currentTermForOrdinal.termCode,
      })
    : null;

  const firstName = (user.name || '').trim().split(/\s+/)[0] || 'دانشجو';

  // (`siblings` — حساب‌های هم‌شخص — در همان Promise.all بالا خوانده شد.)

  // قفل خودکار بیکاری — سرور-محور (مدت به تفکیک نقش؛ ۰ = غیرفعال).
  // منبع حقیقت «زمان آخرین فعالیت» است؛ پس رفرش قفل را دور نمی‌زند و کاربرِ در حال کار بیرون نمی‌افتد.
  // (`lockMin` در همان Promise.all بالا خوانده شد.)
  // ترمیمِ لمسِ کهنه برای نشستِ تازه، پیش از ارزیابی قفل (باگ انقضای فوری پس از ورود).
  await healFreshSessionActivity(user.id, lockMin).catch(() => {});
  const lockOn = user.rememberDevice ? false : await evaluateIdleLock(user.id, lockMin).catch(() => false);
  // غیبت طولانی → پایان نشست همین دستگاه و هدایت به صفحهٔ ورود
  // (نشست «به‌خاطرسپرده» = دستگاه شخصی؛ این دو قاعده روی آن اعمال نمی‌شود.)
  if (lockMin > 0 && !user.rememberDevice) {
    const reauthMin = await resolveReauthMinutes(lockMin).catch(() => 0);
    const away = reauthMin > 0 ? await idleMinutes(user.id).catch(() => null) : null;
    if (away != null && away >= reauthMin) {
      logReauthExpiry('student', away, reauthMin);
      await endCurrentSession().catch(() => {});
      redirect('/login?expired=1');
    }
  }

  return (
    <div className="app-page min-h-screen bg-slate-100 print:!bg-white flex flex-col" dir="rtl">
      {/* هدر دانشجو — **یک ردیف واحد**: هویت + چیپ‌های وضعیت + سوییچر‌ها.
          پیش‌تر چیپ‌ها ردیف دومِ جداگانه داشتند و با `flex-wrap` در عرض‌های
          میانی می‌شکستند. حالا همه در همان ردیفِ هویت‌اند؛ برای جا شدن در
          موبایل فقط فونت/فاصله‌ها کوچک می‌شوند و برچسب‌های غیرضروری پنهان
          می‌مانند — ردیف دوم ساخته نمی‌شود. */}
            {/* هدر دانشجو — دو ناحیهٔ واضح: (راست/شروع) هویت و زمینه، (چپ/پایان) وضعیت مهم + ابزارها.
          در دسکتاپ فقط ۱–۲ چیپ مهم (شماره دانشجویی، مالی) در هدر می‌ماند و فراداده‌های کم‌تکرار
          (نظام وظیفه، شمارهٔ ترم) به ناحیهٔ زمینه منتقل شده‌اند تا نوار چیپ روی دسکتاپ بریده نشود.
          هدر موبایل حفظ شده است. */}
      <header className="app-header bg-emerald-800 text-white print:hidden sticky top-0 z-40"><HeaderHeightSync />
        <div className="max-w-[var(--portal-shell-max)] mx-auto flex flex-nowrap items-center gap-1 sm:gap-2 px-2 sm:px-4 py-1.5 sm:py-2 min-w-0">
          {/* ناحیهٔ راست: هویت/زمینه */}
          <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2">
            {/* جای‌بین برای دکمهٔ منوی شناور «منو» (StudentNav: fixed top-3 right-3) — فقط موبایل */}
            <div aria-hidden className="w-20 shrink-0 lg:hidden" />

            <UserAvatar userId={user.id} hasPhoto={!!userRow?.photoKey} name={user.name} className="w-6 h-6 sm:w-8 sm:h-8 shrink-0" fallbackClass="bg-emerald-700" />

            <div className="min-w-0 shrink-0 max-w-[42%] sm:max-w-[18rem] lg:max-w-[22rem]">
              <p className="truncate text-3xs sm:text-sm font-extrabold leading-tight">
                <span className="hidden sm:inline">خوش‌آمدی </span>
                {firstName}
                <span className="hidden sm:inline"> عزیز <span aria-hidden>👋</span></span>
              </p>
              {(levelTitle || me?.entryYear) && (
                <p className="hidden lg:block truncate text-3xs font-bold text-emerald-200 leading-tight">
                  {levelTitle || '—'} · ورودی {me?.entryYear ?? '—'}
                </p>
              )}
              {/* فرادادهٔ کم‌تکرار — فقط دسکتاپ، خارج از نوار چیپ تا بریده نشود */}
              <p className="hidden lg:block truncate text-3xs text-emerald-100/90 leading-tight">
                {userRow?.gender !== 'FEMALE' ? <>وضعیت نظام: <b className="font-bold text-white">{me?.militaryStatus || 'ثبت نشده'}</b> · </> : null}
                ترم تحصیلی: <b className="font-bold text-white">{(studentTermOrdinal ?? me?.currentTermNo ?? 0).toLocaleString('fa-IR')}</b>
              </p>
            </div>

            {/* چیپ‌های وضعیت — موبایل: اسکرول افقی مانند قبل. دسکتاپ: فقط ۲ چیپ مهم، بدون بریده‌شدن. */}
            <div className="header-chips-scroll flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto sm:gap-1 text-3xs sm:text-2xs lg:overflow-visible">
              <span
                title="شماره دانشجویی"
                className="inline-flex min-w-0 shrink items-center gap-0.5 sm:gap-1 rounded-md sm:rounded-lg bg-white/10 border border-white/20 px-1 sm:px-1.5 py-0.5 font-bold text-white"
              >
                <span className="hidden sm:inline"><span aria-hidden>🎓</span> شماره دانشجویی:</span>
                <span className="sm:hidden" aria-hidden>🎓</span>
                <b className="truncate font-mono font-black" dir="ltr">{me?.studentCode ?? '—'}</b>
              </span>
              <span
                title={financialLabel}
                className="inline-flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1 rounded-md sm:rounded-lg bg-emerald-500/20 border border-emerald-400/30 px-1 sm:px-1.5 py-0.5 font-bold text-emerald-100 lg:max-w-[22rem] lg:flex-none"
              >
                <span className="shrink-0" aria-hidden>💳</span>
                <span className="hidden sm:inline shrink-0">مالی:</span>
                <b className="min-w-0 truncate font-black text-white">{financialLabel}</b>
              </span>
              {/* فرادادهٔ کم‌تکرار — فقط موبایل/تبلت (در دسکتاپ به ناحیهٔ زمینه منتقل شده) */}
              {userRow?.gender !== 'FEMALE' && (
                <span className="hidden md:inline-flex lg:hidden shrink-0 items-center gap-1 rounded-lg bg-teal-500/20 border border-teal-400/30 px-1.5 py-0.5 font-bold text-teal-100">
                  <span aria-hidden>🪖</span>
                  <b className="font-black text-white">{me?.militaryStatus || 'ثبت نشده'}</b>
                </span>
              )}
              <span className="inline-flex lg:hidden shrink-0 items-center gap-0.5 sm:gap-1 rounded-md sm:rounded-lg bg-indigo-500/20 border border-indigo-400/30 px-1 sm:px-1.5 py-0.5 font-bold text-indigo-100">
                <span className="hidden sm:inline"><span aria-hidden>📚</span> ترم:</span>
                <span className="sm:hidden" aria-hidden>📚</span>
                <b className="font-black text-white">
                  {(studentTermOrdinal ?? me?.currentTermNo ?? 0).toLocaleString('fa-IR')}
                </b>
              </span>
            </div>
          </div>

            {/* نشان دانشگاه — در موبایل پنهان */}
            {universityLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={universityLogoUrl}
                alt="نشان دانشگاه"
                className="hidden sm:block w-8 h-8 rounded-lg bg-white object-contain p-0.5 shadow-inner shrink-0"
              />
            ) : (
              <div className="hidden sm:flex w-8 h-8 rounded-lg bg-emerald-600 items-center justify-center text-base shadow-inner shrink-0" title="دانشگاه" aria-hidden>
                🎓
              </div>
            )}
          {/* ناحیهٔ چپ: ابزارها (فقط دسکتاپ؛ موبایل داخل منو) */}
          <div className="hidden lg:flex shrink-0 items-center gap-0.5">
            <NotificationBell />
            <TermSwitcher
              terms={termScope.terms}
              selectedId={termScope.selectedId}
            />
            <PanelSwitcher
              roles={user.roles}
              current="student"
              permissionCount={permissionCount}
              siblings={siblings}
            />
            <HeaderActions helpHref="/help/student" pdfHref="/help/pdfs/student.pdf" />
          </div>
        </div>
      </header>

      {/* بدنه دو ستونه دسکتاپ: سایدبارِ مشترکِ پورتال (از `lg`) + محتوای اصلی.
          زیر `lg` سایدبار پنهان است و همان نوار پایین/شیتِ موبایل کار می‌کند. */}
      <div className="mx-auto flex w-full max-w-[var(--portal-shell-max)] flex-1 items-start gap-4 p-3 pb-24 sm:p-6 lg:gap-6 lg:pb-10">
        <PortalNav
          groups={studentNavGroups}
          surface="student"
          help={{ href: '/help/student', label: 'راهنمای دانشجو' }}
        />

        {/* محتوای اصلی صفحه */}
        <main
          id="main"
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-x-hidden scroll-mt-[var(--app-header-h)] print:!overflow-visible print:!px-0 print:!pb-2"
        >
          {/* دکمهٔ بازگشت به کارتابل دانشجو — روی همهٔ زیرصفحه‌ها (نه خودِ /student).
              در موبایل مفیدتر است: سایدبار پنهان است و تنها راه قبلی نوار پایین بود. */}
          <BackToDashboard href="/student" label="بازگشت به کارتابل دانشجو" wrapClassName="mb-2 lg:hidden" />
          {children}
        </main>
      </div>

      {/* نوار ناوبری پایین فقط برای موبایل */}
      <StudentNav
        isPostgraduate={isPostgraduate}
        terms={termScope.terms}
        selectedId={termScope.selectedId}
        roles={user.roles}
        permissionCount={permissionCount}
        siblings={siblings}
      />
      {/* همگام‌سازی محتوای آفلاین دانشجو + نشانگر قطعی اتصال (P2-1) */}
      <PwaOfflineSync />
      <SessionLock name={user.name} timeoutMin={user.rememberDevice ? 0 : lockMin} initialLocked={lockOn} />
      {/* تور آشناییِ نخستین ورود — فقط صفحهٔ /student و فقط یک بار (نسخهٔ v1). */}
      <RoleTour surface="student" />
    </div>
  );
}
