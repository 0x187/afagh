import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  deleteTermProfile,
  deleteTermRate,
  getStaffEvaluation,
  getTermProfiles,
  getTermRates,
  saveTermProfile,
  saveTermRate,
  submitStaffEvaluation,
} from '@/lib/edu-api';
import { faDigits, faNumber, faRial, toEnDigits } from '@/lib/fa';

// ═══ Evaluation sources/staff (0177) — port of admin/evaluation-staff.
// Plus term rates/profiles (0154/0155) cards for the payroll page. ═══

const FORM_DEFS = [
  {
    targetType: 'PROFESSOR', title: 'ارزشیابی استاد',
    questions: [
      { key: 'profMastery', questionText: 'تسلط علمی و تسلط بر محتوای درس' },
      { key: 'profTeachingSkill', questionText: 'مهارت تدریس و انتقال مطالب' },
      { key: 'profDiscipline', questionText: 'نظم و پایبندی به برنامهٔ کلاس' },
      { key: 'profRespect', questionText: 'احترام و رفتار مناسب با دانشجویان' },
    ],
  },
  {
    targetType: 'CLASSROOM', title: 'ارزشیابی امکانات کلاس',
    questions: [
      { key: 'roomProjector', questionText: 'کیفیت ویدئوپروژکتور و تجهیزات سمعی‌بصری' },
      { key: 'roomAirCondition', questionText: 'وضعیت تهویه و سیستم سرمایش/گرمایش' },
      { key: 'roomLighting', questionText: 'کیفیت روشنایی و دید کلاس' },
      { key: 'roomCleanliness', questionText: 'نظافت و وضعیت صندلی‌ها و کلاس' },
    ],
  },
] as const;

const OPTION_LABELS: Record<number, string> = {
  1: 'خیلی کم', 2: 'کم', 3: 'متوسط', 4: 'زیاد', 5: 'خیلی زیاد',
};

function faDateTime(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminEvaluationStaffPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const periodParam = Number(searchParams.get('periodId') ?? '') || undefined;
  const offeringParam = Number(searchParams.get('offeringId') ?? '') || undefined;
  const sourceParam = searchParams.get('source') ?? undefined;
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['evaluation-staff', periodParam, offeringParam, sourceParam],
    queryFn: () => getStaffEvaluation(periodParam, offeringParam, sourceParam),
    staleTime: 30_000,
  });
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [periodId, setPeriodId] = useState('');
  const [offeringId, setOfferingId] = useState('');
  const [source, setSource] = useState<'VICE_EDU' | 'DEP_HEAD'>('VICE_EDU');
  const [comment, setComment] = useState('');
  const [scores, setScores] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const form of FORM_DEFS) for (const q of form.questions) init[q.key] = 3;
    return init;
  });
  const [reportPeriod, setReportPeriod] = useState('');
  const [reportOffering, setReportOffering] = useState('');

  useEffect(() => {
    if (!data) return;
    setPeriodId(String(data.selectedPeriodId || ''));
    setOfferingId(String(data.selectedOfferingId || ''));
    setSource(data.defaultSource === 'DEP_HEAD' ? 'DEP_HEAD' : 'VICE_EDU');
    setReportPeriod(String(data.selectedPeriodId || ''));
    setReportOffering(String(data.selectedOfferingId || ''));
  }, [data]);

  const submitMut = useMutation({
    mutationFn: () => submitStaffEvaluation({
      periodId: Number(periodId), offeringId: Number(offeringId), source,
      payload: { ...scores, comment },
    }),
    onSuccess: async (message) => {
      setMsg({ kind: 'ok', text: message });
      setSearchParams({ periodId, offeringId, source });
      await qc.invalidateQueries({ queryKey: ['evaluation-staff'] });
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="py-8 text-center text-sm font-bold">
        {(error as Error | null)?.message ?? 'خطا در بارگذاری ارزشیابی همکاران'}
      </CardContent></Card>
    );
  }
  const report = data.report;

  return (
    <div className="space-y-4">
      <Card><CardContent className="p-4">
        <h1 className="text-lg font-black">ورودی ارزشیابی همکاران</h1>
        <p className="mt-1 text-xs leading-6 text-muted-foreground">
          این صفحه برای ثبت ارزشیابی توسط معاون آموزش/مدیر گروه است. هویت پاسخ‌دهنده محرمانه است و در هیچ بخشی نمایش داده نمی‌شود.
        </p>
        <div className="mt-2 text-xs">
          <span className="font-bold">وضعیت پنجره ارزشیابی: </span>
          <span className={data.window.open ? 'text-emerald-700' : 'text-amber-700'}>{data.window.message}</span>
        </div>
      </CardContent></Card>

      {msg ? (
        <p className={`rounded-xl p-3 text-sm ${msg.kind === 'ok'
          ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          {msg.kind === 'ok' ? '✓ ' : '⚠ '}{msg.text}
        </p>
      ) : null}

      <Card><CardContent className="space-y-4 p-4">
        <h2 className="text-sm font-bold">ثبت ارزشیابی همکاران</h2>
        <p className="text-xs text-muted-foreground">هویت پاسخ‌دهنده در هیچ گزارشی نمایش داده نمی‌شود.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-xs font-bold">
            <span className="block">دوره ارزشیابی</span>
            <select value={periodId} onChange={(e) => setPeriodId(e.target.value)} required
              className="w-full rounded-lg border border-input bg-transparent px-2 py-1.5 text-xs">
              <option value="">انتخاب کنید</option>
              {data.periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-bold">
            <span className="block">ارائه درسی</span>
            <select value={offeringId} onChange={(e) => setOfferingId(e.target.value)} required
              className="w-full rounded-lg border border-input bg-transparent px-2 py-1.5 text-xs">
              <option value="">انتخاب کنید</option>
              {data.offerings.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-bold">
            <span className="block">منبع پاسخ</span>
            <select value={source} onChange={(e) => setSource(e.target.value as 'VICE_EDU' | 'DEP_HEAD')}
              className="w-full rounded-lg border border-input bg-transparent px-2 py-1.5 text-xs">
              <option value="VICE_EDU">معاون آموزش</option>
              <option value="DEP_HEAD">مدیر گروه</option>
            </select>
          </label>
        </div>

        {FORM_DEFS.map((form) => (
          <div key={form.targetType} className="rounded-xl border border-border bg-muted/30 p-3">
            <h3 className="mb-2 text-xs font-bold">{form.title}</h3>
            <div className="space-y-3">
              {form.questions.map((q) => (
                <div key={q.key} className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
                  <label className="text-xs" htmlFor={`q-${q.key}`}>{q.questionText}</label>
                  <select id={`q-${q.key}`} value={scores[q.key] ?? 3}
                    onChange={(e) => setScores((prev) => ({ ...prev, [q.key]: Number(e.target.value) }))}
                    className="rounded-lg border border-input bg-card px-2 py-1.5 text-xs">
                    {[1, 2, 3, 4, 5].map((score) => (
                      <option key={score} value={score}>{faDigits(String(score))} — {OPTION_LABELS[score]}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        ))}

        <label className="block space-y-1 text-xs font-bold">
          <span className="block">نظر متنی (اختیاری)</span>
          <textarea value={comment} onChange={(e) => setComment(e.target.value)}
            maxLength={2000} rows={3} placeholder="نظر خود را بنویسید..."
            className="w-full rounded-lg border border-input bg-transparent px-2 py-1.5 text-xs" />
        </label>

        <div className="flex items-center gap-2">
          <Button size="sm" disabled={submitMut.isPending || !periodId || !offeringId}
            onClick={() => submitMut.mutate()}>
            ثبت ارزشیابی
          </Button>
          <span className="text-[10px] text-muted-foreground">ثبت تکراری برای همان دوره/ارائه/منبع مجاز نیست.</span>
        </div>
      </CardContent></Card>

      <Card><CardContent className="p-4">
        <h2 className="text-sm font-bold">گزارش چندمنبعی ارزشیابی</h2>
        <p className="mt-1 text-xs text-muted-foreground">تفکیک نتایج به‌صورت ناشناس بر اساس منبع (بدون نمایش هویت پاسخ‌دهنده).</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-xs font-bold">
            <span className="block">دوره</span>
            <select value={reportPeriod} onChange={(e) => setReportPeriod(e.target.value)}
              className="w-full rounded-lg border border-input bg-transparent px-2 py-1.5 text-xs">
              {data.periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-bold">
            <span className="block">ارائه درسی</span>
            <select value={reportOffering} onChange={(e) => setReportOffering(e.target.value)}
              className="w-full rounded-lg border border-input bg-transparent px-2 py-1.5 text-xs">
              {data.offerings.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <div className="flex items-end">
            <Button size="sm" variant="secondary"
              onClick={() => setSearchParams({ periodId: reportPeriod, offeringId: reportOffering, source })}>
              نمایش گزارش
            </Button>
          </div>
        </div>

        {report ? (
          <div className="mt-4 space-y-3">
            <div className="text-xs">
              <span className="font-bold">ارائه انتخاب‌شده: </span>{report.offeringLabel}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-right text-muted-foreground">
                    <th className="p-2">منبع</th>
                    <th className="p-2">تعداد پاسخ‌دهنده (ناشناس)</th>
                    <th className="p-2">تعداد پاسخ</th>
                    <th className="p-2">میانگین امتیاز</th>
                    <th className="p-2">وزن منبع</th>
                  </tr>
                </thead>
                <tbody>
                  {report.breakdown.map((row) => (
                    <tr key={row.source} className="border-b border-border/50 last:border-0">
                      <td className="p-2 font-bold">{row.sourceLabel}</td>
                      <td className="p-2">{faNumber(row.respondentCount)}</td>
                      <td className="p-2">{faNumber(row.responseCount)}</td>
                      <td className="p-2">{row.averageScore == null ? '—' : faDigits(row.averageScore.toFixed(2))}</td>
                      <td className="p-2">
                        {faDigits(row.weight.toFixed(2))}
                        {row.isDefaultWeight ? <span className="text-[10px] text-muted-foreground"> (پیش‌فرض)</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {report.triangulation.available ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                  <span>
                    <span className="font-bold">نمرهٔ ترکیبی (مثلث‌سازی): </span>
                    {report.triangulation.finalScore == null ? '—' : faDigits(report.triangulation.finalScore.toFixed(2))}
                  </span>
                  <span>
                    <span className="font-bold">تعداد پاسخ واردشده به محاسبه: </span>
                    {faNumber(report.triangulation.totalResponses)}
                  </span>
                  <span>
                    <span className="font-bold">تفکیک ۲۰٪ بالا: </span>
                    {report.triangulation.top20Applied ? 'اعمال شده' : 'اعمال نشده'}
                  </span>
                </div>
                <p className="mt-1">{report.triangulation.note}</p>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                <span className="font-bold">وضعیت مثلث‌سازی (triangulation): </span>
                <span>مسدود (blocked) — {report.triangulation.note}</span>
              </div>
            )}
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">برای مشاهده گزارش، دوره و ارائه را انتخاب کنید.</p>
        )}
      </CardContent></Card>

      <div className="rounded-2xl border border-border bg-muted/30 p-3 text-[10px] text-muted-foreground">
        <div>نقش کاربر: {data.userRoles.join('، ')}</div>
        <div>
          دوره انتخاب‌شده: {data.selectedPeriod
            ? `${data.selectedPeriod.title} (${faDateTime(data.selectedPeriod.startDate)} تا ${faDateTime(data.selectedPeriod.endDate)})`
            : '—'}
        </div>
        <div>یادداشت فنی: گزارش چندمنبعی با هستهٔ مثلث‌سازی (evaluation-triangulation-core) محاسبه می‌شود و فقط تعداد پاسخ‌دهندگان نمایش داده می‌شود؛ هویت پاسخ‌دهنده هرگز در گزارش نمی‌آید.</div>
      </div>
    </div>
  );
}

// ── Term rates + profiles cards (0154/0155) for the payroll page ──

export function TermRatesProfilesCards() {
  const qc = useQueryClient();
  const rates = useQuery({ queryKey: ['term-rates'], queryFn: getTermRates, staleTime: 30_000 });
  const profiles = useQuery({ queryKey: ['term-profiles'], queryFn: getTermProfiles, staleTime: 30_000 });
  const [msg, setMsg] = useState<string | null>(null);
  const [rateForm, setRateForm] = useState({ id: '', academicRank: '', academicBase: '', hourlyRate: '' });
  const [profileForm, setProfileForm] = useState({ staffId: '', academicRank: '', academicBase: '' });

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ['term-rates'] });
    await qc.invalidateQueries({ queryKey: ['term-profiles'] });
  };
  const saveRate = useMutation({
    mutationFn: () => saveTermRate({
      id: rateForm.id ? Number(rateForm.id) : undefined,
      academicRank: rateForm.academicRank,
      academicBase: rateForm.academicBase,
      hourlyRate: Number(toEnDigits(rateForm.hourlyRate).replace(/[^0-9.]/g, '')),
    }),
    onSuccess: async () => {
      setMsg('نرخ ساعتی ترم ذخیره شد');
      setRateForm({ id: '', academicRank: '', academicBase: '', hourlyRate: '' });
      await invalidate();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const removeRate = useMutation({
    mutationFn: (id: number) => deleteTermRate(id),
    onSuccess: invalidate,
    onError: (e: Error) => setMsg(e.message),
  });
  const saveProfile = useMutation({
    mutationFn: () => saveTermProfile({
      staffId: Number(profileForm.staffId),
      academicRank: profileForm.academicRank || null,
      academicBase: profileForm.academicBase || null,
    }),
    onSuccess: async () => {
      setMsg('مشخصات ترمی استاد ذخیره شد');
      await invalidate();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const removeProfile = useMutation({
    mutationFn: (id: number) => deleteTermProfile(id),
    onSuccess: invalidate,
    onError: (e: Error) => setMsg(e.message),
  });

  if (rates.isLoading || profiles.isLoading) return <Skeleton className="h-40 w-full" />;
  if (rates.isError || profiles.isError || !rates.data || !profiles.data) return null;
  const staffOptions = profiles.data.staffOptions.length
    ? profiles.data.staffOptions : rates.data.staffOptions;

  return (
    <div className="space-y-4">
      {msg ? <p className="rounded-xl bg-muted p-3 text-xs font-bold">{msg}</p> : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">💰 نرخ ساعتی حق‌التدریس ترم جاری (رتبه / پایه)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            نرخ هر ترم مستقل و فقط بر اساس رتبه + پایه تعریف می‌شود؛ مبلغ = ساعت واقعی تدریس × نرخ ساعتی.
            جدول سالانه فقط پیش‌فرض است (نرخ ساعتی = نرخ هر واحد ÷ ۱۶).
          </p>
          <div className="flex flex-wrap items-end gap-2 text-[11px]">
            <div className="w-44"><label className="font-bold">رتبه</label>
              <Input className="mt-1 h-8" value={rateForm.academicRank}
                onChange={(e) => setRateForm({ ...rateForm, academicRank: e.target.value })} />
            </div>
            <div className="w-28"><label className="font-bold">پایه</label>
              <Input className="mt-1 h-8" value={rateForm.academicBase}
                onChange={(e) => setRateForm({ ...rateForm, academicBase: e.target.value })} />
            </div>
            <div className="w-44"><label className="font-bold">نرخ ساعتی (ریال)</label>
              <Input className="mt-1 h-8" dir="ltr" value={rateForm.hourlyRate}
                onChange={(e) => setRateForm({ ...rateForm, hourlyRate: e.target.value })} />
            </div>
            <Button size="sm" disabled={saveRate.isPending
              || !rateForm.academicRank.trim() || !rateForm.academicBase.trim() || !rateForm.hourlyRate.trim()}
              onClick={() => saveRate.mutate()}>
              {rateForm.id ? 'ویرایش نرخ ترمی' : 'ذخیرهٔ نرخ ترمی'}
            </Button>
            {rateForm.id ? (
              <Button size="sm" variant="outline"
                onClick={() => setRateForm({ id: '', academicRank: '', academicBase: '', hourlyRate: '' })}>
                جدید
              </Button>
            ) : null}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-right text-xs">
              <thead><tr className="border-b border-border text-muted-foreground">
                <th className="p-2">رتبه</th><th className="p-2">پایه</th>
                <th className="p-2">نرخ ساعتی</th><th className="p-2">عملیات</th>
              </tr></thead>
              <tbody>
                {rates.data.termRates.length === 0 ? (
                  <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">
                    نرخ ترمی ثبت نشده؛ پیش‌فرض سالانه اعمال می‌شود.
                  </td></tr>
                ) : rates.data.termRates.map((r) => (
                  <tr key={r.id} className="border-b border-border/50 last:border-0">
                    <td className="p-2 font-bold">{r.academicRank ?? '—'}{r.staffId ? ' (اختصاصی استاد)' : ''}</td>
                    <td className="p-2">{r.academicBase ?? '—'}</td>
                    <td className="p-2">{faRial(r.hourlyRate)}</td>
                    <td className="p-2">
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" className="h-7"
                          onClick={() => setRateForm({
                            id: String(r.id), academicRank: r.academicRank ?? '',
                            academicBase: r.academicBase ?? '', hourlyRate: String(r.hourlyRate),
                          })}>ویرایش</Button>
                        <Button size="sm" variant="ghost" className="h-7 text-rose-600"
                          disabled={removeRate.isPending} onClick={() => removeRate.mutate(r.id)}>حذف</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-muted-foreground">
            اولویت: نرخ ترمی استاد (در صورت تعریف) → نرخ ترمی رتبه+پایه → پیش‌فرض سالانه.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">🧑‍🏫 مشخصات ترمی استاد (رتبه / پایه)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            رتبه و پایه ممکن است هر ترم عوض شود؛ اینجا برای هر استاد مشخصات این نیمسال را ثبت کنید.
            اگر برای استادی سطری ثبت نشود، مقادیر از پروندهٔ استاد خوانده می‌شود.
          </p>
          <div className="flex flex-wrap items-end gap-2 text-[11px]">
            <div className="w-72"><label className="font-bold">استاد</label>
              <select value={profileForm.staffId}
                onChange={(e) => {
                  const opt = staffOptions.find((o) => String(o.staffId) === e.target.value);
                  setProfileForm((f) => ({
                    ...f, staffId: e.target.value,
                    academicRank: opt?.academicRank ?? f.academicRank,
                    academicBase: opt?.academicBase ?? f.academicBase,
                  }));
                }}
                className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2 text-xs">
                <option value="">انتخاب استاد…</option>
                {staffOptions.map((o) => (
                  <option key={o.staffId} value={o.staffId}>
                    {o.name}{o.staffCode ? ` (${o.staffCode})` : ''} — پرونده: {o.academicRank || '—'} / پایه {o.academicBase || '—'}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-44"><label className="font-bold">رتبهٔ ترمی</label>
              <Input className="mt-1 h-8" placeholder="پیش‌فرض از پرونده" value={profileForm.academicRank}
                onChange={(e) => setProfileForm({ ...profileForm, academicRank: e.target.value })} />
            </div>
            <div className="w-32"><label className="font-bold">پایهٔ ترمی</label>
              <Input className="mt-1 h-8" placeholder="پیش‌فرض از پرونده" value={profileForm.academicBase}
                onChange={(e) => setProfileForm({ ...profileForm, academicBase: e.target.value })} />
            </div>
            <Button size="sm" disabled={saveProfile.isPending || !profileForm.staffId}
              onClick={() => saveProfile.mutate()}>
              {saveProfile.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ مشخصات ترمی'}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-right text-xs">
              <thead><tr className="border-b border-border text-muted-foreground">
                <th className="p-2">استاد</th><th className="p-2">رتبهٔ ترمی</th>
                <th className="p-2">پایهٔ ترمی</th><th className="p-2 text-center">عملیات</th>
              </tr></thead>
              <tbody>
                {profiles.data.profiles.length === 0 ? (
                  <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">
                    سطری ثبت نشده؛ رتبه/پایه از پروندهٔ استاد خوانده می‌شود.
                  </td></tr>
                ) : profiles.data.profiles.map((pr) => {
                  const st = staffOptions.find((o) => o.staffId === pr.staffId);
                  return (
                    <tr key={pr.id} className="border-b border-border/50 last:border-0">
                      <td className="p-2 font-bold">{st?.name || `#${pr.staffId}`}</td>
                      <td className="p-2">{pr.academicRank || '—'}</td>
                      <td className="p-2">{pr.academicBase || '—'}</td>
                      <td className="p-2 text-center">
                        <Button size="sm" variant="ghost" className="h-7 text-rose-600"
                          disabled={removeProfile.isPending}
                          onClick={() => removeProfile.mutate(pr.id)}>حذف</Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-muted-foreground">
            اولویت: مشخصات ترمیِ ثبت‌شده → اسنپ‌شات قرارداد ترم → پروندهٔ استاد.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
