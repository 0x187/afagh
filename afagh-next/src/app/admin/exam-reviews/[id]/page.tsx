import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionUser, getStaffByUser } from '@/lib/auth';
import { loadReviewCase, REVIEW_STATUS_LABELS, COUNCIL_DECISION_LABELS } from '@/lib/online-exam-review';
import { councilDecisionAction, submitRegradeAction } from '../actions';
import { formatJalaliDateTime } from '@/lib/calendar';

export const dynamic = 'force-dynamic';

const COMPONENT_LABELS: Record<string, string> = {
  midtermScore: 'میان‌ترم',
  finalExamScore: 'پایان‌ترم',
  homeworkScore: 'تکالیف',
  participationScore: 'حضور و فعالیت',
  theoryProfScore: 'عملی (استاد نظری)',
};

const TYPE_LABELS: Record<string, string> = {
  MCQ_SINGLE: 'چندگزینه‌ای', MCQ_MULTI: 'چندپاسخ', TRUE_FALSE: 'درست/غلط',
  SHORT_ANSWER: 'پاسخ کوتاه', NUMERIC: 'عددی', ESSAY: 'تشریحی', MATCH: 'جفت‌کردنی',
};

export default async function ReviewCasePage({ params }: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { id: rawId } = await params;
  const requestId = Number(rawId);
  if (!Number.isFinite(requestId) || requestId <= 0) redirect('/admin/exam-reviews');

  const c = await loadReviewCase(user, requestId);
  if (!c.ok) {
    return (
      <div className="p-4" dir="rtl">
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{c.error}</div>
        <Link prefetch={false} href="/admin/exam-reviews" className="mt-3 inline-block text-xs text-sky-700 hover:underline">← بازگشت به صف</Link>
      </div>
    );
  }
  const d = c.data;
  const privileged = user.roles.some(r => ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'].includes(r));
  const staff = await getStaffByUser(user.id);
  const canRegrade = d.request.status === 'ASSIGNED'
    && staff != null && d.request.assignedStaffId === staff.id;
  const canCouncil = d.request.status === 'COUNCIL' && privileged;

  return (
    <div className="space-y-4 p-4" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        <Link prefetch={false} href="/admin/exam-reviews" className="text-xs text-sky-700 hover:underline">← صف بازبینی</Link>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-2xs font-bold text-slate-700">
          {REVIEW_STATUS_LABELS[d.request.status] ?? d.request.status}
        </span>
        <span className="text-2xs text-slate-500">
          {d.request.source === 'ONLINE' ? 'آزمون آنلاین' : 'امتحان کاغذی'} · ثبت {formatJalaliDateTime(d.request.createdAt)}
        </span>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h1 className="text-base font-black text-slate-900">{d.exam.title}</h1>
        <p className="mt-1 text-2xs text-slate-600">
          {d.exam.course} · گروه {d.exam.groupNumber} · دانشجو: <b>{d.student.name}</b> ({d.student.code})
        </p>
        <p className="mt-2 rounded bg-slate-50 p-2 text-xs leading-5 text-slate-700">
          <b>توضیح دانشجو:</b> {d.request.reasonText}
        </p>
        {d.request.professorReply && (
          <p className="mt-2 rounded bg-emerald-50 p-2 text-xs leading-5 text-emerald-900">
            <b>پاسخ استاد:</b> {d.request.professorReply}
          </p>
        )}
        {d.request.regradeNote && (
          <p className="mt-2 rounded bg-sky-50 p-2 text-xs leading-5 text-sky-900">
            <b>توضیح مصحح دوم:</b> {d.request.regradeNote}
          </p>
        )}
        {d.request.graderPayHours != null && d.request.graderPayHours > 0 && (
          <p className="mt-2 text-2xs font-bold text-amber-900">
            
            <span aria-hidden="true">💰</span> حق‌التدریس اصلاح مصحح دوم: {d.request.graderPayHours} ساعت (ثبت‌شده هنگام تخصیص)
          </p>
        )}
        {d.request.councilNote && (
          <p className="mt-2 rounded bg-indigo-50 p-2 text-xs leading-5 text-indigo-900">
            <b>شورای آموزشی:</b>{' '}
            {d.request.councilDecision ? `${COUNCIL_DECISION_LABELS[d.request.councilDecision]} — ` : ''}
            {d.request.councilNote}
          </p>
        )}
      </section>

      {/* نمرهٔ فعلی و پیشنهادی — برای بازبینی برگهٔ کاغذی/درس */}
      {d.request.source === 'OFFLINE' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 text-2xs text-slate-700">
          <span className="font-black text-slate-900">نمرهٔ فعلی ثبت‌نام:</span>{' '}
          <b className="font-mono">{d.request.oldTotal ?? '—'}</b>
          {d.request.proposedTotal != null && (
            <>
              {' '}· <span className="font-black text-slate-900">نمرهٔ پیشنهادی مصحح دوم:</span>{' '}
              <b className="font-mono text-emerald-800">{d.request.proposedTotal}</b>
              {d.request.oldTotal != null && d.request.proposedTotal !== d.request.oldTotal && (
                <span className="text-rose-700"> (تغییر نسبت به نمرهٔ فعلی)</span>
              )}
            </>
          )}
        </section>
      )}

      {/* اجزای نمره — برای سنجش نسبی مدیرگروه/مصحح دوم */}
      {d.components && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
          <h2 className="text-xs font-black text-amber-900"><span aria-hidden="true">📊</span> سایر اجزای نمرهٔ این درس</h2>
          <div className="mt-2 flex flex-wrap gap-2 text-2xs">
            {Object.entries(COMPONENT_LABELS).map(([k, label]) => {
              const v = (d.components as unknown as Record<string, number | null>)[k];
              return v != null ? (
                <span key={k} className="rounded bg-white px-2 py-1 font-bold text-slate-800 shadow-sm">{label}: {v}</span>
              ) : null;
            })}
            {d.components.gradeValue != null && (
              <span className="rounded bg-white px-2 py-1 font-black text-slate-900 shadow-sm">
                نمرهٔ نهایی ثبت‌نام: {d.components.gradeValue} ({d.components.gradeStatus})
              </span>
            )}
            {Object.values(d.components).every(v => v == null) && (
              <span className="text-slate-500">اجزای دیگری ثبت نشده است.</span>
            )}
          </div>
        </section>
      )}

      {/* برگهٔ آزمون آنلاین — سؤالها با بارم و پاسخ دانشجو */}
      {d.attempt && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-black text-slate-900">برگهٔ آزمون ({d.questions.length} سؤال)</h2>
            <div className="text-2xs text-slate-600">
              نمرهٔ فعلی: <b>{d.attempt.score ?? '—'}</b> از {d.attempt.maxScore ?? '—'}
              {d.attempt.percentage != null && <> · {d.attempt.percentage.toFixed(1)}٪</>}
            </div>
          </div>
          {d.request.proposedTotal != null && (
            <p className="mt-2 text-2xs font-bold text-emerald-800">
              نمرهٔ پیشنهادی مصحح دوم: {d.request.proposedTotal}
              {d.request.oldTotal != null && d.request.proposedTotal !== d.request.oldTotal && ' ← تغییر نسبت به نمرهٔ اولیه'}
            </p>
          )}
          <div className="mt-3 space-y-2">
            {d.questions.map(q => (
              <div key={q.aqId} className="rounded-lg border border-slate-100 p-2">
                <div className="flex flex-wrap items-center gap-2 text-2xs text-slate-600">
                  <span className="font-black text-slate-800">سؤال {q.order}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5">{TYPE_LABELS[q.type] ?? q.type}</span>
                  <span>بارم: {q.maxScore}</span>
                  <span>نمرهٔ ثبتشده: {q.finalScore ?? q.autoScore ?? '—'}</span>
                </div>
                <p className="mt-1 text-xs text-slate-800">{q.stem}</p>
                <p className="mt-1 text-2xs text-slate-600">
                  پاسخ دانشجو: <b>{q.studentText ?? q.selected ?? '—'}</b>
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {d.request.source === 'OFFLINE' && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-600">
          
          <span aria-hidden="true">📄</span> این پرونده برای امتحان کاغذی است — مصحح دوم برگهٔ فیزیکی را از آموزش دریافت و بازبینی میکند و
          فقط نمرهٔ پیشنهادی را در همین سامانه ثبت میکند.
        </p>
      )}

      {/* فرم مصحح دوم */}
      {canRegrade && (
        <form action={submitRegradeAction} className="grid grid-cols-1 gap-3 rounded-2xl border border-sky-200 bg-sky-50/60 p-4 md:grid-cols-4">
          <input type="hidden" name="requestId" value={d.request.id} />
          <div className="md:col-span-1">
            <div className="text-xs font-black text-slate-800">ثبت نمرهٔ پیشنهادی</div>
            <p className="mt-1 text-2xs leading-5 text-slate-500">
              نمرهٔ اصلی تا حکم شورا دستنخورده میماند؛ اگر پیشنهاد با نمرهٔ فعلی متفاوت باشد،
              پرونده خودکار به شورای آموزشی ارجاع میشود.
            </p>
          </div>
          <label className="block text-2xs font-bold text-slate-600">
            نمرهٔ پیشنهادی (از {d.request.source === 'OFFLINE' ? 20 : (d.attempt?.maxScore ?? 100)})
            <input name="proposedTotal" type="number" step="0.25" min="0" required
              defaultValue={d.request.oldTotal ?? ''}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <label className="block text-2xs font-bold text-slate-600 md:col-span-1">
            توضیح بازبینی (الزامی)
            <input name="note" required minLength={3} placeholder="دلیل تغییر/تأیید نمره…"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <button type="submit" className="mb-0.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white">
            ثبت پیشنهاد
          </button>
        </form>
      )}

      {/* فرم حکم شورا */}
      {canCouncil && (
        <form action={councilDecisionAction} className="grid grid-cols-1 gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 md:grid-cols-4">
          <input type="hidden" name="requestId" value={d.request.id} />
          <div className="md:col-span-1">
            <div className="text-xs font-black text-slate-800">حکم شورای آموزشی</div>
            <p className="mt-1 text-2xs leading-5 text-slate-500">
              {d.request.source === 'OFFLINE'
                ? 'با اعمال تغییر، نمرهٔ پیشنهادی مصحح دوم مستقیماً روی نمرهٔ ثبت‌نام (کارنامه) اعمال می‌شود — حتی اگر از نمرهٔ فعلی کمتر باشد.'
                : 'اعمال تغییر برای آزمون آنلاین روی نمرهٔ تلاش انجام می‌شود؛ برای تغییر نمرهٔ نهایی ثبت‌نام از مسیر «بازگشایی نمره» با ارجاع به همین حکم استفاده کنید.'}
            </p>
          </div>
          <label className="block text-2xs font-bold text-slate-600">
            تصمیم شورا
            <select name="decision" required className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="APPLY_CHANGE">{COUNCIL_DECISION_LABELS.APPLY_CHANGE}</option>
              <option value="KEEP_ORIGINAL">{COUNCIL_DECISION_LABELS.KEEP_ORIGINAL}</option>
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600 md:col-span-1">
            متن/شمارهٔ مصوبه
            <input name="note" required placeholder="شماره و تاریخ مصوبهٔ شورا…"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <button type="submit" className="mb-0.5 rounded-lg bg-indigo-700 px-4 py-2 text-xs font-bold text-white">
            ثبت حکم
          </button>
        </form>
      )}
    </div>
  );
}
