import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, LockOpen, Save, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import PanelHero from '@/components/PanelHero';
import { GradeMinutesSheet } from '@/components/print/print_studio-sheets';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber } from '@/lib/fa';
import {
  appealComponentsTotal, bonusTarget, computeClassStats, computeDistribution,
  DEFAULT_RUBRIC, isRubricValid, rubricTotal, RUBRIC_PRESETS, type RubricWeights,
} from '@/lib/grades-core';
import {
  computeGradeFromComponents,
  finalizeGrades,
  getGrades,
  requestGradeFinalizeOTP,
  requestUnfinalize,
  resolveAppeal,
  saveGrade,
  saveGradeComponent,
  submitGradesTemporary,
  type GradeComponentField,
  type GradeOffering,
  type GradeStudent,
} from '@/lib/professor-api';

// ═══ Professor gradebook — port of professor/grades ═══

const STATUS_FA: Record<string, string> = {
  PENDING: 'بدون نمره',
  DRAFT: 'پیش‌نویس',
  TEMPORARY: 'موقت',
  FINALIZED: 'نهایی',
  APPEALED: 'اعتراض',
};

const FIELDS: { key: GradeComponentField; label: string; rubric: string }[] = [
  { key: 'midtermScore', label: 'میان‌ترم', rubric: 'midterm' },
  { key: 'homeworkScore', label: 'تکالیف', rubric: 'homework' },
  { key: 'participationScore', label: 'فعالیت', rubric: 'participation' },
  { key: 'practicalScore', label: 'عملی', rubric: 'practical' },
  { key: 'finalExamScore', label: 'پایان‌ترم', rubric: 'finalExam' },
];

const CO_FIELDS: { key: GradeComponentField; label: string }[] = [
  { key: 'theoryProfScore', label: 'نمرهٔ استاد تئوری' },
  { key: 'labProfScore', label: 'نمرهٔ استاد عملی' },
];

function StudentRow({
  offering,
  rubric,
  student,
  disabled,
  onSave,
  onSaveComponent,
  onCompute,
}: {
  offering: GradeOffering;
  rubric: RubricWeights;
  student: GradeStudent;
  disabled: boolean;
  onSave: (value: number | null) => void;
  onSaveComponent: (field: GradeComponentField, value: number | null) => void;
  onCompute: () => void;
}) {
  const [value, setValue] = useState(student.gradeValue == null ? '' : String(student.gradeValue));
  const [open, setOpen] = useState(false);
  // Components are server-persisted (0143); local state only mirrors inputs.
  const [components, setComponents] = useState<Partial<Record<GradeComponentField, string>>>({});

  useEffect(() => {
    setValue(student.gradeValue == null ? '' : String(student.gradeValue));
  }, [student.gradeValue]);

  useEffect(() => {
    const next: Partial<Record<GradeComponentField, string>> = {};
    for (const f of [...FIELDS, ...CO_FIELDS]) {
      const v = student[f.key];
      next[f.key] = v == null ? '' : String(v);
    }
    setComponents(next);
  }, [student]);

  const total = useMemo(() => {
    if (offering.isCoTaught) return null;
    let sum = 0;
    let seen = false;
    for (const f of FIELDS) {
      const raw = components[f.key];
      if (raw === undefined || raw === '') continue;
      const v = Number(raw);
      if (Number.isNaN(v)) continue;
      const cap = (rubric as unknown as Record<string, number>)[f.rubric] ?? 20;
      sum += Math.min(Math.max(0, v), cap);
      seen = true;
    }
    return seen ? Math.min(20, Math.round(sum * 100) / 100) : null;
  }, [components, offering.isCoTaught, rubric]);

  function commit() {
    const raw = value.trim();
    if (raw === '') {
      onSave(null);
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 20) return;
    onSave(Math.round(n * 100) / 100);
  }

  function commitComponent(field: GradeComponentField) {
    const raw = (components[field] ?? '').trim();
    if (raw === '') {
      if (student[field] != null) onSaveComponent(field, null);
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 20) return;
    const rounded = Math.round(n * 100) / 100;
    if (student[field] !== rounded) onSaveComponent(field, rounded);
  }

  const fields = offering.isCoTaught ? CO_FIELDS.map((f) => ({ ...f, rubric: '' })) : FIELDS;

  return (
    <>
      <tr className="border-b border-border/50 last:border-0">
        <td className="p-2 font-mono text-[10px] text-muted-foreground" dir="ltr">{student.studentCode}</td>
        <td className="p-2 font-semibold">{student.fullName}</td>
        <td className="p-2 text-center">
          <Input
            value={value}
            disabled={disabled}
            onChange={(e) => setValue(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className="mx-auto h-8 w-20 text-center font-mono"
            placeholder="—"
            inputMode="decimal"
          />
        </td>
        <td className="p-2 text-center">
          <Badge variant={student.status === 'FINALIZED' ? 'default' : 'secondary'} className="text-[10px]">
            {STATUS_FA[student.status] ?? student.status}
          </Badge>
        </td>
        <td className="p-2 text-center">
          <button type="button" className="text-[11px] font-bold text-primary hover:underline" onClick={() => setOpen((v) => !v)}>
            {open ? 'بستن ریزبارم' : 'ریزبارم'}
          </button>
        </td>
      </tr>
      {open ? (
        <tr className="border-b border-border/50 bg-muted/30">
          <td colSpan={5} className="p-2">
            <div className="flex flex-wrap items-end gap-2">
              {fields.map((f) => {
                const cap = offering.isCoTaught
                  ? 20
                  : ((rubric as unknown as Record<string, number>)[f.rubric] ?? 0);
                const partnerField = offering.isCoTaught && (
                  (offering.coTaughtRole === 'THEORY' && f.key === 'labProfScore')
                  || (offering.coTaughtRole === 'LAB' && f.key === 'theoryProfScore'));
                return (
                  <div key={f.key} className="w-24">
                    <label className="block text-[10px] font-bold text-muted-foreground">{f.label} (از {faNumber(cap)})</label>
                    <Input
                      type="number"
                      min={0}
                      max={20}
                      step="0.25"
                      disabled={disabled || partnerField}
                      value={components[f.key] ?? ''}
                      onChange={(e) => setComponents((prev) => ({ ...prev, [f.key]: e.target.value }))}
                      onBlur={() => commitComponent(f.key)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      className="mt-1 h-7 text-center text-xs"
                    />
                  </div>
                );
              })}
              <div className="ms-auto flex items-end gap-2">
                {!offering.isCoTaught ? (
                  <span className="rounded-lg bg-secondary px-2.5 py-1.5 font-mono text-xs font-black">
                    جمع: {total == null ? '—' : faNumber(total)}
                  </span>
                ) : null}
                <Button size="sm" variant="outline" disabled={disabled} onClick={onCompute}>
                  محاسبهٔ نمرهٔ نهایی از اجزا
                </Button>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

export function ProfessorGradesPage() {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: ['professor-grades'], queryFn: getGrades, staleTime: 20_000 });
  const [offeringID, setOfferingID] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [unfinalizeOpen, setUnfinalizeOpen] = useState(false);
  const [unfinalizeReason, setUnfinalizeReason] = useState('');
  const [appealDraft, setAppealDraft] = useState<Record<number, {
    grade: string; reply: string; components: Partial<Record<keyof RubricWeights, string>>;
  }>>({});
  // Rubric is client-side (as in Next); seeded from the offering rubric.
  const [rubricByOffering, setRubricByOffering] = useState<Record<number, RubricWeights>>({});

  useEffect(() => {
    if (data && offeringID == null) setOfferingID(data.offerings[0]?.id ?? null);
  }, [data, offeringID]);

  const offering = data?.offerings.find((o) => o.id === offeringID) ?? data?.offerings[0];
  const refresh = () => qc.invalidateQueries({ queryKey: ['professor-grades'] });

  const saveMut = useMutation({
    mutationFn: ({ studentId, value }: { studentId: number; value: number | null }) => saveGrade(offering!.id, studentId, value),
    onSuccess: async () => {
      setMsg('نمره ذخیره شد.');
      await refresh();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const componentMut = useMutation({
    mutationFn: ({ studentId, field, value }: { studentId: number; field: GradeComponentField; value: number | null }) =>
      saveGradeComponent(offering!.id, studentId, field, value, offering!.isCoTaught, offering!.coTaughtRole),
    onSuccess: async () => {
      setMsg('جزء نمره ذخیره و نمرهٔ نهایی بازمحاسبه شد (پیش‌نویس).');
      await refresh();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const computeMut = useMutation({
    mutationFn: ({ studentId }: { studentId: number }) => computeGradeFromComponents(offering!.id, studentId),
    onSuccess: async (r) => {
      setMsg(r.message);
      await refresh();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const tempMut = useMutation({
    mutationFn: () => submitGradesTemporary(offering!.id),
    onSuccess: async (message) => {
      setMsg(message);
      await refresh();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const otpMut = useMutation({
    mutationFn: () => requestGradeFinalizeOTP(offering!.id),
    onSuccess: (r) => {
      setDevOtp(r.devOtp ?? null);
      setFinalizeOpen(true);
      setMsg('کد تأیید صادر شد.');
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const finalizeMut = useMutation({
    mutationFn: () => finalizeGrades(offering!.id, otp),
    onSuccess: async () => {
      setMsg('نمرات نهایی شد.');
      setFinalizeOpen(false);
      setOtp('');
      setDevOtp(null);
      await refresh();
      await qc.invalidateQueries({ queryKey: ['professor-dashboard'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const unfinalizeMut = useMutation({
    mutationFn: () => requestUnfinalize(offering!.id, unfinalizeReason),
    onSuccess: async () => {
      setMsg('درخواست بازگشایی ثبت شد و در انتظار تصمیم مدیر است.');
      setUnfinalizeOpen(false);
      setUnfinalizeReason('');
      await refresh();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const appealMut = useMutation({
    mutationFn: ({ appealId, decision }: { appealId: number; decision: 'ACCEPTED' | 'REJECTED' }) => {
      const draft = appealDraft[appealId] ?? { grade: '', reply: '', components: {} };
      const compTotal = appealComponentsTotal(draft.components);
      const num = (v: string | undefined) =>
        v === undefined || v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
      return resolveAppeal({
        appealId,
        decision,
        newGrade: decision === 'ACCEPTED'
          ? (compTotal ?? (draft.grade.trim() !== '' ? Number(draft.grade) : null))
          : null,
        reply: draft.reply,
        components: decision === 'ACCEPTED' && compTotal != null ? {
          midtermScore: num(draft.components.midterm),
          homeworkScore: num(draft.components.homework),
          participationScore: num(draft.components.participation),
          practicalScore: num(draft.components.practical),
          finalExamScore: num(draft.components.finalExam),
        } : null,
      });
    },
    onSuccess: async () => {
      setMsg('نتیجهٔ اعتراض ثبت شد.');
      await refresh();
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const bonusMut = useMutation({
    mutationFn: async () => {
      const off = offering!;
      const rubric = rubricByOffering[off.id] ?? off.rubric;
      let changed = 0;
      for (const st of off.students) {
        const t = bonusTarget(st, off, rubric, 0.5);
        if (st[t.field] !== t.value) {
          // Sequential saves: each persists + server recomputes the final.
          await saveGradeComponent(off.id, st.studentId, t.field, t.value,
            off.isCoTaught, off.coTaughtRole);
          changed++;
        }
      }
      return changed;
    },
    onSuccess: async (changed) => {
      setMsg(`✨ ارفاق گروهی (+۰٫۵) برای ${faNumber(changed)} دانشجو اعمال و ذخیره شد.`);
      await refresh();
    },
    onError: (e: Error) => setMsg(e.message),
  });

  if (isLoading) {
    return <div className="space-y-4"><Skeleton className="h-24 w-full" /><Skeleton className="h-96 w-full" /></div>;
  }
  if (isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت دفترچهٔ نمرات ناموفق بود.</CardContent></Card>;
  }
  if (data.offerings.length === 0) {
    return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">در نیمسال انتخاب‌شده درسی به شما تخصیص نیافته است.</CardContent></Card>;
  }

  const locked = offering?.isFinalized ?? false;
  const appealsOpen = offering?.appeals.filter((a) => a.status === 'OPEN') ?? [];
  const rubric: RubricWeights = offering
    ? (rubricByOffering[offering.id] ?? offering.rubric) : DEFAULT_RUBRIC;
  const setRubric = (r: RubricWeights) => {
    if (offering) setRubricByOffering((prev) => ({ ...prev, [offering.id]: r }));
  };
  const grades = offering?.students.map((st) => st.gradeValue) ?? [];
  const stats = computeClassStats(grades);
  const dist = computeDistribution(grades);
  const gradedCount = grades.filter((g) => g != null).length;

  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo" icon="📊" eyebrow="کارتابل استاد"
        title="نمرات و بارم‌بندی"
        subtitle="ثبت و مشاهدهٔ نمرات دانشجویان دروسِ نیمسال جاری"
      />
      {/* بنر راهنمای بالای صفحهٔ نمرات: ترم، تعداد دروس و درس فعال */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
          {data.professor.name} · {data.term.title || '—'}
          {offering?.gradeDeadline ? ` · مهلت ثبت: ${faDigits(offering.gradeDeadline.slice(0, 10))}` : ''}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
          <span>تعداد دروس این نیمسال: <b className="text-slate-800 dark:text-slate-100">{faNumber(data.offerings.length)}</b></span>
          <span>{faNumber(offering?.students.length ?? 0)} دانشجو · {offering?.isFinalized ? 'نهایی‌شده' : 'قابل ویرایش'}</span>
          {offering ? (
            <span>درس فعال: <b className="text-indigo-700 dark:text-indigo-300">{offering.title}</b></span>
          ) : null}
        </div>
      </div>

      {msg ? <div className="rounded-xl border border-border bg-card px-4 py-2 text-xs shadow-xs">{msg}</div> : null}

      <div className="flex flex-wrap gap-2">
        {data.offerings.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => {
              setOfferingID(o.id);
              setMsg(null);
            }}
            className={`rounded-xl border px-3 py-2 text-right text-xs shadow-xs transition ${offering?.id === o.id ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-primary/40'}`}
          >
            <span className="flex items-center gap-1.5 font-black">
              <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px]" dir="ltr">{o.code}</span>
              {o.title}
              {o.isFinalized ? <Lock className="size-3 text-emerald-600" aria-hidden /> : null}
            </span>
            <span className="mt-1 block text-[10px] text-muted-foreground">
              گروه {faNumber(o.groupNumber)} · {faNumber(o.students.length)} دانشجو
            </span>
          </button>
        ))}
      </div>

      {offering ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={locked || tempMut.isPending} onClick={() => tempMut.mutate()}>
              <Save className="size-4" aria-hidden /> ثبت موقت نمرات
            </Button>
            <Button size="sm" variant="outline" disabled={locked || bonusMut.isPending}
              onClick={() => {
                if (window.confirm('آیا از افزودن ۰٫۵ نمره ارفاق/تشویقی به تمامی دانشجویان مطمئن هستید؟')) {
                  bonusMut.mutate();
                }
              }}>
              ✨ ارفاق گروهی (+۰٫۵ نمره)
            </Button>
            <Button size="sm" disabled={locked || otpMut.isPending} onClick={() => otpMut.mutate()}>
              <ShieldCheck className="size-4" aria-hidden /> نهایی‌سازی با کد تأیید
            </Button>
            {locked ? (
              <Button size="sm" variant="outline" onClick={() => setUnfinalizeOpen(true)}>
                <LockOpen className="size-4" aria-hidden /> درخواست بازگشایی
              </Button>
            ) : null}
            {offering.isCoTaught ? (
              <Badge variant="outline" className="text-[10px]">
                درس مشترک — نقش شما: {offering.coTaughtRole === 'LAB' ? 'عملی' : 'تئوری'}
                {offering.coPartnerName ? ` · همکار: ${offering.coPartnerName}` : ''}
              </Badge>
            ) : null}
          </div>

          {locked ? (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
              <Lock className="size-4" aria-hidden />
              نمرات این درس نهایی شده است{offering.finalizedAt ? ` (${faDigits(offering.finalizedAt.slice(0, 10))})` : ''}. تغییر فقط پس از تأیید بازگشایی توسط مدیر.
            </div>
          ) : null}

          {finalizeOpen ? (
            <Card className="border-2 border-indigo-300 bg-indigo-50/50 dark:border-indigo-800 dark:bg-indigo-950/30">
              <CardContent className="flex flex-wrap items-center gap-2 p-4">
                <p className="text-xs font-bold">کد ۶ رقمی ارسال‌شده را وارد کنید:</p>
                <Input value={otp} onChange={(e) => setOtp(e.target.value)} className="h-8 max-w-36 text-center font-mono" inputMode="numeric" />
                <Button size="sm" disabled={finalizeMut.isPending || otp.trim().length < 4} onClick={() => finalizeMut.mutate()}>قفل نهایی</Button>
                <Button size="sm" variant="outline" onClick={() => setFinalizeOpen(false)}>انصراف</Button>
                {devOtp ? <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300">کد توسعه: <b className="font-mono" dir="ltr">{devOtp}</b></span> : null}
              </CardContent>
            </Card>
          ) : null}

          {unfinalizeOpen ? (
            <Card className="border-2 border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/30">
              <CardContent className="flex flex-wrap items-center gap-2 p-4">
                <p className="text-xs font-bold">دلیل بازگشایی:</p>
                <Input value={unfinalizeReason} onChange={(e) => setUnfinalizeReason(e.target.value)} className="h-8 max-w-80 text-xs" placeholder="مثلاً اشتباه در ثبت نمرهٔ یک دانشجو" />
                <Button size="sm" disabled={unfinalizeMut.isPending || unfinalizeReason.trim().length < 5} onClick={() => unfinalizeMut.mutate()}>ثبت درخواست</Button>
                <Button size="sm" variant="outline" onClick={() => setUnfinalizeOpen(false)}>انصراف</Button>
              </CardContent>
            </Card>
          ) : null}

          {!offering.isCoTaught ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">🧮 بارم‌بندی (جمع باید ۲۰ باشد)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {RUBRIC_PRESETS.map((preset) => (
                    <Button key={preset.key} size="sm" variant="outline"
                      onClick={() => setRubric(preset.rubric)}>
                      {preset.label}
                    </Button>
                  ))}
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  {FIELDS.map((f) => {
                    const key = f.rubric as keyof RubricWeights;
                    return (
                      <div key={f.key} className="w-24">
                        <label className="block text-[10px] font-bold text-muted-foreground">{f.label}</label>
                        <Input type="number" min={0} max={20} step="0.5"
                          value={rubric[key]}
                          onChange={(e) => setRubric({
                            ...rubric, [key]: Number(e.target.value) || 0,
                          })}
                          className="mt-1 h-7 text-center text-xs" />
                      </div>
                    );
                  })}
                  <span className={`rounded-lg px-2.5 py-1.5 text-xs font-black ${
                    isRubricValid(rubric)
                      ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                    جمع: {faNumber(rubricTotal(rubric))} از ۲۰
                    {isRubricValid(rubric) ? ' ✓' : ' — بارم نامعتبر'}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  بارم سقف ریزبارم و ارفاق را تعیین می‌کند؛ نمره‌های اجزا در سرور ذخیره می‌شوند.
                </p>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">📊 تحلیل آماری و توزیع فراوانی نمرات</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl bg-emerald-50 p-3 text-center dark:bg-emerald-950">
                  <div className="text-xl font-black text-emerald-800 dark:text-emerald-200">{faNumber(stats.passed)}</div>
                  <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">تعداد قبول</div>
                </div>
                <div className="rounded-xl bg-rose-50 p-3 text-center dark:bg-rose-950">
                  <div className="text-xl font-black text-rose-800 dark:text-rose-200">{faNumber(stats.failed)}</div>
                  <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300">تعداد مردود</div>
                </div>
                <div className="rounded-xl bg-sky-50 p-3 text-center dark:bg-sky-950">
                  <div className="text-xl font-black text-sky-800 dark:text-sky-200">
                    {gradedCount > 0 ? faNumber(stats.average) : '—'}
                  </div>
                  <div className="text-[11px] font-bold text-sky-700 dark:text-sky-300">میانگین کلاس</div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 text-center dark:bg-slate-900">
                  <div className="text-xl font-black">{faNumber(offering.students.length)}</div>
                  <div className="text-[11px] font-bold text-muted-foreground">تعداد دانشجو</div>
                </div>
              </div>
              {gradedCount === 0 ? (
                <p className="rounded-xl border border-dashed p-3 text-center text-xs text-muted-foreground">
                  هنوز نمره‌ای ثبت نشده است؛ توزیعی برای نمایش وجود ندارد.
                </p>
              ) : null}
              {([
                ['عالی', '۱۷ تا ۲۰', dist.excellent, 'bg-emerald-500'],
                ['خوب', '۱۴ تا ۱۶٫۹۹', dist.good, 'bg-sky-500'],
                ['قابل قبول', '۱۰ تا ۱۳٫۹۹', dist.fair, 'bg-amber-500'],
                ['مردود', 'کمتر از ۱۰', dist.fail, 'bg-rose-500'],
              ] as const).map(([label, range, count, color]) => (
                <div key={label} className="flex items-center gap-3 text-xs">
                  <div className="w-28 font-bold">{label} <span className="text-muted-foreground">({range})</span></div>
                  <div className="h-4 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className={`h-full ${color} transition-all`}
                      style={{ width: `${Math.min(100, (count / Math.max(1, gradedCount)) * 100)}%` }} />
                  </div>
                  <div className="w-8 text-center font-black">{faNumber(count)}</div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">فهرست دانشجویان</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full border-collapse text-right text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                    <th className="p-2">شمارهٔ دانشجویی</th>
                    <th className="p-2">نام</th>
                    <th className="p-2 text-center">نمره (از ۲۰)</th>
                    <th className="p-2 text-center">وضعیت</th>
                    <th className="p-2 text-center">ریزبارم</th>
                  </tr>
                </thead>
                <tbody>
                  {offering.students.map((st) => (
                    <StudentRow
                      key={st.studentId}
                      offering={offering}
                      rubric={rubric}
                      student={st}
                      disabled={locked || saveMut.isPending || componentMut.isPending || computeMut.isPending}
                      onSave={(value) => saveMut.mutate({ studentId: st.studentId, value })}
                      onSaveComponent={(field, value) => componentMut.mutate({ studentId: st.studentId, field, value })}
                      onCompute={() => computeMut.mutate({ studentId: st.studentId })}
                    />
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {appealsOpen.length > 0 ? (
            <Card className="border-amber-300 dark:border-amber-800">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <TriangleAlert className="size-4 text-amber-500" aria-hidden /> اعتراض‌های باز ({faNumber(appealsOpen.length)})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {appealsOpen.map((a) => {
                  const appealStudent = offering.students.find((st) => st.studentId === a.studentId);
                  const draft = appealDraft[a.id] ?? {
                    grade: a.currentGrade == null ? '' : String(a.currentGrade),
                    reply: '',
                    components: Object.fromEntries(FIELDS.map((f) => [
                      f.rubric,
                      appealStudent?.[f.key] == null ? '' : String(appealStudent[f.key]),
                    ])) as Partial<Record<keyof RubricWeights, string>>,
                  };
                  const compTotal = appealComponentsTotal(draft.components);
                  return (
                    <div key={a.id} className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/40 p-3 text-xs dark:border-amber-900 dark:bg-amber-950/20">
                      <p className="font-bold">
                        {a.fullName} <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">{a.studentCode}</span>
                        {a.currentGrade != null ? ` — نمرهٔ فعلی: ${faNumber(a.currentGrade)}` : ''}
                      </p>
                      <p className="text-muted-foreground">{a.studentMessage || '—'}</p>
                      {!offering.isCoTaught ? (
                        <div className="flex flex-wrap items-end gap-2">
                          {FIELDS.map((f) => {
                            const key = f.rubric as keyof RubricWeights;
                            return (
                              <div key={f.key} className="w-24">
                                <label className="block text-[10px] font-bold text-muted-foreground">
                                  {f.label} (از {faNumber(DEFAULT_RUBRIC[key])})
                                </label>
                                <Input type="number" min={0} step="0.25"
                                  value={draft.components[key] ?? ''}
                                  onChange={(e) => setAppealDraft((prev) => ({
                                    ...prev,
                                    [a.id]: {
                                      ...draft,
                                      components: { ...draft.components, [key]: e.target.value },
                                    },
                                  }))}
                                  className="mt-1 h-7 text-center text-xs" />
                              </div>
                            );
                          })}
                          <span className="rounded-lg bg-secondary px-2.5 py-1.5 font-mono text-xs font-black">
                            جمع ریزبارم: {compTotal == null ? '—' : faNumber(compTotal)}
                          </span>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          value={draft.grade}
                          onChange={(e) => setAppealDraft((prev) => ({ ...prev, [a.id]: { ...draft, grade: e.target.value } }))}
                          placeholder="نمرهٔ جدید"
                          className="h-7 max-w-28 text-center text-xs"
                          inputMode="decimal"
                        />
                        <Input
                          value={draft.reply}
                          onChange={(e) => setAppealDraft((prev) => ({ ...prev, [a.id]: { ...draft, reply: e.target.value } }))}
                          placeholder="پاسخ به دانشجو (حداقل ۵ نویسه)"
                          className="h-7 max-w-80 text-xs"
                        />
                        <Button size="sm" onClick={() => appealMut.mutate({ appealId: a.id, decision: 'ACCEPTED' })}>پذیرش</Button>
                        <Button size="sm" variant="outline" onClick={() => appealMut.mutate({ appealId: a.id, decision: 'REJECTED' })}>رد</Button>
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}
        </>
      ) : null}
      {offering ? <GradeMinutesSheet offering={offering} termTitle={data.term.title || ''} professorName={data.professor.name} universityTitle="" /> : null}
    </div>
  );
}
