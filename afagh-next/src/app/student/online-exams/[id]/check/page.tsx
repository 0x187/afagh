import { notFound } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { course_offerings, courses, enrollments, online_exam_defs, online_exam_offerings } from '@/db/schema';
import { getSessionUser, getStudentByUser } from '@/lib/auth';
import { resolveRunPolicy } from '@/lib/online-exam-integrity';
import { universityMismatch } from '@/lib/online-exam-access';
import CheckClient from './CheckClient';

export const dynamic = 'force-dynamic';

/**
 * پیش‌پرواز آزمون: تست دستگاه، تشخیص SEB، تست وب‌کم، و دانلود کانفیگ.
 *
 * چرا صفحهٔ جدا و نه مودال داخل رانر: در حالت STRICT دانشجو باید **قبل** از
 * شروع تلاش بفهمد که در مرورگر عادی نمی‌تواند آزمون بدهد. اگر این را بعد از
 * شروع بفهمد، زمان آزمونش می‌سوزد.
 */
export default async function CheckPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return null;
  const me = await getStudentByUser(user.id);
  if (!me) return null;

  const { id } = await params;
  const examId = Number(id);
  if (!Number.isFinite(examId) || examId <= 0) notFound();

  const [row] = await db.select({
    id: online_exam_defs.id,
    title: online_exam_defs.title,
    status: online_exam_defs.status,
    durationMinutes: online_exam_defs.durationMinutes,
    lockdownLevel: online_exam_defs.lockdownLevel,
    webcamRequired: online_exam_defs.webcamRequired,
    webcamIntervalSeconds: online_exam_defs.webcamIntervalSeconds,
    offeringId: online_exam_defs.offeringId,
    examUniversityId: online_exam_defs.universityId,
    offeringUniversityId: course_offerings.universityId,
    courseTitle: courses.title,
  })
    .from(online_exam_defs)
    .innerJoin(course_offerings, eq(course_offerings.id, online_exam_defs.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(eq(online_exam_defs.id, examId))
    .limit(1);

  if (!row) notFound();

  // 🔒 مرز دانشگاه: حتی با ثبت‌نامِ متقاطع، صفحهٔ پیش‌پرواز آزمونِ دانشگاه دیگر باز نمی‌شود.
  if (universityMismatch(me.universityId, row.examUniversityId ?? row.offeringUniversityId)) notFound();

  const [enr] = await db.select({ id: enrollments.id })
    .from(enrollments)
    .innerJoin(online_exam_offerings, eq(online_exam_offerings.offeringId, enrollments.offeringId))
    .where(and(eq(enrollments.studentId, me.id), eq(online_exam_offerings.examId, examId)))
    .limit(1);

  if (!enr) {
    return (
      <div className="mx-auto max-w-lg p-6" dir="rtl">
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">
          شما در درس «{row.courseTitle}» ثبت‌نام نشده‌اید.
        </div>
      </div>
    );
  }

  const policy = resolveRunPolicy({
    lockdownLevel: row.lockdownLevel,
    webcamRequired: row.webcamRequired,
    webcamIntervalSeconds: row.webcamIntervalSeconds,
  });

  return (
    <CheckClient
      exam={{
        id: row.id,
        title: row.title,
        courseTitle: row.courseTitle,
        status: row.status,
        durationMinutes: row.durationMinutes,
      }}
      policy={policy}
    />
  );
}
