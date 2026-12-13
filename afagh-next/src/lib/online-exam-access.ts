import 'server-only';

import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { course_offerings, online_exam_defs } from '@/db/schema';
import { getStaffByUser, type SessionUser } from '@/lib/auth';
import { canActOnUniversity } from '@/lib/university-scope';

export const PRIVILEGED = ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'];
export const ALLOWED = [...PRIVILEGED, 'PROFESSOR'];

export const isPrivileged = (u: SessionUser) => u.roles.some(r => PRIVILEGED.includes(r));

/** استاد این ارائه است؟ (استاد اصلی یا یکی از اساتید مشترک) */
export async function offeringOfProfessor(staffId: number, offeringId: number): Promise<boolean> {
  const [own] = await db
    .select({ id: course_offerings.id })
    .from(course_offerings)
    .where(and(eq(course_offerings.id, offeringId), eq(course_offerings.professorId, staffId)))
    .limit(1);
  if (own) return true;
  const res = await db.execute(sql`
    select 1 from "offering_professors" op
    where op."offeringId" = ${offeringId} and op."staffId" = ${staffId}
    limit 1
  `);
  return (res.rows?.length ?? 0) > 0;
}

/**
 * دسترسی به آزمون: مدیر/آموزش همه؛ استاد فقط آزمون درس خودش.
 * خطا پرتاب می‌کند تا هم اکشن‌ها و هم صفحه‌ها یک مسیر داشته باشند.
 */
export async function loadExamForUser(user: SessionUser, examId: number) {
  const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
  if (!exam) throw new Error('آزمون پیدا نشد.');
  if (exam.universityId != null) {
    const allowed = await canActOnUniversity(exam.universityId).catch(() => false);
    if (!allowed) throw new Error('این آزمون به دانشگاه دیگری تعلق دارد.');
  }
  if (!isPrivileged(user)) {
    const staff = await getStaffByUser(user.id);
    if (!staff) throw new Error('پروندهٔ استاد پیدا نشد.');
    const own = await offeringOfProfessor(staff.id, exam.offeringId);
    if (!own) throw new Error('این آزمون مربوط به درس شما نیست.');
  }
  return exam;
}
