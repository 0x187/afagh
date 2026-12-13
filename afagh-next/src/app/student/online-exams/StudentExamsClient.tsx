'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { StudentExamRow } from '@/lib/online-exam-attempt-engine';
import { formatJalaliDateTime } from '@/lib/calendar';
import { EXAM_TYPE_LABELS, STATUS_LABELS } from '@/lib/online-exam-labels';

export default function StudentExamsClient({ rows }: { rows: StudentExamRow[] }) {
  const router = useRouter();
  const [toast, setToast] = useState<string | null>(null);
  const [starting, setStarting] = useState<number | null>(null);

  const listed = useMemo(() => rows, [rows]);

  const startExam = async (examId: number) => {
    if (!(await window.confirm('آزمون شروع شود؟ پس از شروع، زمان باقی‌مانده از لحظهٔ شروع محاسبه می‌شود.'))) return;
    setStarting(examId);
    try {
      const res = await fetch('/api/exam/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId }),
      });
      const d = await res.json();
      if (d.ok) {
        router.push(`/student/online-exams/attempt/${d.attemptId}`);
        return;
      }
      setToast(d.error ?? 'شروع آزمون ناموفق بود.');
    } catch {
      setToast('خطا در ارتباط با سرور.');
    } finally {
      setStarting(null);
    }
  };

  const actionFor = (r: StudentExamRow) => {
    // آزمون با قفل سخت: ابتدا صفحهٔ پیش‌پرواز (تست دستگاه/SEB/وب‌کم) تا زمان
    // آزمون با سردرگمی «چرا ذخیره نمی‌شود» نسوزد.
    const preflight = `/student/online-exams/${r.examId}/check`;
    if (r.activeAttemptId) {
      return (
        <span className="flex flex-col items-center gap-1">
          <Link prefetch={false} href={`/student/online-exams/attempt/${r.activeAttemptId}`} className="font-bold text-emerald-700 hover:underline">ادامهٔ آزمون</Link>
          {r.lockdownLevel !== 'NONE' && (
            <Link prefetch={false} href={preflight} className="text-3xs text-slate-500 underline">تست دستگاه / SEB</Link>
          )}
        </span>
      );
    }
    if (r.status === 'PUBLISHED' && r.attemptsUsed < r.attemptsAllowed) {
      if (r.lockdownLevel !== 'NONE') {
        return (
          <Link prefetch={false} href={preflight}
            className="rounded-lg bg-sky-700 px-3 py-1.5 text-2xs font-bold text-white">
            آماده‌سازی و شروع
          </Link>
        );
      }
      return (
        <button onClick={() => startExam(r.examId)} disabled={starting === r.examId}
          className="rounded-lg bg-sky-700 px-3 py-1.5 text-2xs font-bold text-white disabled:opacity-50">
          {starting === r.examId ? 'در حال شروع…' : 'شروع آزمون'}
        </button>
      );
    }
    if (r.lastAttemptId) {
      return (
        <span className="text-2xs text-slate-500">
          {r.lastScore != null ? `نمرهٔ ثبت‌شده: ${r.lastScore}` : 'ثبت‌شده — در انتظار تصحیح'}
        </span>
      );
    }
    if (r.status === 'CLOSED') return <span className="text-2xs text-slate-400">بسته‌شده</span>;
    return <span className="text-2xs text-slate-400">—</span>;
  };

  return (
    <div className="space-y-4" dir="rtl">
      <div>
        <h1 className="text-xl font-black text-slate-900">آزمون‌های آنلاین</h1>
        <p className="text-xs text-slate-500">آزمون‌های درس‌هایی که ثبت‌نام کرده‌اید — با تایمردر سرور و ذخیرهٔ خودکار</p>
      </div>

      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>{toast}</span>
          <button onClick={() => setToast(null)} className="font-bold">×</button>
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-right text-xs">
          <thead>
            <tr className="bg-slate-100 text-slate-600">
              <th className="p-2.5">عنوان</th>
              <th className="p-2.5">درس</th>
              <th className="p-2.5">نوع</th>
              <th className="p-2.5">پنجرهٔ آزمون</th>
              <th className="p-2.5">مدت</th>
              <th className="p-2.5">تلاش</th>
              <th className="p-2.5 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {listed.map(r => (
              <tr key={r.examId} className="border-b border-slate-100 hover:bg-slate-50">
                <td className="p-2.5 font-bold text-slate-800">{r.title}</td>
                <td className="p-2.5 text-2xs text-slate-600">{r.course}</td>
                <td className="p-2.5 text-2xs text-slate-600">
                  {EXAM_TYPE_LABELS[r.examType] ?? r.examType}
                  {r.lockdownLevel === 'STRICT' && (
                    <span className="mr-1 rounded bg-rose-100 px-1 py-0.5 text-3xs font-bold text-rose-800">SEB</span>
                  )}
                  {r.lockdownLevel === 'BASIC' && (
                    <span className="mr-1 rounded bg-amber-100 px-1 py-0.5 text-3xs font-bold text-amber-800">قفل پایه</span>
                  )}
                </td>
                <td className="p-2.5 text-2xs text-slate-600">
                  {r.startAt ? formatJalaliDateTime(r.startAt) : '—'} تا {r.endAt ? formatJalaliDateTime(r.endAt) : '—'}
                </td>
                <td className="p-2.5 text-2xs text-slate-600">{r.durationMinutes} دقیقه</td>
                <td className="p-2.5 text-2xs text-slate-600">
                  {r.attemptsUsed}/{r.attemptsAllowed}
                  {r.lastPercentage != null && <span className="mr-2 text-emerald-700">· {r.lastPercentage}٪</span>}
                </td>
                <td className="p-2.5 text-center">{actionFor(r)}</td>
              </tr>
            ))}
            {listed.length === 0 && (
              <tr><td colSpan={7} className="p-8 text-center text-slate-400">آزمونی برای شما منتشر نشده است.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="text-3xs text-slate-400">
        وضعیت آزمون‌ها: {STATUS_LABELS.PUBLISHED} یعنی باز است؛ پس از شروع، صفحه را ببندید و دوباره باز کنید، پاسخ‌ها ذخیره شده‌اند.
      </p>
    </div>
  );
}
