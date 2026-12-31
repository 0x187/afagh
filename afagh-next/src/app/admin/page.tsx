import { Suspense } from 'react';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { course_offerings, courses, grade_change_log, process_definitions, student_requests, students, users } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getBool } from '@/lib/settings';
import { getCurrentUniversity } from '@/lib/university-scope';
import { groupedModules } from '@/lib/admin-modules';
import { ensureWorker, waitingRoomStats, warmupCapacities } from '@/lib/waitingRoom';
import { revalidatePath } from 'next/cache';
import Link from 'next/link';
import RequestActionButtons from './RequestActionButtons';
import InboxTableClient from './InboxTableClient';
import AdminMakeupRequestsCard from './AdminMakeupRequestsCard';
import PanelHero, { HeroStatsRow, HeroStatsSkeleton } from '@/components/PanelHero';
import { formatJalaliDateTime } from '@/lib/calendar';

async function warmupAction() {
 'use server';
 const u = await requireRole(['ADMIN']);
 if (!u.roles.includes('ADMIN')) return;
 ensureWorker();
 await warmupCapacities(true); // §۱۰۰۶: انتقال ظرفیت‌ها از DB به Redis
 revalidatePath('/admin');
}

export const dynamic = 'force-dynamic';

const ALL_ADMIN_ROLES = [
 'ADMIN',
 'EDU_EXPERT',
 'ARCHIVE_EXPERT',
 'FINANCE_EXPERT',
 'FINANCE',
 'MILITARY_OFFICER',
 'VAULT_MANAGER',
 'DEP_HEAD',
 'VICE_EDU',
];

const stFa: Record<string, string> = {
 SUBMITTED: 'ثبت‌شده',
 IN_REVIEW: 'در بررسی',
 APPROVED: 'تاییدشده',
 REJECTED: 'ردشده',
 RETURNED: 'بازگشتی',
};

const stColor: Record<string, string> = {
 SUBMITTED: 'bg-amber-100 text-amber-800 border border-amber-300 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
 IN_REVIEW: 'bg-sky-100 text-sky-800 border border-sky-300 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200',
 APPROVED: 'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
 REJECTED: 'bg-red-100 text-red-700 border border-red-300 dark:border-red-800 dark:bg-red-950 dark:text-red-200',
 RETURNED: 'bg-purple-100 text-purple-800 border border-purple-300 dark:border-purple-800 dark:bg-purple-950 dark:text-purple-200',
};

/** سرستون کارتابل: کلیک = nav با ?sort=col&dir=asc|desc (سورت سمت سرور) */
function InboxTh({
 label, col, sortKey, sortDir, href,
}: {
 label: string;
 col: string;
 sortKey: string | null;
 sortDir: 'asc' | 'desc';
 href: (col: string) => string;
}) {
 const active = sortKey === col;
 return (
 <th scope="col" className="p-2.5">
 {/* ⚠ `prefetch={false}` حیاتی است — این را حذف نکنید.
 Next.js App Router به‌طور پیش‌فرض هر <Link prefetch={false}> داخلِ viewport را
 prefetch می‌کند و هر prefetch یک **رندرِ کاملِ RSC** از همان صفحه است،
 با همهٔ کوئری‌های دیتابیس. این جدول ۵ سرستونِ مرتب‌سازی دارد، پس
 باز کردنِ /admin پنج رندرِ کاملِ موازی شلیک می‌کرد.
 اندازه‌گیریِ واقعی با HAR روی سرورِ تولید: چهار درخواست
 `?sort=track|name|proc|status` در یک میلی‌ثانیه، هر کدام ~۱.۱۶ ثانیه
 ⇒ حدود ۵ ثانیه کارِ سرور فقط برای prefetch. پیامدش این بود که یک
 endpoint بی‌هزینه مثلِ `/api/version` هم ۴.۲ ثانیه منتظر می‌ماند،
 چون سرور اشباع شده بود.
 مرتب‌سازی یک کنشِ صریحِ کاربر است، نه ناوبری؛ پیش‌واکشی‌اش هیچ سودی
 ندارد و فقط ظرفیتِ سرور را می‌سوزاند. */}
 <Link
 href={href(col)}
 prefetch={false}
 title="مرتب‌سازی"
 className={`font-bold hover:text-indigo-700 whitespace-nowrap ${active ? 'text-indigo-700' : ''}`}
 >
 {label}{' '}
 <span className="inline-block w-4 text-center">
 {active ? (sortDir === 'asc' ? '▲' : '▼') : <span className="opacity-30"><span aria-hidden="true">↕</span></span>}
 </span>
 </Link>
 </th>
 );
}

/* ─────────────────────────────────────────────────────────────────────────────
 اسکلتون‌های استریم — هم‌اندازه با محتوای واقعی تا هنگام پر شدنِ کارت‌ها
 چیدمان نپرد (بدون CLS).
 ───────────────────────────────────────────────────────────────────────────── */
function CardSkeleton({ lines = 2 }: { lines?: number }) {
 return (
 <div className="card">
 <div className="h-4 w-48 animate-pulse rounded bg-slate-200" />
 {Array.from({ length: lines }).map((_, i) => (
 <div key={i} className="mt-2 h-3 w-full animate-pulse rounded bg-slate-100" />
 ))}
 </div>
 );
}

function TableSkeleton() {
 return (
 <div className="card !p-0">
 <div className="border-b border-slate-100 px-4 py-3">
 <div className="h-4 w-64 animate-pulse rounded bg-slate-200" />
 <div className="mt-2 h-3 w-40 animate-pulse rounded bg-slate-100" />
 </div>
 <div className="space-y-2 p-4">
 {Array.from({ length: 6 }).map((_, i) => (
 <div key={i} className="h-8 w-full animate-pulse rounded bg-slate-100" />
 ))}
 </div>
 </div>
 );
}

export default async function AdminHome({
 searchParams,
}: {
 searchParams: Promise<{ sort?: string; dir?: string }>;
}) {
 const sp = await searchParams;
 const user = await requireRole(ALL_ADMIN_ROLES);
 const isEdu = user.roles.includes('ADMIN') || user.roles.includes('EDU_EXPERT');
 const { getUserPermissionCodes } = await import('@/lib/permissions-enforcer');
 const permissionCodes = await getUserPermissionCodes(user.id).catch(() => []);
 const groups = groupedModules(user.roles, permissionCodes);
 const moduleCount = groups.reduce((s, g) => s + g.modules.length, 0);

 // ── مرتب‌سازی ستونی کارتابل از URL (?sort=col&dir=asc|desc — پیش‌فرض: جدیدترین) ──
 const SORTABLE: Record<string, 'track' | 'name' | 'status' | 'created' | 'proc'> = {
 track: 'track', name: 'name', status: 'status', created: 'created', proc: 'proc',
 };
 const sortKey = SORTABLE[(sp.sort || '').trim()] ?? null;
 const sortDir: 'asc' | 'desc' = sp.dir === 'desc' ? 'desc' : 'asc';
 const sortHref = (col: string) => {
 if (sortKey !== col) return `/admin?sort=${col}&dir=asc`;
 if (sortDir === 'asc') return `/admin?sort=${col}&dir=desc`;
 return '/admin';
 };

 /* ⚡ معماریِ این صفحه — «رندرِ تدریجی» (Streaming):
 پیش‌تر همهٔ کوئری‌ها (آمار، کارتابل، نمراتِ زنده، Redis، کلاس جبرانی) با
 `await` پشتِ هم اجرا می‌شدند و تا پایانِ آخرین کوئری **هیچ چیز** رندر
 نمی‌شد؛ کاربر فقط اسکلتون می‌دید و صفحه «به‌شدت کند» حس می‌شد.
 حالا فقط بخشِ سبک (ویترین + کاشی‌های دسته) قبل از اولین flush محاسبه
 می‌شود و هر کارتِ سنگین داخل `<Suspense>` جدا استریم می‌شود: صفحه بلافاصله
 می‌آید و کارت‌ها یکی‌یکی پر می‌شوند. */
 return (
 <div className="space-y-5">
 {/* ═══ ویترینِ صفحهٔ اول ═══ */}
 <PanelHero
 tone="indigo"
 icon="🧭"
 eyebrow={undefined}
 title="داشبورد مدیریت جامع"
 subtitle={`${moduleCount.toLocaleString('fa-IR')} بخش در دسترسِ نقش شما — برای ورود به هر حوزه، دستهٔ مربوط را انتخاب کنید.`}
 statsSlot={
 isEdu ? (
 <Suspense fallback={<HeroStatsSkeleton count={5} />}>
 <HeroStatsSection />
 </Suspense>
 ) : undefined
 }
 />

 {/* ═══ دسته‌های کلی — کلیک = صفحهٔ کاشی‌های همان دسته ═══ */}
 <section>
 <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-4 auto-rows-fr">
 {groups.map(g => (
 <Link
 key={g.group.key}
 href={`/admin/c/${g.group.key}`}
 prefetch={false}
 className="group relative flex h-full flex-col justify-between gap-2 overflow-hidden rounded-xl border border-slate-200/80 bg-white p-3 text-start shadow-sm transition-all hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 focus-visible:ring-offset-2 sm:p-4"
 >
 <span aria-hidden className="pointer-events-none absolute inset-y-0 start-0 w-1 bg-indigo-500 opacity-0 transition-opacity group-hover:opacity-100" />
 <span className="flex items-start gap-2 sm:gap-3">
 <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white ring-1 ring-inset ring-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,.25)] transition-transform group-hover:scale-[1.03] [&>svg]:h-4 [&>svg]:w-4 sm:h-10 sm:w-10">
 {g.group.icon}
 </span>
 <span className="min-w-0">
 <span className="line-clamp-2 text-[13px] font-extrabold leading-snug text-slate-800 sm:text-sm">{g.group.title}</span>
 {/* توضیح در hover از طریق title */}
 </span>
 </span>
 <span>
 <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-3xs font-bold text-slate-700 ring-1 ring-inset ring-slate-200/70">
 {g.modules.length.toLocaleString('fa-IR')} بخش
 <span aria-hidden className="transition-transform group-hover:-translate-x-0.5">←</span>
 </span>
 </span>
 </Link>
 ))}
 </div>
 </section>

 {isEdu && (
 <>
 {/* کارتابل درخواست‌های کلاس جبرانی اساتید (کوئریِ سنگین — مستقل استریم می‌شود) */}
 <Suspense fallback={<CardSkeleton lines={3} />}>
 <AdminMakeupRequestsCard />
 </Suspense>

 {/* 🔴 فعالیت زندهٔ نمرات — چه کسی هم‌اکنون/اخیراً نمره تغییر داده است */}
 <Suspense fallback={null}>
 <GradeLiveSection roles={user.roles} />
 </Suspense>

 {/* وضعیت موتور صف Redis */}
 <Suspense fallback={<CardSkeleton lines={1} />}>
 <RedisSection />
 </Suspense>
 </>
 )}
 </div>
 );
}

/* ─────────────────────────────────────────────────────────────────────────────
 بخش‌های استریم‌شده — هر کدام مستقل، تا کندیِ یکی بقیه را معطل نکند.
 ───────────────────────────────────────────────────────────────────────────── */

/** آمارِ درخواست‌ها — داخل ویترین، با اسکلتونِ هم‌اندازه. */
async function HeroStatsSection() {
 const uniId = (await getCurrentUniversity()).id;
 const uniScope = or(eq(student_requests.universityId, uniId), isNull(student_requests.universityId));
 const counts = await db
 .select({ status: student_requests.status, n: sql<number>`count(*)::int` })
 .from(student_requests)
 .where(uniScope)
 .groupBy(student_requests.status)
 .catch(() => [] as { status: string; n: number }[]);
 const total = counts.reduce((s, c) => s + c.n, 0);

 return (
 <HeroStatsRow
 stats={[
 { label: 'کل درخواست‌ها', value: total.toLocaleString('fa-IR'), tone: 'text-indigo-700', title: 'همهٔ درخواست‌های ثبت‌شدهٔ این دانشگاه' },
 ...(['SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED'] as const).map(k => ({
 label: stFa[k],
 value: (counts.find(c => c.status === k)?.n ?? 0).toLocaleString('fa-IR'),
 title: `درخواست‌های ${stFa[k]}`,
 })),
 ]}
 />
 );
}

/** فعالیت زندهٔ نمرات — اگر از تنظیمات خاموش باشد یا نقش اجازه نداشته باشد، هیچ چیز رندر نمی‌شود. */
async function GradeLiveSection({ roles }: { roles: string[] }) {
 const canSee = roles.some(r => ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'].includes(r));
 if (!canSee) return null;
 const show = await getBool('GRADE_EDIT_NOTIFY_BOARD').catch(() => true);
 if (!show) return null;

 const uniId = (await getCurrentUniversity()).id;
 const rows = await db
 .select({
 actorFirst: users.firstName,
 actorLast: users.lastName,
 actorRole: grade_change_log.actorRole,
 studentCode: students.studentCode,
 courseTitle: courses.title,
 courseCode: courses.code,
 grade: grade_change_log.newGradeValue,
 at: grade_change_log.createdAt,
 })
 .from(grade_change_log)
 .leftJoin(users, eq(users.id, grade_change_log.actorUserId))
 .leftJoin(students, eq(students.id, grade_change_log.studentId))
 .leftJoin(course_offerings, eq(course_offerings.id, grade_change_log.offeringId))
 .leftJoin(courses, eq(courses.id, course_offerings.courseId))
 .where(and(
 sql`${grade_change_log.createdAt} > now() - interval '30 minutes'`,
 or(eq(students.universityId, uniId), isNull(students.universityId)),
 ))
 .orderBy(desc(grade_change_log.id))
 .limit(10)
 .catch(() => []);

 const gradeLive = rows.map(r => ({
 actor: `${r.actorFirst || ''} ${r.actorLast || ''}`.trim() || '—',
 role: r.actorRole,
 studentCode: r.studentCode || '—',
 course: r.courseTitle || r.courseCode || '—',
 grade: r.grade,
 at: r.at,
 }));

 return (
 <div className="card border-red-300">
 <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
 <h2 className="text-sm font-extrabold text-slate-900"><span aria-hidden="true">🔴</span> فعالیت زندهٔ نمرات</h2>
 <span className="ui-chip !border-red-200 !bg-red-50 !text-red-700 dark:!border-red-900 dark:!bg-red-950 dark:!text-red-200">
 {gradeLive.length} تغییر در ۳۰ دقیقهٔ اخیر
 </span>
 </div>
 {gradeLive.length === 0 ? (
 <p className="text-xs text-slate-400">در ۳۰ دقیقهٔ اخیر تغییری در نمرات ثبت نشده است.</p>
 ) : (
 <ul className="text-xs space-y-1.5">
 {gradeLive.map((g, i) => (
 <li key={i} className="flex flex-wrap items-center gap-x-2 border-b border-slate-100 pb-1.5">
 <b>{g.actor}</b>
 {g.role && <span className="text-slate-500">({g.role})</span>}
 <span>دانشجو <span className="font-mono" dir="ltr">{g.studentCode}</span></span>
 <span className="text-slate-600">{g.course}</span>
 <span>→ <b className="font-mono">{g.grade ?? '—'}</b></span>
 <span className="text-slate-400 mr-auto">
 {g.at ? formatJalaliDateTime(g.at) : ''}
 </span>
 </li>
 ))}
 </ul>
 )}
 </div>
 );
}

/** وضعیت صف انتخاب واحد — نمایش ساده و بدون اصطلاح فنی. */
async function RedisSection() {
 ensureWorker();
 const wr = await waitingRoomStats();
 return (
 <div className={'card flex flex-wrap items-center justify-between gap-3 ' + (wr.up ? 'border-emerald-300' : 'border-red-300')}>
 <div className="flex min-w-0 items-start gap-2.5">
 <span
 aria-hidden
 className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${wr.up ? 'bg-emerald-500' : 'bg-red-500'}`}
 style={wr.up ? { boxShadow: '0 0 0 4px rgba(16,185,129,.15)' } : { boxShadow: '0 0 0 4px rgba(239,68,68,.15)' }}
 />
 <div className="min-w-0">
 <h2 className="text-sm font-extrabold text-slate-900">وضعیت صف انتخاب واحد</h2>
 <p className="mt-0.5 text-2xs font-bold text-slate-500">
 {wr.up
 ? `فعال — ظرفیت ${wr.warmedOfferings.toLocaleString('fa-IR')} کلاس آماده است · ${wr.queueLength.toLocaleString('fa-IR')} درخواست در صف ثبت نهایی`
 : 'سرویس صف موقت در دسترس نیست؛ سامانه به‌صورت خودکار با روش پشتیبان ادامه می‌دهد.'}
 </p>
 </div>
 </div>
 <form action={warmupAction}>
 <button className="btn-primary !py-1.5 min-h-[44px] text-xs">به‌روزرسانی ظرفیت کلاس‌ها</button>
 </form>
 </div>
 );
}

  /** کارتابل رسیدگی — با جداسازی فعال/مختومه. */
  async function InboxSection({
    sortKey,
    sortDir,
    sortHref,
  }: {
    sortKey: string | null;
    sortDir: 'asc' | 'desc';
    sortHref: (col: string) => string;
  }) {
    const uniId = (await getCurrentUniversity()).id;
    const uniScope = or(eq(student_requests.universityId, uniId), isNull(student_requests.universityId));

    const orderBy = !sortKey
      ? [desc(student_requests.id)]
      : sortKey === 'track'
        ? (sortDir === 'asc' ? [student_requests.trackingCode] : [desc(student_requests.trackingCode)])
        : sortKey === 'name'
          ? (sortDir === 'asc' ? [users.lastName, users.firstName] : [desc(users.lastName), desc(users.firstName)])
          : sortKey === 'status'
            ? (sortDir === 'asc' ? [student_requests.status] : [desc(student_requests.status)])
            : sortKey === 'created'
              ? (sortDir === 'asc' ? [student_requests.createdAt] : [desc(student_requests.createdAt)])
              : (sortDir === 'asc' ? [process_definitions.title] : [desc(process_definitions.title)]);

    const inbox = await db
      .select({
        id: student_requests.id,
        track: student_requests.trackingCode,
        status: student_requests.status,
        created: student_requests.createdAt,
        formData: student_requests.formData,
        name: users.firstName,
        family: users.lastName,
        code: students.studentCode,
        procTitle: process_definitions.title,
      })
      .from(student_requests)
      .innerJoin(students, eq(students.id, student_requests.studentId))
      .innerJoin(users, eq(users.id, students.userId))
      .leftJoin(process_definitions, eq(process_definitions.id, student_requests.processId))
      .where(uniScope)
      .orderBy(...(orderBy as never[]))
      .limit(50)
      .catch(() => [] as any[]);

    const sortHeader = (
      <>
        <InboxTh label="کد رهگیری" col="track" sortKey={sortKey} sortDir={sortDir} href={sortHref} />
        <InboxTh label="دانشجو" col="name" sortKey={sortKey} sortDir={sortDir} href={sortHref} />
        <InboxTh label="موضوع / درس" col="proc" sortKey={sortKey} sortDir={sortDir} href={sortHref} />
        <InboxTh label="وضعیت" col="status" sortKey={sortKey} sortDir={sortDir} href={sortHref} />
        <InboxTh label="زمان" col="created" sortKey={sortKey} sortDir={sortDir} href={sortHref} />
        <th scope="col" className="p-2.5 text-left">اقدام شورا</th>
      </>
    );

    return <InboxTableClient rows={inbox as any[]} sortHeader={sortHeader} />;
  }
