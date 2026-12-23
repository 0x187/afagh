/**
 * موتورِ آمارِ جمعیتیِ دانشجویان (رشته × سال ورودی) در چرخهٔ راهنمایی.
 *
 * لایهٔ DB — محاسبه و برچسب‌گذاری در `cohort-stats.ts` (خالص) است تا قابل‌تست باشد.
 * تمام کوئری‌ها فقط-خواندنی‌اند و به `universityId` محدود می‌شوند.
 */
import 'server-only';

import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { db } from '@/db';
import { students } from '@/db/schema';
import {
  buildCohortSummary,
  cohortState,
  type CohortStudent,
  type CohortSummary,
} from './cohort-stats';

/** «درخواستِ باز» — دانشجو اقدام کرده ولی هنوز به سرانجام نرسیده است. */
const ACTIVE_REQ_STATUSES = "('SUBMITTED','SUPERVISOR_APPROVED','CONFIRMED')";

/**
 * خلاصهٔ جمعیتی هر «رشته × سال ورودی» برای دانشجویانِ فعال.
 *
 * معیار‌ها:
 *   • فعال        → students.status = 'ACTIVE'
 *   • درخواست‌داده → حداقل یک درخواستِ باز
 *   • تعیین‌شده   → درخواستِ CONFIRMED یا استادِ ثبت‌شده در thesis_progress
 */
export async function listCohortSummaries(opts: {
  universityId: number;
  /** محدودکردن به رشته‌های قابل‌مشاهدهٔ کاربر (مثلاً مدیرِ گروه) */
  majorIds?: number[] | null;
}): Promise<CohortSummary[]> {
  const activeReq = sql`exists (
    select 1 from thesis_supervision_requests r
     where r."studentId" = students.id
       and r."status" in ${sql.raw(ACTIVE_REQ_STATUSES)}
  )`;
  const confirmedReq = sql`exists (
    select 1 from thesis_supervision_requests r
     where r."studentId" = students.id
       and r."status" = 'CONFIRMED'
  )`;
  const progressSup = sql`exists (
    select 1 from thesis_progress tp
     where tp."studentId" = students.id
       and tp."supervisorId" is not null
  )`;

  const rows = await db
    .select({
      majorId: students.majorId,
      entryYear: students.entryYear,
      activeCount: sql<number>`count(*)::int`,
      requestedCount: sql<number>`count(*) filter (where ${activeReq})::int`,
      assignedCount: sql<number>`count(*) filter (where ${confirmedReq} or ${progressSup})::int`,
    })
    .from(students)
    .where(
      and(
        eq(students.universityId, opts.universityId),
        eq(students.status, 'ACTIVE'),
        isNotNull(students.majorId),
        ...(opts.majorIds && opts.majorIds.length ? [inArray(students.majorId, opts.majorIds)] : []),
      ),
    )
    .groupBy(students.majorId, students.entryYear);

  return buildCohortSummary(
    rows.map((r) => ({
      majorId: Number(r.majorId ?? 0),
      entryYear: Number(r.entryYear),
      activeCount: Number(r.activeCount ?? 0),
      requestedCount: Number(r.requestedCount ?? 0),
      assignedCount: Number(r.assignedCount ?? 0),
    })),
  );
}

/**
 * فهرستِ دانشجویانِ یک cohort (رشته × سال ورودی) با وضعیتِ راهنمایی.
 * برای نمایشِ سه فهرستِ تفکیکی: دارای استاد / در انتظار تأیید / بدون اقدام.
 */
export async function listCohortStudents(opts: {
  universityId: number;
  majorId: number;
  entryYear: number;
}): Promise<CohortStudent[]> {
  const res: any = await db.execute(sql`
    select
      s.id                        as "studentId",
      s."studentCode"             as "studentCode",
      concat(u."firstName", ' ', u."lastName") as "studentName",
      s."majorId"                 as "majorId",
      s."entryYear"               as "entryYear",
      rq."activeReqCount"         as "activeReqCount",
      rq."confirmedReqCount"      as "confirmedReqCount",
      rq."latestStatus"           as "latestStatus",
      (tp."supervisorId" is not null) as "hasProgressSupervisor",
      concat(su."firstName", ' ', su."lastName") as "supervisorName"
    from students s
    join users u on u.id = s."userId"
    left join lateral (
      select
        count(*) filter (where r."status" in ('SUBMITTED','SUPERVISOR_APPROVED','CONFIRMED'))::int as "activeReqCount",
        count(*) filter (where r."status" = 'CONFIRMED')::int as "confirmedReqCount",
        (array_agg(r."status" order by r."createdAt" desc nulls last, r."id" desc))[1] as "latestStatus"
      from thesis_supervision_requests r
      where r."studentId" = s.id
    ) rq on true
    left join lateral (
      select tp."supervisorId"
        from thesis_progress tp
       where tp."studentId" = s.id
         and tp."supervisorId" is not null
       order by tp."updatedAt" desc nulls last
       limit 1
    ) tp on true
    left join staff sf on sf.id = coalesce(
      (select r2."requestedSupervisorStaffId"
         from thesis_supervision_requests r2
        where r2."studentId" = s.id
          and r2."status" = 'CONFIRMED'
        order by r2."createdAt" desc nulls last, r2."id" desc
        limit 1),
      (select r3."requestedSupervisorStaffId"
         from thesis_supervision_requests r3
        where r3."studentId" = s.id
          and r3."status" in ('SUBMITTED','SUPERVISOR_APPROVED')
        order by r3."createdAt" desc nulls last, r3."id" desc
        limit 1),
      tp."supervisorId")
    left join users su on su.id = sf."userId"
    where s."universityId" = ${opts.universityId}
      and s."status" = 'ACTIVE'
      and s."majorId" = ${opts.majorId}
      and s."entryYear" = ${opts.entryYear}
    order by concat(u."firstName", ' ', u."lastName")
  `);

  const rows = (res?.rows ?? []) as any[];
  return rows.map((r) => ({
    studentId: Number(r.studentId),
    studentCode: String(r.studentCode ?? ''),
    studentName: String(r.studentName ?? '').trim(),
    majorId: Number(r.majorId),
    entryYear: Number(r.entryYear),
    requestStatus: r.latestStatus ? String(r.latestStatus) : null,
    supervisorName: r.supervisorName ? String(r.supervisorName).trim() || null : null,
    state: cohortState({
      activeRequestCount: Number(r.activeReqCount ?? 0),
      confirmedRequestCount: Number(r.confirmedReqCount ?? 0),
      hasAssignedSupervisor: r.hasProgressSupervisor === true,
    }),
  }));
}
