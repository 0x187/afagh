import { desc, eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { academic_terms } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { sortTermsChronologically } from '@/lib/term-scope';
import { getCurrentUniversity } from '@/lib/university-scope';
import {
  addEvaluationQuestionAction,
  createEvaluationFormAction,
  createEvaluationPeriodAction,
  createFormAssignmentAction,
  deleteEvaluationFormAction,
  deleteEvaluationQuestionAction,
  deleteFormAssignmentAction,
  listEvaluationBankData,
  listEvaluationPeriods,
  toggleEvaluationPeriodAction,
} from './actions';
import DeletePeriodButton from './DeletePeriodButton';
import JalaliDateTimeField from '@/components/JalaliDateTimeField';
import { toJalali, faDigits } from '@/lib/calendar';
import {
  EVALUATION_TARGET_LABELS,
  QUESTION_TYPE_LABELS,
  publicationStatusLabel,
  questionTypeLabel,
  targetLabel,
} from '@/lib/evaluation-bank-core';

export const dynamic = 'force-dynamic';

/** Date â†’ Ù…Ù‚Ø¯Ø§Ø± ÙˆØ±ÙˆØ¯ÛŒ `datetime-local` Ø¨Ù‡ ÙˆÙ‚Øª ØªÙ‡Ø±Ø§Ù† (UTC+3:30) */
const toLocalInput = (d: Date): string =>
  new Date(d.getTime() + 3.5 * 3600 * 1000).toISOString().slice(0, 16);

/** ØªØ§Ø±ÛŒØ®/Ø³Ø§Ø¹Øª â†’ Ù†Ù…Ø§ÛŒØ´ Ø´Ù…Ø³ÛŒ Ø¨Ù‡ ÙˆÙ‚Øª ØªÙ‡Ø±Ø§Ù† (Ø¨Ø¯ÙˆÙ† ÙˆØ§Ø¨Ø³ØªÚ¯ÛŒ Ø¨Ù‡ ICU). */
const fmt = (d: Date | null): string => {
  if (!d) return 'â€”';
  try {
    const t = new Date(d.getTime() + 3.5 * 3600 * 1000); // ØªÙ‡Ø±Ø§Ù† = UTC+3:30
    const { jy, jm, jd } = toJalali(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
    const hh = String(t.getUTCHours()).padStart(2, '0');
    const mi = String(t.getUTCMinutes()).padStart(2, '0');
    return faDigits(`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')} - ${hh}:${mi}`);
  } catch {
    return d.toISOString();
  }
};

type TabKey = 'periods' | 'bank' | 'assign';

const TAB_LABELS: Record<TabKey, string> = {
  periods: 'Ø¯ÙˆØ±Ù‡â€ŒÙ‡Ø§ÛŒ Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ',
  bank: 'Ø¨Ø§Ù†Ú© Ø³Ø¤Ø§Ù„',
  assign: 'ØªØ®ØµÛŒØµ ÙØ±Ù…',
};

function normalizeTab(value?: string): TabKey {
  if (value === 'bank' || value === 'assign') return value;
  return 'periods';
}

export default async function AdminEvaluationsPage({
  searchParams,
}: {
  // Next.js 15/16: `searchParams` ÛŒÚ© Promise Ø§Ø³Øª.
  searchParams: Promise<{ msg?: string; err?: string; tab?: string }>;
}) {
  await requireRole(['ADMIN']);
  const sp = (await searchParams) ?? {};
  const tab = normalizeTab(sp.tab);
  const uni = await getCurrentUniversity();

  const terms = sortTermsChronologically(
    await db
      .select({ id: academic_terms.id, termCode: academic_terms.termCode, title: academic_terms.title })
      .from(academic_terms)
      .where(or(eq(academic_terms.universityId, uni.id), isNull(academic_terms.universityId)))
      .orderBy(desc(academic_terms.id)),
  );

  const { rows: periods } = await listEvaluationPeriods();
  const bank = await listEvaluationBankData();
  const now = new Date();
  const defaultStart = toLocalInput(now);
  const defaultEnd = toLocalInput(new Date(now.getTime() + 7 * 24 * 3600 * 1000));

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h1 className="text-lg font-black text-slate-900">Ù¾Ù†Ø¬Ø±Ù‡Ù” Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ Ø§Ø³Ø§ØªÛŒØ¯ Ùˆ Ú©Ù„Ø§Ø³â€ŒÙ‡Ø§</h1>
        <p className="mt-1 text-xs leading-6 text-slate-600">
          Ù…Ø¯ÛŒØ±ÛŒØª Ø¯ÙˆØ±Ù‡â€ŒÙ‡Ø§ÛŒ ÙØ¹Ø§Ù„ØŒ Ø¨Ø§Ù†Ú© Ø³Ø¤Ø§Ù„ Ùˆ ØªØ®ØµÛŒØµ ÙØ±Ù…â€ŒÙ‡Ø§ÛŒ Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ. Ø¨Ø¯ÙˆÙ† Ø¯ÙˆØ±Ù‡Ù” ÙØ¹Ø§Ù„ØŒ Ù¾Ø§Ø³Ø®â€ŒÚ¯ÙˆÛŒÛŒ Ø¯Ø§Ù†Ø´Ø¬Ùˆ Ø¨Ø³ØªÙ‡ Ø§Ø³Øª.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {(Object.keys(TAB_LABELS) as TabKey[]).map((key) => {
            const active = tab === key;
            return (
              <a
                key={key}
                href={`/admin/evaluations?tab=${key}`}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  active ? 'bg-indigo-800 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {TAB_LABELS[key]}
              </a>
            );
          })}
        </div>
      </div>

      {sp.msg && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">âœ“ {sp.msg}</p>}
      {sp.err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">âš  {sp.err}</p>}

      {tab === 'periods' && (
        <>
          <form action={createEvaluationPeriodAction} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">Ø¹Ù†ÙˆØ§Ù† Ø¯ÙˆØ±Ù‡</span>
              <input name="title" required placeholder="Ù…Ø«Ù„Ø§Ù‹ Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ Ù†ÛŒÙ…Ø³Ø§Ù„ Û´Û°Û´Û²" className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            </label>
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">ØªØ±Ù…</span>
              <select name="termId" required defaultValue={terms[0]?.id ?? ''} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                {terms.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">Ø´Ø±ÙˆØ¹ (Ø´Ù…Ø³ÛŒ)</span>
              <JalaliDateTimeField name="start" defaultValue={defaultStart} />
            </label>
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">Ù¾Ø§ÛŒØ§Ù† (Ø´Ù…Ø³ÛŒ)</span>
              <JalaliDateTimeField name="end" defaultValue={defaultEnd} />
            </label>
            <div className="flex items-end gap-2">
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <input type="checkbox" name="isActive" defaultChecked className="rounded border-slate-300" />
                ÙØ¹Ø§Ù„
              </label>
              <button className="rounded-lg bg-indigo-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-900">
                Ø³Ø§Ø®Øª Ø¯ÙˆØ±Ù‡
              </button>
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-sm font-bold text-slate-800">Ø¯ÙˆØ±Ù‡â€ŒÙ‡Ø§ÛŒ ØªØ¹Ø±ÛŒÙâ€ŒØ´Ø¯Ù‡ ({periods.length})</h2>
            {periods.length === 0 ? (
              <p className="text-xs text-slate-500">Ù‡Ù†ÙˆØ² Ø¯ÙˆØ±Ù‡â€ŒØ§ÛŒ Ø³Ø§Ø®ØªÙ‡ Ù†Ø´Ø¯Ù‡ â€” Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ Ø¨Ø³ØªÙ‡ Ø§Ø³Øª.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <caption className="sr-only">دوره‌های تعریف‌شده</caption>
                  <thead>
                    <tr className="border-b text-right text-slate-500">
                      <th scope="col" className="p-2">Ø¹Ù†ÙˆØ§Ù†</th>
                      <th scope="col" className="p-2">ØªØ±Ù…</th>
                      <th scope="col" className="p-2">Ø´Ø±ÙˆØ¹</th>
                      <th scope="col" className="p-2">Ù¾Ø§ÛŒØ§Ù†</th>
                      <th scope="col" className="p-2">ÙˆØ¶Ø¹ÛŒØª</th>
                      <th scope="col" className="p-2">Ø¹Ù…Ù„ÛŒØ§Øª</th>
                    </tr>
                  </thead>
                  <tbody>
                    {periods.map((p) => {
                      const inside = p.startDate != null && p.endDate != null && now >= p.startDate && now <= p.endDate;
                      return (
                        <tr key={p.id} className="border-b last:border-0">
                          <td className="p-2 font-bold text-slate-800">{p.title}</td>
                          <td className="p-2 text-slate-600">{p.termTitle ?? 'â€”'}</td>
                          <td className="p-2 text-slate-600">{fmt(p.startDate)}</td>
                          <td className="p-2 text-slate-600">{fmt(p.endDate)}</td>
                          <td className="p-2">
                            {p.isActive !== 1 ? (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-600">ØºÛŒØ±ÙØ¹Ø§Ù„</span>
                            ) : inside ? (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-700">Ø¨Ø§Ø²</span>
                            ) : (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-700">ÙØ¹Ø§Ù„ÛŒ Ø®Ø§Ø±Ø¬ Ø§Ø² Ø¨Ø§Ø²Ù‡</span>
                            )}
                          </td>
                          <td className="p-2">
                            <div className="flex gap-1">
                              <form action={toggleEvaluationPeriodAction} className="inline">
                                <input type="hidden" name="id" value={p.id} />
                                <button className="rounded-lg bg-slate-100 px-2 py-1 font-bold text-slate-700 hover:bg-slate-200">
                                  {p.isActive === 1 ? 'ØºÛŒØ±ÙØ¹Ø§Ù„ Ú©Ù†' : 'ÙØ¹Ø§Ù„ Ú©Ù†'}
                                </button>
                              </form>
                              <DeletePeriodButton id={p.id} />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'bank' && (
        <>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">
            ÙˆØ¶Ø¹ÛŒØª Ø§Ù†ØªØ´Ø§Ø± ÙØ±Ù… Ø¯Ø± Ø­Ø§Ù„ Ø­Ø§Ø¶Ø± Ø¨Ø± Ø§Ø³Ø§Ø³ ÙˆØ¬ÙˆØ¯ ØªØ®ØµÛŒØµ Ù…Ø­Ø§Ø³Ø¨Ù‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯ (Ø¨Ø¯ÙˆÙ† Ø³ØªÙˆÙ† ÙˆØ¶Ø¹ÛŒØª Ø¯Ø± Ù¾Ø§ÛŒÚ¯Ø§Ù‡ Ø¯Ø§Ø¯Ù‡). Ø°Ø®ÛŒØ±Ù‡Ù” ÙˆØ¶Ø¹ÛŒØª Ø§Ù†ØªØ´Ø§Ø± ØµØ±ÛŒØ­ Ù†ÛŒØ§Ø²Ù…Ù†Ø¯ migration Ø§Ø³Øª.
          </div>

          <form action={createEvaluationFormAction} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3">
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">Ø¹Ù†ÙˆØ§Ù† ÙØ±Ù…</span>
              <input name="title" required placeholder="Ù…Ø«Ù„Ø§Ù‹ Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ Ø§Ø³ØªØ§Ø¯" className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            </label>
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">Ù‡Ø¯Ù ÙØ±Ù…</span>
              <select name="targetType" required className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                {Object.entries(EVALUATION_TARGET_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <button className="rounded-lg bg-indigo-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-900">Ø³Ø§Ø®Øª ÙØ±Ù…</button>
            </div>
          </form>

          <div className="space-y-3">
            {bank.forms.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500">ÙØ±Ù…ÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª.</div>
            ) : bank.forms.map((form) => (
              <div key={form.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-black text-slate-900">{form.title}</h3>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-2xs font-bold text-slate-700">{targetLabel(form.targetType ?? '')}</span>
                      <span className={`rounded-full px-2 py-0.5 text-2xs font-bold ${form.status === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                        {publicationStatusLabel(form.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-2xs text-slate-500">Ø´Ù†Ø§Ø³Ù‡ ÙØ±Ù…: {faDigits(String(form.id))} | ØªØ¹Ø¯Ø§Ø¯ Ø³Ø¤Ø§Ù„: {faDigits(String(form.questions.length))} | ØªØ¹Ø¯Ø§Ø¯ ØªØ®ØµÛŒØµ: {faDigits(String(form.assignments.length))}</p>
                    {!form.publishCheck.ok && (
                      <p className="mt-1 text-2xs text-amber-700">Ø¨Ø±Ø§ÛŒ Ø¢Ù…Ø§Ø¯Ú¯ÛŒ Ø§Ù†ØªØ´Ø§Ø±: {form.publishCheck.errors[0]}</p>
                    )}
                  </div>
                  <form action={deleteEvaluationFormAction}>
                    <input type="hidden" name="formId" value={form.id} />
                    <button className="rounded-lg bg-red-50 px-2 py-1 text-2xs font-bold text-red-700 hover:bg-red-100">Ø­Ø°Ù ÙØ±Ù…</button>
                  </form>
                </div>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-xs">
                    <caption className="sr-only">بانک سؤال‌های ارزشیابی</caption>
                    <thead>
                      <tr className="border-b text-right text-slate-500">
                        <th scope="col" className="p-2">Ø³Ø¤Ø§Ù„</th>
                        <th scope="col" className="p-2">Ù†ÙˆØ¹</th>
                        <th scope="col" className="p-2">ÙˆØ²Ù†</th>
                        <th scope="col" className="p-2">Ú¯Ø²ÛŒÙ†Ù‡â€ŒÙ‡Ø§</th>
                        <th scope="col" className="p-2">Ø¹Ù…Ù„ÛŒØ§Øª</th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.questions.length === 0 ? (
                        <tr><td className="p-2 text-slate-500" colSpan={5}>Ø³Ø¤Ø§Ù„ÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª.</td></tr>
                      ) : form.questions.map((q) => (
                        <tr key={q.id} className="border-b last:border-0 align-top">
                          <td className="p-2 text-slate-800">{q.questionText}</td>
                          <td className="p-2 text-slate-600">{questionTypeLabel(q.questionType ?? '')}</td>
                          <td className="p-2 text-slate-600">{faDigits(String(q.weight ?? 'Û±'))}</td>
                          <td className="p-2 text-slate-600">
                            {q.options.length === 0 ? 'â€”' : q.options.map((o) => `${o.optionLabel} (${faDigits(String(o.scoreValue ?? ''))})`).join('ØŒ ')}
                          </td>
                          <td className="p-2">
                            <form action={deleteEvaluationQuestionAction}>
                              <input type="hidden" name="questionId" value={q.id} />
                              <button className="rounded-lg bg-slate-100 px-2 py-1 font-bold text-slate-700 hover:bg-slate-200">Ø­Ø°Ù</button>
                            </form>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <form action={addEvaluationQuestionAction} className="mt-3 grid gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-6">
                  <input type="hidden" name="formId" value={form.id} />
                  <label className="space-y-1 text-2xs font-bold text-slate-700 lg:col-span-2">
                    <span className="block">Ù…ØªÙ† Ø³Ø¤Ø§Ù„</span>
                    <input name="questionText" required className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" placeholder="Ù…ØªÙ† Ø³Ø¤Ø§Ù„" />
                  </label>
                  <label className="space-y-1 text-2xs font-bold text-slate-700">
                    <span className="block">Ù†ÙˆØ¹ Ø³Ø¤Ø§Ù„</span>
                    <select name="questionType" defaultValue="SCALE" className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                      {Object.entries(QUESTION_TYPE_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-2xs font-bold text-slate-700">
                    <span className="block">ÙˆØ²Ù†</span>
                    <input name="weight" defaultValue="1" className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                  </label>
                  <label className="space-y-1 text-2xs font-bold text-slate-700">
                    <span className="block">ØªØ±ØªÛŒØ¨</span>
                    <input name="orderIndex" placeholder="Ø§ØØªÛŒØ§Ø±ÛŒ" className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                  </label>
                  <div className="flex items-end">
                    <button className="rounded-lg bg-indigo-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-900">Ø§ÙØ²ÙˆØ¯Ù† Ø³Ø¤Ø§Ù„</button>
                  </div>
                  <label className="space-y-1 text-2xs font-bold text-slate-700 sm:col-span-2 lg:col-span-6">
                    <span className="block">Ú¯Ø²ÛŒÙ†Ù‡â€ŒÙ‡Ø§ (Ø¨Ø±Ø§ÛŒ Ú†Ù†Ø¯Ú¯Ø²ÛŒÙ†Ù‡â€ŒØ§ÛŒ/Ø·ÛŒÙÛŒØ› Ù‡Ø± Ø®Ø·: Ø¨Ø±Ú†Ø³Ø¨|Ø§Ù…ØªÛŒØ§Ø²)</span>
                    <textarea name="options" rows={3} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" placeholder={'Ø®ÛŒÙ„ÛŒ Ú©Ù…|1\nÚ©Ù…|2\nÙ…ØªÙˆØ³Ø·|3\nØ²ÛŒØ§Ø¯|4\nØ®ÛŒÙ„ÛŒ Ø²ÛŒØ§Ø¯|5'} />
                  </label>
                </form>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'assign' && (
        <>
          <form action={createFormAssignmentAction} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">ÙØ±Ù…</span>
              <select name="formId" required className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                <option value="">Ø§Ù†ØªØ®Ø§Ø¨ ÙØ±Ù…</option>
                {bank.forms.map((f) => (
                  <option key={f.id} value={f.id}>{f.title} ({targetLabel(f.targetType ?? '')})</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">Ú¯Ø±ÙˆÙ‡ Ø¢Ù…ÙˆØ²Ø´ÛŒ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)</span>
              <select name="departmentId" className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                <option value="">Ù‡Ù…Ù‡ Ú¯Ø±ÙˆÙ‡â€ŒÙ‡Ø§</option>
                {bank.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-bold text-slate-700">
              <span className="block">Ù†ÙˆØ¹ Ø¯Ø±Ø³ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)</span>
              <input name="courseType" placeholder="Ù…Ø«Ù„Ø§Ù‹ Ù†Ø¸Ø±ÛŒ" className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            </label>
            <label className="flex items-end gap-2 text-xs font-bold text-slate-700">
              <input type="checkbox" name="practicalOnly" className="rounded border-slate-300" />
              ÙÙ‚Ø· Ø¯Ø±ÙˆØ³ Ø¹Ù…Ù„ÛŒ
            </label>
            <div className="flex items-end">
              <button className="rounded-lg bg-indigo-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-900">Ø«Ø¨Øª ØªØ®ØµÛŒØµ</button>
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-sm font-bold text-slate-800">ØªØ®ØµÛŒØµâ€ŒÙ‡Ø§ÛŒ Ø«Ø¨Øªâ€ŒØ´Ø¯Ù‡</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <caption className="sr-only">تخصیص‌های ثبت‌شده</caption>
                <thead>
                  <tr className="border-b text-right text-slate-500">
                    <th scope="col" className="p-2">ÙØ±Ù…</th>
                    <th scope="col" className="p-2">Ù‡Ø¯Ù</th>
                    <th scope="col" className="p-2">Ú¯Ø±ÙˆÙ‡ Ø¢Ù…ÙˆØ²Ø´ÛŒ</th>
                    <th scope="col" className="p-2">Ù†ÙˆØ¹ Ø¯Ø±Ø³</th>
                    <th scope="col" className="p-2">ÙÙ‚Ø· Ø¹Ù…Ù„ÛŒ</th>
                    <th scope="col" className="p-2">Ø¹Ù…Ù„ÛŒØ§Øª</th>
                  </tr>
                </thead>
                <tbody>
                  {bank.forms.flatMap((f) => f.assignments.map((a) => ({ ...a, formTitle: f.title, targetType: f.targetType }))).length === 0 ? (
                    <tr><td className="p-2 text-slate-500" colSpan={6}>ØªØ®ØµÛŒØµÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª.</td></tr>
                  ) : bank.forms.flatMap((f) => f.assignments.map((a) => ({ ...a, formTitle: f.title, targetType: f.targetType }))).map((a) => (
                    <tr key={a.id} className="border-b last:border-0">
                      <td className="p-2 font-bold text-slate-800">{a.formTitle}</td>
                      <td className="p-2 text-slate-600">{targetLabel(a.targetType ?? '')}</td>
                      <td className="p-2 text-slate-600">{a.departmentName ?? 'Ù‡Ù…Ù‡ Ú¯Ø±ÙˆÙ‡â€ŒÙ‡Ø§'}</td>
                      <td className="p-2 text-slate-600">{a.courseType || 'Ù‡Ù…Ù‡ Ø§Ù†ÙˆØ§Ø¹'}</td>
                      <td className="p-2 text-slate-600">{a.practicalOnly === 1 ? 'Ø¨Ù„Ù‡' : 'Ø®ÛŒØ±'}</td>
                      <td className="p-2">
                        <form action={deleteFormAssignmentAction}>
                          <input type="hidden" name="assignmentId" value={a.id} />
                          <button className="rounded-lg bg-slate-100 px-2 py-1 font-bold text-slate-700 hover:bg-slate-200">Ø­Ø°Ù</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

