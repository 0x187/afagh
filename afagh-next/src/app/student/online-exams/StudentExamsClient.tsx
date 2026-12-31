'use client';

import { useMemo, useState } from 'react';
import NotificationBell from '@/components/notifications/NotificationBell';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { StudentExamRow } from '@/lib/online-exam-attempt-engine';
import { formatJalaliDateTime } from '@/lib/calendar';
import { EXAM_TYPE_LABELS, STATUS_LABELS } from '@/lib/online-exam-labels';
import { askConfirm } from '@/lib/ui-feedback';
import { createObjectionAction, createReviewRequestAction } from './actions';
import { reviewStatusLabel } from '@/lib/grade-objection-core';

export default function StudentExamsClient({ rows }: { rows: StudentExamRow[] }) {
  const router = useRouter();
  const [toast, setToast] = useState<string | null>(null);
  const [starting, setStarting] = useState<number | null>(null);
  const [appealFor, setAppealFor] = useState<StudentExamRow | null>(null);
  const [appealKind, setAppealKind] = useState<'OBJECTION' | 'REVIEW'>('OBJECTION');

  const listed = useMemo(() => rows, [rows]);

  const startExam = async (examId: number) => {
    const ok = await askConfirm({
      title: 'شروع آزمون',
      body: 'پس از شروع، زمان باقیمانده از لحظهٔ شروع محاسبه میشود.',
      confirmText: 'شروع آزمون',
    });
    if (!ok) return;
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
      setToast((d.error ?? 'شروع آزمون انجام نشد.') + (d.nextStep ? ` ${d.nextStep}` : '')); 
    } catch {
      setToast('ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
    } finally {
      setStarting(null);
    }
  };

/** P1-E1: نشان «شرط اجرا» — دانشجو پیش از شروع میفهمد چه انتظاری داشته باشد. */
const conditionBadges = (r: StudentExamRow) => (
  <>
    {r.lockdownLevel === 'STRICT' && (
      <span className="rounded bg-rose-100 px-1 py-0.5 text-xs font-bold text-rose-800">SEB</span>
    )}
    {r.lockdownLevel === 'BASIC' && (
      <span className="rounded bg-amber-100 px-1 py-0.5 text-xs font-bold text-amber-800">قفل پایه</span>
    )}
    {r.lockdownLevel === 'NONE' && (
      <span className="rounded bg-slate-100 px-1 py-0.5 text-xs font-bold text-slate-600">بدون قفل</span>
    )}
    {r.webcamRequired && (
      <span className="rounded bg-indigo-100 px-1 py-0.5 text-xs font-bold text-indigo-800">وب‌کم</span>
    )}
    <span className="rounded bg-sky-100 px-1 py-0.5 text-xs font-bold text-sky-800">تایمردار</span>
  </>
);

  const actionFor = (r: StudentExamRow) => {    // آزمون با قفل سخت: ابتدا صفحهٔ پیش‌پرواز (تست دستگاه/SEB/وب‌کم) تا زمان
    // آزمون با سردرگمی «چرا ذخیره نمی‌شود» نسوزد.
    const preflight = `/student/online-exams/${r.examId}/check`;
    if (r.activeAttemptId) {
      return (
        <span className="flex flex-col items-center gap-1">
          <Link prefetch={false} href={`/student/online-exams/attempt/${r.activeAttemptId}`} className="font-bold text-emerald-700 hover:underline">ادامهٔ آزمون</Link>
          {r.lockdownLevel !== 'NONE' && (
            <Link prefetch={false} href={preflight} className="text-xs text-slate-500 underline">تست دستگاه / SEB</Link>
          )}
        </span>
      );
    }
    if ((r.status === 'PUBLISHED' || r.status === 'RUNNING') && r.attemptsUsed < r.attemptsAllowed) {
      if (r.lockdownLevel !== 'NONE') {
        return (
          <Link prefetch={false} href={preflight}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-sky-700 px-3 py-1.5 text-sm font-bold text-white">
            آماده‌سازی و شروع
          </Link>
        );
      }
      return (
        <button onClick={() => startExam(r.examId)} disabled={starting === r.examId}
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-sky-700 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">
          {starting === r.examId ? 'در حال شروع…' : 'شروع آزمون'}
        </button>
      );
    }
    if (r.lastAttemptId) {
      // اعتراض فقط وقتی فعال است که استاد تصحیح را کامل کرده باشد — نه
      // به‌محض ارسال پاسخ‌ها (submitCore نمرهٔ خودکار عینی‌ها را حتی در تلاش
      // SUBMITTED می‌نویسد). نمایش عدد نمره تابع resultPolicy است، ولی
      // امکان اعتراض به نمرهٔ تصحیح‌شده به انتشار نتیجه موکول نمیشود.
      const graded = r.gradedAttemptId != null;
      const hasVisibleGrade = graded && r.resultVisible && r.lastScore != null;
      const appealOpen = r.appealStatus != null && !['OBJECTION_ANSWERED', 'NO_CHANGE', 'RESOLVED', 'REJECTED'].includes(r.appealStatus);
      const appealClosed = r.appealStatus != null && !appealOpen;
      // اعتراض موقت پاسخ داده شده و اکنون نمرات نهایی شده: مسیر بازبینی جداگانه باز است.
      const canReviewAfterObjection = r.appealKind === 'OBJECTION'
        && r.appealStatus === 'OBJECTION_ANSWERED' && r.gradesFinalized;
      const canSubmitNew = r.appealStatus == null || canReviewAfterObjection;
      const nextKind: 'OBJECTION' | 'REVIEW' = canReviewAfterObjection || r.gradesFinalized ? 'REVIEW' : 'OBJECTION';
      return (
        <span className="flex flex-col items-center gap-1">
          <span className="text-sm text-slate-500">
            {hasVisibleGrade
              ? `نمرهٔ ثبت‌شده: ${r.lastScore}`
              : graded
                ? 'تصحیح شد — در انتظار انتشار نتیجه'
                : 'ارسال‌شده — در انتظار تصحیح استاد'}
          </span>
          {graded && canSubmitNew && (
            <button
              onClick={() => { setAppealFor(r); setAppealKind(nextKind); }}
              className="text-xs font-bold text-amber-800 underline">
              {nextKind === 'REVIEW' ? 'درخواست بازبینی نمره' : 'اعتراض به نمره'}
            </button>
          )}
          {appealOpen && (
            <span className="text-xs font-bold text-sky-800">درخواست شما در جریان است</span>
          )}
          {appealClosed && (
            <span className="text-xs font-bold text-slate-600">
              {reviewStatusLabel(r.appealStatus)} — پاسخ/نتیجه در کارنامه
            </span>
          )}
        </span>
      );
    }
    if (r.status === 'CLOSED') return <span className="text-sm text-slate-400">بسته‌شده</span>;
    return <span className="text-sm text-slate-400">—</span>;
  };

  return (
    <div className="space-y-4" dir="rtl">
      {/* زنگ درون‌صفحه‌ای فقط زیر lg: سربرگ دسکتاپ (`hidden lg:flex` در layout) زنگ خودش را دارد
          و نمایش هم‌زمان این دو بود که دو دکمهٔ «اعلان‌ها» را روی هم می‌آورد (F-P0-6).
          زنگ شیت موبایل (StudentNav) هم فقط هنگام باز بودن منوی مودال سوار می‌شود. */}
      <div className="flex items-center justify-end lg:hidden">
        <NotificationBell variant="panel" />
      </div>

      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>{toast}</span>
          <button onClick={() => setToast(null)} className="font-bold">×</button>
        </div>
      )}

      {/* کارت‌های موبایل — جانشین جدول ۷ستونه در عرضهای باریک (P0-E2) */}
      <div className="space-y-3 md:hidden print:hidden">
        {listed.map(r => (
          <div key={r.examId} className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="font-bold text-slate-800">{r.title}</div>
              <span className="shrink-0 rounded bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700">
                تلاش {r.attemptsUsed}/{r.attemptsAllowed}
              </span>
            </div>
            <div className="mt-1 text-sm text-slate-600">{r.course}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1 text-sm text-slate-600">
              <span>{EXAM_TYPE_LABELS[r.examType] ?? r.examType}</span>
              {conditionBadges(r)}
              <span>· {r.durationMinutes} دقیقه</span>
            </div>
            <div className="mt-1 text-sm text-slate-600">
              {r.startAt ? formatJalaliDateTime(r.startAt) : '—'} تا {r.endAt ? formatJalaliDateTime(r.endAt) : '—'}
            </div>
            {r.resultVisible && r.lastPercentage != null && <div className="mt-1 text-sm text-emerald-700">آخرین نمره: {r.lastPercentage}٪</div>}
            <div className="mt-3">{actionFor(r)}</div>
          </div>
        ))}
        {listed.length === 0 && (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-400">
            آزمونی برای شما منتشر نشده است.
          </div>
        )}
      </div>

      <div className="mc-desktop overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-right text-xs rt">
              <caption className="sr-only">جدول آزمون‌های برخط</caption>
          <thead>
            <tr className="bg-slate-100 text-slate-600">
              <th scope="col" className="p-2.5">عنوان</th>
              <th scope="col" className="p-2.5">درس</th>
              <th scope="col" className="p-2.5">نوع</th>
              <th scope="col" className="p-2.5">پنجرهٔ آزمون</th>
              <th scope="col" className="p-2.5">مدت</th>
              <th scope="col" className="p-2.5">تلاش</th>
              <th scope="col" className="p-2.5 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {listed.map(r => (
              <tr key={r.examId} className="border-b border-slate-100 hover:bg-slate-50">
                <td className="p-2.5 font-bold text-slate-800">{r.title}</td>
                <td className="p-2.5 text-sm text-slate-600">{r.course}</td>
                <td className="p-2.5 text-sm text-slate-600">
                  {EXAM_TYPE_LABELS[r.examType] ?? r.examType}
                  <span className="mr-1 inline-flex translate-y-0.5 items-center gap-1">{conditionBadges(r)}</span>
                </td>
                <td className="p-2.5 text-sm text-slate-600">
                  {r.startAt ? formatJalaliDateTime(r.startAt) : '—'} تا {r.endAt ? formatJalaliDateTime(r.endAt) : '—'}
                </td>
                <td className="p-2.5 text-sm text-slate-600">{r.durationMinutes} دقیقه</td>
                <td className="p-2.5 text-sm text-slate-600">
                  {r.attemptsUsed}/{r.attemptsAllowed}
                  {r.resultVisible && r.lastPercentage != null && <span className="mr-2 text-emerald-700">· {r.lastPercentage}٪</span>}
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

      <p className="text-xs sm:text-sm text-slate-400">
        وضعیت آزمون‌ها: {STATUS_LABELS.PUBLISHED} یعنی باز است؛ حتی اگر صفحه را ببندید و دوباره باز کنید، پاسخ‌های ثبت‌شده حفظ می‌شوند.
      </p>

      {/* مودال اعتراض به نمره / درخواست بازبینی */}
      {appealFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" dir="rtl">
          <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-xl">
            <h2 className="text-sm font-black text-slate-900">
              {appealKind === 'REVIEW' ? 'درخواست بازبینی نمره' : 'اعتراض به نمره'} — {appealFor.course}
            </h2>
            <p className="mt-1 text-sm leading-5 text-slate-500">
              {appealKind === 'REVIEW'
                ? 'نمرات این درس نهایی شده است؛ درخواست شما مستقیم به مدیرگروه میرسد، مصحح دوم تعیین میشود و در صورت تغییر نمره به شورای آموزشی ارجاع میگردد.'
                : 'درخواست شما مستقیم به استاد درس میرسد و خود استاد پاسخ میدهد. پس از نهایی‌شدن نمرات، درخواست بازبینی با ارجاع به مدیرگروه در دسترس خواهد بود.'}
            </p>
            <p className="mt-1 text-sm text-slate-600">نمرهٔ فعلی شما: <b>{appealFor.lastScore}</b></p>
            <form
              action={appealKind === 'REVIEW' ? createReviewRequestAction : createObjectionAction}
              className="mt-3 space-y-2">
              <input type="hidden" name="attemptId" value={appealFor.gradedAttemptId ?? ''} />
              <textarea name="reason" required minLength={10} rows={4}
                placeholder="توضیح اعتراض/درخواست (حداقل ۱۰ نویسه)…"
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              <div className="flex gap-2">
                <button type="submit" className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-700 px-4 py-2 text-xs font-bold text-white">
                  ارسال
                </button>
                <button type="button" onClick={() => setAppealFor(null)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700">
                  انصراف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
