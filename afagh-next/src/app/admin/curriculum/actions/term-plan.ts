'use server';

import { and, desc, eq, inArray } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { academic_terms, course_offerings, courses, curriculum_courses, curriculum_versions, term_plan_templates } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { buildTranscriptPlanProposal, listTranscriptPlanCandidates, type TranscriptPlanProposal } from '@/lib/term-plan-from-transcript';
import { EDITORS, assertVersionTenant, getVersionOrThrow } from './shared';

export async function listTranscriptPlanCandidatesAction(versionId: number) {
  await requireRole([...EDITORS, 'DEP_HEAD']);
  const v = await getVersionOrThrow(versionId);
  const candidates = await listTranscriptPlanCandidates(v.id, 20);
  return { ok: true as const, candidates };
}

export async function buildTranscriptPlanProposalAction(versionId: number, studentId: number) {
  await requireRole([...EDITORS, 'DEP_HEAD']);
  const v = await getVersionOrThrow(versionId);
  const proposal = await buildTranscriptPlanProposal(v.id, studentId);
  if (!proposal) return { ok: false as const, error: 'کارنامهٔ مرجع پیدا نشد یا نسخهٔ چارت نامعتبر است.' };
  return { ok: true as const, proposal };
}

export async function saveTermPlanTemplateAction(input: {
  versionId: number;
  title: string;
  sourceType: 'MANUAL' | 'GRADUATE_TRANSCRIPT';
  sourceStudentId?: number | null;
  coveragePercent?: number | null;
  items: { courseId: number; semester: number | null; sourceTermCode?: string | null; note?: string | null }[];
}) {
  const user = await requireRole([...EDITORS, 'DEP_HEAD']);
  const v = await getVersionOrThrow(input.versionId);
  const title = input.title.trim().slice(0, 150) || `قالب برنامه‌ریزی ${v.versionCode}`;
  const [row] = await db.insert(term_plan_templates).values({
    curriculumVersionId: v.id,
    majorId: v.majorId,
    degreeLevelId: v.degreeLevelId,
    entryYearFrom: v.entryYearFrom,
    entryYearTo: v.entryYearTo,
    entryTermFrom: v.entryTermId ?? null,
    entryTermTo: v.entryTermId ?? null,
    title,
    sourceType: input.sourceType,
    sourceStudentId: input.sourceStudentId ?? null,
    coveragePercent: input.coveragePercent != null ? String(input.coveragePercent) : null,
    items: JSON.stringify(input.items ?? []),
    createdByUserId: user.id,
    universityId: v.universityId ?? null,
  }).returning({ id: term_plan_templates.id });
  revalidatePath('/admin/curriculum');
  revalidatePath('/admin/scheduling');
  return { ok: true as const, id: row.id };
}

export async function listTermPlanTemplatesAction(versionId: number) {
  await requireRole([...EDITORS, 'DEP_HEAD']);
  const v = await getVersionOrThrow(versionId);
  const rows = await db.select().from(term_plan_templates)
    .where(eq(term_plan_templates.curriculumVersionId, v.id))
    .orderBy(desc(term_plan_templates.createdAt));
  return { ok: true as const, templates: rows.map(r => ({ ...r, items: safeParseItems(r.items) })) };
}

function safeParseItems(raw: string | null | undefined) {
  try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

function normTitle(s: string) {
  return String(s || '').replace(/[ي]/g,'ی').replace(/[ك]/g,'ک').replace(/\s+/g,' ').trim();
}

export async function getEquivalenceGapReportAction(versionId: number) {
  await requireRole([...EDITORS, 'DEP_HEAD']);
  const v = await getVersionOrThrow(versionId);
  const chart = await db.select({
    courseId: curriculum_courses.courseId,
    code: courses.code,
    title: courses.title,
    equivalentCourseCodes: courses.equivalentCourseCodes,
  }).from(curriculum_courses)
    .innerJoin(courses, eq(courses.id, curriculum_courses.courseId))
    .where(eq(curriculum_courses.curriculumVersionId, v.id));

  const bank = await db.select({ id: courses.id, code: courses.code, title: courses.title })
    .from(courses).where(eq(courses.universityId, v.universityId ?? 1));
  const byCode = new Map(bank.map(b => [String(b.code).trim().toUpperCase(), b]));
  const byNormTitle = new Map<string, typeof bank>();
  for (const b of bank) { const k = normTitle(b.title); const a = byNormTitle.get(k) ?? []; a.push(b); byNormTitle.set(k, a); }

  const gaps = [] as any[];
  for (const c of chart) {
    const eqCodes = String(c.equivalentCourseCodes || '').split(/[,،|\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
    const missingEq = eqCodes.filter(code => !byCode.has(code));
    if (missingEq.length) gaps.push({ type: 'MISSING_EQ_CODE', courseCode: c.code, title: c.title, detail: missingEq.join(', ') });
    const sameTitle = (byNormTitle.get(normTitle(c.title)) ?? []).filter(b => b.code !== c.code);
    const missingSame = sameTitle.filter(b => !eqCodes.includes(String(b.code).toUpperCase()));
    if (missingSame.length) gaps.push({ type: 'POSSIBLE_EQUIVALENT', courseCode: c.code, title: c.title, detail: missingSame.slice(0, 8).map(b => b.code).join(', ') });
  }
  return { ok: true as const, gaps };
}

export async function createTargetedOfferingAction(input: {
  versionId: number; termId: number; courseId: number; groupNumber?: number; capacity?: number;
  targetMajorId?: number | null; targetDegreeLevelId?: number | null;
  entryYearStart?: number | null; entryYearEnd?: number | null; entryTermStart?: number | null; entryTermEnd?: number | null;
}) {
  const user = await requireRole([...EDITORS, 'DEP_HEAD']);
  const v = await getVersionOrThrow(input.versionId);
  // ensure course belongs to version
  const [cc] = await db.select({ courseId: curriculum_courses.courseId }).from(curriculum_courses)
    .where(and(eq(curriculum_courses.curriculumVersionId, v.id), eq(curriculum_courses.courseId, input.courseId))).limit(1);
  if (!cc) return { ok: false as const, error: 'این درس در نسخهٔ چارت انتخاب‌شده نیست.' };
  const [term] = await db.select({ id: academic_terms.id, universityId: academic_terms.universityId }).from(academic_terms).where(eq(academic_terms.id, input.termId)).limit(1);
  if (!term) return { ok: false as const, error: 'ترم یافت نشد.' };
  const groupNumber = Number(input.groupNumber ?? 1) || 1;
  const capacity = Math.max(1, Number(input.capacity ?? 30) || 30);
  const [row] = await db.insert(course_offerings).values({
    termId: term.id,
    courseId: input.courseId,
    groupNumber,
    capacity,
    waitlistCapacity: 0,
    enrolledCount: 0,
    isActive: 1,
    offeringType: 'NORMAL',
    targetDegreeLevelId: input.targetDegreeLevelId ?? v.degreeLevelId ?? null,
    targetMajorId: input.targetMajorId ?? v.majorId ?? null,
    entryYearStart: input.entryYearStart ?? null,
    entryYearEnd: input.entryYearEnd ?? null,
    entryTermStart: input.entryTermStart ?? null,
    entryTermEnd: input.entryTermEnd ?? null,
    universityId: v.universityId ?? term.universityId ?? null,
  }).returning({ id: course_offerings.id });
  revalidatePath('/admin/scheduling');
  revalidatePath('/group-manager/offerings');
  revalidatePath('/student/enroll');
  return { ok: true as const, id: row.id };
}

export async function updateTargetedOfferingAction(input: {
  offeringId: number;
  groupNumber?: number; capacity?: number;
  targetMajorId?: number | null; targetDegreeLevelId?: number | null;
  entryYearStart?: number | null; entryYearEnd?: number | null; entryTermStart?: number | null; entryTermEnd?: number | null;
}) {
  await requireRole([...EDITORS, 'DEP_HEAD']);
  const [row] = await db.select({ id: course_offerings.id }).from(course_offerings).where(eq(course_offerings.id, input.offeringId)).limit(1);
  if (!row) return { ok: false as const, error: 'ارائه یافت نشد.' };
  await db.update(course_offerings).set({
    ...(input.groupNumber != null ? { groupNumber: Number(input.groupNumber) || 1 } : {}),
    ...(input.capacity != null ? { capacity: Math.max(1, Number(input.capacity) || 1) } : {}),
    ...(input.targetMajorId !== undefined ? { targetMajorId: input.targetMajorId } : {}),
    ...(input.targetDegreeLevelId !== undefined ? { targetDegreeLevelId: input.targetDegreeLevelId } : {}),
    ...(input.entryYearStart !== undefined ? { entryYearStart: input.entryYearStart } : {}),
    ...(input.entryYearEnd !== undefined ? { entryYearEnd: input.entryYearEnd } : {}),
    ...(input.entryTermStart !== undefined ? { entryTermStart: input.entryTermStart } : {}),
    ...(input.entryTermEnd !== undefined ? { entryTermEnd: input.entryTermEnd } : {}),
  }).where(eq(course_offerings.id, input.offeringId));
  revalidatePath('/admin/scheduling');
  revalidatePath('/group-manager/offerings');
  revalidatePath('/student/enroll');
  return { ok: true as const };
}

export async function getTermPlanBoardAction(versionId: number, termId: number) {
  await requireRole([...EDITORS, 'DEP_HEAD']);
  const v = await getVersionOrThrow(versionId);
  const chart = await db.select({
    courseId: curriculum_courses.courseId,
    code: courses.code,
    title: courses.title,
    units: curriculum_courses.units,
    roleType: curriculum_courses.roleType,
    recommendedSemester: curriculum_courses.recommendedSemester,
  }).from(curriculum_courses)
    .innerJoin(courses, eq(courses.id, curriculum_courses.courseId))
    .where(eq(curriculum_courses.curriculumVersionId, v.id));

  const courseIds = chart.map(c => c.courseId);
  const offs = courseIds.length ? await db.select({
    id: course_offerings.id,
    courseId: course_offerings.courseId,
    groupNumber: course_offerings.groupNumber,
    capacity: course_offerings.capacity,
    enrolledCount: course_offerings.enrolledCount,
    targetDegreeLevelId: course_offerings.targetDegreeLevelId,
    targetMajorId: course_offerings.targetMajorId,
    entryYearStart: course_offerings.entryYearStart,
    entryYearEnd: course_offerings.entryYearEnd,
    entryTermStart: course_offerings.entryTermStart,
    entryTermEnd: course_offerings.entryTermEnd,
  }).from(course_offerings)
    .where(and(eq(course_offerings.termId, termId), inArray(course_offerings.courseId, courseIds), eq(course_offerings.isActive, 1))) : [];

  const byCourse = new Map<number, typeof offs>();
  for (const o of offs) { const a = byCourse.get(o.courseId) ?? []; a.push(o); byCourse.set(o.courseId, a); }
  return {
    ok: true as const,
    version: { id: v.id, planningMode: v.planningMode, versionCode: v.versionCode, title: v.title, majorId: v.majorId, degreeLevelId: v.degreeLevelId, entryYearFrom: v.entryYearFrom, entryYearTo: v.entryYearTo },
    rows: chart.map(c => ({ ...c, units: Number(c.units ?? 0), offerings: byCourse.get(c.courseId) ?? [] })),
  };
}
