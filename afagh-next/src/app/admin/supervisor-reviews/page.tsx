import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { listReviews } from '@/lib/supervisor-review-server';
import {
  SUPERVISOR_REVIEW_PANEL_ROLES,
  SUPERVISOR_REVIEW_STATUSES,
  SUPERVISOR_REVIEW_STATUS_LABELS,
  normalizeSupervisorReviewStatus,
  statusBadgeClass,
  statusLabel,
} from '@/lib/supervisor-review-core';
import { updateSupervisorReviewStatusAction, submitSupervisorReviewAction } from './actions';

export const dynamic = 'force-dynamic';

function faDate(d: Date | string | null | undefined) {
  if (!d) return '—';
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export default async function SupervisorReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; status?: string; professor?: string; student?: string; universityId?: string }>;
}) {
  const user = await requireRole([...SUPERVISOR_REVIEW_PANEL_ROLES]);
  const sp = await searchParams;
  const statusFilter = normalizeSupervisorReviewStatus(sp.status);
  const professor = String(sp.professor ?? '').trim();
  const student = String(sp.student ?? '').trim();
  const universityId = user.universityId ?? (sp.universityId ? Number(sp.universityId) : null);

  const rows = await listReviews({
    universityId: universityId ?? null,
    status: statusFilter,
    professorName: professor || null,
    studentQuery: student || null,
    limit: 300,
  });

  return (
    <div className="space-y-4 p-4" dir="rtl">
      <div>
        <h1 className="text-lg font-black text-slate-900">بازبینی انتخاب واحد (استاد راهنما / مدیر گروه)</h1>
        <p className="mt-1 text-2xs leading-5 text-slate-500">
          بررسی و ثبت وضعیت بازبینی ثبت‌نام‌های دانشجویان. برای وضعیت‌های «رد شده» و «نیازمند اصلاح» ثبت توضیح الزامی است.
        </p>
      </div>

      {sp.msg && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
          {sp.msg}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <h2 className="text-sm font-black text-slate-800">فیلترها</h2>
        <form method="get" className="flex flex-col gap-2 md:flex-row md:items-end">
          <label className="text-2xs font-bold text-slate-700">
            وضعیت
            <select name="status" defaultValue={statusFilter ?? ''} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="">همه</option>
              {SUPERVISOR_REVIEW_STATUSES.map((s) => (
                <option key={s} value={s}>{SUPERVISOR_REVIEW_STATUS_LABELS[s]}</option>
              ))}
            </select>
          </label>
          <label className="flex-1 text-2xs font-bold text-slate-700">
            نام استاد
            <input name="professor" defaultValue={professor} placeholder="جست‌وجوی نام استاد..." className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <label className="flex-1 text-2xs font-bold text-slate-700">
            دانشجو (نام/شماره)
            <input name="student" defaultValue={student} placeholder="نام یا شماره دانشجویی..." className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white">اعمال فیلتر</button>
          <Link prefetch={false} href="/admin/supervisor-reviews" className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 text-center">پاک کردن</Link>
        </form>
      </section>

      <section className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
        <h2 className="text-sm font-black text-slate-900">ثبت بازبینی جدید (بر اساس شناسه ثبت‌نام)</h2>
        <p className="text-2xs text-slate-600">اگر برای ثبت‌نام هنوز بازبینی ثبت نشده از این فرم استفاده کنید. شناسهٔ ثبت‌نام (enrollmentId) را وارد کنید.</p>
        <form action={submitSupervisorReviewAction} className="flex flex-col gap-2 md:flex-row md:items-end">
          <label className="text-2xs font-bold text-slate-700">
            شناسه ثبت‌نام
            <input name="enrollmentId" required inputMode="numeric" placeholder="مثلاً 123" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <label className="text-2xs font-bold text-slate-700">
            وضعیت
            <select name="status" defaultValue="SUBMITTED" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              {SUPERVISOR_REVIEW_STATUSES.map((s) => (
                <option key={s} value={s}>{SUPERVISOR_REVIEW_STATUS_LABELS[s]}</option>
              ))}
            </select>
          </label>
          <label className="flex-1 text-2xs font-bold text-slate-700">
            توضیح
            <input name="comment" placeholder="توضیح (برای رد/نیازمند اصلاح الزامی)" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <button type="submit" className="rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white">ثبت بازبینی</button>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-black text-slate-800">فهرست بازبینی‌ها</h2>
          <span className="text-2xs text-slate-500">{rows.length} مورد</span>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-6 text-center text-xs text-slate-500">
            موردی یافت نشد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-right text-2xs border-collapse">
              <caption className="sr-only">فهرست بازبینی‌ها</caption>
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th scope="col" className="p-2">دانشجو</th>
                  <th scope="col" className="p-2">درس / گروه</th>
                  <th scope="col" className="p-2">استاد ارائه‌دهنده</th>
                  <th scope="col" className="p-2">وضعیت</th>
                  <th scope="col" className="p-2">بازبین / زمان</th>
                  <th scope="col" className="p-2">توضیح</th>
                  <th scope="col" className="p-2">تغییر وضعیت</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 align-top">
                    <td className="p-2">
                      <div className="font-bold text-slate-900">{r.studentName || '—'}</div>
                      <div className="font-mono text-2xs text-slate-500" dir="ltr">{r.studentCode}</div>
                      <div className="text-2xs text-slate-400">enrollment #{r.enrollmentId}</div>
                    </td>
                    <td className="p-2">
                      <div className="font-bold text-slate-800">{r.courseTitle || '—'}</div>
                      <div className="text-2xs text-slate-500">
                        <span dir="ltr">{r.courseCode || '—'}</span>
                        {r.groupNumber ? ` · گروه ${r.groupNumber}` : ''}
                        {r.termId ? ` · ترم ${r.termId}` : ''}
                      </div>
                    </td>
                    <td className="p-2 text-slate-700">{r.professorName || '—'}</td>
                    <td className="p-2">
                      <span className={`inline-flex rounded-full border px-2 py-0.5 text-2xs font-bold ${statusBadgeClass(r.status)}`}>
                        {statusLabel(r.status)}
                      </span>
                    </td>
                    <td className="p-2 text-slate-600">
                      <div>{r.reviewerName || '—'}</div>
                      <div className="text-2xs text-slate-400">{faDate(r.updatedAt)}</div>
                    </td>
                    <td className="p-2 text-slate-700 max-w-[240px] whitespace-pre-wrap break-words">{r.comment || '—'}</td>
                    <td className="p-2">
                      <form action={updateSupervisorReviewStatusAction} className="space-y-1.5 min-w-[220px]">
                        <input type="hidden" name="enrollmentId" value={r.enrollmentId} />
                        <select name="status" defaultValue={r.status} className="w-full rounded-lg border border-slate-300 px-2 py-1 text-2xs">
                          {SUPERVISOR_REVIEW_STATUSES.map((s) => (
                            <option key={s} value={s}>{SUPERVISOR_REVIEW_STATUS_LABELS[s]}</option>
                          ))}
                        </select>
                        <textarea name="comment" defaultValue={r.comment ?? ''} rows={2} placeholder="توضیح..." className="w-full rounded-lg border border-slate-300 px-2 py-1 text-2xs" />
                        <button type="submit" className="w-full rounded-lg bg-emerald-700 px-2 py-1 text-2xs font-bold text-white hover:bg-emerald-800">
                          ذخیرهٔ تغییر
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-2xs text-slate-400">
        نکته: این صفحه برای نقش‌های {SUPERVISOR_REVIEW_PANEL_ROLES.join('، ')} در دسترس است. ثبت بازبینی توسط استاد فقط روی ارائه‌های خودش در این نسخه به پنل ادمین محدود شده است (نیازمند اتصال مسیر استاد).
      </p>
    </div>
  );
}
