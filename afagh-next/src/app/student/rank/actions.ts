'use server';

import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { getStudentByUser, requireRole } from '@/lib/auth';
import {
  FINAL_GRADE_STATUSES,
  computeRank,
  computeWeightedGpa,
  type GradeRow,
  type RankResult,
} from '@/lib/student-rank-core';

export type RankScope = 'major' | 'cohort' | 'university';

export type RankSnapshot = {
  ok: true;
  student: {
    majorId: number | null;
    degreeLevelId: number | null;
    universityId: number | null;
  };
  my: {
    gpa: number | null;
    gradedUnits: number;
    countedCourses: number;
  };
  /** مقایسه با گروه هم‌رشته (دانشگاه + رشته + مقطع)؛ اگر رشته نامشخص باشد همان دانشگاه است. */
  major: RankResult & { scope: RankScope; label: string };
  /** مقایسه با هم‌ورودی‌ها (دانشگاه + سال و نیمسال ورود). */
  cohort: RankResult & { scope: RankScope; label: string };
  /** مقایسه با کل دانشگاه. */
  university: RankResult & { scope: RankScope; label: string };
};

export type RankSnapshotError = { ok: false; error: string };

/**
 * مجموعهٔ وضعیت‌های نمرهٔ نهایی/مجاز که در معدل لحاظ می‌شوند — همان مجموعه‌ای
 * که regulations-engine و term-plan-from-transcript هم استفاده می‌کنند و در
 * هستهٔ خالص (`FINAL_GRADE_STATUSES`) تعریف شده است؛ اینجا فقط برای SQL بازنویسی
 * می‌شود تا فیلترِ کوئری و فیلترِ هسته هیچ‌جا از هم فاصله نگیرند.
 */
const FINAL_STATUSES_SQL = sql.join(
  FINAL_GRADE_STATUSES.map((s) => sql`${s}`),
  sql`, `,
);

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v));
  return Number.isFinite(n) ? n : null;
}

/**
 * اکشن خواندنیِ سروری: رتبه/مقایسهٔ معدل دانشجو.
 * - فقط دانشجو (requireRole).
 * - هیچ نام/نمرهٔ دانشجوی دیگر را برنمی‌گرداند؛ فقط تجمیع عددی.
 */
export async function getMyRankSnapshot(): Promise<RankSnapshot | RankSnapshotError> {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return { ok: false, error: 'پروندهٔ دانشجویی یافت نشد.' };
  if (!me.universityId) return { ok: false, error: 'دانشگاه پرونده مشخص نیست.' };

  // ۱) ردیف‌های نمرهٔ خود دانشجو (برای معدل وزنی)
  const myRowsRes = await db.execute(sql`
    SELECT
      e."gradeValue"   AS "gradeValue",
      e."gradeStatus"  AS "gradeStatus",
      c."units"        AS "units",
      c."affectsGpa"   AS "affectsGpa",
      c."gradingType"  AS "gradingType"
    FROM enrollments e
    INNER JOIN course_offerings co ON co.id = e."offeringId"
    INNER JOIN courses c ON c.id = co."courseId"
    WHERE e."studentId" = ${me.id}
      AND e."gradeStatus" IN (${FINAL_STATUSES_SQL})
  `);

  const myRows: GradeRow[] = (myRowsRes.rows as any[]).map((r) => ({
    gradeValue: r.gradeValue as string | number | null,
    gradeStatus: r.gradeStatus as string | null,
    units: r.units as string | number | null,
    affectsGpa: toNum(r.affectsGpa),
    gradingType: (r.gradingType as string | null) ?? null,
  }));

  const myGpa = computeWeightedGpa(myRows);

  // ۲) معدل‌های گروه (فقط عدد) — بدون نام/نمرهٔ فردی.
  // گروه هم‌رشته: همان دانشگاه + همان رشته (+ همان مقطع در صورت وجود).
  const majorFilter = me.majorId
    ? sql`AND s."majorId" = ${me.majorId}`
    : sql``;
  const degreeFilter = me.degreeLevelId
    ? sql`AND s."degreeLevelId" = ${me.degreeLevelId}`
    : sql``;

  const cohortFilter = sql`AND s."entryYear" = ${me.entryYear ?? 0}${me.entryTerm ? sql` AND s."entryTerm" = ${me.entryTerm}` : sql``}`;

  const majorGpas = await fetchGroupGpas({ universityId: me.universityId, majorFilter, degreeFilter });
  const cohortGpas = me.entryYear ? await fetchGroupGpas({ universityId: me.universityId, majorFilter: cohortFilter, degreeFilter: sql`` }) : [];
  const uniGpas = await fetchGroupGpas({ universityId: me.universityId, majorFilter: sql``, degreeFilter: sql`` });

  const majorRank = computeRank(myGpa.gpa, majorGpas);
  const cohortRank = computeRank(myGpa.gpa, cohortGpas);
  const uniRank = computeRank(myGpa.gpa, uniGpas);

  const hasMajorGroup = !!me.majorId;
  return {
    ok: true,
    student: {
      majorId: me.majorId ?? null,
      degreeLevelId: me.degreeLevelId ?? null,
      universityId: me.universityId ?? null,
    },
    my: {
      gpa: myGpa.gpa,
      gradedUnits: myGpa.gradedUnits,
      countedCourses: myGpa.countedCourses,
    },
    major: {
      ...majorRank,
      scope: 'major',
      label: hasMajorGroup ? 'هم‌رشته (همان دانشگاه/رشته/مقطع)' : 'هم‌دانشگاهی (رشته مشخص نیست)',
    },
    cohort: {
      ...cohortRank,
      scope: 'cohort',
      label: me.entryYear
        ? `هم‌ورودی (ورودی ${me.entryYear}${me.entryTerm ? ` نیمسال ${me.entryTerm}` : ''} همین دانشگاه)`
        : 'هم‌ورودی (سال ورود مشخص نیست)',
    },
    university: {
      ...uniRank,
      scope: 'university',
      label: 'کل دانشگاه',
    },
  };
}

async function fetchGroupGpas(opts: {
  universityId: number;
  majorFilter: ReturnType<typeof sql>;
  degreeFilter: ReturnType<typeof sql>;
}): Promise<number[]> {
  // محاسبهٔ معدل وزنی هر دانشجو در SQL (فقط عدد)؛ نام/شناسه برنمی‌گردد.
  const res = await db.execute(sql`
    SELECT
      CASE WHEN SUM(CAST(c."units" AS numeric)) > 0
        THEN ROUND((SUM(CAST(e."gradeValue" AS numeric) * CAST(c."units" AS numeric)) / SUM(CAST(c."units" AS numeric)))::numeric, 2)
        ELSE NULL
      END AS gpa
    FROM enrollments e
    INNER JOIN course_offerings co ON co.id = e."offeringId"
    INNER JOIN courses c ON c.id = co."courseId"
    INNER JOIN students s ON s.id = e."studentId"
    WHERE s."universityId" = ${opts.universityId}
      ${opts.majorFilter}
      ${opts.degreeFilter}
      AND e."gradeStatus" IN (${FINAL_STATUSES_SQL})
      AND e."gradeValue" IS NOT NULL
      AND c."units" IS NOT NULL
      AND CAST(c."units" AS numeric) > 0
      AND COALESCE(c."affectsGpa", 1) <> 0
      AND COALESCE(c."gradingType", 'NUMERIC') <> 'DESCRIPTIVE'
      AND CAST(e."gradeValue" AS numeric) >= 0
      AND CAST(e."gradeValue" AS numeric) <= 20
    GROUP BY e."studentId"
    HAVING SUM(CAST(c."units" AS numeric)) > 0
  `);

  const out: number[] = [];
  for (const row of res.rows as any[]) {
    const g = toNum(row.gpa);
    if (g !== null) out.push(g);
  }
  return out;
}

// برای سازگاری امضای «اکشن خواندنی» (بدون اثر جانبی)
export async function readMyRankSnapshot(): Promise<RankSnapshot | RankSnapshotError> {
  return getMyRankSnapshot();
}
