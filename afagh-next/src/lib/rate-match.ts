/**
 * تطبیق نرخ حق‌التدریس — منطق خالص و بدون وابستگی دیتابیس.
 *
 * سیاست مالی (تأیید مدیر):
 *   · مبلغ حق‌التدریس بر مبنای «ساعت واقعی تدریس × نرخ ساعتی» است؛
 *   · نرخ هر ترم مستقل تعریف می‌شود و فقط بر اساس «رتبه + پایه» است (بدون بُعد مدرک)؛
 *   · نرخ ساعتی ثابتِ رتبه‌ای نیست: استادیار پایهٔ ۲ ≠ استادیار پایهٔ ۱؛
 *   · جدول سالانهٔ teaching_rates فقط پیش‌فرض است و نرخ ساعتی آن = baseRatePerUnit ÷ ۱۶
 *     (طبق مهاجرت ۰۰۹۳: ۲۵٬۰۰۰٬۰۰۰/واحد = ۱٬۵۶۲٬۵۰۰/ساعت ⇒ ۱ واحد معادل = ۱۶ ساعت).
 *
 * اولویت انتخاب نرخ:
 *   ۱) سطر staffId-دار جدول ترم                 → TERM_STAFF
 *   ۲) سطر رتبه+پایهٔ دقیق جدول ترم             → TERM_RANK
 *   ۲ب) سطر رتبهٔ جدول ترم بدون پایه (fallback) → TERM_RANK
 *   ۳) اسنپ‌شات قرارداد ترم (legacy)            → SNAPSHOT
 *   ۴) پیش‌فرض سالانه (رتبه+پایه)               → YEARLY
 *   ۵) override صریح «نرخ ۱/N حکم»             → FRACTION (در موتور، آخر از همه)
 */

/** هر ۱ واحد معادل تدریس = ۱۶ ساعت (مبنای مهاجرت ۰۰۹۳) */
export const UNIT_TO_HOURS = 16;

/**
 * نرمال‌سازی کلید رتبه برای تطبیق مقاوم به تفاوت نگارش
 * («استاديار» با ی عربی ≡ «استادیار» با ی فارسی).
 */
export function normalizeRateKey(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff-]/g, '')
    .toLowerCase()
    .replace(/[()[\].,\-_/\\]/g, '')
    .replace(/\s+/g, '')
    .trim();
}

/** حداقل شکل یک سطر جدول نرخ ساعتی ترم (`teaching_term_rates`) */
export type TermRateLike = {
  id: number;
  staffId: number | null;
  academicRank: string | null;
  academicBase: string | null;
  hourlyRate: unknown;
};

/** حداقل شکل یک سطر جدول نرخ سالانه (`teaching_rates`) — نرخ «هر واحد معادل» */
export type YearlyRateLike = {
  id: number;
  academicRank: string | null;
  academicBase: string | null;
  baseRatePerUnit: unknown;
  effectiveYear: number | null;
};

export type RateMatchContext = {
  staffId: number | null;
  /** مرتبهٔ استاد (پس از اعمال اسنپ‌شاتِ قرارداد) */
  rank: string | null;
  /** پایهٔ استاد (پایهٔ ۱ …) */
  base: string | null;
  /** سال مالی جاری — نرخ سالانهٔ با سال مؤثر بزرگ‌تر معتبر نیست */
  fiscalYear: number;
};

export type HourlyRateSource = 'TERM_STAFF' | 'TERM_RANK' | 'SNAPSHOT' | 'YEARLY' | 'FRACTION';

export type HourlyRateResult = {
  hourlyRate: number;
  source: HourlyRateSource;
};

const baseOk = (rowBase: string | null, staffBase: string | null) =>
  rowBase == null || (staffBase != null && rowBase === staffBase);

const rankOk = (rowRank: string | null, staffRank: string | null) =>
  normalizeRateKey(rowRank) === normalizeRateKey(staffRank) && normalizeRateKey(staffRank) !== '';

/** نرخ ساعتی به‌ازای هر واحد معادل از جدول سالانه (مصوب ۰۰۹۳) */
export function yearlyUnitRateToHourly(unitRate: number): number {
  return Math.round(unitRate / UNIT_TO_HOURS);
}

/**
 * انتخاب نرخ ساعتی حق‌التدریس یک استاد در یک ترم.
 * بُعد «مدرک» عمداً در تطبیق نیست (سیاست: فقط رتبه + پایه).
 */
export function pickTeachingHourlyRate(
  termRows: readonly TermRateLike[],
  yearlyRows: readonly YearlyRateLike[],
  ctx: RateMatchContext,
): HourlyRateResult | null {
  // ۱) override اختصاصی همان استاد در همین ترم
  const staffRows = termRows
    .filter(r => r.staffId != null && ctx.staffId != null && r.staffId === ctx.staffId && baseOk(r.academicBase, ctx.base))
    .sort((a, b) => {
      const aSpec = (a.academicRank != null ? 1 : 0) + (a.academicBase != null ? 1 : 0);
      const bSpec = (b.academicRank != null ? 1 : 0) + (b.academicBase != null ? 1 : 0);
      return bSpec - aSpec || a.id - b.id;
    });
  if (staffRows[0]) {
    return { hourlyRate: Number(staffRows[0].hourlyRate ?? 0), source: 'TERM_STAFF' };
  }

  // ۲) نرخ رتبه+پایهٔ همین ترم (سطر staffId = NULL) — نرخ ثابتِ رتبه‌ای نیست:
  //    استادیار پایهٔ ۲ ≠ استادیار پایهٔ ۱ ⇒ سطرِ «رتبه+پایه» دقیق برنده است.
  const rankRows = termRows.filter(r => r.staffId == null && rankOk(r.academicRank, ctx.rank));
  const exactBase = rankRows
    .filter(r => r.academicBase != null && r.academicBase === ctx.base)
    .sort((a, b) => a.id - b.id);
  if (exactBase[0]) {
    return { hourlyRate: Number(exactBase[0].hourlyRate ?? 0), source: 'TERM_RANK' };
  }
  // fallback رتبه در جدول ترمی: سطر بدون پایه (اگر ادمین فقط رتبه را ثبت کرده باشد)
  const genericRank = rankRows
    .filter(r => r.academicBase == null)
    .sort((a, b) => a.id - b.id);
  if (genericRank[0]) {
    return { hourlyRate: Number(genericRank[0].hourlyRate ?? 0), source: 'TERM_RANK' };
  }

  // ۳) پیش‌فرض سالانه — فقط رتبه+پایه (بدون بُعد مدرک)
  const eligible = yearlyRows.filter(r => Number(r.effectiveYear ?? 0) <= ctx.fiscalYear);
  const yearly = eligible
    .filter(r => rankOk(r.academicRank, ctx.rank) && baseOk(r.academicBase, ctx.base))
    .sort((a, b) => {
      const aBase = a.academicBase != null ? 1 : 0;
      const bBase = b.academicBase != null ? 1 : 0;
      const aYear = Number(a.effectiveYear ?? 0);
      const bYear = Number(b.effectiveYear ?? 0);
      return bBase - aBase || bYear - aYear || a.id - b.id;
    });
  if (yearly[0]) {
    const unitRate = Number(yearly[0].baseRatePerUnit ?? 0);
    return { hourlyRate: yearlyUnitRateToHourly(unitRate), source: 'YEARLY' };
  }

  return null;
}
