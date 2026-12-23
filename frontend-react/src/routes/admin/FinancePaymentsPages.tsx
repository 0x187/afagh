// ═══ Wave C: payments, reconciliation, course-tuition pages ═══
// Ports of admin/finance/payments (PaymentsClient), reconciliation and
// course-tuition in Next — same Persian labels and interactions.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber } from '@/lib/fa';
import {
  cancelPayment, deactivateCourseTuition, getCourseTuition, getPaymentsPage,
  getReconciliation, isoToJalaliFa, saveCourseTuition, saveGateway, verifyPayment,
  type GatewayRow, type ReconSection,
} from '@/lib/finance-wave-c-api';

function Msg({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <div className={`rounded-xl border px-4 py-2 text-xs ${msg.ok
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
      {msg.text}
    </div>
  );
}

const errText = (e: unknown) => (e instanceof Error ? e.message : 'عملیات ناموفق بود.');

// ── Payments ────────────────────────────────────────────────────────────────

const STATUS_LABELS: Record<string, string> = {
  INITIATED: 'آغاز شده',
  REDIRECTED: 'ارسال به درگاه',
  VERIFIED: 'تأیید و ثبت شده',
  FAILED: 'ناموفق',
  CANCELLED: 'لغو شده',
  EXPIRED: 'منقضی شده',
};

export function AdminFinancePaymentsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [visibleCount, setVisibleCount] = useState(50);
  const [editing, setEditing] = useState<GatewayRow | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ['finance-payments'],
    queryFn: getPaymentsPage,
    staleTime: 10_000,
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['finance-payments'] }); };

  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: (_r, fn) => {
      setMsg({ ok: true, text: (fn as { done?: string }).done ?? 'انجام شد.' });
      setEditing(null);
      refresh();
    },
    onError: (e) => setMsg({ ok: false, text: errText(e) }),
  });
  const run = (fn: () => Promise<unknown>, done: string) => {
    (fn as { done?: string }).done = done;
    act.mutate(fn);
  };

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (status && r.status !== status) return false;
      if (!needle) return true;
      return `${r.studentCode ?? ''} ${r.studentName} ${r.authority ?? ''} ${r.bankRefId ?? ''}`
        .toLowerCase().includes(needle);
    });
  }, [rows, status, q]);
  const totalAmount = filtered.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const shown = filtered.slice(0, visibleCount);

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <Msg msg={{ ok: false, text: errText(error) }} />;
  if (!data || data.locked) {
    return (
      <Card><CardContent className="p-6 text-center text-sm text-slate-500">
        دانشگاه جاری مشخص نیست.
      </CardContent></Card>
    );
  }

  const openEditor = (g: GatewayRow | null) => setEditing(
    g ? { ...g } : { id: 0, code: '', title: '', isActive: true, isSandbox: true, config: '{}' });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-base font-extrabold sm:text-lg">
          <span aria-hidden>💳</span> تراکنش‌های پرداخت آنلاین و درگاه‌ها
        </h1>
        <p className="mt-1 text-xs text-slate-500">
          سیاست قفل مالی انتخاب واحد: <b>{data.policyLabel}</b>
          {' · '}درگاهِ تنظیمات: <b>{data.provider || 'پیکربندی نشده'}</b>
          {' · '}برای تغییر سیاست، به «تنظیمات → شهریه و امور مالی → سیاست قفل مالی انتخاب واحد» بروید.
        </p>
      </div>
      <Msg msg={msg} />

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">تراکنش‌ها</CardTitle></CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="جستجوی کد دانشجو، نام، authority یا کد پیگیری"
              className="min-w-[260px] flex-1" />
            <select value={status} onChange={(e) => setStatus(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold"
              aria-label="وضعیت">
              <option value="">همهٔ وضعیت‌ها</option>
              {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="mt-3 max-h-[70vh] overflow-auto">
            <table className="w-full min-w-[920px] text-right text-xs">
              <caption className="sr-only">فهرست پرداخت‌های آنلاین</caption>
              <thead>
                <tr>
                  {['#', 'دانشجو', 'توضیح', 'مبلغ (ریال)', 'وضعیت', 'کد پیگیری', 'تاریخ ثبت', 'اقدام']
                    .map((h) => (
                      <th key={h} scope="col" className="sticky top-0 bg-slate-50 p-2 font-bold">{h}</th>
                    ))}
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr><td colSpan={8} className="p-4 text-center text-slate-500">تراکنشی یافت نشد.</td></tr>
                )}
                {shown.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="p-2 font-mono tabular-nums" dir="ltr">{r.id}</td>
                    <td className="p-2">{r.studentName}{' '}
                      <span className="font-mono text-slate-500" dir="ltr">({r.studentCode ?? '—'})</span>
                    </td>
                    <td className="p-2">{r.description || '—'}</td>
                    <td className="p-2 text-end font-bold tabular-nums" dir="ltr">
                      {faNumber(Number(r.amount || 0))}
                    </td>
                    <td className="p-2 font-bold">
                      <span className={r.status === 'VERIFIED' ? 'text-emerald-700'
                        : r.status === 'FAILED' || r.status === 'CANCELLED'
                          ? 'text-rose-700' : 'text-amber-700'}>
                        {STATUS_LABELS[r.status ?? ''] || r.status || '—'}
                      </span>
                      {r.gatewayStatus && <div className="text-[11px] text-slate-400">{r.gatewayStatus}</div>}
                    </td>
                    <td className="p-2 font-mono tabular-nums" dir="ltr">{r.bankRefId || r.authority || '—'}</td>
                    <td className="p-2 whitespace-nowrap text-slate-600">{isoToJalaliFa(r.createdAt)}</td>
                    <td className="p-2">
                      {(r.status === 'INITIATED' || r.status === 'REDIRECTED') && (
                        <div className="flex flex-wrap gap-1">
                          <Button size="sm" disabled={act.isPending}
                            onClick={() => run(() => verifyPayment(r.id), 'پرداخت تأیید و در دفتر ثبت شد.')}>
                            تأیید دستی
                          </Button>
                          <Button size="sm" variant="outline" disabled={act.isPending}
                            className="border-rose-300 text-rose-700"
                            onClick={() => run(() => cancelPayment(r.id), 'تراکنش لغو شد.')}>
                            ابطال
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-black">
                  <td className="p-2" colSpan={3}>
                    جمعِ ردیف‌های نمایشی ({faNumber(filtered.length)} تراکنش)
                  </td>
                  <td className="p-2 text-end tabular-nums" dir="ltr">{faNumber(totalAmount)}</td>
                  <td className="p-2" colSpan={4} />
                </tr>
              </tfoot>
            </table>
          </div>
          {filtered.length > visibleCount && (
            <div className="mt-2 flex justify-center">
              <Button variant="outline" onClick={() => setVisibleCount((c) => c + 50)}>
                نمایش بیشتر ({faNumber(filtered.length - visibleCount)} ردیف باقی‌مانده)
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-sm">درگاه‌های پرداخت</CardTitle>
          <Button size="sm" onClick={() => openEditor(null)}>درگاه جدید</Button>
        </CardHeader>
        <CardContent>
          {editing && (
            <div className="mb-3 grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
              <Input value={editing.code} placeholder="کد (مثل ZARINPAL)"
                onChange={(e) => setEditing({ ...editing, code: e.target.value })} />
              <Input value={editing.title} placeholder="عنوان درگاه"
                onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
              <label className="flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={editing.isActive}
                  onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })} />
                فعال
              </label>
              <label className="flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={editing.isSandbox}
                  onChange={(e) => setEditing({ ...editing, isSandbox: e.target.checked })} />
                آزمایشی (Sandbox)
              </label>
              <textarea value={editing.config} rows={3} dir="ltr"
                placeholder={'{"merchantId":"...","callbackUrl":"..."}'}
                onChange={(e) => setEditing({ ...editing, config: e.target.value })}
                className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs sm:col-span-2" />
              <div className="flex gap-2 sm:col-span-2">
                <Button size="sm" disabled={act.isPending}
                  onClick={() => run(() => saveGateway(editing), 'درگاه ذخیره شد.')}>
                  ذخیره
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEditing(null)}>انصراف</Button>
              </div>
            </div>
          )}
          <div className="space-y-1">
            {data.gateways.length === 0 && (
              <p className="text-xs text-slate-500">
                درگاهی تعریف نشده — پرداخت از تنظیمات سراسری `PAY_*` خوانده میشود.
              </p>
            )}
            {data.gateways.map((g) => (
              <div key={g.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs">
                <div className="font-bold">
                  {g.title} <span className="font-mono text-slate-500" dir="ltr">({g.code})</span>
                  {' · '}
                  <span className={g.isActive ? 'text-emerald-700' : 'text-slate-500'}>
                    {g.isActive ? 'فعال' : 'غیرفعال'}
                  </span>
                  {g.isSandbox && <span className="text-amber-700"> · آزمایشی</span>}
                </div>
                <Button size="sm" variant="outline" onClick={() => openEditor(g)}>ویرایش</Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ── Reconciliation ──────────────────────────────────────────────────────────

const RECON_HEADS: Record<string, string[]> = {
  dupes: ['دانشجو', 'شمارهٔ دانشجویی', 'کد درس', 'نام درس', 'ترم', 'تعداد'],
  noReceipt: ['دانشجو', 'شمارهٔ دانشجویی', 'مبلغ', 'تاریخ'],
  badAmount: ['دانشجو', 'شمارهٔ دانشجویی', 'نوع', 'مبلغ'],
  noTuition: ['دانشجو', 'شمارهٔ دانشجویی', 'ترم', 'تعداد درس'],
};

function ReconCells({ sec, row }: { sec: ReconSection; row: ReconSection['rows'][number] }) {
  const student = (
    <Link to={`/admin/finance/desk?student=${row.studentId}`}
      className="font-bold text-emerald-800 hover:underline">
      {row.student ?? '—'}
    </Link>
  );
  const code = (
    <Link to={`/admin/finance/desk?student=${row.studentId}`}
      className="font-mono hover:text-emerald-800 hover:underline" dir="ltr">
      {row.code ?? '—'}
    </Link>
  );
  const num = (v: number | string | null | undefined) => (
    <span dir="ltr" className="tabular-nums">{v == null ? '—' : faNumber(Number(v))}</span>
  );
  switch (sec.key) {
    case 'dupes':
      return <>{[student, code, row.courseCode ?? '—', row.courseTitle ?? '—',
        num(row.termId), num(row.count)].map((c, i) => (
          <td key={i} className="whitespace-nowrap px-2 py-1">{c}</td>))}</>;
    case 'noReceipt':
      return <>{[student, code, num(row.amount),
        row.date ? isoToJalaliFa(row.date) : '—'].map((c, i) => (
          <td key={i} className="whitespace-nowrap px-2 py-1">{c}</td>))}</>;
    case 'badAmount':
      return <>{[student, code, row.type ?? '—', num(row.amount)].map((c, i) => (
        <td key={i} className="whitespace-nowrap px-2 py-1">{c}</td>))}</>;
    default:
      return <>{[student, code, num(row.termId), num(row.count)].map((c, i) => (
        <td key={i} className="whitespace-nowrap px-2 py-1">{c}</td>))}</>;
  }
}

export function AdminFinanceReconciliationPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['finance-reconciliation'],
    queryFn: getReconciliation,
    staleTime: 10_000,
  });
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <Msg msg={{ ok: false, text: errText(error) }} />;
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-lg font-black">گزارش مغایرت حساب</h1>
        <p className="mt-1 text-xs text-slate-500">
          فقط‌خواندنی — هیچ تغییری در داده‌ها اعمال نمی‌شود. هر بخش، یک نوع ناسازگاری را فهرست می‌کند.
        </p>
      </div>
      {(data?.sections ?? []).map((sec) => (
        <section key={sec.key} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
            <div>
              <h2 className="text-sm font-black">{sec.title}</h2>
              <p className="text-xs text-slate-500">{sec.hint}</p>
            </div>
            <Badge variant={sec.rows.length ? 'destructive' : 'secondary'}>
              {sec.rows.length
                ? `${faNumber(sec.rows.length)} نمایش از ${faNumber(sec.total)} مورد`
                : 'موردی نیست'}
            </Badge>
          </div>
          {sec.rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <caption className="sr-only">{sec.title}</caption>
                <thead>
                  <tr className="bg-slate-100">
                    {(RECON_HEADS[sec.key] ?? []).map((h) => (
                      <th key={h} scope="col"
                        className="whitespace-nowrap border-b border-slate-200 px-2 py-1 text-right font-bold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sec.rows.map((r, i) => (
                    <tr key={i} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                      <ReconCells sec={sec} row={r} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-3 py-4 text-center text-xs text-slate-400">داده‌ای برای نمایش نیست.</p>
          )}
        </section>
      ))}
    </div>
  );
}

// ── Course tuition ──────────────────────────────────────────────────────────

export function AdminFinanceCourseTuitionPage() {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    studentCode: '', courseCode: '', termId: '', perUnitAmount: '', reason: '',
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ['finance-course-tuition'],
    queryFn: getCourseTuition,
    staleTime: 10_000,
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['finance-course-tuition'] }); };
  const save = useMutation({
    mutationFn: () => saveCourseTuition({
      studentCode: form.studentCode,
      courseCode: form.courseCode,
      termId: form.termId ? Number(form.termId) : null,
      perUnitAmount: form.perUnitAmount,
      reason: form.reason,
    }),
    onSuccess: () => {
      setMsg({ ok: true, text: 'ذخیره شد.' });
      setForm({ studentCode: '', courseCode: '', termId: '', perUnitAmount: '', reason: '' });
      refresh();
    },
    onError: (e) => setMsg({ ok: false, text: errText(e) }),
  });
  const deactivate = useMutation({
    mutationFn: (id: number) => deactivateCourseTuition(id),
    onSuccess: () => { setMsg({ ok: true, text: 'ذخیره شد.' }); refresh(); },
    onError: (e) => setMsg({ ok: false, text: errText(e) }),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <Msg msg={{ ok: false, text: errText(error) }} />;
  const rows = data?.rows ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-lg font-black">شهریهٔ ویژهٔ درس</h1>
        <p className="mt-1 text-xs leading-5 text-slate-500">
          برای یک دانشجوی خاص، نرخِ هر واحدِ یک درس را جدا تعیین کنید. اولویت اعمال:
          <b> شهریهٔ ویژهٔ همین درس</b> ← فرمول ویژهٔ دانشجو ← تعرفهٔ عمومی.
        </p>
      </div>
      <Msg msg={msg} />
      <form
        className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div>
          <Label htmlFor="ct-student">شمارهٔ دانشجویی</Label>
          <Input id="ct-student" required dir="ltr" value={form.studentCode}
            onChange={(e) => setForm({ ...form, studentCode: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="ct-course">کد درس</Label>
          <Input id="ct-course" required dir="ltr" value={form.courseCode}
            onChange={(e) => setForm({ ...form, courseCode: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="ct-term">ترم (خالی = همهٔ ترم‌ها)</Label>
          <select id="ct-term" value={form.termId}
            onChange={(e) => setForm({ ...form, termId: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2 py-2 text-sm">
            <option value="">همهٔ ترم‌ها</option>
            {(data?.terms ?? []).map((t) => (
              <option key={t.id} value={t.id}>{t.title || faDigits(t.id)}</option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="ct-amount">مبلغ هر واحد (ریال)</Label>
          <Input id="ct-amount" required inputMode="numeric" dir="ltr" value={form.perUnitAmount}
            onChange={(e) => setForm({ ...form, perUnitAmount: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="ct-reason">دلیل / توضیح</Label>
          <Input id="ct-reason" value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        </div>
        <div className="flex items-end">
          <Button type="submit" className="w-full" disabled={save.isPending}>ثبت</Button>
        </div>
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
          <h2 className="text-sm font-black">نرخ‌های فعال</h2>
          <Badge variant="secondary">{faNumber(rows.length)} رکورد</Badge>
        </div>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">نرخ‌های فعال شهریه</caption>
              <thead>
                <tr className="bg-slate-100">
                  {['دانشجو', 'شماره', 'درس', 'ترم', 'هر واحد', 'دلیل', ''].map((h, i) => (
                    <th key={i} scope="col"
                      className="border-b border-slate-200 px-2 py-1 text-right font-bold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-2 py-1">{r.student || '—'}</td>
                    <td className="px-2 py-1 font-mono" dir="ltr">{r.studentCode ?? '—'}</td>
                    <td className="px-2 py-1">{r.courseCode} — {r.courseTitle}</td>
                    <td className="px-2 py-1">{r.termTitle || 'همه'}</td>
                    <td className="px-2 py-1 font-bold tabular-nums" dir="ltr">
                      {faNumber(Number(r.perUnitAmount || 0))}
                    </td>
                    <td className="px-2 py-1 text-slate-500">{r.reason || '—'}</td>
                    <td className="px-2 py-1">
                      <Button size="sm" variant="outline" disabled={deactivate.isPending}
                        className="border-rose-300 text-rose-700"
                        onClick={() => deactivate.mutate(r.id)}>
                        غیرفعال
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-3 py-6 text-center text-xs text-slate-400">هنوز نرخی ثبت نشده است.</p>
        )}
      </div>
    </div>
  );
}
