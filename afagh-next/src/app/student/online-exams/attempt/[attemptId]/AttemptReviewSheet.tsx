'use client';

import { useState } from 'react';
import { QUESTION_TYPE_LABELS, REVIEW_PHASE_LABELS } from '@/lib/online-exam-labels';
import QuestionRichText from '@/components/exam/QuestionRichText';

type ReviewData = {
  ok: true;
  phase: 'immediate' | 'open' | 'closed';
  examTitle: string;
  submittedAt: string | null;
  needsManual: boolean;
  overall: { score: number; maxScore: number; percentage: number; passed: boolean | null; level: { label: string } | null } | null;
  items: {
    order: number; type: string; stem: string; options: { label: string; body: string }[];
    media?: { key: string; name?: string }[]; maxScore: number;
    own: string | null; correct: string | null; correctFlag?: boolean | null;
    score: number | null; explanation: string | null; graderComment: string | null; needsManual: boolean;
  }[];
};

/**
 * برگهٔ بازبینی تفصیلی دانشجو — دریافت از `/api/exam/attempt/[id]/review`.
 * هر قلم سمت سرور طبق ماتریس بازخورد پالایش شده؛ اینجا فقط نمایش است.
 */
export default function AttemptReviewSheet({ attemptId }: { attemptId: number }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ReviewData | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/exam/attempt/${attemptId}/review`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.ok) setError(json.error ?? 'خواندن برگهٔ بازبینی ناموفق بود.');
      else setData(json as ReviewData);
    } catch {
      setError('ارتباط با سامانه برقرار نشد.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-3">
      <button type="button"
        onClick={() => { setOpen(o => !o); if (!open && !data && !loading) void load(); }}
        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
        {open ? 'بستن برگهٔ بازبینی' : 'مشاهدهٔ برگهٔ بازبینی'}
      </button>

      {open && (
        <div className="mt-3 space-y-3 text-right">
          {loading && <p className="text-sm text-slate-500">در حال دریافت…</p>}
          {error && <p className="rounded-lg border border-rose-300 bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
          {data && (
            <>
              <p className="text-2xs text-slate-500">
                مرحلهٔ بازخورد: <b>{REVIEW_PHASE_LABELS[data.phase] ?? data.phase}</b>
                {data.needsManual && <span className="text-amber-700"> · پاسخ تشریحی در انتظار تصحیح است</span>}
              </p>
              {data.overall && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                  نمرهٔ کل: <b>{data.overall.score}</b> از <b>{data.overall.maxScore}</b>
                  {data.overall.percentage != null && <span> · {data.overall.percentage}٪</span>}
                  {data.overall.passed != null && <span> · {data.overall.passed ? 'قبول' : 'مردود'}</span>}
                  {data.overall.level && <span> · سطح: <b>{data.overall.level.label}</b></span>}
                </div>
              )}
              {!data.overall && (
                <p className="text-2xs text-slate-500">نمایش نمرهٔ کل طبق سیاست آزمون و ماتریس بازخورد در این مرحله مجاز نیست.</p>
              )}
              {data.items.length === 0 && <p className="text-sm text-slate-500">سؤالی برای بازبینی نیست.</p>}
              {data.items.map(it => (
                <div key={it.order} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-black text-slate-800">سؤال {it.order} · {QUESTION_TYPE_LABELS[it.type] ?? it.type}</span>
                    {it.correctFlag === true && <span className="rounded bg-emerald-100 px-2 py-0.5 text-2xs font-bold text-emerald-800">درست</span>}
                    {it.correctFlag === false && <span className="rounded bg-rose-100 px-2 py-0.5 text-2xs font-bold text-rose-800">نادرست</span>}
                    {(it.score != null || it.needsManual) && (
                      <span className="text-2xs text-slate-600">
                        نمره: <b>{it.needsManual ? 'در انتظار تصحیح' : it.score}</b> از {it.maxScore}
                      </span>
                    )}
                  </div>
                  {it.stem && <QuestionRichText text={it.stem} media={it.media} className="mt-2 text-sm font-medium text-slate-900" />}
                  {it.options.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
                      {it.options.map(o => (
                        <li key={o.label} className="flex gap-1"><b>{o.label})</b><QuestionRichText text={o.body} /></li>
                      ))}
                    </ul>
                  )}
                  {it.own != null && <p className="mt-2 text-xs text-slate-700">پاسخ شما: <b>{it.own}</b></p>}
                  {it.correct != null && <p className="mt-1 text-xs text-emerald-800">پاسخ صحیح: <b>{it.correct}</b></p>}
                  {it.explanation && <p className="mt-1 text-xs text-slate-600">توضیح: {it.explanation}</p>}
                  {it.graderComment && <p className="mt-1 text-xs text-sky-800">دیدگاه مصحح: {it.graderComment}</p>}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
