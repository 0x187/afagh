'use client';

/**
 * موتور طرح سؤال درون بخشی واردسازی انبوه — الهام‌گرفته از ابزار مستقل مودل،
 * اما بومی آفاق: ساخت تک‌به‌تک یا چسباندن متن انبوه، فهرست زندهٔ قابل ویرایش،
 * و ثبت مستقیم در بانک سؤال از همان مسیر امن واردسازی (بدون تبدیل دستی فایل).
 */
import { useMemo, useState } from 'react';
import {
  AUTHORING_TYPES as TYPES, DELIMITERS, TYPE_BY_VALUE, emptyDraft, parseBulkLine,
  validateDraft, buildDraftsXlsx, type Delimiter, type Draft,
} from '@/lib/online-exam-authoring';
import { MAX_AUTHORING_OPTIONS, optionLabelByIndexFa, formatAnswerKeyFa, parseAnswerKeyToCanonical } from '@/lib/option-labels';
import type { QuestionType } from '@/lib/online-exam-types';
import { examFileUrl } from '@/lib/exam-file-url';

const inputCls = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900';
const labelCls = 'block text-2xs font-bold text-slate-600';

interface PreviewState {
  ok: boolean;
  error?: string;
  total?: number;
  okCount?: number;
  errorCount?: number;
  inserted?: number;
  addedToExam?: number;
  skipped?: number;
  rows?: { line: number; sheet?: string; ok: boolean; errors: string[]; stem: string }[];
}

interface Props {
  courses: { id: number; title: string; code: string; groupCode?: string | null }[];
  examId?: number;
  initialInstructions?: string;
  onSaveInstructions?: (text: string) => Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
  onImported: () => void;
}

export default function QuestionAuthoringStudio({
  courses, examId, initialInstructions = '', onSaveInstructions, onClose, onImported,
}: Props) {
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [form, setForm] = useState<Draft>(emptyDraft());
  const [optionCount, setOptionCount] = useState(4);
  const [editing, setEditing] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [bulkText, setBulkText] = useState('');
  const [delimiter, setDelimiter] = useState<Delimiter>('auto');
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [hasInstructions, setHasInstructions] = useState(Boolean(initialInstructions.trim()));
  const [instructions, setInstructions] = useState(initialInstructions);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [mediaError, setMediaError] = useState('');

  const stats = useMemo(() => {
    const byType = new Map<string, number>();
    for (const d of drafts) byType.set(d.type, (byType.get(d.type) ?? 0) + 1);
    return { total: drafts.length, byType };
  }, [drafts]);

  const setField = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setForm(f => ({ ...f, [key]: value }));

  const changeOptionCount = (n: number) => {
    setOptionCount(n);
    setForm(f => ({
      ...f,
      options: Array.from({ length: n }, (_, i) => f.options[i] ?? ''),
      // کلیدهای خارج از تعداد گزینه‌های جدید حذف شوند (ورودی فارسی یا لاتین پذیرفته می‌شود)
      correct: formatAnswerKeyFa(parseAnswerKeyToCanonical(f.correct).split(',')
        .filter(k => 'ABCDEFG'.indexOf(k) >= 0 && 'ABCDEFG'.indexOf(k) < n).join(',')),
    }));
  };

  const changeType = (type: QuestionType) => {
    setForm(f => ({ ...emptyDraft(type), score: f.score, negativeScore: f.negativeScore, difficulty: f.difficulty, tags: f.tags, explanation: f.explanation, course: f.course, courseGroup: f.courseGroup, status: f.status, media: f.media }));
    setOptionCount(4);
    setFormErrors([]);
  };

  const mediaKeys = form.media.split(',').map(k => k.trim()).filter(Boolean);

  const uploadMedia = async (file: File | undefined) => {
    if (!file) return;
    setUploadingMedia(true);
    setMediaError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/question-bank/media', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.key) {
        setMediaError(data.error ?? 'بارگذاری تصویر ناموفق بود.');
        return;
      }
      setForm(f => ({ ...f, media: [...f.media.split(',').map(k => k.trim()).filter(Boolean), String(data.key)].join(',') }));
    } catch {
      setMediaError('بارگذاری تصویر ناموفق بود.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const removeMedia = (key: string) =>
    setForm(f => ({ ...f, media: f.media.split(',').map(k => k.trim()).filter(k => k && k !== key).join(',') }));

  const addSingle = () => {
    const errors = validateDraft(form);
    if (errors.length) { setFormErrors(errors); return; }
    const ready: Draft = (form.type === 'MCQ_SINGLE' || form.type === 'MCQ_MULTI')
      ? { ...form, options: form.options.slice(0, optionCount) }
      : form;
    if (editing) setDrafts(ds => ds.map(d => d.id === editing ? { ...ready, id: editing } : d));
    else setDrafts(ds => [...ds, ready]);
    setForm(emptyDraft(form.type));
    setEditing(null);
    setFormErrors([]);
    setPreview(null);
    setToast(editing ? 'سؤال به‌روزرسانی شد.' : 'سؤال به فهرست اضافه شد.');
  };

  const addBulk = () => {
    const lines = bulkText.split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) { setBulkErrors(['متنی وارد نشده است.']); return; }
    const added: Draft[] = [];
    const errors: string[] = [];
    lines.forEach((line, i) => {
      const d = parseBulkLine(line, form.type, delimiter, form);
      const errs = validateDraft(d);
      if (errs.length) errors.push(`خط ${i + 1}: ${errs.join('؛ ')}`);
      else added.push(d);
    });
    setBulkErrors(errors);
    if (added.length) {
      setDrafts(ds => [...ds, ...added]);
      setBulkText('');
      setPreview(null);
      setToast(`${added.length} سؤال به فهرست اضافه شد.`);
    }
  };

  const saveInstructions = async () => {
    if (!onSaveInstructions) return { ok: true };
    const r = await onSaveInstructions(hasInstructions ? instructions : '');
    setToast(r.ok ? 'توضیحات صفحهٔ اول آزمون ذخیره شد.' : (r.error ?? 'ذخیرهٔ توضیحات ناموفق بود.'));
    return r;
  };

  const submit = async (modeReq: 'preview' | 'commit') => {
    if (!drafts.length) { setToast('ابتدا حداقل یک سؤال بسازید.'); return; }
    if (modeReq === 'commit' && onSaveInstructions && (hasInstructions ? instructions.trim() : '') !== initialInstructions.trim()) {
      const r = await saveInstructions();
      if (!r.ok) return;
    }
    setBusy(true);
    try {
      const xlsx = buildDraftsXlsx(drafts);
      const fd = new FormData();
      fd.append('file', new File([xlsx as unknown as BlobPart], 'authored-questions.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }));
      fd.append('mode', modeReq);
      fd.append('allSheets', '1');
      if (examId) fd.append('examId', String(examId));
      // کد درس از ستون «کد درس» داخل اکسل خوانده می‌شود؛ ارسال کد به‌جای id در courseId نادرست است
      fd.append('status', form.status);
      const res = await fetch('/api/admin/question-bank/import', { method: 'POST', body: fd });
      const data = await res.json();
      setPreview(data as PreviewState);
      if (res.ok && data.ok && modeReq === 'commit') {
        onImported();
        onClose();
      }
    } catch (e) {
      setPreview({ ok: false, error: e instanceof Error ? e.message : 'خطا در ارسال.' });
    } finally {
      setBusy(false);
    }
  };

  const downloadDrafts = () => {
    const xlsx = buildDraftsXlsx(drafts);
    const url = URL.createObjectURL(new Blob([xlsx as unknown as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'authored-questions.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const startEdit = (d: Draft) => {
    setForm({ ...d, options: [...d.options] });
    setOptionCount(d.type === 'MCQ_SINGLE' || d.type === 'MCQ_MULTI'
      ? Math.min(MAX_AUTHORING_OPTIONS, Math.max(2, d.options.filter(x => x.trim()).length || 4))
      : 4);
    setEditing(d.id);
    setMode('single');
    setFormErrors([]);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/50 p-3" dir="rtl">
      <div className="my-5 w-full max-w-5xl rounded-2xl bg-white p-4 shadow-2xl">
        <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
          <div>
            <h2 className="font-black text-slate-900">موتور طرح سؤال (انبوه و تک‌به‌تک)</h2>
            <p className="text-2xs text-slate-500">ساخت سؤال بدون اکسل · پیش‌نمایش زنده · ثبت مستقیم در بانک سؤال آفاق</p>
          </div>
          <button onClick={onClose} className="text-xl text-slate-400" aria-label="بستن">×</button>
        </div>

        {toast && (
          <div className="mb-2 rounded-lg bg-emerald-50 px-3 py-1.5 text-2xs font-bold text-emerald-800">{toast}</div>
        )}

        {/* حالت ورود + انتخاب نوع */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-2xs font-bold">
            <button type="button" onClick={() => setMode('single')}
              className={`rounded-md px-3 py-1 ${mode === 'single' ? 'bg-sky-700 text-white' : 'text-slate-600'}`}>✏️ تک‌به‌تک</button>
            <button type="button" onClick={() => setMode('bulk')}
              className={`rounded-md px-3 py-1 ${mode === 'bulk' ? 'bg-sky-700 text-white' : 'text-slate-600'}`}>📊 متن انبوه</button>
          </div>
          <label className="flex items-center gap-2 text-2xs font-bold text-slate-700">
            نوع سؤال:
            <select value={form.type} onChange={e => changeType(e.target.value as QuestionType)}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs">
              {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          {mode === 'bulk' && (
            <label className="flex items-center gap-2 text-2xs font-bold text-slate-600">
              جداکننده:
              <select value={delimiter} onChange={e => setDelimiter(e.target.value as Delimiter)}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs">
                {DELIMITERS.map(d => <option key={d.label} value={d.value}>{d.label}</option>)}
              </select>
            </label>
          )}
          <span className="mr-auto text-2xs font-bold text-slate-500">
            در فهرست: <b className="text-sky-700">{stats.total}</b> سؤال
          </span>
        </div>

        {/* فرم تک‌به‌تک */}
        {mode === 'single' && (
          <div className="mt-3 rounded-xl border border-slate-200 p-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className={`${labelCls} md:col-span-2`}>
                صورت سؤال
                <textarea rows={2} value={form.stem} onChange={e => setField('stem', e.target.value)}
                  className={inputCls} placeholder="متن سؤال را بنویسید… (از $فرمول$ و **پررنگ** هم می‌توانید استفاده کنید)" />
              </label>
              <div className="md:col-span-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-2xs font-bold text-sky-800">
                    {uploadingMedia ? 'در حال بارگذاری…' : '＋ افزودن تصویر به سؤال'}
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={uploadingMedia}
                      onChange={e => { void uploadMedia(e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                  <span className="text-2xs text-slate-500">JPG/PNG/WebP · حداکثر ۲ مگابایت · حداکثر ۸ تصویر</span>
                </div>
                {mediaError && <p className="mt-1 text-2xs font-bold text-rose-700">{mediaError}</p>}
                {mediaKeys.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {mediaKeys.map(key => (
                      <div key={key} className="relative rounded-lg border border-slate-200 bg-slate-50 p-1">
                        <img src={examFileUrl(key)} alt="تصویر سؤال" className="h-16 w-16 rounded object-contain" />
                        <button type="button" onClick={() => removeMedia(key)} aria-label="حذف تصویر"
                          className="absolute -top-2 -left-2 rounded-full bg-rose-600 px-1.5 text-2xs font-bold text-white">×</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {(form.type === 'MCQ_SINGLE' || form.type === 'MCQ_MULTI') && (
                <>
                  <div className="md:col-span-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={labelCls}>تعداد گزینه‌ها</span>
                      <select value={optionCount} onChange={e => changeOptionCount(Number(e.target.value))}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-800"
                        aria-label="تعداد گزینه‌ها">
                        {Array.from({ length: MAX_AUTHORING_OPTIONS - 1 }, (_, i) => i + 2)
                          .map(n => <option key={n} value={n}>{n} گزینه</option>)}
                      </select>
                      <span className="text-2xs text-slate-500">(پیش‌فرض: ۴ گزینه)</span>
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                      {form.options.slice(0, optionCount).map((o, i) => (
                        <label key={i} className="text-2xs font-bold text-slate-500">
                          گزینه {optionLabelByIndexFa(i)}
                          <input value={o} onChange={e => {
                            const next = Array.from({ length: optionCount }, (_, k) => form.options[k] ?? '');
                            next[i] = e.target.value;
                            setField('options', next);
                          }} className={inputCls} />
                        </label>
                      ))}
                    </div>
                  </div>
                  <label className={labelCls}>
                    پاسخ صحیح {form.type === 'MCQ_MULTI' ? '(چند کلید با ,)' : `(الف تا ${optionLabelByIndexFa(optionCount - 1)})`}
                    <input value={formatAnswerKeyFa(form.correct)} onChange={e => setField('correct', e.target.value)}
                      className={inputCls} placeholder={form.type === 'MCQ_MULTI' ? 'الف,ب' : 'الف'} />
                  </label>
                </>
              )}
              {form.type === 'TRUE_FALSE' && (
                <label className={labelCls}>
                  پاسخ صحیح
                  <select value={form.correct} onChange={e => setField('correct', e.target.value)} className={inputCls}>
                    <option value="">انتخاب کنید…</option>
                    <option value="درست">درست</option>
                    <option value="غلط">غلط</option>
                  </select>
                </label>
              )}
              {(form.type === 'SHORT_ANSWER' || form.type === 'NUMERICAL') && (
                <label className={labelCls}>
                  پاسخ پذیرفته‌شده {form.type === 'SHORT_ANSWER' ? '(چند پاسخ با |)' : '(چند عدد با |)'}
                  <input value={form.answer} onChange={e => setField('answer', e.target.value)} className={inputCls} />
                </label>
              )}
              {form.type === 'NUMERICAL' && (
                <label className={labelCls}>
                  تلورانس
                  <input value={form.tolerance} onChange={e => setField('tolerance', e.target.value)} className={inputCls} placeholder="0" />
                </label>
              )}
              {form.type === 'MATCHING' && (
                <label className={`${labelCls} md:col-span-2`}>
                  جفت‌ها (چپ=راست؛ جفت‌ها با ; جدا شوند)
                  <input value={form.pairs} onChange={e => setField('pairs', e.target.value)}
                    className={inputCls} placeholder="ایران=تهران;فرانسه=پاریس" />
                </label>
              )}
              {form.type === 'ORDERING' && (
                <label className={`${labelCls} md:col-span-2`}>
                  ترتیب صحیح (با | جدا کنید)
                  <input value={form.order} onChange={e => setField('order', e.target.value)}
                    className={inputCls} placeholder="ورود|دریافت سؤالات|پاسخ‌دهی" />
                </label>
              )}
              {form.type === 'ESSAY' && (
                <p className="rounded-lg bg-sky-50 p-2 text-2xs text-sky-900 md:col-span-2">
                  سؤال تشریحی تصحیح دستی دارد؛ نیازی به کلید پاسخ نیست. می‌توانید روبیک تصحیح را در «توضیح» بنویسید.
                </p>
              )}
              <label className={labelCls}>بارم<input type="number" min="0" value={form.score}
                onChange={e => setField('score', Number(e.target.value))} className={inputCls} /></label>
              <label className={labelCls}>نمره منفی<input type="number" min="0" step="0.5" value={form.negativeScore}
                onChange={e => setField('negativeScore', Number(e.target.value))} className={inputCls} /></label>
              <label className={labelCls}>سختی (۱–۵)
                <select value={form.difficulty ?? ''} onChange={e => setField('difficulty', e.target.value ? Number(e.target.value) : null)} className={inputCls}>
                  <option value="">تعیین نشده</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className={labelCls}>برچسب‌ها<input value={form.tags} onChange={e => setField('tags', e.target.value)}
                className={inputCls} placeholder="جغرافیا, فصل ۱" /></label>
              <label className={labelCls}>توضیح / پاسخ تشریحی<textarea rows={2} value={form.explanation}
                onChange={e => setField('explanation', e.target.value)} className={inputCls} /></label>
              <label className={labelCls}>کد درس (قابل تایپ، با پیشنهاد)
                <input list="afagh-course-codes" value={form.course} onChange={e => setField('course', e.target.value)}
                  className={inputCls} placeholder="مثلاً ۱۲۰۳۴" />
                <datalist id="afagh-course-codes">
                  {courses.map(c => (
                    <option key={c.id} value={c.code}>
                      {c.title}{c.groupCode ? ` — گروه ${c.groupCode}` : ''}
                    </option>
                  ))}
                </datalist>
              </label>
              <label className={labelCls}>کد گروه آموزشی (برای تفکیک هم‌کدها)
                <input value={form.courseGroup} onChange={e => setField('courseGroup', e.target.value)}
                  className={inputCls} placeholder="مثلاً ۱۲ یا کد گروه آموزشی" />
              </label>
            </div>
            {formErrors.length > 0 && (
              <div className="mt-2 rounded-lg border border-rose-300 bg-rose-50 p-2 text-2xs text-rose-800">
                {formErrors.map((e, i) => <div key={i}>• {e}</div>)}
              </div>
            )}
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={addSingle}
                className="rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-800">
                {editing ? 'ذخیرهٔ تغییرات' : '+ افزودن به فهرست'}
              </button>
              {editing && <button type="button" onClick={() => { setEditing(null); setForm(emptyDraft(form.type)); }}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-600">انصراف از ویرایش</button>}
            </div>
          </div>
        )}

        {/* ورود انبوه از متن */}
        {mode === 'bulk' && (
          <div className="mt-3 rounded-xl border border-slate-200 p-3">
            <div className="mb-2 rounded-lg border border-sky-200 bg-sky-50 p-2 text-2xs text-sky-900">
              قالب هر خط برای «{TYPE_BY_VALUE.get(form.type)?.label}» (جداکنندهٔ خودکار: Tab، ویرگول، سمی‌کولن، لوله، «::» یا چند فاصله):
              <code className="mr-1 font-mono font-bold">{TYPE_BY_VALUE.get(form.type)?.hint}</code>
            </div>
            <textarea rows={7} value={bulkText} onChange={e => setBulkText(e.target.value)}
              className={`${inputCls} font-mono text-2xs`}
              placeholder="یک سؤال در هر خط، ستون‌ها با جداکنندهٔ انتخاب‌شده…" />
            {bulkErrors.length > 0 && (
              <div className="mt-2 max-h-28 overflow-auto rounded-lg border border-rose-300 bg-rose-50 p-2 text-2xs text-rose-800">
                {bulkErrors.map((e, i) => <div key={i}>• {e}</div>)}
              </div>
            )}
            <button type="button" onClick={addBulk}
              className="mt-2 rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-800">
              + افزودن خط‌های سالم به فهرست
            </button>
          </div>
        )}

        {/* فهرست زنده */}
        <div className="mt-3 rounded-xl border border-slate-200">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3 py-2 text-2xs font-bold text-slate-700">
            <span>فهرست سؤال‌ها ({stats.total})</span>
            <span className="text-slate-500">{[...stats.byType].map(([t, n]) => `${TYPE_BY_VALUE.get(t as QuestionType)?.label ?? t}: ${n}`).join(' · ') || 'هنوز سؤالی اضافه نشده'}</span>
          </div>
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-right text-2xs">
              <caption className="sr-only">فهرست سؤال‌های طرح‌شده</caption>
              <thead className="sticky top-0 bg-slate-100 text-slate-600">
                <tr>
                  <th scope="col" className="p-2">#</th>
                  <th scope="col" className="p-2">نوع</th>
                  <th scope="col" className="p-2">صورت سؤال</th>
                  <th scope="col" className="p-2">بارم</th>
                  <th scope="col" className="p-2">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((d, i) => (
                  <tr key={d.id} className="border-b border-slate-100">
                    <th scope="row" className="p-2 font-normal text-slate-500">{i + 1}</th>
                    <td className="p-2">{TYPE_BY_VALUE.get(d.type)?.label ?? d.type}</td>
                    <td className="max-w-md truncate p-2">{d.stem}</td>
                    <td className="p-2">{d.score}</td>
                    <td className="p-2 whitespace-nowrap">
                      <button type="button" onClick={() => startEdit(d)} className="ml-2 font-bold text-sky-700 hover:underline">ویرایش</button>
                      <button type="button" onClick={() => setDrafts(ds => ds.filter(x => x.id !== d.id))} className="font-bold text-rose-700 hover:underline">حذف</button>
                    </td>
                  </tr>
                ))}
                {!drafts.length && <tr><td colSpan={5} className="p-4 text-center text-slate-400">از فرم بالا یا متن انبوه سؤال اضافه کنید.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        {examId && (
          <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <input type="checkbox" checked={hasInstructions}
                onChange={e => setHasInstructions(e.target.checked)}
                className="h-3.5 w-3.5 accent-sky-700" />
              آیا توضیحی برای صفحهٔ اول آزمون دارید؟ (جدای از سؤال‌ها؛ پیش از شروع و در آغاز آزمون نمایش داده می‌شود)
            </label>
            {hasInstructions && (
              <div className="mt-2">
                <textarea rows={3} value={instructions} onChange={e => setInstructions(e.target.value)}
                  className={inputCls} placeholder="راهنمای کلی آزمون، نحوهٔ پاسخ‌دهی، قوانین و …" />
                {onSaveInstructions && (
                  <button type="button" onClick={saveInstructions} disabled={busy}
                    className="mt-2 rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-2xs font-bold text-sky-800 disabled:opacity-50">
                    ذخیرهٔ توضیح آزمون
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {preview && (
          <div className={`mt-3 rounded-xl border p-2.5 text-2xs ${preview.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-rose-300 bg-rose-50 text-rose-900'}`}>
            {preview.ok
              ? preview.inserted != null
                ? `ثبت شد: ${preview.inserted} سؤالِ نو · ${preview.addedToExam ?? 0} به آزمون اضافه شد · ${preview.skipped ?? 0} تکراری رد شد.`
                : `پیش‌نمایش سرور: ${preview.total} سطر · سالم ${preview.okCount} · خطادار ${preview.errorCount}`
              : preview.error}
            {(preview.rows ?? []).filter(r => !r.ok).slice(0, 8).map((r, i) => (
              <div key={i}>• {r.sheet ? `${r.sheet}:${r.line}` : `سطر ${r.line}`}: {r.errors.join('؛ ')}</div>
            ))}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <button type="button" disabled={busy || !drafts.length} onClick={() => submit('preview')}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50">
            {busy ? 'در حال بررسی…' : 'پیش‌نمایش سرور'}
          </button>
          <button type="button" disabled={busy || !drafts.length} onClick={() => submit('commit')}
            className="rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50">
            ثبت مستقیم در بانک سؤال
          </button>
          <button type="button" disabled={!drafts.length} onClick={downloadDrafts}
            className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 disabled:opacity-50">
            دانلود اکسل پرشده
          </button>
          <button type="button" onClick={onClose} className="mr-auto text-xs font-bold text-slate-500">بستن</button>
        </div>
      </div>
    </div>
  );
}
