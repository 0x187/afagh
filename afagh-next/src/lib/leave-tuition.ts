import { getSetting } from '@/lib/settings';

/**
 * فرمول‌بندیِ شهریهٔ «مرخصی» و «انصراف».
 *
 * قاعدهٔ کسب‌وکار (خواستهٔ کاربر):
 *   • مرخصی: معمولاً فقط **شهریهٔ ثابت** گرفته می‌شود → ضریب ۱، بدون واحد متغیر.
 *   • انصراف: برحسب **مقطع** و به تفکیک **نوع درس** تعیین می‌شود چند واحد
 *     شهریهٔ متغیر گرفته شود — چون نرخِ واحد نظری/عملی/عمومی متفاوت است
 *     (همان سطل‌بندی موتور مالی: perUnitTheory/perUnitPractical/perUnitGeneral).
 *
 * این ماژول عمداً خالص (pure) است تا هم پنل تعاریف و هم موتور مالی از یک
 * فرمول استفاده کنند و عددِ سند با تعریفِ پنل یکی بماند.
 */

export type LeaveRule = {
  /** ضریب شهریهٔ ثابت (۰ تا ۵) — ۱ یعنی ثابتِ کامل */
  fixedCoefficient: number;
  /** تعداد واحدِ شهریهٔ متغیر (۰ تا ۴۰) — مرخصی معمولاً ۰ */
  variableUnits: number;
};

/** سطل‌های نوع درس — دقیقاً همان ساختاری که موتور مالی با آن محاسبه می‌کند */
export type WithdrawalUnits = {
  /** واحدِ درس نظری */
  theory: number;
  /** واحدِ درس عملی */
  practical: number;
  /** واحدِ درس عمومی */
  general: number;
};

export type WithdrawalRule = {
  /** مقطع تحصیلی (degree_level_configs.id) — ۰ = پیش‌فرضِ همهٔ مقاطع */
  degreeLevelId: number;
  fixedCoefficient: number;
  /** واحدِ شهریهٔ متغیر به تفکیک نوع درس */
  unitsByType: WithdrawalUnits;
  note?: string | null;
};

export const DEFAULT_LEAVE_RULE: LeaveRule = { fixedCoefficient: 1, variableUnits: 0 };
export const EMPTY_UNITS: WithdrawalUnits = { theory: 0, practical: 0, general: 0 };

const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const clampUnits = (u: unknown): WithdrawalUnits => {
  const o = (u ?? {}) as Partial<WithdrawalUnits>;
  return {
    theory: Math.round(clampNum(o.theory, 0, 40, 0)),
    practical: Math.round(clampNum(o.practical, 0, 40, 0)),
    general: Math.round(clampNum(o.general, 0, 40, 0)),
  };
};

/** قاعدهٔ مرخصی را از JSON تنظیمات می‌خواند؛ هر مقدار نامعتبر → پیش‌فرضِ امن */
export function parseLeaveRule(raw: string | null | undefined): LeaveRule {
  if (!raw) return { ...DEFAULT_LEAVE_RULE };
  try {
    const o = JSON.parse(raw) as Partial<LeaveRule> | null;
    if (!o || typeof o !== 'object') return { ...DEFAULT_LEAVE_RULE };
    return {
      fixedCoefficient: clampNum(o.fixedCoefficient, 0, 5, DEFAULT_LEAVE_RULE.fixedCoefficient),
      variableUnits: Math.round(clampNum(o.variableUnits, 0, 40, DEFAULT_LEAVE_RULE.variableUnits)),
    };
  } catch {
    return { ...DEFAULT_LEAVE_RULE };
  }
}

/**
 * قواعد انصراف را از JSON تنظیمات می‌خواند (ردیف‌های نامعتبر حذف می‌شوند).
 *
 * سازگاری با فرمت قبلی: اگر ردیف به‌جای `unitsByType` فقط `variableUnits`
 * (عدد واحد) داشت، همان به‌عنوان واحدِ **نظری** تفسیر می‌شود — چون رایج‌ترین
 * حالت انصراف، درس‌های نظری است و قاعدهٔ قدیمی نوع درس را نمی‌شناخت.
 */
export function parseWithdrawalRules(raw: string | null | undefined): WithdrawalRule[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const seen = new Set<number>();
    const out: WithdrawalRule[] = [];
    for (const row of arr) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Partial<WithdrawalRule> & { variableUnits?: number };
      const degreeLevelId = Math.trunc(Number(r.degreeLevelId));
      if (!Number.isInteger(degreeLevelId) || degreeLevelId < 0) continue;
      if (seen.has(degreeLevelId)) continue;
      seen.add(degreeLevelId);
      out.push({
        degreeLevelId,
        fixedCoefficient: clampNum(r.fixedCoefficient, 0, 5, 0),
        unitsByType:
          r.unitsByType && typeof r.unitsByType === 'object'
            ? clampUnits(r.unitsByType)
            : { ...EMPTY_UNITS, theory: Math.round(clampNum(r.variableUnits, 0, 40, 0)) },
        note: typeof r.note === 'string' ? r.note : null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** قاعدهٔ انصرافِ یک مقطع؛ اگر نبود، ردیفِ «همهٔ مقاطع» (۰)، وگرنه null */
export function resolveWithdrawalRule(rules: WithdrawalRule[], degreeLevelId: number | null | undefined): WithdrawalRule | null {
  if (!rules.length) return null;
  const id = Number(degreeLevelId ?? 0);
  return rules.find(r => r.degreeLevelId === id) ?? rules.find(r => r.degreeLevelId === 0) ?? null;
}

export type TuitionCharge = {
  /** شهریهٔ ثابتِ محاسبه‌شده */
  fixed: number;
  /** شهریهٔ متغیرِ محاسبه‌شده */
  variable: number;
  /** جمع قابل پرداخت */
  total: number;
  /** توضیح فرمول برای نمایش روی سند/فاکتور */
  formula: string;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * محاسبهٔ شهریهٔ مرخصی.
 *   ثابت = شهریهٔ ثابت × ضریب
 *   متغیر = تعداد واحد × شهریهٔ هر واحد (نظری)
 */
export function computeLeaveCharge(input: {
  fixedTuition: number;
  perUnitTuition: number;
  rule?: LeaveRule | null;
}): TuitionCharge {
  const rule = input.rule ?? DEFAULT_LEAVE_RULE;
  const fixed = round2(Math.max(0, input.fixedTuition) * rule.fixedCoefficient);
  const variable = round2(rule.variableUnits * Math.max(0, input.perUnitTuition));
  return {
    fixed,
    variable,
    total: round2(fixed + variable),
    formula: `ثابت ${input.fixedTuition} × ${rule.fixedCoefficient} + ${rule.variableUnits} واحد × ${input.perUnitTuition}`,
  };
}

export type PerUnitRates = { theory: number; practical: number; general: number };

/**
 * محاسبهٔ شهریهٔ انصراف با قاعدهٔ همان مقطع و **نرخ نوع درس**.
 *
 *   متغیر = نظری × نرخِ نظری + عملی × نرخِ عملی + عمومی × نرخِ عمومی
 *
 * نرخ‌ها همان نرخ‌هایی هستند که موتور مالی برای همین دانشجو resolve می‌کند
 * (فرمول تخصیص/قواعد شهریه)؛ اینجا فقط ضربِ تعریفِ پنل در نرخ انجام می‌شود.
 * اگر مقطعی قاعده نداشته باشد، نتیجه `null` است تا فراخوان تصمیم بگیرد
 * (پیش‌فرض پنل: «بدون قاعده = بدون محاسبهٔ خودکار»).
 */
export function computeWithdrawalCharge(input: {
  degreeLevelId: number | null | undefined;
  fixedTuition: number;
  perUnit: PerUnitRates;
  rules: WithdrawalRule[];
}): (TuitionCharge & { rule: WithdrawalRule; units: WithdrawalUnits }) | null {
  const rule = resolveWithdrawalRule(input.rules, input.degreeLevelId);
  if (!rule) return null;
  const rate = (n: number) => Math.max(0, n);
  const fixed = round2(Math.max(0, input.fixedTuition) * rule.fixedCoefficient);
  const varTheory = round2(rule.unitsByType.theory * rate(input.perUnit.theory));
  const varPractical = round2(rule.unitsByType.practical * rate(input.perUnit.practical));
  const varGeneral = round2(rule.unitsByType.general * rate(input.perUnit.general));
  const variable = round2(varTheory + varPractical + varGeneral);
  return {
    fixed,
    variable,
    total: round2(fixed + variable),
    rule,
    units: rule.unitsByType,
    formula:
      `ثابت ${input.fixedTuition} × ${rule.fixedCoefficient}` +
      ` + نظری ${rule.unitsByType.theory}×${input.perUnit.theory}` +
      ` + عملی ${rule.unitsByType.practical}×${input.perUnit.practical}` +
      ` + عمومی ${rule.unitsByType.general}×${input.perUnit.general}`,
  };
}

/** خواندن هر دو قاعده از تنظیمات سامانه (منبع واحد برای پنل و موتور) */
export async function getLeaveWithdrawalRules(): Promise<{ leave: LeaveRule; withdrawal: WithdrawalRule[] }> {
  const [leaveRaw, withdrawalRaw] = await Promise.all([
    getSetting('TUITION_LEAVE_RULE').catch(() => ''),
    getSetting('TUITION_WITHDRAWAL_RULES').catch(() => ''),
  ]);
  return { leave: parseLeaveRule(leaveRaw), withdrawal: parseWithdrawalRules(withdrawalRaw) };
}
