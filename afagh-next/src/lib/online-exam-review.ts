import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════
 *  اعتراض به نمره و درخواست بازبینی — مهاجرت ۰۱۶۴
 *  هم برای آزمون آنلاین و هم برای امتحان آفلاین (کاغذی) — source جدا میکند.
 *
 * دو جریانِ جدا (مصوب):
 *  ① OBJECTION — «اعتراض به نمره» پیش از نهایی‌شدن نمرات: دانشجو → استادِ
 *     درس و خود استاد پاسخ میدهد. با نهایی‌شدن ارائه دیگر در دسترس نیست.
 *  ② REVIEW — «درخواست بازبینی نمره» فقط پس از نهایی‌شدن نمرات
 *     (course_offerings.gradesFinalizedAt): دانشجو → مدیرگروه → تعیین
 *     مصحح دوم (+ اسنپ‌شات حق‌التدریس اصلاح) → نمرهٔ پیشنهادی → تفاوت نمره
 *     ⇒ شورای آموزشی ⇒ حکم ادمین.
 *
 * نکات امنیتی/کاری:
 *  - نمرهٔ اصلی تا حکم شورا دستنخورده میماند؛ مصحح دوم فقط «پیشنهاد» ثبت
 *    میکند و اعمال تغییر فقط با حکم صریح ادمین رخ میدهد.
 *  - مدیرگروه میتواند خودش مصحح دوم باشد (تنها قید: نبودن استادِ اولیه).
 *  - مصحح دومِ منتخب مدیرگروه به برگه دسترسی مییابد حتی اگر استادِ همان
 *    درس نباشد (دسترسیِ مشتق از تخصیصِ مدیرگروه).
 *  - برای مدیرگروه/مصحح دوم، علاوه بر برگه و بارم (آنلاین)، سایر اجزای
 *    نمرهٔ همان ثبت‌نام (میان‌ترم، فعالیت، تکالیف و…) نمایش داده میشود.
 *  - آفلاین: برگه فیزیکی است؛ مصحح دوم کاغذ را بازبینی و فقط نمرهٔ
 *    پیشنهادی ثبت میکند — هیچ سؤال سیستمی وجود ندارد.
 * ══════════════════════════════════════════════════════════════════════
 */

import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings, courses, departments, enrollments, online_exam_attempt_questions,
  online_exam_attempts, online_exam_defs, online_exam_review_requests, staff, students, users,
  user_notification_prefs,
} from '@/db/schema';
import { getStaffByUser, getStudentByUser, type SessionUser } from '@/lib/auth';
import { PRIVILEGED } from '@/lib/online-exam-access';
import { isOfferingFinalized } from '@/lib/grades/finalize-lock';
import { logGradeChange } from '@/lib/grade-change-log';
import { getPublicBaseUrl, getSetting } from '@/lib/settings';
import { isSheetReviewWindowOpen } from '@/lib/review-window';
import { writeAuditEntry } from '@/lib/audit-writer';
import { notifyUserMultichannel } from '@/lib/messaging';
import { createMessageCenterMessage } from '@/lib/message-center';
import { createLogger } from '@/lib/logger';

const log = createLogger({ mod: 'online-exam-review' });
import {
  OBJECTION_AUDIT_ACTIONS,
  buildObjectionAuditDetails,
  canAnswerObjectionRule,
  canManageReviewRule,
  canSubmitRegradeRule,
  isGradedAttempt,
  isUniversityCompatible,
  validateDecisionNote,
  validateObjectionReason,
  validateProfessorReply,
  validateProposedGrade,
} from '@/lib/grade-objection-core';

export const REVIEW_STATUS_LABELS: Record<string, string> = {
  OBJECTION_PENDING: 'اعتراض — در انتظار پاسخ استاد',
  OBJECTION_ANSWERED: 'اعتراض — پاسخ داده شد',
  PENDING_HEAD: 'در انتظار بررسی مدیرگروه',
  ASSIGNED: 'مصحح دوم تعیین شد — در حال بازبینی',
  REJECTED: 'ردشده توسط مدیرگروه',
  NO_CHANGE: 'بازبینی شد — بدون تغییر نمره',
  COUNCIL: 'ارجاع به شورای آموزشی',
  RESOLVED: 'مختومه (حکم شورا اعمال شد)',
};

export const COUNCIL_DECISION_LABELS: Record<string, string> = {
  APPLY_CHANGE: 'اعمال نمرهٔ پیشنهادی مصحح دوم',
  KEEP_ORIGINAL: 'تأیید نمرهٔ اولیه — بدون تغییر',
};

type OK<T> = { ok: true; data: T } | { ok: false; error: string };
const fail = (error: string) => ({ ok: false as const, error });

/** گروهِ درس → مدیرگروه (fallback: گروهِ استادِ ارائه) */
async function resolveHeadStaffId(offeringId: number): Promise<number | null> {
  const res = await db.execute(sql`
    select coalesce(
      hd."headStaffId",
      (select d2."headStaffId" from departments d2 where d2.id = st."departmentId")
    ) as "headStaffId"
    from "course_offerings" o
    join "courses" c on c.id = o."courseId"
    left join "departments" hd on hd.id = c."departmentId"
    left join "staff" st on st.id = o."professorId"
    where o.id = ${offeringId}
    limit 1
  `);
  const row = (res.rows as { headStaffId: number | null }[])[0];
  return row?.headStaffId != null ? Number(row.headStaffId) : null;
}

async function offeringProfessorId(offeringId: number): Promise<number | null> {
  const [prof] = await db.select({ professorId: course_offerings.professorId })
    .from(course_offerings).where(eq(course_offerings.id, offeringId)).limit(1);
  return prof?.professorId ?? null;
}

/** اعلان رویداد اعتراض/پاسخ — همیشه درون‌سامانه‌ای (مگر کاربر اعلان‌های آزمون را خاموش کرده)،
 *  و بیرونی طبق کانال‌های فعال؛ شکست اعلان هرگز ثبت اعتراض/پاسخ را باطل نمیکند. */
async function notifyReviewEvent(userId: number, eventCode: string, text: string): Promise<void> {
  try {
    const [pref] = await db.select({ examEvents: user_notification_prefs.examEvents })
      .from(user_notification_prefs).where(eq(user_notification_prefs.userId, userId)).limit(1);
    if (pref && pref.examEvents === 0) return;
    await notifyUserMultichannel({ userId, eventCode, text });
  } catch {
    // fire-and-forget
  }
}

/**
 * ارسال اعتراض به «صندوق پیام» استاد (مرکز پیام) — جدا از اعلان زنگ.
 * استاد در `/professor/messages` پیام مستقیم دانشجو را می‌بیند و می‌تواند
 * همان‌جا پیگیری کند. شکست ارسال پیام هرگز ثبت اعتراض را باطل نمی‌کند.
 */
async function sendObjectionInboxMessage(args: {
  actorUserId: number;
  targetUserId: number;
  universityId: number | null;
  title: string;
  body: string;
}): Promise<void> {
  try {
    if (!args.universityId) return;
    const r = await createMessageCenterMessage({
      actorUserId: args.actorUserId,
      universityId: args.universityId,
      input: {
        title: args.title.slice(0, 200),
        body: args.body.slice(0, 5000),
        audience: 'USER',
        targetUserId: args.targetUserId,
      },
    });
    if (!r.ok) log.warn('objection_inbox_message_failed', { error: r.error });
  } catch (e) {
    log.warn('objection_inbox_message_error', { error: e instanceof Error ? e.message : String(e) });
  }
}

/** نام درس یک ارائه — برای متن کامل اعلان/پیام اعتراض (درس، دانشجو، نشانی سامانه). */
async function courseTitleOfOffering(offeringId: number): Promise<string> {
  if (!offeringId) return '—';
  const [row] = await db.select({ title: courses.title })
    .from(course_offerings).innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(eq(course_offerings.id, offeringId)).limit(1);
  return row?.title ?? '—';
}

/** برچسب دانشجو برای متن اعلان: «نام (شمارهٔ دانشجویی)» */
function studentLabelOf(name: string, studentCode: string | null | undefined): string {
  return studentCode ? `${name} (${studentCode})` : name;
}

/** نشانی کامل صفحهٔ سامانهٔ آموزشی برای درج در اعلان‌ها (خالی اگر تنظیم نشده باشد). */
async function systemUrl(path: string): Promise<string> {
  const base = await getPublicBaseUrl().catch(() => '');
  return base ? `${base}${path}` : '';
}

/** نمرهٔ «نهایی» برای یک ثبت‌نام: یا ردیف نمره FINALIZED است یا ارائه مهر نهایی خورده */
async function enrollmentRowFinalized(enrollmentId: number): Promise<boolean> {
  const [en] = await db.select({ gradeStatus: enrollments.gradeStatus })
    .from(enrollments).where(eq(enrollments.id, enrollmentId)).limit(1);
  return en?.gradeStatus === 'FINALIZED';
}

async function studentOwnsEnrollment(userId: number, enrollmentId: number) {
  const student = await getStudentByUser(userId);
  if (!student) return fail('پروندهٔ دانشجو پیدا نشد.');
  const [en] = await db.select({
    id: enrollments.id,
    studentId: enrollments.studentId,
    offeringId: enrollments.offeringId,
    universityId: enrollments.universityId,
    gradeValue: enrollments.gradeValue,
    gradeStatus: enrollments.gradeStatus,
    status: enrollments.status,
    samaGradeStatusCode: enrollments.samaGradeStatusCode,
    termId: course_offerings.termId,
  }).from(enrollments)
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .where(and(eq(enrollments.id, enrollmentId), eq(enrollments.studentId, student.id)))
    .limit(1);
  if (!en) return fail('این ثبت‌نام مربوط به شما نیست.');
  return { ok: true as const, data: { student, enrollment: en } };
}

/* ─────────────────────────── دانشجو ─────────────────────────── */

/** ① اعتراض به نمرهٔ آزمون آنلاین — فقط پیش از نهایی‌شدن نمرات ارائه */
export async function createObjectionOnline(user: SessionUser, attemptId: number, reason: string): Promise<OK<{ id: number }>> {
  try {
    const reasonCheck = validateObjectionReason(reason);
    if (!reasonCheck.ok) return fail(reasonCheck.error);
    const reasonText = reasonCheck.value;
    const student = await getStudentByUser(user.id);
    if (!student) return fail('پروندهٔ دانشجو پیدا نشد.');
    const [att] = await db.select().from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (!att) return fail('تلاش مربوط به شما پیدا نشد.');
    // دکمهٔ اعتراض پیش از تصحیح استاد فعال نیست؛ در سرور هم قفل میشود تا
    // نمرهٔ خودکارِ تلاش SUBMITTED (پیش از نمره‌گذاری تشریحی) قابل اعتراض نباشد.
    if (!isGradedAttempt(att.status, att.score)) {
      return fail('این تلاش هنوز تصحیح نشده است؛ پس از تصحیح استاد، امکان اعتراض فعال میشود.');
    }

    const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, att.examId)).limit(1);
    if (!exam) return fail('آزمون پیدا نشد.');
    // پیش‌تر شرط «پایان پنجرهٔ آزمون» مانع اعتراض میشد حتی وقتی استاد تصحیح
    // کرده بود؛ اکنون ملاک صرفاً کامل‌شدن تصحیح است (نه پایان پنجرهٔ آزمون).

    const offeringId = await offeringOfEnrollment(att.enrollmentId);
    const finalized = (await isOfferingFinalized(offeringId)) || (await enrollmentRowFinalized(att.enrollmentId));
    if (finalized) return fail('نمرات این درس نهایی شده است؛ از «درخواست بازبینی برگه» استفاده کنید.');

    const dup = await db.select({ id: online_exam_review_requests.id })
      .from(online_exam_review_requests)
      .where(and(eq(online_exam_review_requests.attemptId, attemptId), eq(online_exam_review_requests.kind, 'OBJECTION')))
      .limit(1);
    if (dup.length) return fail('برای این تلاش قبلاً اعتراض ثبت کرده‌اید.');

    const professorId = await offeringProfessorId(offeringId);
    if (professorId == null) return fail('استاد این درس یافت نشد؛ با کارشناس آموزش تماس بگیرید.');
    const [profRow] = await db.select({ userId: staff.userId, universityId: staff.universityId })
      .from(staff).where(eq(staff.id, professorId)).limit(1);

    const id = await db.transaction(async tx => {
      const [row] = await tx.insert(online_exam_review_requests).values({
        source: 'ONLINE',
        kind: 'OBJECTION',
        onlineExamId: exam.id,
        attemptId,
        enrollmentId: att.enrollmentId,
        studentId: student.id,
        universityId: exam.universityId,
        reasonText,
        status: 'OBJECTION_PENDING',
        professorStaffId: professorId,
        oldTotal: String(att.score),
      }).returning({ id: online_exam_review_requests.id });
      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.CREATE,
        entityType: 'online_exam_review_request',
        entityId: row.id,
        details: buildObjectionAuditDetails({
          requestId: row.id,
          universityId: exam.universityId,
          kind: 'OBJECTION',
          source: 'ONLINE',
          status: 'OBJECTION_PENDING',
          oldTotal: att.score,
        }),
      });
      return row.id;
    });
    // رساندن اعتراض به استاد: اعلان درون‌سامانه‌ای (زنگ تعلق به همان استادِ
    // ارائهٔ دانشجو) + کانال‌های فعال + پیام مستقیم در مرکز پیام استاد،
    // بدون آن‌که شکست اعلان/پیام، ثبت اعتراض را باطل کند. متن اعلان کامل است:
    // نام درس، نام/شمارهٔ دانشجو، عنوان آزمون، شمارهٔ پرونده و نشانی سامانه.
    if (profRow?.userId) {
      const [courseTitle, gradingUrl, reviewsUrl] = await Promise.all([
        courseTitleOfOffering(offeringId),
        systemUrl(`/admin/online-exams/${exam.id}/grading`),
        systemUrl('/admin/exam-reviews'),
      ]);
      const studentLabel = studentLabelOf(user.name, student.studentCode);
      const summary = [
        `اعتراض به نمره — درس «${courseTitle}» — آزمون «${exam.title}»`,
        `دانشجو: ${studentLabel}`,
        `شمارهٔ پرونده: #${id}`,
        'برای مشاهدهٔ برگه، تصحیح مجدد آنلاین و ثبت پاسخ به سامانهٔ آموزشی مراجعه کنید:',
        gradingUrl ? `صف تصحیح: ${gradingUrl}` : '',
        reviewsUrl ? `اعتراض و بازبینی: ${reviewsUrl}` : '',
      ].filter(Boolean).join('\n');
      void notifyReviewEvent(profRow.userId, 'EXAM_OBJECTION_RECEIVED', summary);
      void sendObjectionInboxMessage({
        actorUserId: user.id,
        targetUserId: profRow.userId,
        universityId: exam.universityId ?? profRow.universityId ?? user.universityId ?? null,
        title: `اعتراض به نمره — درس «${courseTitle}» — ${studentLabel}`,
        body: [
          summary,
          '',
          'متن اعتراض:',
          reasonText,
        ].join('\n'),
      });
    }
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'ثبت اعتراض ناموفق بود.');
  }
}

/** ① اعتراض به نمرهٔ امتحان آفلاین — فقط پیش از نهایی‌شدن نمرات ارائه */
export async function createObjectionOffline(user: SessionUser, enrollmentId: number, reason: string): Promise<OK<{ id: number }>> {
  try {
    const reasonCheck = validateObjectionReason(reason);
    if (!reasonCheck.ok) return fail(reasonCheck.error);
    const reasonText = reasonCheck.value;
    const owned = await studentOwnsEnrollment(user.id, enrollmentId);
    if (!owned.ok) return owned;
    const { student, enrollment } = owned.data;
    if (enrollment.gradeValue == null) return fail('نمرهٔ این درس هنوز ثبت نشده است.');

    const finalized = (await isOfferingFinalized(enrollment.offeringId)) || enrollment.gradeStatus === 'FINALIZED';
    if (finalized) return fail('نمرات این درس نهایی شده است؛ از «درخواست بازبینی برگه» استفاده کنید.');

    const dup = await db.select({ id: online_exam_review_requests.id })
      .from(online_exam_review_requests)
      .where(and(
        eq(online_exam_review_requests.enrollmentId, enrollmentId),
        eq(online_exam_review_requests.source, 'OFFLINE'),
        eq(online_exam_review_requests.kind, 'OBJECTION'),
      ))
      .limit(1);
    if (dup.length) return fail('برای این درس قبلاً اعتراض ثبت کرده‌اید.');

    const professorId = await offeringProfessorId(enrollment.offeringId);
    if (professorId == null) return fail('استاد این درس یافت نشد؛ با کارشناس آموزش تماس بگیرید.');
    const [profRow] = await db.select({ userId: staff.userId, universityId: staff.universityId })
      .from(staff).where(eq(staff.id, professorId)).limit(1);

    const id = await db.transaction(async tx => {
      const [row] = await tx.insert(online_exam_review_requests).values({
        source: 'OFFLINE',
        kind: 'OBJECTION',
        enrollmentId,
        studentId: student.id,
        universityId: enrollment.universityId,
        reasonText,
        status: 'OBJECTION_PENDING',
        professorStaffId: professorId,
        oldTotal: String(enrollment.gradeValue),
      }).returning({ id: online_exam_review_requests.id });
      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.CREATE,
        entityType: 'online_exam_review_request',
        entityId: row.id,
        details: buildObjectionAuditDetails({
          requestId: row.id,
          universityId: enrollment.universityId,
          kind: 'OBJECTION',
          source: 'OFFLINE',
          status: 'OBJECTION_PENDING',
          oldTotal: enrollment.gradeValue,
        }),
      });
      return row.id;
    });
    if (profRow?.userId) {
      const [courseTitle, reviewsUrl] = await Promise.all([
        courseTitleOfOffering(enrollment.offeringId),
        systemUrl('/admin/exam-reviews'),
      ]);
      const studentLabel = studentLabelOf(user.name, student.studentCode);
      const summary = [
        `اعتراض به نمره — درس «${courseTitle}»`,
        `دانشجو: ${studentLabel}`,
        `شمارهٔ پرونده: #${id}`,
        'برای ثبت پاسخ به سامانهٔ آموزشی مراجعه کنید:',
        reviewsUrl ? `اعتراض و بازبینی: ${reviewsUrl}` : '',
      ].filter(Boolean).join('\n');
      void notifyReviewEvent(profRow.userId, 'EXAM_OBJECTION_RECEIVED', summary);
      void sendObjectionInboxMessage({
        actorUserId: user.id,
        targetUserId: profRow.userId,
        universityId: enrollment.universityId ?? profRow.universityId ?? user.universityId ?? null,
        title: `اعتراض به نمره — درس «${courseTitle}» — ${studentLabel}`,
        body: [
          summary,
          '',
          'متن اعتراض:',
          reasonText,
        ].join('\n'),
      });
    }
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'ثبت اعتراض ناموفق بود.');
  }
}

/** ② درخواست بازبینی آزمون آنلاین — فقط پس از نهایی‌شدن نمرات ارائه */
export async function createReviewOnline(user: SessionUser, attemptId: number, reason: string): Promise<OK<{ id: number }>> {
  try {
    const reasonCheck = validateObjectionReason(reason);
    if (!reasonCheck.ok) return fail(reasonCheck.error);
    const reasonText = reasonCheck.value;
    const student = await getStudentByUser(user.id);
    if (!student) return fail('پروندهٔ دانشجو پیدا نشد.');
    const [att] = await db.select().from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (!att) return fail('تلاش مربوط به شما پیدا نشد.');
    if (!isGradedAttempt(att.status, att.score)) {
      return fail('این تلاش هنوز تصحیح نشده است؛ پس از تصحیح استاد، امکان درخواست بازبینی فعال میشود.');
    }

    const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, att.examId)).limit(1);
    if (!exam) return fail('آزمون پیدا نشد.');

    const offeringId = await offeringOfEnrollment(att.enrollmentId);
    const finalized = (await isOfferingFinalized(offeringId)) || (await enrollmentRowFinalized(att.enrollmentId));
    if (!finalized) return fail('«درخواست بازبینی برگه» پس از نهایی‌شدن نمرات فعال میشود؛ فعلاً از «اعتراض به نمره» استفاده کنید.');

    const dup = await db.select({ id: online_exam_review_requests.id })
      .from(online_exam_review_requests)
      .where(and(eq(online_exam_review_requests.attemptId, attemptId), eq(online_exam_review_requests.kind, 'REVIEW')))
      .limit(1);
    if (dup.length) return fail('برای این تلاش قبلاً درخواست بازبینی ثبت شده است.');

    const headStaffId = await resolveHeadStaffId(offeringId);
    const id = await db.transaction(async tx => {
      const [row] = await tx.insert(online_exam_review_requests).values({
        source: 'ONLINE',
        kind: 'REVIEW',
        onlineExamId: exam.id,
        attemptId,
        enrollmentId: att.enrollmentId,
        studentId: student.id,
        universityId: exam.universityId,
        reasonText,
        status: 'PENDING_HEAD',
        headStaffId,
        oldTotal: String(att.score),
      }).returning({ id: online_exam_review_requests.id });
      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.CREATE,
        entityType: 'online_exam_review_request',
        entityId: row.id,
        details: buildObjectionAuditDetails({
          requestId: row.id,
          universityId: exam.universityId,
          kind: 'REVIEW',
          source: 'ONLINE',
          status: 'PENDING_HEAD',
          oldTotal: att.score,
        }),
      });
      return row.id;
    });
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'ثبت درخواست بازبینی ناموفق بود.');
  }
}

/** ② درخواست بازبینی امتحان آفلاین — فقط پس از نهایی‌شدن نمرات ارائه */
export async function createReviewOffline(user: SessionUser, enrollmentId: number, reason: string): Promise<OK<{ id: number }>> {
  try {
    const reasonCheck = validateObjectionReason(reason);
    if (!reasonCheck.ok) return fail(reasonCheck.error);
    const reasonText = reasonCheck.value;
    const owned = await studentOwnsEnrollment(user.id, enrollmentId);
    if (!owned.ok) return owned;
    const { student, enrollment } = owned.data;
    if (enrollment.gradeValue == null) return fail('نمرهٔ این درس هنوز ثبت نشده است.');

    const finalized = (await isOfferingFinalized(enrollment.offeringId)) || enrollment.gradeStatus === 'FINALIZED';
    if (!finalized) return fail('«درخواست بازبینی برگه» پس از نهایی‌شدن نمرات فعال میشود؛ فعلاً از «اعتراض به نمره» استفاده کنید.');

    // 📎 درس معادل‌سازی/انتقالی (میهمانی): برگه در دانشگاه میزبان نگهداری میشود
    //    و بازبینی آن با همان دانشگاه است، نه با ما.
    const EQUIV_SAMA_CODES = new Set(['3', '16', '17', '32']);
    if (enrollment.status === 'EQUIV_PASSED' || EQUIV_SAMA_CODES.has(String(enrollment.samaGradeStatusCode ?? ''))) {
      return fail('این نمره به‌صورت معادل‌سازی/انتقالی (میهمانی) ثبت شده و برگهٔ آن در دانشگاه میزبان است؛ بازبینی با همان دانشگاه انجام می‌شود.');
    }

    // ⏳ مهلت نگهداری برگه (آیین‌نامه: یک نیمسال) + پنجرهٔ خاصِ بازشدهٔ آموزش
    const win = await isSheetReviewWindowOpen(student.id, enrollment.termId);
    if (!win.ok) return fail(win.reason ?? 'مهلت بازبینی برگهٔ این نیمسال گذشته است.');

    const dup = await db.select({ id: online_exam_review_requests.id })
      .from(online_exam_review_requests)
      .where(and(
        eq(online_exam_review_requests.enrollmentId, enrollmentId),
        eq(online_exam_review_requests.source, 'OFFLINE'),
        eq(online_exam_review_requests.kind, 'REVIEW'),
      ))
      .limit(1);
    if (dup.length) return fail('برای این درس قبلاً «درخواست بازبینی برگه» ثبت شده است.');

    const headStaffId = await resolveHeadStaffId(enrollment.offeringId);
    const id = await db.transaction(async tx => {
      const [row] = await tx.insert(online_exam_review_requests).values({
        source: 'OFFLINE',
        kind: 'REVIEW',
        enrollmentId,
        studentId: student.id,
        universityId: enrollment.universityId,
        reasonText,
        status: 'PENDING_HEAD',
        headStaffId,
        oldTotal: String(enrollment.gradeValue),
      }).returning({ id: online_exam_review_requests.id });
      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.CREATE,
        entityType: 'online_exam_review_request',
        entityId: row.id,
        details: buildObjectionAuditDetails({
          requestId: row.id,
          universityId: enrollment.universityId,
          kind: 'REVIEW',
          source: 'OFFLINE',
          status: 'PENDING_HEAD',
          oldTotal: enrollment.gradeValue,
        }),
      });
      return row.id;
    });
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'ثبت درخواست بازبینی ناموفق بود.');
  }
}

/* ─────────────────────────── استاد (پاسخ به اعتراض) ─────────────────────────── */

export async function answerObjection(user: SessionUser, requestId: number, reply: string): Promise<OK<{ id: number }>> {
  try {
    const replyCheck = validateProfessorReply(reply);
    if (!replyCheck.ok) return fail(replyCheck.error);
    const replyText = replyCheck.value;
    const st = await getStaffByUser(user.id);
    if (!st) return fail('پروندهٔ شما استاد نیست.');
    const res = await db.transaction(async tx => {
      const [req] = await tx.select().from(online_exam_review_requests)
        .where(eq(online_exam_review_requests.id, requestId))
        .limit(1);
      if (!req) return fail('اعتراض مربوط به شما پیدا نشد.');
      const auth = canAnswerObjectionRule({
        kind: req.kind,
        status: req.status,
        professorStaffId: req.professorStaffId,
        actorStaffId: st.id,
      });
      if (!auth.ok) return fail(auth.error ?? 'اعتراض مربوط به شما پیدا نشد.');
      if (!isUniversityCompatible(user.universityId, req.universityId)) {
        return fail('اعتراض مربوط به شما پیدا نشد.');
      }
      const now = new Date();
      const updated = await tx.update(online_exam_review_requests).set({
        professorReply: replyText,
        professorReplyAt: now,
        status: 'OBJECTION_ANSWERED',
        resolvedAt: now,
        updatedAt: now,
      }).where(and(
        eq(online_exam_review_requests.id, requestId),
        eq(online_exam_review_requests.kind, 'OBJECTION'),
        eq(online_exam_review_requests.professorStaffId, st.id),
        eq(online_exam_review_requests.status, 'OBJECTION_PENDING'),
      )).returning({ id: online_exam_review_requests.id });
      if (updated.length === 0) return fail('این اعتراض قبلاً پاسخ داده شده است.');
      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.ANSWER,
        entityType: 'online_exam_review_request',
        entityId: requestId,
        details: buildObjectionAuditDetails({
          requestId,
          universityId: req.universityId,
          kind: req.kind,
          source: req.source,
          status: 'OBJECTION_ANSWERED',
          previousStatus: req.status,
          oldTotal: req.oldTotal,
          hasReply: true,
        }),
      });
      return {
        ok: true as const,
        data: {
          id: requestId, studentId: req.studentId, universityId: req.universityId,
          source: req.source, onlineExamId: req.onlineExamId, enrollmentId: req.enrollmentId,
        },
      };
    });
    if (res.ok) {
      const [stuRow] = await db.select({
        userId: students.userId, studentCode: students.studentCode,
        name: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))`,
      }).from(students).innerJoin(users, eq(users.id, students.userId))
        .where(eq(students.id, res.data.studentId)).limit(1);
      if (stuRow?.userId) {
        const [enr] = await db.select({ offeringId: enrollments.offeringId })
          .from(enrollments).where(eq(enrollments.id, res.data.enrollmentId)).limit(1);
        const [courseTitle, examRow, pageUrl] = await Promise.all([
          courseTitleOfOffering(enr?.offeringId ?? 0),
          res.data.onlineExamId
            ? db.select({ title: online_exam_defs.title }).from(online_exam_defs)
                .where(eq(online_exam_defs.id, res.data.onlineExamId)).limit(1).then(r => r[0] ?? null)
            : Promise.resolve(null),
          systemUrl(res.data.source === 'ONLINE' ? '/student/online-exams' : '/student/transcript'),
        ]);
        const studentLabel = studentLabelOf(stuRow.name ?? user.name, stuRow.studentCode);
        const summary = [
          `پاسخ استاد به اعتراض به نمره — درس «${courseTitle}»${examRow ? ` — آزمون «${examRow.title}»` : ''}`,
          `دانشجو: ${studentLabel}`,
          `شمارهٔ پرونده: #${requestId}`,
          'برای مشاهدهٔ پاسخ به سامانهٔ آموزشی مراجعه کنید:',
          pageUrl,
        ].filter(Boolean).join('\n');
        void notifyReviewEvent(stuRow.userId, 'EXAM_OBJECTION_ANSWERED', summary);
        void sendObjectionInboxMessage({
          actorUserId: user.id,
          targetUserId: stuRow.userId,
          universityId: res.data.universityId ?? user.universityId ?? null,
          title: `پاسخ استاد به اعتراض به نمره — درس «${courseTitle}» — ${studentLabel}`,
          body: [
            summary,
            '',
            'متن پاسخ استاد:',
            replyText,
          ].join('\n'),
        });
      }
    }
    return res.ok ? { ok: true as const, data: { id: res.data.id } } : res;
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'ثبت پاسخ ناموفق بود.');
  }
}

/* ─────────────────────────── مدیرگروه ─────────────────────────── */

/**
 * تعیین مصحح دوم توسط مدیرگروه (یا ادمین).
 * مدیرگروه میتواند خودش مصحح دوم باشد؛ تنها قید: مصحح دوم نباید همان
 * استادِ اولیه باشد. ساعت حق‌التدریسِ اصلاح از تنظیم اسنپ‌شات میشود
 * (0 = غیرفعال).
 */
export async function assignSecondGrader(user: SessionUser, requestId: number, targetStaffId: number): Promise<OK<{ id: number }>> {
  try {
    const [req] = await db.select().from(online_exam_review_requests)
      .where(and(eq(online_exam_review_requests.id, requestId), eq(online_exam_review_requests.kind, 'REVIEW')))
      .limit(1);
    if (!req) return fail('درخواست بازبینی پیدا نشد.');
    const privileged = user.roles.some(r => PRIVILEGED.includes(r));
    const st = privileged ? null : await getStaffByUser(user.id);
    const rule = canManageReviewRule({
      status: req.status,
      headStaffId: req.headStaffId,
      actorStaffId: st?.id ?? null,
      privileged,
      actorUniversityId: user.universityId,
      requestUniversityId: req.universityId,
      allowedStatuses: ['PENDING_HEAD'],
    });
    if (!rule.ok) {
      if (rule.code === 'STATUS') return fail('این درخواست در مرحلهٔ تعیین مصحح نیست.');
      if (rule.code === 'UNIVERSITY') return fail(rule.error ?? 'این پرونده متعلق به دانشگاه دیگری است.');
      return fail('فقط مدیرگروه یا ادمین میتواند مصحح دوم تعیین کند.');
    }
    const [target] = await db.select({
      id: staff.id,
      universityId: staff.universityId,
    }).from(staff).where(eq(staff.id, targetStaffId)).limit(1);
    if (!target) return fail('استاد موردنظر پیدا نشد.');
    if (!isUniversityCompatible(req.universityId, target.universityId)) {
      return fail('استاد موردنظر متعلق به دانشگاه دیگری است.');
    }
    if (targetStaffId === req.professorStaffId) return fail('مصحح دوم نمیتواند همان استادِ اولیه باشد.');

    const hours = Number(await getSetting('EXAM_REVIEW_GRADER_PAY_HOURS'));
    const payHours = Number.isFinite(hours) && hours > 0 ? String(hours) : null;

    const now = new Date();
    return await db.transaction(async tx => {
      const updated = await tx.update(online_exam_review_requests).set({
        assignedStaffId: targetStaffId,
        assignedAt: now,
        graderPayHours: payHours,
        status: 'ASSIGNED',
        updatedAt: now,
      }).where(and(
        eq(online_exam_review_requests.id, requestId),
        eq(online_exam_review_requests.kind, 'REVIEW'),
        eq(online_exam_review_requests.status, 'PENDING_HEAD'),
      )).returning({ id: online_exam_review_requests.id });
      if (updated.length === 0) return fail('این درخواست در مرحلهٔ تعیین مصحح نیست.');
      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.ASSIGN_GRADER,
        entityType: 'online_exam_review_request',
        entityId: requestId,
        details: buildObjectionAuditDetails({
          requestId,
          universityId: req.universityId,
          kind: req.kind,
          source: req.source,
          status: 'ASSIGNED',
          previousStatus: req.status,
          oldTotal: req.oldTotal,
          decision: 'ASSIGN_GRADER',
          graderPayHours: payHours,
        }),
      });
      return { ok: true as const, data: { id: requestId } };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'تخصیص مصحح دوم ناموفق بود.');
  }
}

export async function rejectReview(user: SessionUser, requestId: number, note: string): Promise<OK<{ id: number }>> {
  try {
    const noteCheck = validateDecisionNote(note, 'دلیل رد درخواست');
    if (!noteCheck.ok) return fail(noteCheck.error);
    const cleanNote = noteCheck.value;
    const [req] = await db.select().from(online_exam_review_requests)
      .where(and(eq(online_exam_review_requests.id, requestId), eq(online_exam_review_requests.kind, 'REVIEW')))
      .limit(1);
    if (!req) return fail('درخواست بازبینی پیدا نشد.');
    const privileged = user.roles.some(r => PRIVILEGED.includes(r));
    const st = privileged ? null : await getStaffByUser(user.id);
    const rule = canManageReviewRule({
      status: req.status,
      headStaffId: req.headStaffId,
      actorStaffId: st?.id ?? null,
      privileged,
      actorUniversityId: user.universityId,
      requestUniversityId: req.universityId,
      allowedStatuses: ['PENDING_HEAD', 'ASSIGNED'],
    });
    if (!rule.ok) {
      if (rule.code === 'STATUS') return fail('این درخواست قابل رد نیست.');
      if (rule.code === 'UNIVERSITY') return fail(rule.error ?? 'این پرونده متعلق به دانشگاه دیگری است.');
      return fail('فقط مدیرگروه یا ادمین میتواند درخواست را رد کند.');
    }
    const now = new Date();
    return await db.transaction(async tx => {
      const updated = await tx.update(online_exam_review_requests).set({
        status: 'REJECTED',
        councilNote: cleanNote,
        resolvedAt: now,
        updatedAt: now,
      }).where(and(
        eq(online_exam_review_requests.id, requestId),
        eq(online_exam_review_requests.kind, 'REVIEW'),
        inArray(online_exam_review_requests.status, ['PENDING_HEAD', 'ASSIGNED']),
      )).returning({ id: online_exam_review_requests.id });
      if (updated.length === 0) return fail('این درخواست قابل رد نیست.');
      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.REJECT,
        entityType: 'online_exam_review_request',
        entityId: requestId,
        details: buildObjectionAuditDetails({
          requestId,
          universityId: req.universityId,
          kind: req.kind,
          source: req.source,
          status: 'REJECTED',
          previousStatus: req.status,
          oldTotal: req.oldTotal,
          decision: 'REJECT',
        }),
      });
      return { ok: true as const, data: { id: requestId } };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'رد درخواست ناموفق بود.');
  }
}

/* ─────────────────────────── مصحح دوم / نمای پرونده ─────────────────────────── */

export interface ReviewAttemptQuestion {
  aqId: number;
  order: number;
  type: string;
  stem: string;
  maxScore: number;
  autoScore: number | null;
  manualScore: number | null;
  finalScore: number | null;
  studentText: string | null;
  selected: string | null;
}

export interface ReviewCaseView {
  request: {
    id: number; source: string; kind: string; status: string; reasonText: string;
    oldTotal: number | null; proposedTotal: number | null; regradeNote: string | null;
    professorReply: string | null; councilNote: string | null;
    councilDecision: string | null; graderPayHours: number | null; createdAt: string;
    assignedStaffId: number | null; headStaffId: number | null; professorStaffId: number | null;
  };
  exam: { title: string; course: string; groupNumber: number; onlineExamId: number | null };
  student: { name: string; code: string };
  /** فقط ONLINE — برای OFFLINE برگه فیزیکی است */
  attempt: { id: number; submittedAt: string | null; score: number | null; maxScore: number | null; percentage: number | null } | null;
  questions: ReviewAttemptQuestion[];
  /** سایر اجزای نمرهٔ همان ثبت‌نام — برای سنجش نسبی مدیرگروه */
  components: {
    midtermScore: number | null; finalExamScore: number | null; homeworkScore: number | null;
    participationScore: number | null; theoryProfScore: number | null;
    gradeValue: number | null; gradeStatus: string | null;
  } | null;
}

/** نمای پرونده: مصحح دوم / مدیرگروه / ادمین / استادِ صاحب درس */
export async function loadReviewCase(user: SessionUser, requestId: number): Promise<OK<ReviewCaseView>> {
  try {
    const [req] = await db.select().from(online_exam_review_requests)
      .where(eq(online_exam_review_requests.id, requestId)).limit(1);
    if (!req) return fail('پرونده پیدا نشد.');
    if (!isUniversityCompatible(user.universityId, req.universityId)) {
      return fail('دسترسی به این پرونده ندارید.');
    }

    const privileged = user.roles.some(r => PRIVILEGED.includes(r));
    let allowed = privileged;
    if (!allowed) {
      const st = await getStaffByUser(user.id);
      if (st) {
        allowed = st.id === req.assignedStaffId || st.id === req.headStaffId || st.id === req.professorStaffId;
      }
    }
    if (!allowed) return fail('دسترسی به این پرونده ندارید.');

    const [en] = await db.select({
      offeringId: enrollments.offeringId,
      midtermScore: enrollments.midtermScore,
      finalExamScore: enrollments.finalExamScore,
      homeworkScore: enrollments.homeworkScore,
      participationScore: enrollments.participationScore,
      theoryProfScore: enrollments.theoryProfScore,
      gradeValue: enrollments.gradeValue,
      gradeStatus: enrollments.gradeStatus,
    }).from(enrollments).where(eq(enrollments.id, req.enrollmentId)).limit(1);

    const [offInfo] = await db.select({
      course: courses.title, groupNumber: course_offerings.groupNumber,
    }).from(course_offerings).innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(course_offerings.id, en?.offeringId ?? 0)).limit(1);

    const [stu] = await db.select({
      name: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))`,
      code: students.studentCode,
    }).from(students).innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.id, req.studentId)).limit(1);

    let examTitle = 'امتحان آفلاین (کاغذی)';
    let onlineExamId: number | null = null;
    let attempt: ReviewCaseView['attempt'] = null;
    let questions: ReviewAttemptQuestion[] = [];

    if (req.source === 'ONLINE' && req.attemptId != null) {
      const [exam] = req.onlineExamId != null
        ? await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, req.onlineExamId)).limit(1)
        : [null];
      if (exam) { examTitle = exam.title; onlineExamId = exam.id; }
      const [att] = await db.select().from(online_exam_attempts).where(eq(online_exam_attempts.id, req.attemptId)).limit(1);
      if (att) {
        attempt = {
          id: att.id,
          submittedAt: att.submittedAt?.toISOString() ?? null,
          score: att.score == null ? null : Number(att.score),
          maxScore: att.maxScore == null ? null : Number(att.maxScore),
          percentage: att.percentage == null ? null : Number(att.percentage),
        };
        const aqs = await db.select().from(online_exam_attempt_questions)
          .where(eq(online_exam_attempt_questions.attemptId, req.attemptId))
          .orderBy(online_exam_attempt_questions.order);
        const snapOf = (aq: typeof aqs[number]) => (aq.snapshotJson ?? {}) as {
          stem?: string; type?: string; maxScore?: number; studentText?: string | null; selected?: string | null;
        };
        questions = aqs.map(aq => {
          const snap = snapOf(aq);
          return {
            aqId: aq.id,
            order: aq.order,
            type: String(snap.type ?? '—'),
            stem: String(snap.stem ?? '—'),
            maxScore: Number(snap.maxScore ?? aq.score ?? 0),
            autoScore: aq.autoScore == null ? null : Number(aq.autoScore),
            manualScore: aq.manualScore == null ? null : Number(aq.manualScore),
            finalScore: aq.finalScore == null ? null : Number(aq.finalScore),
            studentText: (snap.studentText as string | null) ?? null,
            selected: (snap.selected as string | null) ?? null,
          };
        });
      }
    } else {
      // آفلاین: عنوان از ارائه
      const [termTitle] = await db.execute(sql`
        select t.title from course_offerings o
        join academic_terms t on t.id = o."termId"
        where o.id = ${en?.offeringId ?? 0} limit 1
      `).then(r => (r.rows as { title: string }[]));
      examTitle = `${offInfo?.course ?? 'درس'} — امتحان کاغذی`;
      void termTitle;
    }

    return {
      ok: true,
      data: {
        request: {
          id: req.id, source: req.source, kind: req.kind, status: req.status, reasonText: req.reasonText,
          oldTotal: req.oldTotal == null ? null : Number(req.oldTotal),
          proposedTotal: req.proposedTotal == null ? null : Number(req.proposedTotal),
          regradeNote: req.regradeNote,
          professorReply: req.professorReply,
          councilNote: req.councilNote,
          councilDecision: req.councilDecision,
          graderPayHours: req.graderPayHours == null ? null : Number(req.graderPayHours),
          createdAt: req.createdAt.toISOString(),
          assignedStaffId: req.assignedStaffId,
          headStaffId: req.headStaffId,
          professorStaffId: req.professorStaffId,
        },
        exam: {
          title: examTitle, course: offInfo?.course ?? '—',
          groupNumber: offInfo?.groupNumber ?? 0, onlineExamId,
        },
        student: { name: stu?.name ?? '—', code: stu?.code ?? '—' },
        attempt,
        questions,
        components: en ? {
          midtermScore: en.midtermScore == null ? null : Number(en.midtermScore),
          finalExamScore: en.finalExamScore == null ? null : Number(en.finalExamScore),
          homeworkScore: en.homeworkScore == null ? null : Number(en.homeworkScore),
          participationScore: en.participationScore == null ? null : Number(en.participationScore),
          theoryProfScore: en.theoryProfScore == null ? null : Number(en.theoryProfScore),
          gradeValue: en.gradeValue == null ? null : Number(en.gradeValue),
          gradeStatus: en.gradeStatus,
        } : null,
      },
    };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خواندن پرونده ناموفق بود.');
  }
}

/** ثبت نمرهٔ پیشنهادی مصحح دوم — نمرهٔ اصلی تغییر نمیکند؛ فقط پیشنهاد ثبت میشود. */
export async function submitRegradeProposal(user: SessionUser, requestId: number, proposedTotal: number, note: string): Promise<OK<{ status: string }>> {
  try {
    const noteCheck = validateDecisionNote(note, 'توضیح بازبینی مصحح دوم');
    if (!noteCheck.ok) return fail(noteCheck.error);
    const cleanNote = noteCheck.value;
    const st = await getStaffByUser(user.id);
    if (!st) return fail('پروندهٔ شما استاد نیست.');
    const [req] = await db.select().from(online_exam_review_requests)
      .where(and(
        eq(online_exam_review_requests.id, requestId),
        eq(online_exam_review_requests.kind, 'REVIEW'),
        eq(online_exam_review_requests.assignedStaffId, st.id),
      ))
      .limit(1);
    if (!req) return fail('پروندهٔ بازبینیِ تخصیصیافته به شما پیدا نشد.');
    if (!isUniversityCompatible(user.universityId, req.universityId)) {
      return fail('دسترسی به این پرونده ندارید.');
    }
    const rule = canSubmitRegradeRule({
      status: req.status,
      assignedStaffId: req.assignedStaffId,
      actorStaffId: st.id,
    });
    if (!rule.ok) return fail(rule.error ?? 'این پرونده در مرحلهٔ بازبینی مصحح دوم نیست.');
    // سقف نمره: برگهٔ کاغذی/درس ۲۰ نمره‌ای است؛ آزمون آنلاین از بارم تلاش
    let maxAllowed = 100;
    if (req.source === 'OFFLINE') {
      maxAllowed = 20;
    } else if (req.attemptId != null) {
      const [att] = await db.select({ maxScore: online_exam_attempts.maxScore })
        .from(online_exam_attempts).where(eq(online_exam_attempts.id, req.attemptId)).limit(1);
      if (att?.maxScore != null) maxAllowed = Number(att.maxScore);
    }
    const gradeCheck = validateProposedGrade(proposedTotal, maxAllowed);
    if (!gradeCheck.ok) return fail(gradeCheck.error);
    const proposed = gradeCheck.value;
    const old = req.oldTotal == null ? null : Number(req.oldTotal);
    const changed = old == null || Math.abs(proposed - old) > 0.001;
    const status = changed ? 'COUNCIL' : 'NO_CHANGE';
    const now = new Date();
    return await db.transaction(async tx => {
      const updated = await tx.update(online_exam_review_requests).set({
        proposedTotal: String(proposed),
        regradeNote: cleanNote,
        regradedAt: now,
        status,
        resolvedAt: changed ? null : now,
        updatedAt: now,
      }).where(and(
        eq(online_exam_review_requests.id, requestId),
        eq(online_exam_review_requests.kind, 'REVIEW'),
        eq(online_exam_review_requests.assignedStaffId, st.id),
        eq(online_exam_review_requests.status, 'ASSIGNED'),
      )).returning({ id: online_exam_review_requests.id });
      if (updated.length === 0) {
        return fail('این پرونده در مرحلهٔ بازبینی مصحح دوم نیست.');
      }
      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.REGRADE,
        entityType: 'online_exam_review_request',
        entityId: requestId,
        details: buildObjectionAuditDetails({
          requestId,
          universityId: req.universityId,
          kind: req.kind,
          source: req.source,
          status,
          previousStatus: req.status,
          oldTotal: req.oldTotal,
          proposedTotal: proposed,
          decision: changed ? 'PROPOSE_CHANGE' : 'NO_CHANGE',
        }),
      });
      return { ok: true as const, data: { status } };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'ثبت پیشنهاد ناموفق بود.');
  }
}

/* ─────────────────────────── شورای آموزشی (ادمین) ─────────────────────────── */

/**
 * حکم شورا: ONLINE → اعمال نمرهٔ پیشنهادی روی تلاش؛ OFFLINE → ثبت حکم
 * (اعمال نمرهٔ سطح ارائه از مسیر موجود «بازگشایی نمرهٔ نهایی‌شده» با ارجاع
 * به همین حکم انجام میشود — قفل نمرهٔ نهایی دور زده نمیشود).
 */
export async function decideCouncil(user: SessionUser, requestId: number, decision: 'APPLY_CHANGE' | 'KEEP_ORIGINAL', note: string): Promise<OK<{ id: number }>> {
  try {
    if (!user.roles.some(r => PRIVILEGED.includes(r))) return fail('ثبت حکم شورا فقط برای ادمین/کارشناس مجاز است.');
    if (decision !== 'APPLY_CHANGE' && decision !== 'KEEP_ORIGINAL') return fail('حکم شورا نامعتبر است.');
    const noteCheck = validateDecisionNote(note, 'توضیح حکم شورا');
    if (!noteCheck.ok) return fail(noteCheck.error);
    const cleanNote = noteCheck.value;
    const [req] = await db.select().from(online_exam_review_requests)
      .where(and(eq(online_exam_review_requests.id, requestId), eq(online_exam_review_requests.kind, 'REVIEW')))
      .limit(1);
    if (!req) return fail('پرونده پیدا نشد.');
    if (!isUniversityCompatible(user.universityId, req.universityId)) {
      return fail('دسترسی به این پرونده ندارید.');
    }
    if (req.status !== 'COUNCIL') return fail('این پرونده در مرحلهٔ شورا نیست.');
    if (req.proposedTotal == null) return fail('نمرهٔ پیشنهادی ثبت نشده است.');

    const now = new Date();
    const txResult = await db.transaction(async tx => {
      // اعتبارسنجی و آماده‌سازی پیش از هر نوشتن: اگر خطایی رخ دهد تراکنش بدون
      // تغییر commit می‌شود (return از callback تراکنش را rollback نمی‌کند).
      let offlineApply: { oldGrade: string | null; offeringId: number; newGrade: number } | null = null;
      let onlineApply: {
        oldScore: string | null; percentage: string | null;
        enrollmentId: number | null; offeringId: number | null; newScore: number;
      } | null = null;

      if (req.source === 'OFFLINE' && decision === 'APPLY_CHANGE') {
        // اعمال نمرهٔ پیشنهادی روی ردیف ثبت‌نام (حتی اگر کمتر از نمرهٔ فعلی باشد)
        const [en] = await tx.select({
          id: enrollments.id, offeringId: enrollments.offeringId, gradeValue: enrollments.gradeValue,
        }).from(enrollments).where(eq(enrollments.id, req.enrollmentId)).limit(1);
        if (!en) return fail('ثبت‌نام پیدا نشد.');
        const newGrade = Number(req.proposedTotal);
        if (!Number.isFinite(newGrade) || newGrade < 0 || newGrade > 20) return fail('نمرهٔ پیشنهادی خارج از بازهٔ ۰ تا ۲۰ است.');
        offlineApply = {
          oldGrade: en.gradeValue == null ? null : String(en.gradeValue),
          offeringId: en.offeringId,
          newGrade,
        };
      }

      if (req.source === 'ONLINE' && req.attemptId != null && decision === 'APPLY_CHANGE') {
        const [att] = await tx.select().from(online_exam_attempts).where(eq(online_exam_attempts.id, req.attemptId)).limit(1);
        if (!att) return fail('تلاش پیدا نشد.');
        const max = att.maxScore == null ? null : Number(att.maxScore);
        const newScore = Number(req.proposedTotal);
        if (max != null && (newScore < 0 || newScore > max)) return fail('نمرهٔ پیشنهادی خارج از بازهٔ بارم است.');
        const percentage = max && max > 0 ? (newScore / max) * 100 : null;
        let offeringId: number | null = null;
        if (att.enrollmentId != null) {
          const [en] = await tx.select({ offeringId: enrollments.offeringId })
            .from(enrollments).where(eq(enrollments.id, att.enrollmentId)).limit(1);
          offeringId = en?.offeringId ?? 0;
        }
        onlineApply = {
          oldScore: att.score == null ? null : String(att.score),
          percentage: percentage == null ? null : String(percentage),
          enrollmentId: att.enrollmentId,
          offeringId,
          newScore,
        };
      }

      const claimed = await tx.update(online_exam_review_requests).set({
        councilDecision: decision,
        councilNote: cleanNote,
        councilDecidedAt: now,
        status: 'RESOLVED',
        resolvedAt: now,
        updatedAt: now,
      }).where(and(
        eq(online_exam_review_requests.id, requestId),
        eq(online_exam_review_requests.kind, 'REVIEW'),
        eq(online_exam_review_requests.status, 'COUNCIL'),
      )).returning({ id: online_exam_review_requests.id });
      if (claimed.length === 0) return fail('این پرونده در مرحلهٔ شورا نیست.');

      let gradeLog: Parameters<typeof logGradeChange>[0] | null = null;
      let gradeChanged = false;

      if (offlineApply) {
        await tx.update(enrollments)
          .set({ gradeValue: String(offlineApply.newGrade) })
          .where(eq(enrollments.id, req.enrollmentId));
        gradeChanged = true;
        gradeLog = {
          enrollmentId: req.enrollmentId,
          studentId: req.studentId,
          offeringId: offlineApply.offeringId,
          action: 'APPEAL',
          oldGradeValue: offlineApply.oldGrade,
          newGradeValue: String(offlineApply.newGrade),
          reason: `حکم شورای آموزشی — بازبینی برگه #${requestId}: ${cleanNote}`,
          actorUserId: user.id,
        };
      }

      if (onlineApply && req.attemptId != null) {
        await tx.update(online_exam_attempts).set({
          score: String(onlineApply.newScore),
          percentage: onlineApply.percentage,
        }).where(eq(online_exam_attempts.id, req.attemptId));
        gradeChanged = true;
        if (onlineApply.enrollmentId != null) {
          gradeLog = {
            enrollmentId: onlineApply.enrollmentId,
            studentId: req.studentId,
            offeringId: onlineApply.offeringId ?? 0,
            action: 'APPEAL',
            oldGradeValue: onlineApply.oldScore,
            newGradeValue: String(onlineApply.newScore),
            reason: `حکم شورای آموزشی — بازبینی آزمون آنلاین #${requestId}: ${cleanNote}`,
            actorUserId: user.id,
          };
        }
      }

      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.COUNCIL_DECISION,
        entityType: 'online_exam_review_request',
        entityId: requestId,
        details: buildObjectionAuditDetails({
          requestId,
          universityId: req.universityId,
          kind: req.kind,
          source: req.source,
          status: 'RESOLVED',
          previousStatus: req.status,
          oldTotal: req.oldTotal,
          proposedTotal: req.proposedTotal,
          decision,
          gradeChanged,
        }),
      });
      return { ok: true as const, data: { log: gradeLog } };
    });
    if (!txResult.ok) return txResult;
    if (txResult.data.log) {
      await logGradeChange(txResult.data.log).catch(() => undefined);
    }
    return { ok: true, data: { id: requestId } };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'ثبت حکم شورا ناموفق بود.');
  }
}

/** ارائهٔ همان ثبت‌نام — برای آزمون مشترک، هویتِ ارائهٔ دانشجو ملاک است. */
async function offeringOfEnrollment(enrollmentId: number): Promise<number> {
  const [row] = await db.select({ offeringId: enrollments.offeringId })
    .from(enrollments).where(eq(enrollments.id, enrollmentId)).limit(1);
  return row?.offeringId ?? 0;
}

/* ─────────────────────────── صف‌ها ─────────────────────────── */

export interface ReviewQueueRow {
  id: number;
  source: string;
  kind: string;
  status: string;
  course: string;
  studentName: string;
  studentCode: string;
  reasonText: string;
  oldTotal: number | null;
  proposedTotal: number | null;
  graderPayHours: number | null;
  assignedStaffId: number | null;
  assignedName: string | null;
  headStaffId: number | null;
  professorStaffId: number | null;
  createdAt: string;
}

/** صف بر اساس نقش: ادمین همه؛ مدیرگروه صف خودش؛ استاد اعتراض‌ها + بازبینی‌های تخصیصی */
export async function listReviewQueue(user: SessionUser): Promise<OK<ReviewQueueRow[]>> {
  try {
    const privileged = user.roles.some(r => PRIVILEGED.includes(r));
    const st = await getStaffByUser(user.id);
    if (!privileged && !st) return { ok: true, data: [] };
    const sid = st?.id ?? -1;
    const uni = user.universityId ?? null;
    const uniFilter = uni != null
      ? sql`(r."universityId" is null or r."universityId" = ${uni})`
      : sql`true`;
    const roleFilter = privileged
      ? sql`true`
      : sql`(r."headStaffId" = ${sid} or r."assignedStaffId" = ${sid} or r."professorStaffId" = ${sid})`;

    const res = await db.execute(sql`
      select r.id, r.source, r.kind, r.status, r."oldTotal", r."proposedTotal", r."graderPayHours",
             r."reasonText", r."assignedStaffId", r."headStaffId", r."professorStaffId", r."createdAt",
             c.title as course,
             trim(concat(u."firstName", ' ', u."lastName")) as "studentName", s."studentCode",
             (select trim(concat(u2."firstName", ' ', u2."lastName")) from staff st2
               join users u2 on u2.id = st2."userId" where st2.id = r."assignedStaffId") as "assignedName"
      from "online_exam_review_requests" r
      join "enrollments" en on en.id = r."enrollmentId"
      join "course_offerings" o on o.id = en."offeringId"
      join "courses" c on c.id = o."courseId"
      join "students" s on s.id = r."studentId"
      join "users" u on u.id = s."userId"
      where ${uniFilter} and ${roleFilter}
      order by case r.status
        when 'OBJECTION_PENDING' then 0
        when 'PENDING_HEAD' then 1
        when 'COUNCIL' then 2
        when 'ASSIGNED' then 3
        else 4 end,
      r.id desc
      limit 200
    `);
    const rows = (res.rows as unknown as Record<string, unknown>[]).map(r => ({
      id: Number(r.id),
      source: String(r.source),
      kind: String(r.kind),
      status: String(r.status),
      course: String(r.course ?? ''),
      studentName: String(r.studentName ?? ''),
      studentCode: String(r.studentCode ?? ''),
      reasonText: String(r.reasonText ?? ''),
      oldTotal: r.oldTotal == null ? null : Number(r.oldTotal),
      proposedTotal: r.proposedTotal == null ? null : Number(r.proposedTotal),
      graderPayHours: r.graderPayHours == null ? null : Number(r.graderPayHours),
      assignedStaffId: r.assignedStaffId == null ? null : Number(r.assignedStaffId),
      assignedName: r.assignedName == null ? null : String(r.assignedName),
      headStaffId: r.headStaffId == null ? null : Number(r.headStaffId),
      professorStaffId: r.professorStaffId == null ? null : Number(r.professorStaffId),
      createdAt: new Date(r.createdAt as string).toISOString(),
    }));
    return { ok: true, data: rows };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خواندن صف ناموفق بود.');
  }
}

/** فهرست اساتید برای انتخاب مصحح دوم (مدیرگروه میتواند خودش را هم انتخاب کند) */
export async function listProfessorsForAssignment(universityId?: number | null): Promise<OK<{ id: number; name: string }[]>> {
  try {
    const uni = universityId ?? null;
    const uniFilter = uni != null
      ? sql`and (coalesce(st."universityId", u."universityId") is null or coalesce(st."universityId", u."universityId") = ${uni})`
      : sql``;
    const res = await db.execute(sql`
      select st.id, trim(concat(u."firstName", ' ', u."lastName")) as name
      from staff st
      join users u on u.id = st."userId"
      where u.roles ? 'PROFESSOR' ${uniFilter}
      order by name
      limit 300
    `);
    const rows = (res.rows as { id: number; name: string }[]).map(r => ({ id: Number(r.id), name: r.name }));
    return { ok: true, data: rows };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خواندن فهرست اساتید ناموفق بود.');
  }
}
