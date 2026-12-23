import 'server-only';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { academic_terms, course_offerings, courses, curriculum_courses, curriculum_versions, enrollments, students, users } from '@/db/schema';
import { buildEquivalenceIndex, expandPassedCourseIds } from '@/lib/course-equivalence-map';
import { listTermsForUniversity, termOrdinalForEntry } from '@/lib/term-scope';

export type TranscriptPlanCandidate = {
  studentId: number;
  studentCode: string;
  fullName: string;
  entryYear: number;
  entryTerm: number | null;
  status: string;
  passedChartCourses: number;
  totalChartCourses: number;
  coveragePercent: number;
  gpa: number | null;
};

export type TranscriptPlanItem = {
  courseId: number;
  courseCode: string;
  courseTitle: string;
  units: number;
  roleType: string;
  proposedSemester: number | null;
  sourceTermCode: string | null;
  sourceCourseCode: string | null;
  viaEquivalence: boolean;
  warnings: string[];
};

export type TranscriptPlanProposal = {
  candidate: TranscriptPlanCandidate;
  items: TranscriptPlanItem[];
  unmapped: TranscriptPlanItem[];
  coveragePercent: number;
};

function passingGrade(row: { grade: number | null; gradingType: string | null; affectsGpa: number | null; minPassedMark: string | null; status: string }): boolean {
  if (row.status === 'EQUIV_PASSED') return true;
  const isDesc = row.gradingType === 'DESCRIPTIVE' || Number(row.affectsGpa) === 0;
  const minMark = Number(row.minPassedMark ?? 10);
  const g = row.grade == null ? null : Number(row.grade);
  if (g == null) return false;
  return isDesc ? g !== 0 : g >= minMark;
}

async function loadVersionChart(versionId: number) {
  return db.select({
    courseId: curriculum_courses.courseId,
    courseCode: courses.code,
    courseTitle: courses.title,
    units: courses.units,
    roleType: curriculum_courses.roleType,
  })
    .from(curriculum_courses)
    .innerJoin(courses, eq(courses.id, curriculum_courses.courseId))
    .where(eq(curriculum_courses.curriculumVersionId, versionId));
}

export async function listTranscriptPlanCandidates(versionId: number, limit = 20): Promise<TranscriptPlanCandidate[]> {
  const [ver] = await db.select().from(curriculum_versions).where(eq(curriculum_versions.id, versionId)).limit(1);
  if (!ver) return [];
  const chart = await loadVersionChart(versionId);
  if (chart.length === 0) return [];

  const equivRows = await db.select({ id: courses.id, code: courses.code, equivalentCourseCodes: courses.equivalentCourseCodes })
    .from(courses)
    .where(eq(courses.universityId, ver.universityId ?? 1));
  const eqIndex = buildEquivalenceIndex(equivRows);
  const chartCourseIds = new Set(chart.map(c => c.courseId));

  const stuRows = await db.select({
    id: students.id,
    studentCode: students.studentCode,
    firstName: users.firstName,
    lastName: users.lastName,
    entryYear: students.entryYear,
    entryTerm: students.entryTerm,
    status: students.status,
    universityId: students.universityId,
  })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .where(and(
      eq(students.majorId, ver.majorId),
      eq(students.degreeLevelId, ver.degreeLevelId),
      ver.universityId ? eq(students.universityId, ver.universityId) : sql`1=1`,
    ))
    .orderBy(desc(sql`case when ${students.status} = 'GRADUATED' then 1 else 0 end`), desc(students.entryYear))
    .limit(300);

  const candidates: TranscriptPlanCandidate[] = [];
  for (const s of stuRows) {
    const passedRows = await db.select({
      courseId: course_offerings.courseId,
      grade: enrollments.gradeValue,
      gradeStatus: enrollments.gradeStatus,
      enrollStatus: enrollments.status,
      gradingType: courses.gradingType,
      affectsGpa: courses.affectsGpa,
      minPassedMark: courses.minPassedMark,
    })
      .from(enrollments)
      .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(and(eq(enrollments.studentId, s.id), inArray(enrollments.gradeStatus, ['FINALIZED', 'EXEMPT', 'PASSED_NO_GRADE'])));

    const passedIds = new Set<number>();
    let gpaSum = 0; let gpaW = 0;
    for (const r of passedRows) {
      const ok = passingGrade({ grade: r.grade == null ? null : Number(r.grade), gradingType: r.gradingType, affectsGpa: r.affectsGpa == null ? null : Number(r.affectsGpa), minPassedMark: r.minPassedMark == null ? null : String(r.minPassedMark), status: r.enrollStatus });
      if (ok) passedIds.add(r.courseId);
      const g = r.grade == null ? null : Number(r.grade);
      if (g != null && Number(r.affectsGpa) !== 0 && r.gradeStatus === 'FINALIZED') { gpaSum += g; gpaW += 1; }
    }
    const expanded = expandPassedCourseIds(passedIds, eqIndex);
    let passedChart = 0;
    for (const cid of chartCourseIds) { if (expanded.has(cid)) passedChart++; }
    const coveragePercent = chart.length ? Math.round((passedChart / chart.length) * 10000) / 100 : 0;
    if (coveragePercent < 60) continue;
    candidates.push({
      studentId: s.id,
      studentCode: s.studentCode,
      fullName: `${s.firstName} ${s.lastName}`.trim(),
      entryYear: s.entryYear,
      entryTerm: s.entryTerm,
      status: s.status,
      passedChartCourses: passedChart,
      totalChartCourses: chart.length,
      coveragePercent,
      gpa: gpaW ? Math.round((gpaSum / gpaW) * 100) / 100 : null,
    });
  }

  candidates.sort((a, b) => b.coveragePercent - a.coveragePercent || (b.gpa ?? 0) - (a.gpa ?? 0) || (b.status === 'GRADUATED' ? 1 : 0) - (a.status === 'GRADUATED' ? 1 : 0));
  return candidates.slice(0, limit);
}

export async function buildTranscriptPlanProposal(versionId: number, studentId: number): Promise<TranscriptPlanProposal | null> {
  const [ver] = await db.select().from(curriculum_versions).where(eq(curriculum_versions.id, versionId)).limit(1);
  if (!ver) return null;
  const chart = await loadVersionChart(versionId);
  const [s] = await db.select({
    id: students.id, studentCode: students.studentCode, firstName: users.firstName, lastName: users.lastName,
    entryYear: students.entryYear, entryTerm: students.entryTerm, status: students.status, universityId: students.universityId,
  }).from(students).innerJoin(users, eq(users.id, students.userId)).where(eq(students.id, studentId)).limit(1);
  if (!s) return null;

  const equivRows = await db.select({ id: courses.id, code: courses.code, equivalentCourseCodes: courses.equivalentCourseCodes })
    .from(courses).where(eq(courses.universityId, s.universityId ?? ver.universityId ?? 1));
  const eqIndex = buildEquivalenceIndex(equivRows);
  const terms = await listTermsForUniversity(s.universityId ?? null).catch(() => [] as any[]);

  const passedRows = await db.select({
    courseId: course_offerings.courseId,
    courseCode: courses.code,
    termCode: academic_terms.termCode,
    grade: enrollments.gradeValue,
    gradeStatus: enrollments.gradeStatus,
    enrollStatus: enrollments.status,
    gradingType: courses.gradingType,
    affectsGpa: courses.affectsGpa,
    minPassedMark: courses.minPassedMark,
  })
    .from(enrollments)
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .innerJoin(academic_terms, eq(academic_terms.id, course_offerings.termId))
    .where(and(eq(enrollments.studentId, studentId), inArray(enrollments.gradeStatus, ['FINALIZED', 'EXEMPT', 'PASSED_NO_GRADE'])));

  const firstPassByCourse = new Map<number, { termCode: string; courseCode: string; ordinal: number | null }>();
  for (const r of passedRows) {
    const ok = passingGrade({ grade: r.grade == null ? null : Number(r.grade), gradingType: r.gradingType, affectsGpa: r.affectsGpa == null ? null : Number(r.affectsGpa), minPassedMark: r.minPassedMark == null ? null : String(r.minPassedMark), status: r.enrollStatus });
    if (!ok) continue;
    const ord = termOrdinalForEntry({ entryYear: s.entryYear, entryTerm: s.entryTerm, targetTermCode: r.termCode, terms: terms as any });
    const prev = firstPassByCourse.get(r.courseId);
    if (!prev || (ord != null && (prev.ordinal == null || ord < prev.ordinal))) {
      firstPassByCourse.set(r.courseId, { termCode: r.termCode, courseCode: r.courseCode, ordinal: ord });
    }
  }

  const items: TranscriptPlanItem[] = [];
  const unmapped: TranscriptPlanItem[] = [];
  let passedChart = 0;
  for (const c of chart) {
    let src = firstPassByCourse.get(c.courseId);
    let viaEquivalence = false;
    if (!src) {
      const eqs = eqIndex.byId.get(c.courseId);
      if (eqs) {
        for (const eid of eqs) {
          const alt = firstPassByCourse.get(eid);
          if (alt && (!src || (alt.ordinal != null && (src.ordinal == null || alt.ordinal < src.ordinal)))) { src = alt; viaEquivalence = true; }
        }
      }
    }
    const warnings: string[] = [];
    if (src?.ordinal != null && src.ordinal > 8) warnings.push('ترم بالاتر از ۸');
    if (src && src.ordinal == null) warnings.push('ترم مبدا قابل محاسبه نبود');
    if (viaEquivalence) warnings.push('از طریق درس هم‌ارز پاس شده');
    const item: TranscriptPlanItem = {
      courseId: c.courseId, courseCode: c.courseCode, courseTitle: c.courseTitle, units: Number(c.units ?? 0), roleType: c.roleType,
      proposedSemester: src?.ordinal ?? null,
      sourceTermCode: src?.termCode ?? null,
      sourceCourseCode: src?.courseCode ?? null,
      viaEquivalence,
      warnings,
    };
    if (src) passedChart++;
    (item.proposedSemester == null ? unmapped : items).push(item);
  }
  const coveragePercent = chart.length ? Math.round((passedChart / chart.length) * 10000) / 100 : 0;
  return {
    candidate: {
      studentId: s.id, studentCode: s.studentCode, fullName: `${s.firstName} ${s.lastName}`.trim(),
      entryYear: s.entryYear, entryTerm: s.entryTerm, status: s.status,
      passedChartCourses: passedChart, totalChartCourses: chart.length, coveragePercent, gpa: null,
    },
    items,
    unmapped,
    coveragePercent,
  };
}
