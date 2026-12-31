'use client';

/**
 * RosterTab — جدول ورود نمرات (گام ۳ نقشهٔ جراحی)
 *
 * طبق طرح، وقتی استاد نمره‌ای تایپ می‌کند:
 *   - نمره بلافاصله (Optimistic) در جدول آپدیت و نمرهٔ نهایی از ۲۰ در همان
 *     لحظه محاسبه می‌شود؛
 *   - درخواست بدون مزاحمت (Background) به Server Action ارسال و پس از تأیید
 *     سرور، همان مقدار به‌صورت قطعی (COMMIT_GRADES) در state می‌نشیند؛
 *   - کاربری رابط هرگز قفل نمی‌شود و این‌جا هیچ useState نمره‌ای وجود ندارد.
 */
import React, {
  startTransition,
  useActionState,
  useEffect,
  useOptimistic,
  useState,
} from 'react';
import { useToast } from '@/components/ui/Toast';
import { askConfirm } from '@/lib/ui-feedback';
import {
  SaveGradePayload,
  SaveGradeState,
  computeFinalFromComponentsAction,
  finalizeSignedAction,
  getMyUnfinalizeRequests,
  requestUnfinalizeAction,
  saveGradeAction,
  submitTemporaryAction,
} from '../actions';
import type { GradesDispatch } from '../gradesReducer';
import { flashToast } from '../gradesReducer';
import type {
  GradingCourseOffering,
  StudentGradeField,
  StudentGradeItem,
} from '../types';
import { faNum } from '../types';
import {
  applyScoreToStudent,
  canEditScore,
  filterStudents,
  isRubricValid,
  rubricFieldMax,
} from '../grades-core';

interface RosterTabProps {
  offering: GradingCourseOffering;
  termTitle: string;
  lastAutoSaveTime: string;
  onRequestFinalizeOtp: () => Promise<{ ok: boolean; demoOtp?: string; error?: string }>; // مودال OTP در همین تب مدیریت می‌شود
  dispatch: GradesDispatch;
}

type OptimisticUpdate = {
  studentId: number;
  field: StudentGradeField;
  value: number | undefined;
};

/** برچسب کوتاه هفت جزء نمره (نمایش فقط‌خواندنی) */
const COMPONENT_CHIPS: { field: StudentGradeField; label: string }[] = [
  { field: 'midtermScore', label: 'میان‌ترم' },
  { field: 'homeworkScore', label: 'تکالیف' },
  { field: 'participationScore', label: 'حضور' },
  { field: 'practicalScore', label: 'عملی' },
  { field: 'finalExamScore', label: 'پایان‌ترم' },
  { field: 'theoryProfScore', label: 'تئوری' },
  { field: 'labProfScore', label: 'عملی استاد' },
];

export default function RosterTab({ offering, termTitle, lastAutoSaveTime, onRequestFinalizeOtp, dispatch }: RosterTabProps) {
  /* پیام‌ها از توستِ سراسری می‌آیند (نه alert بومی): ثبت نمره جریان پیوسته‌ای
     است و دیالوگ بومی آن را در هر خطا متوقف می‌کرد. */
  const toast = useToast();
  const [searchStudentQuery, setSearchStudentQuery] = useState('');
  const [saveState, saveAction, isSaving] = useActionState<SaveGradeState, SaveGradePayload>(saveGradeAction, { ok: true });
  // زمان آخرین ذخیرهٔ موفق از پاسخ واقعی سرور (نه تایمر محلی)
  useEffect(() => {
    if (saveState.ok && saveState.savedAt) dispatch({ type: 'SET_SAVE_TIME', payload: saveState.savedAt });
  }, [saveState, dispatch]);

  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

  // ── درخواست بازگشایی نمرات نهایی‌شده ──
  const [unfinalizeOpen, setUnfinalizeOpen] = useState(false);
  const [unfinalizeReason, setUnfinalizeReason] = useState('');
  const [unfinalizeBusy, setUnfinalizeBusy] = useState(false);
  const [unfinalizeStatus, setUnfinalizeStatus] = useState<string | undefined>(offering.unfinalizeStatus);
  useEffect(() => { setUnfinalizeStatus(offering.unfinalizeStatus); }, [offering.id, offering.unfinalizeStatus]);
  const submitUnfinalize = async () => {
    if (unfinalizeReason.trim().length < 10) {
      toast('دلیل درخواست الزامی است (حداقل ۱۰ نویسه).', 'error');
      return;
    }
    setUnfinalizeBusy(true);
    try {
      const res = await requestUnfinalizeAction(offering.id, unfinalizeReason.trim());
      if (!res.ok) {
        // اگر درخواست بازی از قبل هست، وضعیت را همگام کن
        if ((res.error ?? '').includes('در جریان')) {
          const m = await getMyUnfinalizeRequests([offering.id, ...(offering.memberOfferingIds ?? [])]).catch(() => ({} as Record<number, { status: string }>));
          const s = m[offering.id]?.status ?? offering.memberOfferingIds?.map(id => m[id]?.status).find(Boolean);
          if (s) setUnfinalizeStatus(s);
        }
        toast(((res.error || 'ثبت درخواست ناموفق بود.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')), 'error');
        return;
      }
      setUnfinalizeStatus('PENDING');
      setUnfinalizeOpen(false);
      setUnfinalizeReason('');
      flashToast(dispatch, '📨 درخواست بازگشایی ثبت شد؛ پس از تأیید نهایی معاون آموزشی، نمرات به «موقت» برمی‌گردند.', 6000);
    } finally {
      setUnfinalizeBusy(false);
    }
  };

  // ── لایهٔ خوش‌بینانه: نمرهٔ تایپ‌شده فوراً با محاسبهٔ مجدد نهایی دیده می‌شود
  const [optimisticStudents, addOptimisticUpdate] = useOptimistic(
    offering.students,
    (current: StudentGradeItem[], update: OptimisticUpdate) =>
      current.map(st => {
        if (st.studentId !== update.studentId) return st;
        return applyScoreToStudent(st, offering, update.field, update.value);
      })
  );

  const isFinalized = !!offering.isFinalized;
  const isLoading = isSaving;

  // ── محاسبهٔ صریح نمرهٔ نهایی از اجزا (فقط با کلیک استاد — نه خودکار) ──
  const [computeBusyFor, setComputeBusyFor] = useState<number | null>(null);
  const [computeResult, setComputeResult] = useState<Record<number, { ok: boolean; text: string }>>({});
  useEffect(() => { setComputeResult({}); }, [offering.id]);

  const handleComputeFinal = async (st: StudentGradeItem) => {
    if (isFinalized || st.status === 'FINALIZED' || computeBusyFor !== null) return;
    setComputeBusyFor(st.studentId);
    try {
      const res = await computeFinalFromComponentsAction(
        st.enrollmentOfferingId ?? offering.id,
        st.studentCode,
      );
      const text = res.ok
        ? (res.message ?? 'نمرهٔ نهایی از اجزا محاسبه شد.')
        : ((res.error ?? 'محاسبهٔ نمرهٔ نهایی ناموفق بود.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : ''));
      setComputeResult(prev => ({ ...prev, [st.studentId]: { ok: res.ok, text } }));
      toast(text, res.ok ? 'success' : 'error');
    } catch {
      const text = 'ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.';
      setComputeResult(prev => ({ ...prev, [st.studentId]: { ok: false, text } }));
      toast(text, 'error');
    } finally {
      setComputeBusyFor(null);
    }
  };

  /** چیپ‌های فقط‌خواندنی هفت جزء ثبت‌شدهٔ دانشجو */
  const renderComponentChips = (st: StudentGradeItem) => (
    <div className="flex flex-wrap items-center justify-center gap-1" dir="rtl">
      {COMPONENT_CHIPS.map(c => {
        const v = st[c.field];
        return (
          <span
            key={c.field}
            title={`${c.label}: ${v === undefined ? 'ثبت نشده' : faNum(v)}`}
            className={`px-1.5 py-0.5 rounded-md border text-3xs font-bold ${
              v === undefined
                ? 'bg-slate-100 text-slate-400 border-slate-200'
                : 'bg-white text-slate-700 border-slate-300'
            }`}
          >
            {c.label}: {v === undefined ? '—' : faNum(v)}
          </span>
        );
      })}
    </div>
  );

  /** دکمهٔ «محاسبهٔ نمرهٔ نهایی از اجزا» + پیام نتیجهٔ همان ردیف */
  const renderComputeFinal = (st: StudentGradeItem) => {
    const busy = computeBusyFor === st.studentId;
    const res = computeResult[st.studentId];
    return (
      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => void handleComputeFinal(st)}
          disabled={isFinalized || st.status === 'FINALIZED' || computeBusyFor !== null}
          aria-label={`محاسبهٔ نمرهٔ نهایی از اجزا برای ${st.fullName}`}
          title="نمرهٔ نهایی فقط از اجزای ثبت‌شده محاسبه و به‌صورت پیش‌نویس ذخیره می‌شود (قطعی نمی‌شود)"
          className="px-2 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 disabled:opacity-40 text-indigo-900 border border-indigo-200 font-bold text-3xs transition whitespace-nowrap"
        >
          {busy ? 'در حال محاسبه…' : 'محاسبهٔ نمرهٔ نهایی از اجزا'}
        </button>
        {res && (
          <span className={`text-3xs font-bold ${res.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{res.text}</span>
        )}
      </div>
    );
  };

  const handleScoreChange = (st: StudentGradeItem, field: StudentGradeField, raw: string) => {
    if (isFinalized) return;
    const access = canEditScore(st, offering, field);
    if (!access.ok) {
      toast(access.reason, 'error');
      return;
    }
    const value = raw === '' ? undefined : Number(raw);
    const bounded = value === undefined ? undefined : Math.max(0, Math.min(20, value));
    // ۱) آپدیت فوری UI — بدون انتظار سرور (مکانیزم خوش‌بینانه)
    startTransition(() => {
      addOptimisticUpdate({ studentId: st.studentId, field, value: bounded });
    });
    // ۲) ثبت قطعی محلی (باعث محاسبهٔ مجدد نهایی از ۲۰ در همان لحظه)
    dispatch({
      type: 'COMMIT_GRADES',
      payload: { offeringId: offering.id, entries: [{ studentId: st.studentId, field, value: bounded }] },
    });
    // ۳) همگام‌سازی پس‌زمینه با سرور (بدون قفل کردن UI)
    startTransition(() => {
      void saveAction({
        offeringId: st.enrollmentOfferingId ?? offering.id,
        offeringCode: offering.code,
        offeringTitle: offering.title,
        offeringUnits: offering.units,
        termTitle: termTitle,
        studentId: st.studentId,
        studentCode: st.studentCode,
        fullName: st.fullName,
        entryYear: st.entryYear ?? 0,
        field,
        value: bounded === undefined ? null : bounded,
        rubricMax: rubricFieldMax(field, offering.rubric),
        isCoTaught: offering.isCoTaught,
        coTaughtRole: offering.coTaughtDetails?.currentProfRole,
      });
    });
  };

  const handleSubmitTemporary = () => {
    if (!isRubricValid(offering.rubric) && !offering.isCoTaught) {
      toast('مجموع بارم‌بندی باید دقیقاً ۲۰ باشد.', 'error');
      return;
    }
    dispatch({ type: 'SUBMIT_TEMPORARY' });
    flashToast(dispatch, '✅ نمرات به‌صورت «موقت» ثبت گردید. کارنامه دانشجویان باز شده و مهلت اعتراض ۳ روزه آغاز شد.', 6000);
    void submitTemporaryAction({ ok: true } as SaveGradeState, {
      offeringId: offering.id,
      offeringCode: offering.code,
      offeringTitle: offering.title,
      offeringUnits: offering.units,
      termTitle: termTitle,
      professorRank: '',
      memberOfferingIds: offering.memberOfferingIds,
    });
  };

  const rows = filterStudents(optimisticStudents, searchStudentQuery);

  if (optimisticStudents.length === 0) {
    return (
      <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-200 space-y-3">
        <div>
          <h3 className="font-black text-slate-900 text-base">ورود نمرات درس {offering.title} (گروه {faNum(offering.groupNumber)})</h3>
          <p className="text-xs text-slate-500 mt-0.5">جدول نمرات بر اساس ثبت‌نام‌های فعال همین ارائه ساخته می‌شود.</p>
        </div>
        <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-1">
          <div className="text-3xl"><span aria-hidden="true">📝</span></div>
          <p className="font-black text-slate-700 text-sm">هنوز داده‌ای ثبت نشده است</p>
          <p className="text-xs text-slate-500 leading-6">
            برای این گروه درسی هیچ دانشجویی ثبت‌نام نشده است. پس از ثبت‌نام دانشجویان در این ارائه،
            جدول ورود نمرات همین‌جا فعال می‌شود.
          </p>
        </div>
      </div>
    );
  }

  const renderScoreInput = (st: StudentGradeItem, field: StudentGradeField, max: number, color: 'indigo' | 'purple' | 'slate', locked: boolean) => {
    const cls = locked
      ? 'border-slate-300 bg-slate-100 text-slate-600 cursor-not-allowed'
      : color === 'indigo'
        ? 'border-indigo-300 text-indigo-950 bg-white shadow-xs focus:ring-2 focus:ring-indigo-500'
        : color === 'purple'
          ? 'border-purple-300 text-purple-950 bg-white shadow-xs focus:ring-2 focus:ring-purple-500'
          : 'border-slate-300 text-slate-900 bg-white focus:ring-2 focus:ring-indigo-500';
    return (
      <div className="flex items-center justify-center gap-1">
        {locked && <span className="text-slate-400 text-xs" title="فقط استاد بخش مربوطه مجاز به تغییر است"><span aria-hidden="true">🔒</span></span>}
        <input
          type="number"
          min={0}
          max={max}
          step={0.25}
          inputMode="decimal"
          disabled={locked || isFinalized}
          value={st[field] !== undefined ? Math.min(max, st[field] as number) : ''}
          onChange={e => handleScoreChange(st, field, e.target.value)}
          className={`w-16 border rounded-lg p-1 text-center font-black text-xs ${cls}`}
        />
      </div>
    );
  };

  return (
    <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 space-y-4 print:hidden">
      {/* نوار کاری */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words font-black text-slate-900 text-sm sm:text-base">
              ورود نمرات درس {offering.title} (گروه {faNum(offering.groupNumber)})
            </h3>
            {isFinalized && (
              <span className="px-2.5 py-0.5 rounded-full text-3xs font-black bg-emerald-600 text-white shadow-xs">
                
                <span aria-hidden="true">🔒</span> فریز و قفل قطعی شده
              </span>
            )}
            {isLoading && <span className="text-3xs font-bold text-sky-600 animate-pulse">در حال همگام‌سازی...</span>}
          </div>
          <p className="mt-0.5 hidden text-xs text-slate-500 sm:block">
            {offering.isCoTaught
              ? `درس مشترک: نمره هر بخش از ۲۰ وارد شده و نمره کل طبق سهمیه مصوب (${faNum((offering.coTaughtDetails?.theoryWeightRatio || 0.6) * 100)}٪ تئوری + ${faNum((offering.coTaughtDetails?.labWeightRatio || 0.4) * 100)}٪ عملی) محاسبه می‌گردد.`
              : `بر اساس بارم: میان‌ترم (${faNum(offering.rubric.midterm)})، تکالیف (${faNum(offering.rubric.homework)})، حضور (${faNum(offering.rubric.participation)})، عملی (${faNum(offering.rubric.practical)})، پایان‌ترم (${faNum(offering.rubric.finalExam)})`}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-3xs font-bold text-slate-400">
              <span aria-hidden="true">⏱</span> ذخیرهٔ خودکار: {faNum(lastAutoSaveTime)}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-3xs font-black ${
                offering.gradeDeadline
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-slate-50 text-slate-600'
              }`}
              title={
                offering.gradeDeadline
                  ? 'آخرین مهلت ثبت/ویرایش نمرهٔ این درس در سامانه'
                  : 'مهلت ثبت نمرهٔ این درس نه به‌صورت اختصاصی و نه در سطح نیمسال تعیین نشده است.'
              }
            >
              
              <span aria-hidden="true">⏳</span> {offering.gradeDeadline ? `مهلت ثبت نمره: ${faNum(offering.gradeDeadline)}` : 'مهلت ثبت نمره در سامانه تعیین نشده است'}
            </span>
            {!offering.gradeDeadline && (
              <span className="text-3xs font-bold text-slate-400">
                برای تعیین مهلت با مدیر آموزش هماهنگ کنید.
              </span>
            )}
          </div>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:shrink-0 sm:flex-wrap sm:items-center">
          <button
            onClick={async () => {
              const ok = await askConfirm({
                title: 'ارفاق گروهی',
                body: 'آیا از افزودن ۰.۵ نمره ارفاق/تشویقی به تمامی دانشجویان مطمئن هستید؟',
                confirmText: 'اعمال کن',
                danger: true,
              });
              if (!ok) return;
              dispatch({ type: 'APPLY_BONUS_MARK', payload: 0.5 });
              flashToast(dispatch, '✨ نمره تشویقی (+۰.۵ نمره) با موفقیت اعمال شد.');
            }}
            disabled={isFinalized}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:opacity-40 text-amber-900 border border-amber-200 font-bold text-xs transition"
          >
            <span><span aria-hidden="true">✨</span> ارفاق گروهی (+۰.۵ نمره)</span>
          </button>
          <button
            onClick={() => flashToast(dispatch, 'پیش‌نویس نمرات با موفقیت ذخیره شد (دانشجویان هنوز دسترسی رویت ندارند).')}
            disabled={isFinalized}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-800 font-bold text-xs transition"
          >
            <span><span aria-hidden="true">💾</span> ذخیره پیش‌نویس</span>
          </button>
          <button
            onClick={handleSubmitTemporary}
            disabled={isFinalized}
            className="col-span-2 min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 disabled:opacity-40 text-slate-950 font-black text-xs shadow-xs transition sm:col-span-1"
          >
            <span><span aria-hidden="true">📢</span> ثبت موقت و رویت دانشجو</span>
          </button>
          <button
            onClick={async () => {
              setOtpModalOpen(true);
              setOtpCode('');
              setDemoOtp(null);
              setOtpBusy(true);
              try {
                const res = await onRequestFinalizeOtp();
                if (res.ok && res.demoOtp) setDemoOtp(res.demoOtp);
                if (!res.ok && res.error) toast(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')), 'error');
              } finally {
                setOtpBusy(false);
              }
            }}
            disabled={isFinalized}
            className="col-span-2 min-h-[44px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 disabled:opacity-50 text-white font-black text-xs shadow-md transition sm:col-span-1"
          >
            <span>
              {offering.isCoTaught && offering.coTaughtDetails
                ? offering.coTaughtDetails.currentProfRole === 'THEORY'
                  ? <><span aria-hidden="true">{"🔒"}</span>{" قفل و امضای بخش تئوری با رمز یکبارمصرف"}</>
                  : <><span aria-hidden="true">{"🔒"}</span>{" قفل و امضای بخش عملی با رمز یکبارمصرف"}</>
                : <><span aria-hidden="true">{"🔒"}</span>{" قفل قطعی نمرات با رمز یکبارمصرف"}</>}
            </span>
          </button>
        </div>
      </div>

      {/* ── بازگشایی نمرات نهایی‌شده ── */}
      {isFinalized && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {offering.gradeDeadline && (
              <span className="px-2.5 py-1 rounded-full bg-white border border-amber-300 text-amber-900 text-2xs font-black">
                
                <span aria-hidden="true">⏳</span> مهلت ثبت نمرهٔ ترم: {faNum(offering.gradeDeadline)}
              </span>
            )}
            {offering.isThesis && (
              <span className="px-2.5 py-1 rounded-full bg-purple-800 text-white text-2xs font-black">
                
                <span aria-hidden="true">🎓</span> پایان‌نامه
              </span>
            )}
          </div>
          {unfinalizeStatus === 'PENDING' ? (
            <p className="text-xs font-black text-amber-900">در انتظار بررسی <span aria-hidden="true">⏳</span> — درخواست شما ثبت شده و هنوز بررسی نشده است.</p>
          ) : unfinalizeStatus === 'REVIEWED' ? (
            <p className="text-xs font-black text-amber-900">تأیید مرحلهٔ اول، در انتظار معاون آموزشی — تا تأیید نهایی هیچ تغییری اعمال نمی‌شود.</p>
          ) : unfinalizeStatus === 'REJECTED' ? (
            <p className="text-xs font-black text-rose-700">درخواست قبلی رد شد؛ در صورت نیاز می‌توانید درخواست جدید ثبت کنید.</p>
          ) : unfinalizeStatus === 'APPLIED' ? (
            <p className="text-xs font-black text-emerald-800">بازگشایی نمرات تأیید و انجام شد <span aria-hidden="true">✅</span> — در صورت نیاز، برای تغییر بعدی درخواست تازه ثبت کنید.</p>
          ) : null}
          {unfinalizeStatus !== 'PENDING' && unfinalizeStatus !== 'REVIEWED' && (
            <>
              {!unfinalizeOpen ? (
                <button
                  onClick={() => setUnfinalizeOpen(true)}
                  className="px-4 py-2 rounded-xl bg-white border-2 border-amber-400 hover:bg-amber-100 text-amber-900 font-black text-xs transition"
                >
                  
                  <span aria-hidden="true">🔓</span> درخواست بازگشایی نمرات
                </button>
              ) : (
                <div className="space-y-3 bg-white rounded-xl border border-amber-200 p-3">
                  <div className="rounded-xl bg-slate-900 text-white p-3 text-2xs font-bold leading-6">
                    <div className="font-black text-amber-300 mb-1"><span aria-hidden="true">⚠</span> پیامد‌های بازگشایی:</div>
                    <ol className="list-decimal pr-5 space-y-0.5">
                      <li>بازگشایی با نام شما در لاگ ممیزی ثبت می‌شود.</li>
                      <li>تا تأیید نهایی معاون آموزشی هیچ تغییری اعمال نمی‌شود.</li>
                      <li>پس از تأیید، نمرات به «موقت» برمی‌گردند و باید دوباره با رمز یکبارمصرف نهایی کنید.</li>
                      <li>مهلت ثبت نمره: {offering.gradeDeadline ? faNum(offering.gradeDeadline) : 'تنظیم نشده (ثبت نمره بسته است)'} — ثبت نمره فقط در بازهٔ زمان‌بندی مجاز است؛ کارآموزی/پایان‌نامه (نوع درس) و معرفی به استاد (نحوه ارائه) زمان‌بندی جداگانه دارند.</li>
                    </ol>
                  </div>
                  <textarea
                    value={unfinalizeReason}
                    onChange={e => setUnfinalizeReason(e.target.value)}
                    rows={3}
                    placeholder="دلیل اشتباه در نهایی‌سازی را بنویسید (حداقل ۱۰ نویسه)…"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={submitUnfinalize}
                      disabled={unfinalizeBusy}
                      className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs transition disabled:opacity-50"
                    >
                      {unfinalizeBusy ? 'در حال ثبت…' : <><span aria-hidden="true">{"📨"}</span>{" ثبت درخواست بازگشایی"}</>}
                    </button>
                    <button
                      onClick={() => { setUnfinalizeOpen(false); setUnfinalizeReason(''); }}
                      className="flex-1 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition"
                    >
                      انصراف
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* جستجو */}
      <div className="flex items-center justify-between gap-3">
        <input
          type="text"
          placeholder="جستجوی دانشجو با نام یا شماره دانشجویی..."
          value={searchStudentQuery}
          onChange={e => setSearchStudentQuery(e.target.value)}
          className="w-full sm:w-72 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <span className="text-xs text-slate-500 font-bold hidden sm:inline">
          نمایش {faNum(rows.length)} از {faNum(optimisticStudents.length)} دانشجو
        </span>
      </div>

      {/* جدول دسکتاپ */}
      <div className="rt-wrap hidden md:block overflow-x-auto">
        <table className="w-full border-collapse text-xs rt rt--scroll">
              <caption className="sr-only">جدول اطلاعات</caption>
          <thead>
            <tr className="bg-slate-900 text-white text-center">
              <th scope="col" className="p-2.5 border border-slate-800 w-12 font-bold">ردیف</th>
              <th scope="col" className="p-2.5 border border-slate-800 font-bold">شماره دانشجویی</th>
              <th scope="col" className="p-2.5 border border-slate-800 font-bold text-right">نام دانشجو</th>
              {offering.isCoTaught ? (
                <>
                  <th scope="col" className="p-2.5 border border-slate-800 font-bold bg-indigo-950">
                    نمره تئوری (از ۲۰)
                    <div className="text-3xs text-indigo-300 font-normal">سهم {faNum((offering.coTaughtDetails?.theoryWeightRatio || 0.6) * 100)}٪</div>
                  </th>
                  <th scope="col" className="p-2.5 border border-slate-800 font-bold bg-purple-950">
                    نمره عملی (از ۲۰)
                    <div className="text-3xs text-purple-300 font-normal">سهم {faNum((offering.coTaughtDetails?.labWeightRatio || 0.4) * 100)}٪</div>
                  </th>
                </>
              ) : (
                <>
                  <th scope="col" className="p-2 border border-slate-800 font-bold">میان‌ترم ({faNum(offering.rubric.midterm)})</th>
                  <th scope="col" className="p-2 border border-slate-800 font-bold">تکالیف ({faNum(offering.rubric.homework)})</th>
                  <th scope="col" className="p-2 border border-slate-800 font-bold">حضور ({faNum(offering.rubric.participation)})</th>
                  {offering.rubric.practical > 0 && (
                    <th scope="col" className="p-2 border border-slate-800 font-bold">عملی ({faNum(offering.rubric.practical)})</th>
                  )}
                  <th scope="col" className="p-2 border border-slate-800 font-bold">پایان‌ترم ({faNum(offering.rubric.finalExam)})</th>
                </>
              )}
              <th scope="col" className="p-2.5 border border-slate-800 font-black bg-slate-950 text-amber-300">نمره کل (از ۲۰)</th>
              <th scope="col" className="p-2.5 border border-slate-800 font-bold">نتیجه</th>
              <th scope="col" className="p-2.5 border border-slate-800 font-bold">وضعیت</th>
              <th scope="col" className="p-2 border border-slate-800 font-bold">محاسبه از اجزا</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((st, idx) => {
              const finalScore = st.calculatedFinalScore;
              const isPass = finalScore !== undefined && finalScore >= 10;
              const isFail = finalScore !== undefined && finalScore < 10;
              const role = offering.coTaughtDetails?.currentProfRole;
              const theoryLocked = offering.isCoTaught && role !== 'THEORY';
              const labLocked = offering.isCoTaught && role !== 'LAB';
              return (
                <tr key={st.studentId} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                  <td className="p-2.5 border border-slate-200 text-center font-bold text-slate-500">{faNum(idx + 1)}</td>
                  <td className="p-2.5 border border-slate-200 font-mono text-center font-bold text-indigo-950" dir="ltr">{st.studentCode}</td>
                  <td className="p-2.5 border border-slate-200 font-black text-slate-900">
                    <div className="flex flex-col">
                      <span>{st.fullName}</span>
                      {offering.appeals.find(a => a.studentId === st.studentId) && (
                        <span className="mt-1 text-3xs text-amber-800 font-bold">
                          
                          <span aria-hidden="true">📩</span> {offering.appeals.find(a => a.studentId === st.studentId)?.status === 'OPEN' ? 'اعتراض باز' : 'اعتراض بسته'}
                        </span>
                      )}
                    </div>
                  </td>
                  {offering.isCoTaught ? (
                    <>
                      <td className={`p-2 border border-slate-200 text-center ${theoryLocked ? 'bg-slate-100/70' : 'bg-indigo-50/40'}`}>
                        {renderScoreInput(st, 'theoryProfScore', 20, 'indigo', theoryLocked)}
                      </td>
                      <td className={`p-2 border border-slate-200 text-center ${labLocked ? 'bg-slate-100/70' : 'bg-purple-50/40'}`}>
                        {renderScoreInput(st, 'labProfScore', 20, 'purple', labLocked)}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="p-1.5 border border-slate-200 text-center">{renderScoreInput(st, 'midtermScore', offering.rubric.midterm, 'slate', false)}</td>
                      <td className="p-1.5 border border-slate-200 text-center">{renderScoreInput(st, 'homeworkScore', offering.rubric.homework, 'slate', false)}</td>
                      <td className="p-1.5 border border-slate-200 text-center">{renderScoreInput(st, 'participationScore', offering.rubric.participation, 'slate', false)}</td>
                      {offering.rubric.practical > 0 && (
                        <td className="p-1.5 border border-slate-200 text-center">{renderScoreInput(st, 'practicalScore', offering.rubric.practical, 'slate', false)}</td>
                      )}
                      <td className="p-1.5 border border-slate-200 text-center">{renderScoreInput(st, 'finalExamScore', offering.rubric.finalExam, 'slate', false)}</td>
                    </>
                  )}
                  <td className="p-2 border border-slate-200 text-center font-black text-sm bg-slate-50">
                    <span className={isPass ? 'text-emerald-700' : isFail ? 'text-rose-700' : 'text-slate-500'}>
                      {finalScore !== undefined ? faNum(finalScore) : '—'}
                    </span>
                  </td>
                  <td className="p-2 border border-slate-200 text-center">
                    {finalScore !== undefined ? (
                      isPass
                        ? <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-3xs">قبول</span>
                        : <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-3xs">مردود</span>
                    ) : (
                      <span className="text-3xs text-slate-400 font-bold">ناتمام</span>
                    )}
                  </td>
                  <td className="p-2 border border-slate-200 text-center">
                    {isFinalized || st.status === 'FINALIZED' ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-700 text-white font-bold text-3xs"><span aria-hidden="true">🔒</span> قطعی</span>
                    ) : st.status === 'TEMPORARY' ? (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-3xs"><span aria-hidden="true">📢</span> موقت</span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-bold text-3xs">پیش‌نویس</span>
                    )}
                  </td>
                  <td className="p-2 border border-slate-200 text-center">{renderComputeFinal(st)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* نمای موبایل */}
      <div className="md:hidden space-y-3">
        {rows.map(st => {
          const finalScore = st.calculatedFinalScore;
          return (
            <div key={st.studentId} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-black text-slate-900 text-sm">{st.fullName}</div>
                  <div className="font-mono text-xs text-slate-500" dir="ltr">{st.studentCode}</div>
                </div>
                <div className="text-center">
                  <div className="font-black text-lg text-slate-900">{finalScore !== undefined ? faNum(finalScore) : '—'}</div>
                  <div className="text-3xs text-slate-400 font-bold">از ۲۰</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {offering.isCoTaught ? (
                  <>
                    <label className="block">
                      <span className="mb-1 block text-3xs font-bold text-slate-500">نمره تئوری (از ۲۰)</span>
                      {renderScoreInput(st, 'theoryProfScore', 20, 'indigo', offering.coTaughtDetails?.currentProfRole !== 'THEORY')}
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-3xs font-bold text-slate-500">نمره عملی (از ۲۰)</span>
                      {renderScoreInput(st, 'labProfScore', 20, 'purple', offering.coTaughtDetails?.currentProfRole !== 'LAB')}
                    </label>
                  </>
                ) : (
                  <>
                    <label className="block">
                      <span className="mb-1 block text-3xs font-bold text-slate-500">میان‌ترم ({faNum(offering.rubric.midterm)})</span>
                      {renderScoreInput(st, 'midtermScore', offering.rubric.midterm, 'slate', false)}
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-3xs font-bold text-slate-500">تکالیف ({faNum(offering.rubric.homework)})</span>
                      {renderScoreInput(st, 'homeworkScore', offering.rubric.homework, 'slate', false)}
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-3xs font-bold text-slate-500">حضور ({faNum(offering.rubric.participation)})</span>
                      {renderScoreInput(st, 'participationScore', offering.rubric.participation, 'slate', false)}
                    </label>
                    {offering.rubric.practical > 0 && (
                      <label className="block">
                        <span className="mb-1 block text-3xs font-bold text-slate-500">عملی ({faNum(offering.rubric.practical)})</span>
                        {renderScoreInput(st, 'practicalScore', offering.rubric.practical, 'slate', false)}
                      </label>
                    )}
                    <label className="block">
                      <span className="mb-1 block text-3xs font-bold text-slate-500">پایان‌ترم ({faNum(offering.rubric.finalExam)})</span>
                      {renderScoreInput(st, 'finalExamScore', offering.rubric.finalExam, 'slate', false)}
                    </label>
                  </>
                )}
              </div>
              <div className="pt-1 border-t border-slate-200 space-y-2">
                {renderComponentChips(st)}
                {renderComputeFinal(st)}
              </div>
            </div>
          );
        })}
      </div>

      {/* مودال OTP */}
      {otpModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" dir="rtl">
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-2xl space-y-4 text-center">
            <div className="text-3xl"><span aria-hidden="true">🔐</span></div>
            <h4 className="font-black text-slate-900">تأیید هویت با کد یکبارمصرف</h4>
            <p className="text-xs text-slate-500 font-bold leading-5">
              {otpBusy ? 'در حال صدور کد تأیید…' : demoOtp
                ? `حالت دمو — کد تأیید (در محیط عملیاتی پیامک می‌شود): ${demoOtp}`
                : 'کد ۵ رقمی به شمارهٔ همراه ثبت‌شدهٔ شما پیامک شد.'}
            </p>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otpCode}
              onChange={e => setOtpCode(e.target.value.replace(/\D/g, ''))}
              placeholder="••••••"
              className="w-full text-center text-2xl font-black tracking-[0.4em] border-2 border-indigo-200 rounded-2xl py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  if (!otpCode.trim()) {
                    toast('کد تأیید را وارد کنید.', 'error');
                    return;
                  }
                  setFinalizing(true);
                  try {
                    // تأیید OTP و قفل نهایی کاملاً در سرور انجام می‌شود؛ UI فقط نتیجه را نمایش می‌دهد
                    const res = await finalizeSignedAction({ ok: true } as SaveGradeState, {
                      offeringId: offering.id,
                      otp: otpCode.trim(),
                      code: offering.code,
                      groupNo: offering.groupNumber,
                      memberOfferingIds: offering.memberOfferingIds,
                    });
                    if (!res.ok) {
                      toast(((res.error || 'تأیید ناموفق بود.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')), 'error');
                      return;
                    }
                    dispatch({ type: 'SIGN_OFFERING' });
                    setOtpModalOpen(false);
                    setOtpCode('');
                    setDemoOtp(null);
                  } finally {
                    setFinalizing(false);
                  }
                }}
                disabled={finalizing || otpBusy}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm transition disabled:opacity-50"
              >
                {finalizing ? 'در حال تأیید…' : 'تأیید و امضا'}
              </button>
              <button
                onClick={() => { setOtpModalOpen(false); setOtpCode(''); }}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm transition"
              >
                انصراف
              </button>
            </div>
          </div>
        </div>
      )}

      {saveState?.error && (
        <p className="text-2xs font-bold text-rose-600"><span aria-hidden="true">⚠</span> خطای ذخیره: {saveState.error}</p>
      )}
    </div>
  );
}
