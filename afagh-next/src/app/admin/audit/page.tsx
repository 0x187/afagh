import { desc, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { audit_logs, users } from '@/db/schema';
import { requireRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const ACTION_LABELS: Record<string, string> = {
  ONLINE_EXAM_CREATE: 'ایجاد آزمون آنلاین',
  ONLINE_EXAM_SETTINGS: 'تغییر تنظیمات آزمون',
  ONLINE_EXAM_PUBLISH: 'انتشار آزمون',
  ONLINE_EXAM_UNPUBLISH: 'لغو انتشار آزمون',
  ONLINE_EXAM_APPROVE: 'تأیید آزمون',
  ONLINE_EXAM_CLOSE: 'بستن آزمون',
  ONLINE_EXAM_ATTEMPT_EXTEND: 'تمدید زمان تلاش',
  ONLINE_EXAM_EXTEND_ALL: 'تمدید کل آزمون',
  ONLINE_EXAM_ATTEMPT_VOID: 'ابطال تلاش',
  ONLINE_EXAM_INCIDENT_CREATE: 'ثبت تخلف',
  ONLINE_EXAM_INCIDENT_RESOLVE: 'بستن گزارش تخلف',
  ONLINE_EXAM_SEB_QUIT_ROTATE: 'چرخش گذرواژهٔ خروج',
  ONLINE_EXAM_ATTEMPT_SUBMIT: 'ارسال آزمون',
  ONLINE_EXAM_ANSWER_UPLOAD: 'بارگذاری فایل پاسخ',
  ONLINE_EXAM_MANUAL_GRADE: 'تصحیح دستی سؤال',
  ONLINE_EXAM_RESULTS_PUBLISH: 'انتشار نتایج آزمون',
  ONLINE_EXAM_ADD_QUESTIONS: 'افزودن سؤال به آزمون',
  ONLINE_EXAM_BANK_CREATE: 'ساخت سؤال در بانک',
  REQUEST_POLICY_CREATE: 'ایجاد قاعدهٔ درخواست',
  REQUEST_POLICY_UPDATE: 'ویرایش قاعدهٔ درخواست',
  ANNOUNCEMENT_CREATE: 'ایجاد اعلان زمان‌بندی‌شده',
  ANNOUNCEMENT_UPDATE: 'ویرایش اعلان زمان‌بندی‌شده',
  ANNOUNCEMENT_DELETE: 'حذف اعلان زمان‌بندی‌شده',
  GRADE_OBJECTION_CREATE: 'ثبت اعتراض/درخواست بازبینی نمره',
  GRADE_OBJECTION_ANSWER: 'پاسخ استاد به اعتراض نمره',
  GRADE_OBJECTION_ASSIGN_GRADER: 'تخصیص مصحح دوم',
  GRADE_OBJECTION_REJECT: 'رد درخواست بازبینی نمره',
  GRADE_OBJECTION_REGRADE: 'ثبت بازبینی مصحح دوم',
  GRADE_OBJECTION_COUNCIL_DECISION: 'حکم شورای آموزشی دربارهٔ نمره',
  GRADE_OBJECTION_LEGACY_DECIDE: 'تعیین تکلیف اعتراض نمره (مسیر قدیمی)',
  GRADE_APPEAL_RESOLVE: 'پاسخ استاد به اعتراض نمره (کارنامه)',
  REPORT_EXPORT: 'خروجی گرفتن از گزارش',
  MESSAGE_CENTER_SEND: 'ارسال پیام از مرکز پیام',
  MESSAGE_CENTER_READ: 'خواندن پیام مرکز پیام',
  SMS_BULK_SEND: 'ارسال گروهی پیامک',
  SMS_BULK_QUEUED: 'ثبت صف ارسال گروهی پیامک',
  VIRTUAL_CLASS_JOIN: 'ورود به کلاس مجازی',
  VIRTUAL_CLASS_RECORDING_VIEW: 'مشاهدهٔ ضبط کلاس مجازی',
  PRINT_FORM_GENERATED: 'تولید فرم چاپی دانشجو یا داوطلب',
  APPLICANT_ACCESS_REQUESTED: 'درخواست کد دسترسی داوطلب',
  APPLICANT_ACCESS_VERIFIED: 'تأیید ورود داوطلب با کد یک‌بارمصرف',
  APPLICANT_STEP_SAVED: 'ذخیرهٔ مرحلهٔ پروندهٔ داوطلب',
  APPLICANT_SUBMITTED: 'ثبت نهایی پروندهٔ داوطلب',
  APPLICANT_OTP_DISPATCH_STARTED: 'شروع ارسال کد تأیید داوطلب',
  APPLICANT_OTP_DISPATCH_FINISHED: 'پایان ارسال کد تأیید داوطلب',
  APPLICANT_REVIEW_APPROVED: 'تأیید پروندهٔ داوطلب توسط آموزش',
  APPLICANT_REVIEW_REJECTED: 'رد پروندهٔ داوطلب توسط آموزش',
};

function formatFa(iso: Date | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(iso);
  } catch {
    return iso.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export default async function AdminAuditPage() {
  await requireRole(['ADMIN']);

  const rows = await db
    .select({
      id: audit_logs.id,
      actorUserId: audit_logs.actorUserId,
      action: audit_logs.action,
      entityType: audit_logs.entityType,
      entityId: audit_logs.entityId,
      createdAt: audit_logs.createdAt,
    })
    .from(audit_logs)
    .orderBy(desc(audit_logs.id))
    .limit(100);

  const actorIds = Array.from(new Set(rows.map(r => r.actorUserId).filter((x): x is number => typeof x === 'number')));
  const actors = actorIds.length
    ? await db
        .select({ id: users.id, firstName: users.firstName, lastName: users.lastName })
        .from(users)
        .where(inArray(users.id, actorIds))
    : [];
  const actorMap = new Map(
    actors.map(a => [a.id, `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim() || `کاربر #${a.id}`])
  );

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <h1 className="text-lg font-extrabold text-slate-900">تاریخچهٔ ممیزی عملیات حساس</h1>
        <p className="mt-1 text-sm text-slate-600">
          آخرین ۱۰۰ رویداد زنجیرهٔ ممیزی (آزمون آنلاین، قواعد درخواست، اعلان‌ها). هر رویداد با هش زنجیره‌ای قابل راستی‌آزمایی است.
        </p>
      </div>

      <div className="card overflow-x-auto p-0">
        {rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-slate-500">هنوز رویدادی ثبت نشده است.</p>
        ) : (
          <table className="dt-head w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th scope="col" className="p-2 font-bold">#</th>
                <th scope="col" className="p-2 font-bold">زمان</th>
                <th scope="col" className="p-2 font-bold">عملیات</th>
                <th scope="col" className="p-2 font-bold">کاربر</th>
                <th scope="col" className="p-2 font-bold">موجودیت</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="p-2 font-mono text-slate-500">{r.id}</td>
                  <td className="p-2 whitespace-nowrap text-slate-600">{formatFa(r.createdAt)}</td>
                  <td className="p-2 font-bold text-slate-800">
                    {ACTION_LABELS[r.action] || r.action}
                    <span className="block font-mono text-xs font-normal text-slate-400">{r.action}</span>
                  </td>
                  <td className="p-2 text-slate-700">
                    {r.actorUserId ? (actorMap.get(r.actorUserId) || `کاربر #${r.actorUserId}`) : 'سامانه'}
                  </td>
                  <td className="p-2 font-mono text-slate-600" dir="ltr">
                    {r.entityType || '—'}{r.entityId ? ` #${r.entityId}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
