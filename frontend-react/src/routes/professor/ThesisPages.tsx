import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ThesisSlaBadge } from '@/components/thesis-sla-badge';
import {
  createResearchArea,
  deactivateResearchArea,
  decideSupervisorRequest,
  editSupervisorRequestTitle,
  getProfessorResearchAreas,
  getProfessorThesis,
  getProfessorThesisRequests,
  professorDefenseDecision,
  QUOTA_STATUS_FA,
  REQUEST_STATUS_FA,
  returnSupervisorRequest,
  updateResearchArea,
  type ProfessorThesisRow,
} from '@/lib/edu-api';
import { faDigits, faNumber } from '@/lib/fa';

// ═══ Professor thesis pages — port of professor/thesis,
// professor/thesis-requests and professor/thesis-research-areas ═══

function faDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).format(new Date(value));
  } catch {
    return faDigits(value.slice(0, 16).replace('T', ' '));
  }
}

const RESULT_FA: Record<string, string> = { PASSED: 'قبول', FAILED: 'مردود', CONDITIONAL: 'قبول مشروط' };

export function ProfessorThesisPage() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['professor-thesis'], queryFn: getProfessorThesis, staleTime: 30_000,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const decideMut = useMutation({
    mutationFn: (input: { auditId: number; approved: boolean }) =>
      professorDefenseDecision({ ...input, reason: reasons[input.auditId] }),
    onSuccess: async (message) => {
      setMsg(message);
      await qc.invalidateQueries({ queryKey: ['professor-thesis'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return <Card><CardContent className="space-y-2 py-8 text-center">
      <p className="text-sm font-bold text-muted-foreground">
        {(error as Error | null)?.message ?? 'دریافت پایان‌نامه‌ها ناموفق بود.'}
      </p>
      <p className="text-xs text-muted-foreground">
        برای دیدن پایان‌نامه‌های خود باید پروندهٔ کارکنانی (هیئت علمی) شما در سامانه ثبت شده باشد؛ با اداره آموزش تماس بگیرید.
      </p>
    </CardContent></Card>;
  }

  const resultLabel = (r: ProfessorThesisRow) =>
    RESULT_FA[r.sessionResult ?? r.defenseResult ?? ''] ?? '—';
  const statusLabel = (r: ProfessorThesisRow) =>
    r.status === 'PASSED' ? 'قبول' : r.status === 'FAILED' ? 'مردود' : 'رد استاد راهنما';

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-800 to-violet-700 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">پایان‌نامه‌های من</h1>
          <p className="mt-0.5 text-xs text-indigo-100">
            پرونده‌هایی که شما استاد راهنما یا مشاور آن‌ها هستید — از تأیید درخواست دفاع تا نتیجهٔ نهایی و نمرهٔ کیفی.
          </p>
          <div className="mt-3 flex flex-wrap gap-4 text-xs">
            <span>در انتظار تأیید: <b>{faNumber(data.pending.length)}</b></span>
            <span>دفاع پیش‌رو: <b>{faNumber(data.upcoming.length)}</b></span>
            <span>نمرهٔ در انتظار: <b>{faNumber(data.pendingGrades.length)}</b></span>
            <span>بایگانی: <b>{faNumber(data.archive.length)}</b></span>
          </div>
        </CardContent>
      </Card>
      {msg ? <p className="text-xs text-muted-foreground">{msg}</p> : null}

      <Link to="/professor/thesis-requests"
        className={data.pendingSupervisorRequests > 0
          ? 'block rounded-xl border border-amber-300 bg-amber-50 p-3 transition hover:bg-amber-100'
          : 'block rounded-xl border border-border bg-muted/40 p-3 transition hover:bg-muted'}>
        {data.pendingSupervisorRequests > 0 ? (<>
          <span className="text-sm font-extrabold text-amber-900">
            {faNumber(data.pendingSupervisorRequests)} درخواستِ راهنمایی در انتظارِ پاسخِ شماست
          </span>
          <span className="mr-2 text-xs text-amber-800">برای دیدن و تأیید/رد کردن، به «درخواست‌های راهنمایی» بروید.</span>
        </>) : (<>
          <span className="text-sm font-bold">درخواست‌های راهنمایی</span>
          <span className="mr-2 text-xs text-muted-foreground">درخواست‌هایی که دانشجویان برای راهنماییِ شما فرستاده‌اند.</span>
        </>)}
      </Link>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">در انتظار تأیید درخواست دفاع</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {data.pending.length === 0
            ? <p className="py-4 text-center text-xs text-muted-foreground">برای شما هنوز پایان‌نامه‌ای ثبت نشده</p>
            : (
              <table className="w-full border-collapse text-right text-xs">
                <thead><tr className="border-b border-border text-muted-foreground">
                  <th className="p-2">دانشجو</th><th className="p-2">عنوان پایان‌نامه</th>
                  <th className="p-2">همانندجویی پروپوزال</th><th className="p-2">تاریخ درخواست</th><th className="p-2">تصمیم</th>
                </tr></thead>
                <tbody>
                  {data.pending.map((r) => (
                    <tr key={r.auditId} className="border-b border-border/50 last:border-0">
                      <td className="p-2 font-bold">{r.studentName}
                        <div className="text-[10px] font-normal text-muted-foreground">{faDigits(r.studentCode)}</div></td>
                      <td className="p-2">{r.title}</td>
                      <td className="p-2">{r.similarity == null ? '—' : `${faNumber(r.similarity)}٪`}</td>
                      <td className="p-2">{faDateTime(r.requestedAt)}</td>
                      <td className="p-2">
                        {r.canDecide ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <Input className="h-7 w-40 text-[11px]" placeholder="دلیل رد (در صورت رد)"
                              value={reasons[r.auditId] ?? ''}
                              onChange={(e) => setReasons({ ...reasons, [r.auditId]: e.target.value })} />
                            <Button size="sm" className="h-7" disabled={decideMut.isPending}
                              onClick={() => decideMut.mutate({ auditId: r.auditId, approved: true })}>تأیید</Button>
                            <Button size="sm" variant="outline" className="h-7 text-rose-600" disabled={decideMut.isPending}
                              onClick={() => decideMut.mutate({ auditId: r.auditId, approved: false })}>رد</Button>
                          </div>
                        ) : <span className="text-muted-foreground">مشاور</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">جلسات دفاع آینده</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {data.upcoming.length === 0
            ? <p className="py-4 text-center text-xs text-muted-foreground">جلسهٔ دفاع آینده‌ای نیست.</p>
            : (
              <table className="w-full border-collapse text-right text-xs">
                <thead><tr className="border-b border-border text-muted-foreground">
                  <th className="p-2">دانشجو</th><th className="p-2">عنوان پایان‌نامه</th>
                  <th className="p-2">زمان دفاع</th><th className="p-2">اتاق</th><th className="p-2">نقش من</th>
                </tr></thead>
                <tbody>
                  {data.upcoming.map((r) => (
                    <tr key={r.sessionId} className="border-b border-border/50 last:border-0">
                      <td className="p-2 font-bold">{r.studentName}
                        <div className="text-[10px] font-normal text-muted-foreground">{faDigits(r.studentCode)}</div></td>
                      <td className="p-2">{r.title}</td>
                      <td className="p-2">{faDateTime(r.scheduledAt)}</td>
                      <td className="p-2">{r.roomName}</td>
                      <td className="p-2">{r.roleLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">نتایج جلسات دفاع گذشته (نمرهٔ کیفی در انتظار)</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {data.pendingGrades.length === 0
            ? <p className="py-4 text-center text-xs text-muted-foreground">موردی نیست.</p>
            : (
              <table className="w-full border-collapse text-right text-xs">
                <thead><tr className="border-b border-border text-muted-foreground">
                  <th className="p-2">دانشجو</th><th className="p-2">عنوان پایان‌نامه</th>
                  <th className="p-2">نتیجهٔ دفاع</th><th className="p-2">تاریخ دفاع</th>
                </tr></thead>
                <tbody>
                  {data.pendingGrades.map((r) => (
                    <tr key={r.auditId} className="border-b border-border/50 last:border-0">
                      <td className="p-2 font-bold">{r.studentName}
                        <div className="text-[10px] font-normal text-muted-foreground">{faDigits(r.studentCode)}</div></td>
                      <td className="p-2">{r.title}</td>
                      <td className="p-2">{RESULT_FA[r.sessionResult ?? r.defenseResult ?? ''] ?? 'قبول'}</td>
                      <td className="p-2">{faDateTime(r.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">بایگانی پایان‌نامه‌های بسته‌شده</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {data.archive.length === 0
            ? <p className="py-4 text-center text-xs text-muted-foreground">موردی نیست.</p>
            : (
              <table className="w-full border-collapse text-right text-xs">
                <thead><tr className="border-b border-border text-muted-foreground">
                  <th className="p-2">دانشجو</th><th className="p-2">عنوان پایان‌نامه</th>
                  <th className="p-2">وضعیت درخواست</th><th className="p-2">نتیجه</th><th className="p-2">آخرین به‌روزرسانی</th>
                </tr></thead>
                <tbody>
                  {data.archive.map((r) => (
                    <tr key={r.auditId} className="border-b border-border/50 last:border-0">
                      <td className="p-2 font-bold">{r.studentName}
                        <div className="text-[10px] font-normal text-muted-foreground">{faDigits(r.studentCode)}</div></td>
                      <td className="p-2">{r.title}</td>
                      <td className="p-2">{statusLabel(r)}</td>
                      <td className="p-2">{resultLabel(r)}</td>
                      <td className="p-2">{faDateTime(r.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </CardContent>
      </Card>
    </div>
  );
}

export function ProfessorThesisRequestsPage() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['professor-thesis-requests'], queryFn: getProfessorThesisRequests, staleTime: 30_000,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [titles, setTitles] = useState<Record<number, string>>({});
  const invalidate = () => qc.invalidateQueries({ queryKey: ['professor-thesis-requests'] });
  const onErr = (e: Error) => setMsg(e.message);
  const decideMut = useMutation({
    mutationFn: (input: { requestId: number; decision: 'APPROVE' | 'REJECT' }) =>
      decideSupervisorRequest({ ...input, note: notes[input.requestId] || undefined }),
    onSuccess: async () => { setMsg('تصمیم ثبت شد.'); await invalidate(); },
    onError: onErr,
  });
  const returnMut = useMutation({
    mutationFn: (requestId: number) => returnSupervisorRequest(requestId, notes[requestId] ?? ''),
    onSuccess: async () => { setMsg('درخواست برای اصلاح به دانشجو ارجاع شد.'); await invalidate(); },
    onError: onErr,
  });
  const titleMut = useMutation({
    mutationFn: (requestId: number) => editSupervisorRequestTitle(requestId, titles[requestId] ?? ''),
    onSuccess: async () => { setMsg('عنوان ذخیره شد.'); await invalidate(); },
    onError: onErr,
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm font-bold text-rose-700">
      {(error as Error | null)?.message ?? 'دریافت درخواست‌ها ناموفق بود.'}
    </CardContent></Card>;
  }
  const pending = data.rows.filter((r) => r.status === 'SUBMITTED');
  const history = data.rows.filter((r) => r.status !== 'SUBMITTED');

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-800 to-violet-700 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">درخواست‌های راهنمایی پایان‌نامه/رساله</h1>
          <p className="mt-0.5 text-xs text-indigo-100">
            ظرفیت راهنمایی خود را می‌بینید؛ درخواست‌ها را تأیید/رد کنید، برای اصلاح به دانشجو ارجاع دهید یا عنوان را ویرایش کنید.
          </p>
        </CardContent>
      </Card>
      {msg ? <p className="text-xs text-muted-foreground">{msg}</p> : null}

      {data.quotas.length > 0 ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">
            ظرفیت راهنمایی من{data.academicYear ? ` — ${faDigits(String(data.academicYear))}` : ''}
          </CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full border-collapse text-right text-xs">
              <thead><tr className="border-b border-border text-muted-foreground">
                <th className="p-2">رشته</th><th className="p-2">ظرفیت تأییدشده</th>
                <th className="p-2">مصرف</th><th className="p-2">باقی‌مانده</th><th className="p-2">وضعیت</th>
              </tr></thead>
              <tbody>
                {data.quotas.map((q) => (
                  <tr key={q.id} className="border-b border-border/50 last:border-0">
                    <td className="p-2 font-bold">{q.majorName ?? '—'}</td>
                    <td className="p-2">{q.approvedCapacity == null ? '—' : faNumber(q.approvedCapacity)}</td>
                    <td className="p-2">{faNumber(q.used)}</td>
                    <td className="p-2">{faNumber(q.remaining)}</td>
                    <td className="p-2">
                      <Badge variant="secondary">{QUOTA_STATUS_FA[q.status] ?? q.status}</Badge>
                      {q.status === 'PROPOSED' ? <span className="mr-1 text-[10px] text-muted-foreground">(در انتظار تأیید معاونت)</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">
          جدول درخواست‌های پایان‌نامه ({faNumber(pending.length)})
        </CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {pending.length === 0
            ? <p className="py-4 text-center text-xs text-muted-foreground">درخواستی در انتظار بررسی ندارید.</p>
            : pending.map((r) => (
              <div key={r.id} className="space-y-2 rounded-xl border border-border p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-black">{r.studentName}</span>
                  <span className="text-muted-foreground">{faDigits(r.studentCode)}</span>
                  <span>{r.majorName ?? ''}</span>
                  <Badge variant="secondary">{REQUEST_STATUS_FA[r.status] ?? r.status}</Badge>
                  <span className="text-muted-foreground">سال {faDigits(String(r.academicYear))}</span>
                  <span className="text-muted-foreground">{faDateTime(r.createdAt)}</span>
                  <ThesisSlaBadge sla={r} />
                </div>
                <p><span className="font-bold">عنوان/موضوع:</span> {r.titleFa ?? '—'}</p>
                {r.attachments.length > 0 ? (
                  <p className="text-muted-foreground">
                    پیوست‌ها: {r.attachments.map((a) => a.label || a.fileName).join('، ')}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-64"><Label>توضیح</Label>
                    <Input className="mt-1 h-8" value={notes[r.id] ?? ''}
                      onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
                  </div>
                  <Button size="sm" disabled={decideMut.isPending}
                    onClick={() => decideMut.mutate({ requestId: r.id, decision: 'APPROVE' })}>تأیید درخواست</Button>
                  <Button size="sm" variant="outline" className="text-rose-600" disabled={decideMut.isPending}
                    onClick={() => decideMut.mutate({ requestId: r.id, decision: 'REJECT' })}>رد درخواست</Button>
                  <Button size="sm" variant="outline" disabled={returnMut.isPending}
                    onClick={() => returnMut.mutate(r.id)}>ارجاع جهت اصلاح</Button>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-80"><Label>ویرایش عنوان</Label>
                    <Input className="mt-1 h-8" value={titles[r.id] ?? r.titleFa ?? ''}
                      onChange={(e) => setTitles({ ...titles, [r.id]: e.target.value })} />
                  </div>
                  <Button size="sm" variant="outline" disabled={titleMut.isPending}
                    onClick={() => titleMut.mutate(r.id)}>ذخیرهٔ عنوان</Button>
                </div>
              </div>
            ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">سوابق درخواست‌ها</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {history.length === 0
            ? <p className="py-4 text-center text-xs text-muted-foreground">سابقه‌ای وجود ندارد.</p>
            : (
              <table className="w-full border-collapse text-right text-xs">
                <thead><tr className="border-b border-border text-muted-foreground">
                  <th className="p-2">دانشجو</th><th className="p-2">عنوان</th>
                  <th className="p-2">وضعیت</th><th className="p-2">سال</th><th className="p-2">توضیح</th>
                </tr></thead>
                <tbody>
                  {history.map((r) => (
                    <tr key={r.id} className="border-b border-border/50 last:border-0">
                      <td className="p-2 font-bold">{r.studentName}
                        <div className="text-[10px] font-normal text-muted-foreground">{faDigits(r.studentCode)}</div></td>
                      <td className="p-2">{r.titleFa ?? '—'}</td>
                      <td className="p-2"><Badge variant="secondary">{REQUEST_STATUS_FA[r.status] ?? r.status}</Badge></td>
                      <td className="p-2">{faDigits(String(r.academicYear))}</td>
                      <td className="p-2">{r.supervisorDecisionNote ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </CardContent>
      </Card>
    </div>
  );
}

export function ProfessorThesisResearchAreasPage() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['professor-research-areas'], queryFn: getProfessorResearchAreas, staleTime: 30_000,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ quotaId: '', title: '', description: '', keywords: '', sortOrder: '' });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['professor-research-areas'] });
  const onErr = (e: Error) => setMsg(e.message);
  const createMut = useMutation({
    mutationFn: () => createResearchArea({
      quotaId: Number(form.quotaId), title: form.title,
      description: form.description || undefined, keywords: form.keywords || undefined,
      sortOrder: form.sortOrder ? Number(form.sortOrder) : undefined,
    }),
    onSuccess: async () => {
      setMsg('حوزهٔ پژوهشی ثبت شد.');
      setForm({ ...form, title: '', description: '', keywords: '' });
      await invalidate();
    },
    onError: onErr,
  });
  const toggleMut = useMutation({
    mutationFn: (input: { id: number; isActive: boolean }) => updateResearchArea(input),
    onSuccess: async () => invalidate(),
    onError: onErr,
  });
  const deactivateMut = useMutation({
    mutationFn: (id: number) => deactivateResearchArea(id),
    onSuccess: async () => { setMsg('حوزه غیرفعال شد.'); await invalidate(); },
    onError: onErr,
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm font-bold text-rose-700">
      {(error as Error | null)?.message ?? 'دریافت حوزه‌های پژوهشی ناموفق بود.'}
    </CardContent></Card>;
  }

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-800 to-violet-700 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">حوزه‌های پژوهشی من</h1>
          <p className="mt-0.5 text-xs text-indigo-100">
            پس از تأیید سهمیه، حوزه‌های پژوهشی را ثبت کنید. انتخاب حوزه توسط دانشجو اختیاری است.
          </p>
        </CardContent>
      </Card>
      {msg ? <p className="text-xs text-muted-foreground">{msg}</p> : null}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">ثبت حوزهٔ پژوهشی جدید</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap items-end gap-2 text-[11px]">
          <div className="w-64"><Label>سهمیهٔ تأییدشده</Label>
            <select value={form.quotaId} onChange={(e) => setForm({ ...form, quotaId: e.target.value })}
              className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
              <option value="">انتخاب...</option>
              {data.quotas.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.majorName ?? '—'} — {faDigits(String(q.academicYear))} ({QUOTA_STATUS_FA[q.status] ?? q.status})
                </option>
              ))}
            </select>
          </div>
          <div className="w-64"><Label>عنوان</Label>
            <Input className="mt-1 h-8" value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div className="w-64"><Label>توضیح</Label>
            <Input className="mt-1 h-8" value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="w-48"><Label>کلیدواژه‌ها</Label>
            <Input className="mt-1 h-8" value={form.keywords}
              onChange={(e) => setForm({ ...form, keywords: e.target.value })} />
          </div>
          <div className="w-24"><Label>ترتیب</Label>
            <Input type="number" dir="ltr" className="mt-1 h-8" value={form.sortOrder}
              onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} />
          </div>
          <Button size="sm" disabled={createMut.isPending || !form.quotaId || form.title.trim().length < 3}
            onClick={() => createMut.mutate()}>ثبت حوزه</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">
          جدول حوزه‌های پژوهشی ({faNumber(data.areas.length)})
        </CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="p-2">عنوان</th><th className="p-2">توضیح/کلیدواژه</th>
              <th className="p-2">وضعیت</th><th className="p-2">عملیات</th>
            </tr></thead>
            <tbody>
              {data.areas.length === 0 ? (
                <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">حوزه‌ای ثبت نشده است.</td></tr>
              ) : data.areas.map((a) => (
                <tr key={a.id} className="border-b border-border/50 last:border-0">
                  <td className="p-2 font-bold">{a.title}</td>
                  <td className="p-2">
                    {a.description ?? ''}
                    {a.keywords ? <div className="text-[10px] text-muted-foreground">{a.keywords}</div> : null}
                  </td>
                  <td className="p-2">
                    <Badge variant="secondary">{a.isActive ? 'فعال' : 'غیرفعال'}</Badge>
                  </td>
                  <td className="p-2">
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" className="h-7" disabled={toggleMut.isPending}
                        onClick={() => toggleMut.mutate({ id: a.id, isActive: !a.isActive })}>
                        {a.isActive ? 'غیرفعال' : 'فعال'}
                      </Button>
                      {a.isActive ? (
                        <Button size="sm" variant="ghost" className="h-7 text-rose-600" disabled={deactivateMut.isPending}
                          onClick={() => deactivateMut.mutate(a.id)}>حذف</Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
