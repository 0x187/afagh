import { and, eq, inArray } from 'drizzle-orm';
import { db, withUserRls } from '@/db';
import {
  academic_terms,
  classrooms,
  course_offerings,
  courses,
  degree_level_configs,
  enrollments,
  majors,
  schedules,
  staff,
  universities,
  users,
} from '@/db/schema';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { getTermScope, listTermsForUniversity, termOrdinalForEntry } from '@/lib/term-scope';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getSetting } from '@/lib/settings';
import { assertWindowOpen } from '@/lib/term-windows';
import ScheduleClient, { type StudentScheduleCourse } from './ScheduleClient';

export const dynamic = 'force-dynamic';

const DAY_NAMES = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];

type StudentWeekType = 'ALL' | 'EVEN' | 'ODD';

function classWeekType(
  weekPattern: string | null | undefined,
  scheduleType?: string | null | undefined,
): StudentWeekType {
  // منبع اصلیِ الگوی هفته `weekPattern` است؛ برای داده‌های قدیمی که فقط
  // `scheduleType` مقدار ODD/EVEN داشت، همان مقدار جایگزین می‌شود.
  const wp = String(weekPattern ?? '').toUpperCase();
  if (wp === 'EVEN') return 'EVEN';
  if (wp === 'ODD') return 'ODD';
  const st = String(scheduleType ?? '').toUpperCase();
  if (st === 'EVEN') return 'EVEN';
  if (st === 'ODD') return 'ODD';
  return 'ALL';
}

export default async function StudentSchedulePage() {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return <p className="card p-6 text-center text-slate-500">پروندهٔ دانشجویی یافت نشد.</p>;

  const termScope = await getTermScope(me.universityId);
  const filteredTerm = termScope.selectedId
    ? termScope.terms.find(t => t.id === termScope.selectedId) ?? null
    : null;
  // وقتی فیلتر «همهٔ نیمسال‌ها» است، ترمِ مؤثرِ جاری مبنا می‌شود (نه ستونِ
  // isCurrent که روی ترم‌های بازسازیشده صفر است) — دانشجو بدون کلیکِ اضافه
  // برنامهٔ نیمسال جاری را می‌بیند و از سوییچر هم بقیهٔ ترم‌ها را انتخاب می‌کند.
  const termId = filteredTerm?.id ?? termScope.effectiveId ?? null;
  const term = termId
    ? ((await db.select().from(academic_terms).where(eq(academic_terms.id, termId)).limit(1))[0] ?? null)
    : null;

  // شمارهٔ ترم تحصیلی بر مبنای ورودی (نه ستونِ currentTermNo که برای
  // بعضی ورودی‌های قدیمی ۱ مانده است) — جایگاهِ ترمِ نمایشی نسبت به ترمِ ورود.
  const ordinalTerms = await listTermsForUniversity(me.universityId, { limit: null }).catch(() => []);
  const termOrdinal = term
    ? termOrdinalForEntry({
        entryYear: me.entryYear,
        entryTerm: me.entryTerm,
        terms: ordinalTerms,
        targetTermCode: term.termCode,
      })
    : null;
  const [major] = me.majorId ? await db.select().from(majors).where(eq(majors.id, me.majorId)).limit(1) : [null];
  const [degree] = me.degreeLevelId ? await db.select().from(degree_level_configs).where(eq(degree_level_configs.id, me.degreeLevelId)).limit(1) : [null];

  const [studentUniversity] = me.universityId
    ? await db
        .select({ title: universities.title, logoUrl: universities.logoUrl })
        .from(universities)
        .where(eq(universities.id, me.universityId))
        .limit(1)
    : [null];
  const currentUniversity = studentUniversity ? null : await getCurrentUniversity().catch(() => null);
  const universityTitle = studentUniversity?.title ?? currentUniversity?.title ?? 'دانشگاه آفاق ارومیه';
  const logoUrl = studentUniversity?.logoUrl
    || currentUniversity?.logoUrl
    || (await getSetting('UNIVERSITY_LOGO').catch(() => ''))
    || null;

  const studentEnrollments = term
    ? await withUserRls(user.id, (tx) =>
        tx.select({
          enrollmentId: enrollments.id,
          offeringId: enrollments.offeringId,
          status: enrollments.status,
          gradeValue: enrollments.gradeValue,
          courseId: course_offerings.courseId,
          code: courses.code,
          title: courses.title,
          units: courses.units,
          courseType: courses.courseType,
          group: course_offerings.groupNumber,
          professorId: course_offerings.professorId,
          enrolledCount: course_offerings.enrolledCount,
          capacity: course_offerings.capacity,
          sharedScheduleGroupKey: course_offerings.sharedScheduleGroupKey,
        })
        .from(enrollments)
        .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
        .innerJoin(courses, eq(courses.id, course_offerings.courseId))
        .where(
          and(
            eq(enrollments.studentId, me.id),
            eq(course_offerings.termId, term.id),
            inArray(enrollments.status, ['REGISTERED', 'FINALIZED', 'WAITLISTED', 'PENDING_COUNCIL'])
          )
        ),
      )
    : [];

  const offeringIds = [...new Set(studentEnrollments.map(e => e.offeringId))];
  const professorIds = [...new Set(studentEnrollments.map(e => e.professorId).filter((v): v is number => v != null))];
  const [profUsers, rawSchedules] = await Promise.all([
    professorIds.length > 0
      ? db
        .select({
          staffId: staff.id,
          firstName: users.firstName,
          lastName: users.lastName,
        })
        .from(staff)
        .innerJoin(users, eq(users.id, staff.userId))
        .where(inArray(staff.id, professorIds))
      : Promise.resolve([]),
    term && offeringIds.length > 0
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
        .where(
          and(
            eq(course_offerings.termId, term.id),
            inArray(schedules.offeringId, offeringIds)
          )
        ),
      )
      : Promise.resolve([]),
  ]);

  const profMap = new Map<number, string>();
  for (const p of profUsers) {
    profMap.set(p.staffId, `${p.firstName || ''} ${p.lastName || ''}`.trim());
  }

  const schedMap = new Map<
    number,
    {
      classes: { dayOfWeek: number; dayName: string; startTime: string; endTime: string; room: string; building: string; weekType: StudentWeekType }[];
      exam?: { examDate: string; startTime: string; endTime: string; room?: string };
    }
  >();

  for (const s of rawSchedules) {
    if (!schedMap.has(s.offeringId)) schedMap.set(s.offeringId, { classes: [] });
    const entry = schedMap.get(s.offeringId)!;

    if (s.scheduleType === 'EXAM' && s.examDate) {
      entry.exam = {
        examDate: String(s.examDate),
        startTime: s.startTime.slice(0, 5),
        endTime: s.endTime.slice(0, 5),
        // سالن فقط اگر واقعاً تخصیص یافته باشد؛ پیش‌تر به‌صورت پیش‌فرض
        // «سالن امتحانات مرکزی» نمایش داده می‌شد حتی وقتی تخصیصی نبود.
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

  const dropWindow = term
    ? await assertWindowOpen({ universityId: me.universityId, termId: term.id, kind: 'DROP_ADD', audience: 'STUDENT' })
    : { ok: false as const, reason: 'NO_TERM', message: 'نیمسال مشخص نیست.' };
  const canDropCourses = dropWindow.ok;

  const coursesList: StudentScheduleCourse[] = studentEnrollments.map(e => {
    const s = schedMap.get(e.offeringId);
    return {
      enrollmentId: e.enrollmentId,
      offeringId: e.offeringId,
      code: e.code,
      title: e.title,
      units: Number(e.units || 0),
      courseType: e.courseType || 'تخصصی',
      group: e.group,
      status: e.status,
      professor: e.professorId ? profMap.get(e.professorId) || 'نامشخص' : 'نامشخص',
      enrolledCount: e.enrolledCount ?? null,
      capacity: e.capacity ?? null,
      sharedScheduleGroupKey: e.sharedScheduleGroupKey ?? null,
      classes: (s?.classes || []).map(c => ({ ...c })),
      exam: s?.exam || null,
    };
  });

  return (
    <div className="space-y-4">
      <ScheduleClient
        student={{
          name: `${user.name}`,
          studentCode: me.studentCode,
          majorName: major?.name || 'مهندسی کامپیوتر',
          degreeTitle: degree?.title || 'کارشناسی پیوسته',
          currentTermNo: (termOrdinal ?? me.currentTermNo ?? 1),
          entryYear: me.entryYear,
        }}
        term={{
          title: term?.title ?? 'نیمسال نامشخص',
          termCode: term?.termCode ?? '—',
        }}
        university={{
          title: universityTitle,
          logoUrl,
        }}
        courses={coursesList}
      />
    </div>
  );
}
