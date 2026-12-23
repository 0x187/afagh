'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { QuestionType } from '@/lib/online-exam-types';
import { askConfirm } from '@/lib/ui-feedback';
import {
  deleteQuestionAction, saveQuestionAction, setQuestionStatusAction,
  type BankQuestionInput,
} from './actions';

type OptionProp = { label: string; body: string; isCorrect: boolean; matchKey: string | null };
type ItemProp = {
  id: number;
  type: string;
  stem: string;
  courseId: number | null;
  score: number;
  negativeScore: number;
  difficulty: number | null;
  topicTags: string | null;
  explanation: string | null;
  status: string;
  usageCount: number;
  updatedAt: string | null;
  answerKey: unknown;
  options: OptionProp[];
};
type CourseProp = { id: number; code: string; title: string };

type LooseKey = {
  kind?: string;
  correctLabels?: string[];
  accepted?: (string | number)[];
  tolerance?: number;
  pairs?: Record<string, string>;
  order?: string[];
} | null;

type Draft = {
  id?: number;
  type: QuestionType;
  stem: string;
  courseId: string;
  score: string;
  negativeScore: string;
  difficulty: string;
  topicTags: string;
  explanation: string;
  status: 'DRAFT' | 'APPROVED';
  options: { body: string; isCorrect: boolean; matchKey: string }[];
  tf: 'TRUE' | 'FALSE';
  shortAnswers: string;
  numericAnswers: string;
  tolerance: string;
};

const TYPE_LABELS: Record<string, string> = {
  MCQ_SINGLE: 'چندگزینه‌ای تک‌پاسخ',
  MCQ_MULTI: 'چندگزینه‌ای چندپاسخ',
  TRUE_FALSE: 'درست / غلط',
  SHORT_ANSWER: 'پاسخ کوتاه',
  NUMERICAL: 'عددی',
  MATCHING: 'جورکردن',
  ORDERING: 'مرتب‌سازی',
  ESSAY: 'تشریحی',
  DESCRIPTION: 'توضیح (بدون پاسخ)',
};

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'پیش‌نویس',
  APPROVED: 'تأییدشده',
  RETIRED: 'بازنشسته',
};

const TYPES = Object.keys(TYPE_LABELS) as QuestionType[];

const n = (s: string) => s.toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');

const emptyDraft = (): Draft => ({
  type: 'MCQ_SINGLE',
  stem: '',
  courseId: '',
  score: '1',
  negativeScore: '0',
  difficulty: '3',
  topicTags: '',
  explanation: '',
  status: 'DRAFT',
  options: [
    { body: '', isCorrect: false, matchKey: '' },
    { body: '', isCorrect: false, matchKey: '' },
  ],
  tf: 'TRUE',
  shortAnswers: '',
  numericAnswers: '',
  tolerance: '0',
});

function draftFrom(item: ItemProp): Draft {
  const k = item.answerKey as LooseKey;
  return {
    id: item.id,
    type: item.type as QuestionType,
    stem: item.stem,
    courseId: item.courseId ? String(item.courseId) : '',
    score: String(item.score),
    negativeScore: String(item.negativeScore),
    difficulty: item.difficulty ? String(item.difficulty) : '',
    topicTags: item.topicTags ?? '',
    explanation: item.explanation ?? '',
    status: item.status === 'APPROVED' ? 'APPROVED' : 'DRAFT',
    options: item.options.length
      ? item.options.map(o => ({ body: o.body, isCorrect: o.isCorrect, matchKey: o.matchKey ?? '' }))
      : [{ body: '', isCorrect: false, matchKey: '' }, { body: '', isCorrect: false, matchKey: '' }],
    tf: k?.kind === 'CHOICE' && (k.correctLabels ?? []).includes('TRUE') ? 'TRUE' : 'FALSE',
    shortAnswers: k?.kind === 'TEXT' ? (k.accepted ?? []).join('|') : '',
    numericAnswers: k?.kind === 'NUMERIC' ? (k.accepted ?? []).join('|') : '',
    tolerance: k?.kind === 'NUMERIC' ? String(k.tolerance ?? 0) : '0',
  };
}

function buildAnswerKey(d: Draft) {
  if (d.type === 'TRUE_FALSE') return { kind: 'CHOICE' as const, correctLabels: [d.tf] };
  if (d.type === 'SHORT_ANSWER' || d.type === 'RANDOM_MATCHING') {
    return { kind: 'TEXT' as const, accepted: d.shortAnswers.split('|').map(s => s.trim()).filter(Boolean) };
  }
  if (d.type === 'NUMERICAL') {
    return {
      kind: 'NUMERIC' as const,
      accepted: d.numericAnswers.split(/[|,]/).map(s => Number(s.trim())).filter(x => Number.isFinite(x)),
      tolerance: Math.max(0, Number(d.tolerance) || 0),
    };
  }
  if (d.type === 'ESSAY') return { kind: 'MANUAL' as const };
  return null;
}

type PreviewRow = { line: number; ok: boolean; errors: string[]; type: string | null; stem: string; options: string[] };
type Preview = { ok: boolean; error?: string; total?: number; okCount?: number; errorCount?: number; rows?: PreviewRow[]; sheet?: string };

export default function QuestionBankClient({ items, courses }: { items: ItemProp[]; courses: CourseProp[] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [toast, setToast] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [draft, setDraft] = useState<Draft | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [importCourse, setImportCourse] = useState('');
  const [importStatus, setImportStatus] = useState<'DRAFT' | 'APPROVED'>('DRAFT');
  const [importBusy, setImportBusy] = useState(false);

  const courseTitle = (id: number | null) => (id ? courses.find(c => c.id === id)?.title ?? `#${id}` : 'عمومی');

  const shown = useMemo(() => {
    const needle = n(q.trim());
    return items.filter(it => {
      if (typeFilter && it.type !== typeFilter) return false;
      if (courseFilter === 'general') { if (it.courseId != null) return false; }
      else if (courseFilter && String(it.courseId ?? '') !== courseFilter) return false;
      if (statusFilter && it.status !== statusFilter) return false;
      if (!needle) return true;
      return n(`${it.stem} ${it.topicTags ?? ''} ${courseTitle(it.courseId)}`).includes(needle);
    });
  }, [items, q, typeFilter, courseFilter, statusFilter]);

  const stats = useMemo(() => ({
    total: items.length,
    approved: items.filter(i => i.status === 'APPROVED').length,
    draft: items.filter(i => i.status === 'DRAFT').length,
    retired: items.filter(i => i.status === 'RETIRED').length,
  }), [items]);

  const save = () => {
    if (!draft) return;
    start(async () => {
      const payload: BankQuestionInput = {
        id: draft.id,
        type: draft.type,
        stem: draft.stem,
        courseId: draft.courseId ? Number(draft.courseId) : null,
        score: Number(draft.score),
        negativeScore: Number(draft.negativeScore),
        difficulty: draft.difficulty ? Number(draft.difficulty) : null,
        topicTags: draft.topicTags,
        explanation: draft.explanation,
        status: draft.status,
        options: draft.options
          .filter(o => o.body.trim() !== '')
          .map(o => ({ body: o.body, isCorrect: o.isCorrect, matchKey: o.matchKey || null })),
        answerKey: buildAnswerKey(draft) as BankQuestionInput['answerKey'],
      };
      const r = await saveQuestionAction(payload);
      if (!r.ok) { setToast(r.error); return; }
      setDraft(null);
      setToast('سؤال ذخیره شد.');
      router.refresh();
    });
  };

  const setStatus = (id: number, status: 'DRAFT' | 'APPROVED' | 'RETIRED') => {
    start(async () => {
      const r = await setQuestionStatusAction(id, status);
      if (!r.ok) { setToast(r.error); return; }
      setToast('وضعیت سؤال تغییر کرد.');
      router.refresh();
    });
  };

  const remove = async (id: number) => {
    const ok = await askConfirm({
      title: 'حذف سؤال',
      body: 'اگر در آزمونی استفاده شده باشد، فقط بازنشسته میشود.',
      confirmText: 'حذف',
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const r = await deleteQuestionAction(id);
      if (!r.ok) { setToast(r.error); return; }
      setToast('سؤال حذف شد.');
      router.refresh();
    });
  };

  const doImport = async (mode: 'preview' | 'commit') => {
    if (!file) { setToast('اول فایل اکسل یا CSV را انتخاب کنید.'); return; }
    setImportBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('mode', mode);
      if (importCourse) fd.append('courseId', importCourse);
      fd.append('status', importStatus);
      const res = await fetch('/api/admin/question-bank/import', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setPreview({ ok: false, error: data.error ?? 'واردسازی ناموفق بود.', rows: data.rows ?? [] });
        return;
      }
      if (mode === 'preview') {
        setPreview(data as Preview);
      } else {
        setImportOpen(false);
        setFile(null);
        setPreview(null);
        setToast(`${data.inserted} سؤال ثبت شد${data.skipped ? ` · ${data.skipped} تکراری رد شد` : ''}.`);
        router.refresh();
      }
    } catch {
      setPreview({ ok: false, error: 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' });
    } finally {
      setImportBusy(false);
    }
  };

  const updateOption = (i: number, patch: Partial<Draft['options'][number]>) => {
    setDraft(d => d ? { ...d, options: d.options.map((o, idx) => idx === i ? { ...o, ...patch } : o) } : d);
  };
  const addOption = () => {
    setDraft(d => d && d.options.length < 8 ? { ...d, options: [...d.options, { body: '', isCorrect: false, matchKey: '' }] } : d);
  };
  const removeOption = (i: number) => {
    setDraft(d => d && d.options.length > 2 ? { ...d, options: d.options.filter((_, idx) => idx !== i) } : d);
  };
  const moveOption = (i: number, dir: -1 | 1) => {
    setDraft(d => {
      if (!d) return d;
      const j = i + dir;
      if (j < 0 || j >= d.options.length) return d;
      const arr = [...d.options];
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
      return { ...d, options: arr };
    });
  };

  const showChoice = draft && (draft.type === 'MCQ_SINGLE' || draft.type === 'MCQ_MULTI');
  const showMatch = draft?.type === 'MATCHING';
  const showOrder = draft?.type === 'ORDERING';

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">بانک سؤال آزمون آنلاین</h1>
          <p className="text-xs text-slate-500">ساخت، تأیید و واردسازی انبوه سؤال — Excel یا CSV</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href="/api/admin/question-bank/template"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
            دانلود قالب اکسل
          </a>
          <button onClick={() => { setImportOpen(true); setPreview(null); }}
            className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100">
            واردسازی انبوه
          </button>
          <button onClick={() => setDraft(emptyDraft())}
            className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white hover:bg-sky-800">
            + سؤال جدید
          </button>
        </div>
      </div>

      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>{toast}</span>
          <button onClick={() => setToast(null)} className="font-bold">×</button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          ['کل سؤال‌ها', stats.total, 'bg-white'],
          ['تأییدشده', stats.approved, 'bg-emerald-50 border-emerald-200'],
          ['پیش‌نویس', stats.draft, 'bg-amber-50 border-amber-200'],
          ['بازنشسته', stats.retired, 'bg-slate-100'],
        ].map(([label, value, cls]) => (
          <div key={String(label)} className={`rounded-xl border border-slate-200 p-3 ${cls}`}>
            <div className="text-2xs text-slate-500">{label}</div>
            <div className="text-xl font-black text-slate-900">{String(value)}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="جستجو: متن سؤال، برچسب، درس…"
          className="w-64 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
        <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
          <option value="">همهٔ انواع</option>
          {TYPES.map(t => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
        </select>
        <select value={courseFilter} onChange={e => setCourseFilter(e.target.value)}
          className="max-w-56 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
          <option value="">همهٔ درس‌ها</option>
          <option value="general">عمومی</option>
          {courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
          <option value="">همهٔ وضعیت‌ها</option>
          <option value="DRAFT">پیش‌نویس</option>
          <option value="APPROVED">تأییدشده</option>
          <option value="RETIRED">بازنشسته</option>
        </select>
        <span className="text-2xs text-slate-500">{shown.length} سؤال</span>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-right text-xs">
          <caption className="sr-only">بانک سؤال آزمون آنلاین</caption>
          <thead>
            <tr className="bg-slate-100 text-slate-600">
              <th scope="col" className="p-2.5">نوع</th>
              <th scope="col" className="p-2.5">صورت سؤال</th>
              <th scope="col" className="p-2.5">درس</th>
              <th scope="col" className="p-2.5">بارم</th>
              <th scope="col" className="p-2.5">سختی</th>
              <th scope="col" className="p-2.5">وضعیت</th>
              <th scope="col" className="p-2.5">استفاده</th>
              <th scope="col" className="p-2.5 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(it => (
              <tr key={it.id} className="border-b border-slate-100 align-top hover:bg-slate-50">
                <td className="p-2.5 whitespace-nowrap text-2xs text-slate-600">{TYPE_LABELS[it.type] ?? it.type}</td>
                <td className="max-w-md p-2.5">
                  <div className="line-clamp-2 font-medium text-slate-800">{it.stem}</div>
                  {it.topicTags && <div className="mt-1 text-2xs text-slate-400">{it.topicTags}</div>}
                </td>
                <td className="p-2.5 text-2xs text-slate-600">{courseTitle(it.courseId)}</td>
                <td className="p-2.5 font-bold text-slate-700">{it.score}</td>
                <td className="p-2.5 text-2xs text-slate-600">{it.difficulty ?? '—'}</td>
                <td className="p-2.5">
                  <span className={`rounded px-1.5 py-0.5 text-2xs font-bold ${
                    it.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800'
                      : it.status === 'RETIRED' ? 'bg-slate-200 text-slate-600'
                        : 'bg-amber-100 text-amber-800'
                  }`}>{STATUS_LABELS[it.status] ?? it.status}</span>
                </td>
                <td className="p-2.5 text-2xs text-slate-500">{it.usageCount}</td>
                <td className="p-2.5">
                  <div className="flex flex-wrap justify-center gap-2 text-2xs">
                    <button onClick={() => setDraft(draftFrom(it))} className="font-bold text-sky-700 hover:underline">ویرایش</button>
                    {it.status !== 'APPROVED' && (
                      <button onClick={() => setStatus(it.id, 'APPROVED')} className="font-bold text-emerald-700 hover:underline">تأیید</button>
                    )}
                    {it.status !== 'RETIRED' ? (
                      <button onClick={() => setStatus(it.id, 'RETIRED')} className="font-bold text-amber-700 hover:underline">بازنشسته</button>
                    ) : (
                      <button onClick={() => setStatus(it.id, 'DRAFT')} className="font-bold text-slate-700 hover:underline">بازگردانی</button>
                    )}
                    <button onClick={() => remove(it.id)} className="font-bold text-rose-700 hover:underline">حذف</button>
                  </div>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td colSpan={8} className="p-8 text-center text-slate-400">سؤالی یافت نشد.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ── ویرایشگر سؤال ── */}
      {draft && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3">
          <div className="my-6 w-full max-w-3xl rounded-2xl bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="font-black text-slate-900">{draft.id ? 'ویرایش سؤال' : 'سؤال جدید'}</h2>
              <button onClick={() => setDraft(null)} className="text-xl text-slate-400">×</button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="block text-2xs font-bold text-slate-600">
                نوع سؤال
                <select value={draft.type} onChange={e => setDraft({ ...draft, type: e.target.value as QuestionType })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                  {TYPES.map(t => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
                </select>
              </label>
              <label className="block text-2xs font-bold text-slate-600">
                درس
                <select value={draft.courseId} onChange={e => setDraft({ ...draft, courseId: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                  <option value="">عمومی</option>
                  {courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </label>
              <label className="block text-2xs font-bold text-slate-600">
                وضعیت
                <select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as 'DRAFT' | 'APPROVED' })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                  <option value="DRAFT">پیش‌نویس</option>
                  <option value="APPROVED">تأییدشده</option>
                </select>
              </label>
            </div>

            <label className="mt-3 block text-2xs font-bold text-slate-600">
              صورت سؤال
              <textarea value={draft.stem} onChange={e => setDraft({ ...draft, stem: e.target.value })}
                rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            </label>

            {showChoice && (
              <div className="mt-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-2xs font-bold text-slate-600">
                    گزینه‌ها {draft.type === 'MCQ_SINGLE' ? '(یک گزینهٔ درست)' : '(یک یا چند گزینهٔ درست)'}
                  </span>
                  <button onClick={addOption} className="text-2xs font-bold text-sky-700">+ گزینه</button>
                </div>
                <div className="space-y-1.5">
                  {draft.options.map((o, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        type={draft.type === 'MCQ_SINGLE' ? 'radio' : 'checkbox'}
                        name="correct-option"
                        checked={o.isCorrect}
                        onChange={() => setDraft({
                          ...draft,
                          options: draft.options.map((x, idx) => ({
                            ...x,
                            isCorrect: draft.type === 'MCQ_SINGLE' ? idx === i : (idx === i ? !x.isCorrect : x.isCorrect),
                          })),
                        })}
                      />
                      <span className="w-5 text-2xs text-slate-400">{String.fromCharCode(65 + i)}</span>
                      <input value={o.body} onChange={e => updateOption(i, { body: e.target.value })}
                        placeholder={`متن گزینه ${i + 1}`}
                        className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                      <button onClick={() => removeOption(i)} className="text-2xs text-rose-600">حذف</button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {draft.type === 'TRUE_FALSE' && (
              <label className="mt-3 block text-2xs font-bold text-slate-600">
                پاسخ درست
                <select value={draft.tf} onChange={e => setDraft({ ...draft, tf: e.target.value as 'TRUE' | 'FALSE' })}
                  className="mt-1 w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                  <option value="TRUE">درست</option>
                  <option value="FALSE">غلط</option>
                </select>
              </label>
            )}

            {(draft.type === 'SHORT_ANSWER' || draft.type === 'RANDOM_MATCHING') && (
              <label className="mt-3 block text-2xs font-bold text-slate-600">
                پاسخ‌های قابل قبول (با | جدا کنید؛ * = هر ادامه‌ای)
                <textarea value={draft.shortAnswers} onChange={e => setDraft({ ...draft, shortAnswers: e.target.value })}
                  rows={2} placeholder="متد*|روش تحقیق"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              </label>
            )}

            {draft.type === 'NUMERICAL' && (
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className="block text-2xs font-bold text-slate-600">
                  مقادیر درست (با | جدا کنید)
                  <input value={draft.numericAnswers} onChange={e => setDraft({ ...draft, numericAnswers: e.target.value })}
                    placeholder="3.14|3.1416"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                </label>
                <label className="block text-2xs font-bold text-slate-600">
                  تلورانس
                  <input value={draft.tolerance} onChange={e => setDraft({ ...draft, tolerance: e.target.value })}
                    inputMode="decimal"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                </label>
              </div>
            )}

            {showMatch && (
              <div className="mt-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-2xs font-bold text-slate-600">جفت‌ها (چپ <span aria-hidden="true">↔</span> راست)</span>
                  <button onClick={addOption} className="text-2xs font-bold text-sky-700">+ جفت</button>
                </div>
                <div className="space-y-1.5">
                  {draft.options.map((o, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input value={o.body} onChange={e => updateOption(i, { body: e.target.value })}
                        placeholder="مورد چپ" className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                      <span className="text-slate-400"><span aria-hidden="true">↔</span></span>
                      <input value={o.matchKey} onChange={e => updateOption(i, { matchKey: e.target.value })}
                        placeholder="مورد راست" className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                      <button onClick={() => removeOption(i)} className="text-2xs text-rose-600">حذف</button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {showOrder && (
              <div className="mt-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-2xs font-bold text-slate-600">موارد به ترتیب درست (از بالا به پایین)</span>
                  <button onClick={addOption} className="text-2xs font-bold text-sky-700">+ مورد</button>
                </div>
                <div className="space-y-1.5">
                  {draft.options.map((o, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-5 text-2xs text-slate-400">{i + 1}</span>
                      <input value={o.body} onChange={e => updateOption(i, { body: e.target.value })}
                        className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                      <button onClick={() => moveOption(i, -1)} className="text-2xs text-slate-600">↑</button>
                      <button onClick={() => moveOption(i, 1)} className="text-2xs text-slate-600">↓</button>
                      <button onClick={() => removeOption(i)} className="text-2xs text-rose-600">حذف</button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(draft.type === 'ESSAY' || draft.type === 'DESCRIPTION') && (
              <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2 text-2xs text-slate-600">
                {draft.type === 'ESSAY'
                  ? 'پاسخ تشریحی به صف تصحیح دستی می‌رود و هیچ‌وقت خودکار صفر نمی‌شود.'
                  : 'این نوع فقط متن راهنما/توضیح است و نمره ندارد.'}
              </p>
            )}

            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
              <label className="block text-2xs font-bold text-slate-600">
                بارم
                <input value={draft.score} onChange={e => setDraft({ ...draft, score: e.target.value })} inputMode="decimal"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              </label>
              <label className="block text-2xs font-bold text-slate-600">
                نمرهٔ منفی
                <input value={draft.negativeScore} onChange={e => setDraft({ ...draft, negativeScore: e.target.value })} inputMode="decimal"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              </label>
              <label className="block text-2xs font-bold text-slate-600">
                سختی (۱–۵)
                <select value={draft.difficulty} onChange={e => setDraft({ ...draft, difficulty: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                  <option value="">—</option>
                  {[1, 2, 3, 4, 5].map(x => <option key={x} value={x}>{x}</option>)}
                </select>
              </label>
              <label className="block text-2xs font-bold text-slate-600">
                برچسب‌ها
                <input value={draft.topicTags} onChange={e => setDraft({ ...draft, topicTags: e.target.value })}
                  placeholder="جغرافیا, پایه"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              </label>
            </div>

            <label className="mt-3 block text-2xs font-bold text-slate-600">
              توضیح / پاسخ تشریحی (اختیاری)
              <textarea value={draft.explanation} onChange={e => setDraft({ ...draft, explanation: e.target.value })}
                rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            </label>

            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setDraft(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">
                انصراف
              </button>
              <button onClick={save} disabled={busy}
                className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
                {busy ? 'در حال ذخیره…' : 'ذخیرهٔ سؤال'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── واردسازی انبوه ── */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3">
          <div className="my-6 w-full max-w-4xl rounded-2xl bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="font-black text-slate-900">واردسازی انبوه سؤال</h2>
              <button onClick={() => { setImportOpen(false); setPreview(null); }} className="text-xl text-slate-400">×</button>
            </div>

            <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-2xs text-sky-900">
              فایل اکسل (xlsx) یا CSV با ستون‌های قالب. حداکثر ۵۰۰ سؤال در هر فایل.
              <a href="/api/admin/question-bank/template" className="mx-1 font-bold underline">دانلود قالب</a>
              — پیش از ثبت، پیش‌نمایش خطای هر سطر را نشان می‌دهد.
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="block text-2xs font-bold text-slate-600 md:col-span-2">
                فایل
                <input type="file" accept=".xlsx,.xlsm,.csv,.txt"
                  onChange={e => { setFile(e.target.files?.[0] ?? null); setPreview(null); }}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
              </label>
              <label className="block text-2xs font-bold text-slate-600">
                درس پیش‌فرض (اختیاری)
                <select value={importCourse} onChange={e => setImportCourse(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                  <option value="">از ستون «کد درس»</option>
                  {courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </label>
            </div>

            <div className="mt-2 flex items-center gap-3">
              <label className="text-2xs font-bold text-slate-600">وضعیت پس از ثبت:</label>
              <select value={importStatus} onChange={e => setImportStatus(e.target.value as 'DRAFT' | 'APPROVED')}
                className="rounded-lg border border-slate-300 px-2 py-1 text-xs">
                <option value="DRAFT">پیش‌نویس</option>
                <option value="APPROVED">تأییدشده</option>
              </select>
              <button onClick={() => doImport('preview')} disabled={importBusy || !file}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50">
                {importBusy ? 'در حال بررسی…' : 'پیش‌نمایش'}
              </button>
              <button onClick={() => doImport('commit')} disabled={importBusy || !file}
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
                ثبت نهایی
              </button>
            </div>

            {preview && (
              <div className="mt-3">
                {preview.error && (
                  <div className="mb-2 rounded-lg border border-rose-300 bg-rose-50 p-2 text-xs text-rose-800">{preview.error}</div>
                )}
                {preview.ok && (
                  <div className="mb-2 text-xs text-slate-700">
                    شیت: <b>{preview.sheet}</b> · مجموع {preview.total} · سالم {preview.okCount} · خطادار {preview.errorCount}
                  </div>
                )}
                <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full text-right text-2xs">
                    <caption className="sr-only">پیش‌نمایش واردسازی انبوه سؤال</caption>
                    <thead className="sticky top-0 bg-slate-100 text-slate-600">
                      <tr>
                        <th scope="col" className="p-2">سطر</th>
                        <th scope="col" className="p-2">نوع</th>
                        <th scope="col" className="p-2">صورت سؤال</th>
                        <th scope="col" className="p-2">وضعیت</th>
                        <th scope="col" className="p-2">مشکلی پیش آمد</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(preview.rows ?? []).map(r => (
                        <tr key={r.line} className="border-b border-slate-100">
                          <td className="p-2">{r.line}</td>
                          <td className="p-2">{r.type ? TYPE_LABELS[r.type] ?? r.type : '—'}</td>
                          <td className="max-w-xs p-2">{r.stem}</td>
                          <td className="p-2">
                            <span className={r.ok ? 'font-bold text-emerald-700' : 'font-bold text-rose-700'}>
                              {r.ok ? 'سالم' : 'خطا'}
                            </span>
                          </td>
                          <td className="p-2 text-rose-700">{r.errors.join(' · ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
