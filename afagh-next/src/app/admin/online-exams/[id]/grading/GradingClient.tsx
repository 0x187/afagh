'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatJalaliDateTime } from '@/lib/calendar';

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
};
type ObjectionView = {
  id: number; status: string; reasonText: string; createdAt: string;
  professorReply: string | null; professorReplyAt: string | null;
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
  const [busy, setBusy] = useState(false);
  const [toast, setToast2] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/grading`);
      const d = await res.json();
      if (d.ok) setRows(d.rows);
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
        // همهٔ سؤال‌ها قابل ویرایش‌اند (تصحیح مجدد آنلاین): نمرهٔ فعلی پیش‌پر
        // می‌شود تا استاد هنگام اعتراض بتواند نمره را اصلاح/ثبت کند.
        for (const q of d.questions) {
          g[q.aqId] = {
            score: q.finalScore != null ? String(q.finalScore) : (q.manualScore != null ? String(q.manualScore) : ''),
            comment: q.graderComment ?? '',
          };
        }
        setGrades(g);
      } else setErr(d.error);
    } catch { setErr('خطا در خواندن تلاش.'); }
  };

  const save = async (aqId: number) => {
    if (!openId) return;
    const g = grades[aqId];
    if (!g || g.score === '') return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/grading/${openId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aqId, score: Number(g.score), comment: g.comment }),
      });
      const d = await res.json();
      if (d.ok) {
        setToast2('نمره ذخیره شد.');
        await open(openId);
        await loadList();
      } else setToast2(d.error);
    } catch { setToast2('خطا در ذخیره.'); }
    finally { setBusy(false); }
  };

  const toastBox = toast ? (
    <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <span>{toast}</span><button onClick={() => setToast2(null)} className="font-bold">×</button>
    </div>
  ) : null;

  if (openId && detail) {
    const a = detail.attempt;
    return (
      <div className="space-y-3" dir="rtl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Link prefetch={false} href={`/admin/online-exams/${examId}/grading`} onClick={() => setOpenId(null)} className="text-2xs text-slate-500 hover:underline">← بازگشت به صف</Link>
            <h1 className="text-lg font-black text-slate-900">{a.studentName} <span className="text-2xs text-slate-500">({a.studentCode})</span></h1>
            <p className="text-2xs text-slate-500">تلاش #{a.attemptNo} · {STATUS_FA[a.status] ?? a.status} · ثبت: {a.submittedAt ? formatJalaliDateTime(a.submittedAt) : '—'}</p>
            {a.level && <span className="mt-1 inline-block rounded bg-violet-100 px-2 py-0.5 text-2xs font-bold text-violet-800">سطح: {a.level}</span>}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-center">
            <div className="text-2xs text-slate-500">نمره</div>
            <div className="text-lg font-black">{a.score ?? '—'} / {a.maxScore ?? '—'}</div>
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
              <p className="rounded-lg bg-emerald-50 p-2 text-2xs text-emerald-900">
                پاسخ ثبت‌شدهٔ شما: {detail.objection.professorReply}
              </p>
            )}
            <p className="text-2xs text-amber-900">
              نمرهٔ سؤال‌ها را در همین صفحه می‌توانید اصلاح و «ثبت نمره» کنید. برای ثبت پاسخ رسمی اعتراض به{' '}
              <Link prefetch={false} href="/admin/exam-reviews" className="font-bold underline">اعتراض و بازبینی</Link>{' '}
              بروید.
            </p>
          </div>
        )}

        <div className="space-y-3">
          {detail.questions.map(q => {
            const g = grades[q.aqId];
            return (
              <div key={q.aqId} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-2xs text-slate-500">
                  <span>{q.type}</span>·<span>بارم: {q.score}</span>·
                  <span>وضعیت: {q.gradingStatus}</span>
                  {q.autoScore != null && <span>· نمرهٔ خودکار: {q.autoScore}</span>}
                </div>
                <div className="text-sm font-medium text-slate-900">{q.stem}</div>

                {q.type !== 'ESSAY' && (
                  <div className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                    پاسخ دانشجو: <b>{q.selected ?? '—'}</b>
                    {q.correctLabels.length > 0 && <span className="mr-2 text-emerald-700">کلید: {q.correctLabels.join(',')}</span>}
                  </div>
                )}

                {q.studentText && (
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

                {g && (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <label className="text-2xs font-bold text-slate-600">
                      {q.finalScore != null ? `نمرهٔ فعلی (از ${q.score})` : `نمره (از ${q.score})`}
                      <input value={g.score} onChange={e => setGrades(gg => ({ ...gg, [q.aqId]: { ...gg[q.aqId]!, score: e.target.value } }))}
                        inputMode="decimal" className="mt-1 w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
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
            {rows.map(r => (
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
                  <button onClick={() => open(r.attemptId)} className="font-bold text-sky-700 hover:underline">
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
