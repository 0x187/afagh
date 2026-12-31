// ═══ Cluster 9 parity: filters & dashboards UI (connectable components) ═══
//
// Wiring (reported, App.tsx untouched): mount
//   <AttendanceControlFiltered/> on admin/attendance-control,
//   <StudentFinanceDashboardFull/> on admin/student-finance,
//   <SmsBulkTemplated audience={...}/> inside admin/broadcast,
//   <ExamStaffPresence sessionId={...}/> in the exam session view,
//   <GeoMinistryCoding/> where coding reference data is shown.
// All data comes from the new /api/v2 endpoints in
// backend-go/internal/httpapi/filters_dashboards*.go.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { apiGet, apiPost } from '@/lib/api';
import { faDigits, faNumber } from '@/lib/fa';

const inputCls =
  'rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

// ── attendance-control filter ──

type ControlRow = {
  roomId: number; roomName: string; buildingName: string | null;
  sessionId: number; startTime: string; endTime: string;
  courseTitle: string; courseCode: string; groupNumber: number;
  professorName: string; professorStaffCode: string | null; facultyName: string | null;
  state: 'BEFORE' | 'OPEN' | 'CLOSED'; windowFrom: string; windowTo: string;
  recorded: boolean; recordedAt: string | null; recordedBy: string | null;
  recordedMethod: string | null; merged: boolean; memberCount: number;
  memberTitles: string[]; memberSessionIds: number[];
};
type ControlData = {
  date: string; todayJalali: string; minuteNow: number;
  rooms: { id: number; name: string; buildingName: string | null }[];
  rows: ControlRow[];
};
const DAY_FA = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
const STATE_FA: Record<ControlRow['state'], string> = {
  BEFORE: 'پنجره هنوز باز نشده', OPEN: 'پنجرهٔ ثبت باز است', CLOSED: 'پنجره بسته شده',
};

export function AttendanceControlFiltered() {
  const qc = useQueryClient();
  const [date, setDate] = useState('');
  const [day, setDay] = useState('');
  const [applied, setApplied] = useState<{ date: string; day: string }>({ date: '', day: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['attendance-control-filtered', applied],
    queryFn: () => {
      const p = new URLSearchParams();
      if (applied.date) p.set('date', applied.date);
      else if (applied.day) p.set('day', applied.day);
      const qs = p.toString();
      return apiGet<{ ok: boolean; data: ControlData }>(
        `/admin/attendance/control/filtered${qs ? `?${qs}` : ''}`,
      ).then((r) => r.data);
    },
    staleTime: 15_000,
  });
  const recordMut = useMutation({
    mutationFn: (sessionId: number) => apiPost('/admin/attendance/record', { sessionId }),
    onSuccess: async () => {
      setMsg('تشکیل کلاس ثبت شد.');
      await qc.invalidateQueries({ queryKey: ['attendance-control-filtered'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError || !q.data) {
    return <Card><CardContent className="py-8 text-center text-sm">دریافت جلسات ناموفق بود.</CardContent></Card>;
  }
  const data = q.data;
  return (
    <div className="space-y-3" dir="rtl">
      <Card className="border-indigo-200 bg-indigo-50 dark:border-indigo-900 dark:bg-indigo-950">
        <CardContent className="p-4">
          <h1 className="text-sm font-black">کنترل حضور و غیاب کلاس‌ها</h1>
          <p className="mt-0.5 text-xs">
            {faDigits(data.date)} · {faNumber(data.rooms.length)} اتاق تحت مسئولیت شما ·{' '}
            {faNumber(data.rows.length)} جلسه
          </p>
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-bold">
          تاریخ (جلالی)
          <input
            value={date} onChange={(e) => setDate(e.target.value)} placeholder="1403/07/15"
            dir="ltr" className={`${inputCls} mt-1 block font-mono`}
          />
        </label>
        <label className="text-xs font-bold">
          یا روز هفته (نزدیک‌ترین)
          <select value={day} onChange={(e) => setDay(e.target.value)} className={`${inputCls} mt-1 block`}>
            <option value="">—</option>
            {DAY_FA.map((label, i) => (
              <option key={label} value={i}>{label}</option>
            ))}
          </select>
        </label>
        <Button size="sm" onClick={() => setApplied({ date: date.trim(), day })}>نمایش</Button>
        <Button
          size="sm" variant="secondary"
          onClick={() => { setDate(''); setDay(''); setApplied({ date: '', day: '' }); }}
        >
          امروز
        </Button>
      </div>
      {msg ? <div className="rounded-xl border px-4 py-2 text-xs font-bold">{msg}</div> : null}
      {data.rooms.length === 0 ? (
        <Card><CardContent className="py-8 text-center text-xs font-bold">
          هنوز هیچ اتاقی به شما سپرده نشده است. از مدیر سامانه بخواهید در صفحهٔ «تخصیص کارشناس به
          اتاق‌ها» اتاق‌های تحت مسئولیت شما را تعیین کند.
        </CardContent></Card>
      ) : data.rows.length === 0 ? (
        <Card><CardContent className="py-8 text-center text-sm">در این تاریخ جلسه‌ای در اتاق‌های شما نیست.</CardContent></Card>
      ) : (
        <div className="space-y-2">
          {data.rows.map((r) => (
            <Card key={r.sessionId}>
              <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3.5">
                <div className="min-w-0">
                  <p className="text-xs font-black">
                    {r.roomName}
                    {r.buildingName ? ` · ${r.buildingName}` : ''}
                    {r.merged ? <Badge variant="outline" className="ms-1 text-[9px]">ادغامی ({faNumber(r.memberCount)})</Badge> : null}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {r.merged ? r.memberTitles.join(' + ') : r.courseTitle} · گروه {faNumber(r.groupNumber)} ·
                    استاد: {r.professorName}
                    {r.facultyName ? ` · ${r.facultyName}` : ''}
                  </p>
                  <p className="mt-0.5 text-[11px]">
                    {STATE_FA[r.state]}
                    {r.windowFrom ? ` (${faDigits(r.windowFrom)} تا ${faDigits(r.windowTo)})` : ''}
                    {r.recordedBy ? ` · ثبت‌کننده: ${r.recordedBy}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px]" dir="ltr">
                    {faDigits(r.startTime)}–{faDigits(r.endTime)}
                  </span>
                  {r.recorded ? (
                    <Badge className="border-transparent bg-emerald-100 text-emerald-800">ثبت‌شده</Badge>
                  ) : (
                    <Button
                      size="sm" disabled={recordMut.isPending || r.state !== 'OPEN'}
                      onClick={() => recordMut.mutate(r.sessionId)}
                    >
                      ثبت تشکیل
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ── student-finance full dashboard ──

type FinanceDashboard = {
  totals: { charged: number; paid: number; txns: number; totalDebtTop: number; debtorSampleCount: number };
  debtors: { balance: number; studentCode: string; firstName: string | null; lastName: string | null }[];
  pending: { trackingCode: string; status: string; title: string | null; step: string; firstName: string | null; lastName: string | null }[];
  recent: {
    transactionType: string; amount: number; description: string | null;
    createdAt: string | null; depositType: string | null; depositDate: string | null;
    studentCode: string; firstName: string | null; lastName: string | null; isDebit: boolean;
  }[];
  depositTypeOptions: string[];
  byDepositType: { depositType: string; txnCount: number; totalAmount: number }[];
  missingDateCount: number;
  depositType: string;
};

export function StudentFinanceDashboardFull() {
  const [depositType, setDepositType] = useState('');
  const q = useQuery({
    queryKey: ['student-finance-dashboard', depositType],
    queryFn: () =>
      apiGet<{ ok: boolean; data: FinanceDashboard }>(
        `/admin/student-finance/dashboard${depositType ? `?depositType=${encodeURIComponent(depositType)}` : ''}`,
      ).then((r) => r.data),
    staleTime: 20_000,
  });
  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError || !q.data) {
    return <Card><CardContent className="py-8 text-center text-sm">دریافت داشبورد مالی ناموفق بود.</CardContent></Card>;
  }
  const d = q.data;
  const methodTotal = d.byDepositType.reduce((s, r) => s + r.totalAmount, 0);
  const methodCount = d.byDepositType.reduce((s, r) => s + r.txnCount, 0);
  const kpis: [string, string][] = [
    ['جمع شارژ/بدهی (ریال)', faNumber(Math.round(d.totals.charged))],
    ['جمع وصولی/بستانکاری (ریال)', faNumber(Math.round(d.totals.paid))],
    ['مانده بدهی دانشجویان برتر (ریال)', faNumber(Math.round(d.totals.totalDebtTop))],
    ['دانشجویان بدهکار (نمونهٔ برتر)', d.totals.debtorSampleCount ? `${faNumber(d.totals.debtorSampleCount)} دانشجو` : '—'],
  ];
  return (
    <div className="space-y-4" dir="rtl">
      <h1 className="text-lg font-black">💳 امور مالی دانشجویان</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {kpis.map(([label, value]) => (
          <Card key={label}><CardContent className="p-3 text-center">
            <p className="text-xl font-bold">{value}</p>
            <p className="text-xs text-muted-foreground">{label}</p>
          </CardContent></Card>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card><CardContent className="p-4">
          <h2 className="mb-3 border-b pb-2 font-bold">دانشجویان بدهکار (بیشترین بدهی)</h2>
          {d.debtors.length === 0 ? <p className="text-center text-sm">دانشجوی بدهکاری ثبت نشده است.</p> : (
            <table className="w-full text-right text-sm"><tbody>
              {d.debtors.map((r) => (
                <tr key={r.studentCode} className="border-t">
                  <td className="p-2 font-semibold">{r.firstName} {r.lastName}</td>
                  <td className="p-2 font-mono text-xs" dir="ltr">{r.studentCode}</td>
                  <td className="p-2 text-end font-bold text-rose-700">{faNumber(Math.round(r.balance))}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <h2 className="mb-3 border-b pb-2 font-bold">پرونده‌های در انتظار اقدام مالی</h2>
          {d.pending.length === 0 ? <p className="text-center text-sm">پرونده‌ای در صف مالی نیست.</p> : (
            <table className="w-full text-right text-sm"><tbody>
              {d.pending.map((r) => (
                <tr key={r.trackingCode} className="border-t">
                  <td className="p-2 font-mono text-xs font-bold" dir="ltr">{r.trackingCode}</td>
                  <td className="p-2">{r.firstName} {r.lastName}</td>
                  <td className="p-2 text-xs">{r.title ?? '—'} · {r.step}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </CardContent></Card>
      </div>
      <Card><CardContent className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2">
          <h2 className="font-bold">تفکیک وصولی بر اساس نوع واریز</h2>
          <span className="text-xs font-bold">{faNumber(methodCount)} تراکنش · جمع {faNumber(Math.round(methodTotal))} ریال</span>
        </div>
        <label className="mb-3 flex flex-wrap items-center gap-2 text-xs font-bold">
          فیلتر نوع واریز:
          <select value={depositType} onChange={(e) => setDepositType(e.target.value)} className={inputCls}>
            <option value="">همهٔ انواع</option>
            {d.depositTypeOptions.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        {d.missingDateCount > 0 ? (
          <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs font-bold text-amber-900">
            ⚠️ از پرداخت‌های این بازه، {faNumber(d.missingDateCount)} ردیف تاریخ واریز ندارند.
          </p>
        ) : (
          <p className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs font-bold text-emerald-900">
            ✅ همهٔ پرداخت‌های این بازه تاریخ واقعی واریز دارند.
          </p>
        )}
        {d.byDepositType.length === 0 ? <p className="text-center text-sm">پرداختی در دفتر مالی ثبت نشده است.</p> : (
          <table className="w-full text-right text-sm"><tbody>
            {d.byDepositType.map((r) => (
              <tr key={r.depositType} className="border-t">
                <td className="p-2 font-semibold">{r.depositType}</td>
                <td className="p-2 text-end">{faNumber(r.txnCount)}</td>
                <td className="p-2 text-end font-bold">{faNumber(Math.round(r.totalAmount))}</td>
                <td className="p-2 text-xs">{methodTotal ? faDigits((Math.abs(r.totalAmount / methodTotal) * 100).toFixed(1)) : '۰'}٪</td>
              </tr>
            ))}
          </tbody></table>
        )}
      </CardContent></Card>
      <Card><CardContent className="p-4">
        <h2 className="mb-3 border-b pb-2 font-bold">آخرین تراکنش‌های دفتر مالی</h2>
        {d.recent.length === 0 ? <p className="text-center text-sm">تراکنشی در دفتر مالی ثبت نشده است.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm"><tbody>
              {d.recent.map((t, i) => (
                <tr key={`${t.studentCode}-${i}`} className="border-t">
                  <td className="p-2 text-xs">{t.createdAt?.slice(0, 10) ?? '—'}</td>
                  <td className="p-2">{t.firstName} {t.lastName} <span className="font-mono text-xs" dir="ltr">{t.studentCode}</span></td>
                  <td className="p-2 text-xs">{t.transactionType}</td>
                  <td className={`p-2 text-xs font-bold ${t.isDebit ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {t.isDebit ? 'بدهکار' : 'بستانکار'}
                  </td>
                  <td className="p-2 text-xs">{t.depositType ?? '—'}</td>
                  <td className="p-2 text-end font-bold">{faNumber(Math.round(t.amount))}</td>
                  <td className="max-w-[220px] truncate p-2 text-xs">{t.description ?? '—'}</td>
                </tr>
              ))}
            </tbody></table>
          </div>
        )}
      </CardContent></Card>
    </div>
  );
}

// ── templated bulk SMS ──

export type SmsAudience = {
  role: 'student' | 'staff' | 'both';
  facultyId: number | null; departmentId: number | null; majorId: number | null;
  entryYear: number | null; termId: number | null; offeringId: number | null;
  activeOnly: boolean;
};
type SmsTemplate = { id: number; code: string; title: string; template: string };
type SmsPreview = {
  ok: boolean; status: string; enabled: boolean; count: number;
  validCount: number; invalidCount: number; maskedSample: string[];
  error?: string; reason?: string;
};
type SmsSend = {
  ok: boolean; status: string; sent: number; failed: number; skipped: number;
  maskedSample: string[]; error?: string; reason?: string;
};

export function SmsBulkTemplated({ audience }: { audience: SmsAudience }) {
  const [templateId, setTemplateId] = useState('1');
  const [preview, setPreview] = useState<SmsPreview | null>(null);
  const [result, setResult] = useState<SmsSend | null>(null);
  const [busy, setBusy] = useState(false);
  const templates = useQuery({
    queryKey: ['sms-bulk-templates'],
    queryFn: () =>
      apiGet<{ ok: boolean; data: { templates: SmsTemplate[]; enabled: boolean; maxPerBatch: number; maxPerDay: number } }>(
        '/admin/broadcast/sms-bulk/templates',
      ).then((r) => r.data),
    staleTime: 60_000,
  });
  const run = async (kind: 'preview' | 'send') => {
    if (kind === 'send' && !window.confirm('پیامک قالبی به مخاطبان فیلترشده ارسال شود؟ این عمل قابل بازگشت نیست.')) return;
    setBusy(true);
    try {
      const body = { templateId: Number(templateId), audience };
      if (kind === 'preview') {
        setPreview(await apiPost<SmsPreview>('/admin/broadcast/sms-bulk/preview', body));
        setResult(null);
      } else {
        setResult(await apiPost<SmsSend>('/admin/broadcast/sms-bulk/send', body));
      }
    } catch (e) {
      setPreview({
        ok: false, status: 'SKIPPED', enabled: false, count: 0, validCount: 0,
        invalidCount: 0, maskedSample: [],
        error: e instanceof Error ? e.message : 'خطا در ارتباط با سرور.',
      });
    } finally {
      setBusy(false);
    }
  };
  const t = templates.data;
  return (
    <Card><CardContent className="space-y-3 p-4" dir="rtl">
      <h2 className="font-bold">پیامک انبوه قالبی</h2>
      <p className="text-xs text-muted-foreground">
        فقط قالب‌های مجاز سامانه ارسال می‌شوند؛ متن آزاد برای پیامک گروهی وجود ندارد.
        {t ? ` سقف هر دسته ${faNumber(t.maxPerBatch)} نفر، سقف روزانه ${faNumber(t.maxPerDay)} پیامک.` : ''}
        {t && !t.enabled ? ' ارسال پیامک گروهی در حال حاضر غیرفعال است.' : ''}
      </p>
      <label className="block text-xs font-bold">
        قالب
        <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={`${inputCls} mt-1 block w-full`}>
          {(t?.templates ?? []).map((tpl) => (
            <option key={tpl.id} value={tpl.id}>{tpl.title}</option>
          ))}
        </select>
      </label>
      {(t?.templates ?? []).filter((tpl) => String(tpl.id) === templateId).map((tpl) => (
        <p key={tpl.id} className="rounded-lg bg-muted/50 p-2 text-xs">{tpl.template}</p>
      ))}
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run('preview')}>
          پیش‌نمایش مخاطبان
        </Button>
        <Button size="sm" disabled={busy || !preview?.ok} onClick={() => void run('send')}>
          ارسال پیامک قالبی
        </Button>
      </div>
      {preview ? (
        <p className="text-xs font-bold">
          {preview.ok
            ? `${faNumber(preview.validCount)} گیرندهٔ معتبر از ${faNumber(preview.count)} مخاطب` +
              (preview.maskedSample.length ? ` · نمونه: ${preview.maskedSample.join('، ')}` : '')
            : preview.error ?? 'پیش‌نمایش ناموفق بود.'}
        </p>
      ) : null}
      {result ? (
        <p className="text-xs font-bold">
          وضعیت: {result.status} · ارسال‌شده {faNumber(result.sent)} · ناموفق {faNumber(result.failed)} ·
          ردشده {faNumber(result.skipped)}
          {result.error ? ` · ${result.error}` : ''}
        </p>
      ) : null}
    </CardContent></Card>
  );
}

// ── exam staff presence ──

type StaffPresenceRow = {
  id: number; sessionId: number; hallId: number | null; staffId: number;
  role: string; isPresent: boolean; method: string | null;
  confirmedByStaffId: number | null; note: string | null; recordedAt: string | null;
  staffName: string; staffCode: string | null;
};

export function ExamStaffPresence({ sessionId }: { sessionId: number }) {
  const qc = useQueryClient();
  const [staffId, setStaffId] = useState('');
  const [role, setRole] = useState<'PROCTOR' | 'PROFESSOR'>('PROCTOR');
  const [msg, setMsg] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['exam-staff-presence', sessionId],
    queryFn: () =>
      apiGet<{ ok: boolean; data: { rows: StaffPresenceRow[] } }>(
        `/admin/exams/staff-presence?sessionId=${sessionId}`,
      ).then((r) => r.data.rows),
    enabled: sessionId > 0,
    staleTime: 15_000,
  });
  const record = useMutation({
    mutationFn: (isPresent: boolean) =>
      apiPost<{ ok: boolean; message: string }>('/admin/exams/staff-presence', {
        sessionId, staffId: Number(staffId), role, isPresent,
      }),
    onSuccess: async (r) => {
      setMsg(r.message);
      await qc.invalidateQueries({ queryKey: ['exam-staff-presence', sessionId] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  return (
    <Card><CardContent className="space-y-3 p-4" dir="rtl">
      <h2 className="font-bold">حضور عوامل جلسهٔ امتحان</h2>
      {q.isLoading ? <Skeleton className="h-24 w-full" /> : (q.data ?? []).length === 0 ? (
        <p className="text-sm">حضوری برای عوامل این جلسه ثبت نشده است.</p>
      ) : (
        <table className="w-full text-right text-sm"><tbody>
          {(q.data ?? []).map((r) => (
            <tr key={r.id} className="border-t">
              <td className="p-2 font-semibold">{r.staffName}</td>
              <td className="p-2 text-xs">{r.role === 'PROCTOR' ? 'مراقب' : 'استاد درس'}</td>
              <td className="p-2">
                <Badge className={r.isPresent
                  ? 'border-transparent bg-emerald-100 text-emerald-800'
                  : 'border-transparent bg-rose-100 text-rose-800'}>
                  {r.isPresent ? 'حاضر' : 'غایب'}
                </Badge>
              </td>
              <td className="p-2 text-xs">{r.method ?? '—'}</td>
            </tr>
          ))}
        </tbody></table>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-bold">
          شناسهٔ پرسنلی (staffId)
          <input
            value={staffId} onChange={(e) => setStaffId(e.target.value)} dir="ltr"
            inputMode="numeric" className={`${inputCls} mt-1 block font-mono`}
          />
        </label>
        <label className="text-xs font-bold">
          نقش
          <select value={role} onChange={(e) => setRole(e.target.value as 'PROCTOR' | 'PROFESSOR')} className={`${inputCls} mt-1 block`}>
            <option value="PROCTOR">مراقب</option>
            <option value="PROFESSOR">استاد درس</option>
          </select>
        </label>
        <Button size="sm" disabled={record.isPending || !staffId} onClick={() => record.mutate(true)}>ثبت حضور</Button>
        <Button size="sm" variant="secondary" disabled={record.isPending || !staffId} onClick={() => record.mutate(false)}>
          لغو حضور
        </Button>
      </div>
      {msg ? <p className="text-xs font-bold">{msg}</p> : null}
    </CardContent></Card>
  );
}

// ── geographic / ministry coding ──

type GeoRow = {
  code: string; title: string; provinceCode?: string | null; cityCode?: string | null;
  standardCode: string | null; sanjeshCode?: string | null; ministryCode: string | null;
};
type GeoData = {
  provinces: GeoRow[]; cities: GeoRow[]; districts: GeoRow[]; countries: GeoRow[];
  sharedCodeDomains: string[];
  sharedCodes: { domain: string; code: string; title: string; latinTitle: string | null; standardCode: string | null; ministryCode: string | null }[];
  resolved: { provinceTitle: string | null; cityTitle: string | null; districtTitle: string | null; countryTitle: string | null };
  cityMinistry: { cityCode: string; provinceCode: string } | null;
  militaryMinistryCode: string | null;
};

export function GeoMinistryCoding() {
  const [provinceCode, setProvinceCode] = useState('');
  const [cityCode, setCityCode] = useState('');
  const [domain, setDomain] = useState('');
  const q = useQuery({
    queryKey: ['geo-ministry-coding', provinceCode, cityCode, domain],
    queryFn: () => {
      const p = new URLSearchParams();
      if (provinceCode) p.set('provinceCode', provinceCode);
      if (cityCode) p.set('cityCode', cityCode);
      if (domain) p.set('domain', domain);
      const qs = p.toString();
      return apiGet<{ ok: boolean; data: GeoData }>(`/admin/coding/geo${qs ? `?${qs}` : ''}`).then((r) => r.data);
    },
    staleTime: 60_000,
  });
  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError || !q.data) {
    return <Card><CardContent className="py-8 text-center text-sm">دریافت کدینگ ناموفق بود.</CardContent></Card>;
  }
  const d = q.data;
  const geoTable = (title: string, rows: GeoRow[]) => (
    <Card><CardContent className="p-4">
      <h3 className="mb-2 border-b pb-2 text-sm font-bold">{title} ({faNumber(rows.length)})</h3>
      <div className="max-h-64 overflow-y-auto">
        <table className="w-full text-right text-xs"><tbody>
          {rows.slice(0, 200).map((r) => (
            <tr key={`${r.provinceCode ?? ''}-${r.cityCode ?? ''}-${r.code}`} className="border-t">
              <td className="p-1.5 font-semibold">{r.title}</td>
              <td className="p-1.5 font-mono" dir="ltr">{r.code}</td>
              <td className="p-1.5 font-mono" dir="ltr">{r.ministryCode ?? '—'}</td>
            </tr>
          ))}
        </tbody></table>
      </div>
    </CardContent></Card>
  );
  return (
    <div className="space-y-4" dir="rtl">
      <h2 className="text-base font-black">کدینگ بخش جغرافیایی و وزارت</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-bold">
          استان
          <select
            value={provinceCode}
            onChange={(e) => { setProvinceCode(e.target.value); setCityCode(''); }}
            className={`${inputCls} mt-1 block`}
          >
            <option value="">همهٔ استان‌ها</option>
            {d.provinces.map((p) => <option key={p.code} value={p.code}>{p.title}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold">
          شهر (برای بخش‌ها)
          <select value={cityCode} onChange={(e) => setCityCode(e.target.value)} className={`${inputCls} mt-1 block`}>
            <option value="">—</option>
            {d.cities.map((ct) => <option key={`${ct.provinceCode}-${ct.code}`} value={ct.code}>{ct.title}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold">
          دامنهٔ کد مشترک وزارت
          <select value={domain} onChange={(e) => setDomain(e.target.value)} className={`${inputCls} mt-1 block`}>
            <option value="">همهٔ دامنه‌ها</option>
            {d.sharedCodeDomains.map((dm) => <option key={dm} value={dm}>{dm}</option>)}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {geoTable('استان‌ها', d.provinces)}
        {geoTable('شهرها', d.cities)}
        {geoTable('بخش‌ها', d.districts)}
        {geoTable('کشورها', d.countries)}
      </div>
      <Card><CardContent className="p-4">
        <h3 className="mb-2 border-b pb-2 text-sm font-bold">
          کدهای مشترک وزارت ({faNumber(d.sharedCodes.length)})
        </h3>
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-right text-xs"><tbody>
            {d.sharedCodes.map((s) => (
              <tr key={`${s.domain}-${s.code}`} className="border-t">
                <td className="p-1.5 font-mono" dir="ltr">{s.domain}</td>
                <td className="p-1.5 font-semibold">{s.title}</td>
                <td className="p-1.5 font-mono" dir="ltr">{s.code}</td>
                <td className="p-1.5 font-mono" dir="ltr">{s.ministryCode ?? '—'}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
      </CardContent></Card>
    </div>
  );
}
