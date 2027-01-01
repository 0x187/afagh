import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  BANK_STATUS_FA, QUESTION_TYPE_FA, createQuestionBank, deleteBankQuestion,
  deleteQuestionBank, importBankCommit, importBankPreview, listBank,
  saveBankQuestion, setBankStatus, updateQuestionBank,
  type BankQuestion, type BankQuestionInput, type ImportPreview, type QuestionBank,
} from '@/lib/online-exam-api';
import { questionMediaUrl, type QuestionMediaItem } from '@/lib/question-media-api';
import { QuestionMediaField } from './QuestionMediaField';

// ═══ بانک سؤال — port of admin/question-bank (CRUD + import) ═══

const selectCls = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const CREATABLE = ['MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'SHORT_ANSWER', 'NUMERICAL', 'MATCHING', 'ORDERING', 'ESSAY', 'DESCRIPTION'];

type FormState = {
  id: number | null; type: string; stem: string; courseId: string; bankId: string;
  score: string; negativeScore: string; difficulty: string; topicTags: string;
  explanation: string; status: string;
  options: { body: string; isCorrect: boolean; matchKey: string }[];
  accepted: string; tolerance: string;
  media: QuestionMediaItem[];
};

const emptyForm: FormState = {
  id: null, type: 'MCQ_SINGLE', stem: '', courseId: '', bankId: '', score: '1',
  negativeScore: '0', difficulty: '', topicTags: '', explanation: '', status: 'DRAFT',
  options: [
    { body: '', isCorrect: true, matchKey: '' },
    { body: '', isCorrect: false, matchKey: '' },
    { body: '', isCorrect: false, matchKey: '' },
    { body: '', isCorrect: false, matchKey: '' },
  ],
  accepted: '', tolerance: '0',
  media: [],
};

function formFromQuestion(q: BankQuestion): FormState {
  const key = (q.answerKey ?? {}) as { accepted?: unknown[]; tolerance?: number };
  return {
    id: q.id, type: q.type, stem: q.stem,
    courseId: q.courseId ? String(q.courseId) : '',
    bankId: q.bankId ? String(q.bankId) : '',
    score: String(q.defaultScore), negativeScore: String(q.negativeScore),
    difficulty: q.difficulty ? String(q.difficulty) : '',
    topicTags: q.topicTags ?? '', explanation: q.explanation ?? '', status: q.status,
    options: q.options.length
      ? q.options.map((o) => ({ body: o.body, isCorrect: o.isCorrect, matchKey: o.matchKey ?? '' }))
      : emptyForm.options,
    accepted: Array.isArray(key.accepted) ? key.accepted.join('|') : '',
    tolerance: key.tolerance != null ? String(key.tolerance) : '0',
    media: q.mediaJson ?? [],
  };
}

export function QuestionBankPage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [bankFilter, setBankFilter] = useState('');
  const [bankForm, setBankForm] = useState<{ id: number | null; name: string; courseId: string; description: string } | null>(null);
  const [importBankId, setImportBankId] = useState('');
  const [form, setForm] = useState<FormState>(emptyForm);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const q = useQuery({
    queryKey: ['question-bank', search, typeFilter, statusFilter, bankFilter],
    queryFn: () => listBank(search, typeFilter, statusFilter, null, bankFilter),
  });
  const questions = q.data?.questions ?? [];
  const courses = q.data?.courses ?? [];
  const banks = q.data?.banks ?? [];

  const refresh = () => void qc.invalidateQueries({ queryKey: ['question-bank'] });

  const doSave = async () => {
    setMsg(null);
    setBusy(true);
    try {
      const body: BankQuestionInput = {
        id: form.id, type: form.type, stem: form.stem,
        courseId: form.courseId ? Number(form.courseId) : null,
        bankId: form.bankId ? Number(form.bankId) : null,
        score: Number(form.score) || 0,
        negativeScore: Number(form.negativeScore) || 0,
        difficulty: form.difficulty ? Number(form.difficulty) : null,
        topicTags: form.topicTags || null,
        explanation: form.explanation || null,
        status: form.status,
        options: form.options
          .filter((o) => o.body.trim())
          .map((o) => ({ body: o.body, isCorrect: o.isCorrect, matchKey: o.matchKey || null })),
        answerKey: form.type === 'SHORT_ANSWER'
          ? { kind: 'TEXT', accepted: form.accepted.split('|').map((s) => s.trim()).filter(Boolean) }
          : form.type === 'NUMERICAL'
            ? {
                kind: 'NUMERIC',
                accepted: form.accepted.split('|').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n)),
                tolerance: Number(form.tolerance) || 0,
              }
            : null,
        mediaJson: form.media,
      };
      await saveBankQuestion(body);
      setForm(emptyForm);
      setMsg('سؤال ذخیره شد ✅');
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doImport = async (commit: boolean) => {
    const file = importFile ?? fileRef.current?.files?.[0];
    if (!file) {
      setMsg('فایل اکسل/CSV/XML مودل را انتخاب کنید.');
      return;
    }
    setMsg(null);
    setBusy(true);
    try {
      if (!commit) {
        const r = await importBankPreview(file);
        setPreview(r.preview);
        setImportFile(file);
      } else {
        const r = await importBankCommit(file, null, null, '', importBankId ? Number(importBankId) : null);
        setPreview(null);
        setImportFile(null);
        setMsg(`وارد شد: ${faDigits(r.inserted)} سؤال (تکراری در فایل: ${faDigits(r.duplicateInFile)}، در بانک: ${faDigits(r.duplicateInDb)})`);
        refresh();
      }
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doSaveBank = async () => {
    if (!bankForm) return;
    setMsg(null);
    setBusy(true);
    try {
      const body = {
        name: bankForm.name,
        courseId: bankForm.courseId ? Number(bankForm.courseId) : null,
        description: bankForm.description || null,
      };
      if (bankForm.id) await updateQuestionBank(bankForm.id, body);
      else await createQuestionBank(body);
      setBankForm(null);
      setMsg('بانک سؤال ذخیره شد ✅');
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doDeleteBank = async (b: QuestionBank) => {
    if (!window.confirm(`بانک «${b.name}» حذف شود؟ سؤال‌های داخل آن حذف نمی‌شوند و فقط بدون بانک می‌مانند.`)) return;
    setBusy(true);
    try {
      await deleteQuestionBank(b.id);
      if (bankFilter === String(b.id)) setBankFilter('');
      setMsg('بانک سؤال حذف شد.');
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onBankChange = (bankId: string) => {
    const b = banks.find((x) => String(x.id) === bankId);
    setForm({ ...form, bankId, courseId: b?.courseId ? String(b.courseId) : form.courseId });
  };

  const needsOptions = ['MCQ_SINGLE', 'MCQ_MULTI', 'MATCHING', 'ORDERING'].includes(form.type);
  const needsAccepted = ['SHORT_ANSWER', 'NUMERICAL'].includes(form.type);

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-emerald-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">🗂️ بانک سؤال</h1>
          <p className="mt-1 text-xs opacity-80">سؤال‌های آزمون‌های آنلاین — ساخت، ویرایش و واردسازی گروهی</p>
        </CardContent>
      </Card>

      {msg && <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">{msg}</p>}

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-black">بانک‌های سؤال</h2>
              <p className="text-[11px] text-muted-foreground">برای هر درس خاص یک یا چند بانک بسازید و سؤال‌ها را داخل آن نگه دارید.</p>
            </div>
            <Button variant="outline" size="sm" disabled={busy}
              onClick={() => setBankForm({ id: null, name: '', courseId: '', description: '' })}>
              + بانک جدید برای درس
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant={bankFilter === '' ? 'default' : 'outline'} size="sm" onClick={() => setBankFilter('')}>
              همهٔ سؤال‌ها
            </Button>
            <Button variant={bankFilter === 'none' ? 'default' : 'outline'} size="sm" onClick={() => setBankFilter('none')}>
              بدون بانک
            </Button>
            {banks.map((b) => (
              <Button key={b.id} variant={bankFilter === String(b.id) ? 'default' : 'outline'} size="sm"
                onClick={() => setBankFilter(String(b.id))}>
                {b.name}{b.courseTitle ? ` · ${b.courseTitle}` : ''} ({faDigits(b.questionCount)})
              </Button>
            ))}
          </div>
          {banks.length === 0 && (
            <p className="text-xs text-muted-foreground">
              هنوز بانکی نساخته‌اید. با دکمهٔ «بانک جدید برای درس» یک بانک برای درس خاص بسازید (مثلاً «بانک میان‌ترم ریاضی ۱»).
            </p>
          )}
          {banks.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs">
              <span className="font-black">{b.name}</span>
              <span className="text-muted-foreground">
                {b.courseTitle ? `${b.courseTitle}${b.courseCode ? ` (${b.courseCode})` : ''}` : 'بانک عمومی (بدون درس)'}
                {' · '}{faDigits(b.questionCount)} سؤال
                {b.description ? ` · ${b.description}` : ''}
              </span>
              <span className="ms-auto flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setBankFilter(String(b.id))}>نمایش سؤال‌ها</Button>
                <Button variant="outline" size="sm" disabled={busy}
                  onClick={() => setBankForm({
                    id: b.id, name: b.name,
                    courseId: b.courseId ? String(b.courseId) : '',
                    description: b.description ?? '',
                  })}>
                  ویرایش
                </Button>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void doDeleteBank(b)}>حذف بانک</Button>
              </span>
            </div>
          ))}
          {bankForm && (
            <div className="grid gap-3 rounded-md bg-muted/50 p-3 md:grid-cols-3">
              <Input placeholder="نام بانک (مثلاً بانک میان‌ترم ریاضی ۱)" value={bankForm.name}
                onChange={(e) => setBankForm({ ...bankForm, name: e.target.value })} />
              <select className={selectCls} value={bankForm.courseId}
                onChange={(e) => setBankForm({ ...bankForm, courseId: e.target.value })}>
                <option value="">بدون درس مشخص (عمومی)</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.title}{c.code ? ` (${c.code})` : ''}</option>
                ))}
              </select>
              <Input placeholder="توضیح (اختیاری)" value={bankForm.description}
                onChange={(e) => setBankForm({ ...bankForm, description: e.target.value })} />
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => void doSaveBank()}>
                  {bankForm.id ? 'ذخیرهٔ بانک' : 'ساخت بانک'}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setBankForm(null)}>انصراف</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">{form.id ? 'ویرایش سؤال' : 'سؤال جدید'}</h2>
          <div className="grid gap-3 md:grid-cols-4">
            <select className={selectCls} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {CREATABLE.map((t) => (
                <option key={t} value={t}>{QUESTION_TYPE_FA[t]}</option>
              ))}
            </select>
            <select className={selectCls} value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })}>
              <option value="">بدون درس مشخص</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>{c.title}{c.code ? ` (${c.code})` : ''}</option>
              ))}
            </select>
            <select className={selectCls} value={form.bankId} onChange={(e) => onBankChange(e.target.value)}>
              <option value="">بدون بانک</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>{b.name}{b.courseTitle ? ` · ${b.courseTitle}` : ''}</option>
              ))}
            </select>
            <Input placeholder="بارم" inputMode="decimal" value={form.score}
              onChange={(e) => setForm({ ...form, score: e.target.value })} />
            <select className={selectCls} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="DRAFT">پیش‌نویس</option>
              <option value="APPROVED">تأییدشده</option>
            </select>
          </div>
          <textarea className="min-h-24 w-full rounded-md border border-input bg-background p-2 text-sm"
            placeholder="صورت سؤال" value={form.stem}
            onChange={(e) => setForm({ ...form, stem: e.target.value })} />
          <QuestionMediaField media={form.media} onChange={(media) => setForm({ ...form, media })} />
          {needsOptions && (
            <div className="space-y-2">
              {form.options.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-6 text-center font-black">{'ABCDEFGH'[i]}</span>
                  <Input placeholder={form.type === 'MATCHING' ? 'سمت چپ' : `گزینه ${faDigits(i + 1)}`}
                    value={o.body}
                    onChange={(e) => {
                      const options = [...form.options];
                      options[i] = { ...o, body: e.target.value };
                      setForm({ ...form, options });
                    }} />
                  {form.type === 'MATCHING' ? (
                    <Input placeholder="جفت درست (سمت راست)" value={o.matchKey}
                      onChange={(e) => {
                        const options = [...form.options];
                        options[i] = { ...o, matchKey: e.target.value };
                        setForm({ ...form, options });
                      }} />
                  ) : form.type !== 'ORDERING' ? (
                    <label className="flex items-center gap-1 text-xs font-bold">
                      <input type="checkbox" checked={o.isCorrect}
                        onChange={(e) => {
                          const options = form.options.map((x, j) => ({
                            ...x,
                            isCorrect: form.type === 'MCQ_SINGLE' ? j === i && e.target.checked : j === i ? e.target.checked : x.isCorrect,
                          }));
                          setForm({ ...form, options });
                        }} />
                      درست
                    </label>
                  ) : null}
                </div>
              ))}
              {form.options.length < 8 && (
                <Button variant="outline" size="sm"
                  onClick={() => setForm({ ...form, options: [...form.options, { body: '', isCorrect: false, matchKey: '' }] })}>
                  + گزینه
                </Button>
              )}
              {form.type === 'ORDERING' && (
                <p className="text-xs text-muted-foreground">ترتیب درست، همان ترتیب واردکردن گزینه‌هاست؛ به دانشجو درهم‌ریخته نمایش داده می‌شود.</p>
              )}
            </div>
          )}
          {needsAccepted && (
            <div className="grid gap-3 md:grid-cols-2">
              <Input placeholder={form.type === 'NUMERICAL' ? 'پاسخ‌های عددی پذیرفته (با |)' : 'پاسخ‌های پذیرفته (با |) — * یعنی هر ادامه‌ای'}
                value={form.accepted} onChange={(e) => setForm({ ...form, accepted: e.target.value })} />
              {form.type === 'NUMERICAL' && (
                <Input placeholder="تلورانس" inputMode="decimal" value={form.tolerance}
                  onChange={(e) => setForm({ ...form, tolerance: e.target.value })} />
              )}
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-3">
            <Input placeholder="نمرهٔ منفی" inputMode="decimal" value={form.negativeScore}
              onChange={(e) => setForm({ ...form, negativeScore: e.target.value })} />
            <Input placeholder="سختی (۱ تا ۵)" inputMode="numeric" value={form.difficulty}
              onChange={(e) => setForm({ ...form, difficulty: e.target.value })} />
            <Input placeholder="برچسب‌ها (با ویرگول)" value={form.topicTags}
              onChange={(e) => setForm({ ...form, topicTags: e.target.value })} />
          </div>
          <Input placeholder="توضیح پاسخ (پس از آزمون نمایش داده می‌شود)" value={form.explanation}
            onChange={(e) => setForm({ ...form, explanation: e.target.value })} />
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => void doSave()}>{form.id ? 'ذخیرهٔ ویرایش' : 'افزودن سؤال'}</Button>
            {form.id && (
              <Button variant="outline" onClick={() => setForm(emptyForm)}>انصراف</Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">واردسازی گروهی (اکسل/CSV/XML مودل)</h2>
          <p className="text-[11px] text-muted-foreground">
            فایل XML خروجی Moodle هم مستقیم پذیرفته می‌شود؛ پیش‌نمایش خطای هر سطر را نشان می‌دهد و تا رفع خطا چیزی ثبت نمی‌شود.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${selectCls} max-w-64`} value={importBankId}
              onChange={(e) => setImportBankId(e.target.value)}>
              <option value="">واردسازی بدون بانک</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>داخل بانک: {b.name}{b.courseTitle ? ` · ${b.courseTitle}` : ''}</option>
              ))}
            </select>
            <input ref={fileRef} type="file" accept=".xlsx,.csv,.xml" className="text-sm"
              onChange={(e) => { setImportFile(e.target.files?.[0] ?? null); setPreview(null); }} />
            <Button variant="outline" disabled={busy} onClick={() => void doImport(false)}>پیش‌نمایش</Button>
            <a className="text-sm font-bold text-emerald-700 hover:underline" href="/api/v2/admin/question-bank/template" download>
              دانلود قالب اکسل
            </a>
          </div>
          {preview && (
            <div className="space-y-2">
              {preview.headerErrors?.length ? (
                <p className="text-sm font-bold text-rose-700">{preview.headerErrors.join(' ')}</p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {preview.sheet ? `${preview.sheet} · ` : ''}
                {faDigits(preview.rows.filter((r) => r.ok).length)} سطر سالم،{' '}
                {faDigits(preview.rows.filter((r) => !r.ok).length)} سطر خطادار
              </p>
              <div className="max-h-64 overflow-auto rounded-md border">
                <table className="w-full text-xs">
                  <thead className="bg-muted">
                    <tr><th className="p-2 text-right">سطر</th><th className="p-2 text-right">نوع</th><th className="p-2 text-right">صورت سؤال / خطا</th></tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr key={r.line} className={r.ok ? '' : 'bg-rose-50'}>
                        <td className="p-2">{faDigits(r.line)}</td>
                        <td className="p-2">{r.preview?.type ? QUESTION_TYPE_FA[r.preview.type] ?? r.preview.type : '—'}</td>
                        <td className="p-2">{r.ok ? (r.question?.stem ?? r.preview?.stem ?? '') : (r.errors ?? []).join(' ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button disabled={busy || preview.rows.some((r) => !r.ok)} onClick={() => void doImport(true)}>
                ثبت واردسازی
              </Button>
              {preview.rows.some((r) => !r.ok) && (
                <p className="text-xs font-bold text-rose-700">سطرهای خطادار را اصلاح کنید؛ تا آن زمان چیزی ثبت نمی‌شود.</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-3 md:grid-cols-4">
        <Input placeholder="جست‌وجو…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={selectCls} value={bankFilter} onChange={(e) => setBankFilter(e.target.value)}>
          <option value="">همهٔ بانک‌ها</option>
          <option value="none">بدون بانک</option>
          {banks.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
        <select className={selectCls} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="">همهٔ نوع‌ها</option>
          {Object.entries(QUESTION_TYPE_FA).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <select className={selectCls} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">همهٔ وضعیت‌ها</option>
          {Object.entries(BANK_STATUS_FA).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>

      {q.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : questions.length === 0 ? (
        <p className="rounded-md bg-muted p-4 text-sm">سؤالی پیدا نشد.</p>
      ) : (
        <div className="space-y-2">
          {questions.map((item) => (
            <Card key={item.id}>
              <CardContent className="space-y-1 p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-black text-emerald-900">
                    {QUESTION_TYPE_FA[item.type] ?? item.type}
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 font-bold">{BANK_STATUS_FA[item.status] ?? item.status}</span>
                  {item.courseTitle && <span className="text-muted-foreground">{item.courseTitle}</span>}
                  {item.bankName && <span className="rounded-full bg-sky-100 px-2 py-0.5 font-bold text-sky-900">🗂️ {item.bankName}</span>}
                  <span className="text-muted-foreground">
                    بارم {faDigits(item.defaultScore)} · استفاده {faDigits(item.usageCount)} · نسخه {faDigits(item.version)}
                  </span>
                </div>
                <p className="text-sm font-bold">{item.stem}</p>
                {item.mediaJson?.length ? (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {item.mediaJson.map((m) => (
                      <img
                        key={m.key}
                        src={questionMediaUrl(m.key)}
                        alt={m.name ?? 'تصویر سؤال'}
                        className="h-20 w-28 rounded-lg border border-border object-cover"
                      />
                    ))}
                  </div>
                ) : null}
                {item.options.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {item.options.map((o) => `${o.label}) ${o.body}${o.isCorrect ? ' ✓' : ''}`).join(' · ')}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button variant="outline" size="sm" onClick={() => setForm(formFromQuestion(item))}>ویرایش</Button>
                  {item.status !== 'APPROVED' && (
                    <Button variant="outline" size="sm" disabled={busy}
                      onClick={() => void setBankStatus(item.id, 'APPROVED').then(refresh).catch((e: Error) => setMsg(e.message))}>
                      تأیید
                    </Button>
                  )}
                  {item.status !== 'RETIRED' && (
                    <Button variant="outline" size="sm" disabled={busy}
                      onClick={() => void setBankStatus(item.id, 'RETIRED').then(refresh).catch((e: Error) => setMsg(e.message))}>
                      بازنشسته‌کردن
                    </Button>
                  )}
                  <Button variant="outline" size="sm" disabled={busy}
                    onClick={() => void deleteBankQuestion(item.id).then(refresh).catch((e: Error) => setMsg(e.message))}>
                    حذف
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
