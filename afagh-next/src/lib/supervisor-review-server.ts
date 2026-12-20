import 'server-only';

import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings,
  courses,
  enrollment_supervisor_reviews,
  enrollments,
  staff,
  students,
  users,
} from '@/db/schema';
import {
  canReviewerActOnEnrollment,
  canTransitionSupervisorReview,
  normalizeSupervisorReviewStatus,
  validateSupervisorReviewComment,
  validateSupervisorReviewInput,
  type SupervisorReviewStatus,
} from '@/lib/supervisor-review-core';

export type SupervisorReviewRow = {
  id: number;
  enrollmentId: number;
  universityId: number;
  reviewerUserId: number;
  reviewerName: string | null;
  status: SupervisorReviewStatus;
  comment: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  studentId: number;
  studentCode: string;
  studentName: string | null;
  courseTitle: string | null;
  courseCode: string | null;
  groupNumber: number | null;
  professorName: string | null;
  termId: number | null;
};

export type ListSupervisorReviewsFilters = {
  universityId?: number | null;
  status?: string | null;
  professorName?: string | null;
  studentQuery?: string | null;
  limit?: number;
};

function toInt(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function getEnrollmentScope(enrollmentId: number) {
  const [row] = await db
    .select({
      id: enrollments.id,
      universityId: course_offerings.universityId,
      studentUserId: students.userId,
      offeringProfessorId: course_offerings.professorId,
    })
    .from(enrollments)
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .where(eq(enrollments.id, enrollmentId))
    .limit(1);
  return row ?? null;
}

export async function getReviewForEnrollment(enrollmentId: number) {
  const eid = toInt(enrollmentId);
  if (!eid) return null;
  const [row] = await db
    .select()
    .from(enrollment_supervisor_reviews)
    .where(eq(enrollment_supervisor_reviews.enrollmentId, eid))
    .limit(1);
  return row ?? null;
}

export async function listReviews(filters: ListSupervisorReviewsFilters = {}): Promise<SupervisorReviewRow[]> {
  const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500);

  const conditions = [] as ReturnType<typeof eq>[];
  const uni = toInt(filters.universityId);
  if (uni) conditions.push(eq(enrollment_supervisor_reviews.universityId, uni));

  const st = normalizeSupervisorReviewStatus(filters.status);
  if (st) conditions.push(eq(enrollment_supervisor_reviews.status, st));

  const profQ = String(filters.professorName ?? '').trim();
  const studentQ = String(filters.studentQuery ?? '').trim();

  const rows = await db
    .select({
      id: enrollment_supervisor_reviews.id,
      enrollmentId: enrollment_supervisor_reviews.enrollmentId,
      universityId: enrollment_supervisor_reviews.universityId,
      reviewerUserId: enrollment_supervisor_reviews.reviewerUserId,
      reviewerFirstName: sql<string | null>`ru_person."firstName"`,
      reviewerLastName: sql<string | null>`ru_person."lastName"`,
      status: enrollment_supervisor_reviews.status,
      comment: enrollment_supervisor_reviews.comment,
      createdAt: enrollment_supervisor_reviews.createdAt,
      updatedAt: enrollment_supervisor_reviews.updatedAt,
      studentId: students.id,
      studentCode: students.studentCode,
      studentFirstName: sql<string | null>`stu_person."firstName"`,
      studentLastName: sql<string | null>`stu_person."lastName"`,
      courseTitle: courses.title,
      courseCode: courses.code,
      groupNumber: course_offerings.groupNumber,
      professorFirstName: sql<string | null>`prof_person."firstName"`,
      professorLastName: sql<string | null>`prof_person."lastName"`,
      termId: course_offerings.termId,
    })
    .from(enrollment_supervisor_reviews)
    .innerJoin(enrollments, eq(enrollments.id, enrollment_supervisor_reviews.enrollmentId))
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .innerJoin(users, eq(users.id, students.userId))
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .leftJoin(sql`persons as stu_person`, sql`stu_person.id = ${users.personId}`)
    .leftJoin(sql`users as ru`, sql`ru.id = ${enrollment_supervisor_reviews.reviewerUserId}`)
    .leftJoin(sql`persons as ru_person`, sql`ru_person.id = ru."personId"`)
    .leftJoin(staff, eq(staff.id, course_offerings.professorId))
    .leftJoin(sql`users as prof_u`, sql`prof_u.id = ${staff.userId}`)
    .leftJoin(sql`persons as prof_person`, sql`prof_person.id = prof_u."personId"`)
    .where(
      and(
        ...conditions,
        profQ
          ? sql`concat_ws(' ', prof_person."firstName", prof_person."lastName") ilike ${'%' + profQ + '%'}`
          : undefined,
        studentQ
          ? or(
              sql`concat_ws(' ', stu_person."firstName", stu_person."lastName") ilike ${'%' + studentQ + '%'}`,
              ilike(students.studentCode, `%${studentQ}%`),
            )
          : undefined,
      ),
    )
    .orderBy(desc(enrollment_supervisor_reviews.updatedAt), desc(enrollment_supervisor_reviews.id))
    .limit(limit);

  return rows.map((r) => {
    const status = normalizeSupervisorReviewStatus(r.status) ?? 'SUBMITTED';
    const nameOf = (fn: string | null, ln: string | null) => {
      const full = `${fn ?? ''} ${ln ?? ''}`.trim();
      return full || null;
    };
    return {
      id: r.id,
      enrollmentId: r.enrollmentId,
      universityId: r.universityId,
      reviewerUserId: r.reviewerUserId,
      reviewerName: nameOf(r.reviewerFirstName as string | null, r.reviewerLastName as string | null),
      status,
      comment: r.comment ?? null,
      createdAt: r.createdAt ?? null,
      updatedAt: r.updatedAt ?? null,
      studentId: r.studentId,
      studentCode: r.studentCode,
      studentName: nameOf(r.studentFirstName as string | null, r.studentLastName as string | null),
      courseTitle: r.courseTitle ?? null,
      courseCode: r.courseCode ?? null,
      groupNumber: r.groupNumber ?? null,
      professorName: nameOf(r.professorFirstName as string | null, r.professorLastName as string | null),
      termId: r.termId ?? null,
    } satisfies SupervisorReviewRow;
  });
}

export type SubmitReviewInput = {
  enrollmentId: number;
  comment?: string | null;
  /** وضعیت اولیه؛ پیش‌فرض SUBMITTED */
  status?: SupervisorReviewStatus;
};

export type ActionActor = {
  userId: number;
  universityId: number | null;
  roles: string[];
};

type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

/**
 * ثبت/به‌روزرسانی بازبینی برای یک enrollment (upsert روی enrollmentId).
 * - اگر بازبینی وجود ندارد: ایجاد با وضعیت داده‌شده (پیش‌فرض SUBMITTED).
 * - اگر وجود دارد: وضعیت و توضیح به‌روزرسانی می‌شود (با بررسی گذار).
 */
export async function submitReview(
  actor: ActionActor,
  input: SubmitReviewInput,
): Promise<ActionResult<{ id: number }>> {
  const parsed = validateSupervisorReviewInput({
    enrollmentId: input.enrollmentId,
    status: input.status ?? 'SUBMITTED',
    comment: input.comment ?? null,
  });
  if (!parsed.ok) return fail(parsed.error);

  const scope = await getEnrollmentScope(parsed.value.enrollmentId);
  if (!scope) return fail('ثبت‌نام یافت نشد.');

  if (!canReviewerActOnEnrollment({
    reviewerUniversityId: actor.universityId,
    enrollmentUniversityId: scope.universityId,
  })) {
    return fail('دسترسی مجاز نیست: ثبت‌نام متعلق به دانشگاه شما نیست.');
  }

  const existing = await getReviewForEnrollment(parsed.value.enrollmentId);
  const now = new Date();

  if (existing) {
    const from = normalizeSupervisorReviewStatus(existing.status) ?? 'SUBMITTED';
    const to = parsed.value.status;
    if (from !== to && !canTransitionSupervisorReview(from, to)) {
      return fail('گذار وضعیت مجاز نیست.');
    }
    // when status unchanged, still allow comment update but validate comment against current status
    const commentCheck = validateSupervisorReviewComment(parsed.value.comment, to);
    if (!commentCheck.ok) return fail(commentCheck.error);

    const [updated] = await db
      .update(enrollment_supervisor_reviews)
      .set({
        status: to,
        comment: commentCheck.value,
        reviewerUserId: actor.userId,
        updatedAt: now,
      })
      .where(eq(enrollment_supervisor_reviews.id, existing.id))
      .returning({ id: enrollment_supervisor_reviews.id });
    return { ok: true, data: { id: updated?.id ?? existing.id } };
  }

  const [inserted] = await db
    .insert(enrollment_supervisor_reviews)
    .values({
      enrollmentId: parsed.value.enrollmentId,
      universityId: scope.universityId!,
      reviewerUserId: actor.userId,
      status: parsed.value.status,
      comment: parsed.value.comment,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: enrollment_supervisor_reviews.enrollmentId,
      set: {
        status: parsed.value.status,
        comment: parsed.value.comment,
        reviewerUserId: actor.userId,
        updatedAt: now,
      },
    })
    .returning({ id: enrollment_supervisor_reviews.id });

  return { ok: true, data: { id: inserted?.id ?? 0 } };
}

export type UpdateReviewStatusInput = {
  enrollmentId: number;
  status: SupervisorReviewStatus;
  comment?: string | null;
};

/**
 * تغییر وضعیت بازبینی موجود (با بررسی گذار وضعیت و الزام توضیح).
 */
export async function updateReviewStatus(
  actor: ActionActor,
  input: UpdateReviewStatusInput,
): Promise<ActionResult<{ id: number }>> {
  const parsed = validateSupervisorReviewInput({
    enrollmentId: input.enrollmentId,
    status: input.status,
    comment: input.comment ?? null,
  });
  if (!parsed.ok) return fail(parsed.error);

  const scope = await getEnrollmentScope(parsed.value.enrollmentId);
  if (!scope) return fail('ثبت‌نام یافت نشد.');

  if (!canReviewerActOnEnrollment({
    reviewerUniversityId: actor.universityId,
    enrollmentUniversityId: scope.universityId,
  })) {
    return fail('دسترسی مجاز نیست: ثبت‌نام متعلق به دانشگاه شما نیست.');
  }

  const existing = await getReviewForEnrollment(parsed.value.enrollmentId);
  if (!existing) return fail('بازبینی برای این ثبت‌نام یافت نشد. ابتدا ثبت کنید.');

  const from = normalizeSupervisorReviewStatus(existing.status) ?? 'SUBMITTED';
  const to = parsed.value.status;
  if (from === to) {
    // allow updating comment only
    const commentCheck = validateSupervisorReviewComment(parsed.value.comment, to);
    if (!commentCheck.ok) return fail(commentCheck.error);
    const [updated] = await db
      .update(enrollment_supervisor_reviews)
      .set({ comment: commentCheck.value, reviewerUserId: actor.userId, updatedAt: new Date() })
      .where(eq(enrollment_supervisor_reviews.id, existing.id))
      .returning({ id: enrollment_supervisor_reviews.id });
    return { ok: true, data: { id: updated?.id ?? existing.id } };
  }

  if (!canTransitionSupervisorReview(from, to)) {
    return fail('گذار وضعیت مجاز نیست.');
  }

  const [updated] = await db
    .update(enrollment_supervisor_reviews)
    .set({
      status: to,
      comment: parsed.value.comment,
      reviewerUserId: actor.userId,
      updatedAt: new Date(),
    })
    .where(eq(enrollment_supervisor_reviews.id, existing.id))
    .returning({ id: enrollment_supervisor_reviews.id });

  return { ok: true, data: { id: updated?.id ?? existing.id } };
}

/**
 * خواندن وضعیت بازبینی برای چند enrollment (برای نمایش دانشجو).
 */
export async function getReviewsForEnrollments(enrollmentIds: number[]) {
  const ids = enrollmentIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length === 0) return [] as { enrollmentId: number; status: string; comment: string | null; updatedAt: Date | null }[];
  const rows = await db
    .select({
      enrollmentId: enrollment_supervisor_reviews.enrollmentId,
      status: enrollment_supervisor_reviews.status,
      comment: enrollment_supervisor_reviews.comment,
      updatedAt: enrollment_supervisor_reviews.updatedAt,
    })
    .from(enrollment_supervisor_reviews)
    .where(sql`${enrollment_supervisor_reviews.enrollmentId} in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
  return rows;
}

/** خلاصه وضعیت بازبینی برای دانشجو در یک ترم (برای نمایش در تأییدیه انتخاب واحد). */
export async function getSupervisorReviewSummaryForStudentTerm(studentId: number, termId: number) {
  const sid = toInt(studentId);
  const tid = toInt(termId);
  if (!sid || !tid) return { total: 0, latestStatus: null as string | null, latestComment: null as string | null };
  const rows = await db
    .select({
      status: enrollment_supervisor_reviews.status,
      comment: enrollment_supervisor_reviews.comment,
      updatedAt: enrollment_supervisor_reviews.updatedAt,
    })
    .from(enrollment_supervisor_reviews)
    .innerJoin(enrollments, eq(enrollments.id, enrollment_supervisor_reviews.enrollmentId))
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .where(and(eq(enrollments.studentId, sid), eq(course_offerings.termId, tid)))
    .orderBy(desc(enrollment_supervisor_reviews.updatedAt))
    .limit(20);
  if (rows.length === 0) return { total: 0, latestStatus: null as string | null, latestComment: null as string | null };
  return { total: rows.length, latestStatus: rows[0].status ?? null, latestComment: rows[0].comment ?? null };
}
