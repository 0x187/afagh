'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { askConfirm } from '@/lib/ui-feedback';

type ItemStat = {
  questionId: number; answered: number; correctCount: number; pValue: number | null;
  discrimination: number | null; avgScore: number; maxScore: number; manualPending: number;
  optionCounts: Record<string, number>;
};
type Analysis = {
  ok: true;
  summary: { attempts: number; graded: number; avgPercentage: number | null; passRate: number | null; manualPending: number };
  distribution: { bucket: string; count: number }[];
  levels: { label: string; count: number; minPercent: number | null }[];
  items: { questionId: number; stem: string; type: string; maxScore: number }[];
  stats: ItemStat[];
};

export default function ReportClient({ examId }: { examId: number }) {
  const [data, setData] = useState<Analysis | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/analysis`);
      const d = await res.json();
      if (d.ok) setData(d);
      else setErr(d.error);
    } catch { setErr('ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.'); }
  }, [examId]);

  useEffect(() => { void load(); }, [load]);

  const publish = async () => {
    const ok = await askConfirm({
      title: 'انتشار نتایج',
      body: 'نتیجهٔ همهٔ تلاشهای نمرهدار برای دانشجوها منتشر میشود.',
      confirmText: 'انتشار',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/publish-results`, { method: 'POST' });
      const d = await res.json();
      setToast(d.ok ? `${d.published} تلاش منتشر شد.` : d.error);
      if (d.ok) await load();
    } catch { setToast('خطا در انتشار.'); }
    finally { setBusy(false); }
  };

  const maxCount = data ? Math.max(1, ...data.distribution.map(d => d.count)) : 1;
  const maxLevel = data ? Math.max(1, ...(data.levels ?? []).map(d => d.count)) : 1;
  const stemOf = (qid: number) => data?.items.find(i => i.questionId === qid);

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link prefetch={false} href={`/admin/online-exams/${examId}`} className="text-2xs text-slate-500 hover:underline">← بازگشت به سازنده</Link>
          <h1 className="text-lg font-black text-slate-900">گزارش و تحلیل آزمون</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link prefetch={false} href={`/admin/online-exams/reports?examId=${examId}`} className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-800">
            گزارش پایش (فقط خواندنی)
          </Link>
          <a href={`/api/admin/online-exams/${examId}/results-csv`} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">
            خروجی CSV
          </a>
          <Link prefetch={false} href={`/admin/online-exams/${examId}/grading`} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">
            صف تصحیح
          </Link>
          <button onClick={publish} disabled={busy}
            className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
            انتشار نتیجه برای دانشجوها
          </button>
        </div>
      </div>

      {err && <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{err}</div>}
      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>{toast}</span><button onClick={() => setToast(null)} className="font-bold">×</button>
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            {[
              ['تلاش‌ها', data.summary.attempts, 'bg-white'],
              ['نمره‌داده‌شده', data.summary.graded, 'bg-white'],
              ['میانگین ٪', data.summary.avgPercentage ?? '—', 'bg-sky-50 border-sky-200'],
              ['نرخ قبولی', data.summary.passRate == null ? '—' : `${Math.round(data.summary.passRate * 100)}٪`, 'bg-emerald-50 border-emerald-200'],
              ['در انتظار تصحیح', data.summary.manualPending, 'bg-amber-50 border-amber-200'],
            ].map(([l, v, cls]) => (
              <div key={String(l)} className={`rounded-xl border border-slate-200 p-3 ${cls}`}>
                <div className="text-2xs text-slate-500">{l}</div>
                <div className="text-xl font-black text-slate-900">{String(v)}</div>
              </div>
            ))}
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 font-black">توزیع نمره</h2>
            <div className="space-y-1.5">
              {data.distribution.map(d => (
                <div key={d.bucket} className="flex items-center gap-2 text-2xs">
                  <span className="w-16 text-slate-600">{d.bucket}</span>
                  <div className="h-4 flex-1 rounded bg-slate-100">
                    <div className="h-4 rounded bg-sky-600" style={{ width: `${(d.count / maxCount) * 100}%` }} />
                  </div>
                  <span className="w-8 text-left font-bold">{d.count}</span>
                </div>
              ))}
            </div>
          </section>

          {(data.levels?.length ?? 0) > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="mb-1 font-black">توزیع سطح</h2>
              <p className="mb-3 text-2xs text-slate-500">
                بر اساس «حداقل درصد» تعریف‌شده در سازنده؛ سطح هر تلاش در لحظهٔ نمره‌دهی قفل شده است.
              </p>
              <div className="space-y-1.5">
                {data.levels.map(d => (
                  <div key={d.label} className="flex items-center gap-2 text-2xs">
                    <span className="w-20 text-slate-600">
                      {d.label}
                      {d.minPercent != null && <span className="text-slate-400"> ({d.minPercent}٪+)</span>}
                    </span>
                    <div className="h-4 flex-1 rounded bg-slate-100">
                      <div className="h-4 rounded bg-violet-600" style={{ width: `${(d.count / maxLevel) * 100}%` }} />
                    </div>
                    <span className="w-8 text-left font-bold">{d.count}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 className="mb-1 font-black">تحلیل سؤال‌ها</h2>
            <p className="mb-2 text-2xs text-slate-500">
              سختی (p-value): نزدیک ۰٫۵ خوب است؛ نزدیک ۱ خیلی آسان. تمایز: نزدیک +۱ خوب؛ منفی یعنی ضعیف‌ها بهتر پاسخ داده‌اند.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-2xs">
                <caption className="sr-only">تحلیل سؤال‌های آزمون</caption>
                <thead>
                  <tr className="bg-slate-100 text-slate-600">
                    <th scope="col" className="p-2">سؤال</th><th scope="col" className="p-2">نوع</th><th scope="col" className="p-2">بارم</th>
                    <th scope="col" className="p-2">پاسخ‌داده</th><th scope="col" className="p-2">درست</th><th scope="col" className="p-2">سختی</th>
                    <th scope="col" className="p-2">تمایز</th><th scope="col" className="p-2">میانگین</th><th scope="col" className="p-2">گزینه‌ها</th>
                  </tr>
                </thead>
                <tbody>
                  {data.stats.map(st => {
                    const info = stemOf(st.questionId);
                    return (
                      <tr key={st.questionId} className="border-b border-slate-100 align-top">
                        <th scope="row" className="max-w-xs p-2 text-right font-normal">{info?.stem ?? `#${st.questionId}`}</th>
                        <td className="p-2">{info?.type ?? '—'}</td>
                        <td className="p-2">{st.maxScore}</td>
                        <td className="p-2">{st.answered}</td>
                        <td className="p-2">{st.correctCount}</td>
                        <td className="p-2 font-bold">{st.pValue ?? '—'}</td>
                        <td className={`p-2 font-bold ${st.discrimination != null && st.discrimination < 0 ? 'text-rose-700' : ''}`}>
                          {st.discrimination ?? '—'}
                        </td>
                        <td className="p-2">{st.avgScore}</td>
                        <td className="p-2 text-slate-500">
                          {Object.entries(st.optionCounts).map(([k, v]) => `${k}:${v}`).join(' · ') || '—'}
                        </td>
                      </tr>
                    );
                  })}
                  {data.stats.length === 0 && <tr><td colSpan={9} className="p-6 text-center text-slate-400">هنوز تلاش نمره‌داری نیست.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      {!data && !err && <p className="text-center text-sm text-slate-500">در حال بارگذاری…</p>}
    </div>
  );
}
