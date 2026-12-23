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
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-2xs font-bold text-slate-500">خدمات دانشجویی</p>
          <h1 className="text-xl font-bold text-slate-800">خدمات رفاهی و پشتیبانی</h1>
          <p className="mt-1 text-sm text-slate-500 max-w-2xl">
            درخواست‌های رفاهی (وام، کمک‌هزینه، خوابگاه، سبد غذا و سایر موارد) را ثبت کنید و وضعیت رسیدگی را همین‌جا ببینید.
          </p>
        </div>
        <div className="text-xs text-slate-500">
          <span className="font-bold text-slate-700 tabular-nums">{rows.length.toLocaleString('fa-IR')}</span> درخواست ثبت‌شده
        </div>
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

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
      <section id="welfare-form" className="card p-5 xl:col-span-2">
        <div className="mb-4 border-b border-slate-100 pb-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-800">ثبت درخواست جدید</h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-3xs font-bold text-slate-600">فرم ثبت</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">اطلاعات لازم را وارد کنید تا درخواست شما برای بررسی ثبت شود.</p>
        </div>
        <form action={submitWelfareRequestAction} className="grid grid-cols-1 gap-4">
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

          <label className="block text-sm">
            <span className="mb-1 block text-slate-700">توضیحات</span>
            <textarea
              name="details"
              rows={5}
              maxLength={2000}
              className="input w-full"
              placeholder="جزئیات درخواست را بنویسید (اختیاری)"
            />
          </label>

          <div className="pt-1">
            <button type="submit" className="btn btn-primary w-full sm:w-auto">
              ثبت درخواست
            </button>
          </div>
        </form>
      </section>

      <section className="card p-5 xl:col-span-3">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-800">درخواست‌های من</h2>
            <p className="mt-1 text-xs text-slate-500">آخرین وضعیت درخواست‌های ثبت‌شده را اینجا دنبال کنید.</p>
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center">
            <p className="text-sm font-bold text-slate-700">هنوز درخواستی ثبت نشده است.</p>
            <p className="mt-1 text-xs text-slate-500">برای شروع، اولین درخواست رفاهی خود را ثبت کنید تا وضعیت آن از اینجا قابل پیگیری باشد.</p>
            <a href="#welfare-form" className="mt-3 inline-flex items-center rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700">
              ثبت اولین درخواست
            </a>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm rt">
              <caption className="sr-only">جدول تسهیلات رفاهی</caption>
              <thead>
                <tr className="border-b bg-slate-50 text-right text-slate-600">
                  <th scope="col" className="p-3 font-medium whitespace-nowrap min-w-[56px]">#</th>
                  <th scope="col" className="p-3 font-medium whitespace-nowrap min-w-[120px]">نوع</th>
                  <th scope="col" className="p-3 font-medium min-w-[180px]">عنوان</th>
                  <th scope="col" className="p-3 font-medium whitespace-nowrap min-w-[120px]">وضعیت</th>
                  <th scope="col" className="p-3 font-medium whitespace-nowrap min-w-[140px]">تاریخ ثبت</th>
                  <th scope="col" className="p-3 font-medium min-w-[180px]">توضیح تصمیم</th>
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
                      <td className="p-3 text-slate-500 tabular-nums">{r.id}</td>
                      <td className="p-3 whitespace-nowrap">{kindLabel}</td>
                      <td className="p-3">
                        <div className="font-medium text-slate-800">{r.title}</div>
                        {r.details && <div className="mt-1 whitespace-pre-wrap text-xs text-slate-500">{r.details}</div>}
                      </td>
                      <td className="p-3">
                        <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${badge}`}>
                          {statusLabel}
                        </span>
                      </td>
                      <td className="p-3 whitespace-nowrap text-slate-600 tabular-nums" dir="ltr">{fmtDate(r.createdAt)}</td>
                      <td className="p-3 text-slate-600 min-w-[160px]">{r.decisionComment || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </div>
    </div>
  );
}
