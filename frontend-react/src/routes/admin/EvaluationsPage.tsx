import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber } from '@/lib/fa';
import {
  createEvaluationForm,
  createEvaluationPeriod,
  createEvaluationQuestion,
  createFormAssignment,
  deleteEvaluationForm,
  deleteEvaluationPeriod,
  deleteEvaluationQuestion,
  deleteFormAssignment,
  getAdminEvaluations,
  getEvaluationBank,
  toggleEvaluationPeriod,
  updateEvaluationForm,
  updateEvaluationQuestion,
  type EvalBankForm,
  type EvalBankQuestion,
} from '@/lib/admin-api';

// ═══ Evaluation periods — port of admin/evaluations ═══

function nowLocal(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.toISOString().slice(0, 16);
}

export function AdminEvaluationsPage() {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-evaluations'], queryFn: getAdminEvaluations, staleTime: 30_000 });
  const [form, setForm] = useState({ title: '', termId: '', start: nowLocal(), end: nowLocal(7), isActive: true });
  const [msg, setMsg] = useState<string | null>(null);
  const createMut = useMutation({
    mutationFn: () => createEvaluationPeriod({ title: form.title, termId: Number(form.termId), start: form.start, end: form.end, isActive: form.isActive }),
    onSuccess: async () => {
      setMsg('دورهٔ ارزشیابی ساخته شد.');
      setForm({ ...form, title: '' });
      await qc.invalidateQueries({ queryKey: ['admin-evaluations'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const toggleMut = useMutation({
    mutationFn: (id: number) => toggleEvaluationPeriod(id),
    onSuccess: async () => qc.invalidateQueries({ queryKey: ['admin-evaluations'] }),
    onError: (e: Error) => setMsg(e.message),
  });
  const deleteMut = useMutation({
    mutationFn: (id: number) => deleteEvaluationPeriod(id),
    onSuccess: async () => qc.invalidateQueries({ queryKey: ['admin-evaluations'] }),
    onError: (e: Error) => setMsg(e.message),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت دوره‌ها ناموفق بود.</CardContent></Card>;

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-800 to-violet-700 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">پنجرهٔ ارزشیابی اساتید و کلاس‌ها</h1>
          <p className="mt-0.5 text-xs text-indigo-100">ارزشیابی فقط داخل دورهٔ فعال و بازهٔ تعیین‌شده پذیرفته می‌شود.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><Plus className="size-4 text-indigo-600" aria-hidden /> دورهٔ جدید</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <div className="flex flex-wrap items-end gap-2 text-[11px]">
            <div className="w-44"><Label>عنوان</Label><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" placeholder="ارزشیابی نیمسال…" /></div>
            <div className="w-44"><Label>ترم</Label>
              <select value={form.termId} onChange={(e) => setForm({ ...form, termId: e.target.value })} className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
                <option value="">— انتخاب —</option>
                {data.terms.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </div>
            <div className="w-44"><Label>شروع</Label><Input type="datetime-local" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} className="mt-1 h-8" dir="ltr" /></div>
            <div className="w-44"><Label>پایان</Label><Input type="datetime-local" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} className="mt-1 h-8" dir="ltr" /></div>
            <label className="flex items-center gap-1.5 pb-1 font-bold"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> فعال</label>
            <Button size="sm" disabled={createMut.isPending || !form.title || !form.termId} onClick={() => createMut.mutate()}>ساخت دوره</Button>
          </div>
          {msg ? <p className="text-[11px] text-muted-foreground">{msg}</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><CalendarCheck className="size-4 text-emerald-600" aria-hidden /> دوره‌های تعیین‌شده ({faNumber(data.periods.length)})</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead><tr className="border-b border-border text-muted-foreground"><th className="p-2">عنوان</th><th className="p-2">ترم</th><th className="p-2">شروع</th><th className="p-2">پایان</th><th className="p-2">وضعیت</th><th className="p-2">عملیات</th></tr></thead>
            <tbody>
              {data.periods.length === 0 ? (
                <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">دوره‌ای ساخته نشده است.</td></tr>
              ) : data.periods.map((p) => (
                <tr key={p.id} className="border-b border-border/50 last:border-0">
                  <td className="p-2 font-bold">{p.title}</td>
                  <td className="p-2">{p.termTitle ?? '—'}</td>
                  <td className="p-2 font-mono text-[10px]" dir="ltr">{p.startDate ? faDigits(p.startDate.slice(0, 16).replace('T', ' ')) : '—'}</td>
                  <td className="p-2 font-mono text-[10px]" dir="ltr">{p.endDate ? faDigits(p.endDate.slice(0, 16).replace('T', ' ')) : '—'}</td>
                  <td className="p-2">
                    {p.isActive === 0 ? <Badge variant="secondary">غیرفعال</Badge>
                      : p.open ? <Badge className="border-transparent bg-emerald-600 text-white">باز</Badge>
                      : <Badge className="border-transparent bg-amber-500 text-slate-950">خارج از بازه</Badge>}
                  </td>
                  <td className="p-2">
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" className="h-7" disabled={toggleMut.isPending} onClick={() => toggleMut.mutate(p.id)}>{p.isActive ? 'غیرفعال' : 'فعال'}</Button>
                      <Button size="sm" variant="ghost" className="h-7 px-1.5 text-rose-600" disabled={deleteMut.isPending} onClick={() => deleteMut.mutate(p.id)}><Trash2 className="size-3.5" aria-hidden /></Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <EvaluationBankSection />
    </div>
  );
}

// ═══ Evaluation form bank + assignments (cluster B) ═══
// Port of the bank/assign tabs of upstream admin/evaluations.

const TARGET_LABELS: Record<string, string> = { PROFESSOR: 'استاد', CLASSROOM: 'کلاس/فضای آموزشی' };
const QUESTION_TYPE_LABELS: Record<string, string> = {
  SINGLE_CHOICE: 'چندگزینه‌ای', TEXT: 'متنی', SCALE: 'طیفی وزن‌دار',
};
const DEFAULT_OPTIONS_TEXT = 'خیلی کم|1\nکم|2\nمتوسط|3\nزیاد|4\nخیلی زیاد|5';

function EvaluationBankSection() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-evaluation-bank'], queryFn: getEvaluationBank, staleTime: 30_000,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [newForm, setNewForm] = useState({ title: '', targetType: 'PROFESSOR' });
  const [editForm, setEditForm] = useState<{ id: number; title: string; targetType: string } | null>(null);
  const [questionFormId, setQuestionFormId] = useState<number | null>(null);
  const [editQuestion, setEditQuestion] = useState<{ id: number; formId: number } | null>(null);
  const [question, setQuestion] = useState({
    questionText: '', questionType: 'SCALE', weight: '1', orderIndex: '', optionsText: DEFAULT_OPTIONS_TEXT,
  });
  const [assign, setAssign] = useState({ formId: '', departmentId: '', courseType: '', practicalOnly: false });

  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-evaluation-bank'] });
  const onErr = (e: Error) => setMsg(e.message);
  const createFormMut = useMutation({
    mutationFn: () => createEvaluationForm(newForm.title, newForm.targetType),
    onSuccess: async () => { setMsg('فرم ارزشیابی ساخته شد. حالا می‌توانید سؤال اضافه کنید.'); setNewForm({ ...newForm, title: '' }); await refresh(); },
    onError: onErr,
  });
  const updateFormMut = useMutation({
    mutationFn: () => updateEvaluationForm(editForm!.id, editForm!.title, editForm!.targetType),
    onSuccess: async () => { setMsg('فرم ویرایش شد.'); setEditForm(null); await refresh(); },
    onError: onErr,
  });
  const deleteFormMut = useMutation({
    mutationFn: (id: number) => deleteEvaluationForm(id),
    onSuccess: async () => { setMsg('فرم حذف شد.'); await refresh(); },
    onError: onErr,
  });
  const questionPayload = (formId: number) => ({
    formId,
    questionText: question.questionText,
    questionType: question.questionType,
    weight: Number(question.weight) || 0,
    orderIndex: question.orderIndex.trim() === '' ? null : Number(question.orderIndex),
    optionsText: question.questionType === 'TEXT' ? '' : question.optionsText,
  });
  const saveQuestionMut = useMutation({
    mutationFn: () => editQuestion
      ? updateEvaluationQuestion(editQuestion.id, questionPayload(editQuestion.formId))
      : createEvaluationQuestion(questionPayload(questionFormId!)),
    onSuccess: async () => {
      setMsg(editQuestion ? 'سؤال ویرایش شد.' : 'سؤال به بانک فرم اضافه شد.');
      setQuestionFormId(null); setEditQuestion(null);
      setQuestion({ questionText: '', questionType: 'SCALE', weight: '1', orderIndex: '', optionsText: DEFAULT_OPTIONS_TEXT });
      await refresh();
    },
    onError: onErr,
  });
  const deleteQuestionMut = useMutation({
    mutationFn: (id: number) => deleteEvaluationQuestion(id),
    onSuccess: async () => { setMsg('سؤال حذف شد.'); await refresh(); },
    onError: onErr,
  });
  const assignMut = useMutation({
    mutationFn: () => createFormAssignment({
      formId: Number(assign.formId),
      departmentId: assign.departmentId === '' ? null : Number(assign.departmentId),
      courseType: assign.courseType,
      practicalOnly: assign.practicalOnly,
    }),
    onSuccess: async () => { setMsg('تخصیص فرم ثبت شد.'); await refresh(); },
    onError: onErr,
  });
  const deleteAssignMut = useMutation({
    mutationFn: (id: number) => deleteFormAssignment(id),
    onSuccess: async () => { setMsg('تخصیص حذف شد.'); await refresh(); },
    onError: onErr,
  });

  const startEditQuestion = (form: EvalBankForm, q: EvalBankQuestion) => {
    setEditQuestion({ id: q.id, formId: form.id });
    setQuestionFormId(form.id);
    setQuestion({
      questionText: q.questionText,
      questionType: q.questionType,
      weight: String(q.weight),
      orderIndex: q.orderIndex == null ? '' : String(q.orderIndex),
      optionsText: q.options.map((o) => `${o.optionLabel}|${o.scoreValue}`).join('\n') || DEFAULT_OPTIONS_TEXT,
    });
  };

  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">
        دریافت بانک فرم ناموفق بود{error instanceof Error ? `: ${error.message}` : ''} (این بخش فقط برای مدیر سامانه است.)
      </CardContent></Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Plus className="size-4 text-indigo-600" aria-hidden /> بانک فرم ارزشیابی
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-2 text-[11px]">
            <div className="w-56"><Label>عنوان فرم جدید</Label>
              <Input value={newForm.title} onChange={(e) => setNewForm({ ...newForm, title: e.target.value })} className="mt-1 h-8" placeholder="ارزشیابی استاد…" />
            </div>
            <div className="w-44"><Label>هدف فرم</Label>
              <select value={newForm.targetType} onChange={(e) => setNewForm({ ...newForm, targetType: e.target.value })} className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
                <option value="PROFESSOR">استاد</option>
                <option value="CLASSROOM">کلاس/فضای آموزشی</option>
              </select>
            </div>
            <Button size="sm" disabled={createFormMut.isPending || !newForm.title.trim()} onClick={() => createFormMut.mutate()}>ساخت فرم</Button>
          </div>
          {msg ? <p className="text-[11px] text-muted-foreground">{msg}</p> : null}

          {data.forms.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">فرمی ساخته نشده است.</p>
          ) : data.forms.map((form) => (
            <div key={form.id} className="rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <b>{form.title}</b>
                <Badge variant="secondary">{TARGET_LABELS[form.targetType ?? ''] ?? form.targetType ?? 'نامشخص'}</Badge>
                <Badge variant={form.status === 'PUBLISHED' ? 'success' : 'secondary'}>
                  {form.status === 'PUBLISHED' ? 'منتشرشده' : 'پیش‌نویس'}
                </Badge>
                {!form.editable ? <Badge variant="outline">سراسری — فقط خواندنی</Badge> : null}
                <span className="text-muted-foreground">{faNumber(form.questions.length)} سؤال، {faNumber(form.assignments.length)} تخصیص</span>
                {form.editable ? (
                  <span className="ms-auto flex gap-1">
                    <Button size="sm" variant="outline" className="h-7" onClick={() => setEditForm({ id: form.id, title: form.title, targetType: form.targetType ?? 'PROFESSOR' })}>ویرایش فرم</Button>
                    <Button size="sm" variant="outline" className="h-7" onClick={() => { setEditQuestion(null); setQuestionFormId(questionFormId === form.id ? null : form.id); }}>افزودن سؤال</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-1.5 text-rose-600" disabled={deleteFormMut.isPending}
                      onClick={() => { if (window.confirm(`فرم «${form.title}» حذف شود؟`)) deleteFormMut.mutate(form.id); }}>
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  </span>
                ) : null}
              </div>
              {form.publishErrors.length > 0 ? (
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">آمادهٔ انتشار نیست: {form.publishErrors[0]}</p>
              ) : null}

              {editForm?.id === form.id ? (
                <div className="mt-2 flex flex-wrap items-end gap-2 text-[11px]">
                  <div className="w-56"><Label>عنوان</Label>
                    <Input value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} className="mt-1 h-8" />
                  </div>
                  <div className="w-44"><Label>هدف</Label>
                    <select value={editForm.targetType} onChange={(e) => setEditForm({ ...editForm, targetType: e.target.value })} className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
                      <option value="PROFESSOR">استاد</option>
                      <option value="CLASSROOM">کلاس/فضای آموزشی</option>
                    </select>
                  </div>
                  <Button size="sm" disabled={updateFormMut.isPending || !editForm.title.trim()} onClick={() => updateFormMut.mutate()}>ذخیره</Button>
                  <Button size="sm" variant="outline" onClick={() => setEditForm(null)}>انصراف</Button>
                </div>
              ) : null}

              {form.questions.length > 0 ? (
                <ul className="mt-2 space-y-1 text-[11px]">
                  {form.questions.map((q) => (
                    <li key={q.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 px-2 py-1.5">
                      <span className="font-bold">{q.questionText}</span>
                      <Badge variant="outline">{QUESTION_TYPE_LABELS[q.questionType] ?? q.questionType}</Badge>
                      <span className="text-muted-foreground">وزن {faDigits(q.weight)}</span>
                      {q.options.length > 0 ? (
                        <span className="text-muted-foreground">{q.options.map((o) => `${o.optionLabel} (${faDigits(o.scoreValue)})`).join('، ')}</span>
                      ) : null}
                      {form.editable ? (
                        <span className="ms-auto flex gap-1">
                          <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => startEditQuestion(form, q)}>ویرایش</Button>
                          <Button size="sm" variant="ghost" className="h-6 px-1.5 text-rose-600" disabled={deleteQuestionMut.isPending}
                            onClick={() => { if (window.confirm('این سؤال حذف شود؟')) deleteQuestionMut.mutate(q.id); }}>
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}

              {questionFormId === form.id && form.editable ? (
                <div className="mt-2 space-y-2 rounded-lg border border-dashed border-border p-2 text-[11px]">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-56 flex-1"><Label>متن سؤال</Label>
                      <Input value={question.questionText} onChange={(e) => setQuestion({ ...question, questionText: e.target.value })} className="mt-1 h-8" />
                    </div>
                    <div className="w-36"><Label>نوع</Label>
                      <select value={question.questionType} onChange={(e) => setQuestion({ ...question, questionType: e.target.value })} className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
                        <option value="SCALE">طیفی وزن‌دار</option>
                        <option value="SINGLE_CHOICE">چندگزینه‌ای</option>
                        <option value="TEXT">متنی</option>
                      </select>
                    </div>
                    <div className="w-20"><Label>وزن</Label>
                      <Input value={question.weight} onChange={(e) => setQuestion({ ...question, weight: e.target.value })} className="mt-1 h-8" dir="ltr" />
                    </div>
                    <div className="w-20"><Label>ترتیب</Label>
                      <Input value={question.orderIndex} onChange={(e) => setQuestion({ ...question, orderIndex: e.target.value })} className="mt-1 h-8" dir="ltr" placeholder="خودکار" />
                    </div>
                  </div>
                  {question.questionType !== 'TEXT' ? (
                    <div><Label>گزینه‌ها — هر خط «برچسب|امتیاز»</Label>
                      <textarea value={question.optionsText} onChange={(e) => setQuestion({ ...question, optionsText: e.target.value })}
                        rows={5} className="mt-1 w-full rounded-lg border border-input bg-transparent px-2 py-1.5" />
                    </div>
                  ) : null}
                  <div className="flex gap-1">
                    <Button size="sm" disabled={saveQuestionMut.isPending || !question.questionText.trim()} onClick={() => saveQuestionMut.mutate()}>
                      {editQuestion ? 'ذخیرهٔ سؤال' : 'افزودن سؤال'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => { setQuestionFormId(null); setEditQuestion(null); }}>انصراف</Button>
                  </div>
                </div>
              ) : null}

              {form.assignments.length > 0 ? (
                <ul className="mt-2 space-y-1 text-[11px]">
                  {form.assignments.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-indigo-50 px-2 py-1.5 dark:bg-indigo-950/40">
                      <span>تخصیص: {a.departmentName ?? 'همهٔ گروه‌ها'}{a.courseType ? ` — نوع درس ${a.courseType}` : ''}{a.practicalOnly ? ' — فقط عملی' : ''}</span>
                      <Button size="sm" variant="ghost" className="ms-auto h-6 px-1.5 text-rose-600" disabled={deleteAssignMut.isPending}
                        onClick={() => { if (window.confirm('این تخصیص حذف شود؟')) deleteAssignMut.mutate(a.id); }}>
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">تخصیص فرم به گروه آموزشی / نوع درس</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-2 text-[11px]">
            <div className="w-56"><Label>فرم</Label>
              <select value={assign.formId} onChange={(e) => setAssign({ ...assign, formId: e.target.value })} className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
                <option value="">— انتخاب —</option>
                {data.forms.map((f) => <option key={f.id} value={f.id}>{f.title} ({TARGET_LABELS[f.targetType ?? ''] ?? 'نامشخص'})</option>)}
              </select>
            </div>
            <div className="w-52"><Label>گروه آموزشی</Label>
              <select value={assign.departmentId} onChange={(e) => setAssign({ ...assign, departmentId: e.target.value })} className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
                <option value="">همهٔ گروه‌ها</option>
                {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <div className="w-36"><Label>نوع درس (اختیاری)</Label>
              <Input value={assign.courseType} onChange={(e) => setAssign({ ...assign, courseType: e.target.value })} className="mt-1 h-8" placeholder="مثلاً عملی" />
            </div>
            <label className="flex items-center gap-1.5 pb-1 font-bold">
              <input type="checkbox" checked={assign.practicalOnly} onChange={(e) => setAssign({ ...assign, practicalOnly: e.target.checked })} /> فقط دروس عملی
            </label>
            <Button size="sm" disabled={assignMut.isPending || !assign.formId} onClick={() => assignMut.mutate()}>ثبت تخصیص</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
