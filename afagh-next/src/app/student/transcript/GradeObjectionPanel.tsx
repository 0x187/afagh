'use client';

import { useState } from 'react';
import { submitProvisionalObjectionAction, submitSheetReviewAction } from './objection-actions';
import ErrorNotice from '@/components/ui/ErrorNotice';
import { formatJalaliDate } from '@/lib/calendar';

/** کد نیمسال اگر در عنوان ترم تکرار شده باشد، دوباره نمایش داده نمی‌شود. */
function termCodeRepeats(title: string, code: string): boolean {
  if (!code) return true;
  const digits = (s: string) =>
    s.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/\D/g, '');
  const codeDigits = digits(code);
  return !!codeDigits && digits(title).includes(codeDigits);
}

export type ObjectionRequestState = {
  id: number;
  kind: 'OBJECTION' | 'REVIEW';
  status: string;
  reasonText: string;
  professorReply: string | null;
  proposedTotal: number | null;
  regradeNote: string | null;
  councilDecision: string | null;
  councilNote: string | null;
  createdAt: string;
};

export type ReviewWindowState = {
  ok: boolean;
  granted: boolean;
  grantUntil: string | null;
  windowTerms: number;
};

export type ObjectionRow = {
  enrollmentId: number;
  code: string;
  title: string;
  grade: number | null;
  gradeStatus: string | null;
  /** نمره نهایی شده است (ردیف FINALIZED یا ارائه مهر نهایی خورده) */
  isFinalized: boolean;
  hasGrade: boolean;
  /** 📎 معادل‌سازی/انتقالی (میهمانی) — برگه در دانشگاه میزبان است */
  isEquivRow?: boolean;
  /** ⏳ مهلت نگهداری برگه + پنجرهٔ خاص آموزش برای نیمسال همین ردیف */
  reviewWindow?: ReviewWindowState | null;
};

export type ObjectionTerm = {
  termTitle: string;
  termCode: string;
  isCurrent: boolean;
  rows: ObjectionRow[];
};

export type ExistingRequests = Record<number, {
  objection?: ObjectionRequestState | null;
  review?: ObjectionRequestState | null;
}>;

const faNum = (n: number | null | undefined) => (n === null || n === undefined) ? '—' : String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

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

export default function GradeObjectionPanel({
  terms,
  existing,
}: {
  terms: ObjectionTerm[];
  existing: ExistingRequests;
}) {
  const [local, setLocal] = useState<ExistingRequests>(existing);
  const [open, setOpen] = useState<{ enrollmentId: number; mode: 'OBJECTION' | 'REVIEW' } | null>(null);
  const [text, setText] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; nextStep?: string } | null>(null);
  const [done, setDone] = useState<{ enrollmentId: number; mode: 'OBJECTION' | 'REVIEW' } | null>(null);

  const openRow = open ? terms.flatMap(t => t.rows).find(r => r.enrollmentId === open.enrollmentId) ?? null : null;
  const mode = open?.mode ?? 'OBJECTION';

  async function submit() {
    if (!open) return;
    setBusy(true);
    setError(null);
    try {
      const res = open.mode === 'OBJECTION'
        ? await submitProvisionalObjectionAction(open.enrollmentId, text)
        : await submitSheetReviewAction(open.enrollmentId, text);
      if (res.ok) {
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
        setLocal(prev => {
          const cur = prev[open.enrollmentId] ?? {};
          return {
            ...prev,
            [open.enrollmentId]: open.mode === 'OBJECTION'
              ? { ...cur, objection: optimistic }
              : { ...cur, review: optimistic },
          };
        });
        setDone({ enrollmentId: open.enrollmentId, mode: open.mode });
        setOpen(null);
        setText('');
        setAck(false);
      } else {
        setError({ message: res.error || 'ثبت درخواست انجام نشد.', nextStep: (res as any).nextStep || 'دوباره تلاش کنید. اگر مشکل ادامه داشت با آموزش تماس بگیرید.' });
      }
    } catch {
      setError({ message: 'ارتباط با سرور برقرار نشد.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden print:hidden">
      <div className="bg-slate-800 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-extrabold text-sm"><span aria-hidden="true">📑</span> کارنامه نیمسال، اعتراض به نمره و بازبینی برگه</h3>
        <span className="text-2xs font-bold text-slate-200">
          دو مسیر جدا بر اساس وضعیت نمره
        </span>
      </div>

      <div className="p-3 text-xs leading-5 text-slate-600 bg-slate-50 border-b border-slate-200 space-y-1">
        <p>
          <b className="text-amber-800">۱) اعتراض به نمرهٔ موقت (پیش از نهایی‌شدن نمرات):</b> وقتی استاد نمره را ثبت کرده ولی هنوز نهایی نشده،
          اعتراض شما مستقیم به <b>استاد همان درس</b> می‌رسد؛ خود استاد آن را بررسی می‌کند و پاسخ/نتیجه را ثبت می‌کند.
        </p>
        <p>
          <b className="text-indigo-800">۲) درخواست بازبینی برگه (پس از نهایی‌شدن نمرات):</b> روند جداگانه‌ای دارد؛ درخواست به <b>مدیرگروه</b> می‌رود،
          در صورت نیاز <b>مصحح دوم</b> تعیین می‌شود و اگر نمره تغییر کند، با <b>حکم شورای آموزشی</b> اعمال می‌شود.
        </p>
      </div>

      <div className="p-3 space-y-3">
        {terms.length === 0 && (
          <div className="text-center text-slate-400 py-6">هنوز درسی در کارنامه ثبت نشده است.</div>
        )}
        {terms.map(t => (
          <div key={t.termCode} className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="bg-slate-100 px-3 py-1.5 font-bold text-slate-800 text-[12px] flex items-center justify-between">
              <span><span aria-hidden="true">📚 </span>{t.termTitle}{t.isCurrent ? ' · جاری' : ''}</span>
              {t.termCode && !termCodeRepeats(t.termTitle, t.termCode) && (
                <span className="font-mono text-slate-500 text-3xs" dir="ltr">{t.termCode}</span>
              )}
            </div>
            <div className="overflow-x-auto">
            <table className="w-full text-right text-2xs border-collapse rt">
              <caption className="sr-only">دروس نیمسال برای اعتراض یا بازبینی نمره</caption>
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th scope="col" className="p-1.5 text-center w-16">کد درس</th>
                  <th scope="col" className="p-1.5">نام درس</th>
                  <th scope="col" className="p-1.5 text-center w-14">نمره</th>
                  <th scope="col" className="p-1.5 text-center w-48">وضعیت / درخواست</th>
                </tr>
              </thead>
              <tbody>
                {t.rows.map(r => {
                  const st = local[r.enrollmentId] ?? {};
                  const objBadge = st.objection ? OBJECTION_BADGES[st.objection.status] : undefined;
                  const revBadge = st.review ? REVIEW_BADGES[st.review.status] : undefined;
                  const canObjection = r.hasGrade && !r.isFinalized && !st.objection;
                  const win = r.reviewWindow ?? null;
                  const winBlocked = !!win && !win.ok && !win.granted;
                  const canReview = r.hasGrade && r.isFinalized && !st.review && !r.isEquivRow && !winBlocked;
                  return (
                    <tr key={r.enrollmentId} className="border-b border-slate-100 last:border-0 align-top">
                      <td className="p-1.5 text-center font-mono text-3xs" dir="ltr">{r.code}</td>
                      <td className="p-1.5 font-semibold text-slate-900" dir="auto">
                        {r.title}
                        {r.hasGrade && !r.isFinalized && (
                          <span className="ms-1 inline-block text-[12px] font-bold bg-amber-100 text-amber-800 border border-amber-200 rounded px-1">
                            نمرهٔ موقت
                          </span>
                        )}
                      </td>
                      <td className="p-1.5 text-center font-black font-mono">
                        {r.grade != null ? r.grade.toFixed(2) : '—'}
                      </td>
                      <td className="p-1.5 text-center space-y-1">
                        {objBadge && (
                          <div>
                            <span className={`inline-block text-3xs font-bold px-2 py-0.5 rounded-full border ${objBadge.cls}`} title={st.objection?.reasonText}>
                              {objBadge.label}
                            </span>
                            {st.objection?.professorReply && (
                              <p className="mt-1 text-3xs text-slate-600 leading-4" dir="auto">پاسخ استاد: {st.objection.professorReply}</p>
                            )}
                          </div>
                        )}
                        {revBadge && (
                          <div>
                            <span className={`inline-block text-3xs font-bold px-2 py-0.5 rounded-full border ${revBadge.cls}`} title={st.review?.reasonText}>
                              {revBadge.label}
                            </span>
                            {st.review?.status === 'REJECTED' && st.review.councilNote && (
                              <p className="mt-1 text-3xs text-rose-800 leading-4" dir="auto">دلیل رد: {st.review.councilNote}</p>
                            )}
                            {st.review?.regradeNote && ['COUNCIL', 'NO_CHANGE', 'RESOLVED'].includes(st.review.status) && (
                              <p className="mt-1 text-3xs text-slate-600 leading-4" dir="auto">نتیجهٔ بازبینی مصحح دوم: {st.review.regradeNote}</p>
                            )}
                            {st.review?.status === 'COUNCIL' && st.review.proposedTotal != null && (
                              <p className="mt-1 text-3xs text-slate-600 leading-4">
                                نمرهٔ پیشنهادی: {st.review.proposedTotal} (در انتظار حکم شورای آموزشی)
                              </p>
                            )}
                            {st.review?.status === 'NO_CHANGE' && st.review.proposedTotal != null && (
                              <p className="mt-1 text-3xs text-slate-600 leading-4">
                                نمرهٔ پیشنهادی: {st.review.proposedTotal} — نمره بدون تغییر ماند
                              </p>
                            )}
                            {st.review?.status === 'RESOLVED' && st.review.proposedTotal != null && (
                              <p className="mt-1 text-3xs text-slate-600 leading-4">
                                نمرهٔ پیشنهادی: {st.review.proposedTotal}
                                {st.review.councilDecision === 'KEEP_ORIGINAL' ? ' (نمرهٔ اولیه تأیید شد)' : ' (اعمال شد)'}
                              </p>
                            )}
                            {st.review?.status === 'RESOLVED' && st.review.councilNote && (
                              <p className="mt-1 text-3xs text-slate-600 leading-4">حکم شورا: {st.review.councilNote}</p>
                            )}
                          </div>
                        )}
                        {canObjection && (
                          <button
                            onClick={() => { setOpen({ enrollmentId: r.enrollmentId, mode: 'OBJECTION' }); setDone(null); setError(null); setText(''); setAck(false); }}
                            className="min-h-[44px] px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-3xs font-extrabold shadow"
                          >
                            اعتراض به نمره (موقت)
                          </button>
                        )}
                        {canReview && (
                          <button
                            onClick={() => { setOpen({ enrollmentId: r.enrollmentId, mode: 'REVIEW' }); setDone(null); setError(null); setText(''); setAck(false); }}
                            className="min-h-[44px] px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-3xs font-extrabold shadow"
                          >
                            درخواست بازبینی برگه
                          </button>
                        )}
                        {r.isEquivRow && r.hasGrade && (
                          <p className="text-3xs text-teal-800 bg-teal-50 border border-teal-200 rounded px-1.5 py-0.5 font-bold leading-4">
                            
                            <span aria-hidden="true">📎</span> معادل‌سازی/میهمانی — برگه در دانشگاه میزبان است و بازبینی با همان دانشگاه انجام می‌شود.
                          </p>
                        )}
                        {winBlocked && r.hasGrade && (
                          <p className="text-3xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 font-bold leading-4" title="طبق آیین‌نامه، استاد برگه را تا یک نیمسال نگه میدارد">
                            
                            <span aria-hidden="true">⏳</span> برگهٔ این نیمسال در مهلت نگهداری ({faNum(win?.windowTerms ?? 1)} نیمسال) نیست؛ برای موارد خاص از آموزش بخواهید پنجرهٔ بازبینی باز کند.
                          </p>
                        )}
                        {win?.granted && r.hasGrade && r.isFinalized && !st.review && (
                          <p className="text-3xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 font-bold leading-4">
                            
                            <span aria-hidden="true">🔓</span> پنجرهٔ بازبینی توسط آموزش تا {win.grantUntil ? formatJalaliDate(win.grantUntil) : '—'} باز شده است.
                          </p>
                        )}
                        {!r.hasGrade && (
                          <span className="text-3xs text-slate-400">نمره ثبت نشده</span>
                        )}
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

      {/* مودال ثبت اعتراض موقت / درخواست بازبینی برگه */}
      {openRow && open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setOpen(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-4 space-y-3" onClick={e => e.stopPropagation()}>
            <h4 className="font-extrabold text-slate-900 text-sm">
              {mode === 'OBJECTION' ? 'اعتراض به نمرهٔ موقت' : 'درخواست بازبینی برگه'} — {openRow.title}{' '}
              <span className="font-mono text-2xs text-slate-500" dir="ltr">({openRow.code})</span>
            </h4>
            {openRow.grade != null && (
              <p className="text-xs text-slate-600">نمرهٔ فعلی: <b className="font-mono">{openRow.grade.toFixed(2)}</b></p>
            )}
            {mode === 'OBJECTION' ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-2xs leading-5 text-amber-900">
                این اعتراض مستقیم برای <b>استاد درس</b> ارسال می‌شود؛ خود استاد آن را بررسی می‌کند و پاسخ/نتیجه را ثبت می‌کند.
                این مسیر فقط برای نمرهٔ <b>موقت</b> (پیش از نهایی‌شدن) است.
              </p>
            ) : (
              <div className="rounded-lg border border-rose-300 bg-rose-50 p-2 text-2xs leading-5 text-rose-900 space-y-1.5">
                <p className="font-extrabold"><span aria-hidden="true">⚠️</span> توجه:</p>
                <p>
                  اگر در بازبینی برگه نمره تغییر کند، نمرهٔ جدید <b>با حکم شورای آموزشی</b> اعمال خواهد شد؛
                  <b> حتی اگر نمرهٔ کمتری به دست آید، همان نمرهٔ کمتر در کارنامهٔ شما اعمال می‌شود.</b>
                </p>
                <label className="flex items-start gap-2 font-bold cursor-pointer">
                  <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} className="mt-0.5 w-3.5 h-3.5 accent-rose-600" />
                  <span>این هشدار را خواندم و می‌پذیرم.</span>
                </label>
              </div>
            )}
            <textarea
              value={text}
              onChange={e => setText(e.target.value)}
              rows={4}
              placeholder={mode === 'OBJECTION'
                ? 'دلیل اعتراض خود را دقیق بنویسید (حداقل ۱۰ کاراکتر)...'
                : 'دلیل درخواست بازبینی برگه را دقیق بنویسید (حداقل ۱۰ کاراکتر)...'}
              className="w-full border border-slate-300 rounded-xl p-2 text-xs"
            />
            {error && <ErrorNotice message={error.message} nextStep={error.nextStep} className="p-2 text-2xs" />}
            <div className="flex items-center justify-end gap-2">
              <button onClick={() => setOpen(null)} className="inline-flex min-h-[44px] items-center justify-center px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100">انصراف</button>
              <button
                onClick={submit}
                disabled={busy || text.trim().length < 10 || (mode === 'REVIEW' && !ack)}
                className={`min-h-[44px] px-4 py-1.5 rounded-xl text-white text-xs font-extrabold shadow disabled:opacity-50 ${
                  mode === 'OBJECTION' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {busy ? 'در حال ثبت...' : mode === 'OBJECTION' ? 'ثبت اعتراض موقت' : 'ثبت درخواست بازبینی'}
              </button>
            </div>
          </div>
        </div>
      )}

      {done && (
        <div className="m-3 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-2xs font-bold text-emerald-900">
          {done.mode === 'OBJECTION'
            ? <><span aria-hidden="true">{"✅"}</span>{" اعتراض شما ثبت شد و برای بررسی به استاد درس ارسال شد."}</>
            : <><span aria-hidden="true">{"✅"}</span>{" درخواست بازبینی برگه ثبت شد و برای بررسی به مدیرگروه ارسال شد."}</>}
        </div>
      )}
    </div>
  );
}
