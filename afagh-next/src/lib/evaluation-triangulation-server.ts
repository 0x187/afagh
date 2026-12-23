import 'server-only';

import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings,
  enrollments,
  evaluation_forms,
  evaluation_questions,
  evaluation_responses,
  evaluation_source_weights,
  offering_professors,
  question_options,
  students,
} from '@/db/schema';
import {
  computeTriangulatedScore,
  type EvaluationSource,
  type GradeRow,
  type ResponseRow,
  type TriangulationResult,
  type WeightRow,
} from '@/lib/evaluation-triangulation-core';

export type StaffTriangulatedEvaluation = {
  finalScore: number | null;
  respondents: number;
  top20Applied: boolean;
  totalResponses: number;
  breakdown: TriangulationResult['breakdown'];
};

type RawResponse = {
  respondentUserId: number | null;
  source: string;
  questionId: number;
  score: number;
  periodId: number | null;
  offeringId: number;
};

async function getStaffOfferingIds(staffId: number, termId: number): Promise<number[]> {
  // مالکیت: استاد اصلی ارائه یا تخصیص MAIN_LECTURER
  const [direct, delegated] = await Promise.all([
    db
      .select({ id: course_offerings.id })
      .from(course_offerings)
      .where(and(eq(course_offerings.professorId, staffId), eq(course_offerings.termId, termId))),
    db
      .select({ id: offering_professors.offeringId })
      .from(offering_professors)
      .innerJoin(course_offerings, eq(course_offerings.id, offering_professors.offeringId))
      .where(
        and(
          eq(offering_professors.staffId, staffId),
          eq(offering_professors.role, 'MAIN_LECTURER'),
          eq(course_offerings.termId, termId),
        ),
      ),
  ]);
  const ids = new Set<number>();
  for (const r of direct) ids.add(r.id);
  for (const r of delegated) ids.add(r.id);
  return [...ids];
}

function toNumber(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalizeSource(v: string): EvaluationSource | null {
  if (v === 'STUDENT' || v === 'VICE_EDU' || v === 'DEP_HEAD') return v;
  return null;
}

async function loadWeights(universityId: number): Promise<WeightRow[]> {
  const rows = await db
    .select({
      periodId: evaluation_source_weights.periodId,
      source: evaluation_source_weights.source,
      weight: evaluation_source_weights.weight,
      isActive: evaluation_source_weights.isActive,
    })
    .from(evaluation_source_weights)
    .where(eq(evaluation_source_weights.universityId, universityId));

  return rows.map((r) => ({
    periodId: r.periodId ?? null,
    source: r.source,
    weight: toNumber(r.weight) ?? 1,
    isActive: (r.isActive ?? 1) === 1,
  }));
}

async function loadResponsesForOfferings(offeringIds: number[], termId: number): Promise<RawResponse[]> {
  if (offeringIds.length === 0) return [];

  const rows = await db
    .select({
      respondentUserId: evaluation_responses.respondentUserId,
      source: evaluation_responses.source,
      questionId: evaluation_responses.questionId,
      scoreValue: question_options.scoreValue,
      periodId: evaluation_responses.periodId,
      offeringId: evaluation_responses.offeringId,
    })
    .from(evaluation_responses)
    .innerJoin(evaluation_questions, eq(evaluation_questions.id, evaluation_responses.questionId))
    .innerJoin(evaluation_forms, eq(evaluation_forms.id, evaluation_questions.formId))
    .innerJoin(question_options, eq(question_options.id, evaluation_responses.selectedOptionId))
    .innerJoin(course_offerings, eq(course_offerings.id, evaluation_responses.offeringId))
    .where(
      and(
        inArray(evaluation_responses.offeringId, offeringIds),
        eq(course_offerings.termId, termId),
        eq(evaluation_forms.targetType, 'PROFESSOR'),
        eq(evaluation_questions.questionType, 'SINGLE_CHOICE'),
        isNotNull(evaluation_responses.selectedOptionId),
      ),
    );

  const out: RawResponse[] = [];
  for (const r of rows) {
    const score = toNumber(r.scoreValue);
    if (score == null || r.questionId == null || r.offeringId == null) continue;
    out.push({
      respondentUserId: r.respondentUserId ?? null,
      source: r.source,
      questionId: r.questionId,
      score,
      periodId: r.periodId ?? null,
      offeringId: r.offeringId,
    });
  }
  return out;
}

async function loadGradesForOfferings(offeringIds: number[]): Promise<Map<number, Map<string, number | null>>> {
  // خروجی: offeringId -> (respondentUserIdKey -> gradeValue)
  const result = new Map<number, Map<string, number | null>>();
  if (offeringIds.length === 0) return result;

  const rows = await db
    .select({
      offeringId: enrollments.offeringId,
      userId: students.userId,
      gradeValue: enrollments.gradeValue,
    })
    .from(enrollments)
    .innerJoin(students, eq(students.id, enrollments.studentId))
    .where(inArray(enrollments.offeringId, offeringIds));

  for (const r of rows) {
    if (r.offeringId == null || r.userId == null) continue;
    const byOffering = result.get(r.offeringId) ?? new Map<string, number | null>();
    byOffering.set(String(r.userId), toNumber(r.gradeValue));
    result.set(r.offeringId, byOffering);
  }
  return result;
}

function buildGradeRowsForOffering(
  offeringId: number,
  gradesByOffering: Map<number, Map<string, number | null>>,
): GradeRow[] {
  const m = gradesByOffering.get(offeringId);
  if (!m) return [];
  return [...m.entries()].map(([respondentKey, gradeValue]) => ({ respondentKey, gradeValue }));
}

function buildResponseRows(raw: RawResponse[], offeringId: number): ResponseRow[] {
  const out: ResponseRow[] = [];
  for (const r of raw) {
    if (r.offeringId !== offeringId) continue;
    const source = normalizeSource(r.source);
    if (!source) continue;
    out.push({
      respondentKey: r.respondentUserId != null ? String(r.respondentUserId) : null,
      source,
      questionKey: r.questionId,
      score: r.score,
    });
  }
  return out;
}

function pickPeriodId(raw: RawResponse[]): number | null {
  // متداول‌ترین periodId (یا اولین غیر null) برای resolve وزن.
  const counts = new Map<number, number>();
  for (const r of raw) {
    if (r.periodId == null) continue;
    counts.set(r.periodId, (counts.get(r.periodId) ?? 0) + 1);
  }
  let best: number | null = null;
  let bestN = -1;
  for (const [pid, n] of counts.entries()) {
    if (n > bestN) { best = pid; bestN = n; }
  }
  return best;
}

/**
 * نمرهٔ ترکیبی ارزشیابی یک استاد در یک ترم (همهٔ ارائه‌های مالکیت او).
 * در نبود دادهٔ کافی، finalScore=null برمی‌گردد تا Caller بتواند به رفتار پیشین برگردد.
 */
export async function getTriangulatedScoreForStaffInTerm(
  staffId: number,
  termId: number,
  universityId: number | null,
): Promise<StaffTriangulatedEvaluation | null> {
  const offeringIds = await getStaffOfferingIds(staffId, termId);
  if (offeringIds.length === 0) return null;

  const [rawResponses, gradesByOffering, weights] = await Promise.all([
    loadResponsesForOfferings(offeringIds, termId),
    loadGradesForOfferings(offeringIds),
    universityId != null ? loadWeights(universityId) : Promise.resolve([] as WeightRow[]),
  ]);

  if (rawResponses.length === 0) return null;

  // محاسبه به‌صورت تجمیعی روی همهٔ ارائه‌های استاد در ترم.
  // برای تفکیک ۲۰٪ بالا، باید نسبت به همان offering سنجیده شود؛ پس per-offering محاسبه می‌کنیم
  // و سپس میانگین وزنیِ نمرهٔ ارائه‌ها (وزن = تعداد پاسخ‌ها) را می‌گیریم.
  const perOffering: Array<{ result: TriangulationResult; offeringId: number; periodId: number | null }> = [];

  for (const offeringId of offeringIds) {
    const responses = buildResponseRows(rawResponses, offeringId);
    if (responses.length === 0) continue;
    const grades = buildGradeRowsForOffering(offeringId, gradesByOffering);
    const periodId = pickPeriodId(rawResponses.filter((r) => r.offeringId === offeringId));
    const result = computeTriangulatedScore({ responses, grades, weights, periodId });
    perOffering.push({ result, offeringId, periodId });
  }

  if (perOffering.length === 0) return null;

  // تجمیع نهایی: میانگین نمرهٔ ارائه‌ها (فقط آن‌هایی که finalScore دارند)
  const scored = perOffering.filter((p) => p.result.finalScore != null);
  if (scored.length === 0) {
    return {
      finalScore: null,
      respondents: 0,
      top20Applied: perOffering.some((p) => p.result.top20Applied),
      totalResponses: perOffering.reduce((a, p) => a + p.result.totalResponses, 0),
      breakdown: mergeBreakdowns(perOffering.map((p) => p.result.breakdown)),
    };
  }

  const finalScore = round4(scored.reduce((a, p) => a + (p.result.finalScore as number), 0) / scored.length);

  // respondents = تعداد پاسخ‌دهندگان یکتا (تقریبی: جمع respondentCount منابع STUDENT/STUDENT_TOP20 در breakdown ادغام‌شده)
  const merged = mergeBreakdowns(perOffering.map((p) => p.result.breakdown));
  const studentRespondents = merged
    .filter((b) => b.source === 'STUDENT' || b.source === 'STUDENT_TOP20')
    .reduce((a, b) => a + b.respondentCount, 0);

  return {
    finalScore,
    respondents: studentRespondents,
    top20Applied: perOffering.some((p) => p.result.top20Applied),
    totalResponses: perOffering.reduce((a, p) => a + p.result.totalResponses, 0),
    breakdown: merged,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function mergeBreakdowns(all: TriangulationResult['breakdown'][]): TriangulationResult['breakdown'] {
  const map = new Map<string, TriangulationResult['breakdown'][number]>();
  for (const bd of all) {
    for (const item of bd) {
      const prev = map.get(item.source);
      if (!prev) {
        map.set(item.source, { ...item });
      } else {
        // میانگین وزنیِ score با وزن = responseCount
        const totalCount = prev.responseCount + item.responseCount;
        const score = (prev.score != null && item.score != null)
          ? round4(((prev.score * prev.responseCount) + (item.score * item.responseCount)) / totalCount)
          : (prev.score ?? item.score);
        map.set(item.source, {
          source: item.source,
          score,
          responseCount: totalCount,
          respondentCount: prev.respondentCount + item.respondentCount,
          weight: item.weight, // وزن یکسان فرض (همان کانفیگ)؛ نمایشی
          isDefaultWeight: prev.isDefaultWeight && item.isDefaultWeight,
        });
      }
    }
  }
  const order = ['STUDENT', 'STUDENT_TOP20', 'VICE_EDU', 'DEP_HEAD'];
  return order
    .map((s) => map.get(s))
    .filter((x): x is TriangulationResult['breakdown'][number] => !!x);
}

/**
 * میانگین ترکیبی گروه (برای مقایسهٔ همترازی). این تابع برای استفادهٔ آینده/ادغام BI آماده شده.
 * فعلاً فقط روی یک گروه staffIdها در یک ترم محاسبه می‌کند.
 */
export async function getTriangulatedAverageForStaffGroup(
  staffIds: number[],
  termId: number,
  universityId: number | null,
): Promise<number | null> {
  if (staffIds.length === 0) return null;
  const scores: number[] = [];
  for (const sid of staffIds) {
    const r = await getTriangulatedScoreForStaffInTerm(sid, termId, universityId);
    if (r?.finalScore != null) scores.push(r.finalScore);
  }
  if (scores.length === 0) return null;
  return round4(scores.reduce((a, b) => a + b, 0) / scores.length);
}
