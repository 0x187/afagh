import { openPrintStudio } from '@/lib/print-settings';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  degreeDocxUrl,
  getAuditHistory,
  getDegreePrint,
  getMinistryStatus,
  type AuditQuery,
  type PrintIssuer,
} from '@/lib/edu-api';
import { faDigits } from '@/lib/fa';

// ═══ Wave E remaining admin pages — ports of admin/ministry-status,
// admin/audit and admin/graduation/degree-print/[id]. ═══

export function PrintIssuerFooter({ issuer }: { issuer: PrintIssuer | null | undefined }) {
  if (!issuer?.name) return null;
  return (
    <div className="border-t border-slate-300 px-4 py-1 text-[8px] text-slate-600 print:text-black">
      چاپ/صدور توسط: <span className="font-bold">{issuer.name}</span>
      {issuer.role ? ` — ${issuer.role}` : ''} · سامانهٔ آفاق
    </div>
  );
}

// ── Ministry status ──

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border py-3 last:border-b-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-left text-sm font-medium">{value}</dd>
    </div>
  );
}

export function AdminMinistryStatusPage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['ministry-status'],
    queryFn: getMinistryStatus,
    staleTime: 30_000,
  });
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="bg-rose-50 py-4 text-xs font-bold text-rose-800">
        {(error as Error | null)?.message ?? 'خواندن وضعیت ناموفق بود.'}
      </CardContent></Card>
    );
  }
  return (
    <div className="space-y-6 p-6" dir="rtl">
      <div>
        <h1 className="text-2xl font-bold">وضعیت استعلام وزارت</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          این بخش فقط وضعیت پیکربندی آداپتر استعلام وزارت را نمایش می‌دهد. در این نسخه هیچ
          استعلام واقعی انجام نمی‌شود و هیچ داده‌ای ذخیره یا ارسال نمی‌گردد.
        </p>
      </div>

      <Card className="max-w-2xl"><CardContent className="p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">پیکربندی</h2>
          <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
            data.enabled ? 'bg-amber-100 text-amber-800' : 'bg-muted text-muted-foreground'
          }`}>
            {data.enabled ? 'پیکربندی‌شده' : 'غیرفعال'}
          </span>
        </div>
        <dl>
          <StatusRow label="وضعیت" value={data.label} />
          <StatusRow label="جزئیات" value={data.reasonLabel} />
          <StatusRow label="آدرس سرویس (MINISTRY_API_BASE)"
            value={data.basePresent ? 'تعریف شده' : 'تعریف نشده'} />
          <StatusRow label="کلید دسترسی (MINISTRY_API_KEY)"
            value={data.keyPresent ? 'تعریف شده' : 'تعریف نشده'} />
        </dl>
      </CardContent></Card>

      <div className="max-w-2xl rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">محدودیت ایمنی</p>
        <ul className="mt-2 list-disc space-y-1 pr-5">
          <li>بدون مجوز/قرارداد و بدون endpoint واقعی، این آداپتر غیرفعال می‌ماند.</li>
          <li>فقط با تعیین متغیرهای محیطی مجاز فعال می‌شود؛ هیچ کلید یا آدرسی در این صفحه نمایش داده نمی‌شود.</li>
          <li>در حالت غیرفعال هیچ درخواست شبکه‌ای ارسال نمی‌شود و هیچ داده‌ای ذخیره نمی‌گردد.</li>
          <li>این صفحه دکمهٔ فعال‌سازی یا اجرای استعلام ندارد.</li>
        </ul>
      </div>
    </div>
  );
}

// ── Audit history ──

function formatFa(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

export function AdminAuditPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query: AuditQuery = {
    action: searchParams.get('action') ?? '',
    actor: searchParams.get('actor') ?? '',
    entityType: searchParams.get('entityType') ?? '',
    entityId: searchParams.get('entityId') ?? '',
    from: searchParams.get('from') ?? '',
    to: searchParams.get('to') ?? '',
    page: searchParams.get('page') ?? '',
    limit: searchParams.get('limit') ?? '',
  };
  const [form, setForm] = useState(query);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['audit', query],
    queryFn: () => getAuditHistory(query),
    staleTime: 15_000,
  });

  const hasFilters = !!(query.action || query.actor || query.entityType
    || query.entityId || query.from || query.to);
  const apply = (patch: Partial<AuditQuery>) => {
    const merged = { ...query, ...patch };
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) {
      if (v && !(k === 'page' && v === '1') && !(k === 'limit' && v === '50')) p.set(k, v);
    }
    setSearchParams(p);
  };

  return (
    <div className="space-y-4">
      <Card><CardContent className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
        <div>
          <h1 className="text-lg font-extrabold">تاریخچه ممیزی عملیات حساس</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            رویدادهای ممیزی (آزمون آنلاین، لوایح درخواست، اعلان‌ها و ...). هر رویداد با اثر انگشت قابل بازسنجی است.
          </p>
        </div>
        <span className="text-xs font-bold text-muted-foreground tabular-nums">
          {faDigits((data?.total ?? 0).toLocaleString('en-US'))} رویداد
        </span>
      </CardContent></Card>

      <Card><CardContent className="p-3 sm:p-4">
        <form className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-6"
          onSubmit={(e) => { e.preventDefault(); apply({ ...form, page: '1' }); }}>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-muted-foreground">نوع عملیات</span>
            <Input value={form.action} placeholder="مثلاً GRADE یا ONLINE_EXAM" className="h-9 text-xs"
              onChange={(e) => setForm({ ...form, action: e.target.value })} />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-muted-foreground">کاربر / شناسه کاربر</span>
            <Input value={form.actor} placeholder="نام یا شناسه عددی" className="h-9 text-xs"
              onChange={(e) => setForm({ ...form, actor: e.target.value })} />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-muted-foreground">نوع موجودیت</span>
            <Input value={form.entityType} placeholder="مثلاً student" className="h-9 text-xs"
              onChange={(e) => setForm({ ...form, entityType: e.target.value })} />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-muted-foreground">شناسه موجودیت</span>
            <Input value={form.entityId} placeholder="شناسه" dir="ltr" className="h-9 font-mono text-xs"
              onChange={(e) => setForm({ ...form, entityId: e.target.value })} />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-muted-foreground">از تاریخ</span>
            <Input type="date" value={form.from} dir="ltr" className="h-9 text-xs"
              onChange={(e) => setForm({ ...form, from: e.target.value })} />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-muted-foreground">تا تاریخ</span>
            <Input type="date" value={form.to} dir="ltr" className="h-9 text-xs"
              onChange={(e) => setForm({ ...form, to: e.target.value })} />
          </label>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2 xl:col-span-6">
            <label className="block text-xs">
              <span className="mb-1 block font-bold text-muted-foreground">تعداد در صفحه</span>
              <select value={form.limit || '50'}
                onChange={(e) => setForm({ ...form, limit: e.target.value })}
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs">
                {[20, 50, 100, 200].map((n) => (
                  <option key={n} value={n}>{faDigits(String(n))}</option>
                ))}
              </select>
            </label>
            <Button size="sm" type="submit" className="min-h-9">اعمال فیلتر</Button>
            {hasFilters && (
              <Link to="/admin/audit"
                className="flex min-h-9 items-center rounded-lg border border-input px-4 text-xs font-bold">
                پاک‌سازی
              </Link>
            )}
          </div>
        </form>
      </CardContent></Card>

      <Card><CardContent className="overflow-x-auto p-0">
        {isLoading ? <Skeleton className="h-48 w-full" />
          : isError || !data ? (
            <p className="bg-rose-50 p-6 text-center text-sm font-bold text-rose-800">
              {(error as Error | null)?.message ?? 'خواندن تاریخچه ناموفق بود.'}
            </p>
          ) : data.rows.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">رویدادی یافت نشد.</p>
          ) : (
            <table className="w-full text-right text-xs">
              <caption className="sr-only">تاریخچه ممیزی عملیات حساس</caption>
              <thead className="bg-muted/50 text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="whitespace-nowrap p-2 font-bold">#</th>
                  <th scope="col" className="whitespace-nowrap p-2 font-bold">زمان</th>
                  <th scope="col" className="p-2 font-bold">عملیات</th>
                  <th scope="col" className="p-2 font-bold">کاربر</th>
                  <th scope="col" className="p-2 font-bold">موجودیت</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className="border-t border-border/60 hover:bg-muted/40">
                    <td className="p-2 font-mono text-muted-foreground tabular-nums">{r.id}</td>
                    <td className="whitespace-nowrap p-2 text-muted-foreground tabular-nums">
                      {formatFa(r.createdAt)}
                    </td>
                    <td className="p-2 font-bold">
                      {r.actionLabel}
                      <span className="block font-mono text-[10px] font-normal text-muted-foreground" dir="ltr">
                        {r.action}
                      </span>
                    </td>
                    <td className="p-2">
                      {r.actorUserId ? (r.actorName || `کاربر #${r.actorUserId}`) : 'سامانه'}
                      {r.actorUserId ? (
                        <span className="block font-mono text-[10px] text-muted-foreground" dir="ltr">
                          #{r.actorUserId}
                        </span>
                      ) : null}
                    </td>
                    <td className="p-2 font-mono text-muted-foreground" dir="ltr">
                      {(r.entityType || '—')}{r.entityId ? ` #${r.entityId}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </CardContent></Card>

      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground tabular-nums">
            صفحه {faDigits(String(data.page))} از {faDigits(String(data.totalPages))}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" disabled={data.page <= 1}
              onClick={() => apply({ page: String(Math.max(1, data.page - 1)) })}
              className="min-h-9 rounded-lg border border-input px-3 py-2 font-bold disabled:opacity-40">
              قبلی
            </button>
            <button type="button" disabled={data.page >= data.totalPages}
              onClick={() => apply({ page: String(Math.min(data.totalPages, data.page + 1)) })}
              className="min-h-9 rounded-lg border border-input px-3 py-2 font-bold disabled:opacity-40">
              بعدی
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Issued-degree print ──

export function AdminDegreePrintPage() {
  const { id = '' } = useParams();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['degree-print', id],
    queryFn: () => getDegreePrint(id),
    staleTime: 30_000,
    retry: false,
  });
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="bg-rose-50 py-4 text-xs font-bold text-rose-800">
        {(error as Error | null)?.message ?? 'مدرک یافت نشد.'}
      </CardContent></Card>
    );
  }
  const vars = data.vars ?? {};
  const width = data.orientation === 'landscape' ? '297mm' : '210mm';
  return (
    <div className="space-y-3 p-3 sm:p-4" dir="rtl">
      <Card><CardContent className="flex flex-wrap items-center justify-between gap-2 p-3">
        <div>
          <h1 className="text-sm font-black">{data.degreeLabel} — {vars.fullName}</h1>
          <p className="mt-0.5 text-[11px] font-bold text-muted-foreground">
            سریال <span dir="ltr" className="font-mono">{data.serialNo}</span>
            {' · قالب: '}
            {data.isDocx ? 'فایل ورد (mail merge)'
              : data.source === 'DEFAULT' ? 'پیش‌فرض سیستم'
                : data.source === 'GLOBAL' ? 'تعریف سراسری' : 'تعریف این دانشگاه'}
            {data.revokedAt ? <> · <span aria-hidden="true">⚠️</span> این سند باطل شده است</> : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.isDocx ? (
            <>
              <a href={degreeDocxUrl(data.id)}
                className="rounded-lg bg-indigo-800 px-4 py-2 text-xs font-black text-white">
                <span aria-hidden="true">⬇️</span> دانلود Word سند
              </a>
              <a href={degreeDocxUrl(data.id, true)}
                className="rounded-lg bg-muted px-3 py-2 text-xs font-black">خروجی آزمایشی</a>
            </>
          ) : (
            <Button size="sm" onClick={() => openPrintStudio()}>🖨️ چاپ سند</Button>
          )}
          {data.qrUrl ? (
            <a href={data.qrUrl} target="_blank" rel="noreferrer"
              className="rounded-lg bg-muted px-3 py-2 text-xs font-black">استعلام عمومی</a>
          ) : null}
          <Link to="/admin/documents/templates"
            className="rounded-lg bg-muted px-3 py-2 text-xs font-black">قالب اسناد</Link>
          <Link to="/admin/graduation"
            className="rounded-lg bg-muted px-3 py-2 text-xs font-black">← بازگشت</Link>
        </div>
      </CardContent></Card>

      {data.revokedAt && (
        <Card><CardContent className="bg-rose-50 p-3 text-xs font-bold text-rose-800">
          این مدرک در تاریخ {data.revokedAt} باطل شده است
          {data.revokeReason ? ` — دلیل: ${data.revokeReason}` : ''}.
          چاپ مجدد آن فقط برای بایگانی است.
        </CardContent></Card>
      )}

      {data.isDocx ? (
        <Card><CardContent className="space-y-2 p-4">
          <h2 className="text-xs font-black">قالب این مدرک فایل ورد است</h2>
          <p className="text-[11px] leading-6 text-muted-foreground">
            با «دانلود Word سند» فایل .docx پرشده با دادهٔ همین دانشجو دریافت می‌شود؛ در Word باز کنید و چاپ/PDF بگیرید.
            «خروجی آزمایشی» همان فایل را با دادهٔ نمونه می‌دهد.
          </p>
          <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2">
            {([
              ['نام', vars.fullName], ['شمارهٔ دانشجویی', vars.studentCode], ['رشته', vars.major],
              ['مقطع', vars.degree], ['معدل', vars.gpa], ['واحد گذرانده', vars.passedUnits],
              ['سریال', vars.serialNo], ['کد استعلام', vars.verifyCode],
              ['کد صحت وزارت', vars.ministryCode], ['تاریخ صدور', vars.issuedAtJalali],
            ] as const).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2 border-b border-border/60 py-1">
                <span className="font-bold text-muted-foreground">{k}</span>
                <span className="font-bold">{v}</span>
              </div>
            ))}
          </div>
        </CardContent></Card>
      ) : (
        <div className="transcript-print-area mx-auto bg-white shadow" style={{ width, maxWidth: '100%' }}>
          <div dangerouslySetInnerHTML={{ __html: data.html }} />
          <PrintIssuerFooter issuer={data.issuer} />
        </div>
      )}
    </div>
  );
}
