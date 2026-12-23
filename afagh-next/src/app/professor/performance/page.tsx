import { getStaffByUser, requireRole } from '@/lib/auth';
import { formatJalaliDate } from '@/lib/calendar';
import { getProfessorPerformance } from '@/lib/professor-performance';
import Link from 'next/link';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

const fa = (n: number | null) => (n == null ? '—' : n.toLocaleString('fa-IR'));

/** نوار مقایسهٔ «من» با «میانگین همکاران» — هر دو عدد از پایگاه داده می‌آیند */
function CompareBar({ label, mine, peers, unit, max }: { label: string; mine: number | null; peers: number | null; unit: string; max: number }) {
  const w = (v: number | null) => `${Math.max(2, Math.min(100, ((v ?? 0) / max) * 100))}%`;
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-slate-600">{label}</span>
        <span className="font-bold text-indigo-700">{fa(mine)}{unit} (شما) · {fa(peers)}{unit} (میانگین همکاران)</span>
      </div>
      <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-200">
        <div className="h-3 rounded-full bg-indigo-600" style={{ width: w(mine) }} />
        {peers != null && (
          <div className="absolute top-0 h-3 w-0.5 bg-slate-700" style={{ insetInlineStart: w(peers) }} title={`میانگین همکاران: ${fa(peers)}${unit}`} />
        )}
      </div>
    </div>
  );
}

function Kpi({ icon, value, title, sub, tone = 'text-indigo-950' }: { icon: string; value: string; title: string; sub?: string; tone?: string }) {
  return (
    <div className="card space-y-1 rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm">
      <span className="text-2xl">{icon}</span>
      <p className={`font-mono text-2xl font-black ${tone}`}>{value}</p>
      <p className="text-xs font-bold text-slate-700">{title}</p>
      {sub && <p className="text-2xs text-slate-500">{sub}</p>}
    </div>
  );
}

/**
 * کارنامهٔ عملکرد استاد — کاملاً زنده.
 * همهٔ اعداد از `getProfessorPerformance` (کوئری‌های تجمیعی روی PostgreSQL و
 * کش گزارش BI) می‌آیند؛ مقایسه‌ها با «میانگین واقعی همکاران» در همان ترم است،
 * نه با عدد ثابت.
 */
export default async function ProfessorPerformancePage({ embedded = false }: { embedded?: boolean } = {}) {
  const user = await requireRole(['PROFESSOR']);
  const me = await getStaffByUser(user.id);
  if (!me) {
    return <div className="p-6 text-rose-400" dir="rtl">پروندهٔ پرسنلی شما یافت نشد؛ با اداره کارگزینی تماس بگیرید.</div>;
  }

  let perf;
  try {
    perf = await getProfessorPerformance(me.id);
  } catch (err) {
    return <div className="p-6 text-rose-400" dir="rtl">{(err as Error).message}</div>;
  }

  const badgeTone = {
    DIAMOND: 'bg-cyan-300 text-slate-950',
    GOLD: 'bg-amber-400 text-slate-950',
    SILVER: 'bg-slate-300 text-slate-900',
    BRONZE: 'bg-orange-300 text-slate-950',
  }[perf.badge.level];

  return (
    <div className="space-y-4" dir="rtl">
      {/* سربرگ — همان تمِ ویترینِ داشبورد استاد (روشن/تیره) */}
      {!embedded && (
        <PanelHero
          tone="indigo"
          icon="📈"
          eyebrow="کارتابل استاد"
          title="کارنامهٔ عملکرد"
          subtitle={
            <>
              {perf.fullName}
              {perf.academicRank ? ` — ${perf.academicRank}` : ''}
              {perf.departmentName ? ` · ${perf.departmentName}` : ''}
              {' '}· کد پرسنلی <b className="font-mono">{perf.staffCode}</b>
              {' '}· ترم {perf.term}{perf.period ? ` · دورهٔ ارزشیابی: ${perf.period}` : ''}
            </>
          }
          chips={
            <>
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-2xs font-bold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                کارنامهٔ عملکرد و شفافیت تدریس
              </span>
              <span className={`rounded-full px-2.5 py-0.5 text-2xs font-bold ${badgeTone}`}>{perf.badge.title}</span>
            </>
          }
        >
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-2 text-center ring-1 ring-inset ring-slate-200/60 dark:border-slate-700 dark:bg-slate-800/70 dark:ring-slate-700/70">
            <span className="block text-3xs font-bold text-slate-500">رتبهٔ ارزشیابی در میان اساتید دارای کلاس</span>
            <p className="mt-0.5 text-sm font-black text-amber-600 dark:text-amber-300">
              {perf.peers.evalRank ? `مقام ${fa(perf.peers.evalRank)} از ${fa(perf.peers.count)}` : 'هنوز ارزشیابی نشده‌اید'}
            </p>
            <p className="text-3xs text-emerald-700 dark:text-emerald-300">
              {perf.peers.responseRank
                ? `سرعت پاسخگویی به پرونده‌ها: مقام ${fa(perf.peers.responseRank)} از ${fa(perf.peers.responders)}`
                : 'پروندهٔ مختومه‌ای برای سنجش سرعت پاسخگویی ندارید'}
            </p>
          </div>
        </PanelHero>
      )}
      {/* KPIها */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Kpi
          icon="⚡" value={fa(perf.desk.mttrHours) + ' ساعت'} title="میانگین زمان رسیدگی به پرونده‌ها"
          sub={perf.peers.avgMttrHours != null ? `میانگین همکاران: ${fa(perf.peers.avgMttrHours)} ساعت` : 'دادهٔ مقایسه‌ای نداریم'}
        />
        <Kpi
          icon="⏱️" value={`${fa(perf.desk.slaOnTimePercent)}٪`} title="پایبندی به مهلت پاسخگویی"
          sub={perf.desk.slaBreached > 0 ? `${fa(perf.desk.slaBreached)} مورد نقض/ارجاع` : 'بدون نقض مهلت'}
          tone={perf.desk.slaOnTimePercent != null && perf.desk.slaOnTimePercent >= perf.desk.slaTarget ? 'text-emerald-700' : 'text-rose-700'}
        />
        <Kpi
          icon="📦" value={`${fa(perf.desk.resolvedThisMonth)} پرونده`} title="مختومه‌شدهٔ این ماه"
          sub={perf.desk.growthPercent != null
            ? `${perf.desk.growthPercent >= 0 ? '↑' : '↓'} ${fa(Math.abs(perf.desk.growthPercent))}٪ نسبت به ماه قبل (${fa(perf.desk.resolvedPrevMonth)})`
            : `ماه قبل: ${fa(perf.desk.resolvedPrevMonth)}`}
        />
        <Kpi
          icon="⭐" value={`★ ${fa(perf.desk.csat)}`} title="رضایت مراجعان"
          sub={perf.desk.reviews > 0 ? `بر پایهٔ ${fa(perf.desk.reviews)} نظر ثبت‌شده` : 'نظری ثبت نشده است'}
          tone="text-amber-500"
        />
      </div>

      {/* تدریس، جلسات، نمرات */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="card space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-black text-slate-900 whitespace-nowrap"><span aria-hidden="true">📚</span> بار تدریس ترم</h2>
            <span className="text-xs font-bold text-slate-500 whitespace-nowrap">{fa(perf.teaching.offerings)} کلاس · {fa(perf.teaching.students)} دانشجو</span>
          </div>
          <div className="flex justify-between gap-2 text-xs text-slate-600"><span className="shrink-0">کد‌ها</span><b className="min-w-0 truncate font-mono text-left" title={perf.teaching.courses.join('، ') || '—'}>{perf.teaching.courses.join('، ') || '—'}</b></div>
        </div>

        <div className="card space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="min-w-0 truncate text-sm font-black text-slate-900"><span aria-hidden="true">🗓️</span> جلسات کلاس برگزارشده</h2>
            <span className="shrink-0 font-mono text-sm font-black text-emerald-700 whitespace-nowrap">{fa(perf.sessions.held)}</span>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
            <span className="whitespace-nowrap">برگزارنشده: <b className="font-mono text-rose-600">{fa(perf.sessions.absent)}</b></span>
            <span className="whitespace-nowrap">جبرانی: <b className="font-mono">{fa(perf.sessions.makeUp)}</b></span>
            <span className="whitespace-nowrap">نرخ: <b className={`font-mono ${perf.sessions.heldRate != null && perf.sessions.heldRate >= perf.sessions.holdTarget ? 'text-emerald-700' : 'text-amber-600'}`}>{fa(perf.sessions.heldRate)}٪</b></span>
          </div>
        </div>

        <div className="card space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="min-w-0 truncate text-sm font-black text-slate-900"><span aria-hidden="true">📝</span> وضعیت نمرات ثبت‌شده</h2>
            <span className="shrink-0 font-mono text-sm font-black text-emerald-700 whitespace-nowrap">{fa(perf.grades.entered)}</span>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
            <span className="whitespace-nowrap">در انتظار: <b className="font-mono text-rose-600">{fa(perf.grades.pending)}</b></span>
            <span className="whitespace-nowrap">اعتراض باز: <b className="font-mono">{fa(perf.grades.appealsOpen)}</b></span>
            <span className="whitespace-nowrap">مهلت: <b className="font-mono">{perf.grades.deadline ? formatJalaliDate(perf.grades.deadline) : '—'}</b></span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
            <div className={`h-2 rounded-full ${perf.grades.pending === 0 && perf.grades.total > 0 ? 'bg-emerald-600' : 'bg-amber-500'}`}
              style={{ width: `${Math.max(2, perf.grades.completionPercent ?? 0)}%` }} />
          </div>
        </div>
      </div>

      {/* مقایسه با همکاران + ارزشیابی */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="card space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-sm font-black text-slate-900"><span aria-hidden="true">📈</span> مقایسهٔ شما با میانگین همکاران (ترم جاری)</h2>
          <div className="space-y-3">
            <CompareBar label="پایبندی به مهلت پاسخگویی" mine={perf.desk.slaOnTimePercent} peers={perf.peers.avgSlaOnTimePercent} unit="٪" max={100} />
            <CompareBar label="نمرهٔ ارزشیابی دانشجویان" mine={perf.evaluation.score} peers={perf.peers.avgEvalScore} unit="" max={5} />
            <CompareBar label="نرخ برگزاری جلسات" mine={perf.sessions.heldRate} peers={perf.sessions.holdTarget} unit="٪" max={100} />
          </div>
          <p className="text-2xs leading-relaxed text-slate-500">
            خط عمودی تیره روی هر نوار، میانگین واقعی {fa(perf.peers.count)} استاد دارای کلاس در همین ترم است.
            {perf.evaluation.respondents > 0 ? ` نمرهٔ ارزشیابی شما از ${fa(perf.evaluation.respondents)} پاسخ دانشجویی محاسبه شده است.` : ''}
          </p>
          <Link prefetch={false} href="/professor/performance-evaluation?tab=evaluation" className="inline-block rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-slate-800">
            
            <span aria-hidden="true">📈</span> کارنامهٔ تفصیلی ارزشیابی
          </Link>
        </div>

        {/* پاداش بهره‌وری — وقتی واجد شرایط نیست جمع می‌شود (بازخورد کاربر) */}
        <details className="card group rounded-2xl border border-slate-800 bg-slate-900 p-4 text-white shadow-sm" open={perf.incentive.eligible}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
            <h2 className="flex min-w-0 items-center gap-2 text-sm font-black text-amber-400">
              <span aria-hidden="true">🏆</span>
              <span className="truncate">مشوق بهره‌وری آموزشی</span>
            </h2>
            <span className={`shrink-0 text-xs font-bold ${perf.incentive.eligible ? 'text-emerald-400' : 'text-slate-400'}`}>
              {perf.incentive.eligible ? `✓ واجد ${fa(perf.incentive.percent)}٪` : '✗ واجد شرایط نیستید'}
            </span>
          </summary>
          <div className="mt-3 space-y-3">
            <p className="text-xs leading-relaxed text-slate-300">
              طبق تنظیمات سامانه، اساتیدی که هم‌زمان پایبندی به مهلت پاسخگویی بالای {fa(perf.desk.slaTarget)}٪، نمرهٔ ارزشیابی
              بالای {fa(perf.evaluation.evalTarget)}، نرخ برگزاری جلسات بالای {fa(perf.sessions.holdTarget)}٪ و
              نمرهٔ ثبت‌نشدهٔ صفر داشته باشند، مشمول {fa(perf.incentive.percent)}٪ ضریب ترجیحی در حق‌الزحمهٔ پایان‌ترم می‌شوند.
            </p>
            <ul className="space-y-1 text-xs">
              {(perf.incentive.eligible ? ['همهٔ شاخص‌ها در محدودهٔ هدف هستند'] : perf.incentive.reasons).map((r) => (
                <li key={r} className={perf.incentive.eligible ? 'text-emerald-400' : 'text-amber-300'}>
                  {perf.incentive.eligible ? '✓' : '•'} {r}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2">
              <span className={`text-xs font-bold ${perf.incentive.eligible ? 'text-emerald-400' : 'text-slate-400'}`}>
                {perf.incentive.eligible ? `✓ واجد دریافت ${fa(perf.incentive.percent)}٪ ضریب ترجیحی` : '✗ فعلاً واجد شرایط نیستید'}
              </span>
              <Link prefetch={false} href="/professor/finance-documents" className="inline-flex min-h-[44px] items-center rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-extrabold text-white shadow hover:bg-indigo-700">
                <span aria-hidden="true">💼</span>&nbsp;قرارداد و امور پرسنلی
              </Link>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
