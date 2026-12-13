import { getSetting } from '@/lib/settings';

/**
 * فرمول‌بندیِ شهریهٔ «مرخصی» و «انصراف».
 *
 * قاعدهٔ کسب‌وکار (خواستهٔ کاربر):
 *   • مرخصی: معمولاً فقط **شهریهٔ ثابت** گرفته می‌شود → ضریب ۱، بدون واحد متغیر.
 *   • انصراف: برحسب **مقطع** تعیین می‌شود چه ضریبی از شهریهٔ ثابت و چند واحد
 *     شهریهٔ متغیر از دانشجو گرفته شود.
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

export type WithdrawalRule = LeaveRule & {
  /** مقطع تحصیلی (degree_level_configs.id) — ۰ = پیش‌فرضِ همهٔ مقاطع */
  degreeLevelId: number;
  note?: string | null;
};

export const DEFAULT_LEAVE_RULE: LeaveRule = { fixedCoefficient: 1, variableUnits: 0 };

const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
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

/** قواعد انصراف را از JSON تنظیمات می‌خواند (ردیف‌های نامعتبر حذف می‌شوند) */
export function parseWithdrawalRules(raw: string | null | undefined): WithdrawalRule[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const seen = new Set<number>();
    const out: WithdrawalRule[] = [];
    for (const row of arr) {
      if (!row || typeof row !== 'object') continue;
      const degreeLevelId = Math.trunc(Number((row as WithdrawalRule).degreeLevelId));
      if (!Number.isInteger(degreeLevelId) || degreeLevelId < 0) continue;
      if (seen.has(degreeLevelId)) continue;
      seen.add(degreeLevelId);
      out.push({
        degreeLevelId,
        fixedCoefficient: clampNum((row as WithdrawalRule).fixedCoefficient, 0, 5, 0),
        variableUnits: Math.round(clampNum((row as WithdrawalRule).variableUnits, 0, 40, 0)),
        note: typeof (row as WithdrawalRule).note === 'string' ? (row as WithdrawalRule).note : null,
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
 *   متغیر = تعداد واحد × شهریهٔ هر واحد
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

/**
 * محاسبهٔ شهریهٔ انصراف با قاعدهٔ همان مقطع.
 * اگر مقطعی قاعده نداشته باشد، نتیجه `null` است تا فراخوان تصمیم بگیرد
 * (پیش‌فرض پنل: «بدون قاعده = بدون محاسبهٔ خودکار»).
 */
export function computeWithdrawalCharge(input: {
  degreeLevelId: number | null | undefined;
  fixedTuition: number;
  perUnitTuition: number;
  rules: WithdrawalRule[];
}): (TuitionCharge & { rule: WithdrawalRule }) | null {
  const rule = resolveWithdrawalRule(input.rules, input.degreeLevelId);
  if (!rule) return null;
  const fixed = round2(Math.max(0, input.fixedTuition) * rule.fixedCoefficient);
  const variable = round2(rule.variableUnits * Math.max(0, input.perUnitTuition));
  return {
    fixed,
    variable,
    total: round2(fixed + variable),
    rule,
    formula: `ثابت ${input.fixedTuition} × ${rule.fixedCoefficient} + ${rule.variableUnits} واحد × ${input.perUnitTuition}`,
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
