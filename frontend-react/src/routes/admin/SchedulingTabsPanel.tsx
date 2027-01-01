import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  applyScheduleModel,
  borrowSchedulingRoomShift,
  copySchedulingRoomGrantsFromPreviousTerm,
  expertOverrideGrant,
  getSchedulingTabsData,
  previewScheduleModels,
  releaseSchedulingRoomShift,
  saveSchedulingTermCalendar,
  setOfferingCohortMerge,
  upsertSchedulingRoomGrant,
  type ScheduleModelApplyResult,
  type ScheduleModelsPreviewData,
  type SchedulingTabsData,
} from '@/lib/exam-scheduling-api';
import { faDigits, faNumber, toEnDigits } from '@/lib/fa';
import {
  allocateRoomQuotas,
  generateSchedSessions,
  type SchedWorkspaceData,
} from '@/lib/scheduling-suite-api';

export type SchedulingTabsMode = 'WEEKLY' | 'DEPT_ROOMS' | 'MODELS' | 'TERM_CALENDAR';

const DAY_NAMES = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];
const SHIFT_LABELS: Record<string, string> = { MORNING: 'صبح', AFTERNOON: 'عصر' };

function minutes(value: string): number {
  const [h, m] = value.slice(0, 5).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return minutes(aStart) < minutes(bEnd) && minutes(bStart) < minutes(aEnd);
}

export function SchedulingTabsPanel({
  termId,
  mode,
  workspace,
  hardConflictCount,
  onEditAvailability,
  onChanged,
}: {
  termId: number;
  mode: SchedulingTabsMode;
  workspace?: SchedWorkspaceData;
  hardConflictCount: number;
  onEditAvailability: (staffId: number) => void;
  onChanged: () => Promise<void>;
}) {
  const qc = useQueryClient();
  const tabs = useQuery({
    queryKey: ['scheduling-tabs-data', termId],
    queryFn: () => getSchedulingTabsData(termId),
    enabled: termId > 0,
    staleTime: 15_000,
  });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [professorId, setProfessorId] = useState<number | null>(null);
  const [facultyId, setFacultyId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [grantShift, setGrantShift] = useState<'MORNING' | 'AFTERNOON' | 'BOTH'>('BOTH');
  const [programId, setProgramId] = useState('');
  const [preview, setPreview] = useState<ScheduleModelsPreviewData | null>(null);
  const [applyResult, setApplyResult] = useState<ScheduleModelApplyResult | null>(null);
  const [sessionsCount, setSessionsCount] = useState('16');
  const [holidays, setHolidays] = useState('');

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['scheduling-tabs-data', termId] }),
      onChanged(),
    ]);
  };

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      setMsg({ kind: 'ok', text });
      await refresh();
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'عملیات ناموفق بود.' });
    } finally {
      setBusy(false);
    }
  }

  const previewMut = useMutation({
    mutationFn: () => previewScheduleModels({ termId, programId: programId ? Number(programId) : null }),
    onSuccess: (data) => {
      setPreview(data);
      setApplyResult(null);
      setMsg({ kind: 'ok', text: `پیش‌نمایش چهار مدل برای ${faNumber(data.demandCount)} تقاضا ساخته شد.` });
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const applyMut = useMutation({
    mutationFn: (model: string) => applyScheduleModel({ termId, programId: programId ? Number(programId) : null, model }),
    onSuccess: async (data) => {
      setApplyResult(data);
      setMsg({ kind: data.skipped ? 'err' : 'ok', text: data.message });
      await refresh();
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const selectedProfessor = useMemo(() => {
    const professors = tabs.data?.professors ?? [];
    return professors.find((p) => p.id === professorId) ?? professors[0] ?? null;
  }, [tabs.data, professorId]);

  if (tabs.isLoading) return <Skeleton className="h-56 w-full" />;
  if (tabs.isError || !tabs.data) {
    return (
      <div className="rounded-xl border border-border p-4 text-xs text-muted-foreground">
        {tabs.error instanceof Error ? tabs.error.message : 'دریافت دادهٔ تب‌های زمان‌بندی ناموفق بود.'}
      </div>
    );
  }

  const data = tabs.data;
  const canEditGrants = data.capabilities.canEditRoomGrants;

  return (
    <div className="space-y-3">
      {msg ? (
        <div className={`rounded-xl border px-3 py-2 text-xs font-bold ${msg.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'}`}>
          {msg.text}
        </div>
      ) : null}

      {mode === 'WEEKLY' ? (
        <WeeklyMatrix
          data={data}
          professor={selectedProfessor}
          onProfessor={setProfessorId}
          onEditAvailability={onEditAvailability}
          busy={busy}
          run={run}
        />
      ) : null}

      {mode === 'DEPT_ROOMS' ? (
        <DeptRooms
          data={data}
          facultyId={facultyId}
          setFacultyId={setFacultyId}
          departmentId={departmentId}
          setDepartmentId={setDepartmentId}
          grantShift={grantShift}
          setGrantShift={setGrantShift}
          busy={busy}
          canEdit={canEditGrants}
          run={run}
          termId={termId}
        />
      ) : null}

      {mode === 'MODELS' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
              رشته / برنامه
              <select value={programId} onChange={(e) => setProgramId(e.target.value)} className="h-8 min-w-56 rounded-lg border border-input bg-card px-2 text-[11px]">
                <option value="">همهٔ رشته‌ها</option>
                {data.programs.map((program) => (
                  <option key={program.id} value={program.id}>
                    {program.name}{program.degreeTitle ? ` — ${program.degreeTitle}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <Button size="sm" disabled={previewMut.isPending} onClick={() => previewMut.mutate()}>
              پیش‌نمایش چهار مدل
            </Button>
            <span className="text-[11px] text-muted-foreground">
              مدل فشرده فقط برای مدیر سیستم یا مدیرگروه قابل اعمال است.
            </span>
          </div>

          {preview ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {preview.models.map((model) => (
                <Card key={model.model}>
                  <CardContent className="space-y-2 pt-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-black">{model.title}</h3>
                      <Badge variant="secondary" className="text-[9px]">{model.model}</Badge>
                      <Button
                        size="sm"
                        className="ms-auto h-7 text-[10px]"
                        disabled={!model.canApply || applyMut.isPending}
                        onClick={() => {
                          if (window.confirm(`مدل «${model.title}» اعمال و گروه‌های واقعی ساخته شود؟`)) applyMut.mutate(model.model);
                        }}
                      >
                        اعمال مدل
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{model.description}</p>
                    <div className="grid grid-cols-3 gap-2 text-center text-[11px] sm:grid-cols-6">
                      {[
                        ['روز', model.days],
                        ['جلسه', model.sessions],
                        ['بدون اسلات', model.unassigned],
                        ['تداخل', model.conflicts],
                        ['تناسب استاد', model.profFit],
                        ['تناسب سالن', model.roomFit],
                      ].map(([label, value]) => (
                        <div key={label} className="rounded-lg bg-muted/60 p-2">
                          <div className="font-black">{faNumber(Number(value))}{String(label).startsWith('تناسب') ? '٪' : ''}</div>
                          <div className="text-[9px] text-muted-foreground">{label}</div>
                        </div>
                      ))}
                    </div>
                    {model.sample.length ? (
                      <ul className="space-y-1 text-[10px] text-muted-foreground">
                        {model.sample.map((assignment) => (
                          <li key={`${assignment.offeringId}-${assignment.dayOfWeek}-${assignment.startTime}`}>
                            {DAY_NAMES[assignment.dayOfWeek]} {faDigits(assignment.startTime)}–{faDigits(assignment.endTime)} · {assignment.title} · {assignment.classroomName} · امتیاز {faNumber(assignment.score)}
                          </li>
                        ))}
                      </ul>
                    ) : <p className="text-[11px] text-muted-foreground">نمونه‌ای برای این مدل ساخته نشد.</p>}
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">برای مشاهدهٔ روزها، جلسات، تداخل‌ها و تناسب استاد/سالن، پیش‌نمایش را اجرا کنید.</p>
          )}

          {applyResult ? (
            <div className="rounded-xl border border-border p-3 text-[11px]">
              <b>{applyResult.message}</b>
              {applyResult.errors.length ? (
                <ul className="mt-1 list-disc space-y-1 ps-5 text-rose-700 dark:text-rose-300">
                  {applyResult.errors.map((error, index) => <li key={index}>{error}</li>)}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {mode === 'TERM_CALENDAR' ? (
        <TermCalendar
          data={data}
          workspace={workspace}
          hardConflictCount={hardConflictCount}
          sessionsCount={sessionsCount}
          setSessionsCount={setSessionsCount}
          holidays={holidays}
          setHolidays={setHolidays}
          busy={busy}
          run={run}
          termId={termId}
        />
      ) : null}
    </div>
  );
}

function WeeklyMatrix({
  data,
  professor,
  onProfessor,
  onEditAvailability,
  busy,
  run,
}: {
  data: SchedulingTabsData;
  professor: SchedulingTabsData['professors'][number] | null;
  onProfessor: (id: number) => void;
  onEditAvailability: (staffId: number) => void;
  busy: boolean;
  run: (fn: () => Promise<string>) => Promise<void>;
}) {
  if (!professor) return <p className="text-[11px] text-muted-foreground">استادی در دامنهٔ شما نیست.</p>;
  const offerings = data.approvedOfferings.filter((o) => o.professorId === professor.id);
  const availabilities = data.availabilities.filter((a) => a.staffId === professor.id);
  const slots = data.timeSlots.filter((slot) => !slot.isBreak);
  const outside = offerings.filter(
    (offering) => offering.dayOfWeek == null || !slots.some((slot) => overlaps(offering.startTime, offering.endTime, slot.startTime, slot.endTime)),
  );
  const units = offerings.reduce((sum, offering) => sum + offering.units, 0);
  const days = new Set(offerings.map((o) => o.dayOfWeek).filter((day) => day != null)).size;

  const availabilityStatus = (day: number, start: string, end: string) => {
    const rows = availabilities.filter((a) => a.dayOfWeek === day && overlaps(a.startTime, a.endTime, start, end));
    if (rows.some((a) => a.status === 'PREF')) return 'PREF';
    if (rows.some((a) => a.status === 'AVAIL')) return 'AVAIL';
    if (rows.some((a) => a.status === 'UNAVAIL')) return 'UNAVAIL';
    return '';
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
          استاد
          <select value={professor.id} onChange={(e) => onProfessor(Number(e.target.value))} className="h-8 min-w-64 rounded-lg border border-input bg-card px-2 text-[11px]">
            {data.professors.map((p) => <option key={p.id} value={p.id}>{p.name}{p.departmentName ? ` — ${p.departmentName}` : ''}</option>)}
          </select>
        </label>
        <Button size="sm" variant="outline" onClick={() => onEditAvailability(professor.id)}>ویرایش حضور استاد</Button>
        <span className="text-[11px] text-muted-foreground">
          {professor.departmentName ?? 'بدون گروه'} · {professor.academicRank ?? 'مرتبه ثبت نشده'} ·
          همکاری: {professor.cooperationType ?? professor.employmentType ?? 'ثبت نشده'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-center text-[11px] sm:grid-cols-4">
        <div className="rounded-xl border border-border p-2"><b>{faDigits(units.toFixed(1))}</b><div className="text-[9px] text-muted-foreground">واحد تخصیص‌یافته</div></div>
        <div className="rounded-xl border border-border p-2"><b>{faNumber(offerings.length)}</b><div className="text-[9px] text-muted-foreground">گروه</div></div>
        <div className="rounded-xl border border-border p-2"><b>{faNumber(days)}</b><div className="text-[9px] text-muted-foreground">روز حضور در برنامه</div></div>
        <div className="rounded-xl border border-border p-2"><b>{faNumber(professor.defaultMaxUnits)}</b><div className="text-[9px] text-muted-foreground">سقف پیش‌فرض واحد (نه سقف اختصاصی)</div></div>
      </div>

      <div className="flex flex-wrap gap-2 text-[10px] text-muted-foreground">
        <span><i className="me-1 inline-block size-2 rounded bg-emerald-300" />ترجیحی</span>
        <span><i className="me-1 inline-block size-2 rounded bg-sky-200" />در دسترس</span>
        <span><i className="me-1 inline-block size-2 rounded bg-rose-200" />عدم حضور</span>
        <span><i className="me-1 inline-block size-2 rounded bg-muted" />اعلام‌نشده</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] border-collapse text-right text-[10px]">
          <thead className="bg-muted/60">
            <tr>
              <th className="p-2">روز</th>
              {slots.map((slot) => <th key={slot.id} className="p-2">{slot.label}<div className="font-mono font-normal" dir="ltr">{faDigits(slot.startTime)}–{faDigits(slot.endTime)}</div></th>)}
            </tr>
          </thead>
          <tbody>
            {DAY_NAMES.map((dayName, day) => (
              <tr key={dayName} className="border-t border-border/50 align-top">
                <td className="whitespace-nowrap p-2 font-black">{dayName}</td>
                {slots.map((slot) => {
                  const status = availabilityStatus(day, slot.startTime, slot.endTime);
                  const cellOfferings = offerings.filter(
                    (o) => o.dayOfWeek === day && overlaps(o.startTime, o.endTime, slot.startTime, slot.endTime),
                  );
                  const tone = status === 'PREF'
                    ? 'bg-emerald-50 dark:bg-emerald-950/30'
                    : status === 'AVAIL'
                      ? 'bg-sky-50 dark:bg-sky-950/30'
                      : status === 'UNAVAIL'
                        ? 'bg-rose-50 dark:bg-rose-950/30'
                        : '';
                  return (
                    <td key={slot.id} className={`min-w-32 p-1.5 ${tone}`}>
                      {cellOfferings.map((offering) => (
                        <div key={offering.offeringId} className="mb-1 rounded-lg border border-border bg-card p-1.5">
                          <b>{offering.title}</b>
                          <div className="text-muted-foreground">
                            گروه {faNumber(offering.groupNumber)} · {offering.programTitle} · {offering.cohortTitle}
                          </div>
                          <div className="text-muted-foreground">
                            {offering.roomName} · {faDigits(offering.units)} واحد · {offering.weekType === 'EVEN' ? 'زوج' : offering.weekType === 'ODD' ? 'فرد' : 'هر هفته'}
                          </div>
                          <Button
                            size="sm"
                            variant={offering.cohortMerged ? 'default' : 'outline'}
                            className="mt-1 h-6 px-2 text-[9px]"
                            disabled={busy}
                            title="اعلام همین ارائه برای هر دو نیمسال ورود (مهر و بهمن)؛ هدف‌گیری ثبت‌نام تغییر نمی‌کند"
                            onClick={() => void run(async () => {
                              const result = await setOfferingCohortMerge(offering.offeringId, !offering.cohortMerged);
                              return result.message;
                            })}
                          >
                            {offering.cohortMerged ? 'ادغام مهر+بهمن ✓' : 'ادغام مهر+بهمن'}
                          </Button>
                        </div>
                      ))}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {outside.length ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <b>کلاس‌های خارج از زنگ‌های تعریف‌شده:</b>
          <ul className="mt-1 list-disc ps-5">
            {outside.map((offering) => (
              <li key={offering.offeringId}>
                {offering.title} · {offering.dayOfWeek == null ? 'روز ثبت نشده' : DAY_NAMES[offering.dayOfWeek]} {faDigits(offering.startTime)}–{faDigits(offering.endTime)} · {offering.roomName}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function DeptRooms({
  data,
  facultyId,
  setFacultyId,
  departmentId,
  setDepartmentId,
  grantShift,
  setGrantShift,
  busy,
  canEdit,
  run,
  termId,
}: {
  data: SchedulingTabsData;
  facultyId: string;
  setFacultyId: (value: string) => void;
  departmentId: string;
  setDepartmentId: (value: string) => void;
  grantShift: 'MORNING' | 'AFTERNOON' | 'BOTH';
  setGrantShift: (value: 'MORNING' | 'AFTERNOON' | 'BOTH') => void;
  busy: boolean;
  canEdit: boolean;
  run: (fn: () => Promise<string>) => Promise<void>;
  termId: number;
}) {
  const rooms = data.classrooms.filter((room) => !facultyId || room.facultyId === Number(facultyId));
  const selectedDepartment = Number(departmentId) || 0;

  const noGrantReason = (room: SchedulingTabsData['classrooms'][number]) => {
    if (!room.facultyId) return 'سالن دانشکده ندارد.';
    if (room.facultyStudents <= 0) return 'دانشکده دانشجوی فعال ندارد.';
    return 'تخصیص خودکار برای این سالن شیفتی در نظر نگرفته است.';
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
          دانشکده
          <select value={facultyId} onChange={(e) => setFacultyId(e.target.value)} className="h-8 min-w-48 rounded-lg border border-input bg-card px-2 text-[11px]">
            <option value="">همهٔ دانشکده‌ها</option>
            {data.faculties.map((faculty) => <option key={faculty.id} value={faculty.id}>{faculty.name} ({faNumber(faculty.activeStudents)} دانشجو)</option>)}
          </select>
        </label>
        {canEdit ? (
          <>
            <label className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
              گروه مقصد تخصیص دستی/قرض
              <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="h-8 min-w-52 rounded-lg border border-input bg-card px-2 text-[11px]">
                <option value="">— انتخاب گروه —</option>
                {data.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
              شیفت
              <select value={grantShift} onChange={(e) => setGrantShift(e.target.value as typeof grantShift)} className="h-8 rounded-lg border border-input bg-card px-2 text-[11px]">
                <option value="MORNING">صبح</option>
                <option value="AFTERNOON">عصر</option>
                <option value="BOTH">هر دو</option>
              </select>
            </label>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
              const result = await allocateRoomQuotas(termId);
              return `${faNumber(result.allocated)} سهمیهٔ سالن به‌صورت خودکار تخصیص یافت.`;
            })}>تخصیص خودکار سهمیه</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
              const result = await copySchedulingRoomGrantsFromPreviousTerm(termId);
              return result.message;
            })}>انتقال از ترم قبل</Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => {
              if (!window.confirm('همهٔ سهمیه‌های تخصیص‌یافته آزاد شود؟')) return;
              void run(async () => {
                const allocated = data.roomGrants.filter((grant) => grant.status === 'ALLOCATED');
                let released = 0;
                for (const grant of allocated) {
                  try {
                    await releaseSchedulingRoomShift({
                      termId,
                      classroomId: grant.classroomId,
                      departmentId: grant.ownerDepartmentId,
                      shift: grant.shift,
                    });
                    released += 1;
                  } catch (e) {
                    throw new Error(`${faNumber(released)} سهمیه آزاد شد؛ سپس خطا رخ داد: ${e instanceof Error ? e.message : 'خطا'}`, { cause: e });
                  }
                }
                return `${faNumber(released)} سهمیه آزاد شد.`;
              });
            }}>لغو همهٔ سهمیه‌ها</Button>
          </>
        ) : (
          <span className="text-[11px] text-muted-foreground">مدیرگروه فقط سالن‌ها و سهمیه‌های دامنهٔ خود را می‌بیند؛ تخصیص و آزادسازی با کارشناس آموزش است.</span>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rooms.map((room) => {
          const grants = data.roomGrants.filter((grant) => grant.classroomId === room.id);
          return (
            <Card key={room.id} className={!room.isActive ? 'opacity-60' : ''}>
              <CardContent className="space-y-2 pt-4 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <b>{room.name}</b>
                  {room.code ? <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">{room.code}</span> : null}
                  <Badge variant="secondary" className="text-[9px]">ظرفیت {faNumber(room.capacity)}</Badge>
                  {!room.isActive ? <Badge variant="destructive" className="text-[9px]">غیرفعال</Badge> : null}
                </div>
                <p className="text-muted-foreground">
                  {room.facultyName ?? 'بدون دانشکده'}{room.departmentName ? ` · ${room.departmentName}` : ''}
                  {room.buildingName ? ` · ${room.buildingName}` : ''}{room.floor ? ` · طبقهٔ ${faDigits(room.floor)}` : ''}
                  {room.roomType ? ` · ${room.roomType}` : ''}
                </p>
                {grants.length === 0 ? (
                  <p className="rounded-lg bg-muted/60 p-2 text-muted-foreground">بدون سهمیه — {noGrantReason(room)}</p>
                ) : grants.map((grant) => (
                  <div key={grant.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2">
                    <span><b>{SHIFT_LABELS[grant.shift] ?? grant.shift}</b> · {grant.ownerName}</span>
                    <Badge variant={grant.status === 'ALLOCATED' ? 'success' : 'warning'} className="text-[9px]">
                      {grant.status === 'ALLOCATED' ? 'تخصیص‌یافته' : 'آزادشده'}
                    </Badge>
                    {canEdit && grant.status === 'ALLOCATED' ? (
                      <Button size="sm" variant="outline" className="ms-auto h-7 text-[10px]" disabled={busy} onClick={() => void run(async () => {
                        await releaseSchedulingRoomShift({ termId, classroomId: room.id, departmentId: grant.ownerDepartmentId, shift: grant.shift });
                        return `شیفت ${SHIFT_LABELS[grant.shift] ?? grant.shift} سالن «${room.name}» آزاد شد.`;
                      })}>آزادسازی</Button>
                    ) : null}
                    {canEdit && selectedDepartment > 0 && grant.ownerDepartmentId !== selectedDepartment ? (
                      <Button size="sm" variant="outline" className="ms-auto h-7 text-[10px]" disabled={busy} title="بازتخصیص سهمیه توسط کارشناس آموزش؛ فقط در فاز REVIEW" onClick={() => {
                        if (!window.confirm(`سهمیهٔ شیفت ${SHIFT_LABELS[grant.shift] ?? grant.shift} سالن «${room.name}» از «${grant.ownerName}» گرفته و به گروه انتخابی داده شود؟ (فقط فاز REVIEW)`)) return;
                        void run(async () => {
                          const result = await expertOverrideGrant({
                            termId,
                            classroomId: room.id,
                            shift: grant.shift,
                            toDepartmentId: selectedDepartment,
                          });
                          return result.message;
                        });
                      }}>Override کارشناس</Button>
                    ) : null}
                    {canEdit && grant.status === 'RELEASED' ? (
                      <Button size="sm" variant="outline" className="ms-auto h-7 text-[10px]" disabled={busy || !selectedDepartment} onClick={() => void run(async () => {
                        await borrowSchedulingRoomShift({ termId, classroomId: room.id, departmentId: selectedDepartment, shift: grant.shift });
                        return `شیفت آزاد سالن «${room.name}» واگذار شد.`;
                      })}>واگذاری به گروه انتخابی</Button>
                    ) : null}
                  </div>
                ))}
                {canEdit ? (
                  <Button size="sm" variant="outline" className="h-7 text-[10px]" disabled={busy || !selectedDepartment} onClick={() => void run(async () => {
                    await upsertSchedulingRoomGrant({
                      termId,
                      classroomId: room.id,
                      departmentId: selectedDepartment,
                      shifts: grantShift === 'BOTH' ? ['MORNING', 'AFTERNOON'] : [grantShift],
                    });
                    return `سالن «${room.name}» به گروه انتخابی تخصیص یافت.`;
                  })}>تخصیص دستی {grantShift === 'BOTH' ? 'هر دو شیفت' : SHIFT_LABELS[grantShift]}</Button>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>
      {rooms.length === 0 ? <p className="text-[11px] text-muted-foreground">سالنی با این فیلتر در دامنهٔ شما نیست.</p> : null}
    </div>
  );
}

function TermCalendar({
  data,
  workspace,
  hardConflictCount,
  sessionsCount,
  setSessionsCount,
  holidays,
  setHolidays,
  busy,
  run,
  termId,
}: {
  data: SchedulingTabsData;
  workspace?: SchedWorkspaceData;
  hardConflictCount: number;
  sessionsCount: string;
  setSessionsCount: (value: string) => void;
  holidays: string;
  setHolidays: (value: string) => void;
  busy: boolean;
  run: (fn: () => Promise<string>) => Promise<void>;
  termId: number;
}) {
  const calendar = data.termCalendar;
  const [calendarForm, setCalendarForm] = useState({
    classStartDate: calendar.classStartJalali ?? '',
    classEndDate: calendar.classEndJalali ?? '',
    examStartDate: calendar.examStartJalali ?? '',
    examEndDate: calendar.examEndJalali ?? '',
    weeksCount: calendar.weeksCount ? String(calendar.weeksCount) : '',
  });
  const [calendarSource, setCalendarSource] = useState('');
  const nextCalendarSource = JSON.stringify([
    calendar.id, calendar.classStartJalali, calendar.classEndJalali,
    calendar.examStartJalali, calendar.examEndJalali, calendar.weeksCount,
  ]);
  if (calendarSource !== nextCalendarSource) {
    setCalendarSource(nextCalendarSource);
    setCalendarForm({
      classStartDate: calendar.classStartJalali ?? '',
      classEndDate: calendar.classEndJalali ?? '',
      examStartDate: calendar.examStartJalali ?? '',
      examEndDate: calendar.examEndJalali ?? '',
      weeksCount: calendar.weeksCount ? String(calendar.weeksCount) : '',
    });
  }
  const sessionsByOffering = workspace?.sessionsByOffering ?? {};
  const offeringsWithSessions = Object.values(sessionsByOffering).filter((summary) => summary.total > 0).length;
  const makeupCount = workspace?.makeupSessions.length ?? 0;
  const dateRows = [
    ['شروع ترم', calendar.startJalali],
    ['پایان ترم', calendar.endJalali],
    ['شروع کلاس‌ها', calendar.classStartJalali],
    ['پایان کلاس‌ها', calendar.classEndJalali],
    ['شروع امتحانات', calendar.examStartJalali],
    ['پایان امتحانات', calendar.examEndJalali],
  ] as const;

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {dateRows.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border p-3 text-[11px]">
            <div className="text-muted-foreground">{label}</div>
            <b>{value ? faDigits(value) : 'ثبت نشده'}</b>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {calendar.title} · {calendar.weeksCount ? `${faNumber(calendar.weeksCount)} هفته` : 'تعداد هفته ثبت نشده'}.
        تاریخ‌های تقویم ترم در پایگاه داده ذخیره می‌شوند و تولید جلسات بازهٔ کلاس را از همان‌جا می‌خواند.
      </p>

      {data.capabilities.canEditTermCalendar ? (
        <div className="flex flex-wrap items-end gap-2">
          {([
            ['classStartDate', 'شروع کلاس‌ها'],
            ['classEndDate', 'پایان کلاس‌ها'],
            ['examStartDate', 'شروع امتحانات'],
            ['examEndDate', 'پایان امتحانات'],
          ] as const).map(([key, label]) => (
            <label key={key} className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
              {label} (جلالی)
              <Input
                value={calendarForm[key]}
                onChange={(e) => setCalendarForm({ ...calendarForm, [key]: e.target.value })}
                className="h-8 w-32"
                placeholder="۱۴۰۵/۰۷/۰۱"
              />
            </label>
          ))}
          <label className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
            تعداد هفته
            <Input
              value={calendarForm.weeksCount}
              onChange={(e) => setCalendarForm({ ...calendarForm, weeksCount: e.target.value })}
              className="h-8 w-24"
              inputMode="numeric"
            />
          </label>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void run(async () => {
              const weeks = calendarForm.weeksCount.trim()
                ? Number(toEnDigits(calendarForm.weeksCount.trim()))
                : null;
              await saveSchedulingTermCalendar({
                termId,
                classStartDate: toEnDigits(calendarForm.classStartDate.trim()),
                classEndDate: toEnDigits(calendarForm.classEndDate.trim()),
                examStartDate: toEnDigits(calendarForm.examStartDate.trim()),
                examEndDate: toEnDigits(calendarForm.examEndDate.trim()),
                weeksCount: weeks,
              });
              return 'تقویم ترم ذخیره شد.';
            })}
          >
            ذخیرهٔ تقویم ترم
          </Button>
          <span className="text-[10px] text-muted-foreground">خالی‌گذاشتن هر تاریخ یعنی حذف آن از تقویم ترم.</span>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">ویرایش تقویم ترم با کارشناس آموزش است؛ مدیرگروه این تاریخ‌ها را فقط مشاهده می‌کند.</p>
      )}

      <div className="grid grid-cols-2 gap-2 text-center text-[11px] lg:grid-cols-4">
        <div className="rounded-xl border border-border p-2"><b>{faNumber(workspace?.sessionsTotal ?? 0)}</b><div className="text-[9px] text-muted-foreground">جلسات تولیدشده</div></div>
        <div className="rounded-xl border border-border p-2"><b>{faNumber(offeringsWithSessions)}</b><div className="text-[9px] text-muted-foreground">درس دارای جلسه</div></div>
        <div className="rounded-xl border border-border p-2"><b>{faNumber(hardConflictCount)}</b><div className="text-[9px] text-muted-foreground">تداخل سخت</div></div>
        <div className="rounded-xl border border-border p-2"><b>{faNumber(makeupCount)}</b><div className="text-[9px] text-muted-foreground">جلسات جبرانی</div></div>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
          تعداد جلسات هر درس
          <Input value={sessionsCount} onChange={(e) => setSessionsCount(e.target.value)} className="h-8 w-28" inputMode="numeric" />
        </label>
        <label className="flex min-w-72 flex-1 flex-col gap-1 text-[10px] font-bold text-muted-foreground">
          تعطیلات (هر خط یک تاریخ جلالی؛ ذخیره نمی‌شود و فقط در همین تولید اعمال می‌شود)
          <textarea
            value={holidays}
            onChange={(e) => setHolidays(e.target.value)}
            className="min-h-16 rounded-lg border border-input bg-card px-2 py-1 text-[11px]"
            placeholder={'۱۴۰۵/۰۸/۱۵\n۱۴۰۵/۰۹/۰۱'}
          />
        </label>
        <Button
          size="sm"
          disabled={busy || !data.capabilities.canGenerateSessions}
          onClick={() => void run(async () => {
            const holidayList = holidays.split(/[\n,،]/).map((value) => toEnDigits(value.trim())).filter(Boolean);
            const result = await generateSchedSessions({
              termId,
              sessionsCount: Number(toEnDigits(sessionsCount)) || 16,
              holidays: holidayList,
              dryRun: false,
            });
            const generated = typeof result.generated === 'number' ? result.generated : null;
            return generated == null ? 'تولید جلسات انجام شد.' : `${faNumber(generated)} جلسه تولید شد.`;
          })}
        >
          تولید خودکار جلسات
        </Button>
      </div>
      {!data.capabilities.canGenerateSessions ? (
        <p className="text-[11px] text-muted-foreground">تولید جلسات کل دانشگاه با کارشناس آموزش است؛ مدیرگروه این تب را فقط مشاهده می‌کند.</p>
      ) : null}

      <div>
        <h3 className="mb-1 text-xs font-black">جلسات جبرانی ({faNumber(makeupCount)})</h3>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-[11px]">
            <thead className="bg-muted/60"><tr><th className="p-2">درس</th><th className="p-2">استاد</th><th className="p-2">جلسه</th><th className="p-2">تاریخ</th><th className="p-2">ساعت</th></tr></thead>
            <tbody>
              {(workspace?.makeupSessions ?? []).map((makeup) => (
                <tr key={makeup.id} className="border-t border-border/50">
                  <td className="p-2 font-bold">{makeup.courseTitle} <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">{makeup.courseCode}</span></td>
                  <td className="p-2">{makeup.profName}</td>
                  <td className="p-2">{faNumber(makeup.sessionNo)}</td>
                  <td className="p-2">{faDigits(makeup.sessionDate)}</td>
                  <td className="p-2">{faDigits(makeup.sessionTime)}</td>
                </tr>
              ))}
              {makeupCount === 0 ? <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">جلسهٔ جبرانی ثبت نشده است.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
