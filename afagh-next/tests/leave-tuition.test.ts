/**
 * گاردِ فرمول شهریهٔ مرخصی و انصراف.
 *
 * کاربر: «یک بخش در بخش تعریف‌های شهریه بگذار — مرخصی معمولاً فقط شهریهٔ
 * ثابت است؛ انصراف برحسب مقطع چه ضریبی از ثابت و چند واحد متغیر».
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

async function main() {
  console.log('\n— محاسبات خالص —');
  {
    const mod = await import('../src/lib/leave-tuition');
    const { parseLeaveRule, parseWithdrawalRules, resolveWithdrawalRule, computeLeaveCharge, computeWithdrawalCharge, DEFAULT_LEAVE_RULE } = mod as typeof import('../src/lib/leave-tuition');

    const lr = parseLeaveRule('{"fixedCoefficient":1,"variableUnits":0}');
    ok(lr.fixedCoefficient === 1 && lr.variableUnits === 0, 'قاعدهٔ مرخصی پیش‌فرض: کل ثابت، صفر متغیر');
    const bad = parseLeaveRule('not-json');
    ok(bad.fixedCoefficient === DEFAULT_LEAVE_RULE.fixedCoefficient && bad.variableUnits === DEFAULT_LEAVE_RULE.variableUnits, 'JSON خراب → پیش‌فرضِ امن');
    const clamped = parseLeaveRule('{"fixedCoefficient":99,"variableUnits":-5}');
    ok(clamped.fixedCoefficient === 5 && clamped.variableUnits === 0, 'مقادیر بیرون از بازه clamp می‌شوند');

    const ch = computeLeaveCharge({ fixedTuition: 2_000_000, perUnitTuition: 350_000, rule: lr });
    ok(ch.fixed === 2_000_000 && ch.variable === 0 && ch.total === 2_000_000, 'مرخصی: ۱×ثابت + ۰ واحد');
    const ch2 = computeLeaveCharge({ fixedTuition: 2_000_000, perUnitTuition: 350_000, rule: { fixedCoefficient: 0.5, variableUnits: 2 } });
    ok(ch2.fixed === 1_000_000 && ch2.variable === 700_000 && ch2.total === 1_700_000, 'مرخصی با نصف ثابت + ۲ واحد متغیر');

    const rules = parseWithdrawalRules('[{"degreeLevelId":3,"fixedCoefficient":0.5,"unitsByType":{"theory":6,"practical":2,"general":1}},{"degreeLevelId":0,"fixedCoefficient":1,"variableUnits":4}]');
    ok(rules.length === 2, 'قواعد انصراف از JSON خوانده می‌شود');
    ok(resolveWithdrawalRule(rules, 3)?.fixedCoefficient === 0.5, 'قاعدهٔ اختصاصی مقطع مقدم است');
    ok(resolveWithdrawalRule(rules, 9)?.degreeLevelId === 0, 'مقطع بدون قاعده → ردیف پیش‌فرض (۰)');
    ok(rules[1].unitsByType.theory === 4 && rules[1].unitsByType.practical === 0, 'فرمت قدیمی (variableUnits) به‌عنوان واحد نظری تفسیر می‌شود');
    const rates = { theory: 350_000, practical: 500_000, general: 200_000 };
    const w = computeWithdrawalCharge({ degreeLevelId: 3, fixedTuition: 2_000_000, perUnit: rates, rules });
    ok(w !== null && w.total === 1_000_000 + 6 * 350_000 + 2 * 500_000 + 1 * 200_000, 'انصراف: نصف ثابت + ۶ نظری + ۲ عملی + ۱ عمومی');
    ok(w !== null && w.formula.includes('نظری'), 'فرمولِ نمایشی، تفکیک نوع درس را نشان می‌دهد');
    const w0 = computeWithdrawalCharge({ degreeLevelId: 9, fixedTuition: 1_000_000, perUnit: rates, rules });
    ok(w0 !== null && w0.total === 1_000_000 + 4 * 350_000, 'پیش‌فرض: فرمت قدیمی = ۴ واحد نظری');
    ok(computeWithdrawalCharge({ degreeLevelId: 7, fixedTuition: 100, perUnit: rates, rules: [] }) === null, 'بدون قاعده → null (بدون برداشت خودکار)');
  }

  console.log('\n— پنل و سیم‌کشی —');
  {
    const rules = read('src/app/admin/finance/rules/RulesClient.tsx');
    ok(rules.includes("id: 'leave', label: '📋 مرخصی و انصراف'"), 'تب «مرخصی و انصراف» در پنل تعاریف هست');
    ok(rules.includes('saveLeaveWithdrawalRulesAction'), 'ذخیره از طریق اکشن سرور است');
    ok(rules.includes('پیش‌فرض همهٔ مقاطع'), 'ردیف پیش‌فرض همهٔ مقاطع دارد');
  }
  {
    const settings = read('src/lib/settings.ts');
    ok(/TUITION_LEAVE_RULE/.test(settings) && /TUITION_WITHDRAWAL_RULES/.test(settings), 'دو کلید تنظیمات ثبت شده‌اند');
  }
  {
    const action = read('src/app/admin/finance/actions/tuition-leave.ts');
    ok(/requireRole\(FINANCE\)/.test(action), 'ذخیره گارد نقش مالی دارد');
    ok(/parseLeaveRule\(JSON\.stringify/.test(action), 'ورودی قبل از ذخیره نرمال می‌شود (clamp سمت سرور)');
  }

  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
