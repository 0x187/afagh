/**
 * هستهٔ خالص «رتبه/مقایسهٔ معدل دانشجو» (G8-د).
 *
 * - بدون وابستگی به DB/React/Next؛ فقط محاسبهٔ عددی.
 * - هیچ نام/نمرهٔ دانشجوی دیگر را نگه نمی‌دارد و برنمی‌گرداند؛
 *   ورودیِ گروه فقط آرایه‌ای از عددهای معدل (بدون هویت) است.
 *
 * فرمول معدل وزنی (هم‌راستا با منطق مصوب پروژه در gpa-aggregation.ts):
 *   GPA = Σ(gradeValue × units) / Σ(units)
 * فقط روی ردیف‌هایی که:
 *   1) gradeStatus نهایی/مجاز باشد (FINALIZED | EXEMPT | PASSED_NO_GRADE — همان
 *      مجموعه‌ای که regulations-engine برای بارگذاری نمرات رسمی استفاده می‌کند)،
 *   2) gradeValue عددی معتبر باشد،
 *   3) units عددی مثبت باشد،
 *   4) درس اثرگذار بر معدل باشد (affectsGpa !== 0 و gradingType !== 'DESCRIPTIVE').
 */

export const FINAL_GRADE_STATUSES = ['FINALIZED', 'EXEMPT', 'PASSED_NO_GRADE'] as const;
export type FinalGradeStatus = (typeof FINAL_GRADE_STATUSES)[number];

const FINAL_GRADE_STATUS_SET: ReadonlySet<string> = new Set(FINAL_GRADE_STATUSES);

export type GradeRow = {
  gradeValue: number | string | null | undefined;
  units: number | string | null | undefined;
  gradeStatus: string | null | undefined;
  /** 0 = بی‌اثر در معدل (درس مهارتی/توصیفیِ بدون اثر). پیش‌فرض: اثرگذار. */
  affectsGpa?: number | null;
  /** DESCRIPTIVE = توصیفی؛ در معدل عددی وزنی لحاظ نمی‌شود. */
  gradingType?: string | null;
};

export type WeightedGpaResult = {
  /** معدل وزنی گرد شده به ۲ رقم اعشار؛ در نبود نمرهٔ معتبر null. */
  gpa: number | null;
  /** جمع واحدهایِ واقعاً شمارش‌شده در معدل. */
  gradedUnits: number;
  /** تعداد درس‌های شمارش‌شده. */
  countedCourses: number;
};

export function isFinalGradeStatus(status: string | null | undefined): boolean {
  if (typeof status !== 'string') return false;
  return FINAL_GRADE_STATUS_SET.has(status.trim());
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value));
  return Number.isFinite(n) ? n : null;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** آیا این ردیف در معدل وزنی عددی شمارش می‌شود؟ (منطق هم‌راستا با rowCountsTowardGpa) */
export function rowCountsTowardWeightedGpa(row: GradeRow): boolean {
  if (!isFinalGradeStatus(row.gradeStatus)) return false;
  if (row.gradingType === 'DESCRIPTIVE') return false;
  if (row.affectsGpa === 0) return false;
  const grade = toFiniteNumber(row.gradeValue);
  const units = toFiniteNumber(row.units);
  if (grade === null || units === null) return false;
  if (units <= 0) return false;
  // نمرهٔ عددی معتبر در بازهٔ ۰..۲۰
  if (grade < 0 || grade > 20) return false;
  return true;
}

/**
 * محاسبهٔ معدل وزنی بر پایهٔ واحد درس.
 * فقط ردیف‌های «نهایی/مجاز + اثرگذار + دارای نمره و واحد عددی معتبر» شمرده می‌شوند.
 */
export function computeWeightedGpa(rows: readonly GradeRow[]): WeightedGpaResult {
  let weighted = 0;
  let gradedUnits = 0;
  let countedCourses = 0;

  for (const row of rows) {
    if (!rowCountsTowardWeightedGpa(row)) continue;
    const grade = toFiniteNumber(row.gradeValue) as number;
    const units = toFiniteNumber(row.units) as number;
    weighted += grade * units;
    gradedUnits += units;
    countedCourses += 1;
  }

  if (gradedUnits <= 0) {
    return { gpa: null, gradedUnits: 0, countedCourses: 0 };
  }
  return { gpa: round2(weighted / gradedUnits), gradedUnits: round2(gradedUnits), countedCourses };
}

export type RankBand = 'TOP' | 'ABOVE_AVERAGE' | 'NEAR_AVERAGE' | 'BELOW_AVERAGE' | 'UNKNOWN';

export type RankResult = {
  /** معدل خود دانشجو (یا null اگر نمرهٔ نهایی ندارد). */
  gpa: number | null;
  /** رتبهٔ رقابتی (۱ = بالاترین معدل). تساوی => رتبهٔ مشترک. null اگر معدل خود null باشد. */
  rank: number | null;
  /** تعداد کل دانشجوهای گروه که معدل معتبر دارند (شامل خود، در صورت داشتن معدل). */
  total: number;
  /** درصدک ۰..۱۰۰ (نسبت کسانی که معدلشان <= معدل شما نیست؛ بالاتر بهتر). null اگر قابل محاسبه نباشد. */
  percentile: number | null;
  /** برچسب بازهٔ مقایسه‌ای (برای نمایش). */
  band: RankBand;
  /** میانگین معدل گروه (میانگینِ معدل‌های معتبر دانشجویان گروه). */
  averageGpa: number | null;
  /** اختلاف معدل خود با میانگین گروه (خود - میانگین). */
  deltaFromAverage: number | null;
};

function normalizeGpaList(values: readonly (number | null | undefined)[]): number[] {
  const out: number[] = [];
  for (const v of values) {
    const n = toFiniteNumber(v);
    if (n === null) continue;
    if (n < 0 || n > 20) continue;
    out.push(round2(n));
  }
  return out;
}

/**
 * محاسبهٔ رتبه/درصدک/مقایسه بدون افشای هویت دیگران.
 *
 * @param myGpa معدل خود دانشجو (null = نمرهٔ نهایی ندارد)
 * @param groupGpas معدل‌های دانشجویان گروه (فقط عدد؛ بدون نام/شناسه). می‌تواند شامل معدل خود هم باشد.
 */
export function computeRank(myGpa: number | null | undefined, groupGpas: readonly (number | null | undefined)[]): RankResult {
  const gpas = normalizeGpaList(groupGpas);
  const total = gpas.length;
  const averageGpa = total > 0 ? round2(gpas.reduce((a, b) => a + b, 0) / total) : null;
  const my = toFiniteNumber(myGpa);
  const myValid = my !== null && my >= 0 && my <= 20 ? round2(my) : null;

  if (myValid === null) {
    return { gpa: null, rank: null, total, percentile: null, band: 'UNKNOWN', averageGpa, deltaFromAverage: null };
  }

  // رتبهٔ رقابتی (competition ranking): تعداد کسانی که اکیداً بالاترند + 1.
  // تساوی => همان رتبه (رتبهٔ مشترک).
  let higher = 0;
  let lower = 0;
  let equal = 0;
  for (const g of gpas) {
    if (g > myValid) higher++;
    else if (g < myValid) lower++;
    else equal++;
  }
  const rank = higher + 1;

  // درصدک: نسبت کسانی که پایین‌ترند در بین «سایرین». اگر تنها نفر باشی 100.
  let percentile: number;
  if (total <= 1) {
    percentile = 100;
  } else {
    percentile = round2((lower / (total - 1)) * 100);
  }

  const deltaFromAverage = averageGpa === null ? null : round2(myValid - averageGpa);
  const band = bandFor(myValid, averageGpa, percentile);

  // equal شامل خود هم می‌شود اگر خود در لیست بوده؛ برای خروجی مهم نیست.
  void equal;
  return { gpa: myValid, rank, total, percentile, band, averageGpa, deltaFromAverage };
}

function bandFor(gpa: number, averageGpa: number | null, percentile: number): RankBand {
  if (averageGpa === null) return 'UNKNOWN';
  if (percentile >= 75 || gpa >= averageGpa + 1) return 'TOP';
  if (gpa > averageGpa + 0.1) return 'ABOVE_AVERAGE';
  if (gpa < averageGpa - 0.1) return 'BELOW_AVERAGE';
  return 'NEAR_AVERAGE';
}

export function bandLabelFa(band: RankBand): string {
  switch (band) {
    case 'TOP': return 'بالاتر از میانگین گروه';
    case 'ABOVE_AVERAGE': return 'کمی بالاتر از میانگین گروه';
    case 'NEAR_AVERAGE': return 'نزدیک به میانگین گروه';
    case 'BELOW_AVERAGE': return 'زیر میانگین گروه';
    case 'UNKNOWN': return 'نامشخص';
  }
}

export function formatGpa(gpa: number | null | undefined): string {
  if (gpa === null || gpa === undefined || !Number.isFinite(gpa)) return '—';
  return gpa.toFixed(2);
}

export function formatPercentile(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  // نمایش فارسی‌دوست بدون اعشار اضافی
  const v = Math.round(p);
  return `${v}٪`;
}
