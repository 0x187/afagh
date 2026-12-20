import 'server-only';

import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms,
  course_offerings,
  courses,
  enrollments,
  evaluation_forms,
  evaluation_periods,
  evaluation_questions,
  evaluation_responses,
  evaluation_source_weights,
  question_options,
  staff,
  students,
  users,
} from '@/db/schema';
import { advisoryLock } from '@/lib/advisory-lock';
import { requireRole } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { getEvaluationWindow } from '@/lib/evaluation-window';
// مالکیت A2 — فقط import (بدون ویرایش): هستهٔ خالص مثلث‌سازی.
import {
  computeTriangulatedScore,
  resolveWeights,
  splitTop20,
  type AnySource,
  type GradeRow,
  type ResponseRow,
  type WeightRow,
} from '@/lib/evaluation-triangulation-core';
import {
  clampEvaluationScore,
  dimensionsByTarget,
  EVALUATION_FORM_DEFS,
  EVALUATION_SCORE_MAX,
  EVALUATION_SCORE_MIN,
  optionLabelsForScale,
  type EvaluationDimensionKey,
  type EvaluationFormTarget,
  type EvaluationPayloadLike,
} from '@/lib/evaluation-response-core';

const log = createLogger({ mod: 'evaluation-staff' });

export const STAFF_EVAL_ROLES = ['ADMIN', 'VICE_EDU', 'DEP_HEAD', 'EDU_EXPERT'] as const;
export type StaffEvalRole = (typeof STAFF_EVAL_ROLES)[number];

export const STAFF_EVAL_SOURCES = ['VICE_EDU', 'DEP_HEAD'] as const;
export type StaffEvalSource = (typeof STAFF_EVAL_SOURCES)[number];

export function isStaffEvalSource(v: unknown): v is StaffEvalSource {
  return v === 'VICE_EDU' || v === 'DEP_HEAD';
}

export function sourceLabelFa(source: StaffEvalSource | 'STUDENT'): string {
  switch (source) {
    case 'STUDENT':
      return 'دانشجو';
    case 'VICE_EDU':
      return 'معاون آموزش';
    case 'DEP_HEAD':
      return 'مدیر گروه';
  }
}

export async function requireStaffEvalRole() {
  return requireRole([...STAFF_EVAL_ROLES]);
}

export type StaffEvalPeriodOption = {
  id: number;
  title: string;
  termTitle: string | null;
  termId: number | null;
  isActive: number | null;
  startDate: Date | null;
  endDate: Date | null;
};

export async function listStaffEvalPeriods(universityId: number | null): Promise<StaffEvalPeriodOption[]> {
  const uniCond =
    universityId == null
      ? isNull(evaluation_periods.universityId)
      : or(eq(evaluation_periods.universityId, universityId), isNull(evaluation_periods.universityId));
  return db
    .select({
      id: evaluation_periods.id,
      title: evaluation_periods.title,
      termTitle: academic_terms.title,
      termId: evaluation_periods.termId,
      isActive: evaluation_periods.isActive,
      startDate: evaluation_periods.startDate,
      endDate: evaluation_periods.endDate,
    })
    .from(evaluation_periods)
    .leftJoin(academic_terms, eq(academic_terms.id, evaluation_periods.termId))
    .where(uniCond)
    .orderBy(asc(evaluation_periods.id));
}

export type StaffEvalOfferingOption = {
  id: number;
  courseTitle: string;
  professorName: string | null;
  termTitle: string | null;
  termId: number | null;
};

export async function listStaffEvalOfferings(
  universityId: number | null,
  termId?: number | null,
): Promise<StaffEvalOfferingOption[]> {
  const conds = [] as ReturnType<typeof eq>[];
  if (universityId != null) conds.push(eq(course_offerings.universityId, universityId));
  if (termId != null) conds.push(eq(course_offerings.termId, termId));

  const rows = await db
    .select({
      id: course_offerings.id,
      courseTitle: courses.title,
      profFirst: users.firstName,
      profLast: users.lastName,
      termTitle: academic_terms.title,
      termId: course_offerings.termId,
    })
    .from(course_offerings)
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .leftJoin(staff, eq(staff.id, course_offerings.professorId))
    .leftJoin(users, eq(users.id, staff.userId))
    .leftJoin(academic_terms, eq(academic_terms.id, course_offerings.termId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(courses.title), asc(course_offerings.id));

  return rows.map((r) => ({
    id: r.id,
    courseTitle: r.courseTitle,
    professorName: [r.profFirst, r.profLast].filter(Boolean).join(' ') || null,
    termTitle: r.termTitle ?? null,
    termId: r.termId ?? null,
  }));
}

type CatalogQuestion = { questionId: number; optionsByScore: Map<number, number> };
type StaffCatalog = { questions: Map<string, CatalogQuestion>; commentQuestionId: number | null };
const scoreKey = (target: EvaluationFormTarget, axisLabel: string) => `${target}:${axisLabel}`;

async function ensureStaffCatalog(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  universityId: number | null,
): Promise<StaffCatalog> {
  await advisoryLock(tx, 'eval-catalog', universityId ?? 0);
  const uniCond =
    universityId == null ? isNull(evaluation_forms.universityId) : eq(evaluation_forms.universityId, universityId);

  const questions = new Map<string, CatalogQuestion>();
  let commentQuestionId: number | null = null;

  for (const def of EVALUATION_FORM_DEFS) {
    const target = def.targetType;
    const dims = dimensionsByTarget(target);
    const [existingForm] = await tx
      .select({ id: evaluation_forms.id })
      .from(evaluation_forms)
      .where(and(uniCond, eq(evaluation_forms.targetType, target)))
      .orderBy(asc(evaluation_forms.id))
      .limit(1);

    let formId = existingForm?.id ?? 0;
    if (!formId) {
      const [insertedForm] = await tx
        .insert(evaluation_forms)
        .values({ title: def.title, targetType: target, universityId })
        .returning({ id: evaluation_forms.id });
      formId = insertedForm?.id ?? 0;
      if (!formId) throw new Error('ایجاد فرم ارزشیابی ناموفق بود.');
    }

    const scale = optionLabelsForScale();
    for (const dim of dims) {
      const [existingQ] = await tx
        .select({ id: evaluation_questions.id })
        .from(evaluation_questions)
        .where(and(eq(evaluation_questions.formId, formId), eq(evaluation_questions.axisLabel, dim.axisLabel)))
        .orderBy(asc(evaluation_questions.id))
        .limit(1);

      let questionId = existingQ?.id ?? 0;
      if (!questionId) {
        const [insertedQ] = await tx
          .insert(evaluation_questions)
          .values({
            formId,
            questionText: dim.questionText,
            questionType: 'SINGLE_CHOICE',
            weight: String(dim.weight),
            orderIndex: dim.orderIndex,
            axisLabel: dim.axisLabel,
          })
          .returning({ id: evaluation_questions.id });
        questionId = insertedQ?.id ?? 0;
        if (!questionId) throw new Error('ایجاد سؤال ارزشیابی ناموفق بود.');
      }

      const existingOptions = await tx
        .select({ id: question_options.id, scoreValue: question_options.scoreValue })
        .from(question_options)
        .where(eq(question_options.questionId, questionId))
        .orderBy(asc(question_options.id));

      const optionsByScore = new Map<number, number>();
      for (const opt of existingOptions) {
        const score = clampEvaluationScore(opt.scoreValue);
        if (score >= EVALUATION_SCORE_MIN && score <= EVALUATION_SCORE_MAX && !optionsByScore.has(score)) {
          optionsByScore.set(score, opt.id);
        }
      }
      for (const opt of scale) {
        if (optionsByScore.has(opt.scoreValue)) continue;
        const [insertedOpt] = await tx
          .insert(question_options)
          .values({ questionId, optionLabel: opt.label, scoreValue: String(opt.scoreValue) })
          .returning({ id: question_options.id });
        if (insertedOpt?.id) optionsByScore.set(opt.scoreValue, insertedOpt.id);
      }
      questions.set(scoreKey(target, dim.axisLabel), { questionId, optionsByScore });
    }

    if (def.textQuestion && target === 'PROFESSOR') {
      const [existingText] = await tx
        .select({ id: evaluation_questions.id })
        .from(evaluation_questions)
        .where(
          and(
            eq(evaluation_questions.formId, formId),
            eq(evaluation_questions.questionType, 'TEXT'),
            eq(evaluation_questions.axisLabel, 'comment'),
          ),
        )
        .orderBy(asc(evaluation_questions.id))
        .limit(1);
      commentQuestionId = existingText?.id ?? null;
      if (!commentQuestionId) {
        const [insertedText] = await tx
          .insert(evaluation_questions)
          .values({
            formId,
            questionText: def.textQuestion.questionText,
            questionType: 'TEXT',
            weight: '1.0',
            orderIndex: def.textQuestion.orderIndex,
            axisLabel: 'comment',
          })
          .returning({ id: evaluation_questions.id });
        commentQuestionId = insertedText?.id ?? null;
      }
    }
  }

  return { questions, commentQuestionId };
}

export type PersistStaffEvaluationInput = {
  periodId: number;
  offeringId: number;
  universityId: number | null;
  source: StaffEvalSource;
  respondentUserId: number;
  payload: EvaluationPayloadLike;
};

export type PersistStaffEvaluationResult =
  | { ok: true; inserted: number }
  | {
      ok: false;
      reason: 'ALREADY_SUBMITTED' | 'WINDOW_CLOSED' | 'INVALID_SOURCE' | 'INVALID_PERIOD' | 'INVALID_OFFERING';
    };

function normalizePayload(payload: EvaluationPayloadLike): {
  scores: Record<EvaluationDimensionKey, number>;
  comment: string;
} {
  const scores = {} as Record<EvaluationDimensionKey, number>;
  for (const def of EVALUATION_FORM_DEFS) {
    for (const dim of def.questions) {
      scores[dim.key] = clampEvaluationScore((payload as Record<string, unknown>)?.[dim.key]);
    }
  }
  const comment = String((payload as Record<string, unknown>)?.comment ?? '').trim().slice(0, 2000);
  return { scores, comment };
}

export async function persistStaffEvaluation(
  input: PersistStaffEvaluationInput,
): Promise<PersistStaffEvaluationResult> {
  if (!isStaffEvalSource(input.source)) return { ok: false, reason: 'INVALID_SOURCE' };
  if (!Number.isInteger(input.periodId) || input.periodId <= 0) return { ok: false, reason: 'INVALID_PERIOD' };
  if (!Number.isInteger(input.offeringId) || input.offeringId <= 0) return { ok: false, reason: 'INVALID_OFFERING' };

  const [period] = await db
    .select({
      id: evaluation_periods.id,
      termId: evaluation_periods.termId,
      universityId: evaluation_periods.universityId,
      isActive: evaluation_periods.isActive,
    })
    .from(evaluation_periods)
    .where(eq(evaluation_periods.id, input.periodId))
    .limit(1);
  if (!period) return { ok: false, reason: 'INVALID_PERIOD' };

  const [offering] = await db
    .select({
      id: course_offerings.id,
      termId: course_offerings.termId,
      universityId: course_offerings.universityId,
    })
    .from(course_offerings)
    .where(eq(course_offerings.id, input.offeringId))
    .limit(1);
  if (!offering) return { ok: false, reason: 'INVALID_OFFERING' };

  // هم‌خوانی دانشگاه/ترم دوره و ارائه (جلوگیری از ثبت متقاطع).
  if (input.universityId != null) {
    if (period.universityId != null && period.universityId !== input.universityId) {
      return { ok: false, reason: 'INVALID_PERIOD' };
    }
    if (offering.universityId != null && offering.universityId !== input.universityId) {
      return { ok: false, reason: 'INVALID_OFFERING' };
    }
  }
  if (period.termId != null && offering.termId != null && period.termId !== offering.termId) {
    return { ok: false, reason: 'INVALID_OFFERING' };
  }

  // پنجره زمانی فعال (fail-closed) بر اساس ترم/دانشگاه.
  const win = await getEvaluationWindow(
    input.universityId ?? period.universityId ?? offering.universityId,
    offering.termId ?? period.termId,
  );
  if (!win.open || period.isActive !== 1) {
    return { ok: false, reason: 'WINDOW_CLOSED' };
  }

  const { scores, comment } = normalizePayload(input.payload);

  return await db.transaction(async (tx) => {
    // claim اتمیک: قفل مشورتی + بررسی وجود رکورد برای همان پاسخ‌دهنده/منبع/دوره/ارائه.
    // (یکتا بودن نهایی هم با قید uq_eval_staff_response در DB تضمین می‌شود.)
    // امضای advisoryLock دو کلید عددی می‌گیرد؛ ترکیب می‌کنیم تا کلید یکتا و ثابت بماند.
    await advisoryLock(tx, 'eval-staff', input.periodId, input.offeringId * 100000 + input.respondentUserId);

    const existing = await tx
      .select({ id: evaluation_responses.id })
      .from(evaluation_responses)
      .where(
        and(
          eq(evaluation_responses.periodId, input.periodId),
          eq(evaluation_responses.offeringId, input.offeringId),
          eq(evaluation_responses.source, input.source),
          eq(evaluation_responses.respondentUserId, input.respondentUserId),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      return { ok: false as const, reason: 'ALREADY_SUBMITTED' as const };
    }

    const catalog = await ensureStaffCatalog(tx, input.universityId ?? offering.universityId ?? period.universityId ?? null);
    let inserted = 0;

    for (const def of EVALUATION_FORM_DEFS) {
      const target = def.targetType;
      for (const dim of dimensionsByTarget(target)) {
        const score = scores[dim.key as EvaluationDimensionKey] ?? 3;
        const q = catalog.questions.get(scoreKey(target, dim.axisLabel));
        if (!q) continue;
        const selectedOptionId = q.optionsByScore.get(score) ?? null;
        const [row] = await tx
          .insert(evaluation_responses)
          .values({
            offeringId: input.offeringId,
            periodId: input.periodId,
            questionId: q.questionId,
            selectedOptionId,
            universityId: input.universityId ?? offering.universityId ?? period.universityId ?? null,
            source: input.source,
            respondentUserId: input.respondentUserId,
          })
          .returning({ id: evaluation_responses.id });
        if (row?.id) inserted++;
      }
    }

    if (comment && catalog.commentQuestionId) {
      const [row] = await tx
        .insert(evaluation_responses)
        .values({
          offeringId: input.offeringId,
          periodId: input.periodId,
          questionId: catalog.commentQuestionId,
          textAnswer: comment,
          universityId: input.universityId ?? offering.universityId ?? period.universityId ?? null,
          source: input.source,
          respondentUserId: input.respondentUserId,
        })
        .returning({ id: evaluation_responses.id });
      if (row?.id) inserted++;
    }

    log.info('staff evaluation submitted', {
      periodId: input.periodId,
      offeringId: input.offeringId,
      source: input.source,
      inserted,
    });
    return { ok: true as const, inserted };
  });
}

// ─────────────────── گزارش چندمنبعی (بخش B — ردیف ۹، G7-ج) ───────────────────

/** نگاشت برچسب فارسی منابع گزارش (شامل منبع مجازی ۲۰٪ بالا). */
export function sourceLabelAnyFa(source: string): string {
  switch (source) {
    case 'STUDENT':
      return 'دانشجو';
    case 'STUDENT_TOP20':
      return 'دانشجو (۲۰٪ بالا)';
    case 'VICE_EDU':
      return 'معاون آموزش';
    case 'DEP_HEAD':
      return 'مدیر گروه';
    default:
      return source;
  }
}

export type SourceBreakdownRow = {
  source: string;
  sourceLabel: string;
  respondentCount: number;
  responseCount: number;
  averageScore: number | null;
  weight: number;
  isDefaultWeight: boolean;
};

export type StaffTriangulationStatus =
  | {
      available: true;
      finalScore: number | null;
      top20Applied: boolean;
      totalResponses: number;
      note: string;
    }
  | { available: false; note: string };

export type StaffEvaluationReport = {
  periodId: number;
  offeringId: number;
  offeringLabel: string;
  breakdown: SourceBreakdownRow[];
  triangulation: StaffTriangulationStatus;
};

/** منبع پاسخ → منبع معتبر موتور (دادهٔ قدیمیِ بدون منبع = دانشجو). */
function normalizeReportSource(v: unknown): EvaluationSourceLike | null {
  if (v == null || v === '') return 'STUDENT';
  if (v === 'STUDENT' || v === 'VICE_EDU' || v === 'DEP_HEAD') return v;
  return null;
}

type EvaluationSourceLike = 'STUDENT' | 'VICE_EDU' | 'DEP_HEAD';

const REPORT_SOURCE_ORDER: AnySource[] = ['STUDENT', 'STUDENT_TOP20', 'VICE_EDU', 'DEP_HEAD'];
const REPORT_ALWAYS_SOURCES: EvaluationSourceLike[] = ['STUDENT', 'VICE_EDU', 'DEP_HEAD'];

function toWeightNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 1;
}

export async function getStaffEvaluationBreakdown(input: {
  periodId: number;
  offeringId: number;
}): Promise<StaffEvaluationReport> {
  const [offeringRows, periodRows] = await Promise.all([
    db
      .select({
        id: course_offerings.id,
        universityId: course_offerings.universityId,
        courseTitle: courses.title,
        profFirst: users.firstName,
        profLast: users.lastName,
      })
      .from(course_offerings)
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .leftJoin(staff, eq(staff.id, course_offerings.professorId))
      .leftJoin(users, eq(users.id, staff.userId))
      .where(eq(course_offerings.id, input.offeringId))
      .limit(1),
    db
      .select({ universityId: evaluation_periods.universityId })
      .from(evaluation_periods)
      .where(eq(evaluation_periods.id, input.periodId))
      .limit(1),
  ]);
  const offering = offeringRows[0];
  const period = periodRows[0];

  const offeringLabel = offering
    ? `${offering.courseTitle}${offering.profFirst || offering.profLast ? ` — ${[offering.profFirst, offering.profLast].filter(Boolean).join(' ')}` : ''}`
    : `ارائه #${input.offeringId}`;

  const universityId = offering?.universityId ?? period?.universityId ?? null;

  // وزن منابع (فقط شمارش/محاسبه — هیچ هویتی در خروجی نمی‌آید).
  const weightRaw =
    universityId == null
      ? []
      : await db
          .select({
            periodId: evaluation_source_weights.periodId,
            source: evaluation_source_weights.source,
            weight: evaluation_source_weights.weight,
            isActive: evaluation_source_weights.isActive,
          })
          .from(evaluation_source_weights)
          .where(eq(evaluation_source_weights.universityId, universityId));

  const weights: WeightRow[] = weightRaw.map((r) => ({
    periodId: r.periodId ?? null,
    source: r.source,
    weight: toWeightNumber(r.weight),
    isActive: (r.isActive ?? 1) === 1,
  }));

  const [respRows, gradeRows] = await Promise.all([
    // پاسخ‌های ارزشیابی استاد همین ارائه/دوره — از هر منبعی (STUDENT/VICE_EDU/DEP_HEAD).
    db
      .select({
        respondentUserId: evaluation_responses.respondentUserId,
        source: evaluation_responses.source,
        questionId: evaluation_responses.questionId,
        scoreValue: question_options.scoreValue,
      })
      .from(evaluation_responses)
      .innerJoin(evaluation_questions, eq(evaluation_questions.id, evaluation_responses.questionId))
      .innerJoin(evaluation_forms, eq(evaluation_forms.id, evaluation_questions.formId))
      .innerJoin(question_options, eq(question_options.id, evaluation_responses.selectedOptionId))
      .where(
        and(
          eq(evaluation_responses.offeringId, input.offeringId),
          eq(evaluation_responses.periodId, input.periodId),
          eq(evaluation_forms.targetType, 'PROFESSOR'),
          eq(evaluation_questions.questionType, 'SINGLE_CHOICE'),
        ),
      ),
    // نمرهٔ دانشجویان همین ارائه (برای تفکیک ۲۰٪ بالای کلاس).
    db
      .select({ userId: students.userId, gradeValue: enrollments.gradeValue })
      .from(enrollments)
      .innerJoin(students, eq(students.id, enrollments.studentId))
      .where(eq(enrollments.offeringId, input.offeringId)),
  ]);

  const grades: GradeRow[] = [];
  for (const g of gradeRows) {
    if (g.userId == null) continue;
    const gv = Number(g.gradeValue);
    grades.push({ respondentKey: String(g.userId), gradeValue: Number.isFinite(gv) ? gv : null });
  }

  const responses: ResponseRow[] = [];

  for (const r of respRows) {
    const score = Number(r.scoreValue);
    if (!Number.isFinite(score)) continue;
    const source = normalizeReportSource(r.source);
    if (!source) continue;
    const respondentKey = r.respondentUserId != null ? String(r.respondentUserId) : null;
    responses.push({
      respondentKey,
      source,
      questionKey: r.questionId ?? 0,
      score,
    });
  }

  const { topKeys } = splitTop20(grades);
  const effectiveSource = (source: EvaluationSourceLike, key: string | null): AnySource =>
    source === 'STUDENT' && key != null && topKeys.has(key) ? 'STUDENT_TOP20' : source;

  // شمارش پاسخ‌دهندگان یکتای هر منبع مؤثر — فقط تعداد (هرگز شناسه/هویتی خروجی نمی‌شود).
  const effectiveRespondents = new Map<string, Set<string>>();
  for (const r of responses) {
    if (!r.respondentKey) continue;
    const eff = effectiveSource(r.source as EvaluationSourceLike, r.respondentKey);
    const set = effectiveRespondents.get(eff) ?? new Set<string>();
    set.add(r.respondentKey);
    effectiveRespondents.set(eff, set);
  }

  const result = computeTriangulatedScore({ responses, grades, weights, periodId: input.periodId });
  const resolved = resolveWeights(weights, input.periodId);

  const bySource = new Map<string, SourceBreakdownRow>();
  for (const bd of result.breakdown) {
    const effKey = bd.source;
    bySource.set(effKey, {
      source: effKey,
      sourceLabel: sourceLabelAnyFa(effKey),
      respondentCount: effectiveRespondents.get(effKey)?.size ?? 0,
      responseCount: bd.responseCount,
      averageScore: bd.score,
      weight: bd.weight,
      isDefaultWeight: bd.isDefaultWeight,
    });
  }

  // سه منبع اصلی همیشه در گزارش هستند (با صفر) تا جدول گزارش کامل بماند.
  for (const source of REPORT_ALWAYS_SOURCES) {
    if (bySource.has(source)) continue;
    const wr = resolved.get(source);
    bySource.set(source, {
      source,
      sourceLabel: sourceLabelAnyFa(source),
      respondentCount: 0,
      responseCount: 0,
      averageScore: null,
      weight: wr?.weight ?? 1,
      isDefaultWeight: wr?.isDefault ?? true,
    });
  }

  const breakdown: SourceBreakdownRow[] = REPORT_SOURCE_ORDER
    .map((s) => bySource.get(s))
    .filter((r): r is SourceBreakdownRow => !!r);

  return {
    periodId: input.periodId,
    offeringId: input.offeringId,
    offeringLabel,
    breakdown,
    triangulation: {
      available: true,
      finalScore: result.finalScore,
      top20Applied: result.top20Applied,
      totalResponses: result.totalResponses,
      note: 'نمرهٔ ترکیبی بر اساس وزن منابع (دانشجو/۲۰٪ بالا/معاون آموزش/مدیر گروه) محاسبه شده است.',
    },
  };
}

// محافظ UI: هرگز شناسه پاسخ‌دهنده را به UI برنگردان.
export function sanitizeStaffEvalRowForUi<T extends Record<string, unknown>>(row: T): Omit<T, 'respondentUserId'> {
  const { respondentUserId: _drop, ...rest } = row;
  return rest;
}

// فقط برای تست/کنترل: تشخیص اینکه payload شامل فیلد هویت پاسخ‌دهنده نیست.
export function payloadHasRespondentIdentity(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const rec = payload as Record<string, unknown>;
  return 'respondentUserId' in rec || 'respondent_user_id' in rec || 'userId' in rec || 'nationalId' in rec;
}
