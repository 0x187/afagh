/**
 * هستهٔ خالص نگاشت ارزشیابی دانشجو به ساختار استاندارد بانک سؤال
 * (بدون DB / Next) — تا پاسخ‌های دانشجو در ستون‌های ساختاریافته‌ای که
 * BI و پنل استاد می‌خوانند (`periodId/questionId/selectedOptionId`) ثبت شوند.
 */

export type EvaluationDimensionKey =
  | 'profMastery'
  | 'profTeachingSkill'
  | 'profDiscipline'
  | 'profRespect'
  | 'roomProjector'
  | 'roomAirCondition'
  | 'roomLighting'
  | 'roomCleanliness';

export type EvaluationFormTarget = 'PROFESSOR' | 'CLASSROOM';

export interface EvaluationDimensionDef {
  key: EvaluationDimensionKey;
  targetType: EvaluationFormTarget;
  axisLabel: string;
  questionText: string;
  weight: number;
  orderIndex: number;
}

export interface EvaluationFormDef {
  targetType: EvaluationFormTarget;
  title: string;
  questions: EvaluationDimensionDef[];
  textQuestion?: { axisLabel: string; questionText: string; orderIndex: number };
}

export const EVALUATION_DIMENSIONS: readonly EvaluationDimensionDef[] = [
  { key: 'profMastery', targetType: 'PROFESSOR', axisLabel: 'profMastery', questionText: 'تسلط علمی و تسلط بر محتوای درس', weight: 1.2, orderIndex: 1 },
  { key: 'profTeachingSkill', targetType: 'PROFESSOR', axisLabel: 'profTeachingSkill', questionText: 'مهارت تدریس و انتقال مطالب', weight: 1.2, orderIndex: 2 },
  { key: 'profDiscipline', targetType: 'PROFESSOR', axisLabel: 'profDiscipline', questionText: 'نظم و پایبندی به برنامهٔ کلاس', weight: 1.0, orderIndex: 3 },
  { key: 'profRespect', targetType: 'PROFESSOR', axisLabel: 'profRespect', questionText: 'احترام و رفتار مناسب با دانشجویان', weight: 1.0, orderIndex: 4 },
  { key: 'roomProjector', targetType: 'CLASSROOM', axisLabel: 'roomProjector', questionText: 'کیفیت ویدئوپروژکتور و تجهیزات سمعی‌بصری', weight: 1.0, orderIndex: 1 },
  { key: 'roomAirCondition', targetType: 'CLASSROOM', axisLabel: 'roomAirCondition', questionText: 'وضعیت تهویه و سیستم سرمایش/گرمایش', weight: 1.0, orderIndex: 2 },
  { key: 'roomLighting', targetType: 'CLASSROOM', axisLabel: 'roomLighting', questionText: 'کیفیت روشنایی و دید کلاس', weight: 1.0, orderIndex: 3 },
  { key: 'roomCleanliness', targetType: 'CLASSROOM', axisLabel: 'roomCleanliness', questionText: 'نظافت و وضعیت صندلی‌ها و کلاس', weight: 1.0, orderIndex: 4 },
];

export const EVALUATION_FORM_DEFS: readonly EvaluationFormDef[] = [
  {
    targetType: 'PROFESSOR',
    title: 'ارزشیابی استاد',
    questions: EVALUATION_DIMENSIONS.filter(d => d.targetType === 'PROFESSOR'),
    textQuestion: { axisLabel: 'comment', questionText: 'نظر آزاد دربارهٔ استاد و کلاس', orderIndex: 99 },
  },
  {
    targetType: 'CLASSROOM',
    title: 'ارزشیابی امکانات کلاس',
    questions: EVALUATION_DIMENSIONS.filter(d => d.targetType === 'CLASSROOM'),
  },
];

/** برچسب گزینه‌های ۱ تا ۵ (نمرهٔ گزینه = scoreValue) */
export const EVALUATION_OPTION_LABELS: Record<number, string> = {
  1: 'خیلی کم',
  2: 'کم',
  3: 'متوسط',
  4: 'زیاد',
  5: 'خیلی زیاد',
};

export const EVALUATION_SCORE_MIN = 1;
export const EVALUATION_SCORE_MAX = 5;

export function clampEvaluationScore(n: unknown): number {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 3;
  return Math.min(EVALUATION_SCORE_MAX, Math.max(EVALUATION_SCORE_MIN, v));
}

export function optionLabelsForScale(): { label: string; scoreValue: number }[] {
  const out: { label: string; scoreValue: number }[] = [];
  for (let s = EVALUATION_SCORE_MIN; s <= EVALUATION_SCORE_MAX; s++) {
    out.push({ label: EVALUATION_OPTION_LABELS[s], scoreValue: s });
  }
  return out;
}

export type EvaluationPayloadLike = Record<string, unknown> & { comment?: string };

export function normalizeEvaluationPayload(payload: EvaluationPayloadLike): {
  scores: Record<EvaluationDimensionKey, number>;
  comment: string;
} {
  const scores = {} as Record<EvaluationDimensionKey, number>;
  for (const d of EVALUATION_DIMENSIONS) {
    scores[d.key] = clampEvaluationScore(payload?.[d.key]);
  }
  const comment = String(payload?.comment ?? '').trim().slice(0, 2000);
  return { scores, comment };
}

export function dimensionsByTarget(target: EvaluationFormTarget): EvaluationDimensionDef[] {
  return EVALUATION_DIMENSIONS.filter(d => d.targetType === target);
}

export function formDefByTarget(target: EvaluationFormTarget): EvaluationFormDef {
  const def = EVALUATION_FORM_DEFS.find(f => f.targetType === target);
  if (!def) throw new Error(`Unknown evaluation form target: ${target}`);
  return def;
}

/** اعتبارسنجی سبک payload؛ فقط اعداد ۱..۵ (ورودی خارج از بازه با clamp اصلاح می‌شود) */
export function isEvaluationPayloadObject(payload: unknown): payload is EvaluationPayloadLike {
  return !!payload && typeof payload === 'object' && !Array.isArray(payload);
}
