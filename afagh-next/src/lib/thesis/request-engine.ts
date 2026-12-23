import 'server-only';

import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/db';
import {
  academic_terms,
  course_offerings,
  courses,
  enrollments,
  majors,
  staff,
  student_documents,
  students,
  thesis_progress,
  thesis_request_attachments,
  thesis_supervision_members,
  thesis_supervision_request_events,
  thesis_supervision_requests,
  thesis_supervisor_quotas,
  users,
} from '@/db/schema';
import { getSetting } from '@/lib/settings';
import { lockQuotaForReservation, lockQuotaRowForUpdate } from './quota-engine';
import {
  isActiveRequestStatus,
  type EnrollmentGateMode,
  THESIS_SETTING_KEYS,
  type SupervisionRequestStatus,
} from './types';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const fail = (error: string) => ({ ok: false as const, error });

export type EligibilityResult = {
  ok: boolean;
  mode: EnrollmentGateMode;
  hasThesisEnrollment: boolean;
  warning?: string;
  reason?: string;
  termId: number | null;
  majorId: number | null;
  snapshot: Record<string, unknown>;
};

async function gateMode(): Promise<EnrollmentGateMode> {
  const raw = (await getSetting(THESIS_SETTING_KEYS.enrollmentGateMode).catch(() => 'STRICT')).trim().toUpperCase();
  return raw === 'WARN' || raw === 'OFF' ? raw : 'STRICT';
}

/**
 * کنترل صلاحیت دانشجو برای شروع فرایند انتخاب استاد:
 *   • وجود ثبت‌نام فعال در ترم جاری برای درس با نوع THESIS
 *     (یا درس دارای نقش THESIS در چارت)
 * حالت اجرا از تنظیم `THESIS_ENROLLMENT_GATE_MODE` می‌آید.
 * نتیجه در `eligibilitySnapshotJson` درخواست snapshot می‌شود.
 */
export async function evaluateThesisEligibility(input: {
  studentId: number;
  termId?: number | null;
}): Promise<EligibilityResult> {
  const mode = await gateMode();
  const [stu] = await db
    .select({ majorId: students.majorId })
    .from(students)
    .where(eq(students.id, input.studentId))
    .limit(1);

  const base: EligibilityResult = {
    ok: mode !== 'STRICT',
    mode,
    hasThesisEnrollment: false,
    termId: input.termId ?? null,
    majorId: stu?.majorId ?? null,
    snapshot: { mode, checkedAt: new Date().toISOString() },
  };

  if (!stu) {
    return { ...base, ok: false, reason: 'پروندهٔ دانشجو یافت نشد.' };
  }
  if (!input.termId) {
    return {
      ...base,
      ok: mode !== 'STRICT',
      warning: mode === 'STRICT' ? undefined : 'ترم جاری مشخص نیست؛ کنترل اخذ درس پایان‌نامه انجام نشد.',
      reason: mode === 'STRICT' ? 'ترم جاری مشخص نیست؛ امکان کنترل اخذ درس پایان‌نامه وجود ندارد.' : undefined,
    };
  }

  const [hit] = await db
    .select({ id: enrollments.id })
    .from(enrollments)
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(
      eq(enrollments.studentId, input.studentId),
      eq(course_offerings.termId, input.termId),
      inArray(enrollments.status, ['REGISTERED', 'PENDING_COUNCIL']),
      or(
        eq(courses.courseType, 'THESIS'),
        sql`EXISTS (
          SELECT 1 FROM "curriculum_courses" cc
          WHERE cc."courseId" = ${courses.id} AND cc."roleType" = 'THESIS'
        )`,
      ),
    ))
    .limit(1);

  const has = !!hit;
  const snapshot = {
    mode,
    termId: input.termId,
    majorId: stu.majorId,
    hasThesisEnrollment: has,
    checkedAt: new Date().toISOString(),
  };

  if (has) return { ...base, ok: true, hasThesisEnrollment: true, snapshot };

  // ماده ۳۲/۴۳: انتخاب استاد راهنما/موضوع باید قبل از شروع نیمسال سوم انجام شود.
  // نبود اخذ درس پایان‌نامه در ترم جاری (مثلاً ترم ۲) به‌تنهایی نباید انتخاب استاد راهنما را مسدود کند.
  // بنابراین در این مرحله فقط هشدار می‌دهیم؛ گیت سخت‌گیرانه‌تر برای مراحل بعدی (ثبت/دفاع) جداگانه اعمال می‌شود.
  if (mode === 'OFF') return { ...base, ok: true, hasThesisEnrollment: false, snapshot };
  return {
    ...base,
    ok: true,
    hasThesisEnrollment: false,
    warning: 'درس پایان‌نامه/رساله در ترم جاری اخذ نشده است. انتخاب استاد راهنما ممکن است، اما طبق آیین‌نامه باید قبل از شروع نیمسال سوم استاد راهنما و موضوع/پروپوزال تصویب شود.',
    snapshot,
  };
}

async function logRequestEvent(tx: Tx, input: {
  universityId: number;
  requestId: number;
  fromStatus: string | null;
  toStatus: string;
  actorUserId: number | null;
  note?: string | null;
}) {
  await tx.insert(thesis_supervision_request_events).values({
    universityId: input.universityId,
    requestId: input.requestId,
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    actorUserId: input.actorUserId,
    note: input.note ?? null,
  });
}

/**
 * ثبت درخواست/رزرو دانشجو.
 * ظرفیت با SELECT ... FOR UPDATE روی ردیف سهمیه و در همان تراکنش افزایش
 * می‌یابد؛ بنابراین دو درخواست هم‌زمان برای آخرین ظرفیت، هر دو موفق نمی‌شوند.
 */
export async function createSupervisionRequest(input: {
  studentId: number;
  universityId: number;
  quotaId: number;
  termId: number | null;
  requestedResearchAreaId?: number | null;
  titleFa?: string | null;
  titleEn?: string | null;
  abstractText?: string | null;
  keywords?: string | null;
  actorUserId: number;
  eligibility: EligibilityResult;
}): Promise<{ ok: true; requestId: number } | { ok: false; error: string }> {
  if (!input.eligibility.ok) return fail(input.eligibility.reason ?? 'صلاحیت ثبت درخواست تأیید نشد.');

  const [stu] = await db
    .select({ majorId: students.majorId, universityId: students.universityId })
    .from(students)
    .where(eq(students.id, input.studentId))
    .limit(1);
  if (!stu) return fail('پروندهٔ دانشجو یافت نشد.');
  if (!stu.majorId) return fail('رشتهٔ دانشجو در پرونده ثبت نشده است.');

  try {
    return await db.transaction(async (tx) => {
      const locked = await lockQuotaForReservation(tx, input.quotaId);
      if (!locked.ok) return locked;

      const q = locked.quota;
      if (q.universityId !== input.universityId) return fail('سهمیه متعلق به دانشگاه دیگری است.');
      if (q.majorId !== stu.majorId) return fail('سهمیهٔ انتخابی مربوط به رشتهٔ شما نیست.');

      const [active] = await tx
        .select({ id: thesis_supervision_requests.id, status: thesis_supervision_requests.status })
        .from(thesis_supervision_requests)
        .where(and(
          eq(thesis_supervision_requests.studentId, input.studentId),
          eq(thesis_supervision_requests.academicYear, q.academicYear),
          inArray(thesis_supervision_requests.status, ['SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED', 'RETURNED']),
        ))
        .limit(1);
      if (active) {
        return fail(active.status === 'CONFIRMED'
          ? 'شما در این سال تحصیلی استاد راهنما دارید؛ برای تغییر استاد با کارشناس آموزش تماس بگیرید.'
          : active.status === 'RETURNED'
            ? 'درخواست فعلی شما توسط استاد برای اصلاح ارجاع شده است؛ از بخش «درخواست‌های فعال» آن را اصلاح و ارسال کنید.'
            : 'شما در این سال تحصیلی یک درخواست فعال دارید؛ ابتدا تکلیف آن را مشخص کنید.');
      }

      const [created] = await tx.insert(thesis_supervision_requests).values({
        universityId: input.universityId,
        studentId: input.studentId,
        quotaId: q.id,
        academicYear: q.academicYear,
        termId: input.termId,
        majorId: q.majorId,
        requestedSupervisorStaffId: q.supervisorStaffId,
        requestedResearchAreaId: input.requestedResearchAreaId ?? null,
        titleFa: input.titleFa?.trim() || null,
        titleEn: input.titleEn?.trim() || null,
        abstractText: input.abstractText?.trim() || null,
        keywords: input.keywords?.trim() || null,
        status: 'SUBMITTED',
        eligibilitySnapshotJson: input.eligibility.snapshot,
      }).returning({ id: thesis_supervision_requests.id });

      await tx.update(thesis_supervisor_quotas)
        .set({ reservedCount: sql`${thesis_supervisor_quotas.reservedCount} + 1`, updatedAt: new Date() })
        .where(eq(thesis_supervisor_quotas.id, q.id));

      await logRequestEvent(tx, {
        universityId: input.universityId,
        requestId: created.id,
        fromStatus: null,
        toStatus: 'SUBMITTED',
        actorUserId: input.actorUserId,
      });

      return { ok: true as const, requestId: created.id };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'ثبت درخواست انجام نشد. لطفاً دوباره تلاش کنید.');
  }
}

/**
 * تصمیم استاد راهنما روی درخواست.
 * تأیید استاد رزرو را حفظ می‌کند؛ نهایی‌سازی/قطعی‌شدن با کارشناس آموزش است.
 */
export async function decideSupervisionRequest(input: {
  requestId: number;
  universityId: number;
  supervisorStaffId: number;
  decision: 'APPROVE' | 'REJECT';
  actorUserId: number;
  note?: string | null;
}): Promise<{ ok: true; status: SupervisionRequestStatus } | { ok: false; error: string }> {
  try {
    return await db.transaction(async (tx) => {
      const [req] = await tx
        .select()
        .from(thesis_supervision_requests)
        .where(eq(thesis_supervision_requests.id, input.requestId))
        .for('update')
        .limit(1);
      if (!req) return fail('درخواست یافت نشد.');
      if (req.universityId !== input.universityId) return fail('درخواست متعلق به دانشگاه دیگری است.');
      if (req.requestedSupervisorStaffId !== input.supervisorStaffId) return fail('این درخواست برای شما ثبت نشده است.');
      if (req.status !== 'SUBMITTED') return fail('این درخواست قبلاً بررسی شده است.');

      const next: SupervisionRequestStatus = input.decision === 'APPROVE' ? 'SUPERVISOR_APPROVED' : 'SUPERVISOR_REJECTED';
      await tx.update(thesis_supervision_requests).set({
        status: next,
        supervisorDecisionByUserId: input.actorUserId,
        supervisorDecisionAt: new Date(),
        supervisorDecisionNote: input.note?.trim() || null,
        updatedAt: new Date(),
      }).where(eq(thesis_supervision_requests.id, req.id));

      if (next === 'SUPERVISOR_REJECTED') {
        await tx.update(thesis_supervisor_quotas)
          .set({
            reservedCount: sql`GREATEST(0, ${thesis_supervisor_quotas.reservedCount} - 1)`,
            updatedAt: new Date(),
          })
          .where(eq(thesis_supervisor_quotas.id, req.quotaId));
      }

      await logRequestEvent(tx, {
        universityId: req.universityId,
        requestId: req.id,
        fromStatus: req.status,
        toStatus: next,
        actorUserId: input.actorUserId,
        note: input.note,
      });

      return { ok: true as const, status: next };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ثبت تصمیم استاد.');
  }
}

/**
 * ارجاعِ درخواست به دانشجو جهت اصلاح — به‌جای قبول/رد.
 * رزروِ ظرفیت حفظ می‌شود (دانشجو همان درخواست را اصلاح و دوباره می‌فرستد)
 * و دلیلِ ارجاع برای دانشجو نمایش داده می‌شود.
 */
export async function returnSupervisionRequest(input: {
  requestId: number;
  universityId: number;
  supervisorStaffId: number;
  actorUserId: number;
  note: string | null;
}): Promise<{ ok: true; status: SupervisionRequestStatus } | { ok: false; error: string }> {
  try {
    const note = input.note?.trim() || '';
    if (note.length < 3) return fail('دلیلِ ارجاع را بنویسید (برای دانشجو نمایش داده می‌شود).');
    return await db.transaction(async (tx) => {
      const [req] = await tx
        .select()
        .from(thesis_supervision_requests)
        .where(eq(thesis_supervision_requests.id, input.requestId))
        .for('update')
        .limit(1);
      if (!req) return fail('درخواست یافت نشد.');
      if (req.universityId !== input.universityId) return fail('درخواست متعلق به دانشگاه دیگری است.');
      if (req.requestedSupervisorStaffId !== input.supervisorStaffId) return fail('این درخواست برای شما ثبت نشده است.');
      if (req.status !== 'SUBMITTED') return fail('فقط درخواستِ «در انتظار بررسی» قابل ارجاع است.');

      await tx.update(thesis_supervision_requests).set({
        status: 'RETURNED',
        supervisorDecisionByUserId: input.actorUserId,
        supervisorDecisionAt: new Date(),
        supervisorDecisionNote: note,
        updatedAt: new Date(),
      }).where(eq(thesis_supervision_requests.id, req.id));

      /* رزرو دست‌نخورده می‌ماند — ظرفیت برای همین دانشجو محفوظ است. */
      await logRequestEvent(tx, {
        universityId: req.universityId,
        requestId: req.id,
        fromStatus: req.status,
        toStatus: 'RETURNED',
        actorUserId: input.actorUserId,
        note,
      });

      return { ok: true as const, status: 'RETURNED' as SupervisionRequestStatus };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ارجاع درخواست.');
  }
}

/**
 * ویرایشِ عنوانِ درخواست توسط استاد راهنما (پیش از قطعی‌شدن).
 * تغییرِ عنوان با رویداد ثبت می‌شود تا سابقهٔ عنوانِ اولیه حفظ باشد.
 */
export async function editRequestTitleBySupervisor(input: {
  requestId: number;
  universityId: number;
  supervisorStaffId: number;
  actorUserId: number;
  titleFa: string;
}): Promise<{ ok: true; titleFa: string } | { ok: false; error: string }> {
  try {
    const title = input.titleFa?.trim() || '';
    if (title.length < 5) return fail('عنوان فارسی حداقل ۵ نویسه باشد.');
    return await db.transaction(async (tx) => {
      const [req] = await tx
        .select()
        .from(thesis_supervision_requests)
        .where(eq(thesis_supervision_requests.id, input.requestId))
        .for('update')
        .limit(1);
      if (!req) return fail('درخواست یافت نشد.');
      if (req.universityId !== input.universityId) return fail('درخواست متعلق به دانشگاه دیگری است.');
      if (req.requestedSupervisorStaffId !== input.supervisorStaffId) return fail('این درخواست برای شما ثبت نشده است.');
      if (!['SUBMITTED', 'SUPERVISOR_APPROVED', 'RETURNED'].includes(req.status)) {
        return fail('عنوانِ درخواستِ قطعی‌شده/پایانیافته فقط توسط کارشناس آموزش قابل تغییر است.');
      }
      if (req.titleFa === title) return { ok: true as const, titleFa: title };

      await tx.update(thesis_supervision_requests).set({
        titleFa: title,
        updatedAt: new Date(),
      }).where(eq(thesis_supervision_requests.id, req.id));

      await logRequestEvent(tx, {
        universityId: req.universityId,
        requestId: req.id,
        fromStatus: req.status,
        toStatus: req.status,
        actorUserId: input.actorUserId,
        note: `ویرایش عنوان توسط استاد: «${req.titleFa ?? '—'}» ← «${title}»`,
      });

      return { ok: true as const, titleFa: title };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ویرایش عنوان.');
  }
}

/**
 * اصلاح و ارسالِ مجددِ درخواستِ ارجاع‌شده توسط دانشجو.
 * RETURNED → SUBMITTED با (در صورت تمایل) عنوان/چکیدهٔ اصلاح‌شده.
 */
export async function reviseReturnedRequest(input: {
  requestId: number;
  universityId: number;
  studentId: number;
  actorUserId: number;
  titleFa?: string | null;
  titleEn?: string | null;
  abstractText?: string | null;
  keywords?: string | null;
}): Promise<{ ok: true; status: SupervisionRequestStatus } | { ok: false; error: string }> {
  try {
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    const titleFa = input.titleFa?.trim();
    if (titleFa) {
      if (titleFa.length < 5) return fail('عنوان فارسی حداقل ۵ نویسه باشد.');
      patch.titleFa = titleFa;
    }
    if (input.titleEn?.trim()) patch.titleEn = input.titleEn.trim();
    if (input.abstractText?.trim()) patch.abstractText = input.abstractText.trim();
    if (input.keywords?.trim()) patch.keywords = input.keywords.trim();

    return await db.transaction(async (tx) => {
      const [req] = await tx
        .select()
        .from(thesis_supervision_requests)
        .where(eq(thesis_supervision_requests.id, input.requestId))
        .for('update')
        .limit(1);
      if (!req) return fail('درخواست یافت نشد.');
      if (req.studentId !== input.studentId) return fail('این درخواست متعلق به شما نیست.');
      if (req.universityId !== input.universityId) return fail('درخواست متعلق به دانشگاه دیگری است.');
      if (req.status !== 'RETURNED') return fail('فقط درخواستِ ارجاع‌شده قابل اصلاح و ارسال مجدد است.');

      await tx.update(thesis_supervision_requests).set({ ...patch, status: 'SUBMITTED' })
        .where(eq(thesis_supervision_requests.id, req.id));

      await logRequestEvent(tx, {
        universityId: req.universityId,
        requestId: req.id,
        fromStatus: 'RETURNED',
        toStatus: 'SUBMITTED',
        actorUserId: input.actorUserId,
        note: 'اصلاح دانشجو و ارسال مجدد به استاد',
      });

      return { ok: true as const, status: 'SUBMITTED' as SupervisionRequestStatus };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ارسال مجدد درخواست.');
  }
}

/**
 * نهایی‌سازی درخواست توسط کارشناس آموزش:
 * رزرو → تأییدشده، و در صورت وجود پروندهٔ پایان‌نامه، عضو راهنما ثبت می‌شود.
 */
export async function confirmSupervisionRequest(input: {
  requestId: number;
  universityId: number;
  actorUserId: number;
  note?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    return await db.transaction(async (tx) => {
      const [req] = await tx
        .select()
        .from(thesis_supervision_requests)
        .where(eq(thesis_supervision_requests.id, input.requestId))
        .for('update')
        .limit(1);
      if (!req) return fail('درخواست یافت نشد.');
      if (req.universityId !== input.universityId) return fail('درخواست متعلق به دانشگاه دیگری است.');
            if (!['SUPERVISOR_APPROVED', 'SUBMITTED'].includes(req.status)) {
        return fail('این درخواست در وضعیتی نیست که بتوان آن را نهایی/تأیید کرد.');
      }

      // برای تأیید نهایی، وجود ظرفیت آزاد لازم نیست چون همین درخواست از قبل
      // رزرو شده است؛ فقط ردیف سهمیه را قفل می‌کنیم.
      const quota = await lockQuotaRowForUpdate(tx, req.quotaId);
      if (!quota) return fail('سهمیهٔ استاد یافت نشد.');

      await tx.update(thesis_supervision_requests).set({
        status: 'CONFIRMED',
        reviewedByUserId: input.actorUserId,
        reviewedAt: new Date(),
        reviewNote: input.note?.trim() || null,
        updatedAt: new Date(),
      }).where(eq(thesis_supervision_requests.id, req.id));

      if (quota) {
        await tx.update(thesis_supervisor_quotas).set({
          reservedCount: sql`GREATEST(0, ${thesis_supervisor_quotas.reservedCount} - 1)`,
          confirmedCount: sql`${thesis_supervisor_quotas.confirmedCount} + 1`,
          updatedAt: new Date(),
        }).where(eq(thesis_supervisor_quotas.id, quota.id));
      }

      const progressId = req.thesisProgressId ?? (
        await tx.select({ id: thesis_progress.id }).from(thesis_progress)
          .where(eq(thesis_progress.studentId, req.studentId)).limit(1)
      )[0]?.id ?? null;

      if (progressId) {
        await tx.insert(thesis_supervision_members).values({
          universityId: req.universityId,
          thesisProgressId: progressId,
          requestId: req.id,
          staffId: req.requestedSupervisorStaffId,
          role: 'SUPERVISOR',
          contributionPercent: '100',
          isActive: 1,
        }).onConflictDoUpdate({
          target: [
            thesis_supervision_members.thesisProgressId,
            thesis_supervision_members.staffId,
            thesis_supervision_members.role,
          ],
          set: { isActive: 1, requestId: req.id },
        });

        // Dual-write for legacy compatibility: keep thesis_progress.supervisorId in sync.
        await tx.update(thesis_progress).set({
          supervisorId: req.requestedSupervisorStaffId,
          updatedAt: new Date(),
        }).where(eq(thesis_progress.id, progressId));

        if (!req.thesisProgressId) {
          await tx.update(thesis_supervision_requests).set({ thesisProgressId: progressId })
            .where(eq(thesis_supervision_requests.id, req.id));
        }
      }

      await logRequestEvent(tx, {
        universityId: req.universityId,
        requestId: req.id,
        fromStatus: req.status,
        toStatus: 'CONFIRMED',
        actorUserId: input.actorUserId,
        note: input.note,
      });

      return { ok: true as const };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در نهایی‌سازی درخواست.');
  }
}

/** لغو درخواست توسط دانشجو (پیش از قطعی‌شدن). */
export async function cancelSupervisionRequest(input: {
  requestId: number;
  universityId: number;
  studentId: number;
  actorUserId: number;
  note?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    return await db.transaction(async (tx) => {
      const [req] = await tx
        .select()
        .from(thesis_supervision_requests)
        .where(eq(thesis_supervision_requests.id, input.requestId))
        .for('update')
        .limit(1);
      if (!req) return fail('درخواست یافت نشد.');
      if (req.studentId !== input.studentId) return fail('این درخواست متعلق به شما نیست.');
      if (req.universityId !== input.universityId) return fail('درخواست متعلق به دانشگاه دیگری است.');
      if (req.status === 'CONFIRMED') return fail('درخواست قطعی‌شده را فقط کارشناس آموزش می‌تواند تغییر دهد.');
      /* پس از تأیید استاد، لغوِ دانشجو ممکن نیست — تغییر استاد فقط با
           کارشناس آموزش. فقط درخواستِ «در انتظار پاسخ استاد» قابل لغو است. */
      if (req.status !== 'SUBMITTED') {
        return fail('این درخواست توسط استاد تأیید شده و قابل لغو نیست؛ برای تغییر استاد با کارشناس آموزش تماس بگیرید.');
      }

      await tx.update(thesis_supervision_requests).set({
        status: 'CANCELLED',
        updatedAt: new Date(),
      }).where(eq(thesis_supervision_requests.id, req.id));

      await tx.update(thesis_supervisor_quotas)
        .set({
          reservedCount: sql`GREATEST(0, ${thesis_supervisor_quotas.reservedCount} - 1)`,
          updatedAt: new Date(),
        })
        .where(eq(thesis_supervisor_quotas.id, req.quotaId));

      await logRequestEvent(tx, {
        universityId: req.universityId,
        requestId: req.id,
        fromStatus: req.status,
        toStatus: 'CANCELLED',
        actorUserId: input.actorUserId,
        note: input.note,
      });

      return { ok: true as const };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در لغو درخواست.');
  }
}

/** پیوستِ یک درخواست — برای نمایش به استاد و دانشجو */
export type RequestAttachmentRow = {
  documentId: number;
  label: string | null;
  fileName: string;
};

/** پیوست‌های چند درخواست با یک کوئری — کلید = requestId */
export async function listRequestAttachments(
  requestIds: number[],
): Promise<Map<number, RequestAttachmentRow[]>> {
  const out = new Map<number, RequestAttachmentRow[]>();
  const ids = requestIds.filter((i) => Number.isInteger(i) && i > 0);
  if (ids.length === 0) return out;
  const rows = await db
    .select({
      requestId: thesis_request_attachments.requestId,
      documentId: thesis_request_attachments.documentId,
      label: thesis_request_attachments.label,
      fileName: student_documents.fileName,
    })
    .from(thesis_request_attachments)
    .innerJoin(student_documents, eq(student_documents.id, thesis_request_attachments.documentId))
    .where(inArray(thesis_request_attachments.requestId, ids))
    .orderBy(asc(thesis_request_attachments.id));
  for (const r of rows) {
    const bucket = out.get(r.requestId) ?? [];
    bucket.push({ documentId: r.documentId, label: r.label ?? null, fileName: r.fileName ?? 'فایل' });
    out.set(r.requestId, bucket);
  }
  return out;
}

/**
 * جایگزینیِ پیوست‌های یک درخواست توسط دانشجو (خودِ درخواست).
 * هر سند باید متعلق به کاربرِ همان دانشجو باشد.
 */
export async function setRequestAttachments(input: {
  requestId: number;
  studentId: number;
  universityId: number;
  items: { documentId: number; label?: string | null }[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    return await db.transaction(async (tx) => {
      const [req] = await tx
        .select({
          id: thesis_supervision_requests.id,
          studentId: thesis_supervision_requests.studentId,
          universityId: thesis_supervision_requests.universityId,
          studentUserId: students.userId,
        })
        .from(thesis_supervision_requests)
        .innerJoin(students, eq(students.id, thesis_supervision_requests.studentId))
        .where(eq(thesis_supervision_requests.id, input.requestId))
        .for('update', { of: thesis_supervision_requests })
        .limit(1);
      if (!req) return fail('درخواست یافت نشد.');
      if (req.studentId !== input.studentId) return fail('این درخواست متعلق به شما نیست.');
      if (req.universityId !== input.universityId) return fail('درخواست متعلق به دانشگاه دیگری است.');

      const items = (Array.isArray(input.items) ? input.items : [])
        .map((i) => ({ documentId: Number(i.documentId), label: i.label?.trim() || null }))
        .filter((i) => Number.isInteger(i.documentId) && i.documentId > 0);
      if (items.length > 10) return fail('حداکثر ۱۰ فایل پیوست مجاز است.');

      if (items.length > 0) {
        const docs = await tx
          .select({ id: student_documents.id, personUserId: student_documents.personUserId })
          .from(student_documents)
          .where(inArray(student_documents.id, items.map((i) => i.documentId)));
        if (docs.length !== items.length) return fail('یکی از فایل‌های انتخابی یافت نشد.');
        const foreign = docs.find((d) => d.personUserId !== req.studentUserId);
        if (foreign) return fail('فقط فایل‌های بارگذاری‌شدهٔ خودتان قابل پیوست‌اند.');
      }

      await tx.delete(thesis_request_attachments).where(eq(thesis_request_attachments.requestId, input.requestId));
      for (const i of items) {
        await tx.insert(thesis_request_attachments).values({
          universityId: input.universityId,
          requestId: input.requestId,
          documentId: i.documentId,
          label: i.label,
        }).onConflictDoNothing();
      }
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ثبت پیوست‌ها.');
  }
}

export type StudentRequestRow = {  id: number;
  status: string;
  academicYear: number;
  titleFa: string | null;
  supervisorName: string | null;
  researchAreaTitle: string | null;
  createdAt: string | null;
  supervisorDecisionNote: string | null;
  /** فایل‌های پیوستِ درخواست (پیشینهٔ تحقیق و …) */
  attachments: RequestAttachmentRow[];
};

export async function listStudentRequests(input: {
  studentId: number;
  academicYear?: number | null;
}): Promise<StudentRequestRow[]> {
  const where = [eq(thesis_supervision_requests.studentId, input.studentId)];
  if (input.academicYear) where.push(eq(thesis_supervision_requests.academicYear, input.academicYear));
  const rows = await db
    .select({
      id: thesis_supervision_requests.id,
      status: thesis_supervision_requests.status,
      academicYear: thesis_supervision_requests.academicYear,
      titleFa: thesis_supervision_requests.titleFa,
      supervisorName: sql<string | null>`concat(${users.firstName}, ' ', ${users.lastName})`,
      researchAreaTitle: sql<string | null>`(SELECT title FROM thesis_supervisor_research_areas ra WHERE ra.id = ${thesis_supervision_requests.requestedResearchAreaId})`,
      createdAt: thesis_supervision_requests.createdAt,
      supervisorDecisionNote: thesis_supervision_requests.supervisorDecisionNote,
    })
    .from(thesis_supervision_requests)
    .leftJoin(staff, eq(staff.id, thesis_supervision_requests.requestedSupervisorStaffId))
    .leftJoin(users, eq(users.id, staff.userId))
    .where(and(...where))
    .orderBy(desc(thesis_supervision_requests.createdAt));

  const attachments = await listRequestAttachments(rows.map((r) => r.id));

  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    academicYear: r.academicYear,
    titleFa: r.titleFa,
    supervisorName: r.supervisorName?.trim() || null,
    researchAreaTitle: r.researchAreaTitle,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
    supervisorDecisionNote: r.supervisorDecisionNote,
    attachments: attachments.get(r.id) ?? [],
  }));
}

export type SupervisorInboxRow = {
  id: number;
  status: string;
  studentName: string;
  studentCode: string;
  majorName: string | null;
  titleFa: string | null;
  academicYear: number;
  createdAt: string | null;
  supervisorDecisionNote: string | null;
  /** فایل‌های پیوستِ دانشجو (پیشینهٔ تحقیق و …) */
  attachments: RequestAttachmentRow[];
};

export async function listSupervisorInbox(input: {
  supervisorStaffId: number;
  statuses?: SupervisionRequestStatus[];
}): Promise<SupervisorInboxRow[]> {
  const statuses = input.statuses?.length ? input.statuses : (['SUBMITTED'] as SupervisionRequestStatus[]);
  const rows = await db
    .select({
      id: thesis_supervision_requests.id,
      status: thesis_supervision_requests.status,
      studentName: sql<string>`concat(${users.firstName}, ' ', ${users.lastName})`,
      studentCode: students.studentCode,
      majorName: majors.name,
      titleFa: thesis_supervision_requests.titleFa,
      academicYear: thesis_supervision_requests.academicYear,
      createdAt: thesis_supervision_requests.createdAt,
      supervisorDecisionNote: thesis_supervision_requests.supervisorDecisionNote,
    })
    .from(thesis_supervision_requests)
    .innerJoin(students, eq(students.id, thesis_supervision_requests.studentId))
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, thesis_supervision_requests.majorId))
    .where(and(
      eq(thesis_supervision_requests.requestedSupervisorStaffId, input.supervisorStaffId),
      inArray(thesis_supervision_requests.status, statuses as string[]),
    ))
    .orderBy(asc(thesis_supervision_requests.createdAt));

  const attachments = await listRequestAttachments(rows.map((r) => r.id));

  return rows.map((r) => ({
    ...r,
    studentName: r.studentName?.trim() || '',
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
    attachments: attachments.get(r.id) ?? [],
  }));
}

/**
 * شمارِ درخواست‌هایِ «در انتظارِ پاسخِ استاد» برای یک راهنما.
 *
 * برای نشانِ کنارِ برچسبِ «درخواست‌های راهنمایی» در سایدبارِ کارتابل استاد:
 * بدونِ آن، استادِ دسکتاپ از صفِ انتظارِ خودش بی‌خبر می‌ماند و درخواست را
 * «ثبت‌نشده» تصور می‌کند.
 */
export async function countPendingSupervisorRequests(input: { supervisorStaffId: number }): Promise<number> {
  const [row] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(thesis_supervision_requests)
    .where(
      and(
        eq(thesis_supervision_requests.requestedSupervisorStaffId, input.supervisorStaffId),
        eq(thesis_supervision_requests.status, 'SUBMITTED'),
      ),
    );
  return Number(row?.c ?? 0);
}

export type AdminRequestRow = {
  id: number;
  status: string;
  /** شناسهٔ دانشجو — برای باز کردن پروندهٔ «تیم راهنمایی» (راهنمای دوم/مشاوران). */
  studentId: number;
  studentName: string;
  studentCode: string;
  majorName: string | null;
  supervisorName: string | null;
  titleFa: string | null;
  academicYear: number;
  createdAt: string | null;
};

export async function listAdminRequests(input: {
  universityId: number;
  statuses?: SupervisionRequestStatus[];
  majorId?: number | null;
}): Promise<AdminRequestRow[]> {
  const where = [eq(thesis_supervision_requests.universityId, input.universityId)];
  if (input.statuses?.length) where.push(inArray(thesis_supervision_requests.status, input.statuses as string[]));
  if (input.majorId) where.push(eq(thesis_supervision_requests.majorId, input.majorId));

  const studentUser = alias(users, 'su');
  const professorUser = alias(users, 'pu');
  const rows = await db
    .select({
      id: thesis_supervision_requests.id,
      status: thesis_supervision_requests.status,
      studentId: thesis_supervision_requests.studentId,
      studentName: sql<string>`concat(${studentUser.firstName}, ' ', ${studentUser.lastName})`,
      studentCode: students.studentCode,
      majorName: majors.name,
      supervisorName: sql<string | null>`concat(${professorUser.firstName}, ' ', ${professorUser.lastName})`,
      titleFa: thesis_supervision_requests.titleFa,
      academicYear: thesis_supervision_requests.academicYear,
      createdAt: thesis_supervision_requests.createdAt,
    })
    .from(thesis_supervision_requests)
    .innerJoin(students, eq(students.id, thesis_supervision_requests.studentId))
    .innerJoin(studentUser, eq(studentUser.id, students.userId))
    .innerJoin(staff, eq(staff.id, thesis_supervision_requests.requestedSupervisorStaffId))
    .innerJoin(professorUser, eq(professorUser.id, staff.userId))
    .leftJoin(majors, eq(majors.id, thesis_supervision_requests.majorId))
    .where(and(...where))
    .orderBy(asc(thesis_supervision_requests.status), desc(thesis_supervision_requests.createdAt));

  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    studentId: r.studentId,
    studentName: r.studentName?.trim() || '',
    studentCode: r.studentCode,
    majorName: r.majorName,
    supervisorName: r.supervisorName?.trim() || null,
    titleFa: r.titleFa,
    academicYear: r.academicYear,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
  }));
}

/** ترم جاری/انتخاب‌شده را برای اسنپ‌شات و کنترل درس THESIS برمی‌گرداند. */
export async function termInfo(termId: number): Promise<{ id: number; academicYear: number | null; title: string } | null> {
  const [t] = await db
    .select({ id: academic_terms.id, academicYear: academic_terms.academicYear, title: academic_terms.title })
    .from(academic_terms)
    .where(eq(academic_terms.id, termId))
    .limit(1);
  return t ?? null;
}
