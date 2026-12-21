import { getStudentByUser, requireRole } from '@/lib/auth';
import { toJalaliFromDate } from '@/lib/calendar';
import { listMyWelfareRequests } from '@/lib/welfare-server';
import {
  WELFARE_KINDS,
  WELFARE_KIND_LABELS,
  WELFARE_STATUS_BADGE,
  WELFARE_STATUS_LABELS,
  type WelfareKind,
  type WelfareStatus,
} from '@/lib/welfare-core';
import { submitWelfareRequestAction } from './actions';

export const dynamic = 'force-dynamic';

function fmtDate(value: Date | null): string {
  if (!value) return '—';
  const j = toJalaliFromDate(value);
  const hh = String(value.getHours()).padStart(2, '0');
  const mm = String(value.getMinutes()).padStart(2, '0');
  return `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')} ${hh}:${mm}`;
}

export default async function StudentWelfarePage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; err?: string }>;
}) {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) {
    return <p className="card p-6 text-center text-slate-500">پرونده دانشجویی یافت نشد.</p>;
  }

  const sp = await searchParams;
  const rows = await listMyWelfareRequests({ userId: user.id, studentId: me.id });

  return (
    <div className="space-y-6" dir="rtl">
      <div>
        <h1 className="text-xl font-bold text-slate-800">خدمات رفاهی و پشتیبانی</h1>
        <p className="mt-1 text-sm text-slate-500">
          درخواست‌های رفاهی (وام، کمک‌هزینه، خوابگاه، سبد غذا و سایر موارد) را ثبت کنید و وضعیت رسیدگی را ببینید.
        </p>
      </div>

      {sp?.ok === '1' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          درخواست شما با موفقیت ثبت شد.
        </div>
      )}
      {sp?.err && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {sp.err}
        </div>
      )}

      <section className="card p-5">
        <h2 className="mb-4 text-base font-semibold text-slate-800">ثبت درخواست جدید</h2>
        <form action={submitWelfareRequestAction} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block text-slate-700">نوع درخواست <span className="text-rose-600">*</span></span>
            <select name="kind" required className="input w-full" defaultValue="">
              <option value="" disabled>انتخاب کنید...</option>
              {WELFARE_KINDS.map((k) => (
                <option key={k} value={k}>{WELFARE_KIND_LABELS[k]}</option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block text-slate-700">عنوان درخواست <span className="text-rose-600">*</span></span>
            <input
              name="title"
              required
              maxLength={200}
              className="input w-full"
              placeholder="مثلاً: درخواست وام شهریه"
            />
          </label>

          <label className="block text-sm md:col-span-2">
            <span className="mb-1 block text-slate-700">توضیحات</span>
            <textarea
              name="details"
              rows={4}
              maxLength={2000}
              className="input w-full"
              placeholder="جزئیات درخواست را بنویسید (اختیاری)"
            />
          </label>

          <div className="md:col-span-2">
            <button type="submit" className="btn btn-primary">
              ثبت درخواست
            </button>
          </div>
        </form>
      </section>

      <section className="card p-5">
        <h2 className="mb-4 text-base font-semibold text-slate-800">درخواست‌های من</h2>
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">هنوز درخواستی ثبت نشده است.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm rt">
              <thead>
                <tr className="border-b bg-slate-50 text-right text-slate-600">
                  <th className="p-3 font-medium">#</th>
                  <th className="p-3 font-medium">نوع</th>
                  <th className="p-3 font-medium">عنوان</th>
                  <th className="p-3 font-medium">وضعیت</th>
                  <th className="p-3 font-medium">تاریخ ثبت</th>
                  <th className="p-3 font-medium">توضیح تصمیم</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const kindLabel = WELFARE_KIND_LABELS[r.kind as WelfareKind] ?? r.kind;
                  const status = (r.status as WelfareStatus);
                  const statusLabel = WELFARE_STATUS_LABELS[status] ?? r.status;
                  const badge = WELFARE_STATUS_BADGE[status] ?? 'bg-slate-100 text-slate-700 border-slate-200';
                  return (
                    <tr key={r.id} className="border-b align-top">
                      <td className="p-3 text-slate-500">{r.id}</td>
                      <td className="p-3">{kindLabel}</td>
                      <td className="p-3">
                        <div className="font-medium text-slate-800">{r.title}</div>
                        {r.details && <div className="mt-1 whitespace-pre-wrap text-xs text-slate-500">{r.details}</div>}
                      </td>
                      <td className="p-3">
                        <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium ${badge}`}>
                          {statusLabel}
                        </span>
                      </td>
                      <td className="p-3 whitespace-nowrap text-slate-600">{fmtDate(r.createdAt)}</td>
                      <td className="p-3 text-slate-600">{r.decisionComment || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
