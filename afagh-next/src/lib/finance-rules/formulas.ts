import { resolveTuitionRule, type TuitionRuleLike } from '../tuition-resolver';
import { normalizeBankType } from '../bank-roles';
import { toNum, toRial } from './numbers';

// ══════════════════════════════════════════════════════════════════════
//  فرمول تخصیص
// ══════════════════════════════════════════════════════════════════════

export interface FormulaLike {
  id: number;
  code?: string | null;
  title?: string | null;
  degreeLevelId: number | null;
  majorId: number | null;
  entryYearFrom: number | null;
  entryYearTo: number | null;
  /** بازهٔ اعتبار نیمسال (کد نیمسال مثل ۱۴۰۵۱) — تهی = همهٔ نیمسال‌ها */
  termFrom?: string | null;
  termTo?: string | null;
  fixedAmount: number | string | null;
  perUnitTheory: number | string | null;
  perUnitPractical: number | string | null;
  perUnitGeneral: number | string | null;
  priority: number | string | null;
  isActive: number | null;
}

export interface FormulaContext {
  degreeLevelId: number | null;
  majorId: number | null;
  entryYear: number | null;
  /** کد نیمسالِ ترمِ در حال محاسبه — داده شود، قواعد خارج از بازهٔ termFrom/termTo کنار می‌روند */
  termCode?: string | null;
}

/** آیا این فرمول با بافت دانشجو سازگار است؟ (فیلد تهی = بدون محدودیت) */
export function formulaMatches(f: FormulaLike, ctx: FormulaContext): boolean {
  if (!f.isActive) return false;
  if (f.degreeLevelId !== null && f.degreeLevelId !== ctx.degreeLevelId) return false;
  if (f.majorId !== null && f.majorId !== ctx.majorId) return false;

  const year = ctx.entryYear;
  if (f.entryYearFrom !== null && f.entryYearFrom !== undefined) {
    if (year === null || year === undefined || year < f.entryYearFrom) return false;
  }
  if (f.entryYearTo !== null && f.entryYearTo !== undefined) {
    if (year === null || year === undefined || year > f.entryYearTo) return false;
  }

  // بازهٔ نیمسال: فقط وقتی فراخوانده کد نیمسال داده باشد سنجیده می‌شود
  // (فراخواندهٔ بدون نیمسال = جستجوی عمومی، محدودیت نیمسال نادیده).
  if (ctx.termCode !== undefined) {
    const code = ctx.termCode === null ? NaN : Number(ctx.termCode);
    if (f.termFrom !== null && f.termFrom !== undefined && f.termFrom !== '') {
      if (!Number.isFinite(code) || code < Number(f.termFrom)) return false;
    }
    if (f.termTo !== null && f.termTo !== undefined && f.termTo !== '') {
      if (!Number.isFinite(code) || code > Number(f.termTo)) return false;
    }
  }
  return true;
}

/**
 * انتخاب فرمول تخصیص.
 *
 * از نسخهٔ یکپارچه، با همان resolver شهریه انتخاب می‌شود (سلسله‌مراتب:
 * مقطع > رشته > بازهٔ ورودی). در این مرتب‌سازی ساختاری، `priority` دیگر
 * معیار اصلی نیست — فقط گره‌شکنِ مساوی‌هاست؛ «مقطع» همیشه بر «رشته» مقدم
 * است حتی اگر رشته، priority کوچک‌تری داشته باشد. گره‌شکن نهایی id کوچک‌تر
 * است تا نتیجه مستقل از ترتیب بازگشت دیتابیس باشد.
 */
export function pickFormula<T extends FormulaLike>(
  formulas: T[],
  ctx: FormulaContext
): T | null {
  // وقتی کد نیمسال داده شده (محاسبهٔ واقعی شهریهٔ یک ترم):
  //   ۱) ابتدا فقط قواعدِ دارای بازهٔ termFrom/termTo که نیمسال در بازه‌شان
  //      می‌افتد کاندید می‌شوند — «تخصیص گروهی نیمسال-محدود» بر قاعدهٔ پایه
  //      مقدم است (معنای فرم گروهی سیستم قدیمی آفاق).
  //   ۲) اگر هیچ قاعدهٔ بازه‌داری نخواند، قواعد بدون بازه (پایه) لحاظ می‌شوند.
  //   ۳) فراخواندهٔ بدون termCode (جستجوی عمومی UI) = رفتار قبلی، بدون فیلتر نیمسال.
  let pool: T[] = formulas || [];
  if (ctx.termCode !== undefined) {
    const matched = pool.filter((f) => formulaMatches(f, ctx));
    const rangedMatched = matched.filter(
      (f) =>
        (f.termFrom !== null && f.termFrom !== undefined && f.termFrom !== '') ||
        (f.termTo !== null && f.termTo !== undefined && f.termTo !== ''),
    );
    pool = rangedMatched.length > 0 ? rangedMatched : matched;
  }

  const canonical: TuitionRuleLike[] = pool.map((f) => ({
    id: f.id,
    degreeLevelId: f.degreeLevelId,
    majorId: f.majorId,
    termType: null,
    offeringType: null,
    entryYearFrom: f.entryYearFrom,
    entryYearTo: f.entryYearTo,
    fixedAmount: f.fixedAmount,
    perUnitTheory: f.perUnitTheory,
    perUnitPractical: f.perUnitPractical,
    perUnitGeneral: f.perUnitGeneral,
    priority: toNum(f.priority ?? 100),
    isActive: f.isActive,
  }));

  const best = resolveTuitionRule(canonical, {
    degreeLevelId: ctx.degreeLevelId,
    majorId: ctx.majorId,
    entryYear: ctx.entryYear,
  });
  if (!best) return null;
  return pool.find((f) => f.id === best.id) ?? null;
}

/** سطل‌های واحد یک درس */
export interface UnitBuckets {
  theory: number;
  practical: number;
  general: number;
}

/**
 * تفکیک واحد‌های یک درس به سطل نظری/عملی/عمومی.
 *
 * درس عمومی از روی courseType تشخیص داده می‌شود و کل واحدهایش در سطل عمومی
 * می‌نشیند؛ در غیر این صورت واحد‌ها بر اساس ستون‌های نظری/عملی درس تقسیم
 * می‌شوند و باقی در سطل نظری.
 *
 * ⚠️ مقادیر legacy اغلب با املای عربی (ي/ك) و فاصلهٔ اضافه ذخیره شده‌اند؛
 * بدون هنجارسازی («عمومي» ≠ «عمومی») درس عمومی هرگز سطل عمومی نمی‌گرفت و
 * نرخ عمومی بی‌استفاده می‌ماند.
 */
export function bucketCourseUnits(course: {
  units: number | string | null;
  theoreticalUnits?: number | string | null;
  practicalUnits?: number | string | null;
  courseType?: string | null;
}): UnitBuckets {
  const units = toNum(course.units);
  const type = normalizeBankType(course.courseType);
  const isGeneral = type === 'GENERAL' || type === 'عمومی' || type === 'OMOMI';

  if (isGeneral) return { theory: 0, practical: 0, general: units };

  const practical = Math.min(units, Math.max(0, toNum(course.practicalUnits)));
  const theory = Math.min(units - practical, Math.max(0, toNum(course.theoreticalUnits)));
  const leftover = Math.max(0, units - practical - theory);
  return { theory: theory + leftover, practical, general: 0 };
}

/** جمع سطل‌های واحد چند درس */
export function totalBuckets(courses: UnitBuckets[]): UnitBuckets {
  return (courses || []).reduce(
    (acc, c) => ({
      theory: acc.theory + toNum(c.theory),
      practical: acc.practical + toNum(c.practical),
      general: acc.general + toNum(c.general)
    }),
    { theory: 0, practical: 0, general: 0 }
  );
}

/**
 * تخصیص یک مبلغ کل به چند سطر، به تناسب «وزن» هر سطر.
 *
 * کاربرد: ریز شهریهٔ متغیر دروس. مبلغِ رسمی سند، جمعِ ردیف‌های دفتر کل
 * (`TUITION_VARIABLE`) است؛ ریز محاسباتی باید *دقیقاً* با آن یکی شود.
 * بنابراین سهم هر درس = وزن آن × (جمع دفتر کل ÷ جمع وزن‌ها) و باقی‌ماندهٔ
 * گردکردن به روشِ «باقی‌ماندهٔ بزرگ‌تر» به سطر‌ها اضافه می‌شود تا هیچ ریالی
 * نه گم شود و نه اضافه بیاید.
 *
 * وزن‌های صفر (تعرفهٔ ثبت‌نشده) → تقسیم مساوی؛ تا ریز به‌جای جدولِ صفر،
 * تصویری صادقانه از مبلغ کل باشد.
 */
export function allocateWeightedShares(weights: number[], target: number): number[] {
  const n = (weights || []).length;
  if (n === 0) return [];
  const total = Math.max(0, Math.round(toNum(target)));
  const clean = weights.map((w) => {
    const v = toNum(w);
    return Number.isFinite(v) && v > 0 ? v : 0;
  });
  if (total === 0) return clean.map(() => 0);

  const sum = clean.reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    // وزن‌ها صفرند → تقسیم مساوی (باقی‌مانده به ترتیب سطر‌ها)
    const base = Math.floor(total / n);
    const out = clean.map(() => base);
    for (let i = 0; i < total - base * n; i++) out[i] += 1;
    return out;
  }

  const raw = clean.map((w) => (w / sum) * total);
  const out = raw.map((x) => Math.floor(x));
  let remainder = total - out.reduce((a, b) => a + b, 0);
  const order = raw
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const o of order) {
    if (remainder <= 0) break;
    out[o.i] += 1;
    remainder -= 1;
  }
  // بازماندهٔ نظری (خطای ممیز شناور) — به ترتیب سطر‌ها
  for (let i = 0; remainder > 0; i = (i + 1) % n) {
    out[i] += 1;
    remainder -= 1;
  }
  return out;
}

/** شهریهٔ ناخالص از یک فرمول تخصیص */
export function tuitionFromFormula(
  f: Pick<FormulaLike, 'fixedAmount' | 'perUnitTheory' | 'perUnitPractical' | 'perUnitGeneral'>,
  buckets: UnitBuckets
): { fixed: number; variable: number; total: number } {
  const fixed = toRial(toNum(f.fixedAmount));
  const variable = toRial(
    toNum(buckets.theory) * toNum(f.perUnitTheory) +
      toNum(buckets.practical) * toNum(f.perUnitPractical) +
      toNum(buckets.general) * toNum(f.perUnitGeneral)
  );
  return { fixed, variable, total: fixed + variable };
}
