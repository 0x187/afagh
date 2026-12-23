'use server';

import { and, eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { applicant_submissions } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { buildApplicantAuditDetails } from '@/lib/applicant-portal-core';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';

const BASE_PATH = '/admin/admissions/applicants';

function back(code: string): never {
  redirect(`${BASE_PATH}?error=${encodeURIComponent(code)}`);
}

/**
 * تصمیم بازبینی آموزش روی پروندهٔ ثبت‌نهایی‌شدهٔ داوطلب.
 * فقط پروندهٔ PENDING_REVIEW دانشگاه فعال و با نقش مجاز قابل تأیید/رد است.
 * تصمیم و ممیزی در یک تراکنش READ COMMITTED ثبت می‌شوند.
 */
export async function reviewApplicantSubmissionAction(formData: FormData): Promise<void> {
  const user = await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!isRealUniversityId(uni?.id)) back('university');

  const submissionId = Number(formData.get('submissionId'));
  const decision = String(formData.get('decision') ?? '').trim().toUpperCase();
  const note = String(formData.get('note') ?? '').trim().slice(0, 500);
  if (!Number.isSafeInteger(submissionId) || submissionId <= 0) back('input');
  if (decision !== 'APPROVED' && decision !== 'REJECTED') back('input');

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: applicant_submissions.id,
        status: applicant_submissions.status,
        reviewStatus: applicant_submissions.reviewStatus,
        trackingCode: applicant_submissions.trackingCode,
      })
      .from(applicant_submissions)
      .where(and(
        eq(applicant_submissions.id, submissionId),
        eq(applicant_submissions.universityId, uni!.id),
      ))
      .limit(1);

    if (!row) return 'not_found';
    if (row.status !== 'SUBMITTED') return 'not_submitted';
    if (row.reviewStatus !== 'PENDING_REVIEW') return 'already_reviewed';

    const updated = await tx
      .update(applicant_submissions)
      .set({
        reviewStatus: decision,
        reviewedByUserId: user.id,
        reviewedAt: new Date(),
        reviewNote: note || null,
        updatedAt: new Date(),
      })
      .where(and(
        eq(applicant_submissions.id, submissionId),
        eq(applicant_submissions.universityId, uni!.id),
        eq(applicant_submissions.status, 'SUBMITTED'),
        eq(applicant_submissions.reviewStatus, 'PENDING_REVIEW'),
      ))
      .returning({ id: applicant_submissions.id });

    if (!updated.length) return 'already_reviewed';

    await appendAudit(tx, {
      actorUserId: user.id,
      action: decision === 'APPROVED' ? 'APPLICANT_REVIEW_APPROVED' : 'APPLICANT_REVIEW_REJECTED',
      entityType: 'applicant_submission',
      entityId: row.id,
      details: buildApplicantAuditDetails({
        submissionId: row.id,
        universityId: uni!.id,
        action: decision === 'APPROVED' ? 'REVIEW_APPROVED' : 'REVIEW_REJECTED',
        status: 'SUBMITTED',
        trackingCode: row.trackingCode,
        result: decision,
      }),
    });

    return 'ok';
  });

  revalidatePath(BASE_PATH);
  revalidatePath('/admin/admissions');
  if (result !== 'ok') back(result);
  redirect(`${BASE_PATH}?notice=${decision === 'APPROVED' ? 'approved' : 'rejected'}`);
}
