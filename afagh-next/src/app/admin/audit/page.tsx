import Link from 'next/link';
import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { audit_logs, users } from '@/db/schema';
import { requireRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const ACTION_LABELS: Record<string, string> = {
  ONLINE_EXAM_CREATE: 'ایجاد آزمون آنلاین',
  ONLINE_EXAM_SETTINGS: 'تغییر تنظیمات آزمون',
  ONLINE_EXAM_PUBLISH: 'انتشار آزمون',
  ONLINE_EXAM_UNPUBLISH: 'لغو انتشار آزمون',
  ONLINE_EXAM_APPROVE: 'تایید آزمون',
  ONLINE_EXAM_CLOSE: 'بستن آزمون',
  ONLINE_EXAM_ATTEMPT_EXTEND: 'تمدید زمان تلاش',
  ONLINE_EXAM_EXTEND_ALL: 'تمدید کل آزمون',
  ONLINE_EXAM_ATTEMPT_VOID: 'ابطال تلاش',
  ONLINE_EXAM_INCIDENT_CREATE: 'ثبت تخلف',
  ONLINE_EXAM_INCIDENT_RESOLVE: 'بستن گزارش تخلف',
  ONLINE_EXAM_SEB_QUIT_ROTATE: 'نوسازی پسورد خروج',
  ONLINE_EXAM_ATTEMPT_SUBMIT: 'ارسال آزمون',
  ONLINE_EXAM_ANSWER_UPLOAD: 'بارگذاری فایل پاسخ',
  ONLINE_EXAM_MANUAL_GRADE: 'تصحیح دستی سوال',
  ONLINE_EXAM_RESULTS_PUBLISH: 'انتشار نتایج آزمون',
  ONLINE_EXAM_ADD_QUESTIONS: 'افزودن سوال به آزمون',
  ONLINE_EXAM_BANK_CREATE: 'ساخت سوال در بانک',
  REQUEST_POLICY_CREATE: 'ایجاد قاعده درخواست',
  REQUEST_POLICY_UPDATE: 'ویرایش قاعده درخواست',
  ANNOUNCEMENT_CREATE: 'ایجاد اعلان زمان‌بندی‌شده',
  ANNOUNCEMENT_UPDATE: 'ویرایش اعلان زمان‌بندی‌شده',
  ANNOUNCEMENT_DELETE: 'حذف اعلان زمان‌بندی‌شده',
  GRADE_OBJECTION_CREATE: 'ثبت اعتراض/درخواست بازبینی نمره',
  GRADE_OBJECTION_ANSWER: 'پاسخ استاد به اعتراض نمره',
  GRADE_OBJECTION_ASSIGN_GRADER: 'تخصیص مصحح دوم',
  GRADE_OBJECTION_REJECT: 'رد درخواست بازبینی نمره',
  GRADE_OBJECTION_REGRADE: 'ثبت بازبینی مصحح دوم',
  GRADE_OBJECTION_COUNCIL_DECISION: 'حکم شورای آموزشی درباره نمره',
  GRADE_OBJECTION_LEGACY_DECIDE: 'تعیین تکلیف اعتراض نمره (مسیر قدیمی)',
  GRADE_APPEAL_RESOLVE: 'پاسخ استاد به اعتراض نمره (کارنامه)',
  REPORT_EXPORT: 'خروجی گرفتن از گزارش',
  MESSAGE_CENTER_SEND: 'ارسال پیام از مرکز پیام',
  MESSAGE_CENTER_READ: 'خواندن پیام مرکز پیام',
  SMS_BULK_SEND: 'ارسال گروهی پیامک',
  SMS_BULK_QUEUED: 'ثبت صف ارسال گروهی پیامک',
  VIRTUAL_CLASS_JOIN: 'ورود به کلاس مجازی',
  VIRTUAL_CLASS_RECORDING_VIEW: 'مشاهده ضبط کلاس مجازی',
  PRINT_FORM_GENERATED: 'تولید فرم نامی دانشجو یا داوطلب',
  APPLICANT_ACCESS_REQUESTED: 'درخواست کد دسترسی داوطلب',
  APPLICANT_ACCESS_VERIFIED: 'تایید ورود داوطلب با کد یک‌بارمصرف',
  APPLICANT_STEP_SAVED: 'ذخیره مرحله پرونده داوطلب',
  APPLICANT_SUBMITTED: 'ثبت نهایی پرونده داوطلب',
  APPLICANT_OTP_DISPATCH_STARTED: 'شروع ارسال کد تایید داوطلب',
  APPLICANT_OTP_DISPATCH_FINISHED: 'پایان ارسال کد تایید داوطلب',
  APPLICANT_REVIEW_APPROVED: 'تایید پرونده داوطلب توسط آموزش',
  APPLICANT_REVIEW_REJECTED: 'رد پرونده داوطلب توسط آموزش',
};

function formatFa(iso: Date | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(iso);
  } catch {
    return iso.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function toInt(v: string | undefined, fallback: number) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; actor?: string; entityType?: string; entityId?: string; from?: string; to?: string; page?: string; limit?: string }>;
}) {
  await requireRole(['ADMIN']);
  const sp = await searchParams;
  const actionQ = (sp.action || '').trim().slice(0, 80);
  const actorQ = (sp.actor || '').trim().slice(0, 60);
  const entityTypeQ = (sp.entityType || '').trim().slice(0, 60);
  const entityIdQ = (sp.entityId || '').trim().slice(0, 40);
  const fromQ = (sp.from || '').trim().slice(0, 10);
  const toQ = (sp.to || '').trim().slice(0, 10);
  const limit = Math.min(200, Math.max(10, toInt(sp.limit, 50)));
  const page = Math.max(1, toInt(sp.page, 1));

  const conds: SQL[] = [];
  if (actionQ) conds.push(ilike(audit_logs.action, `%${actionQ}%`));
  if (entityTypeQ) conds.push(ilike(audit_logs.entityType, `%${entityTypeQ}%`));
  if (entityIdQ) conds.push(ilike(audit_logs.entityId, `%${entityIdQ}%`));
  if (fromQ) {
    const d = new Date(`${fromQ}T00:00:00`);
    if (!Number.isNaN(d.getTime())) conds.push(gte(audit_logs.createdAt, d));
  }
  if (toQ) {
    const d = new Date(`${toQ}T23:59:59.999`);
    if (!Number.isNaN(d.getTime())) conds.push(lte(audit_logs.createdAt, d));
  }
  if (actorQ) {
    const actorNum = Number(actorQ);
    const actorConds: SQL[] = [
      ilike(users.firstName, `%${actorQ}%`),
      ilike(users.lastName, `%${actorQ}%`),
      sql`concat_ws(' ', ${users.firstName}, ${users.lastName}) ILIKE ${'%' + actorQ + '%'}`,
    ];
    if (Number.isFinite(actorNum) && actorNum > 0) actorConds.push(eq(audit_logs.actorUserId, Math.floor(actorNum)));
    conds.push(or(...actorConds)!);
  }

  const where = conds.length ? and(...conds) : undefined;

  const countRows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(audit_logs)
    .leftJoin(users, eq(users.id, audit_logs.actorUserId))
    .where(where);
  const total = Number(countRows[0]?.n ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const safeOffset = (safePage - 1) * limit;

  const rows = await db
    .select({
      id: audit_logs.id,
      actorUserId: audit_logs.actorUserId,
      action: audit_logs.action,
      entityType: audit_logs.entityType,
      entityId: audit_logs.entityId,
      createdAt: audit_logs.createdAt,
      actorFirstName: users.firstName,
      actorLastName: users.lastName,
    })
    .from(audit_logs)
    .leftJoin(users, eq(users.id, audit_logs.actorUserId))
    .where(where)
    .orderBy(desc(audit_logs.id))
    .limit(limit)
    .offset(safeOffset);

  const qs = (patch: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const merged = { action: actionQ, actor: actorQ, entityType: entityTypeQ, entityId: entityIdQ, from: fromQ, to: toQ, limit: String(limit), page: String(safePage), ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v == null ? '' : String(v)])) };
    for (const [k, v] of Object.entries(merged)) {
      if (v && !(k === 'page' && v === '1') && !(k === 'limit' && v === '50')) p.set(k, v);
    }
    const s = p.toString();
    return s ? `/admin/audit?${s}` : '/admin/audit';
  };

  const hasFilters = !!(actionQ || actorQ || entityTypeQ || entityIdQ || fromQ || toQ);

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">تاریخچه ممیزی عملیات حساس</h1>
            <p className="mt-1 text-sm text-slate-600">
              رویدادهای ممیزی (آزمون آنلاین، لوایح درخواست، اعلان‌ها و ...). هر رویداد با اثر انگشت قابل بازسنجی است.
            </p>
          </div>
          <span className="text-xs font-bold text-slate-500 tabular-nums">{total.toLocaleString('fa-IR')} رویداد</span>
        </div>
      </div>

      <div className="card p-3 sm:p-4">
        <form method="get" action="/admin/audit" className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-6">
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-slate-600">نوع عملیات</span>
            <input name="action" defaultValue={actionQ} placeholder="مثلاً GRADE یا ONLINE_EXAM" className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-slate-600">کاربر / شناسه کاربر</span>
            <input name="actor" defaultValue={actorQ} placeholder="نام یا شناسه عددی" className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-slate-600">نوع موجودیت</span>
            <input name="entityType" defaultValue={entityTypeQ} placeholder="مثلاً student" className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-slate-600">شناسه موجودیت</span>
            <input name="entityId" defaultValue={entityIdQ} placeholder="شناسه" className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono" dir="ltr" />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-slate-600">از تاریخ</span>
            <input type="date" name="from" defaultValue={fromQ} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" dir="ltr" />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-bold text-slate-600">تا تاریخ</span>
            <input type="date" name="to" defaultValue={toQ} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" dir="ltr" />
          </label>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2 xl:col-span-6">
            <label className="block text-xs">
              <span className="mb-1 block font-bold text-slate-600">تعداد در صفحه</span>
              <select name="limit" defaultValue={String(limit)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs">
                {[20, 50, 100, 200].map(n => <option key={n} value={n}>{n.toLocaleString('fa-IR')}</option>)}
              </select>
            </label>
            <button type="submit" className="min-h-9 rounded-lg bg-indigo-700 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-800">اعمال فیلتر</button>
            {hasFilters && <Link href="/admin/audit" prefetch={false} className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">پاک‌سازی</Link>}
          </div>
        </form>
      </div>

      <div className="card overflow-x-auto p-0">
        {rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-slate-500">رویدادی یافت نشد.</p>
        ) : (
          <table className="dt-head w-full text-right text-xs rt">
            <caption className="sr-only">تاریخچه ممیزی عملیات حساس</caption>
            <thead className="bg-slate-50 text-slate-600">
              <tr className="border-b border-slate-200">
                <th scope="col" className="p-2 font-bold whitespace-nowrap">#</th>
                <th scope="col" className="p-2 font-bold whitespace-nowrap">زمان</th>
                <th scope="col" className="p-2 font-bold">عملیات</th>
                <th scope="col" className="p-2 font-bold">کاربر</th>
                <th scope="col" className="p-2 font-bold">موجودیت</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const actorName = [r.actorFirstName, r.actorLastName].filter(Boolean).join(' ').trim();
                return (
                  <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="p-2 font-mono text-slate-500 tabular-nums">{r.id}</td>
                    <td className="p-2 whitespace-nowrap text-slate-600 tabular-nums">{formatFa(r.createdAt)}</td>
                    <td className="p-2 font-bold text-slate-800">
                      {ACTION_LABELS[r.action] || r.action}
                      <span className="block font-mono text-2xs font-normal text-slate-400" dir="ltr">{r.action}</span>
                    </td>
                    <td className="p-2 text-slate-700">
                      {r.actorUserId ? (actorName || `کاربر #${r.actorUserId}`) : 'سامانه'}
                      {r.actorUserId ? <span className="block font-mono text-2xs text-slate-400" dir="ltr">#{r.actorUserId}</span> : null}
                    </td>
                    <td className="p-2 font-mono text-slate-600" dir="ltr">
                      {(r.entityType || '—')}{r.entityId ? ` #${r.entityId}` : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-slate-500 tabular-nums">صفحه {safePage.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')}</span>
        <div className="flex items-center gap-2">
          <Link prefetch={false}
            href={qs({ page: Math.max(1, safePage - 1) })}
            aria-disabled={safePage <= 1}
            className={`min-h-9 rounded-lg border px-3 py-2 font-bold ${safePage <= 1 ? 'pointer-events-none border-slate-200 bg-slate-100 text-slate-400' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            قبلی
          </Link>
          <Link prefetch={false}
            href={qs({ page: Math.min(totalPages, safePage + 1) })}
            aria-disabled={safePage >= totalPages}
            className={`min-h-9 rounded-lg border px-3 py-2 font-bold ${safePage >= totalPages ? 'pointer-events-none border-slate-200 bg-slate-100 text-slate-400' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            بعدی
          </Link>
        </div>
      </div>
    </div>
  );
}
