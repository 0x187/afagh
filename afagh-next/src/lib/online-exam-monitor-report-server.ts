import 'server-only';

import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings, offering_professors, online_exam_offerings, staff, users,
} from '@/db/schema';
import { getStaffByUser, type SessionUser } from '@/lib/auth';
import { ALLOWED, isPrivileged, loadExamForUser, resolveExamUniversityId } from '@/lib/online-exam-access';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import {
  buildMonitorReport,
  filterMonitorExamRows,
  parsePositiveFilterId,
  type MonitorExamFilter,
  type MonitorExamListRow,
  type MonitorReport,
  type MonitorReportExamInput,
  type MonitorReportStudentInput,
} from '@/lib/online-exam-monitor-report';

const toNum = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const toStr = (v: unknown): string | null => (v == null ? null : String(v));

const toIso = (v: unknown): string | null => {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};

const failMessage = (e: unknown): string => (e instanceof Error ? e.message : 'خواندن گزارش ناموفق بود.');

/** خطای دسترسی/دامنه ⇒ ۴۰۳؛ «پیدا نشد» ⇒ ۴۰۴؛ بقیه ⇒ ۴۰۰ (مثل مسیر تحلیل). */
const errorStatusFor = (msg: string): number => {
  if (
    msg.includes('دانشگاه دیگری')
    || msg.includes('درس شما نیست')
    || msg.includes('پروندهٔ استاد')
    || msg.includes('دسترسی')
  ) return 403;
  if (msg.includes('پیدا نشد')) return 404;
  return 400;
};

const hasAllowedRole = (user: SessionUser): boolean => ALLOWED.some(r => user.roles.includes(r));

// ═══════════════════════════ گزارش پایش یک آزمون ═══════════════════════════

export type GetExamMonitorReportResult =
  | { ok: true; report: MonitorReport }
  | { ok: false; error: string; status: number };

/**
 * گزارش پایش فقط-خواندنی یک آزمون.
 *
 * 🔒 دامنه: `loadExamForUser` مالکیت/نقش و دانشگاه مؤثر آزمون را می‌سنجد؛ سپس
 * رستر فقط از ثبت‌نامی‌های ارائه‌های متصل به همین آزمون و دانشجویان غیرمغایر با
 * دانشگاه مؤثر خوانده می‌شود (دفاع در عمق). هیچ INSERT/UPDATE/DELETE ندارد.
 */
export async function getExamMonitorReport(
  user: SessionUser,
  examId: number,
  options?: { now?: Date },
): Promise<GetExamMonitorReportResult> {
  if (!hasAllowedRole(user)) {
    return { ok: false, error: 'دسترسی مجاز نیست.', status: 403 };
  }
  if (!Number.isFinite(examId) || examId <= 0) {
    return { ok: false, error: 'شناسهٔ آزمون نامعتبر است.', status: 400 };
  }
  try {
    const exam = await loadExamForUser(user, examId);
    const examUniversityId = await resolveExamUniversityId(exam);

    const infoRes = await db.execute(sql`
      select c.title as "courseTitle", c.code as "courseCode", o."courseId",
             o."groupNumber", t.title as "termTitle",
             trim(concat(up."firstName", ' ', up."lastName")) as "professorName"
      from "course_offerings" o
      join "courses" c on c.id = o."courseId"
      join "academic_terms" t on t.id = o."termId"
      left join "staff" st on st.id = o."professorId"
      left join "users" up on up.id = st."userId"
      where o.id = ${exam.offeringId}
      limit 1
    `);
    const info = (infoRes.rows as unknown as Record<string, unknown>[])[0] ?? null;

    const countsRes = await db.execute(sql`
      select
        (select count(*)::int from "online_exam_questions" where "examId" = ${examId}) as "questionCount",
        (select count(*)::int from "online_exam_pool_rules" where "examId" = ${examId}) as "poolRuleCount"
    `);
    const counts = (countsRes.rows as unknown as Record<string, unknown>[])[0] ?? {};

    // 🔒 رستر: همهٔ ثبت‌نامی‌های ارائه‌های متصل به آزمون، فقط در دامنهٔ دانشگاه مؤثر.
    const uniFilter = examUniversityId != null
      ? sql`and (s."universityId" is null or s."universityId" = ${examUniversityId})`
      : sql``;
    const rosterRes = await db.execute(sql`
      select distinct on (en."studentId")
             en."studentId" as "studentId", s."studentCode", s."universityId",
             trim(concat(u."firstName", ' ', u."lastName")) as "studentName"
      from "enrollments" en
      join "online_exam_offerings" eo on eo."offeringId" = en."offeringId"
      join "students" s on s.id = en."studentId"
      join "users" u on u.id = s."userId"
      where eo."examId" = ${examId}
        ${uniFilter}
      order by en."studentId"
      limit 5000
    `);

    // آخرین تلاش هر دانشجو (بیشترین attemptNo) — همان تلاش نمایان در داشبورد پایش.
    const attemptsRes = await db.execute(sql`
      select a.id, a."studentId", a."attemptNo", a.status, a."lockdownLevelAtStart",
             a."startedAt", a."expiresAt", a."submittedAt", a.score, a."maxScore",
             a.percentage, a.passed, a."voidReason"
      from "online_exam_attempts" a
      join (
        select "studentId", max("attemptNo") as "maxNo"
        from "online_exam_attempts"
        where "examId" = ${examId}
        group by "studentId"
      ) m on m."studentId" = a."studentId" and m."maxNo" = a."attemptNo"
      where a."examId" = ${examId}
    `);

    // آمار سؤال/پاسخ/بارم/نمرهٔ سؤال‌ها برای همان تلاش‌های آخر.
    const aggRes = await db.execute(sql`
      select q."attemptId",
             count(*)::int as "questionCount",
             count(*) filter (
               where q."answerJson" is not null
                 and coalesce(q."answerJson"->>'kind', 'NONE') <> 'NONE'
             )::int as "answeredCount",
             coalesce(sum(q.score), 0) as "questionMaxSum",
             coalesce(sum(coalesce(q."finalScore", 0)), 0) as "questionFinalSum"
      from "online_exam_attempt_questions" q
      join "online_exam_attempts" a on a.id = q."attemptId"
      join (
        select "studentId", max("attemptNo") as "maxNo"
        from "online_exam_attempts"
        where "examId" = ${examId}
        group by "studentId"
      ) m on m."studentId" = a."studentId" and m."maxNo" = a."attemptNo"
      where a."examId" = ${examId}
      group by q."attemptId"
    `);

    type AttemptRow = {
      id: number; studentId: number; attemptNo: number; status: string;
      lockdownLevelAtStart: string | null; startedAt: unknown; expiresAt: unknown;
      submittedAt: unknown; score: unknown; maxScore: unknown; percentage: unknown;
      passed: unknown; voidReason: unknown;
    };
    type AggRow = {
      attemptId: number; questionCount: number; answeredCount: number;
      questionMaxSum: unknown; questionFinalSum: unknown;
    };
    type RosterRow = {
      studentId: number; studentCode: string | null; universityId: unknown; studentName: string | null;
    };

    const attemptByStudent = new Map<number, AttemptRow>();
    for (const r of attemptsRes.rows as unknown as AttemptRow[]) {
      const sid = Number(r.studentId);
      const prev = attemptByStudent.get(sid);
      if (!prev || Number(r.attemptNo) > Number(prev.attemptNo)) attemptByStudent.set(sid, r);
    }
    const aggByAttempt = new Map<number, AggRow>();
    for (const r of aggRes.rows as unknown as AggRow[]) {
      aggByAttempt.set(Number(r.attemptId), r);
    }

    const students: MonitorReportStudentInput[] = (rosterRes.rows as unknown as RosterRow[]).map(r => {
      const studentId = Number(r.studentId);
      const a = attemptByStudent.get(studentId) ?? null;
      const agg = a ? aggByAttempt.get(Number(a.id)) : undefined;
      return {
        studentId,
        studentCode: String(r.studentCode ?? ''),
        studentName: String(r.studentName ?? ''),
        universityId: toNum(r.universityId),
        attempt: a
          ? {
              id: Number(a.id),
              attemptNo: Number(a.attemptNo) || 1,
              status: String(a.status ?? 'IN_PROGRESS'),
              lockdownLevel: String(a.lockdownLevelAtStart ?? 'NONE'),
              startedAt: toIso(a.startedAt),
              expiresAt: toIso(a.expiresAt),
              submittedAt: toIso(a.submittedAt),
              score: toNum(a.score),
              maxScore: toNum(a.maxScore),
              percentage: toNum(a.percentage),
              passed: a.passed == null ? null : Number(a.passed) === 1,
              voidReason: toStr(a.voidReason),
              questionCount: agg ? Number(agg.questionCount) || 0 : 0,
              answeredCount: agg ? Number(agg.answeredCount) || 0 : 0,
              questionMaxSum: agg ? Number(agg.questionMaxSum) || 0 : 0,
              questionFinalSum: agg ? Number(agg.questionFinalSum) || 0 : 0,
            }
          : null,
      };
    });

    const examInput: MonitorReportExamInput = {
      id: exam.id,
      title: exam.title,
      status: exam.status,
      examType: exam.examType,
      lockdownLevel: exam.lockdownLevel,
      graceSeconds: exam.graceSeconds,
      termId: exam.termId,
      termTitle: info?.termTitle == null ? '—' : String(info.termTitle),
      courseId: toNum(info?.courseId),
      courseTitle: info?.courseTitle == null ? '—' : String(info.courseTitle),
      courseCode: toStr(info?.courseCode),
      groupNumber: toNum(info?.groupNumber),
      professorName: toStr(info?.professorName),
      startAt: toIso(exam.startAt),
      endAt: toIso(exam.endAt),
      questionCount: toNum(counts.questionCount) ?? 0,
      poolRuleCount: toNum(counts.poolRuleCount) ?? 0,
      universityId: examUniversityId,
    };

    const report = buildMonitorReport({
      exam: examInput,
      students,
      scopeUniversityId: examUniversityId,
      now: options?.now,
    });
    return { ok: true, report };
  } catch (e) {
    const error = failMessage(e);
    return { ok: false, error, status: errorStatusFor(error) };
  }
}

// ═══════════════════════════ فهرست آزمون‌ها (فیلتر ترم/درس/استاد) ═══════════════════════════

export interface MonitorReportFilterOptions {
  terms: { id: number; title: string }[];
  courses: { id: number; title: string; code: string | null }[];
  professors: { id: number; name: string }[];
}

export type ListMonitorReportExamsResult =
  | {
      ok: true;
      rows: MonitorExamListRow[];
      filterOptions: MonitorReportFilterOptions;
      university: { id: number; title: string };
      filters: { termId: number | null; courseId: number | null; professorId: number | null };
    }
  | { ok: false; error: string };

/**
 * فهرست آزمون‌های قابل پایش در دامنهٔ دانشگاهِ فعال کاربر + فیلتر ترم/درس/استاد.
 * فقط-خواندنی؛ برای استاد فقط آزمون‌های درس‌های خودش (مانند صفحهٔ فهرست آزمون‌ها).
 */
export async function listMonitorReportExams(
  user: SessionUser,
  filters?: MonitorExamFilter,
): Promise<ListMonitorReportExamsResult> {
  if (!hasAllowedRole(user)) return { ok: false, error: 'دسترسی مجاز نیست.' };
  try {
    const uni = await getCurrentUniversity().catch(() => null);
    if (!isRealUniversityId(uni?.id)) {
      return { ok: false, error: 'دانشگاه فعال مشخص نیست؛ دسترسی به داده ممکن نیست.' };
    }
    const privileged = isPrivileged(user);
    const staffRow = privileged ? null : await getStaffByUser(user.id);
    if (!privileged && !staffRow) {
      return { ok: false, error: 'پروندهٔ استاد پیدا نشد؛ فهرست آزمون‌ها نمایش داده نمی‌شود.' };
    }

    // 🔒 قید دانشگاه: دانشگاه مؤثرِ آزمون = coalesce(آزمون، ارائه) و باید دقیقاً
    // دانشگاه فعال باشد (fail-closed؛ ردیف بدون دانشگاه نمایش داده نمی‌شود).
    const staffFilter = staffRow
      ? sql`and exists (
          select 1 from "online_exam_offerings" eo
          join "course_offerings" o2 on o2.id = eo."offeringId"
          where eo."examId" = e.id
            and (o2."professorId" = ${staffRow.id} or exists (
              select 1 from "offering_professors" op
              where op."offeringId" = o2.id and op."staffId" = ${staffRow.id}
            ))
        )`
      : sql``;

    const res = await db.execute(sql`
      select e.id, e.title, e.status, e."examType", e."termId", t.title as "termTitle",
             o."courseId", c.title as "courseTitle", c.code as "courseCode",
             o."groupNumber", e."startAt", e."endAt",
             coalesce(e."universityId", o."universityId") as "universityId",
             (select count(*)::int from "online_exam_questions" q where q."examId" = e.id) as "questionCount",
             (select count(distinct en."studentId")::int
                from "enrollments" en
                join "online_exam_offerings" eo2 on eo2."offeringId" = en."offeringId"
                join "students" s2 on s2.id = en."studentId"
                where eo2."examId" = e.id
                  and (s2."universityId" is null
                       or s2."universityId" = coalesce(e."universityId", o."universityId"))
             ) as "enrolled",
             (select count(distinct a."studentId")::int
                from "online_exam_attempts" a
                join "students" sa on sa.id = a."studentId"
                where a."examId" = e.id
                  and (sa."universityId" is null
                       or sa."universityId" = coalesce(e."universityId", o."universityId"))
             ) as "attempts",
             (select count(distinct a."studentId")::int
                from "online_exam_attempts" a
                join "students" sa on sa.id = a."studentId"
                where a."examId" = e.id and a.status = 'IN_PROGRESS'
                  and (sa."universityId" is null
                       or sa."universityId" = coalesce(e."universityId", o."universityId"))
             ) as "inProgress"
      from "online_exam_defs" e
      join "course_offerings" o on o.id = e."offeringId"
      join "courses" c on c.id = o."courseId"
      join "academic_terms" t on t.id = e."termId"
      where coalesce(e."universityId", o."universityId") = ${uni.id}
        ${staffFilter}
      order by e.id desc
      limit 500
    `);

    type RawExamRow = {
      id: number; title: string | null; status: string | null; examType: string | null;
      termId: number; termTitle: string | null; courseId: number; courseTitle: string | null;
      courseCode: string | null; groupNumber: number | null; startAt: unknown; endAt: unknown;
      universityId: unknown; questionCount: number | null; enrolled: number | null;
      attempts: number | null; inProgress: number | null;
    };
    const rawRows = res.rows as unknown as RawExamRow[];
    const ids = rawRows.map(r => Number(r.id)).filter(n => Number.isFinite(n) && n > 0);

    // اساتید همهٔ ارائه‌های متصل (استاد اصلی + اساتید مشترک) — برای فیلتر استاد.
    const profByExam = new Map<number, Map<number, string>>();
    if (ids.length) {
      const primary = await db.select({
        examId: online_exam_offerings.examId,
        staffId: course_offerings.professorId,
        firstName: users.firstName,
        lastName: users.lastName,
      }).from(online_exam_offerings)
        .innerJoin(course_offerings, eq(course_offerings.id, online_exam_offerings.offeringId))
        .leftJoin(staff, eq(staff.id, course_offerings.professorId))
        .leftJoin(users, eq(users.id, staff.userId))
        .where(inArray(online_exam_offerings.examId, ids));

      const co = await db.select({
        examId: online_exam_offerings.examId,
        staffId: offering_professors.staffId,
        firstName: users.firstName,
        lastName: users.lastName,
      }).from(online_exam_offerings)
        .innerJoin(offering_professors, eq(offering_professors.offeringId, online_exam_offerings.offeringId))
        .innerJoin(staff, eq(staff.id, offering_professors.staffId))
        .innerJoin(users, eq(users.id, staff.userId))
        .where(inArray(online_exam_offerings.examId, ids));

      for (const p of [...primary, ...co]) {
        const staffId = p.staffId == null ? null : Number(p.staffId);
        if (staffId == null || !Number.isFinite(staffId)) continue;
        const examId = Number(p.examId);
        const map = profByExam.get(examId) ?? new Map<number, string>();
        if (!map.has(staffId)) {
          const name = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || `#${staffId}`;
          map.set(staffId, name);
        }
        profByExam.set(examId, map);
      }
    }

    const allRows: MonitorExamListRow[] = rawRows.map(r => {
      const id = Number(r.id);
      const profs = profByExam.get(id) ?? new Map<number, string>();
      const professorIds = [...profs.keys()];
      const professorNames = [...profs.values()];
      const profName = [...profs.values()][0] ?? null;
      return {
        id,
        title: String(r.title ?? ''),
        status: String(r.status ?? ''),
        examType: String(r.examType ?? ''),
        termId: Number(r.termId),
        termTitle: String(r.termTitle ?? '—'),
        courseId: Number(r.courseId),
        courseCode: r.courseCode == null ? null : String(r.courseCode),
        courseTitle: String(r.courseTitle ?? '—'),
        groupNumber: Number(r.groupNumber) || 1,
        universityId: toNum(r.universityId),
        professorId: professorIds[0] ?? null,
        professorIds,
        professorNames,
        professorName: profName,
        startAt: toIso(r.startAt),
        endAt: toIso(r.endAt),
        questionCount: Number(r.questionCount) || 0,
        enrolled: Number(r.enrolled) || 0,
        attempts: Number(r.attempts) || 0,
        inProgress: Number(r.inProgress) || 0,
      };
    });

    // گزینه‌های فیلتر از همهٔ آزمون‌های هم‌دامنه ساخته می‌شوند تا با اعمال یک
    // فیلتر، گزینه‌های فیلترهای دیگر ناپدید نشوند.
    const termMap = new Map<number, string>();
    const courseMap = new Map<number, { id: number; title: string; code: string | null }>();
    const professorMap = new Map<number, string>();
    for (const r of allRows) {
      if (!termMap.has(r.termId)) termMap.set(r.termId, r.termTitle);
      if (!courseMap.has(r.courseId)) {
        courseMap.set(r.courseId, { id: r.courseId, title: r.courseTitle, code: r.courseCode });
      }
      r.professorIds.forEach((pid, i) => {
        if (!professorMap.has(pid)) professorMap.set(pid, r.professorNames[i] ?? `#${pid}`);
      });
    }
    const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title, 'fa');
    const filterOptions: MonitorReportFilterOptions = {
      terms: [...termMap.entries()].map(([id, title]) => ({ id, title })).sort(byTitle),
      courses: [...courseMap.values()].sort(byTitle),
      professors: [...professorMap.entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'fa')),
    };

    const normalizedFilters = {
      termId: parsePositiveFilterId(filters?.termId),
      courseId: parsePositiveFilterId(filters?.courseId),
      professorId: parsePositiveFilterId(filters?.professorId),
    };

    return {
      ok: true,
      rows: filterMonitorExamRows(allRows, normalizedFilters),
      filterOptions,
      university: { id: uni.id, title: uni.title },
      filters: normalizedFilters,
    };
  } catch (e) {
    return { ok: false, error: failMessage(e) };
  }
}
