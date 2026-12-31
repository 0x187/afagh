import 'server-only';

import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { course_offerings, online_exam_defs, staff } from '@/db/schema';
import { getStaffByUser, type SessionUser } from '@/lib/auth';
import { canActOnUniversity } from '@/lib/university-scope';
import { pickExamBankOwnerStaffId } from '@/lib/online-exam-wave1-policy';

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
 * استاد یکی از ارائه‌های متصل به این آزمون است؟
 * برای آزمون مشترک (چند ارائه) هر استادِ هر گروه به آزمون دسترسی دارد.
 */
export async function professorOfExam(staffId: number, examId: number): Promise<boolean> {
  const res = await db.execute(sql`
    select 1
    from "online_exam_offerings" eo
    join "course_offerings" o on o."id" = eo."offeringId"
    where eo."examId" = ${examId}
      and (
        o."professorId" = ${staffId}
        or exists (select 1 from "offering_professors" op
                   where op."offeringId" = o."id" and op."staffId" = ${staffId})
      )
    limit 1
  `);
  return (res.rows?.length ?? 0) > 0;
}

/** شناسهٔ ارائه‌های متصل به آزمون (آزمون مشترک). */
export async function examOfferingIds(examId: number): Promise<number[]> {
  const res = await db.execute(sql`
    select "offeringId" from "online_exam_offerings" where "examId" = ${examId}
  `);
  return (res.rows as { offeringId: number }[]).map(r => Number(r.offeringId));
}

/**
 * دانشگاهِ مؤثرِ یک آزمون — منبع حقیقت «ارائه» است، نه ستونِ قابلِ کهنه‌شدنِ آزمون.
 *
 * چرا: `online_exam_defs.universityId` هنگام ساخت از ارائه کپی می‌شود؛ اما
 * آزمون‌های قدیمی (پیش از چنددانشگاهی‌شدن) NULL دارند. اگر فقط به ستون آزمون
 * تکیه کنیم، آن آزمون‌ها از قید دانشگاه خارج می‌شوند (fail-open). این‌جا اگر
 * ستون آزمون خالی بود، دانشگاهِ ارائه جایگزین می‌شود.
 *
 * تقدم عمدی: مقدار غیرتهیِ خودِ آزمون اول می‌آید تا اگر عمداً برای آزمون
 * دانشگاهی متفاوت ثبت شده باشد، همان معیار بماند؛ در نبود آن، ارائه.
 */
export async function resolveExamUniversityId(exam: {
  universityId: number | null;
  offeringId: number;
}): Promise<number | null> {
  if (exam.universityId != null) return exam.universityId;
  const [offering] = await db
    .select({ universityId: course_offerings.universityId })
    .from(course_offerings)
    .where(eq(course_offerings.id, exam.offeringId))
    .limit(1);
  return offering?.universityId ?? null;
}

export { universityMismatch } from './online-exam-scope';

/**
 * استادِ مالکِ بانکِ استخرهای یک آزمون: استاد اصلیِ ارائهٔ مبنا (وگرنه null).
 * استخرهای تصادفی فقط از بانک همین استاد کشیده می‌شوند — هرگز از سؤالات
 * پیش‌نویس/خصوصی همکارانِ دیگر.
 */
/**
 * سیاست «بانک مشترک در درس چنداستاده» (چند استاد برای یک درس/آزمون مشترک):
 *
 *   ۱) بانک سؤال هر استاد خصوصی است؛ هیچ استادی بانک همکار را نمی‌بیند/ویرایش نمی‌کند.
 *   ۲) منبع استخر تصادفی هر آزمون «بانکِ مالکِ آزمون» است:
 *        • سازندهٔ آزمون، اگر استادِ یکی از ارائه‌های همان آزمون باشد (اصلی یا مشترک)؛
 *        • در غیر این صورت (آزمون ساختهٔ مدیر/کارشناس یا سازندهٔ بدون نقش استادِ این درس)
 *          استاد اصلی ارائهٔ آزمون.
 *      این مقدار قطعی و مستقل از این است که چه کسی انتشار می‌دهد؛ پس استخر آزمون
 *      بین دو استاد جابه‌جا نمی‌شود.
 *   ۳) سؤال ثابت (دستی) را هر استاد فقط از بانک خودش اضافه می‌کند؛ محدودیت مالکیت
 *      در `addExamQuestionsAction` جداگانه اعمال می‌شود.
 */
export async function resolveExamBankOwnerStaffId(
  exam: { id?: number | null; offeringId: number; createdByUserId?: number | null },
): Promise<number | null> {
  // ۱) سازندهٔ آزمون اگر استاد یکی از ارائه‌های همین آزمون باشد
  let creatorStaffId: number | null = null;
  let creatorIsExamProfessor = false;
  if (exam.createdByUserId && exam.id != null) {
    const [creator] = await db
      .select({ staffId: staff.id })
      .from(staff)
      .where(eq(staff.userId, exam.createdByUserId))
      .limit(1);
    if (creator) {
      creatorStaffId = creator.staffId;
      creatorIsExamProfessor = await professorOfExam(creator.staffId, exam.id);
    }
  }
  // ۲) استاد اصلی ارائهٔ آزمون
  const [offering] = await db
    .select({ professorId: course_offerings.professorId })
    .from(course_offerings)
    .where(eq(course_offerings.id, exam.offeringId))
    .limit(1);
  return pickExamBankOwnerStaffId({
    creatorStaffId,
    creatorIsExamProfessor,
    primaryProfessorId: offering?.professorId ?? null,
  });
}

export { examContentLockedForPrivileged, examWindowEnded } from './online-exam-content-lock';

/**
 * دسترسی به آزمون: مدیر/آموزش همه؛ استاد فقط آزمون درس خودش.
 * خطا پرتاب می‌کند تا هم اکشن‌ها و هم صفحه‌ها یک مسیر داشته باشند.
 *
 * 🔒 قید دانشگاه: مدیر/کارشناس فقط آزمونِ دانشگاه‌های مجازِ خودش را می‌بیند.
 * دانشگاهِ مؤثر از خودِ آزمون یا (در نبود آن) از ارائه گرفته می‌شود تا
 * آزمون‌های قدیمیِ بدون `universityId` هم از قید خارج نشوند.
 */
export async function loadExamForUser(user: SessionUser, examId: number) {
  const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
  if (!exam) throw new Error('آزمون پیدا نشد.');
  const scopeUniversityId = await resolveExamUniversityId(exam);
  if (scopeUniversityId != null) {
    const allowed = await canActOnUniversity(scopeUniversityId).catch(() => false);
    if (!allowed) throw new Error('این آزمون به دانشگاه دیگری تعلق دارد.');
  }
  if (!isPrivileged(user)) {
    const staff = await getStaffByUser(user.id);
    if (!staff) throw new Error('پروندهٔ استاد پیدا نشد.');
    const own = await professorOfExam(staff.id, exam.id);
    if (!own) throw new Error('این آزمون مربوط به درس شما نیست.');
  }
  return exam;
}
