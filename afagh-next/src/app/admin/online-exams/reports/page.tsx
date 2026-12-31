import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { ALLOWED } from '@/lib/online-exam-access';
import { formatJalaliDateTime } from '@/lib/calendar';
import { EXAM_TYPE_LABELS, STATUS_LABELS } from '@/lib/online-exam-labels';
import { parsePositiveFilterId } from '@/lib/online-exam-monitor-report';
import { getExamMonitorReport, listMonitorReportExams } from '@/lib/online-exam-monitor-report-server';
import MonitorReportView from './MonitorReportView';

export const dynamic = 'force-dynamic';

const statusClass = (s: string) =>
  s === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-800'
    : s === 'PENDING_APPROVAL' ? 'bg-sky-100 text-sky-800'
      : s === 'RUNNING' ? 'bg-indigo-100 text-indigo-800'
        : s === 'CLOSED' ? 'bg-slate-200 text-slate-700'
          : s === 'ARCHIVED' ? 'bg-slate-200 text-slate-500'
            : 'bg-amber-100 text-amber-800';

/**
 * گزارش پایش آزمون‌های آنلاین — نمای ادمین/آموزش/استاد، کاملاً فقط-خواندنی.
 *
 * 🔒 فهرست آزمون‌ها در `listMonitorReportExams` به دانشگاه فعال (fail-closed) و
 * برای استاد به درس‌های خودش محدود است؛ گزارش هر آزمون در `getExamMonitorReport`
 * از `loadExamForUser` عبور می‌کند. فیلترها: ترم، درس، استاد.
 * این صفحه هیچ فرم POST، Server Action یا دکمهٔ تغییری ندارد.
 */
export default async function OnlineExamMonitorReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole(ALLOWED);
  const sp = await searchParams;

  const filters = {
    termId: parsePositiveFilterId(sp.termId),
    courseId: parsePositiveFilterId(sp.courseId),
    professorId: parsePositiveFilterId(sp.professorId),
  };
  const examId = parsePositiveFilterId(sp.examId);

  const listRes = await listMonitorReportExams(user, filters);
  const reportRes = examId != null ? await getExamMonitorReport(user, examId) : null;

  const buildHref = (targetExamId?: number) => {
    const qs = new URLSearchParams();
    if (targetExamId != null) qs.set('examId', String(targetExamId));
    if (filters.termId != null) qs.set('termId', String(filters.termId));
    if (filters.courseId != null) qs.set('courseId', String(filters.courseId));
    if (filters.professorId != null) qs.set('professorId', String(filters.professorId));
    const s = qs.toString();
    return `/admin/online-exams/reports${s ? `?${s}` : ''}`;
  };

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">گزارش پایش آزمون‌های آنلاین</h1>
          <p className="text-xs text-slate-500">
            فقط خواندنی — آمار حضور/غیاب، غایبین، بدون بارگذاری سؤال/بدون پاسخ، مغایرت سؤال/نمره و وضعیت قفل/پایان؛ بدون هیچ عملیات تغییر داده.
          </p>
        </div>
        <Link prefetch={false} href="/admin/online-exams"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
          آزمون‌های آنلاین
        </Link>
      </div>

      {!listRes.ok && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{listRes.error}</div>
      )}

      {listRes.ok && (
        <>
          {/* ── فیلتر ترم / درس / استاد (GET، فقط خواندنی) ── */}
          <form method="get" action="/admin/online-exams/reports"
            className="grid grid-cols-1 items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-4">
            <div className="text-2xs text-slate-500 md:col-span-4">
              دامنهٔ دانشگاه: <span className="font-bold text-slate-700">{listRes.university.title}</span>
              <span className="mr-2 text-slate-400">— فقط آزمون‌ها و دادهٔ همین دانشگاه نمایش داده می‌شود.</span>
            </div>
            <label className="block text-2xs font-bold text-slate-600">
              ترم
              <select name="termId" defaultValue={filters.termId == null ? '' : String(filters.termId)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs">
                <option value="">همهٔ ترم‌ها</option>
                {listRes.filterOptions.terms.map(t => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </select>
            </label>
            <label className="block text-2xs font-bold text-slate-600">
              درس
              <select name="courseId" defaultValue={filters.courseId == null ? '' : String(filters.courseId)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs">
                <option value="">همهٔ درس‌ها</option>
                {listRes.filterOptions.courses.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.title}{c.code ? ` (${c.code})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-2xs font-bold text-slate-600">
              استاد
              <select name="professorId" defaultValue={filters.professorId == null ? '' : String(filters.professorId)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs">
                <option value="">همهٔ استادها</option>
                {listRes.filterOptions.professors.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit"
                className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white hover:bg-sky-800">
                اعمال فیلتر
              </button>
              <Link prefetch={false} href="/admin/online-exams/reports"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
                حذف فیلترها
              </Link>
            </div>
          </form>

          {/* ── فهرست آزمون‌های هم‌دامنه ── */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-right text-xs">
              <caption className="sr-only">فهرست آزمون‌های هم‌دامنه</caption>
              <thead>
                <tr className="bg-slate-100 text-slate-600">
                  <th scope="col" className="p-2.5">آزمون</th>
                  <th scope="col" className="p-2.5">درس / گروه</th>
                  <th scope="col" className="p-2.5">ترم</th>
                  <th scope="col" className="p-2.5">استاد</th>
                  <th scope="col" className="p-2.5">وضعیت</th>
                  <th scope="col" className="p-2.5">سؤال</th>
                  <th scope="col" className="p-2.5">ثبت‌نامی</th>
                  <th scope="col" className="p-2.5">تلاش</th>
                  <th scope="col" className="p-2.5">در حال اجرا</th>
                  <th scope="col" className="p-2.5 text-center">گزارش</th>
                </tr>
              </thead>
              <tbody>
                {listRes.rows.map(e => (
                  <tr key={e.id} className={`border-b border-slate-100 hover:bg-slate-50 ${examId === e.id ? 'bg-sky-50/60' : ''}`}>
                    <th scope="row" className="p-2.5 font-bold text-slate-800 text-right">
                      {e.title}
                      <div className="text-2xs font-normal text-slate-400">
                        {e.startAt ? formatJalaliDateTime(e.startAt) : 'بدون زمان شروع'}
                      </div>
                    </th>
                    <td className="p-2.5 text-2xs text-slate-600">
                      {e.courseTitle}{e.courseCode ? ` (${e.courseCode})` : ''} · گروه {e.groupNumber}
                    </td>
                    <td className="p-2.5 text-2xs text-slate-600">{e.termTitle}</td>
                    <td className="p-2.5 text-2xs text-slate-600">{e.professorName ?? '—'}</td>
                    <td className="p-2.5">
                      <span className={`rounded px-1.5 py-0.5 text-2xs font-bold ${statusClass(e.status)}`}>
                        {STATUS_LABELS[e.status] ?? e.status}
                      </span>
                    </td>
                    <td className={`p-2.5 text-2xs font-bold ${e.questionCount === 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                      {e.questionCount}
                    </td>
                    <td className="p-2.5 text-2xs text-slate-700">{e.enrolled}</td>
                    <td className="p-2.5 text-2xs text-slate-700">{e.attempts}</td>
                    <td className="p-2.5 text-2xs text-slate-700">{e.inProgress}</td>
                    <td className="p-2.5 text-center">
                      <Link prefetch={false} href={buildHref(e.id)}
                        className="font-bold text-sky-700 hover:underline">
                        مشاهدهٔ گزارش
                      </Link>
                    </td>
                  </tr>
                ))}
                {listRes.rows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="p-8 text-center text-slate-400">
                      آزمونی با این فیلترها در دامنهٔ دانشگاه فعال پیدا نشد.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="text-2xs text-slate-400">
            نوع آزمون‌ها: {[...new Set(listRes.rows.map(r => EXAM_TYPE_LABELS[r.examType] ?? r.examType))].join(' · ') || '—'}
          </div>
        </>
      )}

      {/* ── گزارش تفصیلی آزمون انتخاب‌شده ── */}
      {examId != null && reportRes && !reportRes.ok && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {reportRes.error}
        </div>
      )}
      {reportRes && reportRes.ok && <MonitorReportView report={reportRes.report} />}
      {examId == null && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-xs text-slate-500">
          برای مشاهدهٔ غایبین، آمار حضور/غیاب، مغایرت سؤال/نمره و وضعیت قفل/پایان، از ستون «گزارش» یک آزمون را انتخاب کنید.
        </div>
      )}
    </div>
  );
}
