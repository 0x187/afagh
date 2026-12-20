import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { toJalaliFromDate } from '@/lib/calendar';
import { listWelfareRequests } from '@/lib/welfare-server';
import {
  WELFARE_KINDS,
  WELFARE_KIND_LABELS,
  WELFARE_STATUS_BADGE,
  WELFARE_STATUS_LABELS,
  WELFARE_STATUSES,
  WELFARE_TRANSITIONS,
  type WelfareKind,
  type WelfareStatus,
} from '@/lib/welfare-core';
import { decideWelfareRequestAction } from './actions';

export const dynamic = 'force-dynamic';

function fmtDate(value: Date | null): string {
  if (!value) return '—';
  const j = toJalaliFromDate(value);
  const hh = String(value.getHours()).padStart(2, '0');
  const mm = String(value.getMinutes()).padStart(2, '0');
  return `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')} ${hh}:${mm}`;
}

function studentName(r: { studentFirstName?: string | null; studentLastName?: string | null; studentCode?: string | null; studentId: number }) {
  const name = [r.studentFirstName, r.studentLastName].filter(Boolean).join(' ').trim();
  const code = r.studentCode ? ` (${r.studentCode})` : '';
  return (name || `دانشجو #${r.studentId}`) + code;
}

export default async function AdminWelfareRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; kind?: string; ok?: string; err?: string }>;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || uni.id <= 0) {
    return <p className="card p-6 text-center text-slate-500">دانشگاه فعال نامشخص است.</p>;
  }

  const sp = await searchParams;
  const statusFilter = typeof sp?.status === 'string' ? sp.status : '';
  const kindFilter = typeof sp?.kind === 'string' ? sp.kind : '';

  const rows = await listWelfareRequests({
    universityId: uni.id,
    status: statusFilter || null,
    kind: kindFilter || null,
  });

  const makeReturnTo = () => {
    const qs = new URLSearchParams();
    if (statusFilter) qs.set('status', statusFilter);
    if (kindFilter) qs.set('kind', kindFilter);
    const q = qs.toString();
    return q ? `/admin/welfare-requests?${q}` : '/admin/welfare-requests';
  };
  const returnTo = makeReturnTo();

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">درخواست‌های رفاهی دانشجویان</h1>
          <p className="mt-1 text-sm text-slate-500">
            بررسی، تصمیم‌گیری و بستن درخواست‌های رفاهی (وام، کمک‌هزینه، خوابگاه، سبد غذا).
          </p>
        </div>
        <div className="text-sm text-slate-500">تعداد: {rows.length}</div>
      </div>

      {sp?.ok === '1' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          عملیات با موفقیت انجام شد.
        </div>
      )}
      {sp?.err && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {sp.err}
        </div>
      )}

      <section className="card p-4">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="block text-sm">
            <span className="mb-1 block text-slate-700">وضعیت</span>
            <select name="status" defaultValue={statusFilter} className="input min-w-44">
              <option value="">همه وضعیت‌ها</option>
              {WELFARE_STATUSES.map((s) => (
                <option key={s} value={s}>{WELFARE_STATUS_LABELS[s]}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-700">نوع</span>
            <select name="kind" defaultValue={kindFilter} className="input min-w-44">
              <option value="">همه نوع‌ها</option>
              {WELFARE_KINDS.map((k) => (
                <option key={k} value={k}>{WELFARE_KIND_LABELS[k]}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-secondary">اعمال فیلتر</button>
          {(statusFilter || kindFilter) && (
            <Link prefetch={false} href="/admin/welfare-requests" className="btn">حذف فیلتر</Link>
          )}
        </form>
      </section>

      <section className="card p-5">
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">درخواستی یافت نشد.</p>
        ) : (
          <div className="space-y-4">
            {rows.map((r) => {
              const status = r.status as WelfareStatus;
              const statusLabel = WELFARE_STATUS_LABELS[status] ?? r.status;
              const badge = WELFARE_STATUS_BADGE[status] ?? 'bg-slate-100 text-slate-700 border-slate-200';
              const kindLabel = WELFARE_KIND_LABELS[r.kind as WelfareKind] ?? r.kind;
              const nextStatuses = (WELFARE_TRANSITIONS[status] ?? []) as WelfareStatus[];

              return (
                <article key={r.id} className="rounded-lg border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-slate-400">#{r.id}</span>
                        <h3 className="font-semibold text-slate-800">{r.title}</h3>
                        <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <div className="text-sm text-slate-600">
                        <span className="font-medium">دانشجو:</span> {studentName(r)}
                        <span className="mx-2 text-slate-300">|</span>
                        <span className="font-medium">نوع:</span> {kindLabel}
                        <span className="mx-2 text-slate-300">|</span>
                        <span className="font-medium">ثبت:</span> {fmtDate(r.createdAt)}
                      </div>
                    </div>
                  </div>

                  {r.details && (
                    <div className="mt-3 rounded-md bg-slate-50 p-3 text-sm text-slate-700 whitespace-pre-wrap">
                      <span className="mb-1 block text-xs font-medium text-slate-500">جزئیات درخواست</span>
                      {r.details}
                    </div>
                  )}

                  {r.decisionComment && (
                    <div className="mt-3 text-sm text-slate-700">
                      <span className="font-medium text-slate-600">توضیح تصمیم: </span>
                      {r.decisionComment}
                    </div>
                  )}

                  <div className="mt-4 border-t border-slate-100 pt-3">
                    {nextStatuses.length === 0 ? (
                      <p className="text-xs text-slate-500">این درخواست بسته شده و تغییر وضعیت دیگری ندارد.</p>
                    ) : (
                      <form action={decideWelfareRequestAction} className="flex flex-wrap items-end gap-3">
                        <input type="hidden" name="id" value={r.id} />
                        <input type="hidden" name="returnTo" value={returnTo} />
                        <label className="block text-sm">
                          <span className="mb-1 block text-slate-700">تغییر وضعیت</span>
                          <select name="nextStatus" className="input min-w-44" defaultValue={nextStatuses[0]}>
                            {nextStatuses.map((ns) => (
                              <option key={ns} value={ns}>{WELFARE_STATUS_LABELS[ns]}</option>
                            ))}
                          </select>
                        </label>
                        <label className="block min-w-[260px] flex-1 text-sm">
                          <span className="mb-1 block text-slate-700">
                            توضیح تصمیم <span className="text-xs text-slate-400">(برای پذیرش/رد الزامی)</span>
                          </span>
                          <input
                            name="decisionComment"
                            maxLength={1000}
                            className="input w-full"
                            placeholder="توضیح را وارد کنید..."
                            defaultValue={r.decisionComment ?? ''}
                          />
                        </label>
                        <button type="submit" className="btn btn-primary">ثبت تصمیم</button>
                      </form>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
