import { useState } from 'react';
import { Modal } from '@/components/ui/dialog';

import { faDigits, faNumber } from '@/lib/fa';
import { createReviewRequest } from '@/lib/online-exam-api';
import { submitGradeObjection, type ObjectionRequestState, type ObjectionTerm } from '@/lib/student-api';

// ═══ Grade objection / sheet-review panel — port of
// student/transcript/GradeObjectionPanel.tsx (two separate paths). ═══

function termCodeRepeats(title: string, code: string): boolean {
  if (!code) return true;
  const digits = (s: string) =>
    s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/\D/g, '');
  const codeDigits = digits(code);
  return !!codeDigits && digits(title).includes(codeDigits);
}

type ExistingRequests = Record<string, {
  objection?: ObjectionRequestState;
  review?: ObjectionRequestState;
}>;

const OBJECTION_BADGES: Record<string, { label: string; cls: string }> = {
  OBJECTION_PENDING: { label: '⏳ اعتراض موقت — در انتظار پاسخ استاد', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  OBJECTION_ANSWERED: { label: '✅ پاسخ استاد ثبت شد', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
};

const REVIEW_BADGES: Record<string, { label: string; cls: string }> = {
  PENDING_HEAD: { label: '⏳ بازبینی برگه — در انتظار بررسی مدیرگروه', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  ASSIGNED: { label: '🔎 بازبینی برگه — مصحح دوم در حال بررسی', cls: 'bg-sky-100 text-sky-900 border-sky-300' },
  REJECTED: { label: '❌ بازبینی برگه رد شد', cls: 'bg-rose-100 text-rose-900 border-rose-300' },
  NO_CHANGE: { label: '✅ بازبینی شد — بدون تغییر نمره', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
  COUNCIL: { label: '⚖️ ارجاع به شورای آموزشی', cls: 'bg-indigo-100 text-indigo-900 border-indigo-300' },
  RESOLVED: { label: '📜 مختومه — حکم شورا اعمال شد', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
};

function jalaliDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(d);
  } catch {
    return iso.slice(0, 10);
  }
}

export function GradeObjectionPanel({ terms, existing }: {
  terms: ObjectionTerm[];
  existing: ExistingRequests;
}) {
  const [local, setLocal] = useState<ExistingRequests>(existing);
  const [open, setOpen] = useState<{ enrollmentId: number; mode: 'OBJECTION' | 'REVIEW' | 'LEGACY' } | null>(null);
  const [text, setText] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; nextStep?: string } | null>(null);
  const [done, setDone] = useState<{ enrollmentId: number; mode: 'OBJECTION' | 'REVIEW' | 'LEGACY' } | null>(null);

  const openRow = open ? terms.flatMap((t) => t.rows).find((r) => r.enrollmentId === open.enrollmentId) ?? null : null;
  const mode = open?.mode ?? 'OBJECTION';

  async function submit() {
    if (!open) return;
    setBusy(true);
    setError(null);
    try {
      if (open.mode === 'LEGACY') {
        // Legacy official objection on a finalized grade (grade_objections).
        await submitGradeObjection(open.enrollmentId, text);
        setDone({ enrollmentId: open.enrollmentId, mode: 'LEGACY' });
        setOpen(null); setText(''); setAck(false);
        return;
      }
      await createReviewRequest({ kind: open.mode, enrollmentId: open.enrollmentId, reason: text });
      const optimistic: ObjectionRequestState = {
        id: 0,
        kind: open.mode,
        status: open.mode === 'OBJECTION' ? 'OBJECTION_PENDING' : 'PENDING_HEAD',
        reasonText: text.trim(),
        professorReply: null,
        proposedTotal: null,
        regradeNote: null,
        councilDecision: null,
        councilNote: null,
        createdAt: new Date().toISOString(),
      };
      setLocal((prev) => {
        const cur = prev[String(open.enrollmentId)] ?? {};
        return {
          ...prev,
          [String(open.enrollmentId)]: open.mode === 'OBJECTION'
            ? { ...cur, objection: optimistic }
            : { ...cur, review: optimistic },
        };
      });
      setDone({ enrollmentId: open.enrollmentId, mode: open.mode });
      setOpen(null);
      setText('');
      setAck(false);
    } catch (e) {
      setError({
        message: e instanceof Error ? e.message : 'ثبت درخواست انجام نشد.',
        nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با آموزش تماس بگیرید.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm print:hidden dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800 px-4 py-2.5 text-white">
        <h3 className="text-sm font-extrabold">📑 کارنامه نیمسال، اعتراض به نمره و بازبینی برگه</h3>
        <span className="text-[10px] font-bold text-slate-200">دو مسیر جدا بر اساس وضعیت نمره</span>
      </div>

      <div className="space-y-1 border-b border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
        <p>
          <b className="text-amber-800 dark:text-amber-300">۱) اعتراض به نمرهٔ موقت (پیش از نهایی‌شدن نمرات):</b> وقتی استاد نمره را ثبت کرده ولی هنوز نهایی نشده،
          اعتراض شما مستقیم به <b>استاد همان درس</b> می‌رسد؛ خود استاد آن را بررسی می‌کند و پاسخ/نتیجه را ثبت می‌کند.
        </p>
        <p>
          <b className="text-indigo-800 dark:text-indigo-300">۲) درخواست بازبینی برگه (پس از نهایی‌شدن نمرات):</b> روند جداگانه‌ای دارد؛ درخواست به <b>مدیرگروه</b> می‌رود،
          در صورت نیاز <b>مصحح دوم</b> تعیین می‌شود و اگر نمره تغییر کند، با <b>حکم شورای آموزشی</b> اعمال می‌شود.
        </p>
      </div>

      <div className="space-y-3 p-3">
        {terms.length === 0 ? (
          <div className="py-6 text-center text-slate-400">هنوز درسی در کارنامه ثبت نشده است.</div>
        ) : null}
        {terms.map((t) => (
          <div key={`${t.termCode}-${t.termTitle}`} className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-100">
              <span>📚 {t.termTitle}{t.isCurrent ? ' · جاری' : ''}</span>
              {t.termCode && !termCodeRepeats(t.termTitle, t.termCode) ? (
                <span className="font-mono text-[10px] text-slate-500" dir="ltr">{t.termCode}</span>
              ) : null}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-right text-[11px]">
                <caption className="sr-only">دروس نیمسال برای اعتراض یا بازبینی نمره</caption>
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
                    <th scope="col" className="w-16 p-1.5 text-center">کد درس</th>
                    <th scope="col" className="p-1.5">نام درس</th>
                    <th scope="col" className="w-14 p-1.5 text-center">نمره</th>
                    <th scope="col" className="w-48 p-1.5 text-center">وضعیت / درخواست</th>
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r) => {
                    const st = local[String(r.enrollmentId)] ?? {};
                    const objBadge = st.objection ? OBJECTION_BADGES[st.objection.status] : undefined;
                    const revBadge = st.review ? REVIEW_BADGES[st.review.status] : undefined;
                    const canObjection = r.hasGrade && !r.isFinalized && !st.objection;
                    const win = r.reviewWindow ?? null;
                    const winBlocked = !!win && !win.ok && !win.granted;
                    const canReview = r.hasGrade && r.isFinalized && !st.review && !r.isEquivRow && !winBlocked;
                    return (
                      <tr key={r.enrollmentId} className="border-b border-slate-100 align-top last:border-0 dark:border-slate-800">
                        <td className="p-1.5 text-center font-mono text-[10px]" dir="ltr">{r.code}</td>
                        <td className="p-1.5 font-semibold text-slate-900 dark:text-slate-100">
                          {r.title}
                          {r.hasGrade && !r.isFinalized ? (
                            <span className="ms-1 inline-block rounded border border-amber-200 bg-amber-100 px-1 text-[9px] font-bold text-amber-800">نمرهٔ موقت</span>
                          ) : null}
                        </td>
                        <td className="p-1.5 text-center font-mono font-black">
                          {r.grade != null ? faDigits(r.grade.toFixed(2)) : '—'}
                        </td>
                        <td className="space-y-1 p-1.5 text-center">
                          {objBadge ? (
                            <div>
                              <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${objBadge.cls}`} title={st.objection?.reasonText}>
                                {objBadge.label}
                              </span>
                              {st.objection?.professorReply ? (
                                <p className="mt-1 text-[10px] leading-4 text-slate-600 dark:text-slate-300">پاسخ استاد: {st.objection.professorReply}</p>
                              ) : null}
                            </div>
                          ) : null}
                          {revBadge ? (
                            <div>
                              <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${revBadge.cls}`} title={st.review?.reasonText}>
                                {revBadge.label}
                              </span>
                              {st.review?.status === 'REJECTED' && st.review.councilNote ? (
                                <p className="mt-1 text-[10px] leading-4 text-rose-800 dark:text-rose-300">دلیل رد: {st.review.councilNote}</p>
                              ) : null}
                              {st.review?.regradeNote && ['COUNCIL', 'NO_CHANGE', 'RESOLVED'].includes(st.review.status) ? (
                                <p className="mt-1 text-[10px] leading-4 text-slate-600 dark:text-slate-300">نتیجهٔ بازبینی مصحح دوم: {st.review.regradeNote}</p>
                              ) : null}
                              {st.review?.status === 'COUNCIL' && st.review.proposedTotal != null ? (
                                <p className="mt-1 text-[10px] leading-4 text-slate-600 dark:text-slate-300">
                                  نمرهٔ پیشنهادی: {faDigits(st.review.proposedTotal)} (در انتظار حکم شورای آموزشی)
                                </p>
                              ) : null}
                              {st.review?.status === 'NO_CHANGE' && st.review.proposedTotal != null ? (
                                <p className="mt-1 text-[10px] leading-4 text-slate-600 dark:text-slate-300">
                                  نمرهٔ پیشنهادی: {faDigits(st.review.proposedTotal)} — نمره بدون تغییر ماند
                                </p>
                              ) : null}
                              {st.review?.status === 'RESOLVED' && st.review.proposedTotal != null ? (
                                <p className="mt-1 text-[10px] leading-4 text-slate-600 dark:text-slate-300">
                                  نمرهٔ پیشنهادی: {faDigits(st.review.proposedTotal)}
                                  {st.review.councilDecision === 'KEEP_ORIGINAL' ? ' (نمرهٔ اولیه تأیید شد)' : ' (اعمال شد)'}
                                </p>
                              ) : null}
                              {st.review?.status === 'RESOLVED' && st.review.councilNote ? (
                                <p className="mt-1 text-[10px] leading-4 text-slate-600 dark:text-slate-300">حکم شورا: {st.review.councilNote}</p>
                              ) : null}
                            </div>
                          ) : null}
                          {canObjection ? (
                            <button
                              type="button"
                              onClick={() => { setOpen({ enrollmentId: r.enrollmentId, mode: 'OBJECTION' }); setDone(null); setError(null); setText(''); setAck(false); }}
                              className="rounded-lg bg-amber-600 px-2.5 py-1 text-[10px] font-extrabold text-white shadow hover:bg-amber-700"
                            >
                              اعتراض به نمره (موقت)
                            </button>
                          ) : null}
                          {canReview ? (
                            <button
                              type="button"
                              onClick={() => { setOpen({ enrollmentId: r.enrollmentId, mode: 'REVIEW' }); setDone(null); setError(null); setText(''); setAck(false); }}
                              className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[10px] font-extrabold text-white shadow hover:bg-indigo-700"
                            >
                              درخواست بازبینی برگه
                            </button>
                          ) : null}
                          {r.hasGrade && r.isFinalized && !r.isEquivRow ? (
                            <button
                              type="button"
                              onClick={() => { setOpen({ enrollmentId: r.enrollmentId, mode: 'LEGACY' }); setDone(null); setError(null); setText(''); setAck(false); }}
                              className="ms-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[10px] font-extrabold text-white shadow hover:bg-rose-700"
                            >
                              اعتراض رسمی به نمرهٔ قطعی
                            </button>
                          ) : null}
                          {r.isEquivRow && r.hasGrade ? (
                            <p className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold leading-4 text-teal-800">
                              📎 معادل‌سازی/میهمانی — برگه در دانشگاه میزبان است و بازبینی با همان دانشگاه انجام می‌شود.
                            </p>
                          ) : null}
                          {winBlocked && r.hasGrade ? (
                            <p
                              className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold leading-4 text-amber-800"
                              title="طبق آیین‌نامه، استاد برگه را تا یک نیمسال نگه میدارد"
                            >
                              ⏳ برگهٔ این نیمسال در مهلت نگهداری ({faNumber(win?.windowTerms ?? 1)} نیمسال) نیست؛ برای موارد خاص از آموزش بخواهید پنجرهٔ بازبینی باز کند.
                            </p>
                          ) : null}
                          {win?.granted && r.hasGrade && r.isFinalized && !st.review ? (
                            <p className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold leading-4 text-emerald-800">
                              🔓 پنجرهٔ بازبینی توسط آموزش تا {win.grantUntil ? jalaliDate(win.grantUntil) : '—'} باز شده است.
                            </p>
                          ) : null}
                          {!r.hasGrade ? <span className="text-[10px] text-slate-400">نمره ثبت نشده</span> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>

      {openRow && open ? (
        <Modal label="اعتراض به نمره" onClose={() => setOpen(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl dark:bg-slate-900" onClick={(e) => e.stopPropagation()}>
            <h4 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
              {mode === 'OBJECTION' ? 'اعتراض به نمرهٔ موقت' : mode === 'LEGACY' ? 'اعتراض رسمی به نمرهٔ قطعی' : 'درخواست بازبینی برگه'} — {openRow.title}{' '}
              <span className="font-mono text-[11px] text-slate-500" dir="ltr">({openRow.code})</span>
            </h4>
            {openRow.grade != null ? (
              <p className="text-xs text-slate-600 dark:text-slate-300">نمرهٔ فعلی: <b className="font-mono">{faDigits(openRow.grade.toFixed(2))}</b></p>
            ) : null}
            {mode === 'LEGACY' ? (
              <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] leading-5 text-rose-900">
                اعتراض رسمی به نمرهٔ <b>قطعی</b> در مهلت قانونی (مادهٔ ۸: ۱۰ روز کاردانی/کارشناسی، ۲۰ روز ارشد/دکتری از اعلام نمره)
                ثبت و توسط آموزش بررسی می‌شود.
              </p>
            ) : mode === 'OBJECTION' ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] leading-5 text-amber-900">
                این اعتراض مستقیم برای <b>استاد درس</b> ارسال می‌شود؛ خود استاد آن را بررسی می‌کند و پاسخ/نتیجه را ثبت می‌کند.
                این مسیر فقط برای نمرهٔ <b>موقت</b> (پیش از نهایی‌شدن) است.
              </p>
            ) : (
              <div className="space-y-1.5 rounded-lg border border-rose-300 bg-rose-50 p-2 text-[11px] leading-5 text-rose-900">
                <p className="font-extrabold">⚠️ توجه:</p>
                <p>
                  اگر در بازبینی برگه نمره تغییر کند، نمرهٔ جدید <b>با حکم شورای آموزشی</b> اعمال خواهد شد؛
                  <b> حتی اگر نمرهٔ کمتری به دست آید، همان نمرهٔ کمتر در کارنامهٔ شما اعمال می‌شود.</b>
                </p>
                <label className="flex cursor-pointer items-start gap-2 font-bold">
                  <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-3.5 accent-rose-600" />
                  <span>این هشدار را خواندم و می‌پذیرم.</span>
                </label>
              </div>
            )}
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              placeholder={mode === 'OBJECTION'
                ? 'دلیل اعتراض خود را دقیق بنویسید (حداقل ۱۰ کاراکتر)...'
                : 'دلیل درخواست بازبینی برگه را دقیق بنویسید (حداقل ۱۰ کاراکتر)...'}
              className="w-full rounded-xl border border-slate-300 p-2 text-xs dark:border-slate-600 dark:bg-slate-800"
            />
            {error ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-800">
                <p className="font-bold">{error.message}</p>
                {error.nextStep ? <p>{error.nextStep}</p> : null}
              </div>
            ) : null}
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setOpen(null)} className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">انصراف</button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy || text.trim().length < (mode === 'LEGACY' ? 5 : 10) || (mode === 'REVIEW' && !ack)}
                className={`rounded-xl px-4 py-1.5 text-xs font-extrabold text-white shadow disabled:opacity-50 ${
                  mode === 'OBJECTION' ? 'bg-amber-600 hover:bg-amber-700' : mode === 'LEGACY' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {busy ? 'در حال ثبت...' : mode === 'OBJECTION' ? 'ثبت اعتراض موقت' : mode === 'LEGACY' ? 'ثبت اعتراض رسمی' : 'ثبت درخواست بازبینی'}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {done ? (
        <div className="m-3 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] font-bold text-emerald-900">
          {done.mode === 'OBJECTION'
            ? '✅ اعتراض شما ثبت شد و برای بررسی به استاد درس ارسال شد.'
            : done.mode === 'LEGACY'
              ? '✅ اعتراض رسمی شما به نمرهٔ قطعی ثبت شد و توسط آموزش بررسی می‌شود.'
              : '✅ درخواست بازبینی برگه ثبت شد و برای بررسی به مدیرگروه ارسال شد.'}
        </div>
      ) : null}
    </div>
  );
}
