'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ExamSettingsInput } from '@/lib/online-exam-builder';
import { splitJalaliDateTime } from '@/lib/online-exam-builder';
import { toGregorian, toJalali } from '@/lib/calendar';
import JalaliDateTimeInput from '@/components/JalaliDateTimeInput';
import type { BankQuestionInput } from '@/lib/question-bank-core';
import type { AnswerKey, ExamType, LevelCut, LockdownLevel, ReviewMatrix } from '@/lib/online-exam-types';
import {
  BEHAVIOUR_LABELS, DELIVERY_LABELS, EXAM_TYPE_LABELS, GRADE_COMPONENT_LABELS,
  GRADING_METHOD_LABELS, LOCKDOWN_LABELS, QUESTION_TYPE_LABELS, RESULT_POLICY_LABELS, REVIEW_ITEM_LABELS,
  REVIEW_ITEMS, REVIEW_PHASES, REVIEW_PHASE_LABELS, STATUS_LABELS, STRUCTURE_LABELS,
} from '@/lib/online-exam-labels';
import {
  addExamQuestionsAction, approveExamAction, closeExamAction, createExamQuestionAction,
  deletePoolRuleAction, deleteSectionAction, publishExamAction, removeExamQuestionAction, saveExamSettingsAction,
  savePoolRuleAction, saveSectionAction, unpublishExamAction, updateExamQuestionAction,
} from '../actions';

type ExamProp = {
  id: number; title: string; status: string; examType: string; deliveryMode: string;
  structureMode: string; gradingMode: string; questionBehaviour: string; gradingMethod: string;
  startAtText: string; endAtText: string; durationMinutes: number; graceSeconds: number;
  attemptsAllowed: number; passScore: string; shuffleQuestions: boolean; shuffleOptions: boolean;
  questionsPerPage: number; allowBackwardNav: boolean; allowReviewBeforeSubmit: boolean;
  lockdownLevel: string; webcamRequired: boolean; resultPolicy: string; reviewPolicy: string;
  reviewMatrix: ReviewMatrix; gradeComponent: string; requireEduApproval: boolean;
  courseTitle: string; termTitle: string; levelCuts: LevelCut[];
};
type SectionProp = { id: number; title: string; timeLimitMinutes: number | null; order: number };
type QuestionProp = {
  id: number; questionId: number | null; sectionId: number | null; order: number; score: number;
  poolGroupId: string | null; type: string; stem: string; hasSnapshot: boolean;
  options: { label: string; body: string; isCorrect: boolean }[];
};
type PoolProp = {
  id: number; tagFilter: string | null; typeFilter: string | null;
  difficultyMin: number | null; difficultyMax: number | null;
  drawCount: number; scoreEach: number; drawMode: string;
};
type BankProp = {
  id: number; type: string; stem: string; difficulty: number | null;
  topicTags: string | null; defaultScore: number; courseId: number | null;
};

const n = (s: string) => s.toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const normalizeDigits = (s: string) =>
  s.replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));

/** «1405/10/20» + «09:00» → ISO میلادی برای `JalaliDateTimeInput` */
function jalaliFieldToIso(date: string, time: string): string {
  const d = normalizeDigits(date.trim());
  const m = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(d);
  if (!m) return '';
  const g = toGregorian(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!g) return '';
  const t = /^(\d{1,2}):(\d{2})/.exec(normalizeDigits(time.trim()));
  const hh = t ? Math.min(23, Number(t[1])) : 0;
  const mm = t ? Math.min(59, Number(t[2])) : 0;
  return `${g.gy}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** ISO میلادی خروجی `JalaliDateTimeInput` → جفتِ تاریخ/ساعت شمسی */
function isoToJalaliField(iso: string): { date: string; time: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return { date: '', time: '' };
  const j = toJalali(Number(m[1]), Number(m[2]), Number(m[3]));
  return {
    date: `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`,
    time: `${m[4]}:${m[5]}`,
  };
}

export default function ExamBuilderClient({
  exam, sections, questions, pools, bank, canApprove, contentLocked, canPreview = true,
}: {
  exam: ExamProp; sections: SectionProp[]; questions: QuestionProp[];
  pools: PoolProp[]; bank: BankProp[]; canApprove: boolean; contentLocked?: boolean;
  /** پیش‌نمایشِ دانشجو ابزارِ طراحیِ استاد است؛ برای مدیر/کارشناس پنهان می‌شود. */
  canPreview?: boolean;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [toast, setToast] = useState<string | null>(null);
  const editable = exam.status === 'DRAFT' || exam.status === 'PENDING_APPROVAL';

  const [f, setF] = useState({
    title: exam.title, examType: exam.examType, deliveryMode: exam.deliveryMode,
    structureMode: exam.structureMode, gradingMode: exam.gradingMode,
    questionBehaviour: exam.questionBehaviour, gradingMethod: exam.gradingMethod,
    durationMinutes: String(exam.durationMinutes), graceSeconds: String(exam.graceSeconds),
    attemptsAllowed: String(exam.attemptsAllowed), passScore: exam.passScore,
    questionsPerPage: String(exam.questionsPerPage),
    lockdownLevel: exam.lockdownLevel, resultPolicy: exam.resultPolicy,
    reviewPolicy: exam.reviewPolicy, gradeComponent: exam.gradeComponent,
    shuffleQuestions: exam.shuffleQuestions, shuffleOptions: exam.shuffleOptions,
    allowBackwardNav: exam.allowBackwardNav, allowReviewBeforeSubmit: exam.allowReviewBeforeSubmit,
    webcamRequired: exam.webcamRequired, requireEduApproval: exam.requireEduApproval,
  });
  const [matrix, setMatrix] = useState<ReviewMatrix>(exam.reviewMatrix ?? {});
  // تاریخ و ساعت دو فیلدِ جدا در UIاند؛ قراردادِ سرور همان رشتهٔ ترکیبی است.
  const [startDate, setStartDate] = useState(splitJalaliDateTime(exam.startAtText).date);
  const [startTime, setStartTime] = useState(splitJalaliDateTime(exam.startAtText).time);
  const [endDate, setEndDate] = useState(splitJalaliDateTime(exam.endAtText).date);
  const [endTime, setEndTime] = useState(splitJalaliDateTime(exam.endAtText).time);
  // نمایش صعودی (A1 → C2)؛ ذخیره‌سازی در سرور همچنان نرمال‌شده (نزولی) می‌ماند.
  const [levels, setLevels] = useState<LevelCut[]>(
    () => [...(exam.levelCuts ?? [])].sort((a, b) => a.minPercent - b.minPercent),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQ, setPickerQ] = useState('');
  const [pickerType, setPickerType] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newQ, setNewQ] = useState({
    type: 'MCQ_SINGLE', stem: '', score: '1',
    options: [{ body: '', correct: true }, { body: '', correct: false }],
    tf: 'TRUE', shortAnswers: '', numericAnswers: '', tolerance: '0',
  });
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<{ ok: boolean; error?: string; total?: number; okCount?: number; errorCount?: number; inserted?: number; addedToExam?: number } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [newSection, setNewSection] = useState({ title: '', minutes: '' });
  const [newPool, setNewPool] = useState({
    tagFilter: '', typeFilter: '', difficultyMin: '', difficultyMax: '',
    drawCount: '5', scoreEach: '1', drawMode: 'PER_STUDENT',
  });

  const totalScore = useMemo(() => questions.reduce((s, q) => s + q.score, 0), [questions]);
  const bankById = useMemo(() => new Map(bank.map(b => [b.id, b])), [bank]);
  const pickedList = useMemo(() => {
    const needle = n(pickerQ.trim());
    return bank.filter(b => {
      if (pickerType && b.type !== pickerType) return false;
      if (!needle) return true;
      return n(`${b.stem} ${b.topicTags ?? ''}`).includes(needle);
    }).slice(0, 200);
  }, [bank, pickerQ, pickerType]);

  const toggleMatrix = (phase: string, item: string) => {
    setMatrix(m => {
      const list = new Set(m[phase as keyof ReviewMatrix] ?? []);
      if (list.has(item as never)) list.delete(item as never);
      else list.add(item as never);
      return { ...m, [phase]: [...list] };
    });
  };

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg?: string) => {
    start(async () => {
      const r = await fn();
      if (!r.ok) { setToast(r.error ?? 'عملیات ناموفق بود.'); return; }
      if (okMsg) setToast(okMsg);
      router.refresh();
    });
  };

  const saveSettings = () => {
    const input: ExamSettingsInput = {
      title: f.title,
      examType: f.examType as ExamType,
      deliveryMode: f.deliveryMode as ExamSettingsInput['deliveryMode'],
      structureMode: f.structureMode as ExamSettingsInput['structureMode'],
      gradingMode: f.gradingMode as ExamSettingsInput['gradingMode'],
      questionBehaviour: f.questionBehaviour as ExamSettingsInput['questionBehaviour'],
      gradingMethod: f.gradingMethod as ExamSettingsInput['gradingMethod'],
      startAtText: `${startDate.trim()} ${startTime.trim()}`.trim(),
      endAtText: `${endDate.trim()} ${endTime.trim()}`.trim(),
      durationMinutes: Number(f.durationMinutes),
      graceSeconds: Number(f.graceSeconds),
      attemptsAllowed: Number(f.attemptsAllowed),
      passScore: f.passScore.trim() === '' ? null : Number(f.passScore),
      shuffleQuestions: f.shuffleQuestions,
      shuffleOptions: f.shuffleOptions,
      questionsPerPage: Number(f.questionsPerPage),
      allowBackwardNav: f.allowBackwardNav,
      allowReviewBeforeSubmit: f.allowReviewBeforeSubmit,
      lockdownLevel: f.lockdownLevel as LockdownLevel,
      webcamRequired: f.webcamRequired,
      resultPolicy: f.resultPolicy as ExamSettingsInput['resultPolicy'],
      reviewPolicy: f.reviewPolicy,
      gradeComponent: f.gradeComponent,
      requireEduApproval: f.requireEduApproval,
      reviewMatrix: matrix,
      levelCuts: levels,
    };
    run(() => saveExamSettingsAction(exam.id, input), 'تنظیمات ذخیره شد.');
  };

  const addPicked = () => {
    if (picked.length === 0) { setToast('سؤالی انتخاب نشده است.'); return; }
    start(async () => {
      const r = await addExamQuestionsAction(exam.id, picked);
      if (!r.ok) { setToast(r.error); return; }
      setToast(`${r.added} سؤال اضافه شد.`);
      setPicked([]);
      setPickerOpen(false);
      router.refresh();
    });
  };

  const buildAnswerKey = (): AnswerKey | null => {
    if (newQ.type === 'TRUE_FALSE') return { kind: 'CHOICE', correctLabels: [newQ.tf] };
    if (newQ.type === 'SHORT_ANSWER') {
      return { kind: 'TEXT', accepted: newQ.shortAnswers.split('|').map(s => s.trim()).filter(Boolean) };
    }
    if (newQ.type === 'NUMERICAL') {
      return {
        kind: 'NUMERIC',
        accepted: newQ.numericAnswers.split(/[|,]/).map(s => Number(s.trim())).filter(x => Number.isFinite(x)),
        tolerance: Math.max(0, Number(newQ.tolerance) || 0),
      };
    }
    if (newQ.type === 'ESSAY') return { kind: 'MANUAL' };
    return null;
  };

  const createQuestion = () => {
    const payload: BankQuestionInput = {
      type: newQ.type as BankQuestionInput['type'],
      stem: newQ.stem,
      score: Number(newQ.score),
      options: newQ.options.map(o => ({ body: o.body, isCorrect: o.correct })),
      answerKey: buildAnswerKey() as BankQuestionInput['answerKey'],
    };
    run(() => createExamQuestionAction(exam.id, payload), 'سؤال ساخته و به آزمون اضافه شد.');
    setCreateOpen(false);
  };

  const doBulkImport = async (mode: 'preview' | 'commit') => {
    if (!importFile) { setToast('اول فایل اکسل یا CSV را انتخاب کنید.'); return; }
    setImportBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      fd.append('mode', mode);
      fd.append('examId', String(exam.id));
      fd.append('status', 'DRAFT');
      const res = await fetch('/api/admin/question-bank/import', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setImportPreview({ ok: false, error: data.error ?? 'واردسازی ناموفق بود.' });
        return;
      }
      if (mode === 'preview') {
        setImportPreview({ ok: true, total: data.total, okCount: data.okCount, errorCount: data.errorCount });
      } else {
        setImportPreview({ ok: true, inserted: data.inserted, addedToExam: data.addedToExam });
        setToast(`${data.addedToExam ?? 0} سؤال به آزمون اضافه شد.`);
        router.refresh();
      }
    } catch (e) {
      setImportPreview({ ok: false, error: e instanceof Error ? e.message : 'خطا در واردسازی.' });
    } finally {
      setImportBusy(false);
    }
  };

  const addSection = () => {
    if (!newSection.title.trim()) { setToast('عنوان بخش را وارد کنید.'); return; }
    start(async () => {
      const r = await saveSectionAction(exam.id, {
        title: newSection.title, timeLimitMinutes: newSection.minutes ? Number(newSection.minutes) : null,
      });
      if (!r.ok) { setToast(r.error); return; }
      setNewSection({ title: '', minutes: '' });
      setToast('بخش اضافه شد.');
      router.refresh();
    });
  };

  const addPool = () => {
    start(async () => {
      const r = await savePoolRuleAction(exam.id, {
        tagFilter: newPool.tagFilter || null,
        typeFilter: newPool.typeFilter || null,
        difficultyMin: newPool.difficultyMin ? Number(newPool.difficultyMin) : null,
        difficultyMax: newPool.difficultyMax ? Number(newPool.difficultyMax) : null,
        drawCount: Number(newPool.drawCount),
        scoreEach: Number(newPool.scoreEach),
        drawMode: newPool.drawMode as 'FIXED' | 'PER_STUDENT',
      });
      if (!r.ok) { setToast(r.error); return; }
      setNewPool({ tagFilter: '', typeFilter: '', difficultyMin: '', difficultyMax: '', drawCount: '5', scoreEach: '1', drawMode: 'PER_STUDENT' });
      setToast('قاعدهٔ استخر اضافه شد.');
      router.refresh();
    });
  };

  const statusClass = exam.status === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-800'
    : exam.status === 'PENDING_APPROVAL' ? 'bg-sky-100 text-sky-800'
      : exam.status === 'RUNNING' ? 'bg-indigo-100 text-indigo-800'
        : exam.status === 'CLOSED' ? 'bg-slate-200 text-slate-700'
          : 'bg-amber-100 text-amber-800';

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Link prefetch={false} href="/admin/online-exams" className="text-2xs text-slate-500 hover:underline">← آزمون‌ها</Link>
            <span className={`rounded px-1.5 py-0.5 text-2xs font-bold ${statusClass}`}>
              {STATUS_LABELS[exam.status] ?? exam.status}
            </span>
          </div>
          <h1 className="mt-1 text-xl font-black text-slate-900">{exam.title}</h1>
          <p className="text-xs text-slate-500">{exam.courseTitle} · {exam.termTitle} · {EXAM_TYPE_LABELS[exam.examType]}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {editable && (
            <button onClick={saveSettings} disabled={busy}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">
              ذخیرهٔ تنظیمات
            </button>
          )}
          {exam.status === 'DRAFT' && (
            <button onClick={() => run(() => publishExamAction(exam.id), 'آزمون منتشر شد.')} disabled={busy}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
              انتشار آزمون
            </button>
          )}
          {exam.status === 'PENDING_APPROVAL' && canApprove && (
            <button onClick={() => run(() => approveExamAction(exam.id), 'آزمون تأیید و منتشر شد.')} disabled={busy}
              className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
              تأیید و انتشار
            </button>
          )}
          {(exam.status === 'PUBLISHED' || exam.status === 'PENDING_APPROVAL') && (
            <button onClick={() => run(() => unpublishExamAction(exam.id), 'انتشار لغو شد.')} disabled={busy}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 disabled:opacity-50">
              لغو انتشار
            </button>
          )}
          {(exam.status === 'PUBLISHED' || exam.status === 'RUNNING') && (
            <button onClick={() => run(() => closeExamAction(exam.id), 'آزمون بسته شد.')} disabled={busy}
              className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 disabled:opacity-50">
              بستن آزمون
            </button>
          )}
          {!contentLocked && canPreview && (
            <button onClick={() => setPreviewOpen(true)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">
              پیش‌نمایش
            </button>
          )}
          <Link prefetch={false} href={`/admin/online-exams/${exam.id}/monitor`}
            className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800">
            پایش زنده
          </Link>
          <Link prefetch={false} href={`/admin/online-exams/${exam.id}/grading`}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">
            تصحیح
          </Link>
          <Link prefetch={false} href={`/admin/online-exams/${exam.id}/report`}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">
            گزارش
          </Link>
        </div>
      </div>

      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>{toast}</span>
          <button onClick={() => setToast(null)} className="font-bold">×</button>
        </div>
      )}

      {!editable && (
        <div className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          این آزمون منتشرشده است و قابل ویرایش نیست؛ برای تغییر، ابتدا «لغو انتشار» را بزنید.
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="text-2xs text-slate-500">سؤال‌ها</div>
          <div className="text-xl font-black">{questions.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="text-2xs text-slate-500">مجموع بارم</div>
          <div className="text-xl font-black">{totalScore}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="text-2xs text-slate-500">قواعد استخر</div>
          <div className="text-xl font-black">{pools.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="text-2xs text-slate-500">مدت</div>
          <div className="text-xl font-black">{f.durationMinutes}′</div>
        </div>
      </div>

      {/* تنظیمات */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 border-b border-slate-100 pb-2 font-black text-slate-900">تنظیمات آزمون</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="block text-2xs font-bold text-slate-600 md:col-span-2">
            عنوان
            <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            نوع آزمون
            <select value={f.examType} onChange={e => setF({ ...f, examType: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(EXAM_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            شیوهٔ تحویل
            <select value={f.deliveryMode} onChange={e => setF({ ...f, deliveryMode: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(DELIVERY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            ساختار
            <select value={f.structureMode} onChange={e => setF({ ...f, structureMode: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(STRUCTURE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            رفتار سؤال
            <select value={f.questionBehaviour} onChange={e => setF({ ...f, questionBehaviour: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(BEHAVIOUR_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <div className="block text-2xs font-bold text-slate-600">
            شروع آزمون (شمسی)
            <JalaliDateTimeInput
              value={jalaliFieldToIso(startDate, startTime)}
              onChange={v => {
                const p = isoToJalaliField(v);
                setStartDate(p.date);
                setStartTime(p.time);
              }}
              disabled={!editable}
              showPicker={false}
              placeholder="1405/10/20 09:00"
              className="mt-1"
            />
          </div>
          <div className="block text-2xs font-bold text-slate-600">
            پایان آزمون (شمسی)
            <JalaliDateTimeInput
              value={jalaliFieldToIso(endDate, endTime)}
              onChange={v => {
                const p = isoToJalaliField(v);
                setEndDate(p.date);
                setEndTime(p.time);
              }}
              disabled={!editable}
              showPicker={false}
              placeholder="1405/10/20 11:00"
              className="mt-1"
            />
          </div>
          <label className="block text-2xs font-bold text-slate-600">
            مدت (دقیقه)
            <input value={f.durationMinutes} onChange={e => setF({ ...f, durationMinutes: e.target.value })} disabled={!editable} inputMode="numeric"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            مهلت شبکه (ثانیه)
            <input value={f.graceSeconds} onChange={e => setF({ ...f, graceSeconds: e.target.value })} disabled={!editable} inputMode="numeric"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            تعداد تلاش
            <input value={f.attemptsAllowed} onChange={e => setF({ ...f, attemptsAllowed: e.target.value })} disabled={!editable} inputMode="numeric"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            نمرهٔ قبولی (از ۲۰)
            <input value={f.passScore} onChange={e => setF({ ...f, passScore: e.target.value })} disabled={!editable} inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            سؤال در هر صفحه
            <input value={f.questionsPerPage} onChange={e => setF({ ...f, questionsPerPage: e.target.value })} disabled={!editable} inputMode="numeric"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            نظارت
            <select value={f.lockdownLevel} onChange={e => setF({ ...f, lockdownLevel: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(LOCKDOWN_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            سیاست نتیجه
            <select value={f.resultPolicy} onChange={e => setF({ ...f, resultPolicy: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(RESULT_POLICY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            جزء کارنامه (فعلاً فقط گزارش)
            <select value={f.gradeComponent} onChange={e => setF({ ...f, gradeComponent: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(GRADE_COMPONENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            روش نمرهٔ تلاش‌ها
            <select value={f.gradingMethod} onChange={e => setF({ ...f, gradingMethod: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(GRADING_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-4 text-2xs text-slate-700">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.shuffleQuestions} disabled={!editable} onChange={e => setF({ ...f, shuffleQuestions: e.target.checked })} /> تصادفی‌سازی سؤال‌ها</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.shuffleOptions} disabled={!editable} onChange={e => setF({ ...f, shuffleOptions: e.target.checked })} /> تصادفی‌سازی گزینه‌ها</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.allowBackwardNav} disabled={!editable} onChange={e => setF({ ...f, allowBackwardNav: e.target.checked })} /> بازگشت به سؤال قبل</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.allowReviewBeforeSubmit} disabled={!editable} onChange={e => setF({ ...f, allowReviewBeforeSubmit: e.target.checked })} /> بازبینی پیش از ارسال</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.webcamRequired} disabled={!editable} onChange={e => setF({ ...f, webcamRequired: e.target.checked })} /> وب‌کم</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.requireEduApproval} disabled={!editable} onChange={e => setF({ ...f, requireEduApproval: e.target.checked })} /> نیاز به تأیید آموزش</label>
        </div>

        {/* تعیین سطح — اختیاری؛ در کارنامه اثری ندارد */}
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black text-slate-800">تعیین سطح (اختیاری)</h3>
              <p className="mt-0.5 text-2xs text-slate-500">
                نگاشت «حداقل درصد» به سطح (A1…C2). نتیجه در لحظهٔ نمره‌دهی قفل می‌شود و در کارنامه اثر ندارد.
              </p>
            </div>
            {editable && (
              <div className="flex gap-2">
                <button type="button"
                  onClick={() => setLevels([
                    { minPercent: 0, label: 'A1' }, { minPercent: 40, label: 'A2' },
                    { minPercent: 55, label: 'B1' }, { minPercent: 70, label: 'B2' },
                    { minPercent: 85, label: 'C1' }, { minPercent: 95, label: 'C2' },
                  ])}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-2xs font-bold text-slate-700">
                  درج نمونهٔ A1–C2
                </button>
                <button type="button" onClick={() => setLevels([...levels, { minPercent: 0, label: '' }])}
                  className="rounded-lg bg-slate-800 px-2 py-1 text-2xs font-bold text-white">
                  + برش
                </button>
              </div>
            )}
          </div>
          {levels.length === 0 ? (
            <p className="mt-2 text-2xs text-slate-400">بدون برش؛ برای آزمون تعیین سطح، حداقل یک برش تعریف کنید.</p>
          ) : (
            <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white">
              {/* سرستون یک‌بار — ردیف‌ها فشرده و هم‌تراز */}
              <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 border-b border-slate-200 bg-slate-50 px-2 py-1 text-2xs font-black text-slate-600">
                <span>سطح (A1 → C2)</span>
                <span>حداقل درصد</span>
                <span className="w-12" />
              </div>
              {levels.map((c, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 border-b border-slate-100 px-2 py-1 last:border-0">
                  <input value={c.label} disabled={!editable} aria-label={`سطح ردیف ${i + 1}`}
                    onChange={e => setLevels(ls => ls.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                    placeholder="B1" maxLength={24}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:bg-slate-100" />
                  <input value={String(c.minPercent)} disabled={!editable} inputMode="decimal"
                    aria-label={`حداقل درصد ردیف ${i + 1}`}
                    onChange={e => setLevels(ls => ls.map((x, j) => j === i ? { ...x, minPercent: Number(e.target.value) } : x))}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:bg-slate-100" />
                  {editable ? (
                    <button type="button" onClick={() => setLevels(ls => ls.filter((_, j) => j !== i))}
                      className="w-12 rounded-lg border border-rose-200 bg-white px-2 py-1 text-2xs font-bold text-rose-700">
                      حذف
                    </button>
                  ) : <span />}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* بخش‌ها */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 border-b border-slate-100 pb-2 font-black text-slate-900">بخش‌ها</h2>
        <div className="space-y-1.5">
          {sections.map(s => (
            <div key={s.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
              <span className="font-bold">{s.title}</span>
              <span className="text-2xs text-slate-500">{s.timeLimitMinutes ? `${s.timeLimitMinutes} دقیقه` : 'بدون تایمر مستقل'}</span>
              <span className="flex-1" />
              {editable && <button onClick={() => run(() => deleteSectionAction(s.id), 'بخش حذف شد.')} className="text-2xs text-rose-600">حذف</button>}
            </div>
          ))}
          {sections.length === 0 && <p className="text-2xs text-slate-400">بخشی تعریف نشده؛ همهٔ سؤال‌ها در یک بخش‌اند.</p>}
        </div>
        {editable && (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <input value={newSection.title} onChange={e => setNewSection({ ...newSection, title: e.target.value })}
              placeholder="عنوان بخش" className="w-48 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <input value={newSection.minutes} onChange={e => setNewSection({ ...newSection, minutes: e.target.value })}
              placeholder="دقیقه (اختیاری)" inputMode="numeric" className="w-32 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <button onClick={addSection} disabled={busy} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold">+ بخش</button>
          </div>
        )}
      </section>

      {/* سؤال‌ها */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        {contentLocked && (
          <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-2xs font-bold text-amber-900" dir="rtl">
            
            <span aria-hidden="true">🔒</span> محتوای سؤال‌ها تا پایان امتحان برای مدیر/کارشناس پنهان است (سیاست امنیتی).
            فراداده — تعداد، بارم، بخش و ترتیب — قابل مشاهده است؛ پس از سپری‌شدن زمان امتحان متن سؤال‌ها باز می‌شود.
          </div>
        )}
        <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
          <h2 className="font-black text-slate-900">سؤال‌ها ({questions.length})</h2>
          {editable && (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setCreateOpen(true)} className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
                + سؤال جدید
              </button>
              <button onClick={() => setImportOpen(true)} className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800">
                
                <span aria-hidden="true">⬆</span> بارگذاری گروهی
              </button>
              <button onClick={() => setPickerOpen(true)} className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white">
                + افزودن از بانک
              </button>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <caption className="sr-only">سؤال‌های آزمون</caption>
            <thead>
              <tr className="bg-slate-100 text-slate-600">
                <th scope="col" className="p-2">#</th>
                <th scope="col" className="p-2">صورت سؤال</th>
                <th scope="col" className="p-2">نوع</th>
                <th scope="col" className="p-2">بخش</th>
                <th scope="col" className="p-2">بارم</th>
                <th scope="col" className="p-2">منبع</th>
                <th scope="col" className="p-2 text-center">حذف</th>
              </tr>
            </thead>
            <tbody>
              {questions.map((q, i) => (
                <tr key={q.id} className="border-b border-slate-100">
                  <td className="p-2 text-2xs text-slate-500">{i + 1}</td>
                  <td className="max-w-md p-2">{contentLocked ? <span className="text-slate-400"><span aria-hidden="true">🔒</span> پنهان تا پایان امتحان</span> : q.stem}</td>
                  <td className="p-2 text-2xs text-slate-600">{QUESTION_TYPE_LABELS[q.type] ?? q.type}</td>
                  <td className="p-2">
                    <select defaultValue={q.sectionId ?? ''} disabled={!editable}
                      onChange={e => run(() => updateExamQuestionAction(q.id, { sectionId: e.target.value ? Number(e.target.value) : null }), 'بخش سؤال تغییر کرد.')}
                      className="rounded border border-slate-300 px-1.5 py-1 text-2xs disabled:bg-slate-100">
                      <option value="">بدون بخش</option>
                      {sections.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
                    </select>
                  </td>
                  <td className="p-2">
                    <input defaultValue={q.score} disabled={!editable} inputMode="decimal"
                      onBlur={e => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v !== q.score) run(() => updateExamQuestionAction(q.id, { score: v }), 'بارم ذخیره شد.');
                      }}
                      className="w-16 rounded border border-slate-300 px-1.5 py-1 text-2xs disabled:bg-slate-100" />
                  </td>
                  <td className="p-2 text-2xs text-slate-500">
                    {q.poolGroupId ? 'استخر' : q.hasSnapshot ? 'snapshot' : 'بانک'}
                  </td>
                  <td className="p-2 text-center">
                    {editable && <button onClick={() => run(() => removeExamQuestionAction(q.id), 'سؤال حذف شد.')} className="text-2xs text-rose-600">حذف</button>}
                  </td>
                </tr>
              ))}
              {questions.length === 0 && (
                <tr><td colSpan={7} className="p-6 text-center text-slate-400">سؤالی اضافه نشده است.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* استخر */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 border-b border-slate-100 pb-2 font-black text-slate-900">استخر تصادفی</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <caption className="sr-only">استخر تصادفی سؤال‌ها</caption>
            <thead>
              <tr className="bg-slate-100 text-slate-600">
                <th scope="col" className="p-2">برچسب</th>
                <th scope="col" className="p-2">نوع</th>
                <th scope="col" className="p-2">سختی</th>
                <th scope="col" className="p-2">تعداد</th>
                <th scope="col" className="p-2">بارم هر سؤال</th>
                <th scope="col" className="p-2">حالت</th>
                <th scope="col" className="p-2 text-center">حذف</th>
              </tr>
            </thead>
            <tbody>
              {pools.map(p => (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className="p-2">{p.tagFilter || '—'}</td>
                  <td className="p-2 text-2xs">{p.typeFilter || 'همه'}</td>
                  <td className="p-2 text-2xs">{p.difficultyMin ?? '—'} تا {p.difficultyMax ?? '—'}</td>
                  <td className="p-2 font-bold">{p.drawCount}</td>
                  <td className="p-2">{p.scoreEach}</td>
                  <td className="p-2 text-2xs">{p.drawMode === 'FIXED' ? 'ثابت (در انتشار)' : 'per دانشجو'}</td>
                  <td className="p-2 text-center">
                    {editable && <button onClick={() => run(() => deletePoolRuleAction(p.id), 'قاعده حذف شد.')} className="text-2xs text-rose-600">حذف</button>}
                  </td>
                </tr>
              ))}
              {pools.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-slate-400">قاعده‌ای تعریف نشده.</td></tr>}
            </tbody>
          </table>
        </div>
        {editable && (
          <div className="mt-3 grid grid-cols-2 items-end gap-2 md:grid-cols-7">
            <input value={newPool.tagFilter} onChange={e => setNewPool({ ...newPool, tagFilter: e.target.value })}
              placeholder="برچسب" className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <input value={newPool.typeFilter} onChange={e => setNewPool({ ...newPool, typeFilter: e.target.value })}
              placeholder="نوع (MCQ_SINGLE)" className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <input value={newPool.difficultyMin} onChange={e => setNewPool({ ...newPool, difficultyMin: e.target.value })}
              placeholder="سختی از" inputMode="numeric" className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <input value={newPool.difficultyMax} onChange={e => setNewPool({ ...newPool, difficultyMax: e.target.value })}
              placeholder="تا" inputMode="numeric" className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <input value={newPool.drawCount} onChange={e => setNewPool({ ...newPool, drawCount: e.target.value })}
              placeholder="تعداد" inputMode="numeric" className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <input value={newPool.scoreEach} onChange={e => setNewPool({ ...newPool, scoreEach: e.target.value })}
              placeholder="بارم" inputMode="decimal" className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <div className="flex gap-1">
              <select value={newPool.drawMode} onChange={e => setNewPool({ ...newPool, drawMode: e.target.value })}
                className="flex-1 rounded-lg border border-slate-300 px-1 py-1.5 text-2xs">
                <option value="PER_STUDENT">per دانشجو</option>
                <option value="FIXED">ثابت</option>
              </select>
              <button onClick={addPool} disabled={busy} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold">+</button>
            </div>
          </div>
        )}
      </section>

      {/* ماتریس بازخورد */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-1 border-b border-slate-100 pb-2 font-black text-slate-900">ماتریس بازخورد</h2>
        <p className="mb-2 text-2xs text-slate-500">در هر مرحله، چه چیزی به دانشجو نشان داده شود. پیش‌فرض: پس از بسته‌شدن، نمره و پاسخ صحیح.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-2xs">
            <caption className="sr-only">ماتریس بازخورد</caption>
            <thead>
              <tr className="bg-slate-100 text-slate-600">
                <th scope="col" className="p-2">قلم</th>
                {REVIEW_PHASES.map(p => <th scope="col" key={p} className="p-2">{REVIEW_PHASE_LABELS[p]}</th>)}
              </tr>
            </thead>
            <tbody>
              {REVIEW_ITEMS.map(item => (
                <tr key={item} className="border-b border-slate-100">
                  <td className="p-2 font-bold">{REVIEW_ITEM_LABELS[item]}</td>
                  {REVIEW_PHASES.map(phase => (
                    <td key={phase} className="p-2 text-center">
                      <input type="checkbox" disabled={!editable}
                        checked={(matrix[phase as keyof ReviewMatrix] ?? []).includes(item as never)}
                        onChange={() => toggleMatrix(phase, item)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ساخت سؤال جدید همانجا */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3">
          <div className="my-6 w-full max-w-2xl rounded-2xl bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="font-black">سؤال جدید (همانجا)</h2>
              <button onClick={() => setCreateOpen(false)} className="text-xl text-slate-400">×</button>
            </div>
            <p className="mb-3 text-2xs text-slate-500">
              سؤال در بانک با مالکیتِ شما ذخیره و همان لحظه به همین آزمون اضافه میشود — نیازی به رفتن به صفحهٔ بانک سؤال نیست.
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="text-2xs font-bold text-slate-600 md:col-span-2">
                نوع سؤال
                <select value={newQ.type} onChange={e => setNewQ({ ...newQ, type: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                  <option value="MCQ_SINGLE">چندگزینه‌ای تکپاسخ</option>
                  <option value="MCQ_MULTI">چندگزینه‌ای چندپاسخ</option>
                  <option value="TRUE_FALSE">درست / غلط</option>
                  <option value="SHORT_ANSWER">پاسخ کوتاه</option>
                  <option value="NUMERICAL">عددی</option>
                  <option value="ESSAY">تشریحی</option>
                </select>
              </label>
              <label className="text-2xs font-bold text-slate-600">
                بارم
                <input value={newQ.score} onChange={e => setNewQ({ ...newQ, score: e.target.value })} inputMode="decimal"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              </label>
              <label className="text-2xs font-bold text-slate-600 md:col-span-3">
                صورت سؤال
                <textarea value={newQ.stem} onChange={e => setNewQ({ ...newQ, stem: e.target.value })} rows={3}
                  placeholder="متن سؤال…" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              </label>
            </div>

            {(newQ.type === 'MCQ_SINGLE' || newQ.type === 'MCQ_MULTI') && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="mb-2 text-2xs font-black text-slate-700">گزینهها (پاسخ درست را علامت بزنید)</div>
                {newQ.options.map((o, i) => (
                  <div key={i} className="mb-1.5 flex items-center gap-2">
                    <input type="checkbox" checked={o.correct} onChange={e => setNewQ(q => ({
                      ...q,
                      options: q.options.map((x, j) => j === i
                        ? { ...x, correct: e.target.checked && q.type !== 'MCQ_SINGLE' }
                        : (e.target.checked && q.type === 'MCQ_SINGLE' ? { ...x, correct: false } : x)),
                    }))} />
                    <input value={o.body} onChange={e => setNewQ(q => ({
                      ...q, options: q.options.map((x, j) => j === i ? { ...x, body: e.target.value } : x),
                    }))} placeholder={`گزینه ${i + 1}`} className="flex-1 rounded-lg border border-slate-300 px-2 py-1 text-xs" />
                    {newQ.options.length > 2 && (
                      <button onClick={() => setNewQ(q => ({ ...q, options: q.options.filter((_, j) => j !== i) }))}
                        className="text-2xs text-rose-600">حذف</button>
                    )}
                  </div>
                ))}
                {newQ.options.length < 8 && (
                  <button onClick={() => setNewQ(q => ({ ...q, options: [...q.options, { body: '', correct: false }] }))}
                    className="mt-1 text-2xs font-bold text-sky-700">+ گزینه</button>
                )}
              </div>
            )}
            {newQ.type === 'TRUE_FALSE' && (
              <label className="mt-3 block text-2xs font-bold text-slate-600">پاسخ درست
                <select value={newQ.tf} onChange={e => setNewQ({ ...newQ, tf: e.target.value })}
                  className="mt-1 w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                  <option value="TRUE">درست</option><option value="FALSE">غلط</option>
                </select>
              </label>
            )}
            {newQ.type === 'SHORT_ANSWER' && (
              <label className="mt-3 block text-2xs font-bold text-slate-600">پاسخهای قابلقبول (با | جدا کنید)
                <input value={newQ.shortAnswers} onChange={e => setNewQ({ ...newQ, shortAnswers: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              </label>
            )}
            {newQ.type === 'NUMERICAL' && (
              <div className="mt-3 flex gap-3">
                <label className="flex-1 text-2xs font-bold text-slate-600">مقادیر درست (با | جدا کنید)
                  <input value={newQ.numericAnswers} onChange={e => setNewQ({ ...newQ, numericAnswers: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                </label>
                <label className="w-28 text-2xs font-bold text-slate-600">تلورانس
                  <input value={newQ.tolerance} onChange={e => setNewQ({ ...newQ, tolerance: e.target.value })} inputMode="decimal"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                </label>
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setCreateOpen(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold">انصراف</button>
              <button onClick={createQuestion} disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
                ساخت و افزودن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* بارگذاری یکجای سؤال */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3">
          <div className="my-6 w-full max-w-2xl rounded-2xl bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="font-black">بارگذاری گروهی سؤال</h2>
              <button onClick={() => setImportOpen(false)} className="text-xl text-slate-400">×</button>
            </div>
            <p className="text-2xs leading-5 text-slate-600">
              فایل اکسل/CSV را با همان قالب بانک سؤال بارگذاری کنید. سؤالها به درسِ همین آزمون تعلق میگیرند،
              بهصورت پیشنویس در بانک ذخیره و مستقیم به آزمون هم اضافه میشوند.
              <a href="/api/admin/question-bank/template" className="mr-1 font-bold text-sky-700 underline">دانلود قالب</a>
            </p>
            <input type="file" accept=".xlsx,.xlsm,.csv,.txt"
              onChange={e => { setImportFile(e.target.files?.[0] ?? null); setImportPreview(null); }}
              className="mt-3 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <div className="mt-3 flex gap-2">
              <button onClick={() => doBulkImport('preview')} disabled={importBusy || !importFile}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold disabled:opacity-50">پیشنمایش</button>
              <button onClick={() => doBulkImport('commit')} disabled={importBusy || !importFile}
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">ثبت و افزودن به آزمون</button>
            </div>
            {importPreview && (
              <div className={`mt-3 rounded-lg p-2 text-xs ${importPreview.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
                {importPreview.ok
                  ? importPreview.inserted != null
                    ? `ثبت شد: ${importPreview.inserted} سؤالِ نو · ${importPreview.addedToExam ?? 0} سؤال به آزمون اضافه شد.`
                    : `پیشنمایش: ${importPreview.total} سطر · سالم ${importPreview.okCount} · خطادار ${importPreview.errorCount}`
                  : importPreview.error}
              </div>
            )}
          </div>
        </div>
      )}

      {/* انتخاب سؤال */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3">
          <div className="my-6 w-full max-w-4xl rounded-2xl bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="font-black">افزودن سؤال از بانک</h2>
              <button onClick={() => setPickerOpen(false)} className="text-xl text-slate-400">×</button>
            </div>
            <div className="mb-2 flex gap-2">
              <input value={pickerQ} onChange={e => setPickerQ(e.target.value)} placeholder="جستجو…"
                className="w-64 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              <select value={pickerType} onChange={e => setPickerType(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                <option value="">همهٔ انواع</option>
                {[...new Set(bank.map(b => b.type))].map(t => (
                  <option key={t} value={t}>{QUESTION_TYPE_LABELS[t] ?? t}</option>
                ))}
              </select>
              <span className="text-2xs text-slate-500">{picked.length} انتخاب</span>
            </div>
            <div className="max-h-80 overflow-auto rounded-xl border border-slate-200">
              <table className="w-full text-right text-2xs">
                <caption className="sr-only">سؤال‌های بانک سؤال</caption>
                <tbody>
                  {pickedList.map(b => (
                    <tr key={b.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="w-8 p-2">
                        <input type="checkbox" checked={picked.includes(b.id)}
                          onChange={e => setPicked(p => e.target.checked ? [...p, b.id] : p.filter(x => x !== b.id))} />
                      </td>
                      <td className="p-2">{b.stem}</td>
                      <td className="p-2 text-slate-500">{QUESTION_TYPE_LABELS[b.type] ?? b.type}</td>
                      <td className="p-2 text-slate-500">{b.topicTags ?? ''}</td>
                      <td className="p-2 text-slate-500">{b.defaultScore}</td>
                    </tr>
                  ))}
                  {pickedList.length === 0 && <tr><td className="p-6 text-center text-slate-400">سؤالی پیدا نشد.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setPickerOpen(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold">انصراف</button>
              <button onClick={addPicked} disabled={busy} className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
                افزودن {picked.length > 0 ? `(${picked.length})` : ''}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* پیش‌نمایش */}
      {previewOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3">
          <div className="my-6 w-full max-w-3xl rounded-2xl bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="font-black">پیش‌نمایش دانشجو</h2>
              <button onClick={() => setPreviewOpen(false)} className="text-xl text-slate-400">×</button>
            </div>
            <div className="max-h-[70vh] space-y-3 overflow-auto">
              {questions.map((q, i) => (
                <div key={q.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="mb-1 text-2xs text-slate-500">سؤال {i + 1} · {q.type} · {q.score} نمره</div>
                  <div className="text-sm font-medium">{q.stem}</div>
                  {q.options.length > 0 && (
                    <ul className="mt-2 space-y-1 text-xs">
                      {q.options.map((o, oi) => (
                        <li key={oi} className="flex gap-2"><span className="text-slate-400">{String.fromCharCode(65 + oi)})</span>{o.body}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              {questions.length === 0 && <p className="text-center text-slate-400">سؤالی برای نمایش نیست.</p>}
              {pools.length > 0 && (
                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-2xs text-sky-900">
                  {pools.length} قاعدهٔ استخر تعریف شده؛ سؤال‌های استخری هنگام شروع تلاش/انتشار تولید می‌شوند.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
