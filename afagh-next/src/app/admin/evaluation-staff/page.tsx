import { requireStaffEvalRole, listStaffEvalOfferings, listStaffEvalPeriods, getStaffEvaluationBreakdown } from '@/lib/evaluation-staff-server';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getEvaluationWindow } from '@/lib/evaluation-window';
import { submitStaffEvaluationAction } from './actions';
import StaffEvalForm from './StaffEvalForm';

export const dynamic = 'force-dynamic';

function toFaDate(d: Date | null): string {
  if (!d) return 'â€”';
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
    label: `${p.title}${p.termTitle ? ` (${p.termTitle})` : ''}${p.isActive === 1 ? ' â€” ÙØ¹Ø§Ù„' : ''}`,
  }));
  const offeringOptions = offerings.map((o) => ({
    id: o.id,
    label: `${o.courseTitle}${o.professorName ? ` â€” ${o.professorName}` : ''}${o.termTitle ? ` (${o.termTitle})` : ''}`,
  }));

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h1 className="text-lg font-black text-slate-900">ÙˆØ±ÙˆØ¯ÛŒ Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ Ù‡Ù…Ú©Ø§Ø±Ø§Ù†</h1>
        <p className="mt-1 text-xs leading-6 text-slate-600">
          Ø§ÛŒÙ† ØµÙØ­Ù‡ Ø¨Ø±Ø§ÛŒ Ø«Ø¨Øª Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ ØªÙˆØ³Ø· Ù…Ø¹Ø§ÙˆÙ† Ø¢Ù…ÙˆØ²Ø´/Ù…Ø¯ÛŒØ± Ú¯Ø±ÙˆÙ‡ Ø§Ø³Øª. Ù‡ÙˆÛŒØª Ù¾Ø§Ø³Ø®â€ŒØ¯Ù‡Ù†Ø¯Ù‡ Ù…Ø­Ø±Ù…Ø§Ù†Ù‡ Ø§Ø³Øª Ùˆ Ø¯Ø± Ù‡ÛŒÚ† Ø¨Ø®Ø´ÛŒ Ù†Ù…Ø§ÛŒØ´ Ø¯Ø§Ø¯Ù‡ Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯.
        </p>
        <div className="mt-2 text-xs text-slate-600">
          <span className="font-bold">ÙˆØ¶Ø¹ÛŒØª Ù¾Ù†Ø¬Ø±Ù‡ Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ: </span>
          <span className={windowStatus.open ? 'text-emerald-700' : 'text-amber-700'}>{windowStatus.message}</span>
        </div>
      </div>

      {sp.msg && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">âœ“ {sp.msg}</p>}
      {sp.err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">âš  {sp.err}</p>}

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
            <h2 className="text-sm font-bold text-slate-800">Ú¯Ø²Ø§Ø±Ø´ Ú†Ù†Ø¯Ù…Ù†Ø¨Ø¹ÛŒ Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ</h2>
            <p className="mt-1 text-xs text-slate-500">ØªÙÚ©ÛŒÚ© Ù†ØªØ§ÛŒØ¬ Ø¨Ù‡â€ŒØµÙˆØ±Øª Ù†Ø§Ø´Ù†Ø§Ø³ Ø¨Ø± Ø§Ø³Ø§Ø³ Ù…Ù†Ø¨Ø¹ (Ø¨Ø¯ÙˆÙ† Ù†Ù…Ø§ÛŒØ´ Ù‡ÙˆÛŒØª Ù¾Ø§Ø³Ø®â€ŒØ¯Ù‡Ù†Ø¯Ù‡).</p>
          </div>
        </div>

        <form method="get" className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-xs font-bold text-slate-700">
            <span className="block">Ø¯ÙˆØ±Ù‡</span>
            <select name="periodId" defaultValue={selectedPeriodId || ''} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              {periodOptions.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-bold text-slate-700">
            <span className="block">Ø§Ø±Ø§Ø¦Ù‡ Ø¯Ø±Ø³ÛŒ</span>
            <select name="offeringId" defaultValue={selectedOfferingId || ''} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              {offeringOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <div className="flex items-end">
            <button className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200" type="submit">
              Ù†Ù…Ø§ÛŒØ´ Ú¯Ø²Ø§Ø±Ø´
            </button>
          </div>
        </form>

        {report ? (
          <div className="mt-4 space-y-3">
            <div className="text-xs text-slate-600">
              <span className="font-bold">Ø§Ø±Ø§Ø¦Ù‡ Ø§Ù†ØªØ®Ø§Ø¨â€ŒØ´Ø¯Ù‡: </span>
              <span>{report.offeringLabel}</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <caption className="sr-only">گزارش چندمنبعی ارزشیابی</caption>
                <thead>
                  <tr className="border-b text-right text-slate-500">
                    <th scope="col" className="p-2">Ù…Ù†Ø¨Ø¹</th>
                    <th scope="col" className="p-2">ØªØ¹Ø¯Ø§Ø¯ Ù¾Ø§Ø³Ø®â€ŒØ¯Ù‡Ù†Ø¯Ù‡ (Ù†Ø§Ø´Ù†Ø§Ø³)</th>
                    <th scope="col" className="p-2">ØªØ¹Ø¯Ø§Ø¯ Ù¾Ø§Ø³Ø®</th>
                    <th scope="col" className="p-2">Ù…ÛŒØ§Ù†Ú¯ÛŒÙ† Ø§Ù…ØªÛŒØ§Ø²</th>
                    <th scope="col" className="p-2">ÙˆØ²Ù† Ù…Ù†Ø¨Ø¹</th>
                  </tr>
                </thead>
                <tbody>
                  {report.breakdown.map((row) => (
                    <tr key={row.source} className="border-b last:border-0">
                      <td className="p-2 font-bold text-slate-800">{row.sourceLabel}</td>
                      <td className="p-2 text-slate-700">{row.respondentCount}</td>
                      <td className="p-2 text-slate-700">{row.responseCount}</td>
                      <td className="p-2 text-slate-700">{row.averageScore == null ? 'â€”' : row.averageScore.toFixed(2)}</td>
                      <td className="p-2 text-slate-700">
                        {row.weight.toFixed(2)}
                        {row.isDefaultWeight ? <span className="text-3xs text-slate-400"> (Ù¾ÛŒØ´â€ŒÙØ±Ø¶)</span> : null}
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
                    <span className="font-bold">Ù†Ù…Ø±Ù‡Ù” ØªØ±Ú©ÛŒØ¨ÛŒ (Ù…Ø«Ù„Ø«â€ŒØ³Ø§Ø²ÛŒ): </span>
                    {report.triangulation.finalScore == null ? 'â€”' : report.triangulation.finalScore.toFixed(2)}
                  </span>
                  <span>
                    <span className="font-bold">ØªØ¹Ø¯Ø§Ø¯ Ù¾Ø§Ø³Ø® ÙˆØ§Ø±Ø¯Ø´Ø¯Ù‡ Ø¨Ù‡ Ù…Ø­Ø§Ø³Ø¨Ù‡: </span>
                    {report.triangulation.totalResponses}
                  </span>
                  <span>
                    <span className="font-bold">ØªÙÚ©ÛŒÚ© Û²Û°Ùª Ø¨Ø§Ù„Ø§: </span>
                    {report.triangulation.top20Applied ? 'Ø§Ø¹Ù…Ø§Ù„ Ø´Ø¯Ù‡' : 'Ø§Ø¹Ù…Ø§Ù„ Ù†Ø´Ø¯Ù‡'}
                  </span>
                </div>
                <p className="mt-1">{report.triangulation.note}</p>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                <span className="font-bold">ÙˆØ¶Ø¹ÛŒØª Ù…Ø«Ù„Ø«â€ŒØ³Ø§Ø²ÛŒ (triangulation): </span>
                <span>Ù…Ø³Ø¯ÙˆØ¯ (blocked) â€” {report.triangulation.note}</span>
              </div>
            )}
          </div>
        ) : (
          <p className="mt-3 text-xs text-slate-500">Ø¨Ø±Ø§ÛŒ Ù…Ø´Ø§Ù‡Ø¯Ù‡ Ú¯Ø²Ø§Ø±Ø´ØŒ Ø¯ÙˆØ±Ù‡ Ùˆ Ø§Ø±Ø§Ø¦Ù‡ Ø±Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯.</p>
        )}
      </div>

      <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3 text-2xs text-slate-500">
        <div>Ù†Ù‚Ø´ Ú©Ø§Ø±Ø¨Ø±: {user.roles.join('ØŒ ')}</div>
        <div>Ø¯ÙˆØ±Ù‡ Ø§Ù†ØªØ®Ø§Ø¨â€ŒØ´Ø¯Ù‡: {selectedPeriod ? `${selectedPeriod.title} (${toFaDate(selectedPeriod.startDate)} ØªØ§ ${toFaDate(selectedPeriod.endDate)})` : 'â€”'}</div>
        <div>ÛŒØ§Ø¯Ø¯Ø§Ø´Øª ÙÙ†ÛŒ: Ú¯Ø²Ø§Ø±Ø´ Ú†Ù†Ø¯Ù…Ù†Ø¨Ø¹ÛŒ Ø¨Ø§ Ù‡Ø³ØªÙ‡Ù” Ù…Ø«Ù„Ø«â€ŒØ³Ø§Ø²ÛŒ (evaluation-triangulation-core) Ù…Ø­Ø§Ø³Ø¨Ù‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯ Ùˆ ÙÙ‚Ø· ØªØ¹Ø¯Ø§Ø¯ Ù¾Ø§Ø³Ø®â€ŒØ¯Ù‡Ù†Ø¯Ú¯Ø§Ù† Ù†Ù…Ø§ÛŒØ´ Ø¯Ø§Ø¯Ù‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯Ø› Ù‡ÙˆÛŒØª Ù¾Ø§Ø³Ø®â€ŒØ¯Ù‡Ù†Ø¯Ù‡ Ù‡Ø±Ú¯Ø² Ø¯Ø± Ú¯Ø²Ø§Ø±Ø´ Ù†Ù…ÛŒâ€ŒØ¢ÛŒØ¯.</div>
      </div>
    </div>
  );
}

