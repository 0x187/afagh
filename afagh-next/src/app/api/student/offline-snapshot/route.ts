import { NextResponse } from 'next/server';
import { and, eq, inArray } from 'drizzle-orm';
import { db, withUserRls } from '@/db';
import {
  academic_terms,
  classrooms,
  course_offerings,
  courses,
  enrollments,
  schedules,
  staff,
  users,
} from '@/db/schema';
import { getSessionUser, getStudentByUser } from '@/lib/auth';
import { getTermScope } from '@/lib/term-scope';
import { toShamsi } from '@/lib/shamsi';
import {
  OFFLINE_SNAPSHOT_VERSION,
  buildOfflineExams,
  type OfflineSnapshot,
  type OfflineSnapshotClass,
  type OfflineSnapshotCourse,
  type OfflineSnapshotExam,
  type OfflineWeekType,
} from '@/lib/offline-snapshot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DAY_NAMES = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];

/** همان قواعد صفحهٔ برنامهٔ هفتگی: `weekPattern` اصلی است و `scheduleType` جایگزین قدیمی */
function classWeekType(
  weekPattern: string | null | undefined,
  scheduleType?: string | null | undefined,
): OfflineWeekType {
  const wp = String(weekPattern ?? '').toUpperCase();
  if (wp === 'EVEN') return 'EVEN';
  if (wp === 'ODD') return 'ODD';
  const st = String(scheduleType ?? '').toUpperCase();
  if (st === 'EVEN') return 'EVEN';
  if (st === 'ODD') return 'ODD';
  return 'ALL';
}

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * GET /api/student/offline-snapshot
 *
 * اسنپ‌شاتِ فقط‌خواندنیِ دروس منتخب، برنامهٔ هفتگی و آزمون‌های ترمِ مؤثرِ دانشجو
 * برای نمایش در حالت آفلاین. فقط نشستِ دانشجو مجاز است و دادهٔ کاربر دیگری
 * برگردانده نمی‌شود. هیچ نوشتنی در این مسیر انجام نمی‌شود.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: 'برای همگام‌سازی محتوای آفلاین باید وارد سامانه شوید.' },
      { status: 401, headers: NO_STORE },
    );
  }
  if (!user.roles.includes('STUDENT')) {
    return NextResponse.json(
      { ok: false, error: 'محتوای آفلاین فقط برای کارتابل دانشجو در دسترس است.' },
      { status: 403, headers: NO_STORE },
    );
  }

  try {
    const me = await getStudentByUser(user.id);
    if (!me) {
      return NextResponse.json(
        { ok: false, error: 'پروندهٔ دانشجویی یافت نشد.' },
        { status: 404, headers: NO_STORE },
      );
    }

    const termScope = await getTermScope(me.universityId);
    const termId =
      termScope.effectiveId ?? termScope.terms.find((t) => t.isEffectiveCurrent)?.id ?? null;
    const term = termId
      ? ((await db
          .select({ id: academic_terms.id, title: academic_terms.title, termCode: academic_terms.termCode })
          .from(academic_terms)
          .where(eq(academic_terms.id, termId))
          .limit(1))[0] ?? null)
      : null;

    let coursesOut: OfflineSnapshotCourse[] = [];

    if (term) {
      const studentEnrollments = await db
        .select({
          offeringId: enrollments.offeringId,
          status: enrollments.status,
          code: courses.code,
          title: courses.title,
          units: courses.units,
          courseType: courses.courseType,
          professorId: course_offerings.professorId,
        })
        .from(enrollments)
        .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
        .innerJoin(courses, eq(courses.id, course_offerings.courseId))
        .where(
          and(
            eq(enrollments.studentId, me.id),
            eq(course_offerings.termId, term.id),
            inArray(enrollments.status, ['REGISTERED', 'FINALIZED', 'WAITLISTED', 'PENDING_COUNCIL']),
          ),
        );

      const offeringIds = [...new Set(studentEnrollments.map((e) => e.offeringId))];
      const professorIds = [
        ...new Set(studentEnrollments.map((e) => e.professorId).filter((v): v is number => v != null)),
      ];

      const [profUsers, rawSchedules] = await Promise.all([
        professorIds.length > 0
          ? db
              .select({ staffId: staff.id, firstName: users.firstName, lastName: users.lastName })
              .from(staff)
              .innerJoin(users, eq(users.id, staff.userId))
              .where(inArray(staff.id, professorIds))
          : Promise.resolve([] as { staffId: number; firstName: string | null; lastName: string | null }[]),
        offeringIds.length > 0
          ? withUserRls(user.id, (tx) =>
              tx.select({
                offeringId: schedules.offeringId,
                scheduleType: schedules.scheduleType,
                weekPattern: schedules.weekPattern,
                dayOfWeek: schedules.dayOfWeek,
                examDate: schedules.examDate,
                startTime: schedules.startTime,
                endTime: schedules.endTime,
                roomName: classrooms.name,
                buildingName: classrooms.buildingName,
              })
              .from(schedules)
              .innerJoin(course_offerings, eq(course_offerings.id, schedules.offeringId))
              .leftJoin(classrooms, eq(classrooms.id, schedules.roomId))
              .where(and(eq(course_offerings.termId, term.id), inArray(schedules.offeringId, offeringIds))),
            )
          : Promise.resolve(
              [] as {
                offeringId: number;
                scheduleType: string;
                weekPattern: string | null;
                dayOfWeek: number | null;
                examDate: string | null;
                startTime: string;
                endTime: string;
                roomName: string | null;
                buildingName: string | null;
              }[],
            ),
      ]);

      const profMap = new Map<number, string>();
      for (const p of profUsers) {
        profMap.set(p.staffId, `${p.firstName || ''} ${p.lastName || ''}`.trim());
      }

      const schedMap = new Map<number, { classes: OfflineSnapshotClass[]; exam?: OfflineSnapshotExam }>();
      for (const s of rawSchedules) {
        if (!schedMap.has(s.offeringId)) schedMap.set(s.offeringId, { classes: [] });
        const entry = schedMap.get(s.offeringId)!;
        if (s.scheduleType === 'EXAM' && s.examDate) {
          const examDate = String(s.examDate);
          entry.exam = {
            examDate,
            examDateLabel: toShamsi(examDate),
            startTime: s.startTime.slice(0, 5),
            endTime: s.endTime.slice(0, 5),
            room: s.roomName || '',
          };
        } else if (s.scheduleType !== 'EXAM' && s.dayOfWeek != null) {
          entry.classes.push({
            dayOfWeek: s.dayOfWeek,
            dayName: DAY_NAMES[s.dayOfWeek] || `روز ${s.dayOfWeek}`,
            startTime: s.startTime.slice(0, 5),
            endTime: s.endTime.slice(0, 5),
            room: s.roomName || '',
            building: s.buildingName || '',
            weekType: classWeekType(s.weekPattern, s.scheduleType),
          });
        }
      }

      coursesOut = studentEnrollments.map((e) => {
        const s = schedMap.get(e.offeringId);
        const classes = (s?.classes || [])
          .slice()
          .sort(
            (a, b) =>
              (a.dayOfWeek ?? 7) - (b.dayOfWeek ?? 7) || a.startTime.localeCompare(b.startTime),
          );
        return {
          code: e.code,
          title: e.title,
          units: Number(e.units || 0),
          courseType: e.courseType || 'تخصصی',
          professor: e.professorId ? profMap.get(e.professorId) || 'نامشخص' : 'نامشخص',
          status: e.status,
          classes,
          exam: s?.exam ?? null,
        };
      });
    }

    const snapshot: OfflineSnapshot = {
      version: OFFLINE_SNAPSHOT_VERSION,
      generatedAt: new Date().toISOString(),
      student: {
        name: user.name || '',
        studentCode: me.studentCode || '',
      },
      term: term ? { title: term.title, termCode: term.termCode } : null,
      courses: coursesOut,
      exams: buildOfflineExams(coursesOut),
    };

    return NextResponse.json(snapshot, { headers: NO_STORE });
  } catch (err: unknown) {
    try {
      const { createLogger } = await import('@/lib/logger');
      createLogger({ mod: 'student-offline-snapshot' }).error('offline_snapshot_failed', {
        error: String((err as { message?: string } | null)?.message ?? err),
      });
    } catch {
      /* ignore */
    }
    return NextResponse.json(
      { ok: false, error: 'تهیهٔ محتوای آفلاین ناموفق بود. کمی بعد دوباره تلاش کنید.' },
      { status: 500, headers: NO_STORE },
    );
  }
}
