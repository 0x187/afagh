import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  BEHAVIOUR_FA, DELIVERY_FA, EXAM_STATUS_FA, EXAM_TYPE_FA, GRADE_COMPONENT_FA,
  GRADING_METHOD_FA, LOCKDOWN_FA, QUESTION_TYPE_FA, RESULT_POLICY_FA, REVIEW_POLICY_FA,
  STRUCTURE_FA, addExamQuestions, approveExam, closeExam, copyExam, createExamQuestion,
  deletePoolRule, deleteSection, examDetail, importBankCommit, importBankPreview,
  linkOffering, listBank, publishExam, removeExamQuestion, saveExamSettings,
  savePoolRule, saveSection, unlinkOffering, unpublishExam, updateExamQuestion,
  type Exam, type ImportPreview,
} from '@/lib/online-exam-api';
import type { QuestionMediaItem } from '@/lib/question-media-api';
import { QuestionMediaField } from './QuestionMediaField';

// ═══ سازندهٔ آزمون — port of admin/online-exams/[id] (settings, sections,
// questions, pools, publish lifecycle, copy/link) ═══

const selectCls = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

function Select({ label, value, options, onChange }: {
  label: string; value: string; options: Record<string, string>;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block text-xs font-bold">
      {label}
      <select className={`${selectCls} mt-1`} value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>{v}</option>
        ))}
      </select>
    </label>
  );
}

function Num({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block text-xs font-bold">
      {label}
      <Input className="mt-1" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs font-bold">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function OnlineExamBuilderPage() {
  const { id } = useParams();
  const examId = Number(id);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const [sectionTitle, setSectionTitle] = useState('');
  const [bankSearch, setBankSearch] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [newQ, setNewQ] = useState({ type: 'MCQ_SINGLE', stem: '', score: '1', opt1: '', opt2: '', opt3: '', opt4: '', correct: 'A', accepted: '' });
  const [pool, setPool] = useState({ tagFilter: '', typeFilter: '', drawCount: '5', scoreEach: '1', drawMode: 'PER_STUDENT' });
  const [copyTarget, setCopyTarget] = useState('');
  const [linkTarget, setLinkTarget] = useState('');
  const [newQMedia, setNewQMedia] = useState<QuestionMediaItem[]>([]);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);

  const q = useQuery({ queryKey: ['online-exam', examId], queryFn: () => examDetail(examId) });
  const bankQ = useQuery({
    queryKey: ['question-bank-picker', bankSearch],
    queryFn: () => listBank(bankSearch, '', '', null),
  });
  const detail = q.data;
  const exam: Exam | undefined = detail?.exam;
  const editable = exam?.status === 'DRAFT' || exam?.status === 'PENDING_APPROVAL';

  useEffect(() => {
    if (!exam) return;
    setForm({
      title: exam.title, examType: exam.examType, deliveryMode: exam.deliveryMode,
      structureMode: exam.structureMode, gradingMode: exam.gradingMode,
      questionBehaviour: exam.questionBehaviour, gradingMethod: exam.gradingMethod,
      startAt: exam.startAtText, endAt: exam.endAtText,
      durationMinutes: String(exam.durationMinutes), graceSeconds: String(exam.graceSeconds),
      attemptsAllowed: String(exam.attemptsAllowed),
      passScore: exam.passScore != null ? String(exam.passScore) : '',
      shuffleQuestions: exam.shuffleQuestions, shuffleOptions: exam.shuffleOptions,
      questionsPerPage: String(exam.questionsPerPage),
      allowBackwardNav: exam.allowBackwardNav,
      allowReviewBeforeSubmit: exam.allowReviewBeforeSubmit,
      lockdownLevel: exam.lockdownLevel, webcamRequired: exam.webcamRequired,
      webcamIntervalSeconds: String(exam.webcamIntervalSeconds),
      resultPolicy: exam.resultPolicy, reviewPolicy: exam.reviewPolicy,
      gradeComponent: exam.gradeComponent, gradeSyncMode: exam.gradeSyncMode ?? 'REPORT_ONLY', description: exam.description ?? '', requireEduApproval: exam.requireEduApproval,
      levelCuts: Array.isArray(exam.levelCuts)
        ? (exam.levelCuts as { label: string; minPercent: number }[]).map((c) => `${c.label}:${c.minPercent}`).join('، ')
        : '',
    });
  }, [exam?.id, exam?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => void qc.invalidateQueries({ queryKey: ['online-exam', examId] });
  const run = async (fn: () => Promise<unknown>, okMsg?: string) => {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      if (okMsg) setMsg(okMsg);
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!detail || !exam) {
    return <p className="rounded-md bg-rose-50 p-4 text-sm font-bold text-rose-800">{(q.error as Error)?.message ?? 'آزمون پیدا نشد.'}</p>;
  }

  const str = (k: string) => String(form[k] ?? '');
  const bool = (k: string) => form[k] === true;
  const set = (k: string, v: string | boolean) => setForm({ ...form, [k]: v });

  const doSaveSettings = () =>
    run(async () => {
      const levelCuts = str('levelCuts')
        .split(/[،,]/).map((s) => s.trim()).filter(Boolean)
        .map((pair) => {
          const [label, percent] = pair.split(':');
          return { label: (label ?? '').trim(), minPercent: Number(percent) };
        })
        .filter((c) => c.label && Number.isFinite(c.minPercent));
      await saveExamSettings(examId, {
        title: str('title'), examType: str('examType'), deliveryMode: str('deliveryMode'),
        structureMode: str('structureMode'), gradingMode: str('gradingMode'),
        questionBehaviour: str('questionBehaviour'), gradingMethod: str('gradingMethod'),
        startAtText: str('startAt'), endAtText: str('endAt'),
        durationMinutes: Number(str('durationMinutes')), graceSeconds: Number(str('graceSeconds')),
        attemptsAllowed: Number(str('attemptsAllowed')),
        passScore: str('passScore') === '' ? null : Number(str('passScore')),
        shuffleQuestions: bool('shuffleQuestions'), shuffleOptions: bool('shuffleOptions'),
        questionsPerPage: Number(str('questionsPerPage')),
        allowBackwardNav: bool('allowBackwardNav'),
        allowReviewBeforeSubmit: bool('allowReviewBeforeSubmit'),
        lockdownLevel: str('lockdownLevel'), webcamRequired: bool('webcamRequired'),
        webcamIntervalSeconds: Number(str('webcamIntervalSeconds')),
        resultPolicy: str('resultPolicy'), reviewPolicy: str('reviewPolicy'),
        gradeComponent: str('gradeComponent'), gradeSyncMode: str('gradeSyncMode'), description: str('description'), requireEduApproval: bool('requireEduApproval'),
        levelCuts,
      });
    }, 'تنظیمات ذخیره شد ✅');

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-base font-black">🧪 {exam.title}</h1>
            <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-black">
              {EXAM_STATUS_FA[exam.status] ?? exam.status}
            </span>
          </div>
          <p className="mt-1 text-xs opacity-80">
            {exam.courseTitle} — گروه {faDigits(exam.groupNumber ?? 0)} · {exam.termTitle}
            {' · '}جمع بارم {faDigits(detail.totalScore)}
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}/monitor`}>نظارت زنده</Link>
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}/grading`}>تصحیح</Link>
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}/report`}>گزارش</Link>
            <Link className="rounded-full bg-white/15 px-3 py-1" to="/admin/online-exams">همهٔ آزمون‌ها</Link>
          </div>
        </CardContent>
      </Card>

      {msg && <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">{msg}</p>}
      {detail.contentLocked && (
        <p className="rounded-md bg-rose-50 p-3 text-sm font-bold text-rose-800">
          🔒 تا پایان امتحان، متن سؤالها برای مدیر/کارشناس نمایش داده نمی‌شود (سیاست امنیتی).
        </p>
      )}

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">چرخهٔ انتشار</h2>
          <div className="flex flex-wrap gap-2">
            {editable && (
              <Button disabled={busy} onClick={() => void run(async () => {
                const r = await publishExam(examId);
                setMsg(r.status === 'PENDING_APPROVAL'
                  ? 'برای تأیید آموزش ارسال شد.'
                  : `منتشر شد ✅ (${faDigits(r.questions)} سؤال، جمع بارم ${faDigits(r.totalScore)})`);
              })}>انتشار آزمون</Button>
            )}
            {exam.status === 'PENDING_APPROVAL' && (
              <Button disabled={busy} onClick={() => void run(() => approveExam(examId), 'تأیید و منتشر شد ✅')}>
                تأیید آموزش
              </Button>
            )}
            {(exam.status === 'PUBLISHED' || exam.status === 'PENDING_APPROVAL') && (
              <Button variant="outline" disabled={busy} onClick={() => void run(() => unpublishExam(examId), 'انتشار لغو شد.')}>
                لغو انتشار
              </Button>
            )}
            {(exam.status === 'PUBLISHED' || exam.status === 'RUNNING') && (
              <Button variant="outline" disabled={busy} onClick={() => void run(() => closeExam(examId), 'آزمون بسته شد.')}>
                بستن آزمون
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">تنظیمات آزمون</h2>
          <fieldset disabled={!editable} className="space-y-3">
            <label className="block text-xs font-bold">
              عنوان
              <Input className="mt-1" value={str('title')} onChange={(e) => set('title', e.target.value)} />
            </label>
            <div className="grid gap-3 md:grid-cols-3">
              <Select label="نوع آزمون" value={str('examType')} options={EXAM_TYPE_FA} onChange={(v) => set('examType', v)} />
              <Select label="شیوهٔ برگزاری" value={str('deliveryMode')} options={DELIVERY_FA} onChange={(v) => set('deliveryMode', v)} />
              <Select label="ساختار" value={str('structureMode')} options={STRUCTURE_FA} onChange={(v) => set('structureMode', v)} />
              <Select label="رفتار سؤال" value={str('questionBehaviour')} options={BEHAVIOUR_FA} onChange={(v) => set('questionBehaviour', v)} />
              <Select label="محاسبهٔ نمرهٔ چند تلاش" value={str('gradingMethod')} options={GRADING_METHOD_FA} onChange={(v) => set('gradingMethod', v)} />
              <Select label="مؤلفهٔ نمره" value={str('gradeComponent')} options={GRADE_COMPONENT_FA} onChange={(v) => set('gradeComponent', v)} />
              <Select label="انتقال نمره به کارنامه" value={str('gradeSyncMode') || 'REPORT_ONLY'} options={{ REPORT_ONLY: 'فقط گزارش', MANUAL_APPLY: 'اعمال دستی مدیر/کارشناس', AUTO: 'اعمال خودکار' }} onChange={(v) => set('gradeSyncMode', v)} />
              <label className="block text-xs font-bold">توضیح صفحهٔ اول آزمون<Input className="mt-1" value={str('description')} onChange={(e) => set('description', e.target.value)} /></label>
              <label className="block text-xs font-bold">
                شروع (شمسی، مثل 1405/10/20 09:00)
                <Input className="mt-1" dir="ltr" value={str('startAt')} onChange={(e) => set('startAt', e.target.value)} />
              </label>
              <label className="block text-xs font-bold">
                پایان (شمسی)
                <Input className="mt-1" dir="ltr" value={str('endAt')} onChange={(e) => set('endAt', e.target.value)} />
              </label>
              <Num label="مدت آزمون (دقیقه)" value={str('durationMinutes')} onChange={(v) => set('durationMinutes', v)} />
              <Num label="مهلت ارفاقی ثبت (ثانیه)" value={str('graceSeconds')} onChange={(v) => set('graceSeconds', v)} />
              <Num label="تعداد تلاش مجاز" value={str('attemptsAllowed')} onChange={(v) => set('attemptsAllowed', v)} />
              <Num label="نمرهٔ قبولی (از ۲۰، خالی = بدون قبولی)" value={str('passScore')} onChange={(v) => set('passScore', v)} />
              <Num label="سؤال در هر صفحه" value={str('questionsPerPage')} onChange={(v) => set('questionsPerPage', v)} />
              <Select label="قفل مرورگر" value={str('lockdownLevel')} options={LOCKDOWN_FA} onChange={(v) => set('lockdownLevel', v)} />
              <Num label="فاصلهٔ عکس وب‌کم (ثانیه)" value={str('webcamIntervalSeconds')} onChange={(v) => set('webcamIntervalSeconds', v)} />
              <Select label="نمایش نتیجه" value={str('resultPolicy')} options={RESULT_POLICY_FA} onChange={(v) => set('resultPolicy', v)} />
              <Select label="سیاست بازبینی" value={str('reviewPolicy')} options={REVIEW_POLICY_FA} onChange={(v) => set('reviewPolicy', v)} />
              <label className="block text-xs font-bold">
                برش‌های سطح (مثل عالی:90، خوب:75)
                <Input className="mt-1" value={str('levelCuts')} onChange={(e) => set('levelCuts', e.target.value)} />
              </label>
            </div>
            <div className="flex flex-wrap gap-4">
              <Check label="درهم‌ریختن ترتیب سؤالها" checked={bool('shuffleQuestions')} onChange={(v) => set('shuffleQuestions', v)} />
              <Check label="درهم‌ریختن گزینه‌ها" checked={bool('shuffleOptions')} onChange={(v) => set('shuffleOptions', v)} />
              <Check label="اجازهٔ برگشت به سؤال قبلی" checked={bool('allowBackwardNav')} onChange={(v) => set('allowBackwardNav', v)} />
              <Check label="مرور پیش از ثبت نهایی" checked={bool('allowReviewBeforeSubmit')} onChange={(v) => set('allowReviewBeforeSubmit', v)} />
              <Check label="وب‌کم اجباری" checked={bool('webcamRequired')} onChange={(v) => set('webcamRequired', v)} />
              <Check label="نیازمند تأیید آموزش پیش از انتشار" checked={bool('requireEduApproval')} onChange={(v) => set('requireEduApproval', v)} />
            </div>
            {str('lockdownLevel') === 'STRICT' && (
              <p className="text-xs font-bold text-amber-800">
                قفل سخت (SEB) وب‌کم اجباری می‌خواهد. در حالت سخت، ورود بدون SEB مسدود است مگر مدیر تنظیم STRICT را خاموش کند.
              </p>
            )}
          </fieldset>
          {editable && <Button disabled={busy} onClick={() => void doSaveSettings()}>ذخیرهٔ تنظیمات</Button>}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">بخش‌ها</h2>
          {detail.sections.length === 0 && <p className="text-xs text-muted-foreground">بخشی تعریف نشده است.</p>}
          {detail.sections.map((s) => (
            <div key={s.id} className="flex items-center justify-between rounded-md bg-muted px-3 py-2 text-sm">
              <span className="font-bold">{s.title}</span>
              {editable && (
                <Button variant="outline" size="sm" disabled={busy}
                  onClick={() => void run(() => deleteSection(s.id))}>حذف</Button>
              )}
            </div>
          ))}
          {editable && (
            <div className="flex gap-2">
              <Input placeholder="عنوان بخش جدید" value={sectionTitle} onChange={(e) => setSectionTitle(e.target.value)} />
              <Button disabled={busy} onClick={() => void run(async () => {
                await saveSection(examId, { title: sectionTitle });
                setSectionTitle('');
              })}>افزودن بخش</Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">سؤالهای آزمون ({faDigits(detail.questions.length)})</h2>
          {detail.questions.map((row) => (
            <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
              <span className="font-black">{faDigits(row.order + 1)}.</span>
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-black text-indigo-900">
                {QUESTION_TYPE_FA[row.type] ?? row.type}
              </span>
              <span className="min-w-0 flex-1 truncate">{row.stem}</span>
              {row.poolGroupId && <span className="text-[10px] font-bold text-muted-foreground">انتخاب تصادفی</span>}
              {editable ? (
                <>
                  <Input className="w-20" inputMode="decimal" defaultValue={row.score}
                    onBlur={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v !== row.score) {
                        void run(() => updateExamQuestion(row.id, { score: v }));
                      }
                    }} />
                  <Button variant="outline" size="sm" disabled={busy}
                    onClick={() => void run(() => removeExamQuestion(row.id))}>حذف</Button>
                </>
              ) : (
                <span className="text-xs font-bold">بارم {faDigits(row.score)}</span>
              )}
            </div>
          ))}
          {editable && (
            <>
              <h3 className="pt-2 text-xs font-black">افزودن از بانک سؤال</h3>
              <Input placeholder="جست‌وجو در بانک…" value={bankSearch} onChange={(e) => setBankSearch(e.target.value)} />
              <div className="max-h-56 space-y-1 overflow-auto">
                {(bankQ.data?.questions ?? []).map((b) => (
                  <label key={b.id} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted">
                    <input type="checkbox" checked={selected.has(b.id)}
                      onChange={(e) => {
                        const next = new Set(selected);
                        if (e.target.checked) next.add(b.id);
                        else next.delete(b.id);
                        setSelected(next);
                      }} />
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-900">
                      {QUESTION_TYPE_FA[b.type] ?? b.type}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{b.stem}</span>
                  </label>
                ))}
              </div>
              <Button disabled={busy || selected.size === 0} onClick={() => void run(async () => {
                const r = await addExamQuestions(examId, [...selected]);
                setSelected(new Set());
                setMsg(`${faDigits(r.added)} سؤال افزوده شد.`);
              })}>افزودن انتخاب‌شده‌ها</Button>

              <h3 className="pt-2 text-xs font-black">سؤال تازه (مستقیم در آزمون)</h3>
              <div className="grid gap-2 md:grid-cols-3">
                <select className={selectCls} value={newQ.type} onChange={(e) => setNewQ({ ...newQ, type: e.target.value })}>
                  {['MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'SHORT_ANSWER', 'NUMERICAL', 'ESSAY', 'DESCRIPTION'].map((t) => (
                    <option key={t} value={t}>{QUESTION_TYPE_FA[t]}</option>
                  ))}
                </select>
                <Input placeholder="بارم" inputMode="decimal" value={newQ.score}
                  onChange={(e) => setNewQ({ ...newQ, score: e.target.value })} />
              </div>
              <textarea className="min-h-20 w-full rounded-md border border-input bg-background p-2 text-sm"
                placeholder="صورت سؤال" value={newQ.stem}
                onChange={(e) => setNewQ({ ...newQ, stem: e.target.value })} />
              <QuestionMediaField media={newQMedia} onChange={setNewQMedia} />
              {(newQ.type === 'MCQ_SINGLE' || newQ.type === 'MCQ_MULTI') && (
                <div className="grid gap-2 md:grid-cols-2">
                  {(['opt1', 'opt2', 'opt3', 'opt4'] as const).map((k, i) => (
                    <Input key={k} placeholder={`گزینه ${'ABCD'[i]}`} value={newQ[k]}
                      onChange={(e) => setNewQ({ ...newQ, [k]: e.target.value })} />
                  ))}
                  <Input placeholder="پاسخ درست (مثل A یا A,C)" value={newQ.correct}
                    onChange={(e) => setNewQ({ ...newQ, correct: e.target.value })} />
                </div>
              )}
              {(newQ.type === 'SHORT_ANSWER' || newQ.type === 'NUMERICAL') && (
                <Input placeholder="پاسخ‌های پذیرفته (با |)" value={newQ.accepted}
                  onChange={(e) => setNewQ({ ...newQ, accepted: e.target.value })} />
              )}
              <Button disabled={busy} onClick={() => void run(async () => {
                const correct = newQ.correct.split(/[،,]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
                await createExamQuestion(examId, {
                  type: newQ.type, stem: newQ.stem, score: Number(newQ.score) || 0,
                  negativeScore: 0,
                  options: [newQ.opt1, newQ.opt2, newQ.opt3, newQ.opt4]
                    .map((body, i) => ({ body, isCorrect: correct.includes('ABCD'[i]) }))
                    .filter((o) => o.body.trim()),
                  answerKey: newQ.type === 'SHORT_ANSWER'
                    ? { kind: 'TEXT', accepted: newQ.accepted.split('|').map((s) => s.trim()).filter(Boolean) }
                    : newQ.type === 'NUMERICAL'
                      ? { kind: 'NUMERIC', accepted: newQ.accepted.split('|').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n)) }
                      : newQ.type === 'TRUE_FALSE'
                        ? { kind: 'CHOICE', correctLabels: [newQ.correct.trim().toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE'] }
                        : null,
                  mediaJson: newQMedia,
                });
                setNewQ({ ...newQ, stem: '', opt1: '', opt2: '', opt3: '', opt4: '', accepted: '' });
                setNewQMedia([]);
              }, 'سؤال افزوده شد ✅')}>افزودن سؤال تازه</Button>

              <h3 className="pt-2 text-xs font-black">واردسازی گروهی به این آزمون (اکسل/CSV/XML مودل)</h3>
              <div className="flex flex-wrap items-center gap-2">
                <input type="file" accept=".xlsx,.csv,.xml" className="text-sm"
                  onChange={(e) => { setImportFile(e.target.files?.[0] ?? null); setPreview(null); }} />
                <Button variant="outline" disabled={busy || !importFile} onClick={() => void run(async () => {
                  if (importFile) setPreview((await importBankPreview(importFile)).preview);
                })}>پیش‌نمایش</Button>
                <a className="text-sm font-bold text-emerald-700 hover:underline" href="/api/v2/admin/question-bank/template" download>
                  قالب اکسل
                </a>
              </div>
              {preview && (
                <div className="space-y-2">
                  {preview.headerErrors?.length ? (
                    <p className="text-sm font-bold text-rose-700">{preview.headerErrors.join(' ')}</p>
                  ) : null}
                  <p className="text-xs">
                    {faDigits(preview.rows.filter((r) => r.ok).length)} سطر سالم،{' '}
                    {faDigits(preview.rows.filter((r) => !r.ok).length)} سطر خطادار
                  </p>
                  {preview.rows.filter((r) => !r.ok).slice(0, 10).map((r) => (
                    <p key={r.line} className="text-xs font-bold text-rose-700">سطر {faDigits(r.line)}: {(r.errors ?? []).join(' ')}</p>
                  ))}
                  <Button disabled={busy || preview.rows.some((r) => !r.ok) || !importFile}
                    onClick={() => void run(async () => {
                      if (!importFile) return;
                      const r = await importBankCommit(importFile, examId, null, '');
                      setPreview(null);
                      setMsg(`وارد شد: ${faDigits(r.inserted)} سؤال تازه، ${faDigits(r.addedToExam)} به آزمون افزوده شد.`);
                    })}>ثبت واردسازی</Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">انتخاب تصادفی سؤال</h2>
          {detail.poolRules.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
              <span className="font-bold">
                {p.tagFilter ?? 'بدون برچسب'}{p.typeFilter ? ` · ${QUESTION_TYPE_FA[p.typeFilter] ?? p.typeFilter}` : ''}
              </span>
              <span className="text-xs text-muted-foreground">
                {faDigits(p.drawCount)} سؤال × {faDigits(p.scoreEach)} نمره ·{' '}
                {p.drawMode === 'FIXED' ? 'ثابت برای همه' : 'جداگانه برای هر دانشجو'} ·{' '}
                واجد شرایط: {faDigits(p.eligibleCount)}
              </span>
              {editable && (
                <Button variant="outline" size="sm" disabled={busy}
                  onClick={() => void run(() => deletePoolRule(p.id))}>حذف</Button>
              )}
            </div>
          ))}
          {editable && (
            <div className="grid gap-2 md:grid-cols-5">
              <Input placeholder="برچسب" value={pool.tagFilter} onChange={(e) => setPool({ ...pool, tagFilter: e.target.value })} />
              <select className={selectCls} value={pool.typeFilter} onChange={(e) => setPool({ ...pool, typeFilter: e.target.value })}>
                <option value="">همهٔ نوع‌ها</option>
                {Object.entries(QUESTION_TYPE_FA).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <Input placeholder="تعداد قرعه" inputMode="numeric" value={pool.drawCount}
                onChange={(e) => setPool({ ...pool, drawCount: e.target.value })} />
              <Input placeholder="بارم هر سؤال" inputMode="decimal" value={pool.scoreEach}
                onChange={(e) => setPool({ ...pool, scoreEach: e.target.value })} />
              <select className={selectCls} value={pool.drawMode} onChange={(e) => setPool({ ...pool, drawMode: e.target.value })}>
                <option value="PER_STUDENT">جداگانه برای هر دانشجو</option>
                <option value="FIXED">ثابت برای همه</option>
              </select>
              <Button disabled={busy} onClick={() => void run(() => savePoolRule(examId, {
                tagFilter: pool.tagFilter || null, typeFilter: pool.typeFilter || null,
                drawCount: Number(pool.drawCount), scoreEach: Number(pool.scoreEach),
                drawMode: pool.drawMode,
              }), 'قاعدهٔ انتخاب تصادفی ذخیره شد ✅')}>افزودن انتخاب تصادفی</Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">گروه‌های متصل (آزمون مشترک)</h2>
          <div className="flex flex-wrap gap-2">
            {detail.linkedOfferings.map((o) => (
              <span key={o.id} className="flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-xs font-bold">
                {o.title} — گروه {faDigits(o.groupNumber)}
                {editable && o.id !== exam.offeringId && (
                  <button className="text-rose-700" disabled={busy}
                    onClick={() => void run(() => unlinkOffering(examId, o.id))}>✕</button>
                )}
              </span>
            ))}
          </div>
          {editable && detail.linkTargets.length > 0 && (
            <div className="flex gap-2">
              <select className={selectCls} value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)}>
                <option value="">انتخاب گروه برای اتصال…</option>
                {detail.linkTargets.map((o) => (
                  <option key={o.id} value={o.id}>{o.title} — گروه {faDigits(o.groupNumber)}</option>
                ))}
              </select>
              <Button disabled={busy || !linkTarget}
                onClick={() => void run(() => linkOffering(examId, Number(linkTarget)), 'گروه متصل شد ✅')}>
                اتصال
              </Button>
            </div>
          )}
          <h3 className="pt-2 text-xs font-black">کپی آزمون به درس دیگر</h3>
          <div className="flex gap-2">
            <select className={selectCls} value={copyTarget} onChange={(e) => setCopyTarget(e.target.value)}>
              <option value="">انتخاب درس مقصد…</option>
              {detail.linkTargets.map((o) => (
                <option key={o.id} value={o.id}>{o.title} — گروه {faDigits(o.groupNumber)}</option>
              ))}
            </select>
            <Button variant="outline" disabled={busy || !copyTarget} onClick={() => void run(async () => {
              const r = await copyExam(examId, Number(copyTarget), '');
              navigate(`/admin/online-exams/${r.id}`);
            })}>کپی</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
