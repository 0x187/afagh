import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Armchair, CalendarRange, Gauge, Layers3, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  generateExamSeatAllocations,
  getExamPlanning,
  getExamSlotSuggestions,
  saveExamZoning,
  scheduleExamCluster,
  scheduleExamOffering,
  type ExamScheduleResult,
  type ExamSeatGenerationResult,
  type ExamSlot,
  type ExamZoning,
} from '@/lib/exam-scheduling-api';
import { faDigits, faNumber } from '@/lib/fa';

const EMPTY_ZONING = {
  globalStart: '',
  globalEnd: '',
  generalStart: '',
  generalEnd: '',
  specializedStart: '',
  specializedEnd: '',
};

const ZONING_FIELDS: { key: keyof typeof EMPTY_ZONING; label: string }[] = [
  { key: 'globalStart', label: 'شروع کلی / تحصیلات تکمیلی' },
  { key: 'globalEnd', label: 'پایان کلی' },
  { key: 'generalStart', label: 'شروع دروس عمومی و مشترک' },
  { key: 'generalEnd', label: 'پایان دروس عمومی و مشترک' },
  { key: 'specializedStart', label: 'شروع دروس تخصصی' },
  { key: 'specializedEnd', label: 'پایان دروس تخصصی' },
];

function slotText(slot: ExamSlot | null | undefined): string {
  if (!slot) return 'ثبت نشده';
  return `${faDigits(slot.date)} · ${faDigits(slot.startTime)}–${faDigits(slot.endTime)}`;
}

export function ExamSchedulingPanel({ termId, onChanged }: { termId: number; onChanged: () => Promise<void> }) {
  const qc = useQueryClient();
  const planning = useQuery({
    queryKey: ['exam-planning', termId],
    queryFn: () => getExamPlanning(termId),
    enabled: termId > 0,
    staleTime: 15_000,
  });
  const [zoning, setZoning] = useState(EMPTY_ZONING);
  const [selectedOfferingId, setSelectedOfferingId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [slot, setSlot] = useState<ExamSlot>({ date: '', startTime: '08:00', endTime: '10:00' });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [result, setResult] = useState<ExamScheduleResult | null>(null);
  const [seats, setSeats] = useState<ExamSeatGenerationResult | null>(null);

  const [zoningSource, setZoningSource] = useState('');
  const nextZoningSource = JSON.stringify(planning.data?.zoning ?? null);
  if (planning.data?.zoning && zoningSource !== nextZoningSource) {
    const z = planning.data.zoning;
    setZoningSource(nextZoningSource);
    setZoning({
      globalStart: z.globalStart,
      globalEnd: z.globalEnd,
      generalStart: z.generalStart,
      generalEnd: z.generalEnd,
      specializedStart: z.specializedStart,
      specializedEnd: z.specializedEnd,
    });
  }

  const suggestions = useQuery({
    queryKey: ['exam-slot-suggestions', termId, selectedOfferingId],
    queryFn: () => getExamSlotSuggestions(termId, selectedOfferingId as number),
    enabled: !!selectedOfferingId,
  });

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['exam-planning', termId] }),
      qc.invalidateQueries({ queryKey: ['exam-slot-suggestions', termId] }),
      onChanged(),
    ]);
  };

  const zoningMut = useMutation({
    mutationFn: () => saveExamZoning({ termId, ...zoning } satisfies ExamZoning),
    onSuccess: async () => {
      setMsg({ kind: 'ok', text: 'بازه‌های zoning امتحانات ذخیره شد.' });
      await refresh();
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const seatsMut = useMutation({
    mutationFn: () => generateExamSeatAllocations(termId),
    onSuccess: async (res) => {
      setSeats(res);
      setMsg({ kind: 'ok', text: res.message });
      await refresh();
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const scheduleMut = useMutation({
    mutationFn: async (input: { kind: 'offering' | 'cluster'; id: number; targetSlot: ExamSlot }) => {
      const payload = { termId, ...input.targetSlot };
      return input.kind === 'offering'
        ? scheduleExamOffering({ ...payload, offeringId: input.id })
        : scheduleExamCluster({ ...payload, clusterId: input.id });
    },
    onSuccess: async (res) => {
      setResult(res);
      setMsg({ kind: res.ok ? 'ok' : 'err', text: res.message });
      if (res.ok) await refresh();
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const offerings = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows = planning.data?.offerings ?? [];
    if (!needle) return rows;
    return rows.filter((o) => `${o.code} ${o.title} ${o.clusterTitle ?? ''}`.toLowerCase().includes(needle));
  }, [planning.data, query]);

  if (planning.isLoading) return <Skeleton className="h-64 w-full" />;
  if (planning.isError || !planning.data) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">برنامه‌ریزی امتحانات حضوری</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          {planning.error instanceof Error ? planning.error.message : 'دریافت برنامه‌ریزی امتحانات ناموفق بود.'}
        </CardContent>
      </Card>
    );
  }

  const data = planning.data;
  const selected = data.offerings.find((o) => o.offeringId === selectedOfferingId) ?? null;
  const canSchedule = !!slot.date && !!slot.startTime && !!slot.endTime && !scheduleMut.isPending;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <CalendarRange className="size-4 text-sky-600" aria-hidden />
            zoning و ظرفیت امتحانات حضوری — {data.termTitle}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {msg ? (
            <div className={`rounded-xl border px-3 py-2 text-xs font-bold ${msg.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'}`}>
              {msg.text}
            </div>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ZONING_FIELDS.map((field) => (
              <div key={field.key}>
                <Label>{field.label}</Label>
                <Input
                  value={zoning[field.key]}
                  onChange={(e) => setZoning({ ...zoning, [field.key]: e.target.value })}
                  className="mt-1 h-8"
                  placeholder="۱۴۰۵/۱۰/۱۵"
                />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <Button size="sm" disabled={zoningMut.isPending || Object.values(zoning).some((v) => !v)} onClick={() => zoningMut.mutate()}>
              ذخیرهٔ zoning
            </Button>
            <span>
              ظرفیت کل سالن‌ها: <b>{faNumber(data.totalCapacity)}</b> نفر در {faNumber(data.halls.length)} سالن
              {data.halls.length ? ` (${data.halls.map((h) => `${h.name}: ${faNumber(h.capacity)}`).join('، ')})` : ''}
            </span>
          </div>

          <div>
            <h3 className="mb-1 flex items-center gap-1 text-xs font-black">
              <Gauge className="size-4 text-amber-600" aria-hidden /> رادار ظرفیت
            </h3>
            {data.radar.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">هنوز اسلات امتحانی ثبت نشده است.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {data.radar.map((row) => (
                  <Badge key={`${row.date}-${row.startTime}`} variant={row.overflow ? 'destructive' : 'secondary'} className="text-[10px]">
                    {faDigits(row.date)} {faDigits(row.startTime)}–{faDigits(row.endTime)} · تقاضا {faNumber(row.demand)} / ظرفیت {faNumber(row.capacity)} · باقی {faNumber(row.remaining)}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Armchair className="size-4 text-rose-600" aria-hidden /> تولید صندلی امتحان
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <Button
              size="sm"
              disabled={seatsMut.isPending}
              onClick={() => {
                if (window.confirm('تخصیص صندلی همهٔ سشن‌های این ترم بازتولید شود؟ تخصیص قبلی سشن‌های دارای درس پاک و از نو ساخته می‌شود.')) {
                  seatsMut.mutate();
                }
              }}
            >
              {seatsMut.isPending ? 'در حال تخصیص صندلی…' : 'تولید/بازتولید صندلی همهٔ سشن‌ها'}
            </Button>
            <span>فقط دانشجویان ثبت‌نامی (REGISTERED) ارائه‌هایی که اسلات امتحانشان با سشن یکی است؛ سالن بزرگ‌تر اول پر می‌شود و شمارهٔ بلوک هر ۳۰ صندلی عوض می‌شود.</span>
          </div>
          {seats ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-right text-[11px]">
                <thead className="bg-muted/60">
                  <tr><th className="p-2">تاریخ</th><th className="p-2">ساعت شروع</th><th className="p-2">صندلی تخصیص‌یافته</th><th className="p-2">سالن استفاده‌شده</th></tr>
                </thead>
                <tbody>
                  {seats.perSession.map((row) => (
                    <tr key={row.sessionId} className="border-t border-border/50">
                      <td className="p-2">{faDigits(row.examDate)}</td>
                      <td className="p-2">{faDigits(row.startTime)}</td>
                      <td className="p-2">{faNumber(row.allocated)}</td>
                      <td className="p-2">{faNumber(row.hallsUsed)}</td>
                    </tr>
                  ))}
                  {seats.perSession.length === 0 ? (
                    <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">سشن امتحانی برای این ترم نیست.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Sparkles className="size-4 text-violet-600" aria-hidden /> انتخاب اسلات و پیشنهاد هوشمند
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-2 text-[11px]">
            <div className="w-36">
              <Label>تاریخ امتحان</Label>
              <Input value={slot.date} onChange={(e) => setSlot({ ...slot, date: e.target.value })} className="mt-1 h-8" placeholder="۱۴۰۵/۱۰/۲۰" />
            </div>
            <div className="w-36">
              <Label>شیفت استاندارد</Label>
              <select
                value={`${slot.startTime}-${slot.endTime}`}
                onChange={(e) => {
                  const [startTime, endTime] = e.target.value.split('-');
                  setSlot({ ...slot, startTime, endTime });
                }}
                className="mt-1 h-8 w-full rounded-md border border-input bg-card px-2"
              >
                {data.standardShifts.map((shift) => (
                  <option key={`${shift.startTime}-${shift.endTime}`} value={`${shift.startTime}-${shift.endTime}`}>
                    {faDigits(shift.startTime)}–{faDigits(shift.endTime)}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-24">
              <Label>شروع دستی</Label>
              <Input value={slot.startTime} onChange={(e) => setSlot({ ...slot, startTime: e.target.value })} className="mt-1 h-8" dir="ltr" />
            </div>
            <div className="w-24">
              <Label>پایان دستی</Label>
              <Input value={slot.endTime} onChange={(e) => setSlot({ ...slot, endTime: e.target.value })} className="mt-1 h-8" dir="ltr" />
            </div>
            <Button
              size="sm"
              disabled={!selected || !canSchedule}
              onClick={() => selected && scheduleMut.mutate({ kind: 'offering', id: selected.offeringId, targetSlot: slot })}
            >
              ثبت برای ارائهٔ انتخابی
            </Button>
          </div>

          {selected ? (
            <div className="rounded-xl border border-border p-3 text-[11px]">
              <b>{selected.title}</b> <span className="font-mono text-muted-foreground" dir="ltr">{selected.code}</span>
              {' '}· گروه {faNumber(selected.groupNumber)} · تقاضا {faNumber(selected.enrolledCount)}
              {' '}· بازهٔ مجاز {selected.allowedStart ? `${faDigits(selected.allowedStart)} تا ${faDigits(selected.allowedEnd ?? '')}` : 'zoning ثبت نشده'}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {suggestions.isLoading ? <span className="text-muted-foreground">در حال محاسبهٔ پیشنهادها…</span> : null}
                {suggestions.isError ? <span className="text-rose-600">{suggestions.error instanceof Error ? suggestions.error.message : 'پیشنهاد اسلات ناموفق بود.'}</span> : null}
                {(suggestions.data ?? []).map((suggestion) => (
                  <Button
                    key={`${suggestion.date}-${suggestion.startTime}`}
                    size="sm"
                    variant="outline"
                    className="h-auto px-2 py-1 text-[10px]"
                    disabled={scheduleMut.isPending}
                    onClick={() => scheduleMut.mutate({ kind: 'offering', id: selected.offeringId, targetSlot: suggestion })}
                    title={suggestion.reasons.join('، ')}
                  >
                    {slotText(suggestion)} · امتیاز {faNumber(suggestion.score)} · باقی {faNumber(suggestion.remaining)}
                  </Button>
                ))}
                {!suggestions.isLoading && !suggestions.isError && (suggestions.data ?? []).length === 0 ? (
                  <span className="text-muted-foreground">اسلات استاندارد دارای ظرفیت کافی در بازهٔ مجاز پیدا نشد.</span>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">از جدول زیر یک ارائه را انتخاب کنید تا پیشنهادهای اسلات نمایش داده شود.</p>
          )}

          {result && !result.ok ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              <b>سرریز ظرفیت:</b> تقاضا {faNumber(result.demand)}، رزرو دیگران {faNumber(result.bookedOthers)}، ظرفیت {faNumber(result.capacity)}، باقی‌مانده {faNumber(result.remaining)}.
              {result.splitOptions.length ? (
                <div className="mt-1">
                  گزینه‌های تجزیه: {result.splitOptions.map((option) => `${faNumber(option.shifts)} شیفت × ${faNumber(option.demandPerShift)} نفر`).join('، ')}
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">همهٔ ارائه‌های ترم ({faNumber(data.offerings.length)})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="جستجوی کد، عنوان یا خوشه…" className="h-8 max-w-72 text-[11px]" />
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full border-collapse text-right text-[11px]">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th className="p-2">درس</th><th className="p-2">گروه</th><th className="p-2">تقاضا</th>
                  <th className="p-2">سطح / ماهیت</th><th className="p-2">بازهٔ مجاز</th><th className="p-2">اسلات فعلی</th><th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {offerings.map((offering) => (
                  <tr key={offering.offeringId} className={`border-t border-border/50 ${selectedOfferingId === offering.offeringId ? 'bg-sky-50 dark:bg-sky-950/30' : ''}`}>
                    <td className="p-2 font-bold">
                      {offering.title} <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">{offering.code}</span>
                      {offering.clusterTitle ? <div className="text-[10px] font-normal text-muted-foreground">خوشه: {offering.clusterTitle}</div> : null}
                    </td>
                    <td className="p-2">{faNumber(offering.groupNumber)}</td>
                    <td className="p-2">{faNumber(offering.enrolledCount)}</td>
                    <td className="p-2">
                      {offering.level === 'POSTGRADUATE' ? 'تحصیلات تکمیلی' : 'کاردانی/کارشناسی'} · {offering.nature === 'GENERAL_SHARED' ? 'عمومی/مشترک' : 'تخصصی'}
                      {offering.workingClass ? ' · شاغل' : ''}
                    </td>
                    <td className="p-2">{offering.allowedStart ? `${faDigits(offering.allowedStart)} تا ${faDigits(offering.allowedEnd ?? '')}` : '—'}</td>
                    <td className="p-2">{slotText(offering.slot)}</td>
                    <td className="p-2">
                      <Button size="sm" variant={selectedOfferingId === offering.offeringId ? 'default' : 'outline'} className="h-7 text-[10px]" onClick={() => setSelectedOfferingId(offering.offeringId)}>
                        انتخاب
                      </Button>
                    </td>
                  </tr>
                ))}
                {offerings.length === 0 ? <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">ارائه‌ای یافت نشد.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Layers3 className="size-4 text-teal-600" aria-hidden /> خوشه‌های هم‌ارز ({faNumber(data.clusters.length)})
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-[11px]">
            <thead className="bg-muted/60">
              <tr><th className="p-2">خوشه</th><th className="p-2">ارائه / درس</th><th className="p-2">تقاضا</th><th className="p-2">اسلات‌ها</th><th className="p-2" /></tr>
            </thead>
            <tbody>
              {data.clusters.map((cluster) => (
                <tr key={cluster.clusterId} className="border-t border-border/50">
                  <td className="p-2 font-bold">
                    {cluster.title}
                    {cluster.isGeneralService ? <Badge variant="warning" className="ms-1 text-[9px]">خدمات عمومی</Badge> : null}
                    {!cluster.homogeneous ? <Badge variant="destructive" className="ms-1 text-[9px]">اسلات ناهمگن</Badge> : null}
                  </td>
                  <td className="p-2">{faNumber(cluster.offeringCount)} / {faNumber(cluster.courseCount)}</td>
                  <td className="p-2">{faNumber(cluster.demand)}</td>
                  <td className="p-2">{cluster.slots.length ? cluster.slots.map(slotText).join(' | ') : 'ثبت نشده'}</td>
                  <td className="p-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[10px]"
                      disabled={!canSchedule}
                      onClick={() => scheduleMut.mutate({ kind: 'cluster', id: cluster.clusterId, targetSlot: slot })}
                    >
                      یکسان‌سازی در اسلات انتخابی
                    </Button>
                  </td>
                </tr>
              ))}
              {data.clusters.length === 0 ? <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">خوشهٔ هم‌ارزی برای ارائه‌های این ترم نیست.</td></tr> : null}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
