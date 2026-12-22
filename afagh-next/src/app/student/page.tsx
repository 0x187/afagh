import { and, eq, inArray } from 'drizzle-orm';
import {
  course_offerings,
  courses,
  degree_level_configs,
  enrollments,
  staff,
  users,
  virtual_classrooms,
} from '@/db/schema';
import { db } from '@/db';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { getTermScope } from '@/lib/term-scope';
import {
  buildProfNameMap,
  distinctIds,
  resolveDashboardTerm,
} from '@/lib/student-dashboard-helpers';
import { isDemoStudentUser } from '@/lib/demo-accounts';
import MessengerOnboardBanner from '@/components/MessengerOnboardBanner';
import AnnouncementsBanner from '@/components/AnnouncementsBanner';
import PanelHero from '@/components/PanelHero';
import Icon from '@/components/ui/Icon';
import { getActiveAnnouncementsFor } from '@/lib/announcements';
import { listInboxForUser } from '@/lib/message-center';
import Link from 'next/link';
import { DemoDashboard } from './demo-sections';

export const dynamic = 'force-dynamic';

export default async function StudentDashboardPage() {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return <p className="card p-6 text-center text-slate-500">پروندهٔ دانشجویی یافت نشد.</p>;

  const [termScope, demo, activeAnnouncements, levelRows] = await Promise.all([
    getTermScope(me.universityId),
    isDemoStudentUser(user.id),
    getActiveAnnouncementsFor(me.universityId ?? null, 'STUDENT').catch(() => []),
    // مقطع تحصیلی — برای اینکه کاشی‌های «استاد راهنما / پایان‌نامه» فقط به
    // دانشجوی ارشد و دکتری نشان داده شوند (کاردانی/کارشناسی پایان‌نامه ندارند).
    me.degreeLevelId
      ? db
          .select({ title: degree_level_configs.title, isGraduate: degree_level_configs.isGraduate })
          .from(degree_level_configs)
          .where(eq(degree_level_configs.id, me.degreeLevelId))
          .limit(1)
      : Promise.resolve([] as { title: string | null; isGraduate: number | null }[]),
  ]);
  const level = levelRows?.[0];
  const isPostgraduate =
    level?.isGraduate === 1 ||
    (level?.isGraduate == null && /ارشد|دکتری|تکمیلی/.test(level?.title ?? ''));
  const { filteredTerm, term } = resolveDashboardTerm(termScope);

  if (demo) {
    return <DemoDashboard name={user.name} filteredTermTitle={filteredTerm?.title ?? null} />;
  }

  const [
    currentEnrollments,
    inboxPreview,
  ] = await Promise.all([
    term
      ? db
        .select({
          enrollmentId: enrollments.id,
          offeringId: enrollments.offeringId,
          code: courses.code,
          title: courses.title,
          units: courses.units,
          courseType: courses.courseType,
          group: course_offerings.groupNumber,
          professorId: course_offerings.professorId,
          emergencyWithdrawal: enrollments.emergencyWithdrawal,
          status: enrollments.status,
        })
        .from(enrollments)
        .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
        .innerJoin(courses, eq(courses.id, course_offerings.courseId))
        .where(
          and(
            eq(enrollments.studentId, me.id),
            eq(course_offerings.termId, term.id),
            inArray(enrollments.status, ['REGISTERED', 'FINALIZED', 'WAITLISTED', 'PENDING_COUNCIL', 'DROPPED'])
          )
        )
      : Promise.resolve([]),
    // پیش‌نمایش صندوق پیام برای «وظیفهٔ بعدی» و آمار ویترین (P1-2/P1-4) —
    // فقط شمارش خوانده‌نشده لازم است، پس صفحه‌اول با اندازهٔ ۱ گرفته می‌شود.
    me.universityId
      ? listInboxForUser(user.id, me.universityId, 1, 1).catch(() => null)
      : Promise.resolve(null),
  ]);

  const professorIds = distinctIds(currentEnrollments.map(c => c.professorId));

  const [profUsers, liveVirtualClasses] = await Promise.all([
    professorIds.length > 0
      ? db
        .select({
          staffId: staff.id,
          firstName: users.firstName,
          lastName: users.lastName,
        })
        .from(staff)
        .innerJoin(users, eq(users.id, staff.userId))
        .where(inArray(staff.id, professorIds))
      : Promise.resolve([]),
    term && currentEnrollments.length > 0
      ? db
        .select({
          id: virtual_classrooms.id,
          courseTitle: courses.title,
          meetingId: virtual_classrooms.bbbMeetingId,
          isRunning: virtual_classrooms.isRunning,
          currentAttendanceCount: virtual_classrooms.currentAttendanceCount,
          professorId: course_offerings.professorId,
        })
        .from(virtual_classrooms)
        .innerJoin(course_offerings, eq(course_offerings.id, virtual_classrooms.courseOfferingId))
        .innerJoin(courses, eq(courses.id, course_offerings.courseId))
        .where(
          and(
            eq(course_offerings.termId, term.id),
            inArray(course_offerings.id, currentEnrollments.map(c => c.offeringId))
          )
        )
      : Promise.resolve([]),
  ]);

  const profMap = buildProfNameMap(profUsers);

  // جمعِ واحد‌های ترمِ جاری — برای ویترینِ بالای صفحه (درس‌های حذف‌شده شمرده نمی‌شوند)
  const activeEnrollments = currentEnrollments.filter(c => c.status !== 'DROPPED');
  const unitsSum = activeEnrollments.reduce((s, c) => s + (Number(c.units) || 0), 0);
  const unreadCount = inboxPreview?.unreadCount ?? 0;
  const runningVc = liveVirtualClasses.find(v => v.isRunning);
  const waitlistedCount = activeEnrollments.filter(c => c.status === 'WAITLISTED').length;

  return (
    <div className="space-y-6 animate-in fade-in">
      {/* ── ویترینِ صفحهٔ اول ──
          پیش‌تر صفحه مستقیم با شبکهٔ «دسترسی سریع» شروع می‌شد و هیچ سربرگی
          نداشت؛ حالا نام/نیمسال/تعداد درس و واحد در یک بلوکِ واحد می‌آید تا
          صفحهٔ اولِ کارتابل دانشجو هم‌تراز سه کارتابل دیگر باشد. */}
      <PanelHero
        tone="emerald"
        icon={<Icon emoji="🎓" className="h-7 w-7" />}
        eyebrow="کارتابل دانشجو"
        title={`سلام ${user.name.split(' ')[0]}`}
        subtitle={
          term?.title
            ? `نیمسال ${term.title} — درس‌ها، وضعیت مالی و خدمات آموزشی شما یک‌جا`
            : 'برای شما نیمسال فعالی ثبت نشده است؛ با آموزش تماس بگیرید.'
        }
        stats={[
          { label: 'درس این ترم', value: activeEnrollments.length.toLocaleString('fa-IR') },
          { label: 'واحد', value: unitsSum.toLocaleString('fa-IR') },
          ...(unreadCount > 0
            ? [{ label: 'پیام خوانده‌نشده', value: unreadCount.toLocaleString('fa-IR'), tone: 'text-rose-600' }]
            : []),
        ]}
      />

      {/* اعلان‌های زمان‌بندی‌شدهٔ فعال دانشگاه (P1-06) */}
      <AnnouncementsBanner items={activeAnnouncements} />

      {/* وظیفهٔ بعدی (نقشهٔ موبایل P1-2): مهم‌ترین کارِ بازِ دانشجو در یک
          نوار — کلاسِ زنده، پیامِ خوانده‌نشده یا درسِ در فهرست انتظار. */}
      {(runningVc || unreadCount > 0 || waitlistedCount > 0) && (
        <div className="card flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 sm:p-4">
          <p className="min-w-0 max-w-[70ch] text-sm font-bold text-emerald-950">
            <span aria-hidden="true">📌 </span>وظیفهٔ بعدی:{' '}
            {runningVc ? (
              <>کلاس <span dir="auto" className="font-black">«{runningVc.courseTitle}»</span> هم‌اکنون در حال برگزاری است.</>
            ) : unreadCount > 0 ? (
              <>{unreadCount.toLocaleString('fa-IR')} پیام خوانده‌نشده در صندوق پیام‌های شما هست.</>
            ) : (
              <>{waitlistedCount.toLocaleString('fa-IR')} درس در فهرست انتظار انتخاب واحد دارید.</>
            )}
          </p>
          <Link prefetch={false}
            href={runningVc ? '/student/virtual-classes' : unreadCount > 0 ? '/student/messages' : '/student/enroll'}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white transition hover:bg-emerald-800"
          >
            {runningVc ? 'ورود به کلاس' : unreadCount > 0 ? 'مشاهدهٔ پیام‌ها' : 'پیگیری انتخاب واحد'}
          </Link>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. QUICK ACTION SERVICE PORTAL (میز دسترسی سریع به امکانات) */}
      {/* ========================================================================= */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-black text-slate-900 text-sm sm:text-base flex items-center gap-2">
              <span>دسترسی سریع به درگاه‌ها و خدمات آموزشی</span>
            </h2>
            <p className="hidden sm:block text-2xs text-slate-500 mt-0.5">برای ورود به هر خدمت، روی کارت مربوطه بزنید.</p>
          </div>
          <span className="hidden sm:inline text-xs text-slate-500 font-bold">سامانه یکپارچهٔ آفاق</span>
        </div>

        <div className="grid grid-cols-4 sm:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-4">
          <Link prefetch={false}
            href="/student/enroll"
            className="card p-2.5 sm:p-4 bg-white hover:bg-emerald-50/50 border border-slate-200 hover:border-emerald-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Icon emoji="🛒" className="h-5 w-5" />
              </div>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-emerald-900 transition">
                انتخاب واحد
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">ثبت و مدیریت درس‌های این ترم</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>

          <Link prefetch={false}
            href="/student/exam-card"
            className="card p-2.5 sm:p-4 bg-white hover:bg-teal-50/50 border border-slate-200 hover:border-teal-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-teal-100 text-teal-800 flex items-center justify-center text-xl group-hover:scale-110 transition-transform">
                <span aria-hidden="true">📇</span>
              </div>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-teal-900 transition">
                کارت آزمون
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">مشاهده برنامه و کارت ورود به جلسه</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>

          <Link prefetch={false}
            href="/student/enroll-confirm"
            className="card p-2.5 sm:p-4 bg-white hover:bg-lime-50/50 border border-slate-200 hover:border-lime-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-lime-100 text-lime-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Icon emoji="🖨️" className="h-5 w-5" />
              </div>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-lime-900 transition">
                تأییدیه
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">بررسی وضعیت تأیید انتخاب واحد</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>

          <Link prefetch={false}
            href="/student/transcript"
            className="card p-2.5 sm:p-4 bg-white hover:bg-indigo-50/50 border border-slate-200 hover:border-indigo-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-indigo-100 text-indigo-800 flex items-center justify-center text-xl group-hover:scale-110 transition-transform">
                <span aria-hidden="true">📜</span>
              </div>
              <span className="hidden sm:inline-flex text-3xs bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full font-bold">
                رسمی
              </span>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-indigo-900 transition">
                کارنامه
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">مشاهده نمرات و وضعیت تحصیلی</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>

          <Link prefetch={false}
            href="/student/virtual-classes"
            className="card p-2.5 sm:p-4 bg-white hover:bg-sky-50/50 border border-slate-200 hover:border-sky-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-sky-100 text-sky-800 flex items-center justify-center text-xl group-hover:scale-110 transition-transform">
                <span aria-hidden="true">💻</span>
              </div>
              <span className="hidden sm:inline-flex text-3xs bg-sky-100 text-sky-800 px-2 py-0.5 rounded-full font-bold animate-pulse">
                BBB زنده
              </span>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-sky-900 transition">
                کلاس آنلاین
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">ورود به کلاس برخط و مشاهده جلسات</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>

          <Link prefetch={false}
            href="/student/schedule"
            className="card p-2.5 sm:p-4 bg-white hover:bg-amber-50/50 border border-slate-200 hover:border-amber-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Icon emoji="📅" className="h-5 w-5" />
              </div>
              <span className="hidden sm:inline-flex text-3xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-bold">
                تقویم شمسی
              </span>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-amber-900 transition">
                برنامه و آزمون
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">برنامه هفتگی کلاس‌ها و امتحانات</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>

          <Link prefetch={false}
            href="/student/requests"
            className="card p-2.5 sm:p-4 bg-white hover:bg-purple-50/50 border border-slate-200 hover:border-purple-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-purple-100 text-purple-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Icon emoji="📋" className="h-5 w-5" />
              </div>
              <span className="hidden sm:inline-flex text-3xs bg-purple-100 text-purple-800 px-2 py-0.5 rounded-full font-bold">
                سجاد BPM
              </span>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-purple-900 transition">
                میز خدمات
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">ثبت و پیگیری درخواست‌های آموزشی</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>

          <Link prefetch={false}
            href="/student/chart"
            className="card p-2.5 sm:p-4 bg-white hover:bg-rose-50/50 border border-slate-200 hover:border-rose-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-rose-100 text-rose-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Icon emoji="🗺️" className="h-5 w-5" />
              </div>
              <span className="hidden sm:inline-flex text-3xs bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full font-bold">
                سرفصل‌ها
              </span>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-rose-900 transition">
                چارت درسی
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">مسیر گذراندن درس‌ها و پیشرفت</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>

          {isPostgraduate && (
            <>
              <Link prefetch={false}
                href="/student/thesis-supervisor"
                className="card p-2.5 sm:p-4 bg-white hover:bg-teal-50/50 border border-slate-200 hover:border-teal-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-teal-100 text-teal-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                    <Icon emoji="🧑‍🏫" className="h-5 w-5" />
                  </div>
                  <span className="hidden sm:inline-flex text-3xs bg-teal-100 text-teal-800 px-2 py-0.5 rounded-full font-bold">
                    تحصیلات تکمیلی
                  </span>
                </div>
                <div className="mt-3">
                  <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-teal-900 transition">
                    انتخاب استاد راهنما
                  </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">انتخاب استاد و پیگیری درخواست</p>
                  {/* توضیح در hover از طریق title */}
                </div>
              </Link>

              <Link prefetch={false}
                href="/student/thesis-proposal"
                className="card p-2.5 sm:p-4 bg-white hover:bg-violet-50/50 border border-slate-200 hover:border-violet-300 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-violet-100 text-violet-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                    <Icon emoji="🔬" className="h-5 w-5" />
                  </div>
                  <span className="hidden sm:inline-flex text-3xs bg-violet-100 text-violet-800 px-2 py-0.5 rounded-full font-bold">
                    پایان‌نامه
                  </span>
                </div>
                <div className="mt-3">
                  <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-violet-900 transition">
                    پایان‌نامه و پروپوزال
                  </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">ثبت و پیگیری پیشنهاد و پروپوزال</p>
                  {/* توضیح در hover از طریق title */}
                </div>
              </Link>
            </>
          )}

          <Link prefetch={false}
            href="/student/documents"
            className="card p-2.5 sm:p-4 bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-400 rounded-xl sm:rounded-2xl shadow-xs transition-all group flex flex-col justify-between"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-slate-100 text-slate-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Icon emoji="📁" className="h-5 w-5" />
              </div>
              <span className="hidden sm:inline-flex text-3xs bg-slate-100 text-slate-800 px-2 py-0.5 rounded-full font-bold">
                بایگانی
              </span>
              <span className="hidden sm:inline text-slate-300 group-hover:text-slate-500 transition text-sm shrink-0" aria-hidden="true">←</span>
            </div>
            <div className="mt-3">
              <h3 className="font-black text-slate-900 text-3xs sm:text-sm leading-tight group-hover:text-slate-900 transition">
                مدارک
              </h3>
              <p className="hidden sm:block text-2xs text-slate-500 mt-1 leading-4">دانلود و پیگیری مدارک</p>
              {/* توضیح در hover از طریق title */}
            </div>
          </Link>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 4. TODAY'S LIVE VIRTUAL CLASSES — کارت آزمون حذف شد: صفحهٔ اختصاصی */}
      {/* /student/exam-card از «دسترسی سریع» در دسترس است و تکرارش اینجا شلوغی بود. */}
      {/* ========================================================================= */}
      {/* بدنهٔ داشبورد در دسکتاپ ستون‌بندی می‌شود (نقشهٔ دسکتاپ P0-4):
          پیش‌ازاین `grid-cols-1` در تمام عرض‌ها بود و کارت‌ها در بدنهٔ
          ۱۶۰۰px تمام‌عرض می‌شدند و خطوط متن از ۸۰ نویسه می‌گذشتند.
          حالا در `xl` کلاس‌های آنلاین ۲ ستون و بنر پیام‌رسان ۱ ستون‌اند
          (در موبایل همان ترتیب تک‌ستونهٔ پیشین). */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* Virtual Classes Widget */}
        <div className="card bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-3.5 xl:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <span className="text-xl" aria-hidden="true">💻</span>
              <div>
                <h3 className="font-black text-slate-900 text-sm">
                  کلاس‌های آنلاین و جلسات وبینار LMS (امروز)
                </h3>
                <p className="max-w-[70ch] text-2xs text-slate-500">
                  اتصال مستقیم به سرور BigBlueButton دانشگاه با پروتکل امن SSO
                </p>
              </div>
            </div>
            <Link prefetch={false}
              href="/student/virtual-classes"
              className="text-xs font-bold text-sky-700 hover:text-sky-900 bg-sky-50 px-2.5 py-1 rounded-lg"
            >
              همه جلسات ←
            </Link>
          </div>

          <div className="space-y-2.5">
            {liveVirtualClasses.length === 0 ? (
              <p className="max-w-[70ch] text-xs text-slate-500 text-center py-3">
                جلسهٔ کلاس مجازی برای دروس {filteredTerm ? 'نیمسال انتخابی' : 'ترم جاری'} شما ثبت نشده است.
              </p>
            ) : (
              liveVirtualClasses.map((vc) => (
                <div
                  key={vc.id}
                  className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
                    vc.isRunning
                      ? 'bg-gradient-to-r from-sky-50 to-indigo-50/50 border-sky-200'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${vc.isRunning ? 'bg-emerald-500 animate-ping' : 'bg-amber-400'}`}></span>
                      <strong className="text-xs font-black text-slate-900">{vc.courseTitle}</strong>
                      {vc.isRunning && (
                        <span className="hidden sm:inline-flex text-3xs bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.5 rounded">
                          در حال برگزاری
                        </span>
                      )}
                    </div>
                    <p className="max-w-[70ch] text-2xs text-slate-600">
                      استاد: {vc.professorId ? profMap.get(vc.professorId) || 'نامشخص' : 'نامشخص'} · اتاق مجازی: {vc.meetingId}
                      {vc.isRunning && (vc.currentAttendanceCount ?? 0) > 0
                        ? ` · ${Number(vc.currentAttendanceCount).toLocaleString('fa-IR')} شرکت‌کننده فعال`
                        : ''}
                    </p>
                  </div>
                  <Link prefetch={false}
                    href="/student/virtual-classes"
                    className="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-black text-xs shadow-xs transition active:scale-95 whitespace-nowrap"
                  >
                    ورود به کلاس
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>
        {/* بنر اتصال پیام‌رسان — ستون سومِ شبکه در دسکتاپ و زیرِ کارت
            کلاس‌ها در موبایل (پایین صفحه می‌ماند تا محتوای اصلی را
            پایین نراند). */}
        <MessengerOnboardBanner />
      </div>

      {/* ─────────────────────────────────────────────────────────────
          بخش «دروس ثبت‌نام‌شدهٔ نیمسال + حذف اضطراری» به صفحهٔ انتخاب واحد
          (/student/enroll) منتقل شد تا صفحهٔ اول دانشجو شلوغ نشود.
          ───────────────────────────────────────────────────────────── */}

    </div>
  );
}
