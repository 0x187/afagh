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

// ── بازسازی ردیف‌های قدیمی ارزشیابی (`textAnswer` بدون ستون‌های ساختاریافته) ──
//
// پیش از G1/N-3، پاسخ‌ها فقط به شکل `profMastery=4` یا `comment=متن` در
// `textAnswer` ذخیره می‌شدند. این توابع خالص فقط همان قالب دقیق را می‌پذیرند
// و هیچ ورودی ناشناخته یا آزادی را حدس نمی‌زنند.

export type LegacyEvaluationParsed =
  | { kind: 'SCORE'; key: EvaluationDimensionKey; score: number }
  | { kind: 'COMMENT'; comment: string };

const DIMENSION_KEY_SET: ReadonlySet<string> = new Set(
  EVALUATION_DIMENSIONS.map((d) => d.key),
);

export function isEvaluationDimensionKey(value: unknown): value is EvaluationDimensionKey {
  return typeof value === 'string' && DIMENSION_KEY_SET.has(value);
}

export function evaluationDimensionByKey(key: EvaluationDimensionKey): EvaluationDimensionDef {
  const def = EVALUATION_DIMENSIONS.find((d) => d.key === key);
  if (!def) throw new Error(`Unknown evaluation dimension: ${key}`);
  return def;
}

/**
 * تحلیل `textAnswer` ردیف قدیمی:
 *   • `key=value` برای یکی از ۸ بُعد → امتیاز نرمال‌شده (clamp 1..5)
 *   • `comment=...` → متن نظر خام (بدون پیشوند)
 *   • هر چیز دیگر → null (باید دست‌نخورده بماند و در گزارش «نامشخص» شمرده شود)
 */
export function parseLegacyEvaluationTextAnswer(raw: unknown): LegacyEvaluationParsed | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  const eqIndex = text.indexOf('=');
  if (eqIndex <= 0) return null;
  const key = text.slice(0, eqIndex).trim();
  const value = text.slice(eqIndex + 1);

  if (key === 'comment') {
    const comment = value.trim().slice(0, 2000);
    return comment ? { kind: 'COMMENT', comment } : null;
  }
  if (!isEvaluationDimensionKey(key)) return null;

  const rawScore = value.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(rawScore)) return null;
  const n = Number(rawScore);
  if (!Number.isFinite(n)) return null;
  return { kind: 'SCORE', key, score: clampEvaluationScore(n) };
}

/**
 * ردیف قدیمی کاندید بازسازی است اگر هیچ‌یک از پیوندهای ساختاریافته را نداشته باشد.
 * ردیف‌های ساختاریافتهٔ فعلی `questionId` (و `periodId`) دارند و هرگز لمس نمی‌شوند.
 */
export function isLegacyEvaluationResponseRow(row: {
  questionId?: number | null;
  periodId?: number | null;
  selectedOptionId?: number | null;
}): boolean {
  return row.questionId == null && row.periodId == null && row.selectedOptionId == null;
}
