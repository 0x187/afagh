import Link from 'next/link';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { admissions_staging, applicant_submissions } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import {
  buildApplicantMaskedReviewFields,
  mapApplicantReviewStatusToPublicStage,
  normalizeApplicantReviewStatus,
} from '@/lib/applicant-portal-core';
import { decryptPii } from '@/lib/pii';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { reviewApplicantSubmissionAction } from './actions';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'بازبینی پرونده‌های داوطلبان',
  robots: { index: false, follow: false },
};

const STATUS_FA: Record<string, string> = {
  DRAFT: 'پیش‌نویس (قابل ویرایش توسط داوطلب)',
  SUBMITTED: 'ثبت نهایی شده',
};

const NOTICE_FA: Record<string, string> = {
  approved: 'پروندهٔ داوطلب تأیید شد و اکنون مجاز به صدور شمارهٔ دانشجویی است.',
  rejected: 'پروندهٔ داوطلب در بازبینی رد شد.',
};

const ERROR_FA: Record<string, string> = {
  university: 'دانشگاه فعال مشخص نیست.',
  input: 'ورودی بازبینی نامعتبر است.',
  not_found: 'پروندهٔ داوطلب یافت نشد یا به دانشگاه دیگری تعلق دارد.',
  not_submitted: 'فقط پروندهٔ ثبت‌نهایی‌شده قابل بازبینی است.',
  already_reviewed: 'این پرونده قبلاً بازبینی شده است.',
};

function formatFa(date: Date | null): string {
  if (!date) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export default async function AdminApplicantReviewPage({
  searchParams,
}: {
  searchParams?: Promise<{ notice?: string; error?: string }>;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  const sp = (await searchParams) ?? {};
  const notice = String(sp.notice ?? '').trim();
  const error = String(sp.error ?? '').trim();

  if (!isRealUniversityId(uni?.id)) {
    return (
      <div className="space-y-4" dir="rtl">
        <div className="card p-5">
          <h1 className="text-lg font-extrabold text-slate-900">بازبینی پرونده‌های داوطلبان</h1>
          <p className="mt-2 text-sm text-rose-700">دانشگاه فعال مشخص نیست؛ دسترسی به پرونده‌های داوطلب مسدود است.</p>
        </div>
      </div>
    );
  }

  const rows = await db
    .select({
      id: applicant_submissions.id,
      stagingId: applicant_submissions.stagingId,
      trackingCode: applicant_submissions.trackingCode,
      fullName: applicant_submissions.fullName,
      nationalCodeEnc: applicant_submissions.nationalCodeEnc,
      mobileEnc: applicant_submissions.mobileEnc,
      formJson: applicant_submissions.formJson,
      status: applicant_submissions.status,
      reviewStatus: applicant_submissions.reviewStatus,
      submittedAt: applicant_submissions.submittedAt,
      reviewedAt: applicant_submissions.reviewedAt,
      stagingFullName: admissions_staging.fullName,
      stagingNationalCode: admissions_staging.nationalCode,
      stagingMobile: admissions_staging.mobile,
    })
    .from(applicant_submissions)
    .leftJoin(
      admissions_staging,
      and(
        eq(admissions_staging.id, applicant_submissions.stagingId),
        eq(admissions_staging.universityId, applicant_submissions.universityId),
      ),
    )
    .where(eq(applicant_submissions.universityId, uni.id))
    .orderBy(desc(applicant_submissions.id))
    .limit(200);

  const items = rows.map((row) => {
    const nationalCode = decryptPii(row.nationalCodeEnc) || row.stagingNationalCode || '';
    const mobile = decryptPii(row.mobileEnc) || row.stagingMobile || '';
    const reviewStatus = normalizeApplicantReviewStatus(row.reviewStatus);
    return {
      id: row.id,
      trackingCode: row.trackingCode ?? null,
      status: row.status,
      reviewStatus,
      reviewStage: mapApplicantReviewStatusToPublicStage(reviewStatus),
      submittedAt: row.submittedAt,
      reviewedAt: row.reviewedAt,
      maskedFields: buildApplicantMaskedReviewFields({
        fullName: row.fullName ?? row.stagingFullName,
        nationalCode,
        mobile,
        formJson: row.formJson,
      }),
    };
  });

  const pendingCount = items.filter((i) => i.reviewStatus === 'PENDING_REVIEW').length;

  return (
    <div className="space-y-4" dir="rtl">
      <div className="card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900">بازبینی پرونده‌های داوطلبان</h1>
          <p className="mt-1 text-sm text-slate-600">
            فقط پرونده‌های ثبت‌نهایی‌شدهٔ همین دانشگاه. داده‌های هویتی به‌صورت ماسک‌شده نمایش داده می‌شوند؛
            شمارهٔ دانشجویی تنها پس از تأیید آموزش صادر می‌شود.
          </p>
          <p className="mt-1 text-xs font-bold text-amber-800">
            در انتظار بازبینی: {pendingCount.toLocaleString('fa-IR')} پرونده
          </p>
        </div>
        <Link prefetch={false} href="/admin/admissions" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
          بازگشت به پذیرش و سنجش
        </Link>
      </div>

      {NOTICE_FA[notice] ? (
        <p className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
          {NOTICE_FA[notice]}
        </p>
      ) : null}
      {ERROR_FA[error] ? (
        <p className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">
          {ERROR_FA[error]}
        </p>
      ) : null}

      {items.length === 0 ? (
        <div className="card p-6 text-center text-sm text-slate-500">هنوز پروندهٔ داوطلبی برای این دانشگاه ثبت نشده است.</div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <section key={item.id} className="card space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-black text-slate-900">
                    {item.maskedFields.find((f) => f.key === 'fullName')?.value ?? '—'}
                    <span className="mr-2 font-mono text-xs font-normal text-slate-500" dir="ltr">
                      {item.trackingCode ?? `#${item.id}`}
                    </span>
                  </p>
                  <p className="mt-0.5 text-2xs text-slate-500">
                    {STATUS_FA[item.status] ?? item.status}
                    {' · '}ثبت: {formatFa(item.submittedAt)}
                    {item.reviewedAt ? ` · بازبینی: ${formatFa(item.reviewedAt)}` : ''}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-2xs font-black ${
                  item.reviewStatus === 'APPROVED'
                    ? 'bg-emerald-100 text-emerald-800'
                    : item.reviewStatus === 'REJECTED'
                      ? 'bg-rose-100 text-rose-800'
                      : item.reviewStatus === 'PENDING_REVIEW'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-slate-100 text-slate-600'
                }`}>
                  {item.reviewStage.label}
                </span>
              </div>

              <details className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <summary className="cursor-pointer text-2xs font-bold text-slate-700">نمایش اطلاعات ماسک‌شدهٔ داوطلب</summary>
                <dl className="mt-2 grid gap-1.5 text-2xs sm:grid-cols-2">
                  {item.maskedFields.map((field) => (
                    <div key={field.key} className="flex items-center justify-between gap-2 border-b border-dashed border-slate-200 pb-1">
                      <dt className="text-slate-500">{field.label}</dt>
                      <dd className="font-bold text-slate-800">{field.value}</dd>
                    </div>
                  ))}
                </dl>
              </details>

              {item.status === 'SUBMITTED' && item.reviewStatus === 'PENDING_REVIEW' ? (
                <form action={reviewApplicantSubmissionAction} className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <input type="hidden" name="submissionId" value={item.id} />
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-amber-900">یادداشت بازبینی (اختیاری، حداکثر ۵۰۰ نویسه)</span>
                    <textarea
                      name="note"
                      rows={2}
                      maxLength={500}
                      className="w-full rounded-lg border border-amber-300 bg-white p-2 text-xs text-slate-900 outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      name="decision"
                      value="APPROVED"
                      className="rounded-xl bg-emerald-700 px-3 py-2 text-xs font-black text-white hover:bg-emerald-800"
                    >
                      تأیید پرونده
                    </button>
                    <button
                      type="submit"
                      name="decision"
                      value="REJECTED"
                      className="rounded-xl bg-rose-700 px-3 py-2 text-xs font-black text-white hover:bg-rose-800"
                    >
                      رد پرونده
                    </button>
                  </div>
                </form>
              ) : null}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
