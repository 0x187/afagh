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
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db';
import {
  enrollments,
  evaluation_forms,
  evaluation_questions,
  evaluation_responses,
  question_options,
} from '@/db/schema';
import { advisoryLock } from '@/lib/advisory-lock';
import type { AuditTx } from '@/lib/audit-writer';
import {
  clampEvaluationScore,
  dimensionsByTarget,
  EVALUATION_FORM_DEFS,
  EVALUATION_SCORE_MAX,
  EVALUATION_SCORE_MIN,
  formDefByTarget,
  normalizeEvaluationPayload,
  optionLabelsForScale,
  type EvaluationDimensionKey,
  type EvaluationFormTarget,
  type EvaluationPayloadLike,
} from '@/lib/evaluation-response-core';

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
