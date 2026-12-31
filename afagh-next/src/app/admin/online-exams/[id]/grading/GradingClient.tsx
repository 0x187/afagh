'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { formatJalaliDateTime } from '@/lib/calendar';
import { formatAnswerKeyFa } from '@/lib/option-labels';
import { QuestionRichText } from '@/components/exam/QuestionRichText';
import { askConfirm } from '@/lib/ui-feedback';
import { GRADE_SYNC_LABELS, type GradeSyncMode } from '@/lib/online-exam-grade-sync';
import { answerObjectionFromGradingAction } from './actions';

const normalizeDigits = (s: string) =>
  s.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\u200C\u200F]/g, '');

const TYPE_LABELS_FA: Record<string, string> = {
  MCQ_SINGLE: 'چندگزینه‌ای تک‌پاسخ', MCQ_MULTI: 'چندگزینه‌ای چندپاسخ',
  TRUE_FALSE: 'درست / غلط', SHORT_ANSWER: 'پاسخ کوتاه', NUMERICAL: 'عددی',
  MATCHING: 'جورکردن', ORDERING: 'مرتب‌سازی', ESSAY: 'تشریحی', DESCRIPTION: 'توضیح / راهنما',
};
const GRADING_STATUS_FA: Record<string, string> = {
  AUTO_GRADED: 'تصحیح خودکار', UNGRADED: 'تصحیح‌نشده', MANUAL_GRADED: 'تصحیح دستی',
  GRADING: 'در حال تصحیح', GRADED: 'نمره‌داده‌شده',
};

type QueueRow = {
  attemptId: number; studentName: string; studentCode: string; attemptNo: number;
  status: string; score: number | null; maxScore: number | null; percentage: number | null;
  submittedAt: string | null; pendingManual: number; level: string | null;
  objectionId: number | null; objectionStatus: string | null;
  objectionReason: string | null; objectionCreatedAt: string | null;
};
type FileRef = { id: string; name: string; url: string };
type GQ = {
  aqId: number; type: string; stem: string; score: number;
  autoScore: number | null; manualScore: number | null; finalScore: number | null;
  gradingStatus: string; graderComment: string | null; studentText: string | null;
  files: FileRef[]; selected: string | null; correctLabels: string[]; explanation: string | null;
  options: { label: string; body: string; isCorrect: boolean }[];
  answerView: string | null; correctView: string | null; isCorrect: boolean | null;
  media: { key: string; name?: string }[];
};
type ObjectionView = {
  id: number; status: string; reasonText: string; createdAt: string;
  professorReply: string | null; professorReplyAt: string | null;
};
type ExamSyncMeta = {
  gradeSyncMode: GradeSyncMode; gradeComponent: string; canApplySyncs: boolean;
  pending: number; applied: number; failed: number; reportOnly: number;
};
type Detail = {
  ok: true;
  attempt: Omit<QueueRow, 'pendingManual'> & { pendingManual: number };
  questions: GQ[];
  objection: ObjectionView | null;
};

const STATUS_FA: Record<string, string> = {
  IN_PROGRESS: 'در حال اجرا', SUBMITTING: 'در حال ارسال', SUBMITTED: 'ثبت‌شده',
  GRADING: 'در حال تصحیح', GRADED: 'نمره‌داده‌شده', PUBLISHED: 'نتیجه منتشرشده', VOIDED: 'ابطال‌شده',
};
const OBJECTION_STATUS_FA: Record<string, string> = {
  OBJECTION_PENDING: 'اعتراض باز — در انتظار پاسخ استاد',
  OBJECTION_ANSWERED: 'اعتراض — پاسخ داده شد',
  PENDING_HEAD: 'ارجاع به مدیرگروه',
  ASSIGNED: 'مصحح دوم تعیین شد',
  REJECTED: 'ردشده',
  NO_CHANGE: 'بازبینی — بدون تغییر',
  COUNCIL: 'ارجاع به شورای آموزشی',
  RESOLVED: 'مختومه',
};

export default function GradingClient({ examId }: { examId: number }) {
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [grades, setGrades] = useState<Record<number, { score: string; comment: string }>>({});
  const [baseline, setBaseline] = useState<Record<number, { score: string; comment: string }>>({});
  const [busy, setBusy] = useState(false);
  const [toast, setToast2] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [queueFilter, setQueueFilter] = useState<'all' | 'pending' | 'objection'>('all');
  const [meta, setMeta] = useState<ExamSyncMeta | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const listScrollRef = useRef(0);

  const hasUnsaved = useMemo(() =>
    Object.keys(grades).some(k => {
      const a = grades[Number(k)], b = baseline[Number(k)];
      return a && (!b || a.score !== b.score || a.comment !== b.comment);
    }), [grades, baseline]);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/grading`);
      const d = await res.json();
      if (d.ok) { setRows(d.rows); if (d.exam) setMeta(d.exam); }
      else setErr(d.error);
    } catch { setErr('ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.'); }
  }, [examId]);

  useEffect(() => { void loadList(); }, [loadList]);

  const open = async (attemptId: number) => {
    setOpenId(attemptId);
    setDetail(null);
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/grading/${attemptId}`);
      const d = await res.json();
      if (d.ok) {
        setDetail(d);
        const g: Record<number, { score: string; comment: string }> = {};
        // بلوک‌های DESCRIPTION بارم صفر دارند و کادر نمره نشان داده نمی‌شود.
        // نمرهٔ خودکار پیش‌پر نمی‌شود تا استاد در تصحیح مجدد به‌اشتباه آن را ثبت نکند؛
        // فقط نمرهٔ دستیِ پیشین برای اصلاح نمایش داده می‌شود.
        for (const q of d.questions) {
          if (q.type === 'DESCRIPTION') continue;
          g[q.aqId] = {
            score: q.manualScore != null ? String(q.manualScore) : '',
            comment: q.graderComment ?? '',
          };
        }
        setGrades(g);
        setBaseline(g);
      } else setErr(d.error);
    } catch { setErr('خطا در خواندن تلاش.'); }
  };

  const navigateTo = async (attemptId: number | null, force = false) => {
    if (hasUnsaved && !force) {
      const ok = await askConfirm({
        title: 'تغییرات ذخیره‌نشده',
        body: 'تغییرات نمره یا نظر مصحح هنوز ذخیره نشده است. بدون ذخیره ادامه می‌دهید؟',
        confirmText: 'بدون ذخیره ادامه',
        danger: true,
      });
      if (!ok) return;
    }
    listScrollRef.current = window.scrollY;
    setOpenId(attemptId);
    if (attemptId == null) {
      setDetail(null);
      requestAnimationFrame(() => window.scrollTo({ top: listScrollRef.current }));
    } else await open(attemptId);
  };

  const postGrade = async (aqId: number, payload: { score: string; comment: string }) => {
    if (!openId) return { ok: false, error: 'تلاش انتخاب نشده است.' };
    const raw = normalizeDigits(payload.score.trim());
    if (raw !== '') {
      const score = Number(raw);
      if (!Number.isFinite(score) || score < 0) return { ok: false, error: 'نمره باید عددی غیرمنفی باشد.' };
    }
    const res = await fetch(`/api/admin/online-exams/${examId}/grading/${openId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aqId, score: raw === '' ? 0 : Number(raw), comment: payload.comment }),
    });
    const d = await res.json();
    return d.ok ? { ok: true } : { ok: false, error: d.error ?? 'خطا در ذخیره.' };
  };

  const save = async (aqId: number) => {
    const g = grades[aqId];
    if (!g || g.score === '') { setToast2({ text: 'ابتدا نمره را وارد کنید.', kind: 'err' }); return; }
    setBusy(true);
    try {
      const r = await postGrade(aqId, g);
      if (r.ok) {
        setToast2({ text: 'نمره ذخیره شد.', kind: 'ok' });
        if (openId) await open(openId);
        await loadList();
      } else setToast2({ text: r.error ?? 'خطا در ذخیره.', kind: 'err' });
    } catch { setToast2({ text: 'خطا در ذخیره.', kind: 'err' }); }
    finally { setBusy(false); }
  };

  /** ذخیرهٔ یکجای تمام نمره‌ها و نظرات تغییریافتهٔ این تلاش. */
  const saveAll = async (): Promise<boolean> => {
    if (!openId || !detail) return false;
    const changed = Object.keys(grades).filter(k => {
      const q = grades[Number(k)], b = baseline[Number(k)];
      return q && (!b || q.score !== b.score || q.comment !== b.comment);
    }).map(Number);
    if (!changed.length) { setToast2({ text: 'تغییر ذخیره‌نشده‌ای نیست.', kind: 'ok' }); return true; }
    const missing = changed.find(id => !grades[id]?.score.trim());
    if (missing != null) {
      setToast2({ text: 'برای تمام سؤال‌های تغییریافته نمره وارد کنید.', kind: 'err' });
      return false;
    }
    setBusy(true);
    try {
      let okCount = 0;
      let lastError = '';
      for (const aqId of changed) {
        const r = await postGrade(aqId, grades[aqId]!);
        if (r.ok) okCount++;
        else lastError = r.error ?? 'خطا در ذخیره.';
      }
      await open(openId);
      await loadList();
      if (lastError) {
        setToast2({ text: `${okCount} نمره ذخیره شد؛ ${lastError}`, kind: 'err' });
        return false;
      }
      setToast2({ text: `${okCount} نمره ذخیره شد.`, kind: 'ok' });
      return true;
    } catch { setToast2({ text: 'خطا در ذخیره.', kind: 'err' }); return false; }
    finally { setBusy(false); }
  };

  /** ذخیرهٔ گروهی و رفتن به دانشجوی بعدی در صف تصحیح. */
  const saveAndNext = async () => {
    if (!await saveAll()) return;
    const idx = rows.findIndex(r => r.attemptId === openId);
    const next = rows.slice(idx + 1).find(r => queueFilter === 'pending' ? r.pendingManual > 0 : true)
      ?? rows.find(r => queueFilter === 'pending' ? r.pendingManual > 0 : true);
    if (next && next.attemptId !== openId) await open(next.attemptId);
    else { setOpenId(null); setDetail(null); await loadList(); }
  };

  const submitReply = async (requestId: number) => {
    if (replyText.trim().length < 5) {
      setToast2({ text: 'پاسخ استاد باید حداقل ۵ کاراکتر باشد.', kind: 'err' });
      return;
    }
    setReplyBusy(true);
    try {
      const r = await answerObjectionFromGradingAction(requestId, replyText.trim());
      if (r.ok) {
        setToast2({ text: r.message, kind: 'ok' });
        setReplyText('');
        if (openId) {
          await open(openId);
          await loadList();
        }
      } else setToast2({ text: r.error, kind: 'err' });
    } catch { setToast2({ text: 'ثبت پاسخ ناموفق بود.', kind: 'err' }); }
    finally { setReplyBusy(false); }
  };

  const applySyncs = async () => {
    if (!meta) return;
    const ok = await askConfirm({
      title: 'اعمال نمره در کارنامه',
      body: `نمرهٔ ${meta.pending + meta.failed} دانشجو در جزء کارنامه (${meta.gradeComponent}) ثبت و نمرهٔ نهایی آن‌ها بازمحاسبه می‌شود. دانشجویانی که نمرهٔ قطعی دارند تغییر نمی‌کنند. ادامه می‌دهید؟`,
      confirmText: 'اعمال در کارنامه',
    });
    if (!ok) return;
    setSyncBusy(true);
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/apply-grade-syncs`, { method: 'POST' });
      const d = await res.json();
      if (d.ok) {
        const failedNote = d.failed > 0 ? ` (${d.failed} مورد ناموفق)` : '';
        setToast2({ text: `نمرهٔ ${d.applied} دانشجو در کارنامه اعمال شد${failedNote}.`, kind: d.failed > 0 ? 'err' : 'ok' });
        await loadList();
      } else setToast2({ text: d.error ?? 'اعمال نمره ناموفق بود.', kind: 'err' });
    } catch {
      setToast2({ text: 'ارتباط با سامانه برقرار نشد.', kind: 'err' });
    } finally { setSyncBusy(false); }
  };

  const toastBox = toast ? (
    <div role={toast.kind === 'ok' ? 'status' : 'alert'}
      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${toast.kind === 'ok'
        ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100'
        : 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100'}`}>
      <span>{toast.text}</span>
      <button type="button" onClick={() => setToast2(null)} aria-label="بستن پیام" className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-md font-bold">×</button>
    </div>
  ) : null;

  if (openId && detail) {
    const a = detail.attempt;
    return (
      <div className="space-y-3" dir="rtl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <button type="button" onClick={() => void navigateTo(null)}
              className="text-2xs text-slate-500 hover:underline">← بازگشت به صف</button>
            <h1 className="text-lg font-black text-slate-900">{a.studentName} <span className="text-2xs text-slate-500">({a.studentCode})</span></h1>
            <p className="text-2xs text-slate-500">تلاش #{a.attemptNo} · {STATUS_FA[a.status] ?? a.status} · ثبت: {a.submittedAt ? formatJalaliDateTime(a.submittedAt) : '—'}</p>
            {a.level && <span className="mt-1 inline-block rounded bg-violet-100 px-2 py-0.5 text-2xs font-bold text-violet-800">سطح: {a.level}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void saveAll()}
              className="min-h-[44px] rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-800 disabled:opacity-50">
              {busy ? 'در حال ذخیره…' : `ذخیرهٔ گروهی${hasUnsaved ? ' *' : ''}`}
            </button>
            <button type="button" disabled={busy} onClick={() => void saveAndNext()}
              className="min-h-[44px] rounded-lg bg-sky-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
              ذخیره و دانشجوی بعدی
            </button>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-center">
              <div className="text-2xs text-slate-500">نمره</div>
              <div className="text-lg font-black">{a.score ?? '—'} / {a.maxScore ?? '—'}</div>
            </div>
          </div>
        </div>
        {toastBox}

        {/* اعتراض دانشجو به نمرهٔ همین تلاش — استاد همان‌جا می‌بیند و می‌تواند
            نمرهٔ سؤال‌ها را بازبینی/اصلاح کند (تصحیح مجدد آنلاین). */}
        {detail.objection && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded bg-amber-200 px-1.5 py-0.5 font-black text-amber-900">⚖️ اعتراض به نمره</span>
              <span className="font-bold text-amber-900">
                {OBJECTION_STATUS_FA[detail.objection.status] ?? detail.objection.status}
              </span>
              <span className="text-2xs text-amber-800">
                ثبت: {formatJalaliDateTime(detail.objection.createdAt)} · پرونده #{detail.objection.id}
              </span>
            </div>
            <p className="whitespace-pre-wrap rounded-lg bg-white/70 p-2 text-xs leading-5 text-slate-800">
              {detail.objection.reasonText}
            </p>
            {detail.objection.professorReply && (
              <p className="rounded-lg bg-emerald-50 p-2 text-xs text-emerald-900">
                پاسخ ثبت‌شدهٔ شما: {detail.objection.professorReply}
              </p>
            )}

            {/* پاسخ مستقیم به اعتراض همان‌جا — بدون رفتن به صفحهٔ «اعتراض و بازبینی» */}
            {detail.objection.status === 'OBJECTION_PENDING' && (
              <div className="rounded-xl border border-amber-200 bg-white/80 p-2.5 space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  پاسخ استاد به اعتراض (پس از ثبت، نتیجه به دانشجو اعلان و پیام داده می‌شود)
                  <textarea value={replyText} onChange={e => setReplyText(e.target.value)} rows={3}
                    placeholder="دلیل بررسی و نتیجهٔ تصحیح را بنویسید…"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm" />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void submitReply(detail.objection!.id)} disabled={replyBusy}
                    className="min-h-[44px] flex-1 rounded-lg bg-amber-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
                    ثبت پاسخ و اعلام به دانشجو
                  </button>
                  <Link prefetch={false} href="/admin/exam-reviews"
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">
                    اعتراض و بازبینی
                  </Link>
                </div>
              </div>
            )}

            <p className="text-2xs text-amber-900">
              نمرهٔ سؤال‌ها را در همین صفحه می‌توانید اصلاح و «ثبت نمره» کنید؛ سپس پاسخ اعتراض را ثبت نمایید تا نتیجه به دانشجو برسد.
            </p>
          </div>
        )}

        <div className="space-y-3">
          {detail.questions.map(q => {
            const g = grades[q.aqId];
            return (
              <div key={q.aqId} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-2xs text-slate-500">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700">
                    {TYPE_LABELS_FA[q.type] ?? q.type}
                  </span>
                  <span>· بارم: {q.score}</span>·
                  <span>وضعیت: {GRADING_STATUS_FA[q.gradingStatus] ?? q.gradingStatus}</span>
                  {q.autoScore != null && <span>· نمرهٔ خودکار: {q.autoScore}</span>}
                  {q.isCorrect === true && <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-800">پاسخ درست</span>}
                  {q.isCorrect === false && <span className="rounded bg-rose-100 px-1.5 py-0.5 font-bold text-rose-800">پاسخ نادرست</span>}
                </div>
                <QuestionRichText text={q.stem} media={q.media} className="text-sm font-medium text-slate-900" />

                {q.options.length > 0 && (
                  <ul className="mt-2 space-y-1 rounded-lg border border-slate-100 bg-slate-50 p-2 text-xs">
                    {q.options.map(o => (
                      <li key={o.label} className={`flex items-start gap-2 rounded px-1.5 py-0.5 ${o.isCorrect ? 'bg-emerald-50 text-emerald-900' : 'text-slate-700'}`}>
                        <b className="min-w-[1.5rem]">{o.label})</b>
                        <QuestionRichText text={o.body} className="flex-1" />
                        {o.isCorrect && <span className="text-2xs font-bold">(کلید)</span>}
                      </li>
                    ))}
                  </ul>
                )}

                {q.type !== 'ESSAY' && q.type !== 'DESCRIPTION' && (
                  <div className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                    <div>پاسخ دانشجو: <b>{q.answerView ?? '—'}</b></div>
                    {q.correctView && <div className="mt-0.5 text-emerald-700">پاسخ صحیح: <b>{q.correctView}</b></div>}
                    {q.correctLabels.length > 0 && <div className="mt-0.5 text-2xs text-slate-500">کلید: {formatAnswerKeyFa(q.correctLabels)}</div>}
                  </div>
                )}

                {q.studentText && q.studentText !== q.answerView && (
                  <div className="mt-2 whitespace-pre-wrap rounded-lg border border-slate-200 p-2 text-xs">{q.studentText}</div>
                )}

                {q.files.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {q.files.map(f => (
                      <a key={f.id} href={f.url} target="_blank" rel="noopener noreferrer"
                        className="rounded-lg border border-slate-200 p-1 text-2xs hover:border-sky-400">
                        {/\.(jpe?g|png|webp)$/i.test(f.name) && f.url
                          ? <img src={f.url} alt={f.name} className="h-24 w-24 rounded object-cover" />
                          : <span className="block px-2 py-3"><span aria-hidden="true">📄</span> {f.name}</span>}
                      </a>
                    ))}
                  </div>
                )}

                {q.explanation && (
                  <p className="mt-2 rounded-lg border border-sky-200 bg-sky-50 p-2 text-2xs text-sky-900">توضیح: {q.explanation}</p>
                )}

                {g && q.type !== 'DESCRIPTION' && (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <label className="text-2xs font-bold text-slate-600">
                      {q.finalScore != null ? `نمرهٔ فعلی (از ${q.score})` : `نمره (از ${q.score})`}
                      <input value={g.score} onChange={e => setGrades(gg => ({ ...gg, [q.aqId]: { ...gg[q.aqId]!, score: e.target.value } }))}
                        onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void saveAll(); } }}
                        inputMode="decimal" className="mt-1 w-24 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                    </label>
                    <label className="flex-1 text-2xs font-bold text-slate-600">
                      نظر مصحح
                      <input value={g.comment} onChange={e => setGrades(gg => ({ ...gg, [q.aqId]: { ...gg[q.aqId]!, comment: e.target.value } }))}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                    </label>
                    <button onClick={() => save(q.aqId)} disabled={busy}
                      className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
                      ثبت نمره
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
          <button type="button" disabled={busy} onClick={() => void saveAll()}
            className="min-h-[44px] rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
            ذخیرهٔ گروهی نمره‌ها (Ctrl+Enter)
          </button>
          <div className="flex gap-2">
            {(() => {
              const idx = rows.findIndex(r => r.attemptId === openId);
              const prev = idx > 0 ? rows[idx - 1] : null;
              const next = idx >= 0 ? rows[idx + 1] : null;
              return (
                <>
                  {prev && <button type="button" onClick={() => void navigateTo(prev.attemptId)}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">← دانشجوی قبل</button>}
                  {next && <button type="button" onClick={() => void navigateTo(next.attemptId)}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">دانشجوی بعد →</button>}
                </>
              );
            })()}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link prefetch={false} href={`/admin/online-exams/${examId}`} className="text-2xs text-slate-500 hover:underline">← بازگشت به سازنده</Link>
          <h1 className="text-lg font-black text-slate-900">صف تصحیح</h1>
        </div>
        <Link prefetch={false} href={`/admin/online-exams/${examId}/report`} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">
          گزارش و تحلیل
        </Link>
      </div>
      {err && <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{err}</div>}
      {meta && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-2xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-slate-100 px-2 py-0.5 font-bold text-slate-700">
              هم‌گام‌سازی کارنامه: {GRADE_SYNC_LABELS[meta.gradeSyncMode] ?? meta.gradeSyncMode}
            </span>
            <span className="text-slate-500">جزء: {meta.gradeComponent}</span>
            {meta.pending > 0 && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">{meta.pending} در انتظار اعمال</span>}
            {meta.failed > 0 && <span className="rounded bg-rose-100 px-1.5 py-0.5 font-bold text-rose-800">{meta.failed} ناموفق</span>}
            {meta.applied > 0 && <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-800">{meta.applied} اعمال‌شده</span>}
            {meta.reportOnly > 0 && <span className="text-slate-500">{meta.reportOnly} گزارش‌شده</span>}
          </div>
          {meta.canApplySyncs && meta.gradeSyncMode === 'MANUAL_APPLY' && (meta.pending + meta.failed) > 0 && (
            <button type="button" onClick={() => void applySyncs()} disabled={syncBusy}
              className="min-h-[44px] rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
              {syncBusy ? 'در حال اعمال…' : 'اعمال در کارنامه'}
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {([['all', 'همه'], ['pending', 'در انتظار تصحیح'], ['objection', 'دارای اعتراض']] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setQueueFilter(k)}
            className={`min-h-[44px] rounded-lg border px-3 py-1.5 text-xs font-bold ${queueFilter === k
              ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
            {label}
          </button>
        ))}
        <span className="mr-auto text-2xs text-slate-500">{rows.length} تلاش</span>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-right text-xs">
          <caption className="sr-only">صف تصحیح</caption>
          <thead>
            <tr className="bg-slate-100 text-slate-600">
              <th scope="col" className="p-2.5">دانشجو</th><th scope="col" className="p-2.5">کد</th><th scope="col" className="p-2.5">تلاش</th>
              <th scope="col" className="p-2.5">وضعیت</th><th scope="col" className="p-2.5">نمره</th><th scope="col" className="p-2.5">سطح</th>
              <th scope="col" className="p-2.5">در انتظار تصحیح</th><th scope="col" className="p-2.5">اعتراض</th>
              <th scope="col" className="p-2.5 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {rows.filter(r => queueFilter === 'all'
              || (queueFilter === 'pending' && r.pendingManual > 0)
              || (queueFilter === 'objection' && Boolean(r.objectionStatus))).map(r => (
              <tr key={r.attemptId} className="border-b border-slate-100 hover:bg-slate-50">
                <th scope="row" className="p-2.5 font-bold">{r.studentName}</th>
                <td className="p-2.5 text-2xs">{r.studentCode}</td>
                <td className="p-2.5 text-2xs">#{r.attemptNo}</td>
                <td className="p-2.5 text-2xs">{STATUS_FA[r.status] ?? r.status}</td>
                <td className="p-2.5 font-bold">{r.score ?? '—'} / {r.maxScore ?? '—'}</td>
                <td className="p-2.5 text-2xs">{r.level ?? '—'}</td>
                <td className="p-2.5">
                  {r.pendingManual > 0
                    ? <span className="rounded bg-rose-100 px-1.5 py-0.5 text-2xs font-bold text-rose-800">{r.pendingManual}</span>
                    : <span className="text-2xs text-emerald-700">—</span>}
                </td>
                <td className="p-2.5 text-2xs">
                  {r.objectionStatus
                    ? (
                      <span
                        title={r.objectionReason ?? undefined}
                        className={`rounded px-1.5 py-0.5 font-bold ${
                          r.objectionStatus === 'OBJECTION_PENDING'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-700'
                        }`}>
                        {r.objectionStatus === 'OBJECTION_PENDING' ? 'اعتراض باز' : (OBJECTION_STATUS_FA[r.objectionStatus] ?? r.objectionStatus)}
                      </span>
                    )
                    : <span className="text-slate-400">—</span>}
                </td>
                <td className="p-2.5 text-center">
                  <button onClick={() => void navigateTo(r.attemptId)} className="font-bold text-sky-700 hover:underline">
                    {r.pendingManual > 0 ? 'تصحیح' : r.objectionStatus ? 'تصحیح مجدد' : 'مشاهده'}
                  </button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-slate-400">تلاشی برای تصحیح نیست.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
