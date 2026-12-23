import 'server-only';
import { eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { course_modes, students } from '@/db/schema';
import { tuitionAppliesForMode, type CourseModeRow } from './finance-rules';

/**
 * گیت شمول شهریه (ماتریس ۱ — ستون «شهریهپرداز» کد‌های دوره).
 *
 * با تراکنش بیرونی هم کار میکند تا شارژ اتمیک بماند. خواندن کد دورهٔ
 * دانشجو + ردیف‌های course_modes دانشگاه جاری (سراسری هم دیده میشود) و
 * تصمیم با تابع خالص tuitionAppliesForMode (fail-closed مشمول).
 */
export async function tuitionAppliesForStudent(
  studentId: number,
  uniId: number | null,
  tx?: Pick<typeof db, 'select'>,
): Promise<{ applies: boolean; modeCode: string | null }> {
  const conn = tx ?? db;
  const [stu] = await conn
    .select({ studyingMode: students.studyingMode })
    .from(students)
    .where(eq(students.id, studentId))
    .limit(1);
  const modeCode = stu?.studyingMode ?? null;

  const rows = await conn
    .select({ code: course_modes.code, appliesTuition: course_modes.appliesTuition })
    .from(course_modes)
    .where(uniId ? or(eq(course_modes.universityId, uniId), isNull(course_modes.universityId)) : undefined);

  const applies = tuitionAppliesForMode(modeCode, rows as CourseModeRow[]);
  return { applies, modeCode };
}
