'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ExamSettingsInput } from '@/lib/online-exam-builder';
import { GRADE_SYNC_LABELS } from '@/lib/online-exam-grade-sync';
import { splitJalaliDateTime } from '@/lib/online-exam-builder';
import { addMinutesToJalaliField, isoToJalaliField, jalaliFieldToIso } from '@/lib/jalali-field';
import { optionLabelByIndexFa } from '@/lib/option-labels';
import JalaliDateTimeInput from '@/components/JalaliDateTimeInput';
import Modal from '@/components/ui/Modal';
import QuestionAuthoringStudio from '@/components/QuestionAuthoringStudio';
import { askConfirm } from '@/lib/ui-feedback';
import type { BankQuestionInput } from '@/lib/question-bank-core';
import type { AnswerKey, ExamType, LevelCut, LockdownLevel, ReviewMatrix } from '@/lib/online-exam-types';
import {
  BEHAVIOUR_LABELS, DEFAULT_REVIEW_MATRIX, DELIVERY_LABELS, EXAM_TYPE_LABELS, GRADE_COMPONENT_LABELS,
  GRADING_METHOD_LABELS, LOCKDOWN_LABELS, QUESTION_TYPE_LABELS, RESULT_POLICY_LABELS, REVIEW_ITEM_LABELS,
  REVIEW_ITEMS, REVIEW_PHASES, REVIEW_PHASE_LABELS, STATUS_LABELS, STRUCTURE_LABELS,
} from '@/lib/online-exam-labels';
import {
  addExamQuestionsAction, approveExamAction, closeExamAction, createExamQuestionAction,
  deletePoolRuleAction, deleteSectionAction, publishExamAction, removeExamQuestionAction, saveExamSettingsAction,
  saveExamInstructionsAction, savePoolRuleAction, saveSectionAction, unpublishExamAction, updateExamQuestionAction,
} from '../actions';

type ExamProp = {
  id: number; title: string; status: string; examType: string; deliveryMode: string;
  structureMode: string; gradingMode: string; questionBehaviour: string; gradingMethod: string;
  startAtText: string; endAtText: string; durationMinutes: number; graceSeconds: number;
  attemptsAllowed: number; passScore: string; shuffleQuestions: boolean; shuffleOptions: boolean;
  questionsPerPage: number; allowBackwardNav: boolean; allowReviewBeforeSubmit: boolean;
  lockdownLevel: string; webcamRequired: boolean; webcamIntervalSeconds: number; resultPolicy: string; reviewPolicy: string;
  reviewMatrix: ReviewMatrix; gradeComponent: string; gradeSyncMode: string; requireEduApproval: boolean;
  courseTitle: string; termTitle: string; levelCuts: LevelCut[];
  /** توضیحات/راهنمای صفحهٔ اول آزمون (جدای از سؤال «توضیح»). */
  description: string | null;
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

export default function ExamBuilderClient({
  exam, sections, questions, pools, bank, courses, canApprove, contentLocked, canPreview = true, bankOwnerName = null,
  formalTypes = ['FINAL', 'MIDTERM'], planningTypes = ['FINAL'], plannedStart = null, maxDurationMinutes = 120,
  targetTotalScore = 0,
}: {
  exam: ExamProp; sections: SectionProp[]; questions: QuestionProp[];
  pools: PoolProp[]; bank: BankProp[];
  courses?: { id: number; title: string; code: string; groupCode?: string | null }[];
  canApprove: boolean; contentLocked?: boolean;
  /** نام استادی که استخرهای تصادفی از بانک او کشیده می‌شوند (سیاست چنداستاده). */
  bankOwnerName?: string | null;
  /** پیش‌نمایشِ دانشجو ابزارِ طراحیِ استاد است؛ برای مدیر/کارشناس پنهان می‌شود. */
  canPreview?: boolean;
  /** انواع آزمون رسمی (قفل: یک‌بار، هم‌زمان، پایان خودکار) — از تنظیمات مدیر. */
  formalTypes?: string[];
  /** انواع آزمونی که زمان شروعشان از جدول برنامه‌ریزی پیش‌پر می‌شود. */
  planningTypes?: string[];
  /** زمان شروع برنامه‌ریزی‌شدهٔ این درس (شمسی: YYYY/MM/DD HH:mm) یا null. */
  plannedStart?: string | null;
  /** حداکثر فاصلهٔ شروع تا پایان آزمون رسمی (دقیقه) — از تنظیمات مدیر. */
  maxDurationMinutes?: number;
  /** نمرهٔ کل مطلوب (مجموع بارم سؤالات) — از تنظیمات مدیر؛ ۰ = بدون بررسی. */
  targetTotalScore?: number;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [toast, setToast] = useState<string | null>(null);
  const editable = exam.status === 'DRAFT';

  // ویزاردِ صفحهٔ سازنده: صفحه پیش‌تر پنج بخشِ پشت‌سرهم و بسیار طولانی بود.
  // رفت‌وآمد آزاد بین مرحله‌ها مجاز است (ویرایش آزمون موجود نباید خطی قفل شود)؛
  // جابه‌جایی مرحله، مقادیرِ در حال ویرایش (state) را از بین نمی‌برد.
  // مرحلهٔ «بخش‌ها و انتخاب تصادفی» فقط وقتی ساختار آزمون «بخش‌دار» باشد نمایش داده می‌شود.
  const [step, setStep] = useState(0);
  const wizardTopRef = useRef<HTMLDivElement | null>(null);

  const [f, setF] = useState({
    title: exam.title, description: exam.description ?? '', examType: exam.examType, deliveryMode: exam.deliveryMode,
    structureMode: exam.structureMode, gradingMode: exam.gradingMode,
    questionBehaviour: exam.questionBehaviour, gradingMethod: exam.gradingMethod,
    durationMinutes: String(exam.durationMinutes), graceSeconds: String(exam.graceSeconds),
    attemptsAllowed: String(exam.attemptsAllowed), passScore: exam.passScore,
    lockdownLevel: exam.lockdownLevel, resultPolicy: exam.resultPolicy,
    reviewPolicy: exam.reviewPolicy, gradeComponent: exam.gradeComponent,
    gradeSyncMode: exam.gradeSyncMode,
    shuffleQuestions: exam.shuffleQuestions, shuffleOptions: exam.shuffleOptions,
    allowBackwardNav: exam.allowBackwardNav, allowReviewBeforeSubmit: exam.allowReviewBeforeSubmit,
    webcamRequired: exam.webcamRequired, webcamIntervalSeconds: String(exam.webcamIntervalSeconds ?? 90), requireEduApproval: exam.requireEduApproval,
  });
  // قواعد استخر در رانر مستقل از structureMode اعمال می‌شوند؛ پنهان‌کردن این مرحله
  // باعث «قواعد شبح» می‌شد که در بارم حساب می‌شدند ولی قابل مشاهده/حذف نبودند.
  const showSectionsStep = true;
  const SEQ = showSectionsStep
    ? { settings: 0, sections: 1, bank: 2, questions: 3, review: 4 }
    : { settings: 0, sections: -1, bank: 1, questions: 2, review: 3 };
  const BUILDER_STEPS = showSectionsStep
    ? ['تنظیمات آزمون', 'بخش‌ها و انتخاب تصادفی', 'بانک سؤالات', 'سؤال‌ها', 'بازبینی و انتشار'] as const
    : ['تنظیمات آزمون', 'بانک سؤالات', 'سؤال‌ها', 'بازبینی و انتشار'] as const;
  const hadSectionsStep = useRef(showSectionsStep);
  useEffect(() => {
    if (hadSectionsStep.current && !showSectionsStep) {
      // با پنهان‌شدن مرحلهٔ ۲، روی همان مرحلهٔ منطقی قبلی بمانیم (نه پرش ناخواسته)
      setStep(s => (s <= 0 ? 0 : s === 1 ? 0 : s - 1));
    }
    hadSectionsStep.current = showSectionsStep;
  }, [showSectionsStep]);
  const goStep = (n: number) => {
    setStep(Math.min(BUILDER_STEPS.length - 1, Math.max(0, n)));
    wizardTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const [matrix, setMatrix] = useState<ReviewMatrix>(
    exam.reviewMatrix && Object.keys(exam.reviewMatrix).length > 0
      ? exam.reviewMatrix
      : DEFAULT_REVIEW_MATRIX,
  );
  // تاریخ و ساعت دو فیلدِ جدا در UIاند؛ قراردادِ سرور همان رشتهٔ ترکیبی است.
  const [startDate, setStartDate] = useState(splitJalaliDateTime(exam.startAtText).date);
  const [startTime, setStartTime] = useState(splitJalaliDateTime(exam.startAtText).time);
  const [endDate, setEndDate] = useState(splitJalaliDateTime(exam.endAtText).date);
  const [endTime, setEndTime] = useState(splitJalaliDateTime(exam.endAtText).time);
  // اگر زمان شروع/پایان قبلاً در DB ذخیره شده، در بار اول حفظ شود (نه بازنویسی با برنامه‌ریزی یا «شروع + مدت»)
  const [startTouched, setStartTouched] = useState(() => Boolean(splitJalaliDateTime(exam.startAtText).date));
  const [endTouched, setEndTouched] = useState(() => Boolean(splitJalaliDateTime(exam.endAtText).date));

  // ── قواعد آزمون رسمی و زمان برنامه‌ریزی‌شده (تنظیمات مدیر) ──
  const isFormalExam = formalTypes.includes(f.examType);
  const plannedParts = plannedStart ? plannedStart.trim().split(/\s+/) : null;
  const planned = plannedParts && plannedParts.length >= 2 ? { date: plannedParts[0]!, time: plannedParts[1]! } : null;
  const usesPlanningPrefill = planningTypes.includes(f.examType) && planned != null;
  // زمان دست استاد است؛ فقط پیش‌فرض از جدول برنامه‌ریزی/مدت پر می‌شود و قابل ویرایش می‌ماند.
  const effStartDate = usesPlanningPrefill && !startTouched ? planned!.date : startDate;
  const effStartTime = usesPlanningPrefill && !startTouched ? planned!.time : startTime;
  const autoEnd = addMinutesToJalaliField(effStartDate, effStartTime, Number(normalizeDigits(f.durationMinutes)));
  const effEndDate = !endTouched && autoEnd ? autoEnd.date : endDate;
  const effEndTime = !endTouched && autoEnd ? autoEnd.time : endTime;

  const changeExamType = (value: string) => {
    setStartTouched(false);
    setEndTouched(false);
    setF(prev => {
      const formal = formalTypes.includes(value);
      return {
        ...prev,
        examType: value,
        ...(formal ? { attemptsAllowed: '1', deliveryMode: 'SCHEDULED' } : {}),
      };
    });
  };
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
  const [studioOpen, setStudioOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<{
    ok: boolean; error?: string; total?: number; okCount?: number; errorCount?: number;
    inserted?: number; addedToExam?: number; sheetNames?: string[];
    rows?: { line: number; sheet: string; ok: boolean; errors: string[]; type: string | null; stem: string }[];
    unresolved?: { line: number; message: string }[];
  } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importAllSheets, setImportAllSheets] = useState(true);
  const [importSelectedSheet, setImportSelectedSheet] = useState('');
  const [newSection, setNewSection] = useState({ title: '' });
  const [newPool, setNewPool] = useState({
    tagFilter: '', typeFilter: '', difficultyMin: '', difficultyMax: '',
    drawCount: '5', scoreEach: '1', drawMode: 'PER_STUDENT',
  });

  // ردیف‌های استخری ماده‌سازی‌شده (poolGroupId دار) دوباره در قواعد (poolScore) حساب می‌شوند؛ فقط سؤال‌های غیراستخری جدا جمع می‌شوند.
  const fixedScore = useMemo(() => questions.filter(q => q.poolGroupId == null).reduce((s, q) => s + q.score, 0), [questions]);
  const poolScore = useMemo(() => pools.reduce((s, p) => s + p.drawCount * p.scoreEach, 0), [pools]);
  const expectedTotal = fixedScore + poolScore;
  const totalMismatch = targetTotalScore > 0
    && (questions.length > 0 || pools.length > 0)
    && Math.abs(expectedTotal - targetTotalScore) > 0.001;
  const bankById = useMemo(() => new Map(bank.map(b => [b.id, b])), [bank]);
  const usedBankIds = useMemo(() => new Set(questions.map(q => q.questionId).filter((x): x is number => x != null)), [questions]);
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

  const [scoreEdits, setScoreEdits] = useState<Record<number, string>>({});
  const commitPendingScores = async (): Promise<boolean> => {
    const entries = Object.entries(scoreEdits);
    for (const [id, raw] of entries) {
      const v = Number(normalizeDigits(raw));
      const q = questions.find(x => x.id === Number(id));
      if (!Number.isFinite(v) || v < 0) { setToast('بارم باید عددی غیرمنفی باشد.'); return false; }
      if (q && v === q.score) continue;
      const r = await updateExamQuestionAction(Number(id), { score: v });
      if (!r.ok) { setToast(r.error ?? 'ذخیرهٔ بارم ناموفق بود.'); return false; }
    }
    if (entries.length) setScoreEdits({});
    return true;
  };

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg?: string) => {
    start(async () => {
      const r = await fn();
      if (!r.ok) { setToast(r.error ?? 'عملیات ناموفق بود.'); return; }
      if (okMsg) setToast(okMsg);
      router.refresh();
    });
  };

  const [settingsSaving, setSettingsSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);

  const buildSettingsInput = (): { input: ExamSettingsInput } | { error: string } => {
    const toNum = (s: string) => Number(normalizeDigits(s));
    const durationNum = toNum(f.durationMinutes);
    const graceNum = toNum(f.graceSeconds);
    const attemptsNum = isFormalExam ? 1 : toNum(f.attemptsAllowed);
    const passScoreNum = f.passScore.trim() === '' ? null : toNum(f.passScore);
    const webcamIntervalNum = toNum(f.webcamIntervalSeconds);
    if (
      !Number.isFinite(durationNum) || !Number.isFinite(graceNum) || !Number.isFinite(attemptsNum)
      || (passScoreNum != null && !Number.isFinite(passScoreNum))
      || !Number.isFinite(webcamIntervalNum)
    ) {
      return { error: 'مقادیر عددی تنظیمات (مدت، مهلت، تلاش، نمرهٔ قبولی، فاصلهٔ وب‌کم) معتبر نیستند؛ با ارقام فارسی یا انگلیسی وارد کنید.' };
    }
    return {
      input: {
        title: f.title,
        description: f.description,
        examType: f.examType as ExamType,
        deliveryMode: (isFormalExam ? 'SCHEDULED' : f.deliveryMode) as ExamSettingsInput['deliveryMode'],
        structureMode: f.structureMode as ExamSettingsInput['structureMode'],
        gradingMode: f.gradingMode as ExamSettingsInput['gradingMode'],
        questionBehaviour: f.questionBehaviour as ExamSettingsInput['questionBehaviour'],
        gradingMethod: f.gradingMethod as ExamSettingsInput['gradingMethod'],
        startAtText: `${effStartDate.trim()} ${effStartTime.trim()}`.trim(),
        endAtText: `${effEndDate.trim()} ${effEndTime.trim()}`.trim(),
        durationMinutes: durationNum,
        graceSeconds: graceNum,
        attemptsAllowed: attemptsNum,
        passScore: passScoreNum,
        shuffleQuestions: f.shuffleQuestions,
        shuffleOptions: f.shuffleOptions,
        questionsPerPage: 1,
        allowBackwardNav: f.allowBackwardNav,
        allowReviewBeforeSubmit: f.allowReviewBeforeSubmit,
        lockdownLevel: f.lockdownLevel as LockdownLevel,
        webcamRequired: f.webcamRequired,
        webcamIntervalSeconds: Math.min(600, Math.max(30, Math.round(webcamIntervalNum))),
        resultPolicy: f.resultPolicy as ExamSettingsInput['resultPolicy'],
        reviewPolicy: f.reviewPolicy,
        gradeComponent: f.gradeComponent,
        gradeSyncMode: f.gradeSyncMode as ExamSettingsInput['gradeSyncMode'],
        requireEduApproval: f.requireEduApproval,
        reviewMatrix: matrix,
        levelCuts: levels,
      },
    };
  };

  // وضعیت تغییرات ذخیره‌نشدهٔ فرم تنظیمات — برای هشدار پیش از انتشار
  const currentInputResult = buildSettingsInput();
  const currentInputKey = 'input' in currentInputResult ? JSON.stringify(currentInputResult.input) : null;
  const [savedBaseline, setSavedBaseline] = useState<string | null>(currentInputKey);
  const settingsDirty = (currentInputKey !== null && currentInputKey !== savedBaseline)
    || (editable && Object.keys(scoreEdits).length > 0);

  const validateClientSettings = (input: ExamSettingsInput): string | null => {
    const sMs = Date.parse(jalaliFieldToIso(effStartDate, effStartTime));
    const eMs = Date.parse(jalaliFieldToIso(effEndDate, effEndTime));
    if (Number.isFinite(sMs) && Number.isFinite(eMs)) {
      if (eMs <= sMs) return 'زمان پایان باید بعد از شروع باشد.';
      if (isFormalExam && eMs - sMs > maxDurationMinutes * 60_000) {
        return `فاصلهٔ شروع تا پایان آزمون رسمی نباید بیش از ${maxDurationMinutes} دقیقه باشد.`;
      }
    }
    if (isFormalExam && input.durationMinutes > maxDurationMinutes) {
      return `مدت آزمون رسمی نباید بیش از ${maxDurationMinutes} دقیقه باشد.`;
    }
    return null;
  };

  const saveSettingsAsync = async (): Promise<boolean> => {
    if (settingsSaving) return false;
    const built = buildSettingsInput();
    if ('error' in built) { setToast(built.error); return false; }
    const input = built.input;
    const clientError = validateClientSettings(input);
    if (clientError) { setToast(clientError); return false; }
    setSettingsSaving(true);
    try {
      const r = await saveExamSettingsAction(exam.id, input);
      if (!r.ok) { setToast(r.error); return false; }
      setSavedBaseline(JSON.stringify(input));
      setToast('تنظیمات ذخیره شد.');
      router.refresh();
      return true;
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'ذخیرهٔ تنظیمات ناموفق بود.');
      return false;
    } finally {
      setSettingsSaving(false);
    }
  };
  const saveSettings = () => { void saveSettingsAsync(); };

  const publishAsync = async (saveFirst: boolean) => {
    if (publishing) return;
    if (saveFirst) {
      const saved = await saveSettingsAsync();
      if (!saved) return;
    }
    const scoresSaved = await commitPendingScores();
    if (!scoresSaved) return;
    setPublishing(true);
    setPublishConfirmOpen(false);
    try {
      const r = await publishExamAction(exam.id);
      if (!r.ok) { setToast(r.error); return; }
      setToast(r.status === 'PENDING_APPROVAL' ? 'آزمون برای تأیید مدیر ارسال شد و پس از تأیید قابل مشاهده خواهد بود.' : 'آزمون منتشر شد.');
      router.refresh();
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'انتشار آزمون ناموفق بود.');
    } finally {
      setPublishing(false);
    }
  };

  const closeExamAsync = async () => {
    if (publishing) return;
    const ok = await askConfirm({
      title: 'بستن آزمون',
      body: 'بستن آزمون تمام تلاش‌های در جریان را با دلیل forced نهایی و تصحیح می‌کند و راه بازگشتی ندارد. آیا مطمئن هستید؟',
      confirmText: 'بستن آزمون',
      danger: true,
    });
    if (!ok) return;
    setPublishing(true);
    try {
      const r = await closeExamAction(exam.id);
      if (!r.ok) { setToast(r.error); return; }
      setToast(r.finalized > 0 ? `آزمون بسته شد؛ ${r.finalized} تلاش باز هم خودکار نهایی شد.` : 'آزمون بسته شد.');
      router.refresh();
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'بستن آزمون ناموفق بود.');
    } finally {
      setPublishing(false);
    }
  };

  const unpublishAsync = async () => {
    if (publishing) return;
    const ok = await askConfirm({
      title: 'لغو انتشار آزمون',
      body: 'لغو انتشار، تلاش‌های باز را نهایی و وضعیت آزمون را به پیش‌نویس برمی‌گرداند. ادامه می‌دهید؟',
      confirmText: 'لغو انتشار',
      danger: true,
    });
    if (!ok) return;
    setPublishing(true);
    try {
      const r = await unpublishExamAction(exam.id);
      if (!r.ok) { setToast(r.error); return; }
      setToast(r.finalized > 0 ? `انتشار لغو شد؛ ${r.finalized} تلاش باز هم خودکار نهایی شد.` : 'انتشار لغو شد.');
      router.refresh();
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'لغو انتشار ناموفق بود.');
    } finally {
      setPublishing(false);
    }
  };

  const handlePublishClick = () => {
    if (settingsDirty) setPublishConfirmOpen(true);
    else void publishAsync(false);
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
        accepted: newQ.numericAnswers.split(/[|,]/).map(s => Number(normalizeDigits(s.trim()))).filter(x => Number.isFinite(x)),
        tolerance: Math.max(0, Number(normalizeDigits(newQ.tolerance)) || 0),
      };
    }
    if (newQ.type === 'ESSAY') return { kind: 'MANUAL' };
    return null;
  };

  const createQuestion = () => {
    const score = Number(normalizeDigits(newQ.score));
    if (!Number.isFinite(score) || score < 0) { setToast('بارم باید عددی غیرمنفی باشد.'); return; }
    const payload: BankQuestionInput = {
      type: newQ.type as BankQuestionInput['type'],
      stem: newQ.stem,
      score,
      difficulty: 3, // پیش‌فرض تعیین‌شده تا سؤال در استخرهای با حداقل سختی ۱ وارد قرعه شود
      options: newQ.options.map(o => ({ body: o.body, isCorrect: o.correct })),
      answerKey: buildAnswerKey() as BankQuestionInput['answerKey'],
    };
    start(async () => {
      const r = await createExamQuestionAction(exam.id, payload);
      if (!r.ok) { setToast(r.error ?? 'ساخت سؤال ناموفق بود.'); return; }
      setCreateOpen(false);
      setToast('سؤال ساخته و به آزمون اضافه شد.');
      router.refresh();
    });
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
      fd.append('allSheets', importAllSheets ? '1' : '0');
      if (!importAllSheets && importSelectedSheet) fd.append('sheet', importSelectedSheet);
      const res = await fetch('/api/admin/question-bank/import', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setImportPreview({
          ok: false, error: data.error ?? 'واردسازی ناموفق بود.',
          rows: (data.rows ?? []).map((r: { line: number; sheet?: string; errors: string[]; stem?: string }) => ({
            line: r.line, sheet: r.sheet ?? '', ok: false, errors: r.errors ?? [], type: null, stem: r.stem ?? '',
          })),
          unresolved: data.unresolved ?? [],
        });
        return;
      }
      if (mode === 'preview') {
        setImportPreview({
          ok: true, total: data.total, okCount: data.okCount, errorCount: data.errorCount, sheetNames: data.sheetNames,
          rows: (data.rows ?? []).map((r: { line: number; sheet: string; ok: boolean; errors: string[]; type: string | null; stem: string }) => ({
            line: r.line, sheet: r.sheet, ok: r.ok, errors: r.errors ?? [], type: r.type ?? null, stem: r.stem ?? '',
          })),
          unresolved: [],
        });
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
        title: newSection.title, timeLimitMinutes: null,
      });
      if (!r.ok) { setToast(r.error); return; }
      setNewSection({ title: '' });
      setToast('بخش اضافه شد.');
      router.refresh();
    });
  };

  const addPool = () => {
    start(async () => {
      const r = await savePoolRuleAction(exam.id, {
        tagFilter: newPool.tagFilter || null,
        typeFilter: newPool.typeFilter || null,
        difficultyMin: newPool.difficultyMin ? Number(normalizeDigits(newPool.difficultyMin)) : null,
        difficultyMax: newPool.difficultyMax ? Number(normalizeDigits(newPool.difficultyMax)) : null,
        drawCount: Number(normalizeDigits(newPool.drawCount)),
        scoreEach: Number(normalizeDigits(newPool.scoreEach)),
        drawMode: newPool.drawMode as 'FIXED' | 'PER_STUDENT',
      });
      if (!r.ok) { setToast(r.error); return; }
      setNewPool({ tagFilter: '', typeFilter: '', difficultyMin: '', difficultyMax: '', drawCount: '5', scoreEach: '1', drawMode: 'PER_STUDENT' });
      setToast('قاعدهٔ انتخاب تصادفی اضافه شد.');
      router.refresh();
    });
  };

  const statusClass = exam.status === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-800'
    : exam.status === 'PENDING_APPROVAL' ? 'bg-sky-100 text-sky-800'
      : exam.status === 'RUNNING' ? 'bg-indigo-100 text-indigo-800'
        : exam.status === 'CLOSED' ? 'bg-slate-200 text-slate-700'
          : 'bg-amber-100 text-amber-800';

  // فهرست و انتخابگر بانک سؤالات — هم در بخش مجزای ویزارد و هم در پنجرهٔ «افزودن از بانک سؤالات»
  const renderBankPickerPanel = () => contentLocked ? (
    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      تا پایان زمان آزمون، مشاهده و انتخاب از بانک سؤالات برای مدیر/کارشناس قفل است (سیاست امنیتی).
    </div>
  ) : (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input value={pickerQ} onChange={e => setPickerQ(e.target.value)} placeholder="جستجو در بانک سؤالات…"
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
          <caption className="sr-only">سؤال‌های بانک سؤالات</caption>
          <thead className="sticky top-0 bg-slate-100 text-slate-600">
            <tr>
              <th scope="col" className="w-8 p-2"> </th>
              <th scope="col" className="p-2">صورت سؤال</th>
              <th scope="col" className="p-2">نوع</th>
              <th scope="col" className="p-2">برچسب</th>
              <th scope="col" className="p-2">بارم</th>
            </tr>
          </thead>
          <tbody>
            {pickedList.map(b => {
              const alreadyInExam = usedBankIds.has(b.id);
              return (
                <tr key={b.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="w-8 p-2">
                    <input type="checkbox" disabled={alreadyInExam || !editable} checked={alreadyInExam || picked.includes(b.id)}
                      onChange={e => setPicked(p => e.target.checked ? [...p, b.id] : p.filter(x => x !== b.id))} />
                  </td>
                  <td className="p-2">
                    {b.stem}
                    {alreadyInExam && <span className="mr-2 rounded bg-emerald-100 px-1.5 py-0.5 text-2xs font-bold text-emerald-800">در آزمون</span>}
                  </td>
                  <td className="p-2 text-slate-500">{QUESTION_TYPE_LABELS[b.type] ?? b.type}</td>
                  <td className="p-2 text-slate-500">{b.topicTags ?? ''}</td>
                  <td className="p-2 text-slate-500">{b.defaultScore}</td>
                </tr>
              );
            })}
            {pickedList.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-400">سؤالی پیدا نشد.</td></tr>}
          </tbody>
        </table>
      </div>
      {editable && (
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={addPicked} disabled={busy || picked.length === 0}
            className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
            افزودن به آزمون {picked.length > 0 ? `(${picked.length})` : ''}
          </button>
        </div>
      )}
    </>
  );

  // هشدار عدم تطابق مجموع بارم با نمرهٔ کل (با پرش مستقیم به مرحلهٔ سؤال‌ها برای اصلاح بارم)
  const totalMismatchAlert = (withJump: boolean) => (
    <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs text-rose-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          مجموع بارم سؤال‌ها (<b>{expectedTotal}</b>) با نمرهٔ کل (<b>{targetTotalScore}</b>) برابر نیست.
          {' '}برو و بارم سؤال‌ها را در ستون «بارم» اصلاح کن تا جمع آن‌ها {targetTotalScore} شود.
          {' '}تا رفع این اختلاف، آزمون منتشر نمی‌شود.
        </span>
        {withJump && (
          <button type="button" onClick={() => goStep(SEQ.questions)}
            className="min-h-[40px] rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800">
            برو به سؤال‌ها و اصلاح بارم
          </button>
        )}
      </div>
    </div>
  );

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
            <button onClick={saveSettings} disabled={busy || settingsSaving || publishing}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">
              {settingsSaving ? 'در حال ذخیره…' : settingsDirty ? 'ذخیرهٔ تنظیمات (تغییر یافته)' : 'ذخیرهٔ تنظیمات'}
            </button>
          )}
          {exam.status === 'DRAFT' && (
            <button onClick={handlePublishClick} disabled={busy || settingsSaving || publishing}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
              {publishing ? 'در حال انتشار…' : 'انتشار آزمون'}
            </button>
          )}
          {exam.status === 'PENDING_APPROVAL' && canApprove && (
            <button onClick={() => run(() => approveExamAction(exam.id), 'آزمون تأیید و منتشر شد.')} disabled={busy}
              className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
              تأیید و انتشار
            </button>
          )}
          {(exam.status === 'PUBLISHED' || exam.status === 'PENDING_APPROVAL') && (
            <button onClick={() => void unpublishAsync()} disabled={busy || publishing}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 disabled:opacity-50">
              لغو انتشار
            </button>
          )}
          {(exam.status === 'PUBLISHED' || exam.status === 'RUNNING') && (
            <button onClick={() => void closeExamAsync()} disabled={busy || publishing}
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
          {exam.status === 'PENDING_APPROVAL'
            ? 'این آزمون در انتظار تأیید است و برای حفظ یکپارچگی نسخه قابل ویرایش نیست؛ برای تغییر، ابتدا «لغو انتشار» را بزنید تا به پیش‌نویس برگردد.'
            : exam.status === 'CLOSED' || exam.status === 'ARCHIVED'
              ? 'این آزمون بسته شده و فقط برای مشاهده و تصحیح در دسترس است.'
              : 'این آزمون خارج از وضعیت پیش‌نویس است و قابل ویرایش نیست؛ برای تغییر، ابتدا «لغو انتشار» را بزنید.'}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="text-2xs text-slate-500">سؤال‌ها</div>
          <div className="text-xl font-black">{questions.length}</div>
        </div>
        <div className={`rounded-xl border p-3 ${totalMismatch ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
          <div className="text-2xs text-slate-500">نمرهٔ کل (از بارم)</div>
          <div className="text-xl font-black">
            {expectedTotal}
            {targetTotalScore > 0 && <span className="mr-1 text-xs font-bold text-slate-500">/ {targetTotalScore}</span>}
          </div>
          {totalMismatch && (
            <button type="button" onClick={() => goStep(SEQ.questions)} className="mt-1 text-2xs font-bold text-rose-700 hover:underline">
              برو و بارم سؤال‌ها را درست کن ←
            </button>
          )}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="text-2xs text-slate-500">قواعد انتخاب تصادفی</div>
          <div className="text-xl font-black">{pools.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="text-2xs text-slate-500">مدت</div>
          <div className="text-xl font-black">{f.durationMinutes}′</div>
        </div>
      </div>

      {/* ناوبری ویزارد — رفت‌وآمد آزاد؛ مرحله‌ها پشت‌سرهم قفل نیستند */}
      <div ref={wizardTopRef} className="scroll-mt-24">
        <ol className="flex flex-wrap items-center gap-1.5" aria-label="مراحل ساخت آزمون">
          {BUILDER_STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-1.5">
              <button type="button" onClick={() => goStep(i)}
                aria-current={step === i ? 'step' : undefined}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold ${
                  step === i
                    ? 'border-sky-700 bg-sky-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}>
                <span aria-hidden="true" className={`flex h-5 w-5 items-center justify-center rounded-full text-2xs ${
                  step === i ? 'bg-white text-sky-800' : 'bg-slate-200 text-slate-600'
                }`}>{i + 1}</span>
                {label}
                {i === SEQ.questions && questions.length > 0 && <span className={`text-2xs ${step === i ? 'text-sky-100' : 'text-slate-400'}`}>({questions.length})</span>}
              </button>
              {i < BUILDER_STEPS.length - 1 && <span aria-hidden="true" className="text-slate-300">‹</span>}
            </li>
          ))}
        </ol>
        <p className="mt-1.5 text-2xs text-slate-500">
          مرحلهٔ {step + 1} از {BUILDER_STEPS.length} — {BUILDER_STEPS[step]}.
          {' '}تغییراتِ «تنظیمات آزمون» با دکمهٔ «ذخیرهٔ تنظیمات» ثبت می‌شود؛ جابه‌جایی بین مرحله‌ها چیزی را حذف نمی‌کند.
        </p>
      </div>

      {/* تنظیمات — مرحلهٔ ۱ ویزارد */}
      {step === 0 && (
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="border-b border-slate-100 pb-2 font-black text-slate-900">تنظیمات آزمون</h2>
        <p className="mt-2 text-2xs leading-5 text-slate-500">
          انواع آزمون رسمی: <b>{formalTypes.map(t => EXAM_TYPE_LABELS[t] ?? t).join('، ') || '—'}</b>
          {' '}· زمان از برنامه‌ریزی: <b>{planningTypes.map(t => EXAM_TYPE_LABELS[t] ?? t).join('، ') || '—'}</b>
          {canApprove && (
            <Link prefetch={false} href="/admin/settings" className="mr-2 font-bold text-sky-700 hover:underline">
              تغییر در تنظیمات مدیر (آزمون آنلاین) ←
            </Link>
          )}
        </p>
          <div className="pt-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="block text-2xs font-bold text-slate-600 md:col-span-2">
            عنوان
            <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
          </label>
          <label className="block text-2xs font-bold text-slate-600 md:col-span-3">
            توضیحات / راهنمای صفحهٔ اول آزمون (اختیاری — جدای از هر سؤال؛ برای دانشجو پیش از شروع و در آغاز آزمون نمایش داده می‌شود)
            <textarea rows={2} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100"
              placeholder="مثلاً: این آزمون بسته است، در صورت بروز مشکل با استاد تماس بگیرید." />
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            نوع آزمون
            <select value={f.examType} onChange={e => changeExamType(e.target.value)} disabled={!editable || (formalTypes.includes(exam.examType) && !canApprove)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(EXAM_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {isFormalExam && <span className="mt-1 block text-2xs font-normal text-amber-700">آزمون رسمی: یک‌بار، هم‌زمان و پایان خودکار از مدت.</span>}
            {formalTypes.includes(exam.examType) && !canApprove && <span className="mt-1 block text-2xs font-normal text-slate-500">نوع آزمون رسمی فقط توسط مدیر قابل تغییر است.</span>}
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            شیوهٔ تحویل
            <select value={isFormalExam ? 'SCHEDULED' : f.deliveryMode} onChange={e => setF({ ...f, deliveryMode: e.target.value })} disabled={!editable || isFormalExam}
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
            <span className="mt-1 block text-2xs font-normal leading-4 text-slate-500">
              برچسب سازمان‌دهی است؛ ترتیب و قرعه واقعی را «ترتیب سؤال»، «به‌هم‌ریختن گزینه‌ها» و «قواعد انتخاب تصادفی» تعیین می‌کنند.
            </span>
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            رفتار سؤال
            <select value={f.questionBehaviour} onChange={e => setF({ ...f, questionBehaviour: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(BEHAVIOUR_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <div className="block text-2xs font-bold text-slate-600">
            شروع آزمون
            <JalaliDateTimeInput
              value={jalaliFieldToIso(effStartDate, effStartTime)}
              onChange={v => {
                const p = isoToJalaliField(v);
                setStartTouched(true);
                setEndTouched(false);
                setStartDate(p.date);
                setStartTime(p.time);
              }}
              disabled={!editable}
              showPicker={true}
              placeholder="1405/10/20 09:00"
              className="mt-1"
            />
            {usesPlanningPrefill && !startTouched
              ? <span className="mt-1 block text-2xs font-normal text-sky-700">از جدول برنامه‌ریزی پیش‌پر شد؛ قابل ویرایش است.</span>
              : planningTypes.includes(f.examType) && !planned
                ? <span className="mt-1 block text-2xs font-normal text-amber-700">در جدول برنامه‌ریزی برای این درس زمان ثبت نشده؛ دستی وارد کنید.</span>
                : null}
          </div>
          <div className="block text-2xs font-bold text-slate-600">
            پایان آزمون
            <JalaliDateTimeInput
              value={jalaliFieldToIso(effEndDate, effEndTime)}
              onChange={v => {
                const p = isoToJalaliField(v);
                setEndTouched(true);
                setEndDate(p.date);
                setEndTime(p.time);
              }}
              disabled={!editable}
              showPicker={true}
              placeholder="1405/10/20 11:00"
              className="mt-1"
            />
            <span className="mt-1 flex items-center gap-2 text-2xs font-normal text-slate-500">
              <span>خودکار: شروع + مدت زمان امتحان</span>
              {endTouched && editable && (
                <button type="button" onClick={() => setEndTouched(false)} className="font-bold text-sky-700 hover:underline">
                  اعمال خودکار
                </button>
              )}
            </span>
          </div>
          <label className="block text-2xs font-bold text-slate-600">
            مدت زمان امتحان (دقیقه)
            <input value={f.durationMinutes} onChange={e => { setEndTouched(false); setF({ ...f, durationMinutes: e.target.value }); }} disabled={!editable} inputMode="numeric"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
            {isFormalExam && <span className="mt-1 block text-2xs font-normal text-amber-700">برای آزمون رسمی حداکثر {maxDurationMinutes} دقیقه.</span>}
          </label>
          {canApprove && (
            <label className="block text-2xs font-bold text-slate-600" title="زمان اضافه برای قطعی اینترنت/ارسال پاسخ‌ها پس از پایان آزمون (به ثانیه). در این مدت سامانه ارسال را می‌پذیرد.">
              مهلت شبکه (ثانیه) <span className="font-normal text-slate-400">(فقط مدیر)</span>
              <input value={f.graceSeconds} title="مثلاً ۱۲۰ یعنی ۲ دقیقه بعد از پایان فرصت ارسال وجود دارد" onChange={e => setF({ ...f, graceSeconds: e.target.value })} disabled={!editable} inputMode="numeric"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
            </label>
          )}
          <label className="block text-2xs font-bold text-slate-600">
            تعداد تلاش
            <input value={isFormalExam ? '1' : f.attemptsAllowed} onChange={e => setF({ ...f, attemptsAllowed: e.target.value })} disabled={!editable || isFormalExam} inputMode="numeric"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
            {isFormalExam && <span className="mt-1 block text-2xs font-normal text-amber-700">برای آزمون‌های رسمی همیشه یک‌بار.</span>}
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            نمرهٔ قبولی (از ۲۰)
            <input value={f.passScore} onChange={e => setF({ ...f, passScore: e.target.value })} disabled={!editable} inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100" />
          </label>
          <div className="block text-2xs font-bold text-slate-600">
            نمایش سؤال‌ها
            <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-normal text-slate-600">
              هر صفحه یک سؤال (ثابت)
            </div>
            <span className="mt-1 block text-2xs font-normal text-slate-500">دانشجو هر بار یک سؤال می‌بیند و با دکمه‌های «قبل/بعد» یا شمارهٔ سؤال‌ها جابه‌جا می‌شود.</span>
          </div>
          <label className="block text-2xs font-bold text-slate-600">
            نظارت
            <select value={f.lockdownLevel} onChange={e => setF({ ...f, lockdownLevel: e.target.value })} disabled={!editable || (isFormalExam && !canApprove)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(LOCKDOWN_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {isFormalExam && !canApprove && (
              <span className="mt-1 block text-2xs font-normal text-amber-700">نظارت آزمون رسمی فقط توسط مدیر قابل تغییر است.</span>
            )}
            {f.lockdownLevel === 'STRICT' && (
              <span className="mt-1 block text-2xs font-normal leading-4 text-amber-700">
                در حالت سخت، ناهم‌خوانی کلید/امضای SEB همیشه مسدود می‌شود؛ نبود هدرهای SEB (مرورگر عادی/موبایل) به‌طور پیش‌فرض فقط ثبت می‌شود.
                برای مسدودسازی کامل، «اجبار مرورگر امن (SEB)» را در تنظیمات سامانه فعال کنید.
              </span>
            )}
          </label>
          <label className="block text-2xs font-bold text-slate-600">
            سیاست نتیجه
            <select value={f.resultPolicy} onChange={e => setF({ ...f, resultPolicy: e.target.value })} disabled={!editable}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
              {Object.entries(RESULT_POLICY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {canApprove && (
            <>
              <label className="block text-2xs font-bold text-slate-600">
                جزء کارنامه <span className="font-normal text-slate-400">(فقط مدیر)</span>
                <select value={f.gradeComponent} onChange={e => setF({ ...f, gradeComponent: e.target.value })} disabled={!editable}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
                  {Object.entries(GRADE_COMPONENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="block text-2xs font-bold text-slate-600">
                هم‌گام‌سازی با کارنامه <span className="font-normal text-slate-400">(فقط مدیر)</span>
                <select value={f.gradeSyncMode} onChange={e => setF({ ...f, gradeSyncMode: e.target.value })}
                  disabled={!editable || f.gradeComponent === 'NONE'}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100">
                  {Object.entries(GRADE_SYNC_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <span className="mt-1 block text-2xs font-normal text-slate-500">
                  {f.gradeComponent === 'NONE'
                    ? 'ابتدا جزء کارنامه را انتخاب کنید.'
                    : f.gradeSyncMode === 'REPORT_ONLY'
                      ? 'نمرهٔ پیشنهادی فقط گزارش می‌شود و کارنامه تغییر نمی‌کند.'
                      : f.gradeSyncMode === 'MANUAL_APPLY'
                        ? 'پس از انتشار، مدیر با دکمهٔ «اعمال در کارنامه» نمره را در کارنامه ثبت می‌کند.'
                        : 'هنگام انتشار نتیجه، نمرهٔ آزمون مستقیماً در کارنامه ثبت و نمرهٔ نهایی بازمحاسبه می‌شود.'}
                </span>
              </label>
            </>
          )}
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
          {f.webcamRequired && (
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">فاصلهٔ عکس وب‌کم (ثانیه)</span>
              <input type="number" min={30} max={600} value={f.webcamIntervalSeconds} disabled={!editable}
                onChange={e => setF({ ...f, webcamIntervalSeconds: e.target.value })}
                className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:bg-slate-100" />
            </label>
          )}
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.requireEduApproval} disabled={!editable} onChange={e => setF({ ...f, requireEduApproval: e.target.checked })} /> نیاز به تأیید آموزش</label>
        </div>

        {/* تعیین سطح — اختیاری؛ در کارنامه اثری ندارد */}
        <details className="group mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-black text-slate-800">تعیین سطح (اختیاری)</span>
              <p className="mt-0.5 text-2xs text-slate-500">
                نگاشت «حداقل درصد» به سطح (A1…C2). نتیجه در لحظهٔ نمره‌دهی قفل می‌شود و در کارنامه اثر ندارد.
              </p>
            </div>
            <span className="text-xs text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true">▼</span>
          </summary>
          <div className="mt-3">
          <div className="flex flex-wrap items-center justify-end gap-2">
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
        </details>
          </div>
      </section>
      )}

      {/* بخش‌ها — فقط وقتی ساختار «بخش‌دار» باشد */}
      {step === SEQ.sections && (
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-1 border-b border-slate-100 pb-2 font-black text-slate-900">بخش‌ها</h2>
        <p className="mb-3 text-2xs text-slate-500">بخش‌ها برای سازمان‌دهی سؤال‌ها هستند؛ در رانر همهٔ سؤال‌ها در یک فهرست پیوسته نمایش داده می‌شوند و هر بخش تایمر مستقل ندارد.</p>
        <div className="space-y-1.5">
          {sections.map(s => (
            <div key={s.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
              <span className="font-bold">{s.title}</span>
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
            <button onClick={addSection} disabled={busy} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold">+ بخش</button>
          </div>
        )}
      </section>
      )}

      {/* بانک سؤالات — مرحلهٔ مجزا، وصل به همان انتخابگر و فهرست سؤال‌های آزمون */}
      {step === SEQ.bank && (
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <div>
            <h2 className="font-black text-slate-900">بانک سؤالات</h2>
            <p className="mt-1 text-2xs text-slate-500">
              سؤال‌های مورد نظر را از بانک تیک بزنید و «افزودن به آزمون» را بزنید؛ سؤال‌های انتخاب‌شده به فهرست «سؤال‌ها» همین آزمون اضافه می‌شوند.
              سؤال‌هایی که قبلاً در آزمون هستند با برچسب «در آزمون» مشخص‌اند.
              {canApprove && <b className="text-amber-700"> (سیاست امنیتی: مدیریت و مشاهدهٔ بانک سؤالات فقط برای استاد است.)</b>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link prefetch={false} href="/admin/question-bank"
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
              صفحهٔ کامل بانک سؤالات ←
            </Link>
            {editable && !canApprove && (
              <button type="button" onClick={() => setCreateOpen(true)}
                className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
                + سؤال جدید
              </button>
            )}
            <button type="button" onClick={() => goStep(SEQ.questions)}
              className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white">
              سؤال‌های آزمون ({questions.length})
            </button>
          </div>
        </div>
        {renderBankPickerPanel()}
      </section>
      )}

      {/* سؤال‌ها */}
      {step === SEQ.questions && (
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        {contentLocked && (
          <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-2xs font-bold text-amber-900" dir="rtl">
            
            <span aria-hidden="true">🔒</span> محتوای سؤال‌ها تا پایان امتحان برای مدیر/کارشناس پنهان است (سیاست امنیتی).
            فراداده — تعداد، بارم، بخش و ترتیب — قابل مشاهده است؛ پس از سپری‌شدن زمان امتحان متن سؤال‌ها باز می‌شود.
          </div>
        )}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <h2 className="font-black text-slate-900">سؤال‌ها ({questions.length})</h2>
          {editable && !canApprove && (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setCreateOpen(true)} className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
                + سؤال جدید
              </button>
              <button onClick={() => setImportOpen(true)} className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800">
                
                <span aria-hidden="true">⬆</span> بارگذاری گروهی
              </button>
              <button onClick={() => setPickerOpen(true)} className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white">
                + افزودن از بانک سؤالات
              </button>
            </div>
          )}
        </div>
        {/* نمرهٔ کل در این بخش از مجموع بارم خوانده می‌شود (نه عدد جداگانه) */}
        <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
          totalMismatch ? 'border-rose-300 bg-rose-50 text-rose-900' : 'border-slate-200 bg-slate-50 text-slate-700'
        }`}>
          <span>
            نمرهٔ کل (از بارم): <b className="text-base">{expectedTotal}</b>
            {targetTotalScore > 0 && <> از <b>{targetTotalScore}</b></>}
            {poolScore > 0 && <span className="mr-2 text-2xs text-slate-500">(سؤال‌های ثابت: {fixedScore} + انتخاب تصادفی: {poolScore})</span>}
          </span>
          {targetTotalScore > 0 && (
            totalMismatch
              ? <span className="rounded bg-rose-100 px-2 py-0.5 text-2xs font-bold text-rose-800">نیاز به اصلاح بارم</span>
              : <span className="rounded bg-emerald-100 px-2 py-0.5 text-2xs font-bold text-emerald-800">مطابق نمرهٔ کل</span>
          )}
        </div>
        {totalMismatch && <div className="mb-3">{totalMismatchAlert(false)}</div>}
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
                    <input value={scoreEdits[q.id] ?? String(q.score)} disabled={!editable} inputMode="decimal"
                      onChange={e => setScoreEdits(s => ({ ...s, [q.id]: e.target.value }))}
                      onBlur={() => {
                        const raw = scoreEdits[q.id];
                        if (raw == null) return;
                        const v = Number(normalizeDigits(raw));
                        if (!Number.isFinite(v) || v < 0) {
                          setToast('بارم باید عددی غیرمنفی باشد.');
                          setScoreEdits(s => { const next = { ...s }; delete next[q.id]; return next; });
                          return;
                        }
                        if (v !== q.score) { void commitPendingScores(); }
                        else setScoreEdits(s => { const next = { ...s }; delete next[q.id]; return next; });
                      }}
                      className="w-16 rounded border border-slate-300 px-1.5 py-1 text-2xs disabled:bg-slate-100" />
                  </td>
                  <td className="p-2 text-2xs text-slate-500">
                    {q.poolGroupId ? 'تصادفی' : q.hasSnapshot ? 'تصویر لحظه‌ای' : 'بانک'}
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
      )}

      {/* انتخاب تصادفی سؤال از بانک — فقط وقتی ساختار «بخش‌دار» باشد */}
      {step === SEQ.sections && (
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-1 border-b border-slate-100 pb-2 font-black text-slate-900">انتخاب تصادفی سؤال از بانک</h2>
        <p className="mb-3 text-2xs leading-5 text-slate-500">
          به‌جای انتخاب تک‌تک سؤال، می‌توانید با برچسب/نوع/سختی مشخص کنید چند سؤال از بانک به‌صورت تصادفی وارد آزمون شود.
          «هر دانشجو جداگانه» یعنی هنگام شروع آزمون برای هر دانشجو مجموعهٔ متفاوتی کشیده می‌شود؛
          «ثابت» یعنی یک مجموعه یک‌بار هنگام انتشار ساخته می‌شود و همهٔ دانشجویان همان را می‌بینند.
        </p>
        <p className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-2xs leading-5 text-sky-900">
          منبع استخر تصادفی، بانک سؤالِ مالک آزمون است
          {bankOwnerName ? <> (<b>{bankOwnerName}</b>)</> : null}
          : سازندهٔ آزمون اگر استادِ همین درس باشد، وگرنه استاد اصلی درس.
          بانک هر استاد خصوصی است و استخر از بانک همکاران کشیده نمی‌شود؛ سؤال ثابت را هم هر استاد فقط از بانک خودش اضافه می‌کند.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <caption className="sr-only">قواعد انتخاب تصادفی سؤال از بانک</caption>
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
                  <th scope="row" className="p-2 text-right font-normal">{p.tagFilter || '—'}</th>
                  <td className="p-2 text-2xs">{p.typeFilter || 'همه'}</td>
                  <td className="p-2 text-2xs">{p.difficultyMin ?? '—'} تا {p.difficultyMax ?? '—'}</td>
                  <td className="p-2 font-bold">{p.drawCount}</td>
                  <td className="p-2">{p.scoreEach}</td>
                  <td className="p-2 text-2xs">{p.drawMode === 'FIXED' ? 'ثابت (یکسان برای همه)' : 'هر دانشجو جداگانه'}</td>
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
                <option value="PER_STUDENT">جداگانه برای هر دانشجو</option>
                <option value="FIXED">ثابت (یکسان برای همه)</option>
              </select>
              <button onClick={addPool} disabled={busy} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold">+</button>
            </div>
          </div>
        )}
      </section>
      )}

      {/* مرحلهٔ بازبینی: خلاصهٔ آزمون + ماتریس بازخورد */}
      {step === SEQ.review && (
      <>
      <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="خلاصهٔ بازبینی آزمون">
        <h2 className="mb-3 border-b border-slate-100 pb-2 font-black text-slate-900">بازبینی پیش از انتشار</h2>
        <ul className="grid grid-cols-1 gap-2 text-xs text-slate-700 sm:grid-cols-2">
          <li className="rounded-lg bg-slate-50 px-3 py-2">وضعیت آزمون: <b>{STATUS_LABELS[exam.status] ?? exam.status}</b></li>
          <li className="rounded-lg bg-slate-50 px-3 py-2">سؤال‌ها: <b>{questions.length}</b> سؤال · مجموع بارم: <b>{expectedTotal}</b>{targetTotalScore > 0 ? ` / ${targetTotalScore}` : ''}</li>
          <li className="rounded-lg bg-slate-50 px-3 py-2">بخش‌ها: <b>{sections.length}</b> · قواعد انتخاب تصادفی: <b>{pools.length}</b></li>
          <li className="rounded-lg bg-slate-50 px-3 py-2">مدت آزمون: <b>{f.durationMinutes} دقیقه</b> · تلاش مجاز: <b>{f.attemptsAllowed}</b></li>
        </ul>
        {totalMismatch && <div className="mt-3">{totalMismatchAlert(true)}</div>}
        <p className="mt-2 text-2xs leading-5 text-slate-500">
          اگر چیزی ناقص است، از نوار مراحل بالای صفحه به همان مرحله برگردید.
          انتشار/تأیید آزمون با دکمه‌های بالای صفحه انجام می‌شود و تنظیماتِ ویرایش‌شده پیش از آن باید با «ذخیرهٔ تنظیمات» ثبت شوند.
          {questions.length === 0 && pools.length === 0 && <span className="font-bold text-amber-700"> هنوز هیچ سؤالی به آزمون اضافه نشده است.</span>}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => goStep(0)} className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">بازبینی تنظیمات</button>
          <button type="button" onClick={() => goStep(SEQ.questions)} className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">بازبینی سؤال‌ها</button>
        </div>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-2 border-b border-slate-100 pb-2 font-black text-slate-900">ماتریس بازخورد</h2>
          <p className="mb-2 text-2xs text-slate-500">در هر مرحله، چه چیزی به دانشجو نشان داده شود. پیش‌فرض: پیش از بسته‌شدن فقط پاسخ خود و بازخورد؛ پس از بسته‌شدن همهٔ قلم‌ها.</p>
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
                  <th scope="row" className="p-2 font-bold text-right">{REVIEW_ITEM_LABELS[item]}</th>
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
      </>
      )}

      {/* پانوشت ویزارد */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => goStep(step - 1)} disabled={step === 0}
          className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 disabled:opacity-40">
          مرحلهٔ قبل
        </button>
        <span className="flex flex-wrap items-center gap-2 text-2xs font-bold text-slate-500">
          مرحلهٔ {step + 1} از {BUILDER_STEPS.length}
          {step === 0 && editable && (
            <button type="button" onClick={saveSettings} disabled={busy}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">
              ذخیرهٔ تنظیمات
            </button>
          )}
        </span>
        <button type="button" onClick={() => goStep(step + 1)} disabled={step === BUILDER_STEPS.length - 1}
          className="inline-flex min-h-[44px] items-center rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-40">
          مرحلهٔ بعد
        </button>
      </div>

      {/* ساخت سؤال جدید همانجا */}
      {createOpen && (
        <Modal open onClose={() => setCreateOpen(false)} title="سؤال جدید (همانجا)" size="lg" dismissable={false}>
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
                    <span className="w-6 text-2xs font-bold text-slate-500">{optionLabelByIndexFa(i)}</span>
                    <input value={o.body} onChange={e => setNewQ(q => ({
                      ...q, options: q.options.map((x, j) => j === i ? { ...x, body: e.target.value } : x),
                    }))} placeholder={`متن گزینه ${optionLabelByIndexFa(i)}`} className="flex-1 rounded-lg border border-slate-300 px-2 py-1 text-xs" />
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
            {newQ.type === 'ESSAY' && (
              <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2 text-2xs text-slate-600">
                سؤال تشریحی پاسخ خودکار ندارد و به صف تصحیح دستی می‌رود.
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setCreateOpen(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold">انصراف</button>
              <button onClick={createQuestion} disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
                ساخت و افزودن
              </button>
            </div>
        </Modal>
      )}

      {/* بارگذاری یکجای سؤال */}
      {importOpen && (
        <Modal open onClose={() => setImportOpen(false)} title="بارگذاری گروهی سؤال" size="lg" dismissable={false}>
            <p className="text-2xs leading-5 text-slate-600">
              فایل اکسل/CSV را با همان قالب بانک سؤال بارگذاری کنید (هر نوع سؤال یک شیت جدا، شامل تشریحی) یا XML مودل را مستقیم بدهید تا خودکار تبدیل شود. سؤالها به درسِ همین آزمون تعلق میگیرند،
              بهصورت پیشنویس در بانک ذخیره و مستقیم به آزمون هم اضافه میشوند.
              <a href="/api/admin/question-bank/template" className="mr-1 font-bold text-sky-700 underline">دانلود قالب</a>
            </p>
            <button type="button" onClick={() => { setImportOpen(false); setStudioOpen(true); }}
              className="mt-2 rounded-lg bg-emerald-700 px-3 py-1.5 text-2xs font-bold text-white hover:bg-emerald-800">
              ✏️ یا مستقیم در «موتور طرح سؤال» سؤال بسازید
            </button>
            <input type="file" accept=".xlsx,.xlsm,.csv,.txt,.xml"
              onChange={e => { setImportFile(e.target.files?.[0] ?? null); setImportPreview(null); }}
              className="mt-3 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2 text-2xs">
              <label className="flex items-center gap-2 font-bold text-slate-700">
                <input type="checkbox" checked={importAllSheets}
                  onChange={e => { setImportAllSheets(e.target.checked); setImportPreview(null); }}
                  className="h-3.5 w-3.5 accent-sky-700" />
                بررسی خودکار همهٔ شیت‌ها (همهٔ سؤال‌ها)
              </label>
              {!importAllSheets && (
                <label className="flex items-center gap-2 font-bold text-slate-600">
                  فقط شیت/نوع:
                  <select value={importSelectedSheet}
                    onChange={e => { setImportSelectedSheet(e.target.value); setImportPreview(null); }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs">
                    <option value="">شیت نخست (پیش‌فرض)</option>
                    {(importPreview?.sheetNames ?? []).map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div className="mt-3 flex gap-2">
              <button onClick={() => doBulkImport('preview')} disabled={importBusy || !importFile}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold disabled:opacity-50">پیشنمایش</button>
              <button onClick={() => doBulkImport('commit')} disabled={importBusy || !importFile}
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">ثبت و افزودن به آزمون</button>
            </div>
            {importPreview && (
              <div className="mt-3 space-y-2">
                <div className={`rounded-lg p-2 text-xs ${importPreview.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
                  {importPreview.ok
                    ? importPreview.inserted != null
                      ? `ثبت شد: ${importPreview.inserted} سؤالِ نو · ${importPreview.addedToExam ?? 0} سؤال به آزمون اضافه شد.`
                      : `پیشنمایش: ${importPreview.total} سطر · سالم ${importPreview.okCount} · خطادار ${importPreview.errorCount}`
                    : importPreview.error}
                </div>
                {((importPreview.rows ?? []).length > 0 || (importPreview.unresolved ?? []).length > 0) && (
                  <div className="max-h-56 overflow-auto rounded-lg border border-slate-200">
                    <table className="w-full text-right text-2xs">
                      <caption className="sr-only">جزئیات سطرهای واردسازی</caption>
                      <thead className="sticky top-0 bg-slate-100 text-slate-600">
                        <tr>
                          <th scope="col" className="p-1.5">سطر</th>
                          <th scope="col" className="p-1.5">وضعیت</th>
                          <th scope="col" className="p-1.5">صورت سؤال</th>
                          <th scope="col" className="p-1.5">مشکل</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(importPreview.rows ?? []).map(r => (
                          <tr key={`${r.sheet}:${r.line}`} className="border-b border-slate-100">
                            <td className="p-1.5 text-slate-500">{r.sheet}:{r.line}</td>
                            <td className={`p-1.5 font-bold ${r.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{r.ok ? 'سالم' : 'خطا'}</td>
                            <td className="max-w-[240px] truncate p-1.5">{r.stem}</td>
                            <td className="p-1.5 text-rose-700">{r.errors.join(' · ')}</td>
                          </tr>
                        ))}
                        {(importPreview.unresolved ?? []).map((u, i) => (
                          <tr key={`unresolved-${u.line}-${i}`} className="border-b border-slate-100 bg-rose-50">
                            <td className="p-1.5 text-slate-500">سطر {u.line}</td>
                            <td className="p-1.5 font-bold text-rose-700">ارجاع ناشناخته</td>
                            <td className="p-1.5">—</td>
                            <td className="p-1.5 text-rose-700">{u.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
        </Modal>
      )}

      {/* هشدار تغییرات ذخیره‌نشده پیش از انتشار */}
      {publishConfirmOpen && (
        <Modal open onClose={() => setPublishConfirmOpen(false)} title="تغییرات ذخیره‌نشدهٔ تنظیمات" size="sm" dismissable={!publishing}>
          <p className="text-xs leading-6 text-slate-700">
            تغییراتی در فرم «تنظیمات آزمون» داده‌اید که هنوز در دیتابیس ثبت نشده است. انتشار آزمون بر اساس مقادیر <b>ذخیره‌شده در دیتابیس</b> انجام می‌شود.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            <button type="button" disabled={publishing || settingsSaving} onClick={() => void publishAsync(true)}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
              {publishing || settingsSaving ? 'در حال انجام…' : 'ابتدا ذخیرهٔ تنظیمات و سپس انتشار'}
            </button>
            <button type="button" disabled={publishing || settingsSaving} onClick={() => void publishAsync(false)}
              className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900 disabled:opacity-50">
              انتشارِ نسخهٔ قبلاً ذخیره‌شده (بدون اعمال تغییرات فرم)
            </button>
            <button type="button" disabled={publishing} onClick={() => setPublishConfirmOpen(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700">
              انصراف و بازگشت به فرم
            </button>
          </div>
        </Modal>
      )}

      {/* انتخاب سؤال */}
      {pickerOpen && (
        <Modal open onClose={() => setPickerOpen(false)} title="افزودن سؤال از بانک سؤالات" size="lg" dismissable={false}>
            {renderBankPickerPanel()}
            <div className="mt-2 flex justify-end">
              <button onClick={() => setPickerOpen(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold">انصراف</button>
            </div>
        </Modal>
      )}

      {/* پیش‌نمایش */}
      {previewOpen && (
        <Modal open onClose={() => setPreviewOpen(false)} title="پیش‌نمایش دانشجو" size="lg">
            <div className="max-h-[70vh] space-y-3 overflow-auto">
              {questions.map((q, i) => (
                <div key={q.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="mb-1 text-2xs text-slate-500">سؤال {i + 1} · {QUESTION_TYPE_LABELS[q.type] ?? q.type} · {q.score} نمره</div>
                  <div className="text-sm font-medium">{q.stem}</div>
                  {q.options.length > 0 && (
                    <ul className="mt-2 space-y-1 text-xs">
                      {q.options.map((o, oi) => (
                        <li key={oi} className="flex gap-2"><span className="text-slate-400">{optionLabelByIndexFa(oi)})</span>{o.body}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              {questions.length === 0 && <p className="text-center text-slate-400">سؤالی برای نمایش نیست.</p>}
              {pools.length > 0 && (
                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-2xs text-sky-900">
                  {pools.length} قاعدهٔ انتخاب تصادفی تعریف شده؛ سؤال‌ها هنگام شروع تلاش/انتشار از بانک کشیده می‌شوند.
                </div>
              )}
            </div>
        </Modal>
      )}
      {studioOpen && (
        <QuestionAuthoringStudio
          courses={courses ?? []}
          examId={exam.id}
          initialInstructions={f.description}
          onSaveInstructions={async (text) => saveExamInstructionsAction(exam.id, text)}
          onClose={() => setStudioOpen(false)}
          onImported={() => router.refresh()}
        />
      )}
    </div>
  );
}
