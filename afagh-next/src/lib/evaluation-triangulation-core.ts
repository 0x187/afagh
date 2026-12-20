/**
 * هستهٔ خالص موتور مثلثی‌سازی نمرهٔ ارزشیابی (G7-ب / ردیف ۹ بخش B).
 *
 * بدون وابستگی به DB/Next — فقط منطق محاسباتی. لایهٔ server مسئول خواندن داده و
 * فراخوانی این توابع است.
 */

export type EvaluationSource = 'STUDENT' | 'VICE_EDU' | 'DEP_HEAD';
/** منبع مجازی محاسباتی — فقط داخل موتور؛ در DB ذخیره نمی‌شود. */
export type VirtualSource = 'STUDENT_TOP20';
export type AnySource = EvaluationSource | VirtualSource;

export interface WeightRow {
  periodId: number | null;
  source: string;
  weight: number;
  isActive: boolean;
}

export interface ResponseRow {
  /** کلید پاسخ‌دهنده (برای تشخیص ۲۰٪ بالای کلاس). برای منابع غیر دانشجویی می‌تواند null باشد. */
  respondentKey: string | null;
  source: EvaluationSource;
  /** شناسهٔ سؤال/محور برای تجمیع سطح سؤال. */
  questionKey: string | number;
  /** امتیاز عددی پاسخ (مثلاً ۱..۵). */
  score: number;
}

export interface GradeRow {
  respondentKey: string;
  gradeValue: number | null;
}

export interface ResolvedWeight {
  source: AnySource;
  weight: number;
  /** آیا وزن از تنظیمات آمده (true) یا پیش‌فرض ۱ بوده (false). */
  isDefault: boolean;
}

export interface SourceBreakdown {
  source: AnySource;
  /** میانگین امتیاز این منبع (وزن‌نزدهٔ درون منبع). */
  score: number | null;
  /** تعداد پاسخ‌های این منبع که در محاسبه آمده. */
  responseCount: number;
  /** تعداد پاسخ‌دهندگان یکتای این منبع. */
  respondentCount: number;
  /** وزن اعمال‌شده برای این منبع. */
  weight: number;
  isDefaultWeight: boolean;
}

export interface TriangulationResult {
  /** نمرهٔ نهایی ترکیبی (میانگین وزنی). در نبود هر پاسخ عددی null است. */
  finalScore: number | null;
  /** نمرهٔ ترکیبی در سطح هر سؤال/محور. */
  byQuestion: Array<{ questionKey: string | number; score: number | null; totalWeight: number }>;
  breakdown: SourceBreakdown[];
  /** آیا تفکیک ۲۰٪ بالا اعمال شده است. */
  top20Applied: boolean;
  /** کل پاسخ‌های واردشده به محاسبه. */
  totalResponses: number;
}

const DEFAULT_WEIGHT = 1;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function round(n: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/**
 * تعیین وزن یک منبع. اولویت: وزن مخصوص دوره (periodId برابر) > وزن سراسری (periodId=null) > پیش‌فرض ۱.
 * فقط ردیف‌های isActive در نظر گرفته می‌شوند.
 */
export function resolveWeights(
  weights: WeightRow[],
  periodId: number | null,
): Map<AnySource, ResolvedWeight> {
  const active = weights.filter((w) => w.isActive && isFiniteNumber(w.weight) && w.weight >= 0);

  const pick = (source: AnySource): ResolvedWeight => {
    // اولویت با ردیف مخصوص دوره
    if (periodId != null) {
      const specific = active.find((w) => w.periodId === periodId && w.source === source);
      if (specific) return { source, weight: specific.weight, isDefault: false };
    }
    // سپس سراسری دانشگاه (periodId null)
    const global = active.find((w) => w.periodId == null && w.source === source);
    if (global) return { source, weight: global.weight, isDefault: false };
    return { source, weight: DEFAULT_WEIGHT, isDefault: true };
  };

  const map = new Map<AnySource, ResolvedWeight>();
  for (const s of ['STUDENT', 'STUDENT_TOP20', 'VICE_EDU', 'DEP_HEAD'] as AnySource[]) {
    map.set(s, pick(s));
  }
  return map;
}

/**
 * تشخیص کلید پاسخ‌دهندگانِ ۲۰٪ بالای کلاس بر اساس نمرهٔ نهایی (gradeValue).
 * - فقط ردیف‌هایی که gradeValue عددی غیر null دارند لحاظ می‌شوند.
 * - اگر هیچ نمرهٔ ثبت‌شده‌ای نباشد → مجموعهٔ خالی برمی‌گردد (یعنی تفکیک ۲۰٪ اعمال نمی‌شود).
 * - تعداد انتخابی = ceil(تعداد دارای نمره * 0.2).
 * - مرتب‌سازی نزولی بر اساس gradeValue؛ در تساوی gradeValue، به ترتیب respondentKey (برای قطعیت).
 */
export function splitTop20(grades: GradeRow[]): { topKeys: Set<string>; eligibleCount: number; topCount: number } {
  const eligible = grades.filter((g) => g.respondentKey && isFiniteNumber(g.gradeValue));
  if (eligible.length === 0) {
    return { topKeys: new Set(), eligibleCount: 0, topCount: 0 };
  }

  const sorted = [...eligible].sort((a, b) => {
    const gd = (b.gradeValue as number) - (a.gradeValue as number);
    if (gd !== 0) return gd;
    return a.respondentKey.localeCompare(b.respondentKey);
  });

  const topCount = Math.ceil(sorted.length * 0.2);
  const topKeys = new Set(sorted.slice(0, topCount).map((g) => g.respondentKey));
  return { topKeys, eligibleCount: sorted.length, topCount: topKeys.size };
}

export interface ComputeInput {
  responses: ResponseRow[];
  grades: GradeRow[];
  weights: WeightRow[];
  /** دورهٔ مرجع برای انتخاب وزن دوره‌ای. */
  periodId: number | null;
}

function normalizeScore(score: number): number | null {
  return isFiniteNumber(score) ? score : null;
}

/**
 * محاسبهٔ نمرهٔ ترکیبی مثلثی‌سازی.
 *
 * قوانین:
 * - پاسخ‌های STUDENT که respondentKey آن‌ها در ۲۰٪ بالاست → منبع مجازی STUDENT_TOP20.
 * - اگر هیچ نمرهٔ ثبت‌شده‌ای وجود نداشته باشد → همهٔ دانشجویان STUDENT می‌مانند.
 * - نمرهٔ نهایی = میانگین وزنی پاسخ‌ها: sum(weight_source * score) / sum(weight_source)
 *   ابتدا در سطح هر سؤال/محور، سپس میانگین سادهٔ نمرهٔ محور‌ها برای نمرهٔ کل.
 * - پاسخ با امتیاز نامعتبر (غیردعددی) نادیده گرفته می‌شود.
 */
export function computeTriangulatedScore(input: ComputeInput): TriangulationResult {
  const { responses, grades, weights, periodId } = input;
  const resolved = resolveWeights(weights, periodId);

  const { topKeys, eligibleCount } = splitTop20(grades);
  const top20Applied = eligibleCount > 0 && topKeys.size > 0;

  // نگاشت هر پاسخ به منبع مؤثر (با اعمال قانون ۲۰٪ بالا)
  type Scored = { effectiveSource: AnySource; questionKey: string | number; score: number; respondentKey: string | null };
  const scored: Scored[] = [];

  for (const r of responses) {
    const score = normalizeScore(r.score);
    if (score == null) continue;
    let effectiveSource: AnySource = r.source;
    if (r.source === 'STUDENT' && top20Applied && r.respondentKey && topKeys.has(r.respondentKey)) {
      effectiveSource = 'STUDENT_TOP20';
    }
    scored.push({ effectiveSource, questionKey: r.questionKey, score, respondentKey: r.respondentKey ?? null });
  }

  // تجمیع سطح سؤال/محور: برای هر سؤال، میانگین وزنی بر اساس وزن منبع هر پاسخ
  const byQuestionMap = new Map<string | number, { weightedSum: number; weightSum: number }>();
  for (const row of scored) {
    const w = resolved.get(row.effectiveSource)?.weight ?? DEFAULT_WEIGHT;
    const agg = byQuestionMap.get(row.questionKey) ?? { weightedSum: 0, weightSum: 0 };
    agg.weightedSum += w * row.score;
    agg.weightSum += w;
    byQuestionMap.set(row.questionKey, agg);
  }

  const byQuestion: Array<{ questionKey: string | number; score: number | null; totalWeight: number }> = [];
  for (const [questionKey, agg] of byQuestionMap.entries()) {
    byQuestion.push({
      questionKey,
      score: agg.weightSum > 0 ? round(agg.weightedSum / agg.weightSum) : null,
      totalWeight: round(agg.weightSum),
    });
  }

  // نمرهٔ کل = میانگین نمرهٔ محور‌ها (هم‌تراز با تجمیع سطح سؤال)
  const questionScores = byQuestion.map((q) => q.score).filter((s): s is number => s != null);
  const finalScore = questionScores.length > 0
    ? round(questionScores.reduce((a, b) => a + b, 0) / questionScores.length)
    : null;

  // breakdown به ازای هر منبعی که واقعاً پاسخ داشته
  const sourceOrder: AnySource[] = ['STUDENT', 'STUDENT_TOP20', 'VICE_EDU', 'DEP_HEAD'];
  const breakdown: SourceBreakdown[] = [];
  for (const source of sourceOrder) {
    const rows = scored.filter((r) => r.effectiveSource === source);
    if (rows.length === 0) continue;
    const respondentKeys = new Set(rows.map((r) => r.respondentKey).filter((k): k is string => !!k));
    const avg = rows.reduce((a, r) => a + r.score, 0) / rows.length;
    const wr = resolved.get(source) ?? { source, weight: DEFAULT_WEIGHT, isDefault: true };
    breakdown.push({
      source,
      score: round(avg),
      responseCount: rows.length,
      respondentCount: respondentKeys.size || rows.length,
      weight: wr.weight,
      isDefaultWeight: wr.isDefault,
    });
  }

  return {
    finalScore,
    byQuestion,
    breakdown,
    top20Applied,
    totalResponses: scored.length,
  };
}

/**
 * میانگین وزنی ساده روی لیستی از (score, weight) — خروجی null اگر چیزی نباشد.
 * برای استفاده‌های مستقیم/تست.
 */
export function computeWeightedScore(items: Array<{ score: number; weight: number }>): number | null {
  let ws = 0;
  let w = 0;
  for (const it of items) {
    if (!isFiniteNumber(it.score) || !isFiniteNumber(it.weight)) continue;
    if (it.weight < 0) continue;
    ws += it.score * it.weight;
    w += it.weight;
  }
  if (w === 0) return null;
  return round(ws / w);
}
