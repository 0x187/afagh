import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { listReviews } from '@/lib/supervisor-review-server';
import {
  SUPERVISOR_REVIEW_PANEL_ROLES,
  SUPERVISOR_REVIEW_STATUSES,
  SUPERVISOR_REVIEW_STATUS_LABELS,
  normalizeSupervisorReviewStatus,
  statusBadgeClass,
  statusLabel,
} from '@/lib/supervisor-review-core';
import { updateSupervisorReviewStatusAction, submitSupervisorReviewAction } from './actions';

export const dynamic = 'force-dynamic';

function faDate(d: Date | string | null | undefined) {
  if (!d) return 'â€”';
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return 'â€”';
  return new Intl.DateTimeFormat('fa-IR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export default async function SupervisorReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; status?: string; professor?: string; student?: string; universityId?: string }>;
}) {
  const user = await requireRole([...SUPERVISOR_REVIEW_PANEL_ROLES]);
  const sp = await searchParams;
  const statusFilter = normalizeSupervisorReviewStatus(sp.status);
  const professor = String(sp.professor ?? '').trim();
  const student = String(sp.student ?? '').trim();
  const universityId = user.universityId ?? (sp.universityId ? Number(sp.universityId) : null);

  const rows = await listReviews({
    universityId: universityId ?? null,
    status: statusFilter,
    professorName: professor || null,
    studentQuery: student || null,
    limit: 300,
  });

  return (
    <div className="space-y-4 p-4" dir="rtl">
      <div>
        <h1 className="text-lg font-black text-slate-900">Ø¨Ø§Ø²Ø¨ÛŒÙ†ÛŒ Ø§Ù†ØªØ®Ø§Ø¨ ÙˆØ§Ø­Ø¯ (Ø§Ø³ØªØ§Ø¯ Ø±Ø§Ù‡Ù†Ù…Ø§ / Ù…Ø¯ÛŒØ± Ú¯Ø±ÙˆÙ‡)</h1>
        <p className="mt-1 text-2xs leading-5 text-slate-500">
          Ø¨Ø±Ø±Ø³ÛŒ Ùˆ Ø«Ø¨Øª ÙˆØ¶Ø¹ÛŒØª Ø¨Ø§Ø²Ø¨ÛŒÙ†ÛŒ Ø«Ø¨Øªâ€ŒÙ†Ø§Ù…â€ŒÙ‡Ø§ÛŒ Ø¯Ø§Ù†Ø´Ø¬ÙˆÛŒØ§Ù†. Ø¨Ø±Ø§ÛŒ ÙˆØ¶Ø¹ÛŒØªâ€ŒÙ‡Ø§ÛŒ Â«Ø±Ø¯ Ø´Ø¯Ù‡Â» Ùˆ Â«Ù†ÛŒØ§Ø²Ù…Ù†Ø¯ Ø§ØµÙ„Ø§Ø­Â» Ø«Ø¨Øª ØªÙˆØ¶ÛŒØ­ Ø§Ù„Ø²Ø§Ù…ÛŒ Ø§Ø³Øª.
        </p>
      </div>

      {sp.msg && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
          {sp.msg}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <h2 className="text-sm font-black text-slate-800">ÙÛŒÙ„ØªØ±Ù‡Ø§</h2>
        <form method="get" className="flex flex-col gap-2 md:flex-row md:items-end">
          <label className="text-2xs font-bold text-slate-700">
            ÙˆØ¶Ø¹ÛŒØª
            <select name="status" defaultValue={statusFilter ?? ''} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="">Ù‡Ù…Ù‡</option>
              {SUPERVISOR_REVIEW_STATUSES.map((s) => (
                <option key={s} value={s}>{SUPERVISOR_REVIEW_STATUS_LABELS[s]}</option>
              ))}
            </select>
          </label>
          <label className="flex-1 text-2xs font-bold text-slate-700">
            Ù†Ø§Ù… Ø§Ø³ØªØ§Ø¯
            <input name="professor" defaultValue={professor} placeholder="Ø¬Ø³Øªâ€ŒÙˆØ¬ÙˆÛŒ Ù†Ø§Ù… Ø§Ø³ØªØ§Ø¯..." className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <label className="flex-1 text-2xs font-bold text-slate-700">
            Ø¯Ø§Ù†Ø´Ø¬Ùˆ (Ù†Ø§Ù…/Ø´Ù…Ø§Ø±Ù‡)
            <input name="student" defaultValue={student} placeholder="Ù†Ø§Ù… ÛŒØ§ Ø´Ù…Ø§Ø±Ù‡ Ø¯Ø§Ù†Ø´Ø¬ÙˆÛŒÛŒ..." className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white">Ø§Ø¹Ù…Ø§Ù„ ÙÛŒÙ„ØªØ±</button>
          <Link prefetch={false} href="/admin/supervisor-reviews" className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 text-center">Ù¾Ø§Ú© Ú©Ø±Ø¯Ù†</Link>
        </form>
      </section>

      <section className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
        <h2 className="text-sm font-black text-slate-900">Ø«Ø¨Øª Ø¨Ø§Ø²Ø¨ÛŒÙ†ÛŒ Ø¬Ø¯ÛŒØ¯ (Ø¨Ø± Ø§Ø³Ø§Ø³ Ø´Ù†Ø§Ø³Ù‡ Ø«Ø¨Øªâ€ŒÙ†Ø§Ù…)</h2>
        <p className="text-2xs text-slate-600">Ø§Ú¯Ø± Ø¨Ø±Ø§ÛŒ Ø«Ø¨Øªâ€ŒÙ†Ø§Ù… Ù‡Ù†ÙˆØ² Ø¨Ø§Ø²Ø¨ÛŒÙ†ÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ØŒ Ø§Ø² Ø§ÛŒÙ† ÙØ±Ù… Ø§Ø³ØªÙØ§Ø¯Ù‡ Ú©Ù†ÛŒØ¯. Ø´Ù†Ø§Ø³Ù‡Ù” Ø«Ø¨Øªâ€ŒÙ†Ø§Ù… (enrollmentId) Ø±Ø§ ÙˆØ§Ø±Ø¯ Ú©Ù†ÛŒØ¯.</p>
        <form action={submitSupervisorReviewAction} className="flex flex-col gap-2 md:flex-row md:items-end">
          <label className="text-2xs font-bold text-slate-700">
            Ø´Ù†Ø§Ø³Ù‡ Ø«Ø¨Øªâ€ŒÙ†Ø§Ù…
            <input name="enrollmentId" required inputMode="numeric" placeholder="Ù…Ø«Ù„Ø§Ù‹ 123" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <label className="text-2xs font-bold text-slate-700">
            ÙˆØ¶Ø¹ÛŒØª
            <select name="status" defaultValue="SUBMITTED" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              {SUPERVISOR_REVIEW_STATUSES.map((s) => (
                <option key={s} value={s}>{SUPERVISOR_REVIEW_STATUS_LABELS[s]}</option>
              ))}
            </select>
          </label>
          <label className="flex-1 text-2xs font-bold text-slate-700">
            ØªÙˆØ¶ÛŒØ­
            <input name="comment" placeholder="ØªÙˆØ¶ÛŒØ­ (Ø¨Ø±Ø§ÛŒ Ø±Ø¯/Ù†ÛŒØ§Ø²Ù…Ù†Ø¯ Ø§ØµÙ„Ø§Ø­ Ø§Ù„Ø²Ø§Ù…ÛŒ)" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <button type="submit" className="rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white">Ø«Ø¨Øª Ø¨Ø§Ø²Ø¨ÛŒÙ†ÛŒ</button>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-black text-slate-800">ÙÙ‡Ø±Ø³Øª Ø¨Ø§Ø²Ø¨ÛŒÙ†ÛŒâ€ŒÙ‡Ø§</h2>
          <span className="text-2xs text-slate-500">{rows.length} Ù…ÙˆØ±Ø¯</span>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-6 text-center text-xs text-slate-500">
            Ù…ÙˆØ±Ø¯ÛŒ ÛŒØ§ÙØª Ù†Ø´Ø¯.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-right text-2xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="p-2">Ø¯Ø§Ù†Ø´Ø¬Ùˆ</th>
                  <th className="p-2">Ø¯Ø±Ø³ / Ú¯Ø±ÙˆÙ‡</th>
                  <th className="p-2">Ø§Ø³ØªØ§Ø¯ Ø§Ø±Ø§Ø¦Ù‡â€ŒØ¯Ù‡Ù†Ø¯Ù‡</th>
                  <th className="p-2">ÙˆØ¶Ø¹ÛŒØª</th>
                  <th className="p-2">Ø¨Ø§Ø²Ø¨ÛŒÙ† / Ø²Ù…Ø§Ù†</th>
                  <th className="p-2">ØªÙˆØ¶ÛŒØ­</th>
                  <th className="p-2">ØªØºÛŒÛŒØ± ÙˆØ¶Ø¹ÛŒØª</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 align-top">
                    <td className="p-2">
                      <div className="font-bold text-slate-900">{r.studentName || 'â€”'}</div>
                      <div className="font-mono text-2xs text-slate-500" dir="ltr">{r.studentCode}</div>
                      <div className="text-2xs text-slate-400">enrollment #{r.enrollmentId}</div>
                    </td>
                    <td className="p-2">
                      <div className="font-bold text-slate-800">{r.courseTitle || 'â€”'}</div>
                      <div className="text-2xs text-slate-500">
                        <span dir="ltr">{r.courseCode || 'â€”'}</span>
                        {r.groupNumber ? ` Â· Ú¯Ø±ÙˆÙ‡ ${r.groupNumber}` : ''}
                        {r.termId ? ` Â· ØªØ±Ù… ${r.termId}` : ''}
                      </div>
                    </td>
                    <td className="p-2 text-slate-700">{r.professorName || 'â€”'}</td>
                    <td className="p-2">
                      <span className={`inline-flex rounded-full border px-2 py-0.5 text-2xs font-bold ${statusBadgeClass(r.status)}`}>
                        {statusLabel(r.status)}
                      </span>
                    </td>
                    <td className="p-2 text-slate-600">
                      <div>{r.reviewerName || 'â€”'}</div>
                      <div className="text-2xs text-slate-400">{faDate(r.updatedAt)}</div>
                    </td>
                    <td className="p-2 text-slate-700 max-w-[240px] whitespace-pre-wrap break-words">{r.comment || 'â€”'}</td>
                    <td className="p-2">
                      <form action={updateSupervisorReviewStatusAction} className="space-y-1.5 min-w-[220px]">
                        <input type="hidden" name="enrollmentId" value={r.enrollmentId} />
                        <select name="status" defaultValue={r.status} className="w-full rounded-lg border border-slate-300 px-2 py-1 text-2xs">
                          {SUPERVISOR_REVIEW_STATUSES.map((s) => (
                            <option key={s} value={s}>{SUPERVISOR_REVIEW_STATUS_LABELS[s]}</option>
                          ))}
                        </select>
                        <textarea name="comment" defaultValue={r.comment ?? ''} rows={2} placeholder="ØªÙˆØ¶ÛŒØ­..." className="w-full rounded-lg border border-slate-300 px-2 py-1 text-2xs" />
                        <button type="submit" className="w-full rounded-lg bg-emerald-700 px-2 py-1 text-2xs font-bold text-white hover:bg-emerald-800">
                          Ø°Ø®ÛŒØ±Ù‡ ØªØºÛŒÛŒØ±
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-2xs text-slate-400">
        Ù†Ú©ØªÙ‡: Ø§ÛŒÙ† ØµÙØ­Ù‡ Ø¨Ø±Ø§ÛŒ Ù†Ù‚Ø´â€ŒÙ‡Ø§ÛŒ {SUPERVISOR_REVIEW_PANEL_ROLES.join('ØŒ ')} Ø¯Ø± Ø¯Ø³ØªØ±Ø³ Ø§Ø³Øª. Ø«Ø¨Øª Ø¨Ø§Ø²Ø¨ÛŒÙ†ÛŒ ØªÙˆØ³Ø· Ø§Ø³ØªØ§Ø¯ ÙÙ‚Ø· Ø±ÙˆÛŒ Ø§Ø±Ø§Ø¦Ù‡â€ŒÙ‡Ø§ÛŒ Ø®ÙˆØ¯Ø´ Ø¯Ø± Ø§ÛŒÙ† Ù†Ø³Ø®Ù‡ Ø¨Ù‡ Ù¾Ù†Ù„ Ø§Ø¯Ù…ÛŒÙ† Ù…Ø­Ø¯ÙˆØ¯ Ø´Ø¯Ù‡ Ø§Ø³Øª (Ù†ÛŒØ§Ø²Ù…Ù†Ø¯ Ø§ØªØµØ§Ù„ Ø¬Ø±ÛŒØ§Ù† Ø§Ø³ØªØ§Ø¯).
      </p>
    </div>
  );
}

