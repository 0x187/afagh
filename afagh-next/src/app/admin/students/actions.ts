'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { academic_terms, course_offerings, courses, educational_regulations, enrollments, legacy_code_maps, legacy_grades, roles, staff, student_term_states, students, term_status_types, universities, user_roles, users, sessions, signature_otps, doc_sign_otps, grade_submission_otps } from '@/db/schema';
import { and, desc, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { hashPassword, requireRole } from '@/lib/auth';
import { z } from 'zod';
import { clearPermissionCache } from '@/lib/permissions-enforcer';
import { getSessionUser } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { samaStatusToInternal } from '@/lib/student-labels';
import { requireStudentUniversity } from '@/lib/security';
import { resolveCityMinistry } from '@/lib/shared-coding';
import { toGregorian } from '@/lib/calendar';
import { legacyRowOfSource, legacySourceCodeFor } from './transcript-utils';
import type { StaffItem } from './types';
import { execRowCount, execRows } from '@/lib/db-result';
import { checkNewPassword, PASSWORD_MIN_LENGTH_STUDENT } from '@/lib/password-policy';

/**
 * ≡ƒöÉ ╪▒┘à╪▓ █î┌⌐╪¿╪º╪▒┘à╪╡╪▒┘ü ╪¬╪╡╪º╪»┘ü█î ╪¿╪º ╪ó┘å╪¬╪▒┘ê┘╛█î ┌⌐╪º┘ü█î (█╣█╢ ╪¿█î╪¬).
 * ┘ç╪▒┌»╪▓ ╪º╪▓ ┌⌐╪» ┘à┘ä█î █î╪º ┘ç╪▒ ╪»╪º╪»┘ç┘ö ┘é╪º╪¿┘äΓÇî╪¡╪»╪│ ╪»█î┌»╪▒█î ┘à╪┤╪¬┘é ┘å┘à█îΓÇî╪┤┘ê╪».
 */
function randomOneTimePassword(): string {
  return randomBytes(12).toString('base64url').slice(0, 16);
}

/** ┘╛█î┌⌐╪▒╪¿┘å╪»█î ╪º╪¼╪▒╪º█î█î ╪ó█î█î┘åΓÇî┘å╪º┘à┘ç ┘à┘ä╪º┌⌐ ╪»╪º┘å╪┤╪¼┘ê ╪¿╪▒╪º█î ┘à╪¡╪º╪│╪¿╪º╪¬ ┌⌐╪º╪▒┘å╪º┘à┘ç */
export async function getTranscriptRegulation(studentId: number): Promise<{
  title: string | null;
  config: import('@/lib/regulations-engine').RegulationConfig;
} | null> {
  await requireRole(['ADMIN', 'EDU_EXPERT', 'ARCHIVE_EXPERT', 'MILITARY_OFFICER', 'GRADUATEAFFAIRS']);
  // ≡ƒöÆ ┘à╪▒╪▓ ╪»╪º┘å╪┤┌»╪º┘ç (┘ç┘àΓÇî╪│╪╖╪¡ getTranscript)
  const uniGate = await requireStudentUniversity(studentId);
  if (!uniGate.ok) return null;
  const { getRegulationConfig, DEFAULT_BACHELOR_REGULATION_1403 } = await import('@/lib/regulations-engine');
  const [stu] = await db
    .select({ regulationId: students.regulationId, degreeLevelId: students.degreeLevelId })
    .from(students)
    .where(eq(students.id, studentId))
    .limit(1);
  if (!stu) return null;
  const [reg] = stu.regulationId
    ? await db.select({ title: educational_regulations.title }).from(educational_regulations).where(eq(educational_regulations.id, stu.regulationId)).limit(1)
    : [];
  const config = await getRegulationConfig(stu.regulationId, stu.degreeLevelId).catch(() => DEFAULT_BACHELOR_REGULATION_1403);
  return { title: reg?.title ?? null, config };
}

/**
 * ╪ó┘à╪º╪▒ ┘ç┘àΓÇî╪▒╪┤╪¬┘çΓÇî╪º█îΓÇî┘ç╪º█î ┘ê╪▒┘ê╪»█î ╪¿╪▒╪º█î ┘╛╪º┘å┘ê╪┤╪¬ ┌⌐╪º╪▒┘å╪º┘à┘ç ╪│┘à╪º
 * (┬½╪▒╪¬╪¿┘ç┘ö ┘à╪╣╪»┘ä ┌⌐┘ä ╪»╪▒ ╪▒╪┤╪¬┘ç ┘ê╪▒┘ê╪»█î / ┘à█î╪º┘å┌»█î┘å ┘à╪╣╪»┘ä ┘ê ┘ê╪º╪¡╪» ┘ç┘àΓÇî╪▒╪┤╪¬┘çΓÇî╪º█îΓÇî┘ç╪º┬╗).
 * ┘ç┘àΓÇî╪▒╪┤╪¬┘çΓÇî╪º█î = ┘ç┘à╪º┘å ╪▒╪┤╪¬┘ç + ┘ç┘à╪º┘å ╪│╪º┘ä ┘ê╪▒┘ê╪» (+ ┘ç┘à╪º┘å ╪¬╪▒┘à ┘ê╪▒┘ê╪» ╪»╪▒ ╪¡╪º┘ä╪¬ ╪¬╪▒┘à) + ┘ç┘à╪º┘å ╪»╪º┘å╪┤┌»╪º┘ç.
 * ╪▒╪¬╪¿┘ç █▒ = ╪¿╪º┘ä╪º╪¬╪▒█î┘å ┘à╪╣╪»┘ä. ╪»╪º┘å╪┤╪¼┘ê█î╪º┘å ┬½╪╣╪»┘à ┘à╪▒╪º╪¼╪╣┘ç / ╪º┘å╪╡╪▒╪º┘ü / ╪º╪«╪▒╪º╪¼┬╗ ╪»╪«█î┘ä ┘å█î╪│╪¬┘å╪».
 * ┘ü┘é╪╖ ╪»╪º┘å╪┤╪¼┘ê█î╪º┘å ╪»╪º╪▒╪º█î ┘à╪╣╪»┘ä (>█░ ┘ê╪º╪¡╪» ┘à┘ê╪½╪▒) ╪┤┘à╪▒╪»┘ç ┘à█îΓÇî╪┤┘ê┘å╪».
 */
export async function getCohortStats(studentId: number, scope: 'year' | 'term' = 'year'): Promise<{
  scope: 'year' | 'term';
  rank: number | null;
  total: number;
  avgGpa: number | null;
  avgPassed: number | null;
} | null> {
  await requireRole(['ADMIN', 'EDU_EXPERT', 'ARCHIVE_EXPERT', 'MILITARY_OFFICER', 'GRADUATEAFFAIRS']);
  // ≡ƒöÆ ┘à╪½┘ä getTranscriptRegulation: ┘å┘é╪┤ ┌⌐╪º┘ü█î ┘å█î╪│╪¬╪¢ ╪»╪º┘å╪┤╪¼┘ê ╪¿╪º█î╪» ╪»╪▒ ╪»╪º┘å╪┤┌»╪º┘ç ┘à╪¼╪º╪▓ ╪¿╪º╪┤╪».
  const uniGate = await requireStudentUniversity(studentId);
  if (!uniGate.ok) return null;
  const [me] = await db
    .select({ id: students.id, majorId: students.majorId, entryYear: students.entryYear, entryTerm: students.entryTerm, universityId: students.universityId })
    .from(students)
    .where(eq(students.id, studentId))
    .limit(1);
  if (!me || me.majorId == null || me.entryYear == null) return null;
  const conds = [
    eq(students.majorId, me.majorId),
    eq(students.entryYear, me.entryYear),
    // ╪╣╪»┘à ┘à╪▒╪º╪¼╪╣┘ç / ╪º┘å╪╡╪▒╪º┘ü / ╪º╪«╪▒╪º╪¼ ╪»╪▒ ╪▒╪¬╪¿┘ç ╪»╪«█î┘ä ┘å█î╪│╪¬┘å╪»
    notInArray(students.status, ['NO_SHOW', 'WITHDRAWN', 'EXPELLED']),
  ];
  if (scope === 'term' && me.entryTerm != null) conds.push(eq(students.entryTerm, me.entryTerm));
  if (me.universityId != null) conds.push(eq(students.universityId, me.universityId));
  const cohort = await db
    .select({ id: students.id })
    .from(students)
    .where(and(...conds));
  if (cohort.length === 0) return null;
  const { calculateOfficialGPA } = await import('@/lib/regulations-engine');
  const gpas: { id: number; gpa: number; passed: number }[] = [];
  for (const s of cohort) {
    try {
      const r = await calculateOfficialGPA(s.id);
      if (r.totalUnits > 0 && r.gpa > 0) gpas.push({ id: s.id, gpa: r.gpa, passed: r.passedUnits });
    } catch { /* ╪º█î┘å ╪»╪º┘å╪┤╪¼┘ê ╪»╪▒ ╪ó┘à╪º╪▒ ┘å┘à█îΓÇî╪ó█î╪» */ }
  }
  if (gpas.length === 0) {
    console.warn(`[cohort] no GPA for major=${me.majorId} entryYear=${me.entryYear} scope=${scope} (cohort=${cohort.length})`);
    return null;
  }
  const mine = gpas.find(g => g.id === studentId);
  const rank = mine ? 1 + gpas.filter(g => g.gpa > mine.gpa).length : null;
  const avgGpa = gpas.reduce((a, g) => a + g.gpa, 0) / gpas.length;
  const avgPassed = gpas.reduce((a, g) => a + g.passed, 0) / gpas.length;
  return { scope, rank, total: gpas.length, avgGpa, avgPassed };
}

/** ╪¬╪║█î█î╪▒ ╪ó█î█î┘åΓÇî┘å╪º┘à┘ç ┘à┘ä╪º┌⌐ ╪»╪º┘å╪┤╪¼┘ê (╪º╪▓ ┘╛╪▒┘ê┘å╪»┘ç █î╪º ┘à╪▒┌⌐╪▓ ╪ó█î█î┘åΓÇî┘å╪º┘à┘çΓÇî┘ç╪º) + ╪¿╪º╪▓┘à╪¡╪º╪│╪¿┘ç ┌⌐╪»ΓÇî┘ç╪º█î ┘ê╪╢╪╣█î╪¬ ┘ç┘à┘ç ┘å┘à╪▒╪º╪¬ */
export async function setStudentRegulationAction(
  studentId: number, regulationId: number,
): Promise<{ ok: boolean; error?: string; scanned?: number; updated?: number }> {
  let user: { id: number; roles: string[] };
  try {
    user = await requireRole(['ADMIN', 'EDU_EXPERT', 'GRADUATEAFFAIRS']);
  } catch {
    return { ok: false, error: '╪»╪│╪¬╪▒╪│█î ┘ä╪º╪▓┘à ╪▒╪º ┘å╪»╪º╪▒█î╪».' };
  }
  if (!studentId || !regulationId) return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê █î╪º ╪ó█î█î┘åΓÇî┘å╪º┘à┘ç ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: '╪»╪º┘å╪┤┌»╪º┘ç ┘ü╪╣╪º┘ä ┘å╪º┘à╪┤╪«╪╡ ╪º╪│╪¬.' };
  const [stuRow] = await db.select({ universityId: students.universityId })
    .from(students).where(eq(students.id, studentId)).limit(1);
  if (!stuRow) return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê █î╪º┘ü╪¬ ┘å╪┤╪».' };
  if (stuRow.universityId !== null && stuRow.universityId !== uni.id) {
    return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê ┘à╪¬╪╣┘ä┘é ╪¿┘ç ╪»╪º┘å╪┤┌»╪º┘ç ╪»█î┌»╪▒█î ╪º╪│╪¬.' };
  }
  try {
    await db.update(students).set({ regulationId }).where(and(
      eq(students.id, studentId),
      or(eq(students.universityId, uni.id), isNull(students.universityId)),
    ));
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪½╪¿╪¬ ┘å╪┤╪».' };
  }
  const actorRole = user.roles.includes('ADMIN')
    ? 'ADMIN' as const
    : user.roles.includes('GRADUATEAFFAIRS')
      ? 'GRADUATEAFFAIRS' as const
      : undefined;

  // ╪¿╪º╪▓┘à╪¡╪º╪│╪¿┘ç ┌⌐╪» ┘ê╪╢╪╣█î╪¬ ┘ç┘à┘ç ┘å┘à╪▒╪º╪¬ ┘å┘ç╪º█î█î ╪»╪º┘å╪┤╪¼┘ê ╪¿╪º ╪ó█î█î┘åΓÇî┘å╪º┘à┘ç ╪¼╪»█î╪»
  const { resolveSamaGradeStatusCode, syncStudentCourseRegulations } = await import('@/lib/resolve-sama-code');
  const { logGradeChange } = await import('@/lib/grade-change-log');
  const { isPassedStatusCode, REGULATION_FROZEN_CODES } = await import('@/lib/grade-status-codes');
  let scanned = 0;
  let updated = 0;
  try {
    const enrs = await db
      .select({
        enrollmentId: enrollments.id,
        offeringId: enrollments.offeringId,
        courseId: course_offerings.courseId,
        gradeValue: enrollments.gradeValue,
        currentCode: enrollments.samaGradeStatusCode,
      })
      .from(enrollments)
      .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
      .where(and(eq(enrollments.studentId, studentId), eq(enrollments.gradeStatus, 'FINALIZED')));
    scanned = enrs.length;
    for (const enr of enrs) {
      const cur = enr.currentCode?.trim() || null;
      // ┌⌐╪» ┘é╪¿┘ê┘ä█î ╪«╪º╪╡ (┘à╪½┘ä █▒█▓ ╪¼╪¿╪▒╪º┘å█î) ┌⌐┘ç ╪»╪│╪¬█î █î╪º ╪¬╪╣╪▒█î┘ü█î ╪½╪¿╪¬ ╪┤╪»┘ç ╪¡┘ü╪╕ ╪┤┘ê╪»
      if (cur && cur !== '1' && isPassedStatusCode(cur)) continue;
      // ┌⌐╪»ΓÇî┘ç╪º█î ┘à┘å╪¼┘à╪» (█╡/█╢/█╖/█▓█▓) ┘ç╪▒┌»╪▓ ╪¿╪º ╪ó╪¿╪┤╪º╪▒ ╪ó█î█î┘åΓÇî┘å╪º┘à┘ç ╪╣┘ê╪╢ ┘å┘à█îΓÇî╪┤┘ê┘å╪»
      if (cur && REGULATION_FROZEN_CODES.has(cur)) continue;
      const correct = await resolveSamaGradeStatusCode(studentId, enr.offeringId, enr.gradeValue, cur);
      if (correct === cur) continue;
      await db
        .update(enrollments)
        .set({
          samaGradeStatusCode: correct,
          originalSamaCode: sql`COALESCE(${enrollments.originalSamaCode}, ${enrollments.samaGradeStatusCode})`,
        })
        .where(eq(enrollments.id, enr.enrollmentId));
      await logGradeChange({
        enrollmentId: enr.enrollmentId,
        studentId,
        offeringId: enr.offeringId,
        action: 'REGULATION_CASCADE',
        oldGradeValue: enr.gradeValue,
        newGradeValue: enr.gradeValue,
        oldGradeStatus: 'FINALIZED',
        newGradeStatus: 'FINALIZED',
        oldSamaStatusCode: cur,
        newSamaStatusCode: correct,
        reason: '╪¿╪º╪▓╪¿█î┘å█î ╪«┘ê╪»┌⌐╪º╪▒ ┌⌐╪» ┘ê╪╢╪╣█î╪¬ ┘╛╪│ ╪º╪▓ ╪¬╪║█î█î╪▒ ╪ó█î█î┘åΓÇî┘å╪º┘à┘ç ┘à┘ä╪º┌⌐ ╪»╪º┘å╪┤╪¼┘ê',
        actorUserId: user.id,
        actorRole,
      });
      updated++;
    }
    // ╪º╪╖┘à█î┘å╪º┘å ╪▓┘å╪¼█î╪▒┘çΓÇî╪º█î ┘ç╪▒ ╪»╪▒╪│ (╪º╪½╪▒ ┘à╪╣╪»┘ä ┘à╪▒╪»┘ê╪»█î ┘╛╪│ ╪º╪▓ ┘é╪¿┘ê┘ä█î ╪¿╪╣╪»█î)
    const courseIds = [...new Set(enrs.map(e => e.courseId))];
    for (const cid of courseIds) {
      try {
        await syncStudentCourseRegulations(studentId, cid, { actorUserId: user.id, actorRole });
      } catch { /* ╪º╪»╪º┘à┘ç ╪¿╪º ╪¿┘é█î┘ç ╪»╪▒┘ê╪│ */ }
    }
  } catch { /* ╪ó█î█î┘åΓÇî┘å╪º┘à┘ç ╪╣┘ê╪╢ ╪┤╪»┘ç╪¢ ╪«╪╖╪º█î ╪¿╪º╪▓╪¿█î┘å█î ┌⌐╪»ΓÇî┘ç╪º ╪▒╪º ┌»╪▓╪º╪▒╪┤ ┘å┘à█îΓÇî┌⌐┘å█î┘à */ }
  revalidatePath('/admin/students');
  return { ok: true, scanned, updated };
}

export type TranscriptRow = {
  enrollmentId?: number | null;
  offeringId?: number | null;
  termCode: string;
  termTitle: string | null;
  courseCode: string;
  courseTitle: string;
  units: string | null;
  courseType: string | null;
  gradeValue: string | null;
  gradeStatus: string;
  /** ╪╣█î┘å ╪╣┘å┘ê╪º┘å ╪│╪¬┘ê┘å ┬½╪╣┘å┘ê╪º┘å┬╗ ┘ü╪º█î┘ä ┘ê╪╢╪╣ ┘å┘à╪▒┘ç (╪º╪▓ ┘à█î╪▓ ╪¬╪╖╪¿█î┘é GRADE_STATUS) */
  gradeStatusTitle: string | null;
  /** ┌⌐╪» ╪«╪º┘à ┘ê╪╢╪╣ ┘å┘à╪▒┘ç (markStat) █î╪º samaGradeStatusCode ΓÇö ╪¿╪▒╪º█î ┘å┘à╪º█î╪┤ ┌⌐┘ê╪¬╪º┘ç ╪»╪▒ ╪¼╪»┘ê┘ä + ╪▒╪º┘ç┘å┘à╪º█î ┌⌐╪» ╪»╪▒ ┘╛╪º█î█î┘å ┌⌐╪º╪▒┘å╪º┘à┘ç */
  gradeStatusCode: string | null;
  offeringType: string | null;
  /** ┘ê╪╢╪╣█î╪¬ ┘ç┘à╪º┘å ┘å█î┘à╪│╪º┘ä (╪º╪▓ ┘ê╪╢╪╣┘è╪¬ ┘å┘è┘à╪│╪º┘ä ╪»╪º┘å╪┤╪¼┘ê┘è╪º┘å) + ┘à╪┤╪▒┘ê╪╖█î ┘ü╪º█î┘ä */
  termStatusTitle: string | null;
  termProbation: boolean | null;
  /** ╪ó█î█î┘åΓÇî┘å╪º┘à┘ç ╪º╪╣┘à╪º┘äΓÇî╪┤╪»┘ç ╪▒┘ê█î ╪º█î┘å ╪»╪▒╪│ (┘ü┘é╪╖ ┘ê┘é╪¬█î ┘å┘à╪▒┘ç ┘à╪▒╪»┘ê╪»█î ╪¡╪░┘ü ╪┤╪»┘ç ╪¿╪º╪┤╪») */
  _excludedByRegulation?: string;
};

/** ┘å┘é╪┤┘ç ┌⌐╪» ╪╣╪»╪»█î ┘ê╪╢╪╣ ┘å┘à╪▒┘ç ΓåÆ ╪╣█î┘å ╪╣┘å┘ê╪º┘å ┘ü╪º█î┘ä ┘à╪▒╪¼╪╣ (DB ╪º┘ê┘ä╪î ╪½╪º╪¿╪¬ ╪│╪▒╪º╪│╪▒█î fallback) */
async function gradeStatusTitleMap(): Promise<Map<string, string>> {
  const { GRADE_STATUS_CODES } = await import('@/lib/grade-status-codes');
  const map = new Map<string, string>();
  for (const g of GRADE_STATUS_CODES) {
    if (!map.has(g.code)) map.set(g.code, g.title);
  }
  try {
    const rows = await db
      .select({ code: legacy_code_maps.legacyCode, title: legacy_code_maps.legacyTitle })
      .from(legacy_code_maps)
      .where(eq(legacy_code_maps.domain, 'GRADE_STATUS'));
    for (const r of rows) {
      // ╪╣█î┘å ╪╣┘å┘ê╪º┘å ┘ü╪º█î┘ä ┘à╪▒╪¼╪╣ ╪»╪º┘å╪┤┌»╪º┘ç (╪º┌»╪▒ ╪»╪º╪┤╪¬) ╪¿╪▒ ╪½╪º╪¿╪¬ ╪│╪▒╪º╪│╪▒█î ┘à┘é╪»┘à ╪º╪│╪¬
      if (r.code && r.title) map.set(r.code, r.title);
    }
  } catch { /* ┘à█î╪▓ ╪¬╪╖╪¿█î┘é ╪«╪º┘ä█î ╪¿╪º╪┤╪»╪î ╪½╪º╪¿╪¬ ╪│╪▒╪º╪│╪▒█î ┌⌐╪º┘ü█î ╪º╪│╪¬ */ }
  return map;
}

function markStatOf(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    const ms = String(j?.markStat ?? '').trim();
    return ms || null;
  } catch { return null; }
}

export async function getTranscript(studentId: number): Promise<TranscriptRow[]> {
  await requireRole(['ADMIN', 'EDU_EXPERT', 'ARCHIVE_EXPERT', 'MILITARY_OFFICER', 'GRADUATEAFFAIRS']);
  // ≡ƒöÆ ┘à╪▒╪▓ ╪»╪º┘å╪┤┌»╪º┘ç: ┌⌐╪º╪▒┘å╪º┘à┘ç┘ö ┌⌐╪º┘à┘ä ╪»╪º╪»┘ç┘ö ╪¡╪│╪º╪│ ╪º╪│╪¬. ╪¿╪»┘ê┘å ╪º█î┘å ┌»█î╪¬╪î █î┌⌐ ┌⌐╪º╪▒╪┤┘å╪º╪│
  //   ╪¿╪º █î┌⌐ studentId ╪»┘ä╪«┘ê╪º┘ç ┌⌐╪º╪▒┘å╪º┘à┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê█î ╪»╪º┘å╪┤┌»╪º┘ç ╪»█î┌»╪▒ ╪▒╪º ┘à█îΓÇî╪«┘ê╪º┘å╪».
  const uniGate = await requireStudentUniversity(studentId);
  if (!uniGate.ok) return [];
  const [stu] = await db
    .select({ id: students.id, code: students.studentCode, universityCode: universities.code })
    .from(students)
    .leftJoin(universities, eq(universities.id, students.universityId))
    .where(eq(students.id, studentId))
    .limit(1);
  if (!stu) return [];
  // ╪»╪º┘à┘å┘ç┘ö ┘å┘à╪▒╪º╪¬ ┘é╪»█î┘à█î: legacy_grades ╪│╪¬┘ê┘å ╪»╪º┘å╪┤┌»╪º┘ç ┘å╪»╪º╪▒╪» ┘ê ╪¿╪º sourceCode ┘à╪▒╪▓╪¿┘å╪»█î
  // ┘à█îΓÇî╪┤┘ê╪» (┘é╪▒╪º╪▒╪»╪º╪»: sourceCode = universities.code). ╪¿╪»┘ê┘å ╪º█î┘å ╪»╪º┘à┘å┘ç╪î ┘╛█î┘ê╪│╪¬┘å
  // ╪▒┘ê█î studentCode ┌⌐╪»┘É ┘ê╪╢╪╣█î╪¬┘É ╪»╪º┘å╪┤┌»╪º┘ç┘É ╪»█î┌»╪▒ ╪▒╪º ╪▒┘ê█î ┌⌐╪º╪▒┘å╪º┘à┘ç ┘à█îΓÇî┘å╪┤╪º┘å╪» ΓçÆ ┘ç█î┌å
  // ┘╛█î┘ê╪│╪¬┘É ╪¿█îΓÇî╪»╪º┘à┘å┘çΓÇî╪º█î ╪º┘å╪¼╪º┘à ┘å┘à█îΓÇî╪»┘ç█î┘à (╪¡╪¬█î ┘ê┘é╪¬█î ╪»╪º┘å╪┤┌»╪º┘ç ╪»╪º┘å╪┤╪¼┘ê NULL ╪º╪│╪¬).
  const legacySource = legacySourceCodeFor(stu.universityCode);
  if (!legacySource) {
    console.warn(`[transcript] ╪»╪º┘å╪┤┌»╪º┘ç ╪»╪º┘å╪┤╪¼┘ê█î ${studentId} ┘å╪º┘à╪┤╪«╪╡ ΓÇö ┘å┘à╪▒╪º╪¬ ╪│█î╪│╪¬┘à ┘é╪»█î┘à█î ┘å╪º╪»█î╪»┘ç ┌»╪▒┘ü╪¬┘ç ╪┤╪».`);
  }
  const titleMap = await gradeStatusTitleMap();
  // ┘ê╪╢╪╣█î╪¬ ┘å█î┘à╪│╪º┘äΓÇî┘ç╪º (╪╣┘å┘ê╪º┘å + ┘à╪┤╪▒┘ê╪╖█î ┘ü╪º█î┘ä) ΓÇö █î┌⌐ ┌⌐┘ê╪ª╪▒█î ╪¿╪▒╪º█î ┘ç┘à┘ç ╪¬╪▒┘àΓÇî┘ç╪º
  const termStates = new Map<string, { title: string | null; probation: boolean | null }>();
  try {
    const stRows = await db
      .select({ termCode: student_term_states.termCode, title: student_term_states.statusTitle, probation: student_term_states.isProbation })
      .from(student_term_states)
      .where(eq(student_term_states.studentId, studentId));
    for (const r of stRows) {
      termStates.set(r.termCode, {
        title: r.title,
        probation: r.probation == null ? null : Number(r.probation) === 1,
      });
    }
  } catch { /* ╪¼╪»┘ê┘ä ┘ç┘å┘ê╪▓ ╪│╪º╪«╪¬┘ç ┘å╪┤╪»┘ç ╪¿╪º╪┤╪» */ }
  const exactTitle = (markStat: string | null): string | null =>
    markStat ? titleMap.get(markStat) ?? null : null;
  // enrollments (╪│╪º┘à╪º┘å┘ç ╪¼╪»█î╪» ΓÇö ╪º╪▓ ╪│┘à╪º) + ╪º╪¬╪╡╪º┘ä raw ┘ê╪╢╪╣ ┘å┘à╪▒┘ç ╪º╪▓ legacy
  const ens = await db
    .select({
      enrollmentId: enrollments.id,
      offeringId: enrollments.offeringId,
      termCode: academic_terms.termCode,
      termTitle: academic_terms.title,
      courseCode: courses.code,
      courseTitle: courses.title,
      units: courses.units,
      courseType: courses.courseType,
      gradeValue: enrollments.gradeValue,
      gradeStatus: enrollments.gradeStatus,
      offeringType: course_offerings.offeringType,
      samaGradeStatusCode: enrollments.samaGradeStatusCode,
      legacyRaw: sql<string | null>`lg.raw`,
      legacySource: sql<string | null>`lg."sourceCode"`,
    })
    .from(enrollments)
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .innerJoin(academic_terms, eq(academic_terms.id, course_offerings.termId))
    .leftJoin(
      sql`legacy_grades lg`,
      legacySource
        ? sql`lg."studentCode" = ${stu.code} AND lg."termCode" = ${academic_terms.termCode} AND lg."courseCode" = ${courses.code} AND lg."sourceCode" = ${legacySource}`
        : sql`false`,
    )
    .where(eq(enrollments.studentId, studentId))
    .orderBy(desc(academic_terms.termCode), courses.code);
  if (ens.length) {
    const rows: TranscriptRow[] = ens.map(r => {
      const ts = termStates.get(r.termCode);
      // ┘ü┘é╪╖ raw ┘ç┘à█î┘å ┘à╪¿╪»╪ú ╪¡┘é ┘à┘ç╪▒ ┌⌐╪» ┘ê╪╢╪╣█î╪¬ ╪▒╪º ╪»╪º╪▒╪» (┘å┘ç ╪▒╪»█î┘ü ┘ç┘àΓÇî┌⌐╪»┘É ╪»╪º┘å╪┤┌»╪º┘ç ╪»█î┌»╪▒)
      const ownRaw = legacyRowOfSource([{ sourceCode: r.legacySource }], legacySource).length ? r.legacyRaw : null;
      // ╪º┘ê┘ä┘ê█î╪¬: samaGradeStatusCode ╪º╪▓ enrollments (╪¿┘çΓÇî╪▒┘ê╪▓ ╪¬┘ê╪│╪╖ ╪º╪»┘à█î┘å) ┘ê ╪│┘╛╪│ markStat ┘é╪»█î┘à█î
      const code = r.samaGradeStatusCode ?? markStatOf(ownRaw) ?? null;
      return {
        enrollmentId: r.enrollmentId,
        offeringId: r.offeringId,
        termCode: r.termCode,
        termTitle: r.termTitle,
        courseCode: r.courseCode,
        courseTitle: r.courseTitle,
        units: r.units ? String(r.units) : null,
        courseType: r.courseType,
        gradeValue: r.gradeValue ? String(r.gradeValue) : null,
        gradeStatus: r.gradeStatus,
        gradeStatusTitle: exactTitle(code),
        gradeStatusCode: code,
        offeringType: r.offeringType,
        termStatusTitle: ts?.title ?? null,
        termProbation: ts?.probation ?? null,
      };
    });
    // ╪»╪▒┘ê╪│ ╪¡╪░┘üΓÇî╪┤╪»┘çΓÇî╪º█î ┌⌐┘ç enrollment ┘å╪»╪º╪▒┘å╪» (┘à╪½┘ä ╪¡╪░┘ü ╪ó┘à┘ê╪▓╪┤█î ┌⌐╪» █╖) ┘ü┘é╪╖ ╪¿╪▒╪º█î ┘å┘à╪º█î╪┤ ╪¿┘ç ┌⌐╪º╪▒┘å╪º┘à┘ç ╪º╪╢╪º┘ü┘ç ┘à█îΓÇî╪┤┘ê┘å╪»╪¢
    // ╪¡╪░┘ü ╪»╪▒ ╪¡╪░┘ü ┘ê ╪º╪╢╪º┘ü┘ç (┌⌐╪» █▒-) ╪»╪▒ ┌⌐╪º╪▒┘å╪º┘à┘ç ┘å┘à█îΓÇî╪ó█î╪». ╪º█î┘å ╪▒╪»█î┘üΓÇî┘ç╪º ╪»╪▒ ╪¼┘à╪╣ ┘ê╪º╪¡╪»/┘à╪╣╪»┘ä ╪º╪½╪▒ ┘å╪»╪º╪▒┘å╪».
    try {
      const { isDroppedStatusCode } = await import('@/lib/grade-status-codes');
      const seen = new Set(ens.map(e => `${e.termCode}|${e.courseCode}`));
      const legRows = legacySource
        ? await db
            .select({
              sourceCode: legacy_grades.sourceCode,
              termCode: legacy_grades.termCode,
              courseCode: legacy_grades.courseCode,
              courseTitle: legacy_grades.courseTitle,
              units: legacy_grades.units,
              gradeValue: legacy_grades.gradeValue,
              gradeStatus: legacy_grades.gradeStatus,
              raw: legacy_grades.raw,
            })
            .from(legacy_grades)
            .where(and(eq(legacy_grades.studentCode, stu.code), eq(legacy_grades.sourceCode, legacySource)))
            .limit(1000)
        : [];
      const legs = legacyRowOfSource(legRows, legacySource);
      for (const l of legs) {
        if (seen.has(`${l.termCode}|${l.courseCode}`)) continue;
        const code = markStatOf(l.raw);
        if (!code || code === '-1' || !isDroppedStatusCode(code)) continue;
        const ts = termStates.get(l.termCode);
        rows.push({
          enrollmentId: null,
          offeringId: null,
          termCode: l.termCode,
          termTitle: null,
          courseCode: l.courseCode,
          courseTitle: l.courseTitle || `╪»╪▒╪│ ${l.courseCode}`,
          units: l.units ? String(l.units) : null,
          courseType: null,
          gradeValue: l.gradeValue ? String(l.gradeValue) : null,
          gradeStatus: l.gradeStatus,
          gradeStatusTitle: exactTitle(code),
          gradeStatusCode: code,
          offeringType: null,
          termStatusTitle: ts?.title ?? null,
          termProbation: ts?.probation ?? null,
        });
      }
      rows.sort((a, b) => b.termCode.localeCompare(a.termCode, 'en') || a.courseCode.localeCompare(b.courseCode, 'en'));
    } catch { /* ╪¿╪»┘ê┘å ╪▒╪»█î┘ü ╪¡╪░┘ü╪î ┘ç┘à╪º┘å ┘å┘à╪▒╪º╪¬ ╪½╪¿╪¬ΓÇî╪┤╪»┘ç ╪¿╪▒┘à█îΓÇî┌»╪▒╪»╪» */ }
    return rows;
  }
  // fallback: legacy_grades (╪º┌»╪▒ ┘ç┘å┘ê╪▓ promote ┘å╪┤╪»┘ç) ΓÇö ┘ü┘é╪╖ ┘à╪¿╪»╪ú ┘ç┘à█î┘å ╪»╪º┘å╪┤┌»╪º┘ç
  const fallbackRows = legacySource
    ? await db
        .select({
          sourceCode: legacy_grades.sourceCode,
          termCode: legacy_grades.termCode,
          courseCode: legacy_grades.courseCode,
          courseTitle: legacy_grades.courseTitle,
          units: legacy_grades.units,
          gradeValue: legacy_grades.gradeValue,
          gradeStatus: legacy_grades.gradeStatus,
          raw: legacy_grades.raw,
        })
        .from(legacy_grades)
        .where(and(eq(legacy_grades.studentCode, stu.code), eq(legacy_grades.sourceCode, legacySource)))
        .orderBy(desc(legacy_grades.termCode), legacy_grades.courseCode)
        .limit(500)
    : [];
  const legs = legacyRowOfSource(fallbackRows, legacySource);
  return legs.map(r => {
    const ts = termStates.get(r.termCode);
    const code = markStatOf(r.raw);
    return {
      enrollmentId: null,
      offeringId: null,
      termCode: r.termCode,
      termTitle: null,
      courseCode: r.courseCode,
      courseTitle: r.courseTitle || `╪»╪▒╪│ ${r.courseCode}`,
      units: r.units ? String(r.units) : null,
      courseType: null,
      gradeValue: r.gradeValue ? String(r.gradeValue) : null,
      gradeStatus: r.gradeStatus,
      gradeStatusTitle: exactTitle(code),
      gradeStatusCode: code,
      offeringType: null,
      termStatusTitle: ts?.title ?? null,
      termProbation: ts?.probation ?? null,
    };
  });
}

/** ┘ü╪╣╪º┘ä/╪║█î╪▒┘ü╪╣╪º┘äΓÇî╪│╪º╪▓█î ┬½┌⌐╪º┘à┘ä┬╗ ╪¡╪│╪º╪¿ ┌⌐╪º╪▒╪¿╪▒ (╪»╪º┘å╪┤╪¼┘ê / ╪º╪│╪¬╪º╪» / ┌⌐╪º╪▒╪¿╪▒) ΓÇö ┘ü┘é╪╖ ADMIN
 *  ╪║█î╪▒┘ü╪╣╪º┘äΓÇî╪│╪º╪▓█î = ╪¬┘à╪º┘à ┘å╪┤╪│╪¬ΓÇî┘ç╪º ╪¡╪░┘ü ┘à█îΓÇî╪┤┘ê┘å╪»╪î ┘╛╪▒┘ê┘å╪»┘çΓÇî┘ç╪º█î ╪º╪│╪¬╪º┘ü/╪»╪º┘å╪┤╪¼┘ê ╪║█î╪▒┘ü╪╣╪º┘ä╪î
 *  ┌⌐╪»ΓÇî┘ç╪º█î █î┌⌐ΓÇî╪¿╪º╪▒ ┘à╪╡╪▒┘ü (OTP) ┘à╪╣┘ä┘é ┘ä╪║┘ê ┘à█îΓÇî╪┤┘ê┘å╪». ┘ê╪▒┘ê╪» ┘ê╪¿╪î ┌⌐╪º╪▒╪¬╪º╪¿┘ä╪î ╪¿╪▒┘å╪º┘à┘çΓÇî╪▒█î╪▓█î
 *  ┘ê API┘ç╪º ╪¿╪▒╪º█î ╪º█î┘å ┌⌐╪º╪▒╪¿╪▒ ┘é╪╖╪╣ ┘à█îΓÇî╪┤┘ê╪». */
export async function setUserActiveAction(
  userId: number, active: boolean,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ╪º╪¼╪º╪▓┘ç ┘ü╪╣╪º┘ä/╪║█î╪▒┘ü╪╣╪º┘äΓÇî╪│╪º╪▓█î ┌⌐╪º╪▒╪¿╪▒ ╪▒╪º ╪»╪º╪▒╪».' };
  }
  if (!userId) return { ok: false, error: '┌⌐╪º╪▒╪¿╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  try {
    await db.transaction(async (tx) => {
      await tx.update(users).set({ isActive: active ? 1 : 0 }).where(eq(users.id, userId));
      if (!active) {
        // █▒) ╪¬┘à╪º┘à ┘å╪┤╪│╪¬ΓÇî┘ç╪º█î ┘ü╪╣╪º┘ä ┌⌐╪º╪▒╪¿╪▒ ╪▒╪º ╪¡╪░┘ü ┘à█îΓÇî┌⌐┘å█î┘à (╪«╪º╪▒╪¼ ╪º╪▓ ╪│╪º┘à╪º┘å┘ç ┘à█îΓÇî╪┤┘ê┘å╪»)
        await tx.delete(sessions).where(eq(sessions.userId, userId));
        // █▓) ┘╛╪▒┘ê┘å╪»┘çΓÇî┘ç╪º█î ╪º╪│╪¬╪º┘ü ╪║█î╪▒┘ü╪╣╪º┘ä ╪┤┘ê┘å╪» ╪¬╪º ╪»╪▒ ┘ä█î╪│╪¬ΓÇî┘ç╪º█î ╪¿╪▒┘å╪º┘à┘çΓÇî╪▒█î╪▓█î/┘à╪»█î╪▒█î╪¬ ┘å╪º┘╛╪»█î╪» ╪┤┘ê┘å╪»
        await tx.update(staff).set({ isActive: 0 }).where(eq(staff.userId, userId));
        // █│) OTP┘ç╪º█î ┘à╪╣┘ä┘é┘É ┘à╪▒╪¬╪¿╪╖ ╪¿╪º ╪º╪│╪¬╪º┘üΓÇî┘ç╪º█î ╪º█î┘å ┌⌐╪º╪▒╪¿╪▒ ╪▒╪º ╪║█î╪▒┘ü╪╣╪º┘ä ┌⌐┘å█î┘à
        const staffIds = await tx.select({ id: staff.id }).from(staff).where(eq(staff.userId, userId));
        const sids = staffIds.map(s => s.id);
        if (sids.length) {
          await tx.delete(signature_otps).where(and(eq(signature_otps.isUsed, 0), inArray(signature_otps.staffId, sids)));
          await tx.delete(doc_sign_otps).where(and(eq(doc_sign_otps.isUsed, 0), inArray(doc_sign_otps.staffId, sids)));
          await tx.delete(grade_submission_otps).where(and(eq(grade_submission_otps.isUsed, 0), inArray(grade_submission_otps.staffId, sids)));
        }
      } else {
        // ┘ü╪╣╪º┘äΓÇî╪│╪º╪▓█î: ┘╛╪▒┘ê┘å╪»┘ç ╪º╪│╪¬╪º┘ü ╪»┘ê╪¿╪º╪▒┘ç ┘ü╪╣╪º┘ä ┘à█îΓÇî╪┤┘ê╪»
        await tx.update(staff).set({ isActive: 1 }).where(eq(staff.userId, userId));
      }
    });
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪½╪¿╪¬ ┘å╪┤╪».' };
  }
  revalidatePath('/admin/students');
  return { ok: true };
}

/** ┘à╪┤╪«╪╡ ┌⌐╪▒╪»┘å ┘å┘é╪┤ΓÇî┘ç╪º█î █î┌⌐ ╪¡╪│╪º╪¿ ╪¿╪▒ ╪º╪│╪º╪│ ╪▒╪»█î┘üΓÇî┘ç╪º█î ╪»╪º┘å╪┤╪¼┘ê█î/┌⌐╪º╪▒┘à┘å╪» ΓÇö ╪▒╪»█î┘üΓÇî┘ç╪º█î ╪¼╪º╪º┘ü╪¬╪º╪»┘ç┘ö user_roles ╪│╪º╪«╪¬┘ç ┘à█îΓÇî╪┤┘ê┘å╪» */
async function ensureAccountRoles(userId: number): Promise<void> {
  const [stu] = await db.select({ id: students.id }).from(students).where(eq(students.userId, userId)).limit(1);
  const [stf] = await db.select({ id: staff.id }).from(staff).where(eq(staff.userId, userId)).limit(1);
  for (const code of [stu ? 'STUDENT' : null, stf ? 'PROFESSOR' : null].filter(Boolean) as string[]) {
    const [r] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, code)).limit(1);
    if (r) {
      await db.insert(user_roles).values({ userId, roleId: r.id })
        .onConflictDoNothing({ target: [user_roles.userId, user_roles.roleId] })
        .catch(() => {});
      clearPermissionCache();
    }
  }
}

/**
 * ╪¬╪║█î█î╪▒ ╪▒┘à╪▓ ╪╣╪¿┘ê╪▒ ┌⌐╪º╪▒╪¿╪▒ ╪¬┘ê╪│╪╖ ┘à╪»█î╪▒ ΓÇö ┘ü┘é╪╖ ADMIN.
 * ≡ƒöÆ ┌⌐┘ü/╪│┘é┘ü ╪╖┘ê┘ä ╪»┘é█î┘é╪º┘ï ╪¿╪º ╪º╪│╪¬╪º┘å╪»╪º╪▒╪» ╪│╪º┘à╪º┘å┘ç (changePassword ╪»╪▒ auth.ts: █▒█░ ╪¬╪º █▒█▓█╕)
 * █î┌⌐█î ╪º╪│╪¬╪¢ ┘╛█î╪┤ ╪º╪▓ ╪º█î┘å █┤ ╪¬╪º █╢█┤ ╪¿┘ê╪» ┘ê ╪▒┘à╪▓ ┬½abcd┬╗ ┘╛╪░█î╪▒┘ü╪¬┘ç ┘à█îΓÇî╪┤╪».
 */
export async function resetUserPasswordAction(
  userId: number, newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ╪º╪¼╪º╪▓┘ç ╪¬╪║█î█î╪▒ ╪▒┘à╪▓ ┌⌐╪º╪▒╪¿╪▒╪º┘å ╪▒╪º ╪»╪º╪▒╪».' };
  }
  const pw = String(newPassword || '').trim();
  if (!userId) return { ok: false, error: '┌⌐╪º╪▒╪¿╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const policyError = checkNewPassword(pw, { minLength: PASSWORD_MIN_LENGTH_STUDENT });
  if (policyError) return { ok: false, error: policyError };
  try {
    const passwordHash = await hashPassword(pw);
    // ≡ƒöÆ ╪▒█î╪│╪¬ ╪▒┘à╪▓ = ╪º╪¿╪╖╪º┘ä ┘å╪┤╪│╪¬ΓÇî┘ç╪º ╪»╪▒ ┘ç┘à╪º┘å ╪¬╪▒╪º┌⌐┘å╪┤ (╪º┘ä┌»┘ê█î setUserActiveAction)
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangePassword: 1 }).where(eq(users.id, userId));
      await tx.delete(sessions).where(eq(sessions.userId, userId));
    });
    await ensureAccountRoles(userId);
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪½╪¿╪¬ ┘å╪┤╪».' };
  }
  revalidatePath('/admin/students');
  return { ok: true };
}

/** ╪¿╪º╪▓┘å╪┤╪º┘å█î ┌»╪▒┘ê┘ç█î ╪▒┘à╪▓ ╪¡╪│╪º╪¿ΓÇî┘ç╪º█î ╪»╪º┘å╪┤╪¼┘ê█î╪º┘å/╪º╪│╪º╪¬█î╪» (+ ╪│╪º╪«╪¬ ┘å┘é╪┤ΓÇî┘ç╪º█î ╪¼╪º╪º┘ü╪¬╪º╪»┘ç) ΓÇö ┘ü┘é╪╖ ADMIN */
export async function bulkResetPasswordsAction(
  scope: 'student' | 'professor', newPassword: string,
): Promise<{ ok: boolean; error?: string; count?: number }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ╪º╪¼╪º╪▓┘ç ╪º█î┘å ╪╣┘à┘ä█î╪º╪¬ ╪▒╪º ╪»╪º╪▒╪».' };
  }
  const pw = String(newPassword || '').trim();
  // ≡ƒöÆ ┘ç┘à╪º┘å ╪º╪│╪¬╪º┘å╪»╪º╪▒╪» ╪│╪º┘à╪º┘å┘ç ΓÇö ╪▒┘à╪▓ ┘à╪┤╪¬╪▒┌⌐ ┌»╪▒┘ê┘ç█î ┘ç┘à ┘å╪¿╪º█î╪» ╪╢╪╣█î┘ü ╪¿╪º╪┤╪».
  const policyError = checkNewPassword(pw, { minLength: PASSWORD_MIN_LENGTH_STUDENT });
  if (policyError) return { ok: false, error: policyError };
  const scopeWhere = scope === 'professor'
    ? `EXISTS (SELECT 1 FROM staff st WHERE st."userId" = users.id)`
    : `EXISTS (SELECT 1 FROM students st WHERE st."userId" = users.id)`;
  // ≡ƒöº ╪▒┘ü╪╣ ╪¿╪º┌» SQL: ╪»╪▒ INSERT ╪▓█î╪▒ ╪¼╪»┘ê┘ä ╪¿╪º ┘å╪º┘à ┘à╪│╪¬╪╣╪º╪▒ u ╪ó┘à╪»┘ç╪î ┘╛╪│ ╪┤╪▒╪╖ ╪»╪º┘à┘å┘ç ┘ç┘à ╪¿╪º█î╪» u.id ╪¿╪º╪┤╪»
  const scopeWhereAlias = scope === 'professor'
    ? `EXISTS (SELECT 1 FROM staff st WHERE st."userId" = u.id)`
    : `EXISTS (SELECT 1 FROM students st WHERE st."userId" = u.id)`;
  const roleCode = scope === 'professor' ? 'PROFESSOR' : 'STUDENT';
  const uni2 = await getCurrentUniversity().catch(() => null);
  if (!uni2) return { ok: false, error: '╪»╪º┘å╪┤┌»╪º┘ç ┘ü╪╣╪º┘ä ┘å╪º┘à╪┤╪«╪╡ ╪º╪│╪¬.' };
  const uniWhere2 = sql`(users."universityId" = ${uni2.id} OR users."universityId" IS NULL)`;
  try {
    const hash = await hashPassword(pw);
    const idsRes = await db.execute(sql<{ id: number }>`
      SELECT id FROM users
      WHERE "isActive" = 1 AND ${sql.raw(scopeWhere)} AND ${uniWhere2}
    `);
    const idsRows = execRows<{ id: number }>(idsRes);
    const affectedIds = idsRows.map((r) => Number(r.id)).filter(Number.isInteger);
    // ≡ƒöÆ ╪▒█î╪│╪¬ ╪▒┘à╪▓ = ╪º╪¿╪╖╪º┘ä ┘å╪┤╪│╪¬ΓÇî┘ç╪º ╪»╪▒ ┘ç┘à╪º┘å ╪¬╪▒╪º┌⌐┘å╪┤ (╪º┘ä┌»┘ê█î setUserActiveAction)
    const upd = await db.transaction(async (tx) => {
      const u = await tx.execute(sql`
        UPDATE users SET "passwordHash" = ${hash}, "mustChangePassword" = 1
        WHERE "isActive" = 1 AND ${sql.raw(scopeWhere)} AND ${uniWhere2}
      `);
      if (affectedIds.length) {
        await tx.delete(sessions).where(inArray(sessions.userId, affectedIds));
      }
      return u;
    });
    const count = execRowCount(upd);
    // ╪│╪º╪«╪¬ ┘å┘é╪┤ ╪¿╪▒╪º█î ╪¡╪│╪º╪¿ΓÇî┘ç╪º█î ┌»╪▒┘ê┘ç█î ┌⌐┘ç ╪▒╪»█î┘ü user_roles ┘å╪»╪º╪▒┘å╪»
    await db.execute(sql`
      INSERT INTO user_roles ("userId", "roleId")
      SELECT u.id, r.id FROM users u
      JOIN roles r ON r.code = ${roleCode}
      WHERE ${sql.raw(scopeWhereAlias)}
        AND (u."universityId" = ${uni2.id} OR u."universityId" IS NULL)
        AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur."userId" = u.id AND ur."roleId" = r.id)
      ON CONFLICT ("userId", "roleId") DO NOTHING
    `);
    return { ok: true, count };
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪º┘å╪¼╪º┘à ┘å╪┤╪».' };
  } finally {
    revalidatePath('/admin/students');
  }
}

/** ╪º╪¼╪¿╪º╪▒ ╪¬╪║█î█î╪▒ ╪▒┘à╪▓ ╪»╪▒ ┘ê╪▒┘ê╪» ╪¿╪╣╪»█î ╪¿╪▒╪º█î █î┌⌐ ╪»╪│╪¬┘ç (╪▒┘à╪▓ ┘ü╪╣┘ä█î ╪»╪│╪¬ ┘å┘à█îΓÇî╪«┘ê╪▒╪») ΓÇö ┘ü┘é╪╖ ADMIN */
export async function bulkForcePasswordChangeAction(
  scope: 'student' | 'professor',
): Promise<{ ok: boolean; error?: string; count?: number }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ╪º╪¼╪º╪▓┘ç ╪º█î┘å ╪╣┘à┘ä█î╪º╪¬ ╪▒╪º ╪»╪º╪▒╪».' };
  }
  const scopeWhere = scope === 'professor'
    ? `EXISTS (SELECT 1 FROM staff st WHERE st."userId" = users.id)`
    : `EXISTS (SELECT 1 FROM students st WHERE st."userId" = users.id)`;
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: '╪»╪º┘å╪┤┌»╪º┘ç ┘ü╪╣╪º┘ä ┘å╪º┘à╪┤╪«╪╡ ╪º╪│╪¬.' };
  const uniWhere = sql`(users."universityId" = ${uni.id} OR users."universityId" IS NULL)`;
  try {
    const idsRes = await db.execute(sql<{ id: number }>`
      SELECT id FROM users
      WHERE "isActive" = 1 AND ${sql.raw(scopeWhere)} AND ${uniWhere}
    `);
    const idsRows = execRows<{ id: number }>(idsRes);
    const affectedIds = idsRows.map((r) => Number(r.id)).filter(Number.isInteger);
    // ≡ƒöÆ ╪º╪¼╪¿╪º╪▒ ╪¬╪║█î█î╪▒ ╪▒┘à╪▓ = ╪º╪¿╪╖╪º┘ä ┘å╪┤╪│╪¬ΓÇî┘ç╪º ╪»╪▒ ┘ç┘à╪º┘å ╪¬╪▒╪º┌⌐┘å╪┤ (╪º┘ä┌»┘ê█î setUserActiveAction)
    const upd = await db.transaction(async (tx) => {
      const u = await tx.execute(sql`
        UPDATE users SET "mustChangePassword" = 1
        WHERE "isActive" = 1 AND ${sql.raw(scopeWhere)} AND ${uniWhere}
      `);
      if (affectedIds.length) {
        await tx.delete(sessions).where(inArray(sessions.userId, affectedIds));
      }
      return u;
    });
    const count = execRowCount(upd);
    return { ok: true, count };
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪º┘å╪¼╪º┘à ┘å╪┤╪».' };
  } finally {
    revalidatePath('/admin/students');
  }
}

/** ╪¿╪º╪▓╪│╪º╪▓█î ┘å┘é╪┤ΓÇî┘ç╪º█î ╪¼╪º╪º┘ü╪¬╪º╪»┘ç ╪¿╪▒╪º█î ┘ç┘à┘ç┘ö ╪¡╪│╪º╪¿ΓÇî┘ç╪º (╪»╪º┘å╪┤╪¼┘ê=STUDENT╪î ┌⌐╪º╪▒┘à┘å╪»=PROFESSOR) ΓÇö ┘ü┘é╪╖ ADMIN */
export async function backfillRolesAction(): Promise<{ ok: boolean; error?: string; inserted?: number }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ╪º╪¼╪º╪▓┘ç ╪º█î┘å ╪╣┘à┘ä█î╪º╪¬ ╪▒╪º ╪»╪º╪▒╪».' };
  }
  try {
    let inserted = 0;
    for (const [code, srcTable] of [['STUDENT', 'students'], ['PROFESSOR', 'staff']] as const) {
      const ins = await db.execute(sql`
        INSERT INTO user_roles ("userId", "roleId")
        SELECT u.id, r.id FROM users u
        JOIN roles r ON r.code = ${code}
        WHERE ${sql.raw(`EXISTS (SELECT 1 FROM ${srcTable} st WHERE st."userId" = u.id)`)}
          AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur."userId" = u.id AND ur."roleId" = r.id)
        ON CONFLICT ("userId", "roleId") DO NOTHING
      `);
      inserted += execRowCount(ins);
    }
    return { ok: true, inserted };
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪º┘å╪¼╪º┘à ┘å╪┤╪».' };
  } finally {
    revalidatePath('/admin/students');
  }
}

/** ╪½╪¿╪¬ ╪¡╪│╪º╪¿ ┌⌐╪º╪▒╪¿╪▒█î ╪¼╪»█î╪» ┬½╪º╪│╪¬╪º╪»/┌⌐╪º╪▒┌⌐┘å┬╗ (┘à╪½┘ä ┌⌐╪º╪▒╪┤┘å╪º╪│ ╪º╪»╪º╪▒█î █î╪º ┘ç┘à┌⌐╪º╪▒ ╪ó┘à┘ê╪▓╪┤█î) ΓÇö ┘ü┘é╪╖ ADMIN */
export async function createStaffExpertAction(input: {
  nationalCode: string; firstName: string; lastName: string;
  fatherName?: string; birthCertNo?: string; gender?: string; mobile?: string;
  email?: string; staffCode?: string; staffType?: string;
}): Promise<{ ok: boolean; error?: string; userId?: number; reused?: boolean }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ┘à█îΓÇî╪¬┘ê╪º┘å╪» ╪¡╪│╪º╪¿ ╪º█î╪¼╪º╪» ┌⌐┘å╪».' };
  }
  const nc = String(input.nationalCode || '').trim();
  const fn = String(input.firstName || '').trim();
  const ln = String(input.lastName || '').trim();
  const sc = String(input.staffCode || '').trim() || nc;
  if (!nc || !fn || !ln) return { ok: false, error: '┌⌐╪» ┘à┘ä█î╪î ┘å╪º┘à ┘ê ┘å╪º┘à ╪«╪º┘å┘ê╪º╪»┌»█î ╪º┘ä╪▓╪º┘à█î ╪º╪│╪¬.' };
  if (!/^\d{10}$/.test(nc)) return { ok: false, error: '┌⌐╪» ┘à┘ä█î ╪¿╪º█î╪» █▒█░ ╪▒┘é┘à ╪¿╪º╪┤╪».' };
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: '╪»╪º┘å╪┤┌»╪º┘ç ┘ü╪╣╪º┘ä ┘å╪º┘à╪┤╪«╪╡ ╪º╪│╪¬.' };
  try {
    const existingUser = await db.select({ id: users.id }).from(users)
      .where(and(eq(users.nationalCode, nc), or(eq(users.universityId, uni.id), isNull(users.universityId))))
      .limit(1);

    let userId: number;
    let reused = false;
    if (existingUser.length) {
      userId = existingUser[0].id;
      reused = true;
      // ╪º┌»╪▒ ┘é╪¿┘ä╪º┘ï ╪▒┌⌐┘ê╪▒╪» staff ╪¿╪º ┘ç┘à█î┘å ┌⌐╪» ┘╛╪▒╪│┘å┘ä█î ╪¿╪▒╪º█î ╪┤╪«╪╡ ╪»█î┌»╪▒█î ┘ç╪│╪¬╪î ╪«╪╖╪º ╪¿╪»┘ç
      const dupScOther = await db.select({ id: staff.id, userId: staff.userId }).from(staff)
        .where(and(eq(staff.staffCode, sc), or(eq(staff.universityId, uni.id), isNull(staff.universityId))))
        .limit(1);
      if (dupScOther.length && dupScOther[0].userId !== userId) {
        return { ok: false, error: '┌⌐╪» ┘╛╪▒╪│┘å┘ä█î ╪¬┌⌐╪▒╪º╪▒█î ╪º╪│╪¬.' };
      }
      const existingStaff = await db.select({ id: staff.id }).from(staff)
        .where(and(eq(staff.userId, userId), or(eq(staff.universityId, uni.id), isNull(staff.universityId))))
        .limit(1);
      if (!existingStaff.length) {
        await db.insert(staff).values({
          universityId: uni.id,
          userId, staffCode: sc,
          staffType: String(input.staffType || '').trim() || '╪º╪»╪º╪▒█î',
        }).onConflictDoNothing();
      }
    } else {
      const dupSc = await db.select({ id: staff.id }).from(staff).where(and(eq(staff.staffCode, sc), or(eq(staff.universityId, uni.id), isNull(staff.universityId)))).limit(1);
      if (dupSc.length) return { ok: false, error: '┌⌐╪» ┘╛╪▒╪│┘å┘ä█î ╪¬┌⌐╪▒╪º╪▒█î ╪º╪│╪¬.' };
      const tempPassword = randomBytes(9).toString('base64url').slice(0, 12);
      const passwordHash = await hashPassword(tempPassword);
      const [u] = await db.insert(users).values({
        universityId: uni.id,
        nationalCode: nc, firstName: fn, lastName: ln,
        fatherName: String(input.fatherName || '').trim() || null,
        birthCertNo: String(input.birthCertNo || '').trim() || null,
        gender: String(input.gender || '').trim() || null,
        mobile: String(input.mobile || '').trim() || null,
        email: String(input.email || '').trim() || null,
        passwordHash, isActive: 1, mustChangePassword: 1,
      }).returning({ id: users.id });
      userId = u.id;
      await db.insert(staff).values({
        universityId: uni.id,
        userId, staffCode: sc,
        staffType: String(input.staffType || '').trim() || '╪º╪»╪º╪▒█î',
      }).onConflictDoNothing();
    }
    // ╪º┌»╪▒ ┘å┘ê╪╣ ╪│┘à╪¬ ╪ó┘à┘ê╪▓╪┤█î ╪º╪│╪¬╪î ┘ç┘à█î┘åΓÇî╪¼╪º ┘å┘é╪┤ ┬½╪º╪│╪¬╪º╪»┬╗ ╪▒╪º ┘à█îΓÇî╪»┘ç█î┘à ╪¬╪º ╪¿╪»┘ê┘å ┘å┘é╪┤ ┘å┘à╪º┘å╪»
    const stType = String(input.staffType || '').trim();
    if (stType.includes('┘ç█î╪ª╪¬') || stType.includes('┘à╪▒╪¿█î') || stType.includes('╪º╪│╪¬╪º╪»')) {
      const [prof] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'PROFESSOR')).limit(1);
      if (prof) {
        await db.insert(user_roles).values({ userId, roleId: prof.id }).onConflictDoNothing();
        clearPermissionCache();
      }
    }
    revalidatePath('/admin/students');
    revalidatePath('/admin/staff');
    return { ok: true, userId, reused };
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪½╪¿╪¬ ┘å╪┤╪».' };
  }
}

/** ╪¬┘å╪╕█î┘à ┘å┘é╪┤ΓÇî┘ç╪º█î █î┌⌐ ┌⌐╪º╪▒╪¿╪▒ (┌⌐╪º╪▒╪┤┘å╪º╪│/╪º╪│╪¬╪º╪») ΓÇö ┘ü┘é╪╖ ADMIN╪¢ ╪º╪▓ ╪¬╪¿ ╪º╪│╪º╪¬█î╪» ╪»╪▒ ┘╛┘å┘ä ╪»╪º┘å╪┤╪¼┘ê█î╪º┘å */
/**
 * ╪¬╪╣█î█î┘å ┬½┘ê╪╢╪╣█î╪¬ ╪¬╪¡╪╡█î┘ä█î┬╗ ╪º╪▓ ┌⌐╪»█î┘å┌» term_status_types ╪▒┘ê█î ╪ó╪«╪▒█î┘å ┘ê╪╢╪╣█î╪¬ ╪¬╪▒┘à ╪»╪º┘å╪┤╪¼┘ê.
 * ┘ç┘à╪º┘å ╪╣┘å┘ê╪º┘å█î ┌⌐┘ç ┌⌐┘å╪º╪▒ ╪┤┘à╪º╪▒┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê█î█î ┘å┘à╪º█î╪┤ ╪»╪º╪»┘ç ┘à█îΓÇî╪┤┘ê╪».
 */
export async function setStudentTermStatusAction(
  studentId: number,
  code: number,
): Promise<{ ok: boolean; error?: string; title?: string }> {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
  } catch {
    return { ok: false, error: '╪»╪│╪¬╪▒╪│█î ╪¿┘ç ╪¬╪║█î█î╪▒ ┘ê╪╢╪╣█î╪¬ ╪¬╪¡╪╡█î┘ä█î ┘å╪»╪º╪▒█î╪».' };
  }
  const id = Number(studentId);
  const c = Number(code);
  if (!Number.isInteger(id) || !Number.isInteger(c)) return { ok: false, error: '┘ê╪▒┘ê╪»█î ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const [t] = await db
    .select({ code: term_status_types.code, title: term_status_types.title })
    .from(term_status_types)
    .where(eq(term_status_types.code, c))
    .limit(1);
  if (!t) return { ok: false, error: '╪º█î┘å ┌⌐╪» ┘ê╪╢╪╣█î╪¬ ╪»╪▒ ┌⌐╪»█î┘å┌» ┘ê╪¼┘ê╪» ┘å╪»╪º╪▒╪».' };
  const [st] = await db
    .select({ id: student_term_states.id })
    .from(student_term_states)
    .where(eq(student_term_states.studentId, id))
    .orderBy(desc(student_term_states.termId))
    .limit(1);
  if (!st) return { ok: false, error: '╪º█î┘å ╪»╪º┘å╪┤╪¼┘ê ┘ç█î┌å ╪▒┌⌐┘ê╪▒╪» ┘ê╪╢╪╣█î╪¬ ╪¬╪▒┘à ┘å╪»╪º╪▒╪»╪¢ ╪º╪¿╪¬╪»╪º ╪¬╪▒┘à ╪▒╪º ╪½╪¿╪¬ ┌⌐┘å█î╪».' };
  await db.update(student_term_states).set({
    statusCode: String(t.code),
    statusTitle: t.title,
    normalizedStatusCode: String(t.code),
    normalizedStatusTitle: t.title,
  }).where(eq(student_term_states.id, st.id));
  revalidatePath('/admin/students');
  return { ok: true, title: t.title };
}

/**
 * ╪¬╪║█î█î╪▒ ┘ê╪╢╪╣█î╪¬ █î┌⌐ ┘å█î┘à╪│╪º┘ä┘É ┘à╪┤╪«╪╡┘É ╪»╪º┘å╪┤╪¼┘ê (╪¿╪º ╪»┘ä█î┘ä ┘ê ┌»╪º╪▒╪»┘É ┘à╪▒╪«╪╡█î).
 * - ┘ü┘é╪╖ ADMIN / EDU_EXPERT / GRADUATEAFFAIRS.
 * - ╪º┌»╪▒ ╪▒┌⌐┘ê╪▒╪» ┘ê╪╢╪╣█î╪¬ ╪¬╪▒┘à ┘ê╪¼┘ê╪» ┘å╪»╪º╪▒╪»╪î ╪│╪º╪«╪¬┘ç ┘à█îΓÇî╪┤┘ê╪» (┘ü╪╣╪º┘äΓÇî╪│╪º╪▓█î/╪½╪¿╪¬ ╪¬╪▒┘à ┘à╪▒╪«╪╡█î).
 * - ╪¬╪║█î█î╪▒ ╪¿┘ç ┬½┘à╪▒╪«╪╡█î┬╗ ┘ê┘é╪¬█î ╪»╪▒ ╪ó┘å ╪¬╪▒┘à ╪½╪¿╪¬ΓÇî┘å╪º┘à (╪»╪▒╪│) ┘ê╪¼┘ê╪» ╪»╪º╪▒╪» ┘à╪│╪»┘ê╪» ╪º╪│╪¬.
 */
export async function setStudentTermStateAction(input: {
  studentId: number;
  termCode: string;
  statusCode: number;
  reason: string;
}): Promise<{ ok: boolean; error?: string; title?: string }> {
  try {
    const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'GRADUATEAFFAIRS']);
    const studentId = Number(input.studentId);
    const statusCode = Number(input.statusCode);
    const termCode = String(input.termCode ?? '').trim();
    const reason = String(input.reason ?? '').trim();
    if (!Number.isInteger(studentId) || !Number.isInteger(statusCode) || !termCode) {
      return { ok: false, error: '┘ê╪▒┘ê╪»█î ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
    }
    if (reason.length < 3) return { ok: false, error: '╪»┘ä█î┘ä ╪¬╪║█î█î╪▒ ┘ê╪╢╪╣█î╪¬ ╪º┘ä╪▓╪º┘à█î ╪º╪│╪¬.' };

    const uniGate = await requireStudentUniversity(studentId);
    if (!uniGate.ok) return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê ╪«╪º╪▒╪¼ ╪º╪▓ ╪»╪º┘à┘å┘ç┘ö ╪»╪º┘å╪┤┌»╪º┘ç ╪┤┘à╪º╪│╪¬.' };

    const [stu] = await db
      .select({ id: students.id, universityId: students.universityId })
      .from(students)
      .where(eq(students.id, studentId))
      .limit(1);
    if (!stu) return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê █î╪º┘ü╪¬ ┘å╪┤╪».' };

    const [t] = await db
      .select({ code: term_status_types.code, title: term_status_types.title, isGraduateStatus: term_status_types.isGraduateStatus, allowRegister: term_status_types.allowRegister })
      .from(term_status_types)
      .where(eq(term_status_types.code, statusCode))
      .limit(1);
    if (!t) return { ok: false, error: '╪º█î┘å ┌⌐╪» ┘ê╪╢╪╣█î╪¬ ╪»╪▒ ┌⌐╪»█î┘å┌» ┘ê╪¼┘ê╪» ┘å╪»╪º╪▒╪».' };

    const uni = await getCurrentUniversity().catch(() => null);
    const termWhere = uni && isRealUniversityId(uni.id)
      ? and(eq(academic_terms.termCode, termCode), eq(academic_terms.universityId, uni.id))
      : eq(academic_terms.termCode, termCode);
    const [term] = await db.select({ id: academic_terms.id, termCode: academic_terms.termCode }).from(academic_terms).where(termWhere).limit(1);
    if (!term) return { ok: false, error: '╪¬╪▒┘à █î╪º┘ü╪¬ ┘å╪┤╪».' };

    // ┌»╪º╪▒╪» ┘à╪▒╪«╪╡█î: ╪º┌»╪▒ ╪»╪▒ ╪º█î┘å ╪¬╪▒┘à ╪½╪¿╪¬ΓÇî┘å╪º┘à ╪»╪º╪▒╪»╪î ╪º╪¼╪º╪▓┘ç┘ö ┘à╪▒╪«╪╡█î ┘å█î╪│╪¬.
    const isLeave = t.title.includes('┘à╪▒╪«╪╡');
    if (isLeave) {
      const [enr] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(enrollments)
        .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
        .where(and(eq(enrollments.studentId, studentId), eq(course_offerings.termId, term.id)));
      if ((enr?.n ?? 0) > 0) {
        return { ok: false, error: '╪º█î┘å ╪»╪º┘å╪┤╪¼┘ê ╪»╪▒ ╪º█î┘å ┘å█î┘à╪│╪º┘ä ╪»╪▒╪│ ╪½╪¿╪¬ΓÇî╪┤╪»┘ç ╪»╪º╪▒╪»╪¢ ╪º┘ê┘ä ╪»╪▒┘ê╪│ ╪▒╪º ╪¿╪º█î╪» ╪¡╪░┘ü ┌⌐┘å█î╪».' };
      }
    }

    const [existing] = await db
      .select({ id: student_term_states.id, statusCode: student_term_states.statusCode, statusTitle: student_term_states.statusTitle })
      .from(student_term_states)
      .where(and(eq(student_term_states.studentId, studentId), eq(student_term_states.termId, term.id)))
      .limit(1);

    const now = new Date();
    await db.transaction(async (tx) => {
      if (existing) {
        await tx.update(student_term_states).set({
          statusCode: String(t.code),
          statusTitle: t.title,
          sourceStatusCode: String(t.code),
          sourceStatusTitle: t.title,
          normalizedStatusCode: String(t.code),
          normalizedStatusTitle: t.title,
          activatedByUserId: existing.id ? user.id : user.id,
          activatedAt: now,
          universityId: stu.universityId ?? null,
        }).where(eq(student_term_states.id, existing.id));
      } else {
        await tx.insert(student_term_states).values({
          studentId,
          termId: term.id,
          termCode: term.termCode,
          statusCode: String(t.code),
          statusTitle: t.title,
          sourceStatusCode: String(t.code),
          sourceStatusTitle: t.title,
          normalizedStatusCode: String(t.code),
          normalizedStatusTitle: t.title,
          activatedByUserId: user.id,
          activatedAt: now,
          universityId: stu.universityId ?? null,
        } as typeof student_term_states.$inferInsert);
      }
      await appendAudit(tx, {
        actorUserId: user.id,
        action: existing ? 'STUDENT_TERM_STATUS_CHANGED' : 'STUDENT_TERM_ACTIVATED',
        entityType: 'student_term_state',
        entityId: existing?.id ?? studentId,
        details: JSON.stringify({
          studentId,
          termCode: term.termCode,
          termId: term.id,
          fromCode: existing?.statusCode ?? null,
          fromTitle: existing?.statusTitle ?? null,
          toCode: String(t.code),
          toTitle: t.title,
          reason,
        }),
      });
    });

    revalidatePath('/admin/students');
    return { ok: true, title: t.title };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '╪«╪╖╪º ╪»╪▒ ╪¬╪║█î█î╪▒ ┘ê╪╢╪╣█î╪¬ ╪¬╪▒┘à.' };
  }
}

/**
 * ╪¡╪░┘ü ┌⌐╪º┘à┘ä┘É ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê ΓÇö ┘ü┘é╪╖ ┘ê┘é╪¬█î ┘ç█î┌å ╪│╪º╪¿┘é┘ç┘ö ╪»╪▒╪│█î/┘à╪º┘ä█î/╪¬╪▒┘à█î ┘å╪»╪º╪▒╪».
 * ┌»╪º╪▒╪» ╪»┘ê┘à ╪¿┘çΓÇî╪╡┘ê╪▒╪¬ ┘╛┘ê█î╪º ┘ç┘à┘ç┘ö FK┘ç╪º█î ╪¼╪»┘ê┘ä students ╪▒╪º ┌å┌⌐ ┘à█îΓÇî┌⌐┘å╪» ╪¬╪º ╪¡╪░┘ü╪î
 * ╪»╪º╪»┘ç┘ö ┘ê╪º╪¿╪│╪¬┘ç ╪▒╪º █î╪¬█î┘à ┘å┌⌐┘å╪» █î╪º ╪¿╪º ╪«╪╖╪º█î ┘╛╪º█î┌»╪º┘çΓÇî╪»╪º╪»┘ç ╪┤┌⌐╪│╪¬ ┘å╪«┘ê╪▒╪».
 */
export async function deleteStudentCompletelyAction(studentId: number): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ╪º╪¼╪º╪▓┘ç┘ö ╪¡╪░┘ü ╪»╪º┘å╪┤╪¼┘ê ╪▒╪º ╪»╪º╪▒╪».' };
  }
  const id = Number(studentId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: '╪┤┘å╪º╪│┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const uni = await getCurrentUniversity().catch(() => null);
  const [row] = await db
    .select({ universityId: students.universityId, code: students.studentCode })
    .from(students)
    .where(eq(students.id, id))
    .limit(1);
  if (!row) return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê █î╪º┘ü╪¬ ┘å╪┤╪».' };
  if (row.universityId !== null && uni && row.universityId !== uni.id) {
    return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê ┘à╪¬╪╣┘ä┘é ╪¿┘ç ╪»╪º┘å╪┤┌»╪º┘ç ╪»█î┌»╪▒█î ╪º╪│╪¬.' };
  }

  const counts = await db.execute<{ enr: number; led: number; sts: number }>(sql`
    SELECT
      (SELECT count(*)::int FROM enrollments WHERE "studentId" = ${id}) AS enr,
      (SELECT count(*)::int FROM student_ledger WHERE "studentId" = ${id}) AS led,
      (SELECT count(*)::int FROM student_term_states WHERE "studentId" = ${id}) AS sts`);
  const c = counts.rows[0];
  const blockers = [
    Number(c?.enr) > 0 ? '╪½╪¿╪¬ΓÇî┘å╪º┘à ╪»╪▒╪│' : null,
    Number(c?.led) > 0 ? '╪│╪º╪¿┘é┘ç┘ö ┘à╪º┘ä█î' : null,
    Number(c?.sts) > 0 ? '┘ê╪╢╪╣█î╪¬ ╪¬╪▒┘à' : null,
  ].filter(Boolean);
  if (blockers.length) {
    return { ok: false, error: `╪º█î┘å ╪»╪º┘å╪┤╪¼┘ê ${blockers.join('╪î ')} ╪»╪º╪▒╪» ┘ê ╪¡╪░┘ü ┌⌐╪º┘à┘ä ╪º┘å╪¼╪º┘à ┘å╪┤╪».` };
  }

  // ┘ç╪▒ ╪¼╪»┘ê┘ä█î ┌⌐┘ç ╪¿┘ç students.id ╪º╪▒╪¼╪º╪╣ ┘à█îΓÇî╪»┘ç╪» ΓÇö ╪¡╪¬█î █î┌⌐ ╪▒╪»█î┘ü = ╪¬┘ê┘é┘ü
  const fks = await db.execute<{ t: string; c: string }>(sql`
    SELECT tc.table_name AS t, kcu.column_name AS c
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND ccu.table_name = 'students' AND ccu.column_name = 'id'`);
  for (const fk of fks.rows) {
    if (fk.t === 'students' || fk.t.startsWith('backup_') || /_bak|_backup/.test(fk.t)) continue;
    const q = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM ${sql.identifier(fk.t)} WHERE ${sql.identifier(fk.c)} = ${id}`);
    if (Number(q.rows[0]?.n) > 0) {
      return { ok: false, error: `╪º█î┘å ╪»╪º┘å╪┤╪¼┘ê ╪»╪▒ ┬½${fk.t}┬╗ ╪│╪º╪¿┘é┘ç ╪»╪º╪▒╪» ┘ê ╪¡╪░┘ü ┌⌐╪º┘à┘ä ╪º┘å╪¼╪º┘à ┘å╪┤╪».` };
    }
  }

  await db.delete(students).where(eq(students.id, id));
  revalidatePath('/admin/students');
  revalidatePath('/admin/finance');
  return { ok: true };
}

export async function saveUserRolesAction(userId: number, roleIds: number[]): Promise<{ ok: boolean; error?: string; added?: number; removed?: number }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ┘à█îΓÇî╪¬┘ê╪º┘å╪» ┘å┘é╪┤ΓÇî┘ç╪º ╪▒╪º ╪¬╪║█î█î╪▒ ╪»┘ç╪».' };
  }
  if (!userId || !Number.isInteger(userId)) return { ok: false, error: '┌⌐╪º╪▒╪¿╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const me = await getSessionUser();
  const want = new Set(roleIds.map(Number).filter(Number.isInteger));
  const have = new Set((await db.select({ roleId: user_roles.roleId }).from(user_roles).where(eq(user_roles.userId, userId))).map(x => x.roleId));
  // ≡ƒöÆ ┌»╪º╪▒╪» ┘é┘ü┘äΓÇî╪┤╪»┘å: ┘à╪»█î╪▒ ╪º╪▒╪┤╪» ┘å╪¿╪º█î╪» ┘å┘é╪┤ ADMIN ╪«┘ê╪»╪┤ ╪▒╪º ╪¿╪▒╪»╪º╪▒╪»
  if (want.size < have.size) {
    const [adm] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'ADMIN')).limit(1);
    if (adm && me?.id === userId && have.has(adm.id) && !want.has(adm.id)) {
      return { ok: false, error: '┘å┘é╪┤ ┬½┘à╪»█î╪▒ ╪º╪▒╪┤╪»┬╗ ╪▒╪º ┘å┘à█îΓÇî╪¬┘ê╪º┘å ╪º╪▓ ╪«┘ê╪»╪¬╪º┘å ╪¿╪▒╪»╪º╪┤╪¬ (╪«╪╖╪▒ ┘é┘ü┘äΓÇî╪┤╪»┘å ╪│╪º┘à╪º┘å┘ç).' };
    }
  }
  let added = 0;
  let removed = 0;
  // ≡ƒöÆ ╪¬╪║█î█î╪▒ ┘å┘é╪┤ = ╪º╪¿╪╖╪º┘ä ┘å╪┤╪│╪¬ΓÇî┘ç╪º ╪»╪▒ ┘ç┘à╪º┘å ╪¬╪▒╪º┌⌐┘å╪┤ ╪¬╪º ┘à╪¼┘ê╪▓ΓÇî┘ç╪º█î ┌⌐╪┤ΓÇî╪┤╪»┘ç┘ö ┘å╪┤╪│╪¬ΓÇî┘ç╪º█î ╪¿╪º╪▓ ╪│┘ê╪í╪º╪│╪¬┘ü╪º╪»┘ç ┘å╪┤┘ê┘å╪»
  await db.transaction(async (tx) => {
    for (const rid of [...want]) {
      if (!have.has(rid)) {
        await tx.insert(user_roles).values({ userId, roleId: rid }).onConflictDoNothing().catch(() => {});
        added++;
      }
    }
    for (const rid of [...have]) {
      if (!want.has(rid)) {
        await tx.delete(user_roles).where(and(eq(user_roles.userId, userId), eq(user_roles.roleId, rid)));
        removed++;
      }
    }
    if (added || removed) {
      await tx.delete(sessions).where(eq(sessions.userId, userId));
    }
  });
  if (added || removed) clearPermissionCache();
  revalidatePath('/admin/students');
  return { ok: true, added, removed };
}

/** ┘ü█î┘ä╪»ΓÇî┘ç╪º█î ┘é╪º╪¿┘äΓÇî╪░╪«█î╪▒┘ç┘ö ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê (┘ç┘àΓÇî┌»╪º┘à ╪¿╪º ╪¬┘ü╪º┘ê╪¬ΓÇî┘ç╪º█î types.ts) */
export type StudentProfilePatch = {
  firstName?: string | null;
  birthDate?: string | null;
  lastName?: string | null;
  nationalCode?: string | null;
  status?: string | null;
  samaStatusCode?: string | null;
  degreeLevelId?: number | null;
  majorId?: number | null;
  quotaType?: string | null;
  acceptanceType?: string | null;
  studyingMode?: string | null;
  trainingMethod?: string | null;
  fatherName?: string | null;
  birthCertNo?: string | null;
  placeOfBirth?: string | null;
  placeOfIssue?: string | null;
  gender?: string | null;
  mobile?: string | null;
  email?: string | null;
  postalCode?: string | null;
  address?: string | null;
  passportNumber?: string | null;
  nationality?: string | null;
  advisorCode?: string | null;
  documentStatus?: string | null;
  scholarshipType?: string | null;
  militaryStatus?: string | null;
  militaryExemptionNo?: string | null;
  homeTell?: string | null;
  studentCardStatus?: string | null;
  archiveNo?: string | null;
  parvandehNo?: string | null;
  dormName?: string | null;
  dormRoom?: string | null;
  hasDorm?: number | null;
  guardianJobTitle?: string | null;
  guardianPhone?: string | null;
  guardianAddress?: string | null;
  guardianEmail?: string | null;
  diplomaType?: string | null;
  diplomaPlace?: string | null;
  diplomaYear?: string | null;
  diplomaGrade?: string | null;
  pishdPlace?: string | null;
  pishdYear?: string | null;
  pishdGrade?: string | null;
  tuitionType?: string | null;
  tuitionPayer?: number | null;
  englishExamType?: string | null;
  englishScore?: string | null;
  certIssued3m?: number | null;
  documentDeficiency?: string | null;
  unitsRemaining?: number | null;
  eqSemesters?: number | null;
  entryYear?: number | null;
  entryTerm?: number | null;
  entryDate?: string | null;
};

/** Zod allow-list ┌»█î╪¬ ╪º╪╣╪¬╪¿╪º╪▒╪│┘å╪¼█î ┘ê╪╡┘ä┘ç┘ö ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê (max┘ç╪º ┘ç┘àΓÇî┌»╪º┘à ╪¿╪º slicing ╪»╪º╪«┘ä ╪º┌⌐╪┤┘å) */
const studentProfilePatchSchema = z.object({
  firstName: z.coerce.string().max(100).nullish(),
  birthDate: z.coerce.string().max(20).nullish(),
  lastName: z.coerce.string().max(100).nullish(),
  nationalCode: z.coerce.string().max(10).nullish(),
  status: z.coerce.string().max(30).nullish(),
  samaStatusCode: z.coerce.string().max(10).nullish(),
  degreeLevelId: z.coerce.number().int().positive().nullish(),
  majorId: z.coerce.number().int().positive().nullish(),
  quotaType: z.coerce.string().max(50).nullish(),
  acceptanceType: z.coerce.string().max(50).nullish(),
  studyingMode: z.coerce.string().max(50).nullish(),
  trainingMethod: z.coerce.string().max(50).nullish(),
  fatherName: z.coerce.string().max(100).nullish(),
  birthCertNo: z.coerce.string().max(20).nullish(),
  placeOfBirth: z.coerce.string().max(150).nullish(),
  placeOfIssue: z.coerce.string().max(150).nullish(),
  gender: z.coerce.string().max(10).nullish(),
  mobile: z.coerce.string().max(11).nullish(),
  email: z.coerce.string().max(150).nullish(),
  postalCode: z.coerce.string().max(10).nullish(),
  address: z.coerce.string().max(300).nullish(),
  passportNumber: z.coerce.string().max(20).nullish(),
  nationality: z.coerce.string().max(10).nullish(),
  advisorCode: z.coerce.string().max(300).nullish(),
  documentStatus: z.coerce.string().max(300).nullish(),
  scholarshipType: z.coerce.string().max(300).nullish(),
  militaryStatus: z.coerce.string().max(300).nullish(),
  militaryExemptionNo: z.coerce.string().max(300).nullish(),
  homeTell: z.coerce.string().max(300).nullish(),
  studentCardStatus: z.coerce.string().max(300).nullish(),
  archiveNo: z.coerce.string().max(300).nullish(),
  parvandehNo: z.coerce.string().max(300).nullish(),
  dormName: z.coerce.string().max(300).nullish(),
  dormRoom: z.coerce.string().max(300).nullish(),
  guardianJobTitle: z.coerce.string().max(300).nullish(),
  guardianPhone: z.coerce.string().max(300).nullish(),
  guardianAddress: z.coerce.string().max(300).nullish(),
  guardianEmail: z.coerce.string().max(300).nullish(),
  diplomaType: z.coerce.string().max(300).nullish(),
  diplomaPlace: z.coerce.string().max(300).nullish(),
  diplomaYear: z.coerce.string().max(300).nullish(),
  diplomaGrade: z.coerce.string().max(300).nullish(),
  pishdPlace: z.coerce.string().max(300).nullish(),
  pishdYear: z.coerce.string().max(300).nullish(),
  pishdGrade: z.coerce.string().max(300).nullish(),
  tuitionType: z.coerce.string().max(300).nullish(),
  englishExamType: z.coerce.string().max(300).nullish(),
  englishScore: z.coerce.string().max(300).nullish(),
  documentDeficiency: z.coerce.string().max(300).nullish(),
  entryDate: z.coerce.string().max(300).nullish(),
  hasDorm: z.coerce.number().nullish(),
  tuitionPayer: z.coerce.number().nullish(),
  certIssued3m: z.coerce.number().nullish(),
  unitsRemaining: z.coerce.number().nullish(),
  eqSemesters: z.coerce.number().nullish(),
  entryYear: z.coerce.number().int().min(1300).max(1500).nullish(),
  entryTerm: z.coerce.number().int().min(1).max(3).nullish(),
}).strict();

/** ╪░╪«█î╪▒┘ç┘ö ╪¬╪║█î█î╪▒╪º╪¬ ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê (┘ç┘ê█î╪¬ + ╪¬┌⌐┘à█î┘ä█î ╪│┘à╪º) ╪¬┘ê╪│╪╖ ╪º╪»┘à█î┘å ΓÇö ┘ü┘é╪╖ ADMIN */
export async function updateStudentProfileAction(
  studentId: number, patch: StudentProfilePatch,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ╪º╪¼╪º╪▓┘ç ┘ê█î╪▒╪º█î╪┤ ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê ╪▒╪º ╪»╪º╪▒╪».' };
  }
  if (!z.coerce.number().int().positive().safeParse(studentId).success) return { ok: false, error: '╪┤┘å╪º╪│┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê █î╪º ┘à┘é╪º╪»█î╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const gated = studentProfilePatchSchema.safeParse(patch);
  if (!gated.success) return { ok: false, error: gated.error.issues[0]?.message ?? '┘à┘é╪º╪»█î╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  if (!studentId || !patch || typeof patch !== 'object') return { ok: false, error: '╪┤┘å╪º╪│┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê █î╪º ┘à┘é╪º╪»█î╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: '╪»╪º┘å╪┤┌»╪º┘ç ┘ü╪╣╪º┘ä ┘å╪º┘à╪┤╪«╪╡ ╪º╪│╪¬.' };
  const [row] = await db.select({ userId: students.userId, universityId: students.universityId })
    .from(students).where(eq(students.id, studentId)).limit(1);
  if (!row) return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê █î╪º┘ü╪¬ ┘å╪┤╪».' };
  if (row.universityId !== null && row.universityId !== uni.id) {
    return { ok: false, error: '╪»╪º┘å╪┤╪¼┘ê ┘à╪¬╪╣┘ä┘é ╪¿┘ç ╪»╪º┘å╪┤┌»╪º┘ç ╪»█î┌»╪▒█î ╪º╪│╪¬.' };
  }
  const clean = (v: unknown, max: number) => {
    if (v == null) return undefined;
    const s = String(v).trim();
    return s === '' ? null : s.slice(0, max);
  };
  const cleanNum = (v: unknown) => {
    if (v == null) return undefined;
    const n = Number(v);
    return isNaN(n) ? null : n;
  };
  try {
    if ('entryYear' in patch || 'entryTerm' in patch) {
      const ey = patch.entryYear == null ? undefined : Number(patch.entryYear);
      const et = patch.entryTerm == null ? undefined : Number(patch.entryTerm);
      if (ey !== undefined && (!Number.isInteger(ey) || ey < 1300 || ey > 1500)) {
        return { ok: false, error: '╪│╪º┘ä ┘ê╪▒┘ê╪» ╪¿╪º█î╪» ╪╣╪»╪»█î ╪╡╪¡█î╪¡ ╪¿█î┘å █▒█│█░█░ ╪¬╪º █▒█╡█░█░ ╪¿╪º╪┤╪».' };
      }
      if (et !== undefined && (!Number.isInteger(et) || et < 1 || et > 3)) {
        return { ok: false, error: '╪¬╪▒┘à ┘ê╪▒┘ê╪» ╪¿╪º█î╪» █▒ (┘à┘ç╪▒)╪î █▓ (╪¿┘ç┘à┘å) █î╪º █│ (╪¬╪º╪¿╪│╪¬╪º┘å) ╪¿╪º╪┤╪».' };
      }
    }
    const userSet: Record<string, unknown> = {};
    // ΓöÇΓöÇ ┘å╪º┘à ┘ê ┌⌐╪» ┘à┘ä█î ╪▒┘ê█î users ┘ç╪│╪¬┘å╪» ┘ê ┌⌐╪» ┘à┘ä█î █î┌⌐╪¬╪º╪│╪¬╪¢ ┘╛█î╪┤ ╪º╪▓ ┘å┘ê╪┤╪¬┘å ┌å┌⌐ ╪┤┘ê╪» ΓöÇΓöÇ
    if ('nationalCode' in patch) {
      const nc = clean((patch as Record<string, unknown>).nationalCode, 10);
      if (nc !== undefined && nc !== null && !/^\d{10}$/.test(nc)) {
        return { ok: false, error: '┌⌐╪» ┘à┘ä█î ╪¿╪º█î╪» █▒█░ ╪▒┘é┘à ╪¿╪º╪┤╪».' };
      }
      if (nc) {
        const dup = await db.select({ id: users.id }).from(users)
          .where(and(eq(users.nationalCode, nc), ne(users.id, row.userId))).limit(1);
        if (dup.length) return { ok: false, error: '╪º█î┘å ┌⌐╪» ┘à┘ä█î ╪¿╪▒╪º█î ┌⌐╪º╪▒╪¿╪▒ ╪»█î┌»╪▒█î ╪½╪¿╪¬ ╪┤╪»┘ç ╪º╪│╪¬.' };
      }
    }
    if ('birthDate' in patch) {
      const bd = clean((patch as Record<string, unknown>).birthDate, 20);
      if (bd && !/^\d{4}-\d{2}-\d{2}$/.test(bd)) {
        return { ok: false, error: '┘é╪º┘ä╪¿ ╪¬╪º╪▒█î╪« ╪¬┘ê┘ä╪» ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
      }
    }
    const us = [
      ['firstName', 100], ['lastName', 100], ['nationalCode', 10], ['birthDate', 20],
      ['fatherName', 100], ['birthCertNo', 20], ['placeOfBirth', 150], ['placeOfIssue', 150],
      ['gender', 10], ['mobile', 11], ['email', 150], ['postalCode', 10], ['address', 300],
      ['passportNumber', 20], ['nationality', 10],
    ] as const;
    for (const [k, max] of us) {
      if (k in patch) { const v = clean((patch as Record<string, unknown>)[k], max); if (v !== undefined) userSet[k] = v; }
    }
    // ┘à╪¡┘ä ╪¬┘ê┘ä╪»/╪╡╪»┘ê╪▒ ╪º╪▓ ╪»╪▒╪º┘╛ΓÇî╪»╪º┘ê┘å geo ┘à█îΓÇî╪ó█î╪» (╪╣┘å┘ê╪º┘å) ΓÇö ┌⌐╪» ┘ê╪▓╪º╪▒╪¬ ╪┤┘ç╪▒ ┘ç┘àΓÇî╪▓┘à╪º┘å
    // ╪»╪▒ birthPlaceCode/issuePlaceCode ┘à█îΓÇî┘å╪┤█î┘å╪» ╪¬╪º ╪½┘à█î┘å ┌⌐╪» ╪»┘é█î┘é ╪»╪º╪┤╪¬┘ç ╪¿╪º╪┤╪».
    // ╪º┌»╪▒ ╪╣┘å┘ê╪º┘å ╪¿┘ç ╪»┘é█î┘é╪º┘ï █î┌⌐ ╪┤┘ç╪▒ ┘å╪«┘ê╪▒╪»╪î ┌⌐╪» ┘é╪¿┘ä█î ╪»╪│╪¬ΓÇî┘å╪«┘ê╪▒╪»┘ç ┘à█îΓÇî┘à╪º┘å╪».
    if (typeof userSet.placeOfBirth === 'string') {
      const hit = await resolveCityMinistry(userSet.placeOfBirth).catch(() => null);
      if (hit) userSet.birthPlaceCode = hit.cityCode;
    }
    if (typeof userSet.placeOfIssue === 'string') {
      const hit = await resolveCityMinistry(userSet.placeOfIssue).catch(() => null);
      if (hit) userSet.issuePlaceCode = hit.cityCode;
    }
    if (Object.keys(userSet).length) {
      await db.update(users).set(userSet as never).where(eq(users.id, row.userId));
    }
    const stuSet: Record<string, unknown> = {};
    const ss = [
      'advisorCode', 'documentStatus', 'scholarshipType', 'militaryStatus', 'militaryExemptionNo', 'homeTell',
      'studentCardStatus', 'archiveNo', 'parvandehNo', 'dormName', 'dormRoom', 'guardianJobTitle',
      'guardianPhone', 'guardianAddress', 'guardianEmail', 'diplomaType', 'diplomaPlace',
      'diplomaYear', 'diplomaGrade', 'pishdPlace', 'pishdYear', 'pishdGrade', 'tuitionType',
      'englishExamType', 'englishScore', 'documentDeficiency', 'entryDate',
      'status', 'samaStatusCode', 'quotaType', 'acceptanceType', 'studyingMode', 'trainingMethod',
    ] as const;
    for (const k of ss) {
      if (k in patch) { const v = clean((patch as Record<string, unknown>)[k], 300); if (v !== undefined) stuSet[k] = v; }
    }
    // ┬½┘ê╪╢╪╣█î╪¬ ╪¬╪¡╪╡█î┘ä█î┬╗ ╪º╪▓ ┌⌐╪»█î┘å┌» ╪│┘à╪º ┘à█îΓÇî╪ó█î╪»╪¢ ┘ê╪╢╪╣█î╪¬ ╪»╪º╪«┘ä█î ┘ç┘à ╪º╪▓ ┘ç┘à╪º┘å ┌⌐╪» ┘à╪┤╪¬┘é ┘à█îΓÇî╪┤┘ê╪»
    // ╪¬╪º ╪¿╪▒┌å╪│╪¿ ┌⌐┘å╪º╪▒ ╪┤┘à╪º╪▒┘ç┘ö ╪»╪º┘å╪┤╪¼┘ê█î█î ┘ê ┘ü█î┘ä╪» ┘╛╪▒┘ê┘å╪»┘ç █î┌⌐█î ╪¿╪º╪┤┘å╪».
    if ('samaStatusCode' in patch) {
      const code = clean((patch as Record<string, unknown>).samaStatusCode, 10);
      if (code !== undefined) {
        stuSet.samaStatusCode = code;
        if (code) stuSet.status = samaStatusToInternal(code, uni.code);
      }
    }
    const ns = ['hasDorm', 'tuitionPayer', 'certIssued3m', 'unitsRemaining', 'eqSemesters', 'entryYear', 'entryTerm', 'degreeLevelId', 'majorId'] as const;
    for (const k of ns) {
      if (k in patch) { const v = cleanNum((patch as Record<string, unknown>)[k]); if (v !== undefined) stuSet[k] = v; }
    }
    if (Object.keys(stuSet).length) {
      await db.update(students).set(stuSet as never).where(and(
        eq(students.id, studentId),
        or(eq(students.universityId, uni.id), isNull(students.universityId)),
      ));
    }
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪½╪¿╪¬ ┘å╪┤╪».' };
  }
  revalidatePath('/admin/students');
  return { ok: true };
}

/** ┘ê╪╡┘ä┘ç┘ö ┘ê█î╪▒╪º█î╪┤ ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪º╪│╪¬╪º╪»/┌⌐╪º╪▒┘à┘å╪» (┘ü╪▒┘à info_combined) ΓÇö ┘ü┘é╪╖ ADMIN */
export type StaffProfilePatch = {
  firstName?: string; lastName?: string; nationalCode?: string;
  mobile?: string; email?: string; address?: string; birthDate?: string;
  academicRank?: string; degree?: string; cooperationType?: string; staffType?: string;
  personnelNo?: string; hireDate?: string; bankAccountNo?: string; academicBase?: string;
  fieldOfStudy?: string; lastDegreeUniversity?: string; lastDegreeCountryCode?: string;
  maritalStatus?: string; phone?: string; isActive?: number;
};

/** Zod allow-list ┌»█î╪¬ ╪º╪╣╪¬╪¿╪º╪▒╪│┘å╪¼█î ┘ê╪╡┘ä┘ç┘ö ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪º╪│╪¬╪º╪»/┌⌐╪º╪▒┘à┘å╪» (max┘ç╪º ┘ç┘àΓÇî┌»╪º┘à ╪¿╪º slicing ╪»╪º╪«┘ä ╪º┌⌐╪┤┘å) */
const staffProfilePatchSchema = z.object({
  firstName: z.coerce.string().max(100).nullish(),
  lastName: z.coerce.string().max(100).nullish(),
  nationalCode: z.coerce.string().max(10).nullish(),
  mobile: z.coerce.string().max(11).nullish(),
  email: z.coerce.string().max(150).nullish(),
  address: z.coerce.string().max(300).nullish(),
  birthDate: z.coerce.string().max(10).nullish(),
  academicRank: z.coerce.string().max(50).nullish(),
  degree: z.coerce.string().max(50).nullish(),
  cooperationType: z.coerce.string().max(50).nullish(),
  staffType: z.coerce.string().max(50).nullish(),
  personnelNo: z.coerce.string().max(50).nullish(),
  hireDate: z.coerce.string().max(10).nullish(),
  bankAccountNo: z.coerce.string().max(50).nullish(),
  academicBase: z.coerce.string().max(20).nullish(),
  fieldOfStudy: z.coerce.string().max(200).nullish(),
  lastDegreeUniversity: z.coerce.string().max(200).nullish(),
  lastDegreeCountryCode: z.coerce.string().max(10).nullish(),
  maritalStatus: z.coerce.string().max(20).nullish(),
  phone: z.coerce.string().max(20).nullish(),
  isActive: z.union([z.coerce.number().int().min(0).max(1), z.null(), z.undefined()]),
}).strict();

/** ╪░╪«█î╪▒┘ç┘ö ╪¬╪║█î█î╪▒╪º╪¬ ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪º╪│╪¬╪º╪»/┌⌐╪º╪▒┘à┘å╪» ╪¬┘ê╪│╪╖ ╪º╪»┘à█î┘å ΓÇö ┘ü┘é╪╖ ADMIN */
export async function updateStaffProfileAction(
  staffId: number, patch: StaffProfilePatch,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: '┘ü┘é╪╖ ┘à╪»█î╪▒ ╪│█î╪│╪¬┘à (ADMIN) ╪º╪¼╪º╪▓┘ç ┘ê█î╪▒╪º█î╪┤ ┘╛╪▒┘ê┘å╪»┘ç┘ö ╪º╪│╪¬╪º╪» ╪▒╪º ╪»╪º╪▒╪».' };
  }
  if (!z.coerce.number().int().positive().safeParse(staffId).success) return { ok: false, error: '╪┤┘å╪º╪│┘ç┘ö ┘╛╪▒┘ê┘å╪»┘ç █î╪º ┘à┘é╪º╪»█î╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const gated = staffProfilePatchSchema.safeParse(patch);
  if (!gated.success) return { ok: false, error: gated.error.issues[0]?.message ?? '┘à┘é╪º╪»█î╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  if (!staffId || !patch || typeof patch !== 'object') return { ok: false, error: '╪┤┘å╪º╪│┘ç┘ö ┘╛╪▒┘ê┘å╪»┘ç █î╪º ┘à┘é╪º╪»█î╪▒ ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: '╪»╪º┘å╪┤┌»╪º┘ç ┘ü╪╣╪º┘ä ┘å╪º┘à╪┤╪«╪╡ ╪º╪│╪¬.' };
  const [row] = await db.select({ userId: staff.userId, universityId: staff.universityId, nationalCode: users.nationalCode })
    .from(staff).leftJoin(users, eq(users.id, staff.userId)).where(eq(staff.id, staffId)).limit(1);
  if (!row) return { ok: false, error: '┘╛╪▒┘ê┘å╪»┘ç █î╪º┘ü╪¬ ┘å╪┤╪».' };
  if (row.universityId !== null && row.universityId !== uni.id) {
    return { ok: false, error: '┘╛╪▒┘ê┘å╪»┘ç ┘à╪¬╪╣┘ä┘é ╪¿┘ç ╪»╪º┘å╪┤┌»╪º┘ç ╪»█î┌»╪▒█î ╪º╪│╪¬.' };
  }
  const clean = (v: unknown, max: number) => {
    if (v == null) return undefined;
    const s = String(v).trim();
    if (s === '' || s === 'ΓÇö') return undefined;
    return s.slice(0, max);
  };
  try {
    // ΓöÇΓöÇ users ΓöÇΓöÇ
    const userSet: Record<string, unknown> = {};
    for (const [k, max] of [['firstName', 100], ['lastName', 100], ['mobile', 11], ['email', 150], ['address', 300]] as const) {
      if (k in patch) { const v = clean((patch as Record<string, unknown>)[k], max); if (v !== undefined) userSet[k] = v; }
    }
    if ('nationalCode' in patch) {
      const nc = clean(patch.nationalCode, 10);
      if (nc !== undefined && nc !== (row.nationalCode ?? null)) {
        // ┘à┘é╪»╪º╪▒ ╪¼╪»█î╪» ╪º╪│╪¬ ΓåÆ ╪¿╪º█î╪» ┌⌐╪» ┘à┘ä█î ┘à╪╣╪¬╪¿╪▒ █▒█░ ╪▒┘é┘à█î ╪¿╪º╪┤╪».
        // ┘é█î╪» █î┌⌐╪¬╪º█î█î (UNIQUE nationalCode) ╪¡╪░┘ü ╪┤╪»┘ç╪¢ ╪»┘ê┘é┘ä┘êΓÇî┘ç╪º/╪º╪┤╪«╪º╪╡ ╪¿╪º ┌⌐╪»
        // ┘à╪┤╪¬╪▒┌⌐ ┘é╪º┘å┘ê┘å█îΓÇî╪º┘å╪» ┘ê ╪»█î┌»╪▒ ╪¿╪▒╪«┘ê╪▒╪» (clash) ╪▒╪º ╪▒╪» ┘å┘à█îΓÇî┌⌐┘å█î┘à.
        // ╪º┌»╪▒ ┌⌐╪º╪▒╪¿╪▒ ┌⌐╪» ╪▒╪º ╪»╪│╪¬ ┘å╪▓╪»┘ç (╪¡╪¬█î ┌⌐╪»ΓÇî┘ç╪º█î ┘é╪»█î┘à█î SA/SS/ΓÇª)╪î ╪¿╪»┘ê┘å ╪º╪╣╪¬╪¿╪º╪▒╪│┘å╪¼█î
        // ╪▒╪» ┘à█îΓÇî╪┤┘ê█î┘à ╪¬╪º ┘ê█î╪▒╪º█î╪┤ ╪¿┘é█î┘ç┘ö ┘ü█î┘ä╪»ΓÇî┘ç╪º (┘à┘ê╪¿╪º█î┘ä ┘êΓÇª) ┘é┘ü┘ä ┘å╪┤┘ê╪».
        if (!/^\d{10}$/.test(nc)) return { ok: false, error: '┌⌐╪» ┘à┘ä█î ╪¿╪º█î╪» █▒█░ ╪▒┘é┘à ╪¿╪º╪┤╪».' };
        userSet.nationalCode = nc;
      }
    }
    if ('birthDate' in patch) {
      const raw = clean(patch.birthDate, 10);
      if (raw !== undefined) {
        const m = raw.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
        if (!m) return { ok: false, error: '┘é╪º┘ä╪¿ ╪¬╪º╪▒█î╪« ╪¬┘ê┘ä╪» ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬ (┘å┘à┘ê┘å┘ç: █▒█│█╢█░/█░█▒/█░█▒).' };
        const fa = (s: string) => Number(String(s).replace(/[█░-█╣]/g, (ch: string) => String('█░█▒█▓█│█┤█╡█╢█╖█╕█╣'.indexOf(ch))));
        const jy = fa(m[1]); const jm = fa(m[2]); const jd = fa(m[3]);
        if (jy < 1300 || jy > 1450 || jm < 1 || jm > 12 || jd < 1 || jd > 31) {
          return { ok: false, error: '╪¬╪º╪▒█î╪« ╪¬┘ê┘ä╪» ╪«╪º╪▒╪¼ ╪º╪▓ ╪¿╪º╪▓┘ç┘ö ┘à╪¼╪º╪▓ ╪º╪│╪¬.' };
        }
        const g = toGregorian(jy, jm, jd);
        userSet.birthDate = new Date(Date.UTC(g.gy, g.gm - 1, g.gd));
      }
    }
    if (Object.keys(userSet).length) {
      await db.update(users).set(userSet as never).where(eq(users.id, row.userId));
    }
    // ΓöÇΓöÇ staff ΓöÇΓöÇ
    const staffSet: Record<string, unknown> = {};
    for (const [k, max] of [
      ['academicRank', 50], ['degree', 50], ['cooperationType', 50], ['staffType', 50],
      ['personnelNo', 50], ['hireDate', 10], ['bankAccountNo', 50], ['academicBase', 20],
      ['fieldOfStudy', 200], ['lastDegreeUniversity', 200], ['lastDegreeCountryCode', 10],
      ['maritalStatus', 20], ['phone', 20],
    ] as const) {
      if (k in patch) { const v = clean((patch as Record<string, unknown>)[k], max); if (v !== undefined) staffSet[k] = v; }
    }
    if ('isActive' in patch && (patch.isActive === 0 || patch.isActive === 1)) {
      staffSet.isActive = patch.isActive;
    }
    if (Object.keys(staffSet).length) {
      await db.update(staff).set(staffSet as never).where(and(
        eq(staff.id, staffId),
        or(eq(staff.universityId, uni.id), isNull(staff.universityId)),
      ));
    }
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '╪½╪¿╪¬ ┘å╪┤╪».' };
  }
  revalidatePath('/admin/students');
  return { ok: true };
}

/**
 * ΓöÇΓöÇ ┘ü┘ç╪▒╪│╪¬ ╪º╪│╪¬╪º╪»╪º┘å/┘╛╪▒╪│┘å┘ä╪î **╪¬┘å╪¿┘ä** ΓöÇΓöÇ
 * ┘é╪¿┘ä╪º┘ï ┘ç┘à█î┘å ╪»╪º╪»┘ç ╪»╪▒ ╪▒┘å╪»╪▒ ╪º┘ê┘ä█î┘ç┘ö ╪╡┘ü╪¡┘ç ╪¿╪▒╪º█î ┘ç┘à┘ç┘ö ╪º╪│╪¬╪º╪»╪º┘å (~█▒█┤█░█░ ╪▒╪»█î┘ü ├ù █│█╡ ┘ü█î┘ä╪»)
 * ╪«┘ê╪º┘å╪»┘ç ┘ê ╪¿┘ç ┌⌐┘ä╪º█î┘å╪¬ ┘ü╪▒╪│╪¬╪º╪»┘ç ┘à█îΓÇî╪┤╪»╪¢ ┘å╪¬█î╪¼┘ç HTML █▒.█╢█╢MB ┘ê ╪▒┘å╪»╪▒ █╢█╖█│ms ╪¿┘ê╪».
 * ╪¡╪º┘ä╪º ┘ü┘é╪╖ ┘ê┘é╪¬█î ╪º╪»┘à█î┘å ╪¬╪¿ ┬½╪º╪│╪¬╪º╪»╪º┘å┬╗ ╪▒╪º ╪¿╪º╪▓ ┘à█îΓÇî┌⌐┘å╪» █î┌⌐ΓÇî╪¿╪º╪▒ ┘ê╪º┌⌐╪┤█î ┘à█îΓÇî╪┤┘ê╪».
 *
 * ≡ƒöÆ ┘ç┘à╪º┘å ┌»╪º╪▒╪»┘É ╪«┘ê╪» ╪╡┘ü╪¡┘ç: ┘å┘é╪┤ΓÇî┘ç╪º/┘à╪¼┘ê╪▓ΓÇî┘ç╪º + ╪»╪º┘à┘å┘ç┘ö ╪»╪º┘å╪┤┌»╪º┘ç ┘ü╪╣╪º┘ä.
 */
export async function loadStaffListAction(q?: string): Promise<{
  ok: boolean;
  staffList?: StaffItem[];
  userRoleIds?: Record<number, number[]>;
  /** ╪¬╪╣╪»╪º╪» ┌⌐┘ä ┘å╪¬╪º█î╪¼┘É ╪¼╪│╪¬ΓÇî┘ê╪¼┘ê (┘à┘à┌⌐┘å ╪º╪│╪¬ ╪º╪▓ ╪│┘é┘ü┘É █▒█░█░ ╪▒╪»█î┘ü ╪¿█î╪┤╪¬╪▒ ╪¿╪º╪┤╪») */
  total?: number;
  error?: string;
}> {
  try {
    const { requireRoleOrPermission } = await import('@/lib/permissions-enforcer');
    const user = await requireRoleOrPermission(
      ['ADMIN', 'EDU_EXPERT', 'ARCHIVE_EXPERT', 'MILITARY_OFFICER', 'GRADUATEAFFAIRS'],
      ['students:view_dossier'],
    );
    const uni = await getCurrentUniversity();
    const { loadStaffBundle } = await import('./staff-data');
    const { staffList, userRoleIds, total } = await loadStaffBundle({
      universityId: uni?.id ?? null,
      roles: user.roles,
      q,
    });
    return { ok: true, staffList, userRoleIds, total };
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : '┘ü┘ç╪▒╪│╪¬ ╪º╪│╪¬╪º╪»╪º┘å ╪¿╪º╪▒┌»╪░╪º╪▒█î ┘å╪┤╪».' };
  }
}


/**
 * ╪¡╪░┘ü/╪¡╪░┘üΓÇî╪ó┘à┘ê╪▓╪┤█î █î┌⌐ ╪»╪▒╪│ ╪»╪º┘å╪┤╪¼┘ê ╪¬┘ê╪│╪╖ ┌⌐╪º╪▒╪┤┘å╪º╪│ ┘à╪¼╪º╪▓.
 * - educational_drop: ╪½╪¿╪¬ ╪¡╪░┘ü ╪ó┘à┘ê╪▓╪┤█î (┌⌐╪» █┤█░█░) ╪¿╪»┘ê┘å ┘å█î╪º╪▓ ╪¿┘ç ┘å┘à╪▒┘ç.
 * - delete_no_grade: ╪¡╪░┘ü ┌⌐╪º┘à┘ä ╪»╪▒╪│ ╪¿╪»┘ê┘åΓÇî┘å┘à╪▒┘ç ┘ê┘é╪¬█î ┘ç┘å┘ê╪▓ ┘å┘à╪▒┘çΓÇî╪º█î ╪½╪¿╪¬ ┘å╪┤╪»┘ç.
 */

/**
 * ╪¡╪░┘ü ╪ó┘à┘ê╪▓╪┤█î ┌»╪▒┘ê┘ç█î ΓÇö ┌å┘å╪» ╪»╪▒╪│ ╪º╪▓ █î┌⌐ (█î╪º ┌å┘å╪») ┘å█î┘à╪│╪º┘ä ╪¿╪º █î┌⌐ ╪»┘ä█î┘ä ┘ê █î┌⌐ ┘ä╪º┌».
 *
 * ┌å╪▒╪º ╪¼╪»╪º ╪º╪▓ ┘å╪│╪«┘ç┘ö ╪¬┌⌐ΓÇî╪»╪▒╪│: ┌⌐╪º╪▒╪┤┘å╪º╪│ ╪»╪▒ ┘╛╪º█î╪º┘å ╪¬╪▒┘à ╪»┘çΓÇî┘ç╪º ╪»╪▒╪│ ╪▒╪º ╪¿╪º█î╪» ╪¡╪░┘ü ┌⌐┘å╪» ┘ê
 * ╪¬┌⌐ΓÇî╪¬┌⌐ ╪▓╪»┘å ┘ç┘à ┌⌐┘å╪» ╪º╪│╪¬ ┘ê ┘ç┘à ╪º╪¡╪¬┘à╪º┘ä ╪¼╪º╪º┘ü╪¬╪º╪»┘å/╪º╪┤╪¬╪¿╪º┘ç ╪»╪º╪▒╪». ┘ç╪▒ ╪▒╪»█î┘ü ┘ä╪º┌» ┘à┘à█î╪▓█î
 * ┘à╪│╪¬┘é┘ä ┘à█îΓÇî┌»█î╪▒╪» ┘ê ╪▒╪»█î┘üΓÇî┘ç╪º█î ╪»╪º╪▒╪º█î ┘å┘à╪▒┘ç┘ö ╪½╪¿╪¬ΓÇî╪┤╪»┘ç **╪¡╪░┘ü ┘å┘à█îΓÇî╪┤┘ê┘å╪»** (┘ü┘é╪╖ ┌»╪▓╪º╪▒╪┤
 * ┘à█îΓÇî╪┤┘ê┘å╪») ╪¬╪º ┘å┘à╪▒┘ç┘ö ╪▒╪│┘à█î ╪¿█îΓÇî╪│╪▒┘ê╪╡╪»╪º ┘╛╪º┌⌐ ┘å╪┤┘ê╪».
 */
export async function adminBulkEducationalDropAction(input: {
  studentId: number;
  enrollmentIds: number[];
  reason: string;
}): Promise<{ ok: boolean; dropped?: number; skipped?: { id: number; why: string }[]; error?: string }> {
  try {
    const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'GRADUATEAFFAIRS']);
    if (!user.roles.includes('ADMIN') && !user.roles.includes('GRADUATEAFFAIRS')) {
      const { expertCanEditGrades } = await import('@/lib/expert-scope');
      if (!(await expertCanEditGrades(user.id))) {
        return { ok: false, error: '╪┤┘à╪º ┘à╪¼┘ê╪▓ ╪¡╪░┘ü ╪»╪▒╪│ ╪▒╪º ┘å╪»╪º╪▒█î╪».' };
      }
    }
    const studentId = Number(input.studentId);
    const reason = String(input.reason ?? '').trim();
    const ids = [...new Set((input.enrollmentIds ?? []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
    if (!Number.isInteger(studentId) || ids.length === 0) return { ok: false, error: '╪┤┘å╪º╪│┘ç ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
    if (ids.length > 60) return { ok: false, error: '╪¡╪»╪º┌⌐╪½╪▒ █╢█░ ╪»╪▒╪│ ╪»╪▒ ┘ç╪▒ ╪¿╪º╪▒ ┘é╪º╪¿┘ä ╪¡╪░┘ü ╪º╪│╪¬.' };
    if (reason.length < 3) return { ok: false, error: '╪»┘ä█î┘ä ╪¡╪░┘ü ╪º┘ä╪▓╪º┘à█î ╪º╪│╪¬.' };

    const uniGate = await requireStudentUniversity(studentId);
    if (!uniGate.ok) return { ok: false, error: '╪»╪│╪¬╪▒╪│█î ╪«╪º╪▒╪¼ ╪º╪▓ ╪»╪º┘å╪┤┌»╪º┘ç ┘à╪¼╪º╪▓ ┘å█î╪│╪¬.' };

    const rows = await db
      .select({
        id: enrollments.id,
        gradeValue: enrollments.gradeValue,
        gradeStatus: enrollments.gradeStatus,
        offeringId: enrollments.offeringId,
      })
      .from(enrollments)
      .where(and(eq(enrollments.studentId, studentId), inArray(enrollments.id, ids)));

    const found = new Set(rows.map(r => r.id));
    const skipped: { id: number; why: string }[] = [];
    for (const id of ids) if (!found.has(id)) skipped.push({ id, why: '╪½╪¿╪¬ΓÇî┘å╪º┘à █î╪º┘ü╪¬ ┘å╪┤╪».' });

    const droppable = rows.filter(r => {
      const hasGrade = r.gradeValue !== null && String(r.gradeValue).trim() !== '';
      if (hasGrade) { skipped.push({ id: r.id, why: '┘å┘à╪▒┘ç┘ö ╪½╪¿╪¬ΓÇî╪┤╪»┘ç ╪»╪º╪▒╪»╪¢ ╪º┘ê┘ä ┘å┘à╪▒┘ç ╪▒╪º ┘╛╪º┌⌐ ┌⌐┘å█î╪».' }); return false; }
      return true;
    });

    if (droppable.length === 0) {
      return { ok: false, error: '┘ç█î┌å ╪»╪▒╪│█î ┘é╪º╪¿┘ä ╪¡╪░┘ü ┘å╪¿┘ê╪».', skipped };
    }

    await db.transaction(async (tx) => {
      for (const r of droppable) {
        await tx.update(enrollments).set({
          samaGradeStatusCode: '400',
          gradeStatus: 'FINALIZED',
          gradeValue: null,
        }).where(eq(enrollments.id, r.id));
        await appendAudit(tx, {
          actorUserId: user.id,
          action: 'ENROLLMENT_EDUCATIONAL_DROP',
          entityType: 'enrollment',
          entityId: r.id,
          details: JSON.stringify({ studentId, enrollmentId: r.id, offeringId: r.offeringId, reason, code: '400', bulk: true }),
        });
      }
    });
    revalidatePath('/admin/students');
    return { ok: true, dropped: droppable.length, skipped };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '╪«╪╖╪º ╪»╪▒ ╪¡╪░┘ü ╪ó┘à┘ê╪▓╪┤█î ┌»╪▒┘ê┘ç█î.' };
  }
}
export async function adminDropEnrollmentAction(input: {
  studentId: number;
  enrollmentId: number;
  reason: string;
  mode: 'educational_drop' | 'delete_no_grade';
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'GRADUATEAFFAIRS']);
    if (!user.roles.includes('ADMIN') && !user.roles.includes('GRADUATEAFFAIRS')) {
      const { expertCanEditGrades } = await import('@/lib/expert-scope');
      if (!(await expertCanEditGrades(user.id))) {
        return { ok: false, error: '╪┤┘à╪º ┘à╪¼┘ê╪▓ ╪½╪¿╪¬ΓÇî┘å┘à╪▒┘ç/╪¡╪░┘ü ╪»╪▒╪│ ╪▒╪º ┘å╪»╪º╪▒█î╪».' };
      }
    }
    const studentId = Number(input.studentId);
    const enrollmentId = Number(input.enrollmentId);
    const reason = String(input.reason ?? '').trim();
    const mode = input.mode;
    if (!Number.isInteger(studentId) || !Number.isInteger(enrollmentId)) return { ok: false, error: '╪┤┘å╪º╪│┘ç ┘å╪º┘à╪╣╪¬╪¿╪▒ ╪º╪│╪¬.' };
    if (reason.length < 3) return { ok: false, error: '╪»┘ä█î┘ä ╪º┘ä╪▓╪º┘à█î ╪º╪│╪¬.' };

    const uniGate = await requireStudentUniversity(studentId);
    if (!uniGate.ok) return { ok: false, error: '╪»╪│╪¬╪▒╪│█î ╪«╪º╪▒╪¼ ╪º╪▓ ╪»╪º┘å╪┤┌»╪º┘ç ┘à╪¼╪º╪▓ ┘å█î╪│╪¬.' };

    const [row] = await db
      .select({
        id: enrollments.id,
        studentId: enrollments.studentId,
        gradeValue: enrollments.gradeValue,
        gradeStatus: enrollments.gradeStatus,
        samaGradeStatusCode: enrollments.samaGradeStatusCode,
        offeringId: enrollments.offeringId,
      })
      .from(enrollments)
      .where(and(eq(enrollments.id, enrollmentId), eq(enrollments.studentId, studentId)))
      .limit(1);
    if (!row) return { ok: false, error: '╪»╪▒╪│/╪½╪¿╪¬ΓÇî┘å╪º┘à █î╪º┘ü╪¬ ┘å╪┤╪».' };

    if (mode === 'delete_no_grade') {
      const hasGrade = row.gradeValue !== null && String(row.gradeValue).trim() !== '';
      const isFinal = String(row.gradeStatus || '').toUpperCase() === 'FINALIZED';
      if (hasGrade || isFinal) {
        return { ok: false, error: '╪º█î┘å ╪»╪▒╪│ ┘é╪¿┘ä╪º┘ï ┘å┘à╪▒┘ç/┘ê╪╢╪╣█î╪¬ ┘å┘ç╪º█î█î ╪»╪º╪▒╪»╪¢ ╪º╪¿╪¬╪»╪º ┘å┘à╪▒┘ç ╪▒╪º ┘╛╪º┌⌐ ┌⌐┘å█î╪» ╪│┘╛╪│ ╪¡╪░┘ü ┌⌐┘å█î╪».' };
      }
      await db.transaction(async (tx) => {
        await tx.delete(enrollments).where(eq(enrollments.id, enrollmentId));
        await appendAudit(tx, {
          actorUserId: user.id,
          action: 'ENROLLMENT_DELETED_NO_GRADE',
          entityType: 'enrollment',
          entityId: enrollmentId,
          details: JSON.stringify({ studentId, enrollmentId, offeringId: row.offeringId, reason }),
        });
      });
      revalidatePath('/admin/students');
      return { ok: true };
    }

    // educational_drop
    await db.transaction(async (tx) => {
      await tx.update(enrollments).set({
        samaGradeStatusCode: '400',
        gradeStatus: 'FINALIZED',
        gradeValue: null,
      }).where(eq(enrollments.id, enrollmentId));
      await appendAudit(tx, {
        actorUserId: user.id,
        action: 'ENROLLMENT_EDUCATIONAL_DROP',
        entityType: 'enrollment',
        entityId: enrollmentId,
        details: JSON.stringify({ studentId, enrollmentId, offeringId: row.offeringId, reason, code: '400' }),
      });
    });
    revalidatePath('/admin/students');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '╪«╪╖╪º ╪»╪▒ ╪¡╪░┘ü/╪½╪¿╪¬ ╪¡╪░┘ü ╪ó┘à┘ê╪▓╪┤█î.' };
  }
}
