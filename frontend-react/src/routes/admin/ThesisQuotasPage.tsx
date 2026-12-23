import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { ThesisSlaBadge } from '@/components/thesis-sla-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  adjustQuotaCapacity,
  confirmThesisRequest,
  getCohortStudents,
  getSupervisionTeam,
  getThesisBoard,
  MEMBER_ROLE_FA,
  proposeQuota,
  QUOTA_STATUS_FA,
  REQUEST_STATUS_FA,
  reviewQuota,
  setSupervisionTeam,
  type CohortStudent,
  type QuotaRow,
  type TeamItem,
} from '@/lib/edu-api';
import { faDigits, faNumber } from '@/lib/fa';

// ═══ Thesis supervision quotas — port of admin/thesis-quotas ═══

const selectCls = 'mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2';

function yearFa(y: number): string {
  return faDigits(String(y));
}

export function AdminThesisQuotasPage() {
  const qc = useQueryClient();
  const [year, setYear] = useState<number | undefined>(undefined);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-thesis-quotas', year],
    queryFn: () => getThesisBoard(year),
    staleTime: 30_000,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ majorId: '', supervisorStaffId: '', capacity: '', note: '' });
  const [onlyPostgrad, setOnlyPostgrad] = useState(true);
  const [depFilter, setDepFilter] = useState('');
  const [majorFilter, setMajorFilter] = useState('');
  const [profSearch, setProfSearch] = useState('');
  const [adjust, setAdjust] = useState<{ quota: QuotaRow; capacity: string; note: string } | null>(null);
  const [cohort, setCohort] = useState<{ majorId: number; entryYear: number; students: CohortStudent[] } | null>(null);
  const [teamStudent, setTeamStudent] = useState<{ studentId: number; name: string } | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['admin-thesis-quotas'] });
  const onErr = (e: Error) => setMsg(e.message);

  const proposeMut = useMutation({
    mutationFn: () => proposeQuota({
      majorId: Number(form.majorId),
      supervisorStaffId: Number(form.supervisorStaffId),
      proposedCapacity: Number(form.capacity || data?.defaultCapacity || 5),
      note: form.note || undefined,
      academicYear: data?.academicYear,
    }),
    onSuccess: async () => { setMsg('پیشنهاد سهمیه ثبت شد.'); setForm({ ...form, note: '' }); await invalidate(); },
    onError: onErr,
  });
  const reviewMut = useMutation({
    mutationFn: (input: { quotaId: number; decision: 'APPROVE' | 'REJECT'; approvedCapacity?: number }) =>
      reviewQuota(input),
    onSuccess: async () => { setMsg('بررسی سهمیه ثبت شد.'); await invalidate(); },
    onError: onErr,
  });
  const adjustMut = useMutation({
    mutationFn: () => adjustQuotaCapacity({
      quotaId: adjust!.quota.id, approvedCapacity: Number(adjust!.capacity), note: adjust!.note,
    }),
    onSuccess: async () => { setMsg('اصلاح ظرفیت ثبت شد.'); setAdjust(null); await invalidate(); },
    onError: onErr,
  });
  const confirmMut = useMutation({
    mutationFn: (requestId: number) => confirmThesisRequest(requestId),
    onSuccess: async () => { setMsg('درخواست نهایی‌سازی شد.'); await invalidate(); },
    onError: onErr,
  });
  const cohortMut = useMutation({
    mutationFn: (input: { majorId: number; entryYear: number }) => getCohortStudents(input.majorId, input.entryYear),
    onSuccess: (students, input) => setCohort({ ...input, students }),
    onError: onErr,
  });

  const majors = useMemo(() => (data?.majors ?? []).filter((m) =>
    (!onlyPostgrad || m.isPostgraduate) &&
    (!depFilter || String(m.departmentId ?? '') === depFilter)), [data, onlyPostgrad, depFilter]);
  const professors = useMemo(() => (data?.professors ?? []).filter((p) =>
    (!depFilter || String(p.departmentId ?? '') === depFilter) &&
    (!profSearch || p.name.includes(profSearch) || p.staffCode.includes(profSearch))), [data, depFilter, profSearch]);
  const quotas = useMemo(() => (data?.quotas ?? []).filter((q) =>
    !majorFilter || String(q.majorId) === majorFilter), [data, majorFilter]);
  const majorName = (id: number) => data?.majors.find((m) => m.id === id)?.name ?? '—';

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm font-bold text-rose-700">
      {(error as Error | null)?.message ?? 'دریافت سهمیه‌ها ناموفق بود.'}
    </CardContent></Card>;
  }

  const canPropose = data.role === 'ADMIN' || data.role === 'DEP_HEAD';
  const canReview = data.role === 'ADMIN' || data.role === 'VICE_EDU';
  const canConfirm = ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'].includes(data.role);

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-800 to-violet-700 text-white">
        <CardContent className="flex flex-wrap items-center justify-between gap-2 p-5">
          <div>
            <h1 className="text-base font-black">سهمیهٔ راهنمایی و درخواست‌های پایان‌نامه</h1>
            <p className="mt-0.5 text-xs text-indigo-100">
              پیشنهاد ظرفیت استادان، تأیید معاون آموزش و نهایی سازی درخواست دانشجویان.
              {' '}سال مبنا: {yearFa(data.academicYear)}
              {data.quotaYearBasis === 'STUDENT_ENTRY_YEAR' ? ' (بر اساس سال ورود)' : ' (بر اساس سال تحصیلی)'}
            </p>
          </div>
          <div className="flex items-end gap-2 text-[11px]">
            <div><Label className="text-indigo-100">سال</Label>
              <Input type="number" dir="ltr" className="mt-1 h-8 w-24 bg-white/10 text-white"
                defaultValue={data.academicYear}
                onKeyDown={(e) => { if (e.key === 'Enter') setYear(Number((e.target as HTMLInputElement).value) || undefined); }} />
            </div>
            <Button size="sm" variant="secondary" onClick={() => void invalidate()}>بازخوانی</Button>
          </div>
        </CardContent>
      </Card>
      {msg ? <p className="text-xs text-muted-foreground">{msg}</p> : null}

      {canPropose ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">ثبت/به‌روزرسانی پیشنهاد سهمیه</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap items-end gap-2 text-[11px]">
              <div className="w-44"><Label>گروه آموزشی</Label>
                <select value={depFilter} onChange={(e) => setDepFilter(e.target.value)} className={selectCls}>
                  <option value="">همه گروه‌ها</option>
                  {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <label className="flex items-center gap-1.5 pb-1 font-bold">
                <input type="checkbox" checked={onlyPostgrad} onChange={(e) => setOnlyPostgrad(e.target.checked)} />
                فقط رشته‌های تحصیلات تکمیلی (ارشد/دکتری)
              </label>
              <div className="w-56"><Label>رشته</Label>
                <select value={form.majorId} onChange={(e) => setForm({ ...form, majorId: e.target.value })} className={selectCls}>
                  <option value="">— انتخاب —</option>
                  {majors.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </div>
              <div className="w-40"><Label>نام/کد استاد</Label>
                <Input value={profSearch} onChange={(e) => setProfSearch(e.target.value)} className="mt-1 h-8" placeholder="جست‌وجو…" />
              </div>
              <div className="w-56"><Label>استاد</Label>
                <select value={form.supervisorStaffId} onChange={(e) => setForm({ ...form, supervisorStaffId: e.target.value })} className={selectCls}>
                  <option value="">— انتخاب —</option>
                  {professors.map((p) => <option key={p.id} value={p.id}>{p.name}{p.academicRank ? ` (${p.academicRank})` : ''}</option>)}
                </select>
              </div>
              <div className="w-28"><Label>ظرفیت پیشنهادی</Label>
                <Input type="number" min={0} dir="ltr" value={form.capacity}
                  placeholder={String(data.defaultCapacity)}
                  onChange={(e) => setForm({ ...form, capacity: e.target.value })} className="mt-1 h-8" />
              </div>
              <div className="w-48"><Label>یادداشت (اختیاری)</Label>
                <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className="mt-1 h-8" />
              </div>
              <Button size="sm" disabled={proposeMut.isPending || !form.majorId || !form.supervisorStaffId}
                onClick={() => proposeMut.mutate()}>ثبت پیشنهاد</Button>
            </div>
            {data.requireApproval
              ? <p className="text-[11px] text-muted-foreground">پیشنهاد پس از تأیید معاون آموزش قابل استفاده است.</p>
              : <p className="text-[11px] text-muted-foreground">تأیید معاون آموزش لازم نیست؛ پیشنهاد مستقیماً معتبر می‌شود.</p>}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
            سهمیه‌های راهنمایی پایان‌نامه ({faNumber(quotas.length)})
            <select value={majorFilter} onChange={(e) => setMajorFilter(e.target.value)}
              className="h-8 rounded-lg border border-input bg-transparent px-2 text-[11px] font-normal">
              <option value="">همه رشته‌ها</option>
              {data.majors.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="p-2">استاد</th><th className="p-2">رشته</th><th className="p-2">پیشنهادی</th>
              <th className="p-2">تأییدشده</th><th className="p-2">مصرف</th><th className="p-2">باقی‌مانده</th>
              <th className="p-2">راهنمایی‌شده</th><th className="p-2">وضعیت</th><th className="p-2">عملیات</th>
            </tr></thead>
            <tbody>
              {quotas.length === 0 ? (
                <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">موردی نیست</td></tr>
              ) : quotas.map((q) => (
                <tr key={q.id} className="border-b border-border/50 last:border-0">
                  <td className="p-2 font-bold">{q.supervisorName ?? '—'}{q.isLegacy ? ' (قدیمی)' : ''}</td>
                  <td className="p-2">{q.majorName ?? '—'}</td>
                  <td className="p-2">{faNumber(q.proposedCapacity)}</td>
                  <td className="p-2">{q.approvedCapacity == null ? '—' : faNumber(q.approvedCapacity)}</td>
                  <td className="p-2">{faNumber(q.used)}</td>
                  <td className="p-2">{faNumber(q.remaining)}</td>
                  <td className="p-2">{faNumber(q.supervisedCount)}</td>
                  <td className="p-2"><Badge variant="secondary">{QUOTA_STATUS_FA[q.status] ?? q.status}</Badge>
                    {q.reviewNote ? <div className="mt-0.5 text-[10px] text-muted-foreground">{q.reviewNote}</div> : null}
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      {canReview && q.status === 'PROPOSED' ? (<>
                        <Button size="sm" className="h-7" disabled={reviewMut.isPending}
                          onClick={() => reviewMut.mutate({ quotaId: q.id, decision: 'APPROVE' })}>تأیید</Button>
                        <Button size="sm" variant="outline" className="h-7 text-rose-600" disabled={reviewMut.isPending}
                          onClick={() => reviewMut.mutate({ quotaId: q.id, decision: 'REJECT' })}>رد</Button>
                      </>) : null}
                      {canReview && q.status === 'APPROVED' ? (
                        <Button size="sm" variant="outline" className="h-7"
                          onClick={() => setAdjust({ quota: q, capacity: String(q.approvedCapacity ?? ''), note: '' })}>
                          اصلاح ظرفیت
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {adjust ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">
            اصلاح ظرفیت — {adjust.quota.supervisorName ?? ''} ({adjust.quota.majorName ?? ''})
          </CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-end gap-2 text-[11px]">
            <div className="w-32"><Label>ظرفیت جدید</Label>
              <Input type="number" min={0} dir="ltr" value={adjust.capacity} className="mt-1 h-8"
                onChange={(e) => setAdjust({ ...adjust, capacity: e.target.value })} />
            </div>
            <div className="w-72"><Label>علت تغییر (الزامی)</Label>
              <Input value={adjust.note} className="mt-1 h-8"
                onChange={(e) => setAdjust({ ...adjust, note: e.target.value })} />
            </div>
            <Button size="sm" disabled={adjustMut.isPending || !adjust.note.trim()}
              onClick={() => adjustMut.mutate()}>ثبت اصلاح ظرفیت</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdjust(null)}>انصراف</Button>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">
          فهرست درخواست‌های پایان‌نامه ({faNumber(data.requests.length)})
        </CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="p-2">دانشجو</th><th className="p-2">رشته</th><th className="p-2">استاد</th>
              <th className="p-2">عنوان</th><th className="p-2">وضعیت</th><th className="p-2">تاریخ</th><th className="p-2">عملیات</th>
            </tr></thead>
            <tbody>
              {data.requests.length === 0 ? (
                <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">موردی نیست</td></tr>
              ) : data.requests.map((r) => (
                <tr key={r.id} className="border-b border-border/50 last:border-0">
                  <td className="p-2 font-bold">{r.studentName}
                    <div className="text-[10px] font-normal text-muted-foreground">{faDigits(r.studentCode)}</div></td>
                  <td className="p-2">{r.majorName ?? '—'}</td>
                  <td className="p-2">{r.supervisorName ?? '—'}</td>
                  <td className="p-2">{r.titleFa ?? '—'}</td>
                  <td className="p-2"><div className="flex flex-wrap gap-1"><Badge variant="secondary">{REQUEST_STATUS_FA[r.status] ?? r.status}</Badge><ThesisSlaBadge sla={r} /></div></td>
                  <td className="p-2">{r.createdAt ? faDigits(r.createdAt.slice(0, 10)) : '—'}</td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      {canConfirm && (r.status === 'SUPERVISOR_APPROVED' || r.status === 'SUBMITTED') ? (
                        <Button size="sm" className="h-7" disabled={confirmMut.isPending}
                          onClick={() => confirmMut.mutate(r.id)}>نهایی‌سازی</Button>
                      ) : null}
                      {canConfirm ? (
                        <Button size="sm" variant="outline" className="h-7"
                          onClick={() => setTeamStudent({ studentId: r.studentId, name: r.studentName })}>
                          تیم راهنمایی
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {teamStudent ? (
        <SupervisionTeamCard
          studentId={teamStudent.studentId}
          studentName={teamStudent.name}
          professors={data.professors}
          onClose={() => setTeamStudent(null)}
          onSaved={async () => { setMsg('تیم راهنمایی ذخیره شد.'); await invalidate(); }}
          onError={onErr}
        />
      ) : null}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">
          آمار جمعیتی دانشجویان (رشته × سال ورودی)
        </CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="p-2">رشته</th><th className="p-2">سال ورودی</th><th className="p-2">فعال</th>
              <th className="p-2">درخواست داده</th><th className="p-2">استاد تعیین شده</th>
              <th className="p-2">در انتظار</th><th className="p-2">بدون اقدام</th>
              <th className="p-2">پوشش</th><th className="p-2">فهرست</th>
            </tr></thead>
            <tbody>
              {data.cohorts.length === 0 ? (
                <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">
                  با این فیلتر، رشته/سال ورودی‌ای یافت نشد.
                </td></tr>
              ) : data.cohorts.map((c) => (
                <tr key={`${c.majorId}:${c.entryYear}`} className="border-b border-border/50 last:border-0">
                  <td className="p-2 font-bold">{majorName(c.majorId)}</td>
                  <td className="p-2">{yearFa(c.entryYear)}</td>
                  <td className="p-2">{faNumber(c.activeCount)}</td>
                  <td className="p-2">{faNumber(c.requestedCount)}</td>
                  <td className="p-2">{faNumber(c.assignedCount)}</td>
                  <td className="p-2">{faNumber(c.pendingCount)}</td>
                  <td className="p-2">{faNumber(c.noActionCount)}</td>
                  <td className="p-2">{c.activeCount ? `${faNumber(Math.round((c.assignedCount / c.activeCount) * 100))}٪` : '—'}</td>
                  <td className="p-2">
                    <Button size="sm" variant="outline" className="h-7" disabled={cohortMut.isPending}
                      onClick={() => cohortMut.mutate({ majorId: c.majorId, entryYear: c.entryYear })}>
                      فهرست
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cohortMut.isPending ? <p className="mt-2 text-[11px] text-muted-foreground">در حال بازخوانی فهرست دانشجویان…</p> : null}
          {cohort ? (
            <div className="mt-3 space-y-2">
              <p className="text-xs font-bold">
                پوشش سهمیه به تفکیک رشته و ورودی — {majorName(cohort.majorId)} / {yearFa(cohort.entryYear)}
              </p>
              {(['ASSIGNED', 'PENDING', 'NONE'] as const).map((state) => {
                const list = cohort.students.filter((s) => s.state === state);
                const label = state === 'ASSIGNED' ? 'دارای استاد راهنما' : state === 'PENDING' ? 'در انتظار تأیید' : 'بدون اقدام';
                return (
                  <div key={state}>
                    <p className="text-[11px] font-bold text-muted-foreground">{label} ({faNumber(list.length)})</p>
                    {list.length === 0
                      ? <p className="text-[11px] text-muted-foreground">موردی نیست</p>
                      : list.map((s) => (
                        <div key={s.studentId} className="flex flex-wrap items-center gap-2 border-b border-border/40 py-1 text-xs last:border-0">
                          <span className="font-bold">{s.studentName}</span>
                          <span className="text-muted-foreground">{faDigits(s.studentCode)}</span>
                          {s.supervisorName ? <span>استاد: {s.supervisorName}</span> : null}
                          {s.requestStatus ? <Badge variant="secondary">{REQUEST_STATUS_FA[s.requestStatus] ?? s.requestStatus}</Badge> : null}
                          {canConfirm ? (
                            <Button size="sm" variant="ghost" className="h-6 text-[11px]"
                              onClick={() => setTeamStudent({ studentId: s.studentId, name: s.studentName })}>
                              تیم راهنمایی
                            </Button>
                          ) : null}
                        </div>
                      ))}
                  </div>
                );
              })}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function SupervisionTeamCard(props: {
  studentId: number;
  studentName: string;
  professors: { id: number; name: string }[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onError: (e: Error) => void;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['thesis-team', props.studentId],
    queryFn: () => getSupervisionTeam(props.studentId),
  });
  const [items, setItems] = useState<TeamItem[] | null>(null);
  const current = items ?? data?.team ?? [];
  const roles = data?.roles ?? ['SUPERVISOR', 'CO_SUPERVISOR', 'ADVISOR_1', 'ADVISOR_2'];
  const sum = current.reduce((s, i) => s + (Number(i.contributionPercent) || 0), 0);
  const saveMut = useMutation({
    mutationFn: () => setSupervisionTeam(props.studentId, current.filter((i) => i.staffId > 0)),
    onSuccess: async () => { await props.onSaved(); props.onClose(); },
    onError: props.onError,
  });
  const setRole = (role: string, staffId: number) => {
    const rest = current.filter((i) => i.role !== role);
    setItems(staffId > 0
      ? [...rest, { staffId, role, contributionPercent: current.find((i) => i.role === role)?.contributionPercent ?? 0 }]
      : rest);
  };
  const setPercent = (role: string, percent: number) => {
    setItems(current.map((i) => (i.role === role ? { ...i, contributionPercent: percent } : i)));
  };
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">
        اعضای تیم راهنمایی — {props.studentName}
      </CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {isLoading ? <p className="text-xs text-muted-foreground">در حال خواندنِ تیمِ راهنمایی…</p> : (<>
          <table className="w-full border-collapse text-right text-xs">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="p-2">نقش</th><th className="p-2">استاد</th>
              <th className="p-2">درصد مشارکت</th><th className="p-2">سهم (ریال)</th>
            </tr></thead>
            <tbody>
              {roles.map((role) => {
                const item = current.find((i) => i.role === role);
                const share = data && data.remunerationRials > 0 && item
                  ? Math.round((data.remunerationRials * (Number(item.contributionPercent) || 0)) / 100)
                  : null;
                return (
                  <tr key={role} className="border-b border-border/50 last:border-0">
                    <td className="p-2 font-bold">{MEMBER_ROLE_FA[role] ?? role}</td>
                    <td className="p-2">
                      <select value={item?.staffId ?? ''} className="h-8 w-56 rounded-lg border border-input bg-transparent px-2"
                        onChange={(e) => setRole(role, Number(e.target.value))}>
                        <option value="">— بدون عضو —</option>
                        {props.professors.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </td>
                    <td className="p-2">
                      <Input type="number" min={0} max={100} dir="ltr" className="h-8 w-24"
                        value={item?.contributionPercent ?? ''} disabled={!item}
                        onChange={(e) => setPercent(role, Number(e.target.value))} />
                    </td>
                    <td className="p-2">{share == null ? '—' : faNumber(share)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-[11px] text-muted-foreground">
            مجموعِ درصدهای مشارکت: {faNumber(sum)}٪ — «استاد راهنمای اول» الزامی است و مجموع باید ۱۰۰ باشد.
            {data && data.remunerationRials > 0
              ? ` پیش‌نمایشِ تقسیمِ حق‌الزحمه بر مبنای ${faNumber(data.remunerationRials)} ریال.`
              : ''}
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={saveMut.isPending} onClick={() => saveMut.mutate()}>ذخیرهٔ تیم</Button>
            <Button size="sm" variant="ghost" onClick={props.onClose}>انصراف</Button>
          </div>
        </>)}
      </CardContent>
    </Card>
  );
}
