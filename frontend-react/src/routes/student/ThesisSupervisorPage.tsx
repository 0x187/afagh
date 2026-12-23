import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ThesisSlaBadge } from '@/components/thesis-sla-badge';
import {
  cancelSupervisorRequest,
  getStudentThesisSupervisor,
  REQUEST_STATUS_FA,
  reviseSupervisorRequest,
  submitSupervisorRequest,
  thesisAttachmentCategory,
  uploadThesisAttachment,
} from '@/lib/edu-api';
import { faDigits, faNumber } from '@/lib/fa';

// ═══ Student thesis supervisor selection — port of student/thesis-supervisor ═══

const MAX_FILES = 5;

const DOC_LABEL_FA: Record<string, string> = {
  PROPOSAL: 'پروپوزال',
  SUPPORT_LETTER: 'نامهٔ حمایت سازمانی',
  IP_ASSIGNMENT: 'فرم واگذاری حقوق',
  SIMILARITY: 'گزارش همانندجویی',
  FINAL_THESIS: 'فایل نهایی پایان‌نامه',
};

function docLabel(label: string | null): string {
  if (!label) return '';
  return DOC_LABEL_FA[label] ?? label;
}

function faDate(value: string | null): string {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(value));
  } catch {
    return faDigits(value.slice(0, 10));
  }
}

export function StudentThesisSupervisorPage() {
  const qc = useQueryClient();
  const [year, setYear] = useState<number | undefined>(undefined);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['student-thesis-supervisor', year],
    queryFn: () => getStudentThesisSupervisor(year),
    staleTime: 30_000,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({
    quotaId: '', areaId: '', titleFa: '', titleEn: '', abstractText: '', keywords: '',
  });
  const [files, setFiles] = useState<File[]>([]);
  const [docFiles, setDocFiles] = useState<Record<string, File | null>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const [revise, setRevise] = useState<{ requestId: number; titleFa: string; abstractText: string } | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['student-thesis-supervisor'] });
  const onErr = (e: Error) => setMsg(e.message);

  const uploadAll = async (): Promise<{ documentId: number; label: string }[]> => {
    const docs = Object.entries(docFiles).filter(([, f]) => f != null) as [string, File][];
    if (files.length === 0 && docs.length === 0) return [];
    const categoryId = await thesisAttachmentCategory();
    const out: { documentId: number; label: string }[] = [];
    // Required documents (THESIS_REQUIRED_DOCUMENTS) are tagged by code.
    for (const [code, f] of docs) {
      const docId = await uploadThesisAttachment(f, categoryId);
      out.push({ documentId: docId, label: code });
    }
    for (const f of files.slice(0, MAX_FILES)) {
      const docId = await uploadThesisAttachment(f, categoryId);
      out.push({ documentId: docId, label: f.name });
    }
    return out;
  };

  const submitMut = useMutation({
    mutationFn: async () => {
      const attachments = await uploadAll();
      return submitSupervisorRequest({
        quotaId: Number(form.quotaId),
        requestedResearchAreaId: form.areaId ? Number(form.areaId) : null,
        titleFa: form.titleFa,
        titleEn: form.titleEn || undefined,
        abstractText: form.abstractText || undefined,
        keywords: form.keywords || undefined,
        attachments: attachments.length ? attachments : undefined,
      });
    },
    onSuccess: async (res) => {
      setMsg(res.warning ? `درخواست ثبت شد؛ پیوست‌ها: ${res.warning}` : 'درخواست استاد راهنما ثبت شد.');
      setFiles([]);
      setDocFiles({});
      await invalidate();
    },
    onError: onErr,
  });
  const cancelMut = useMutation({
    mutationFn: (requestId: number) => cancelSupervisorRequest(requestId),
    onSuccess: async () => { setMsg('درخواست لغو شد.'); await invalidate(); },
    onError: onErr,
  });
  const reviseMut = useMutation({
    mutationFn: async () => {
      const uploaded = await uploadAll();
      const existing = (data?.requests.find((r) => r.id === revise!.requestId)?.attachments ?? [])
        .map((a) => ({ documentId: a.documentId, label: a.label }));
      await reviseSupervisorRequest({
        requestId: revise!.requestId,
        titleFa: revise!.titleFa || undefined,
        abstractText: revise!.abstractText || undefined,
        attachments: uploaded.length ? [...existing, ...uploaded] : undefined,
      });
    },
    onSuccess: async () => {
      setMsg('درخواست اصلاح و مجدداً به استاد ارسال شد.');
      setRevise(null);
      setFiles([]);
      setDocFiles({});
      await invalidate();
    },
    onError: onErr,
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm font-bold text-rose-700">
      {(error as Error | null)?.message ?? 'دریافت اطلاعات انتخاب استاد راهنما ناموفق بود.'}
    </CardContent></Card>;
  }

  const selectedQuota = data.supervisors.find((s) => String(s.id) === form.quotaId);
  const hasActive = data.requests.some((r) =>
    ['SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED', 'RETURNED'].includes(r.status));

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-800 to-violet-700 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">انتخاب استاد راهنما</h1>
          <p className="mt-0.5 text-xs text-indigo-100">
            انتخاب استاد، حوزهٔ پژوهشی و ثبت درخواست اولیه — سال مبنا {faDigits(String(data.basisYear))}
            {data.basis === 'STUDENT_ENTRY_YEAR' ? ' (بر اساس سال ورود)' : ' (بر اساس سال تحصیلی)'}
          </p>
        </CardContent>
      </Card>
      {msg ? <p className="text-xs text-muted-foreground">{msg}</p> : null}
      {data.eligibility.warning ? (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          {data.eligibility.warning}
        </p>
      ) : null}
      {data.eligibility.reason ? (
        <p className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs font-bold text-rose-800">
          {data.eligibility.reason}
        </p>
      ) : null}
      {!data.quotaEnabled ? (
        <p className="rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
          سهمیهٔ راهنمایی در تنظیمات سامانه فعال نیست؛ انتخاب استاد راهنما از مسیر پروپوزال انجام می‌شود.
        </p>
      ) : null}

      {data.allowOtherEntryYears ? (
        <div className="flex items-end gap-2 text-[11px]">
          <div className="w-40"><Label>سال مبنا (ورودی)</Label>
            <Input type="number" dir="ltr" className="mt-1 h-8" defaultValue={data.basisYear}
              onKeyDown={(e) => {
                if (e.key === 'Enter') setYear(Number((e.target as HTMLInputElement).value) || undefined);
              }} />
          </div>
          <span className="pb-1 text-muted-foreground">
            پیش‌فرض: {faDigits(String(data.defaultBasisYear))}
          </span>
        </div>
      ) : null}

      {data.quotaEnabled && data.eligibility.ok && !hasActive ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">انتخاب استاد و ثبت درخواست</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {data.supervisors.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                استاد دارای ظرفیت تأییدشده‌ای برای رشته و سال مبنای شما یافت نشد.
              </p>
            ) : (
              <div className="flex flex-wrap items-end gap-2 text-[11px]">
                <div className="w-64"><Label>استاد</Label>
                  <select value={form.quotaId}
                    onChange={(e) => setForm({ ...form, quotaId: e.target.value, areaId: '' })}
                    className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
                    <option value="">— انتخاب —</option>
                    {data.supervisors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.supervisorName ?? '—'} — ظرفیت باقی‌مانده: {faNumber(s.remaining)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="w-64"><Label>حوزهٔ پژوهشی (اختیاری)</Label>
                  <select value={form.areaId} disabled={!selectedQuota}
                    onChange={(e) => setForm({ ...form, areaId: e.target.value })}
                    className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
                    <option value="">بدون انتخاب حوزه</option>
                    {(selectedQuota?.areas ?? []).map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
                  </select>
                </div>
                <div className="w-80"><Label>عنوان فارسی پیشنهادی</Label>
                  <Input className="mt-1 h-8" value={form.titleFa}
                    onChange={(e) => setForm({ ...form, titleFa: e.target.value })} />
                </div>
                <div className="w-64"><Label>عنوان انگلیسی (اختیاری)</Label>
                  <Input className="mt-1 h-8" dir="ltr" value={form.titleEn}
                    onChange={(e) => setForm({ ...form, titleEn: e.target.value })} />
                </div>
                <div className="w-80"><Label>چکیدهٔ اولیه (اختیاری)</Label>
                  <Input className="mt-1 h-8" value={form.abstractText}
                    onChange={(e) => setForm({ ...form, abstractText: e.target.value })} />
                </div>
                <div className="w-56"><Label>کلیدواژه‌ها (اختیاری)</Label>
                  <Input className="mt-1 h-8" value={form.keywords}
                    onChange={(e) => setForm({ ...form, keywords: e.target.value })} />
                </div>
                {(data.requiredDocuments ?? []).map((doc) => (
                  <div key={doc.code} className="w-56">
                    <Label>مدرک الزامی: {doc.label} *</Label>
                    <Input type="file" className="mt-1 h-8"
                      onChange={(e) => setDocFiles({ ...docFiles, [doc.code]: e.target.files?.[0] ?? null })} />
                  </div>
                ))}
                <div className="w-56"><Label>پیوست اضافی (حداکثر {faNumber(MAX_FILES)} فایل، هر فایل ۱۰ مگابایت)</Label>
                  <Input ref={fileRef} type="file" multiple className="mt-1 h-8"
                    onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, MAX_FILES))} />
                </div>
                <Button size="sm" disabled={submitMut.isPending || !form.quotaId || form.titleFa.trim().length < 5}
                  onClick={() => submitMut.mutate()}>ثبت درخواست</Button>
              </div>
            )}
            {files.length > 0 ? (
              <p className="text-[11px] text-muted-foreground">
                فایل‌های انتخاب‌شده: {files.map((f) => f.name).join('، ')}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">
          جدول درخواست‌های استاد راهنما ({faNumber(data.requests.length)})
        </CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="p-2">استاد</th><th className="p-2">عنوان</th>
              <th className="p-2">حوزهٔ پژوهشی</th><th className="p-2">وضعیت</th>
              <th className="p-2">تاریخ</th><th className="p-2">عملیات</th>
            </tr></thead>
            <tbody>
              {data.requests.length === 0 ? (
                <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">درخواستی ثبت نشده است.</td></tr>
              ) : data.requests.map((r) => (
                <tr key={r.id} className="border-b border-border/50 last:border-0">
                  <td className="p-2 font-bold">{r.supervisorName ?? '—'}</td>
                  <td className="p-2">{r.titleFa ?? '—'}
                    {r.attachments.length > 0 ? (
                      <div className="text-[10px] text-muted-foreground">
                        پیوست‌ها: {r.attachments.map((a) => docLabel(a.label) || a.fileName).join('، ')}
                      </div>
                    ) : null}
                    {r.supervisorDecisionNote ? (
                      <div className="text-[10px] text-muted-foreground">دلیل استاد: {r.supervisorDecisionNote}</div>
                    ) : null}
                  </td>
                  <td className="p-2">{r.researchAreaTitle ?? '—'}</td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      <Badge variant="secondary">{REQUEST_STATUS_FA[r.status] ?? r.status}</Badge>
                      <ThesisSlaBadge sla={r} />
                    </div>
                  </td>
                  <td className="p-2">{faDate(r.createdAt)}</td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      {r.status === 'SUBMITTED' ? (
                        <Button size="sm" variant="outline" className="h-7 text-rose-600"
                          disabled={cancelMut.isPending} onClick={() => cancelMut.mutate(r.id)}>لغو</Button>
                      ) : null}
                      {r.status === 'RETURNED' ? (
                        <Button size="sm" className="h-7"
                          onClick={() => setRevise({ requestId: r.id, titleFa: r.titleFa ?? '', abstractText: '' })}>
                          اصلاح و ارسال مجدد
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

      {revise ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">اصلاح و ارسال مجدد به استاد</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-end gap-2 text-[11px]">
            <div className="w-80"><Label>عنوان اصلاح‌شده</Label>
              <Input className="mt-1 h-8" value={revise.titleFa}
                onChange={(e) => setRevise({ ...revise, titleFa: e.target.value })} />
            </div>
            <div className="w-80"><Label>چکیدهٔ اصلاح‌شده (اختیاری)</Label>
              <Input className="mt-1 h-8" value={revise.abstractText}
                onChange={(e) => setRevise({ ...revise, abstractText: e.target.value })} />
            </div>
            {(data.requiredDocuments ?? []).map((doc) => (
              <div key={doc.code} className="w-56">
                <Label>مدرک الزامی: {doc.label}</Label>
                <Input type="file" className="mt-1 h-8"
                  onChange={(e) => setDocFiles({ ...docFiles, [doc.code]: e.target.files?.[0] ?? null })} />
              </div>
            ))}
            <div className="w-56"><Label>پیوست جدید (اختیاری)</Label>
              <Input type="file" multiple className="mt-1 h-8"
                onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, MAX_FILES))} />
            </div>
            <Button size="sm" disabled={reviseMut.isPending} onClick={() => reviseMut.mutate()}>
              ارسال مجدد به استاد
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRevise(null)}>انصراف</Button>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
