import { requireStaffEvalRole, listStaffEvalOfferings, listStaffEvalPeriods, getStaffEvaluationBreakdown } from '@/lib/evaluation-staff-server';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getEvaluationWindow } from '@/lib/evaluation-window';
import { submitStaffEvaluationAction } from './actions';
import StaffEvalForm from './StaffEvalForm';

export const dynamic = 'force-dynamic';

function toFaDate(d: Date | null): string {
  if (!d) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);
  } catch {
    return d.toISOString();
  }
}

export default async function AdminEvaluationStaffPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; periodId?: string; offeringId?: string; source?: string }>;
}) {
  const user = await requireStaffEvalRole();
  const sp = (await searchParams) ?? {};
  const uni = await getCurrentUniversity();

  const [periods, offerings] = await Promise.all([
    listStaffEvalPeriods(uni.id),
    listStaffEvalOfferings(uni.id),
  ]);

  const selectedPeriodId = Number(sp.periodId || '') || (periods.find((p) => p.isActive === 1)?.id ?? periods[0]?.id ?? 0);
  const selectedOfferingId = Number(sp.offeringId || '') || (offerings[0]?.id ?? 0);
  const selectedPeriod = periods.find((p) => p.id === selectedPeriodId) ?? null;
  const defaultSource = sp.source === 'DEP_HEAD' ? 'DEP_HEAD' : 'VICE_EDU';

  const windowStatus = await getEvaluationWindow(uni.id, selectedPeriod?.termId ?? null);

  const report = selectedPeriodId && selectedOfferingId
    ? await getStaffEvaluationBreakdown({ periodId: selectedPeriodId, offeringId: selectedOfferingId })
    : null;

  const periodOptions = periods.map((p) => ({
    id: p.id,
    label: `${p.title}${p.termTitle ? ` (${p.termTitle})` : ''}${p.isActive === 1 ? ' — فعال' : ''}`,
  }));
  const offeringOptions = offerings.map((o) => ({
    id: o.id,
    label: `${o.courseTitle}${o.professorName ? ` — ${o.professorName}` : ''}${o.termTitle ? ` (${o.termTitle})` : ''}`,
  }));

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h1 className="text-lg font-black text-slate-900">ورودی ارزشیابی همکاران</h1>
        <p className="mt-1 text-xs leading-6 text-slate-600">
          این صفحه برای ثبت ارزشیابی توسط معاون آموزش/مدیر گروه است. هویت پاسخ‌دهنده محرمانه است و در هیچ بخشی نمایش داده نمی‌شود.
        </p>
        <div className="mt-2 text-xs text-slate-600">
          <span className="font-bold">وضعیت پنجره ارزشیابی: </span>
          <span className={windowStatus.open ? 'text-emerald-700' : 'text-amber-700'}>{windowStatus.message}</span>
        </div>
      </div>

      {sp.msg && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">✓ {sp.msg}</p>}
      {sp.err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">⚠ {sp.err}</p>}

      <StaffEvalForm
        action={submitStaffEvaluationAction}
        periods={periodOptions}
        offerings={offeringOptions}
        defaultPeriodId={selectedPeriodId || undefined}
        defaultOfferingId={selectedOfferingId || undefined}
        defaultSource={defaultSource}
      />

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-800">گزارش چندمنبعی ارزشیابی</h2>
            <p className="mt-1 text-xs text-slate-500">تفکیک نتایج به‌صورت ناشناس بر اساس منبع (بدون نمایش هویت پاسخ‌دهنده).</p>
          </div>
        </div>

        <form method="get" className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-xs font-bold text-slate-700">
            <span className="block">دوره</span>
            <select name="periodId" defaultValue={selectedPeriodId || ''} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              {periodOptions.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-bold text-slate-700">
            <span className="block">ارائه درسی</span>
            <select name="offeringId" defaultValue={selectedOfferingId || ''} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              {offeringOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <div className="flex items-end">
            <button className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200" type="submit">
              نمایش گزارش
            </button>
          </div>
        </form>

        {report ? (
          <div className="mt-4 space-y-3">
            <div className="text-xs text-slate-600">
              <span className="font-bold">ارائه انتخاب‌شده: </span>
              <span>{report.offeringLabel}</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <caption className="sr-only">گزارش چندمنبعی ارزشیابی</caption>
                <thead>
                  <tr className="border-b text-right text-slate-500">
                    <th scope="col" className="p-2">منبع</th>
                    <th scope="col" className="p-2">تعداد پاسخ‌دهنده (ناشناس)</th>
                    <th scope="col" className="p-2">تعداد پاسخ</th>
                    <th scope="col" className="p-2">میانگین امتیاز</th>
                    <th scope="col" className="p-2">وزن منبع</th>
                  </tr>
                </thead>
                <tbody>
                  {report.breakdown.map((row) => (
                    <tr key={row.source} className="border-b last:border-0">
                      <td className="p-2 font-bold text-slate-800">{row.sourceLabel}</td>
                      <td className="p-2 text-slate-700">{row.respondentCount}</td>
                      <td className="p-2 text-slate-700">{row.responseCount}</td>
                      <td className="p-2 text-slate-700">{row.averageScore == null ? '—' : row.averageScore.toFixed(2)}</td>
                      <td className="p-2 text-slate-700">
                        {row.weight.toFixed(2)}
                        {row.isDefaultWeight ? <span className="text-3xs text-slate-400"> (پیش‌فرض)</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {report.triangulation.available ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                  <span>
                    <span className="font-bold">نمرهٔ ترکیبی (مثلث‌سازی): </span>
                    {report.triangulation.finalScore == null ? '—' : report.triangulation.finalScore.toFixed(2)}
                  </span>
                  <span>
                    <span className="font-bold">تعداد پاسخ واردشده به محاسبه: </span>
                    {report.triangulation.totalResponses}
                  </span>
                  <span>
                    <span className="font-bold">تفکیک ۲۰٪ بالا: </span>
                    {report.triangulation.top20Applied ? 'اعمال شده' : 'اعمال نشده'}
                  </span>
                </div>
                <p className="mt-1">{report.triangulation.note}</p>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                <span className="font-bold">وضعیت مثلث‌سازی (triangulation): </span>
                <span>مسدود (blocked) — {report.triangulation.note}</span>
              </div>
            )}
          </div>
        ) : (
          <p className="mt-3 text-xs text-slate-500">برای مشاهده گزارش، دوره و ارائه را انتخاب کنید.</p>
        )}
      </div>

      <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3 text-2xs text-slate-500">
        <div>نقش کاربر: {user.roles.join('، ')}</div>
        <div>دوره انتخاب‌شده: {selectedPeriod ? `${selectedPeriod.title} (${toFaDate(selectedPeriod.startDate)} تا ${toFaDate(selectedPeriod.endDate)})` : '—'}</div>
        <div>یادداشت فنی: گزارش چندمنبعی با هستهٔ مثلث‌سازی (evaluation-triangulation-core) محاسبه می‌شود و فقط تعداد پاسخ‌دهندگان نمایش داده می‌شود؛ هویت پاسخ‌دهنده هرگز در گزارش نمی‌آید.</div>
      </div>
    </div>
  );
}

