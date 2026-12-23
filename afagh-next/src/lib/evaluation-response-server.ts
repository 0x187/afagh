import 'server-only';

/**
 * لایهٔ سرور ثبت ساختاریافتهٔ ارزشیابی دانشجو (G1 / N-3).
 *
 * پاسخ‌ها را در ستون‌های ساختاریافتهٔ `evaluation_responses`
 * (`periodId` / `questionId` / `selectedOptionId` / `universityId`) ذخیره می‌کند
 * تا گزارش‌های BI و پنل استاد (که روی فرم‌های PROFESSOR/CLASSROOM و گزینه‌های
 * ۱..۵ تکیه دارند) واقعاً داده ببینند. فرم/سؤال/گزینه‌های استاندارد در همان
 * تراکنش و با قفل مشورتی به‌صورت idempotent ساخته می‌شوند.
 *
 * منطق خالص (تعریف ابعاد، برچسب گزینه‌ها، نرمال‌سازی) در evaluation-response-core.ts است.
 */
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms,
  course_offerings,
  enrollments,
  evaluation_forms,
  evaluation_periods,
  evaluation_questions,
  evaluation_responses,
  question_options,
} from '@/db/schema';
import { advisoryLock } from '@/lib/advisory-lock';
import type { AuditTx } from '@/lib/audit-writer';
import { createLogger } from '@/lib/logger';
import {
  clampEvaluationScore,
  dimensionsByTarget,
  EVALUATION_FORM_DEFS,
  EVALUATION_SCORE_MAX,
  EVALUATION_SCORE_MIN,
  evaluationDimensionByKey,
  formDefByTarget,
  isLegacyEvaluationResponseRow,
  normalizeEvaluationPayload,
  optionLabelsForScale,
  parseLegacyEvaluationTextAnswer,
  type EvaluationDimensionKey,
  type EvaluationFormTarget,
  type EvaluationPayloadLike,
  type LegacyEvaluationParsed,
} from '@/lib/evaluation-response-core';

const log = createLogger({ mod: 'evaluation-response' });

type CatalogQuestion = {
  questionId: number;
  optionsByScore: Map<number, number>;
};

type EvaluationCatalog = {
  periodId: number;
  questions: Map<string, CatalogQuestion>;
  commentQuestionId: number | null;
};

const scoreKey = (target: EvaluationFormTarget, axisLabel: string) => `${target}:${axisLabel}`;

/**
 * ساخت/یافتن فرم‌ها، سؤالات و گزینه‌ها برای دانشگاه مشخص.
 * قفل مشورتی تراکنشی از ساخت موازی ردیف‌های تکراری جلوگیری می‌کند.
 */
async function ensureEvaluationCatalog(
  tx: AuditTx,
  universityId: number | null,
): Promise<Omit<EvaluationCatalog, 'periodId'>> {
  await advisoryLock(tx, 'eval-catalog', universityId ?? 0);

  const uniCond =
    universityId == null
      ? isNull(evaluation_forms.universityId)
      : eq(evaluation_forms.universityId, universityId);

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
        .values({
          title: def.title,
          targetType: target,
          universityId,
        })
        .returning({ id: evaluation_forms.id });
      formId = insertedForm?.id ?? 0;
      if (!formId) throw new Error('ایجاد فرم ارزشیابی ناموفق بود.');
    }

    // گزینه‌های مقیاس ۱ تا ۵ برای هر سؤال
    const scale = optionLabelsForScale();
    for (const dim of dims) {
      const [existingQ] = await tx
        .select({ id: evaluation_questions.id })
        .from(evaluation_questions)
        .where(
          and(
            eq(evaluation_questions.formId, formId),
            eq(evaluation_questions.axisLabel, dim.axisLabel),
          ),
        )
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
        .select({
          id: question_options.id,
          scoreValue: question_options.scoreValue,
        })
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
          .values({
            questionId,
            optionLabel: opt.label,
            scoreValue: String(opt.scoreValue),
          })
          .returning({ id: question_options.id });
        if (insertedOpt?.id) optionsByScore.set(opt.scoreValue, insertedOpt.id);
      }

      questions.set(scoreKey(target, dim.axisLabel), { questionId, optionsByScore });
    }

    // سؤال متنی نظر آزاد (فقط فرم استاد)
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

export type PersistEvaluationInput = {
  enrollmentId: number;
  offeringId: number;
  universityId: number | null;
  periodId: number;
  payload: EvaluationPayloadLike;
};

/**
 * ثبت اتمی پاسخ‌های ارزشیابی + قید یک‌بارمصرف بودن `enrollments.hasEvaluated`.
 *
 * اگر دانشجو هم‌زمان دو درخواست بفرستد، claim اتمیک (`hasEvaluated=0 → 1`)
 * فقط برای یکی موفق است و دومی با خطای «قبلاً ثبت شده» برمی‌گردد.
 * باید داخل تراکنش فراخوانی شود؛ در این ماژول خودمان تراکنش را باز می‌کنیم.
 */
export async function persistStructuredEvaluation(
  input: PersistEvaluationInput,
): Promise<{ ok: true; responseId: number } | { ok: false; reason: 'ALREADY_EVALUATED' }> {
  const { scores, comment } = normalizeEvaluationPayload(input.payload);

  return await db.transaction(async (tx) => {
    // claim اتمیک پیش از هر نوشتن، تا درخواست تکراری هیچ ردیفی جا نگذارد
    const claimed = await tx
      .update(enrollments)
      .set({ hasEvaluated: 1 })
      .where(and(eq(enrollments.id, input.enrollmentId), eq(enrollments.hasEvaluated, 0)))
      .returning({ id: enrollments.id });

    if (claimed.length === 0) {
      return { ok: false as const, reason: 'ALREADY_EVALUATED' as const };
    }

    const catalog = await ensureEvaluationCatalog(tx, input.universityId);

    let firstResponseId = 0;

    for (const def of EVALUATION_FORM_DEFS) {
      const target = def.targetType;
      for (const dim of dimensionsByTarget(target)) {
        const score = scores[dim.key as EvaluationDimensionKey] ?? 3;
        const q = catalog.questions.get(scoreKey(target, dim.axisLabel));
        if (!q) continue;
        const selectedOptionId = q.optionsByScore.get(score) ?? null;
        const [inserted] = await tx
          .insert(evaluation_responses)
          .values({
            offeringId: input.offeringId,
            periodId: input.periodId,
            questionId: q.questionId,
            selectedOptionId,
            universityId: input.universityId,
          })
          .returning({ id: evaluation_responses.id });
        if (!firstResponseId && inserted?.id) firstResponseId = inserted.id;
      }
    }

    if (comment && catalog.commentQuestionId) {
      const [insertedComment] = await tx
        .insert(evaluation_responses)
        .values({
          offeringId: input.offeringId,
          periodId: input.periodId,
          questionId: catalog.commentQuestionId,
          textAnswer: comment,
          universityId: input.universityId,
        })
        .returning({ id: evaluation_responses.id });
      if (!firstResponseId && insertedComment?.id) firstResponseId = insertedComment.id;
    }

    return { ok: true as const, responseId: firstResponseId };
  });
}

// اطمینان از هم‌راستایی تعریف فرم با هستهٔ خالص در زمان بارگذاری ماژول
export const EVALUATION_FORM_TARGETS: readonly EvaluationFormTarget[] = EVALUATION_FORM_DEFS.map(
  d => formDefByTarget(d.targetType).targetType,
);

// ── بازسازی پاسخ‌های قدیمی ارزشیابی (G1) ─────────────────────────────────────

export interface LegacyEvaluationBackfillOptions {
  /** پیش‌فرض false = فقط گزارش dry-run بدون هیچ نوشتنی (حتی ساخت کاتالوگ). */
  apply: boolean;
  /** حداکثر تعداد ردیف قدیمی برای بررسی در این اجرا. */
  limit?: number;
}

export interface LegacyEvaluationBackfillReport {
  apply: boolean;
  scanned: number;
  /** ردیف‌هایی که با اجرای --apply قابل به‌روزرسانی‌اند (dry-run). */
  wouldUpdate: number;
  /** ردیف‌هایی که در همین اجرا واقعاً به‌روزرسانی شدند. */
  updated: number;
  skipped: number;
  unresolved: number;
  reasons: Record<string, number>;
  byUniversity: Record<string, number>;
}

const bumpReason = (map: Record<string, number>, key: string, by = 1): void => {
  map[key] = (map[key] ?? 0) + by;
};

/**
 * بازسازی ردیف‌های قدیمی `evaluation_responses` که فقط `textAnswer` داشتند.
 *
 * - dry-run پیش‌فرض است و هیچ ردیفی (حتی کاتالوگ فرم/سؤال) نمی‌سازد.
 * - فقط ردیف‌های بدون `questionId/periodId/selectedOptionId` لمس می‌شوند؛
 *   پاسخ‌های ساختاریافتهٔ فعلی هرگز تغییر نمی‌کنند.
 * - `key=score` → `questionId/selectedOptionId` و `textAnswer=NULL` (امتیاز خام حذف).
 * - `comment=...` → `questionId` سؤال متنی و `textAnswer` فقط متن خام نظر.
 * - دورهٔ ارزشیابی با تطبیق ترم/دانشگاه (ترجیح تطبیق دقیق، سپس فعال، سپس
 *   جدیدترین پایان/شناسه) انتخاب می‌شود؛ موارد نامشخص بدون تغییر گزارش می‌شوند.
 * - کاتالوگ استاندارد فرم/سؤال/گزینه با همان تابع idempotent ثبت ساختاریافته
 *   ساخته می‌شود (یک تراکنش به‌ازای هر دانشگاه).
 * - گزارش هیچ داده‌ای از متن پاسخ/نظر (احتمال PII) ندارد؛ فقط شناسه و شمارش.
 */
export async function backfillLegacyEvaluationResponses(
  options: LegacyEvaluationBackfillOptions,
): Promise<LegacyEvaluationBackfillReport> {
  const apply = options.apply === true;
  const limit =
    Number.isSafeInteger(options.limit) && Number(options.limit) > 0
      ? Number(options.limit)
      : null;

  const baseQuery = db
    .select({
      id: evaluation_responses.id,
      offeringId: evaluation_responses.offeringId,
      questionId: evaluation_responses.questionId,
      periodId: evaluation_responses.periodId,
      selectedOptionId: evaluation_responses.selectedOptionId,
      textAnswer: evaluation_responses.textAnswer,
    })
    .from(evaluation_responses)
    .where(and(
      isNull(evaluation_responses.questionId),
      isNull(evaluation_responses.periodId),
      isNull(evaluation_responses.selectedOptionId),
    ))
    .orderBy(asc(evaluation_responses.id));

  const rows = limit !== null ? await baseQuery.limit(limit) : await baseQuery;

  const report: LegacyEvaluationBackfillReport = {
    apply,
    scanned: rows.length,
    wouldUpdate: 0,
    updated: 0,
    skipped: 0,
    unresolved: 0,
    reasons: {},
    byUniversity: {},
  };

  type OfferingInfo = { termId: number; universityId: number | null };
  const offeringCache = new Map<number, OfferingInfo | null>();
  const termUniCache = new Map<number, number | null>();
  const periodCache = new Map<string, number | null>();

  const loadOffering = async (offeringId: number): Promise<OfferingInfo | null> => {
    if (offeringCache.has(offeringId)) return offeringCache.get(offeringId) ?? null;
    const [off] = await db
      .select({
        termId: course_offerings.termId,
        universityId: course_offerings.universityId,
      })
      .from(course_offerings)
      .where(eq(course_offerings.id, offeringId))
      .limit(1);
    const info = off ?? null;
    offeringCache.set(offeringId, info);
    return info;
  };

  const loadTermUniversity = async (termId: number): Promise<number | null> => {
    if (termUniCache.has(termId)) return termUniCache.get(termId) ?? null;
    const [term] = await db
      .select({ universityId: academic_terms.universityId })
      .from(academic_terms)
      .where(eq(academic_terms.id, termId))
      .limit(1);
    const uni = term?.universityId ?? null;
    termUniCache.set(termId, uni);
    return uni;
  };

  const resolvePeriod = async (termId: number, universityId: number): Promise<number | null> => {
    const cacheKey = `${termId}:${universityId}`;
    if (periodCache.has(cacheKey)) return periodCache.get(cacheKey) ?? null;

    const periods = await db
      .select({
        id: evaluation_periods.id,
        termId: evaluation_periods.termId,
        universityId: evaluation_periods.universityId,
        isActive: evaluation_periods.isActive,
        endDate: evaluation_periods.endDate,
      })
      .from(evaluation_periods)
      .where(and(
        or(eq(evaluation_periods.termId, termId), isNull(evaluation_periods.termId)),
        or(eq(evaluation_periods.universityId, universityId), isNull(evaluation_periods.universityId)),
      ));

    const score = (p: typeof periods[number]): number =>
      (p.universityId === universityId ? 4 : 0) +
      (p.termId === termId ? 2 : 0) +
      (p.isActive === 1 ? 1 : 0);

    periods.sort((a, b) => {
      const byScore = score(b) - score(a);
      if (byScore !== 0) return byScore;
      const aEnd = a.endDate ? new Date(a.endDate).getTime() : 0;
      const bEnd = b.endDate ? new Date(b.endDate).getTime() : 0;
      if (bEnd !== aEnd) return bEnd - aEnd;
      return b.id - a.id;
    });

    const periodId = periods[0]?.id ?? null;
    periodCache.set(cacheKey, periodId);
    return periodId;
  };

  type ValidRow = {
    id: number;
    parsed: LegacyEvaluationParsed;
    periodId: number;
    universityId: number;
  };
  const validRows: ValidRow[] = [];

  for (const row of rows) {
    if (!isLegacyEvaluationResponseRow(row)) {
      report.skipped++;
      bumpReason(report.reasons, 'NOT_LEGACY');
      continue;
    }
    const parsed = parseLegacyEvaluationTextAnswer(row.textAnswer);
    if (!parsed) {
      report.skipped++;
      bumpReason(report.reasons, 'UNPARSEABLE');
      continue;
    }
    if (row.offeringId == null) {
      report.unresolved++;
      bumpReason(report.reasons, 'NO_OFFERING');
      continue;
    }
    const offering = await loadOffering(row.offeringId);
    if (!offering) {
      report.unresolved++;
      bumpReason(report.reasons, 'OFFERING_NOT_FOUND');
      continue;
    }
    const termUniversityId = await loadTermUniversity(offering.termId);
    const universityId = offering.universityId ?? termUniversityId ?? null;
    if (universityId == null) {
      report.unresolved++;
      bumpReason(report.reasons, 'NO_UNIVERSITY');
      continue;
    }
    const periodId = await resolvePeriod(offering.termId, universityId);
    if (periodId == null) {
      report.unresolved++;
      bumpReason(report.reasons, 'NO_PERIOD');
      continue;
    }
    validRows.push({ id: row.id, parsed, periodId, universityId });
    bumpReason(report.byUniversity, String(universityId));
  }

  report.wouldUpdate = validRows.length;
  if (!apply || validRows.length === 0) return report;

  const groups = new Map<number, ValidRow[]>();
  for (const row of validRows) {
    const group = groups.get(row.universityId) ?? [];
    group.push(row);
    groups.set(row.universityId, group);
  }

  for (const [universityId, group] of groups) {
    try {
      const result = await db.transaction(async (tx) => {
        const catalog = await ensureEvaluationCatalog(tx, universityId);
        let updated = 0;
        let missingCatalog = 0;
        let raced = 0;

        for (const item of group) {
          let questionId: number | null = null;
          let selectedOptionId: number | null = null;
          let textAnswer: string | null = null;

          if (item.parsed.kind === 'SCORE') {
            const def = evaluationDimensionByKey(item.parsed.key);
            const q = catalog.questions.get(scoreKey(def.targetType, def.axisLabel));
            const optionId = q?.optionsByScore.get(item.parsed.score) ?? null;
            if (!q || optionId == null) {
              missingCatalog++;
              continue;
            }
            questionId = q.questionId;
            selectedOptionId = optionId;
            textAnswer = null;
          } else {
            if (!catalog.commentQuestionId) {
              missingCatalog++;
              continue;
            }
            questionId = catalog.commentQuestionId;
            textAnswer = item.parsed.comment;
          }

          // گارد سه‌گانه: فقط ردیف قدیمیِ دست‌نخورده به‌روزرسانی می‌شود.
          const changed = await tx
            .update(evaluation_responses)
            .set({
              periodId: item.periodId,
              questionId,
              selectedOptionId,
              textAnswer,
              universityId,
            })
            .where(and(
              eq(evaluation_responses.id, item.id),
              isNull(evaluation_responses.questionId),
              isNull(evaluation_responses.periodId),
              isNull(evaluation_responses.selectedOptionId),
            ))
            .returning({ id: evaluation_responses.id });

          if (changed.length) updated++;
          else raced++;
        }

        return { updated, missingCatalog, raced };
      });

      report.updated += result.updated;
      report.wouldUpdate -= result.missingCatalog + result.raced;
      report.unresolved += result.missingCatalog;
      report.skipped += result.raced;
      if (result.missingCatalog) bumpReason(report.reasons, 'CATALOG_MISSING', result.missingCatalog);
      if (result.raced) bumpReason(report.reasons, 'CONCURRENTLY_CHANGED', result.raced);
    } catch (err) {
      // تراکنش برگشت خورد؛ هیچ‌یک از ردیف‌های این دانشگاه تغییر نکرد.
      report.wouldUpdate -= group.length;
      report.unresolved += group.length;
      bumpReason(report.reasons, 'TX_FAILED', group.length);
      log.error('legacy_evaluation_backfill_tx_failed', {
        universityId,
        rows: group.length,
        error: String((err as Error)?.message ?? err).slice(0, 300),
      });
    }
  }

  return report;
}
