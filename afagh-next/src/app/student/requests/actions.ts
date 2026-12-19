'use server';

import { and, eq, inArray } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { actionFail } from '@/lib/error-engine';
import { getStudentByUser, requireRole } from '@/lib/auth';
import {
  courses,
  course_offerings,
  degree_level_configs,
  enrollments,
  grade_objections,
  process_definitions,
  process_steps,
  request_step_logs,
  student_requests,
} from '@/db/schema';
import { db } from '@/db';
import {
  ensureDefaultProcesses,
  submitRequestSatisfaction,
  submitStudentRequest,
} from '@/lib/workflow-engine';
import { isGraduateDegreeLevel, isThesisProcess } from '@/lib/request-visibility';
import { issueTranscriptToken, issuerUserIdOfRequest } from '@/lib/verification';
import { qrSvg } from '@/lib/qr';
import { getPublicBaseUrl, getSetting } from '@/lib/settings';
import { objectionDeadlineFor } from '@/lib/compliance-integrations';
import { archiveKey, putArchiveObject } from '@/lib/objectStore';
import { checkUpload, MAX_UPLOAD_BYTES, sanitizeRequestFormData } from '@/lib/safe-input';
import { buildDocVars } from '@/lib/doc-template-server';
import { renderDocTemplate } from '@/lib/doc-template';
import { getCurrentUniversity } from '@/lib/university-scope';
import { writeAuditEntry } from '@/lib/audit-writer';
import {
  OBJECTION_AUDIT_ACTIONS,
  buildGradeObjectionAuditDetails,
} from '@/lib/grade-objection-core';

/** آپلود پیوست درخواست (مثل کارنامه ممهور) در Object Storage — فقط متادیتا در فرم ذخیره می‌شود */
export async function uploadRequestAttachmentAction(formData: FormData): Promise<{
  ok: boolean;
  error?: string;
  attachment?: { key: string; name: string; size: number; mimeType: string };
}> {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return { ok: false, error: 'پروندهٔ دانشجویی یافت نشد.' };

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: 'فایلی انتخاب نشده است.' };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'حجم پیوست نباید بیش از ۱۰ مگابایت باشد.' };

  const buf = Buffer.from(await file.arrayBuffer());
  const check = checkUpload(file.name, file.type, buf);
  if (!check.ok) return { ok: false, error: check.error };
  const key = `requests/${me.id}/attach-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}.${check.ext}`;
  try {
    await putArchiveObject(key, buf, check.mime);
  } catch (e: any) {
    return actionFail(e, { message: 'آپلود پیوست انجام نشد. لطفاً دوباره تلاش کنید و از حجم و قالب فایل مطمئن شوید.' });
  }
  return { ok: true, attachment: { key, name: file.name, size: file.size, mimeType: check.mime } };
}

export async function submitStudentRequestAction(processCode: string, formData: Record<string, any>) {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return { ok: false, error: 'پرونده دانشجویی یافت نشد.' };

  const clean = sanitizeRequestFormData(formData, me.id);
  if (!clean.ok) return { ok: false, error: clean.error };

  // گارد مقطع (نه فقط مخفی‌سازی UI): درخواست‌های پایان‌نامه/پروپوزال/دفاع فقط
  // برای تحصیلات تکمیلی مجاز است؛ کاردانی/کارشناسی حتی با فراخوانی مستقیم اکشن
  // نمی‌توانند ثبت کنند.
  const [proc] = await db
    .select({
      code: process_definitions.code,
      title: process_definitions.title,
      description: process_definitions.description,
    })
    .from(process_definitions)
    .where(eq(process_definitions.code, processCode))
    .limit(1);
  if (proc && isThesisProcess(proc)) {
    const [lvl] = me.degreeLevelId
      ? await db
        .select({
          code: degree_level_configs.code,
          title: degree_level_configs.title,
          isGraduate: degree_level_configs.isGraduate,
        })
        .from(degree_level_configs)
        .where(eq(degree_level_configs.id, me.degreeLevelId))
        .limit(1)
      : [null];
    if (!isGraduateDegreeLevel(lvl ?? null)) {
      return {
        ok: false,
        error: 'درخواست‌های پایان‌نامه فقط برای مقاطع تحصیلات تکمیلی (کارشناسی ارشد و دکتری) فعال است.',
      };
    }
  }

  try {
    const created = await submitStudentRequest({
      studentId: me.id,
      userId: user.id,
      processCode,
      formData: clean.data,
    });

    revalidatePath('/student/requests');
    revalidatePath('/admin');
    revalidatePath('/admin/workflows');
    return { ok: true, trackingCode: created.trackingCode, status: created.status };
  } catch (err: any) {
    return actionFail(err, { message: 'ثبت درخواست انجام نشد. لطفاً دوباره تلاش کنید.' });
  }
}

/**
 * لغو درخواست توسط خودِ دانشجو — فقط تا پیش از مختومه.
 *
 * قرارداد: دانشجو می‌تواند پروندهٔ در جریان (`SUBMITTED`/`IN_REVIEW`/`RETURNED`)
 * را لغو کند؛ پس از تأیید/رد/لغو/انقضا پرونده مختومه است و دست‌نخورده می‌ماند.
 * مالکیت با `studentId` قفل می‌شود (فراخوانی مستقیم اکشن روی درخواست دیگری
 * بی‌اثر است) و لغو در تایم‌لاین با اقدام `CANCEL` و در audit با
 * `STUDENT_REQUEST_CANCELLED` ثبت می‌شود.
 */
export async function cancelStudentRequestAction(requestId: number): Promise<{ ok: boolean; error?: string }> {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return { ok: false, error: 'پرونده دانشجویی یافت نشد.' };

  const OPEN_STATUSES = ['SUBMITTED', 'IN_REVIEW', 'RETURNED'];
  try {
    const [req] = await db
      .select({
        id: student_requests.id,
        status: student_requests.status,
        processId: student_requests.processId,
        currentStepId: student_requests.currentStepId,
        trackingCode: student_requests.trackingCode,
      })
      .from(student_requests)
      .where(and(eq(student_requests.id, requestId), eq(student_requests.studentId, me.id)))
      .limit(1);
    if (!req) return { ok: false, error: 'درخواست یافت نشد.' };
    if (!OPEN_STATUSES.includes(req.status)) {
      return { ok: false, error: 'این درخواست مختومه است و دیگر قابل لغو نیست.' };
    }

    const now = new Date();
    // `stepId` در لاگ مراحل NOT NULL است؛ بدون مرحلهٔ جاری، اولین مرحلهٔ فرآیند ملاک می‌شود.
    const fallbackStep = req.currentStepId
      ? null
      : await db
        .select({ id: process_steps.id })
        .from(process_steps)
        .where(eq(process_steps.processId, req.processId))
        .orderBy(process_steps.stepOrder)
        .limit(1)
        .then((rows) => rows[0]?.id ?? null);
    const stepId = req.currentStepId ?? fallbackStep;

    await db.transaction(async (tx) => {
      await tx
        .update(student_requests)
        .set({ status: 'CANCELLED', updatedAt: now })
        .where(and(eq(student_requests.id, req.id), eq(student_requests.studentId, me.id)));

      if (stepId) {
        await tx.insert(request_step_logs).values({
          requestId: req.id,
          stepId,
          assignedAt: now,
          completedAt: now,
          actorRole: 'STUDENT',
          action: 'CANCEL',
          note: 'درخواست توسط دانشجو لغو شد.',
        });
      }

      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: 'STUDENT_REQUEST_CANCELLED',
        entityType: 'student_request',
        entityId: req.id,
        details: JSON.stringify({ trackingCode: req.trackingCode, from: req.status, to: 'CANCELLED' }),
      });
    });

    revalidatePath('/student/requests');
    revalidatePath('/admin/workflows');
    revalidatePath('/track-request');
    return { ok: true };
  } catch (err: any) {
    return actionFail(err, { message: 'لغو درخواست انجام نشد. لطفاً دوباره تلاش کنید.' });
  }
}

export async function submitSatisfactionRatingAction(requestId: number, score: number, feedback?: string) {
  const user = await requireRole(['STUDENT']);

  try {
    // 🔒 فقط درخواست خودِ همین دانشجو قابل امتیازدهی است (ضد IDOR)
    const me = await getStudentByUser(user.id);
    if (!me) return { ok: false, error: 'پروندهٔ دانشجویی یافت نشد.' };

    await submitRequestSatisfaction({
      requestId,
      score,
      feedback,
      studentId: me.id,
    });

    revalidatePath('/student/requests');
    revalidatePath('/admin/workflows');
    return { ok: true };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در ثبت امتیاز نظرسنجی.' });
  }
}

/**
 * صدور رمز تایید (QR) کارنامهٔ معتبر — فقط پس از تأیید نهایی درخواست
 * «درخواست کارنامه معتبر» توسط کارشناس آموزش. ضد IDOR: درخواست باید متعلق
 * به همین دانشجو باشد و وضعیتش APPROVED باشد.
 */
export async function issueApprovedTranscriptTokenAction(requestId: number): Promise<{
  ok: boolean;
  error?: string;
  url?: string;
  qr?: string;
  expiresAt?: string | null;
}> {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return { ok: false, error: 'پروندهٔ دانشجویی یافت نشد.' };

  try {
    const [req] = await db
      .select({
        id: student_requests.id,
        studentId: student_requests.studentId,
        status: student_requests.status,
        processId: student_requests.processId,
        formData: student_requests.formData,
      })
      .from(student_requests)
      .where(eq(student_requests.id, requestId))
      .limit(1);
    if (!req) return { ok: false, error: 'درخواست یافت نشد.' };
    if (req.studentId !== me.id) return { ok: false, error: 'این درخواست متعلق به شما نیست.' };
    if (req.status !== 'APPROVED') return { ok: false, error: 'درخواست هنوز تأیید نهایی نشده است.' };

    const [proc] = await db
      .select({ code: process_definitions.code })
      .from(process_definitions)
      .where(eq(process_definitions.id, req.processId))
      .limit(1);
    if (proc?.code !== 'VALID_TRANSCRIPT') return { ok: false, error: 'این درخواست از نوع کارنامهٔ معتبر نیست.' };

    // پروندهٔ مقصد (برای دانشجوی چندمقطعی) — پیش‌فرض پروندهٔ فعال
    let recordId = me.id;
    try {
      const f = JSON.parse(req.formData || '{}');
      if (f.recordId) recordId = Number(f.recordId) || me.id;
    } catch { /* نادیده گرفته شود */ }

    const publicBaseUrl = await getPublicBaseUrl();
    const issuedBy = await issuerUserIdOfRequest(req.id);
    const issued = await issueTranscriptToken(user.id, {
      id: recordId,
      code: me.studentCode,
      universityId: me.universityId,
    }, { issuedByUserId: issuedBy });
    const url = `${publicBaseUrl}/verify-transcript/${encodeURIComponent(issued.token)}`;
    const qr = await qrSvg(url, { errorCorrectionLevel: 'Q', size: 160, margin: 4 });
    return { ok: true, url, qr, expiresAt: issued.expiresAt };
  } catch (err: any) {
    return actionFail(err, { message: 'صدور رمز تأیید انجام نشد. لطفاً دوباره تلاش کنید.' });
  }
}

export async function issueEnrollmentCertificateQrAction(requestId: number): Promise<{
  ok: boolean;
  error?: string;
  url?: string;
  qr?: string;
  code?: string;
}> {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return { ok: false, error: 'پروندهٔ دانشجویی یافت نشد.' };

  try {
    const [req] = await db
      .select({
        id: student_requests.id,
        studentId: student_requests.studentId,
        status: student_requests.status,
        processId: student_requests.processId,
        trackingCode: student_requests.trackingCode,
        formData: student_requests.formData,
      })
      .from(student_requests)
      .where(eq(student_requests.id, requestId))
      .limit(1);
    if (!req) return { ok: false, error: 'درخواست یافت نشد.' };
    if (req.studentId !== me.id) return { ok: false, error: 'این درخواست متعلق به شما نیست.' };
    if (req.status !== 'APPROVED') return { ok: false, error: 'درخواست هنوز تأیید نهایی نشده است.' };

    const [proc] = await db
      .select({ code: process_definitions.code })
      .from(process_definitions)
      .where(eq(process_definitions.id, req.processId))
      .limit(1);
    if (proc?.code !== 'ENROLLMENT_CERT') return { ok: false, error: 'این درخواست گواهی اشتغال به تحصیل نیست.' };

    let formData: Record<string, any> = {};
    try { formData = JSON.parse(req.formData || '{}'); } catch { /* ignore */ }
    const code = String(formData.certificateNumber || req.trackingCode || '').trim();
    if (!code) return { ok: false, error: 'شماره گواهی یافت نشد.' };

    const publicBaseUrl = await getPublicBaseUrl();
    const url = `${publicBaseUrl}/verify-certificate/${encodeURIComponent(code)}`;
    const qr = await qrSvg(url, { errorCorrectionLevel: 'Q', size: 160, margin: 4 });
    return { ok: true, url, qr, code };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در صدور QR گواهی.' });
  }
}

/**
 * ثبت اعتراض به نمرهٔ یک درسِ قطعی — فقط در بازهٔ زمانی اعتراض
 * (تنظیم GRADE_OBJECTION_DEADLINE) و فقط برای ثبت‌نامِ متعلق به همین دانشجو.
 */
/**
 * رندر گواهی اشتغال به تحصیل از **قالب تعریف‌شدهٔ** «تعاریف اسناد» (منبع واحد).
 *
 * چرا: پیش‌تر پیش‌نمایش گواهی در کارتابل دانشجو متن ثابتِ هاردکد داشت و
 * قالب‌هایی که مدیر در /admin/documents/templates تعریف می‌کرد فقط در
 * /admin/documents/print استفاده می‌شدند. حالا اگر قالب HTML وجود داشته
 * باشد، همان قالب با همان داده‌ها رندر می‌شود؛ اگر نباشد، کلاینت به
 * نمای پیش‌فرض قبلی برمی‌گردد (fallback). قالب ورد هم از مسیر دانلود Word
 * همان صفحه تعاریف استفاده می‌کند، پس اینجا فقط HTML رندر می‌شود.
 */
export async function renderRequestDocAction(requestId: number): Promise<{
  ok: boolean;
  error?: string;
  kind?: 'HTML' | 'DOCX' | 'FALLBACK';
  html?: string;
}> {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return { ok: false, error: 'پروندهٔ دانشجویی یافت نشد.' };

  try {
    const [req] = await db
      .select({
        id: student_requests.id,
        studentId: student_requests.studentId,
        status: student_requests.status,
        processId: student_requests.processId,
        formData: student_requests.formData,
        trackingCode: student_requests.trackingCode,
      })
      .from(student_requests)
      .where(eq(student_requests.id, requestId))
      .limit(1);
    if (!req) return { ok: false, error: 'درخواست یافت نشد.' };
    if (req.studentId !== me.id) return { ok: false, error: 'این درخواست متعلق به شما نیست.' };
    if (req.status !== 'APPROVED') return { ok: false, error: 'درخواست هنوز تأیید نهایی نشده است.' };

    const [proc] = await db
      .select({ code: process_definitions.code })
      .from(process_definitions)
      .where(eq(process_definitions.id, req.processId))
      .limit(1);
    if (proc?.code !== 'ENROLLMENT_CERT') return { ok: false, error: 'این درخواست گواهی اشتغال به تحصیل نیست.' };

    let formData: Record<string, any> = {};
    try { formData = JSON.parse(req.formData || '{}'); } catch { /* ignore */ }

    const uni = await getCurrentUniversity().catch(() => null);
    const built = await buildDocVars({
      kind: 'ENROLLMENT_CERT',
      universityId: uni?.id ?? null,
      studentId: me.id,
      certificateNumber: String(formData.certificateNumber || req.trackingCode || ''),
    });

    // قالب ورد: پیش‌نمایش HTML معنا ندارد؛ کلاینت به نمای پیش‌فرض برمی‌گردد
    if ((built.def.kind || '').toUpperCase() !== 'HTML') {
      return { ok: true, kind: 'DOCX' };
    }

    const html = renderDocTemplate(built.def.template, {
      ...built.vars,
      recipientOrg: String(formData.recipientOrg ?? ''),
      qr: built.qrSvg,
    });

    if (!html?.trim()) return { ok: true, kind: 'FALLBACK' };
    return { ok: true, kind: 'HTML', html };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در رندر گواهی.' });
  }
}
export async function submitGradeObjectionAction(
  enrollmentId: number,
  requestText: string,
): Promise<{ ok: boolean; error?: string }> {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return { ok: false, error: 'پروندهٔ دانشجویی یافت نشد.' };

  const text = (requestText || '').trim();
  if (text.length < 5) return { ok: false, error: 'متن اعتراض بسیار کوتاه است.' };

  try {
    // مادهٔ ۸: مهلت = تاریخ اعلام نمرهٔ نهایی + ۱۰/۲۰ روز (پیش‌فرض قانونی،
    // بر حسب مقطع). مهلت صریح مدیر در لایهٔ سیاست بر آن مقدم است.
    const [brief] = await db
      .select({ offeringId: enrollments.offeringId })
      .from(enrollments).where(eq(enrollments.id, enrollmentId)).limit(1);
    let announcedAt: Date | string | null = null;
    if (brief) {
      const [offDate] = await db
        .select({ finalizedAt: course_offerings.gradesFinalizedAt })
        .from(course_offerings).where(eq(course_offerings.id, brief.offeringId)).limit(1);
      announcedAt = offDate?.finalizedAt ?? null;
    }
    const end = await objectionDeadlineFor(me.id, announcedAt).catch(() => null);
    if (!end) return { ok: false, error: 'پنجرهٔ اعتراض به نمره در حال حاضر باز نیست.' };
    if (new Date() > end) return { ok: false, error: 'مهلت اعتراض به نمره به پایان رسیده است.' };

    const [enr] = await db
      .select({
        id: enrollments.id,
        studentId: enrollments.studentId,
        grade: enrollments.gradeValue,
        gradeStatus: enrollments.gradeStatus,
        offeringId: enrollments.offeringId,
      })
      .from(enrollments)
      .where(eq(enrollments.id, enrollmentId))
      .limit(1);
    if (!enr || enr.studentId !== me.id) return { ok: false, error: 'این ثبت‌نام متعلق به شما نیست.' };
    if (enr.grade == null && enr.gradeStatus !== 'FINALIZED') {
      return { ok: false, error: 'نمرهٔ این درس هنوز قطعی نشده است.' };
    }

    // جلوگیری از ثبت تکراری در حال بررسی
    const [dup] = await db
      .select({ id: grade_objections.id })
      .from(grade_objections)
      .where(
        and(
          eq(grade_objections.studentId, me.id),
          eq(grade_objections.enrollmentId, enrollmentId),
          inArray(grade_objections.status, ['PENDING', 'REVIEWED']),
        ),
      )
      .limit(1);
    if (dup) return { ok: false, error: 'قبلاً اعتراضی برای این درس ثبت و در حال بررسی است.' };

    const [off] = await db
      .select({ termId: course_offerings.termId, courseId: course_offerings.courseId })
      .from(course_offerings)
      .where(eq(course_offerings.id, enr.offeringId))
      .limit(1);
    const [c] = off
      ? await db.select({ code: courses.code, title: courses.title }).from(courses).where(eq(courses.id, off.courseId)).limit(1)
      : [null];

    await db.transaction(async (tx) => {
      const [row] = await tx.insert(grade_objections).values({
        studentId: me.id,
        enrollmentId,
        termId: off?.termId ?? null,
        courseCode: c?.code ?? null,
        courseTitle: c?.title ?? null,
        gradeAtObjection: enr.grade != null ? String(enr.grade) : null,
        requestText: text,
        status: 'PENDING',
        universityId: me.universityId,
      }).returning({ id: grade_objections.id });

      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.CREATE,
        entityType: 'grade_objection',
        entityId: row.id,
        details: buildGradeObjectionAuditDetails({
          objectionId: row.id,
          universityId: me.universityId,
          status: 'PENDING',
          decision: 'SUBMIT',
          gradeChanged: false,
          oldGrade: enr.grade,
          newGrade: enr.grade,
        }),
      });
    });

    revalidatePath('/student/transcript');
    return { ok: true };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در ثبت اعتراض.' });
  }
}
