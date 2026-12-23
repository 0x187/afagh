/**
 * تست بازهٔ اعتبار نیمسال فرمولهای تخصیص شهریه — مستقیماً روی کد واقعی:
 *     npx tsx tests/term-range-formula.test.ts
 *
 * معادل «از نیمسال / تا نیمسال» فرم گروهی سیستم قدیمی آفاق:
 *   • قاعدهٔ دارای termFrom/termTo فقط در کد نیمسالِ داخل بازه مطابق می‌شود
 *   • قاعدهٔ بدون بازه در همهٔ نیمسالها فعال می‌ماند (رفتار قبلی حفظ است)
 *   • فراخواندهٔ بدون termCode (جستجوی عمومی) محدودیت نیمسال را نادیده می‌گیرد
 *   • کد نیمسال غیرعددی (ترمهای معادل‌سازی «00EQ…») با قاعدهٔ بازه‌دار مطابق نمی‌شود
 */
import { formulaMatches, pickFormula, type FormulaLike } from '../src/lib/finance-rules/formulas.ts';

let pass = 0;
let fail = 0;
function t(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}`); }
}

const base: FormulaLike = {
  id: 1,
  degreeLevelId: null,
  majorId: null,
  entryYearFrom: null,
  entryYearTo: null,
  fixedAmount: 1000,
  perUnitTheory: 0,
  perUnitPractical: 0,
  perUnitGeneral: 0,
  priority: 100,
  isActive: 1,
};

const ctx = { degreeLevelId: null, majorId: null, entryYear: null };

console.log('── بازهٔ نیمسال قاعده (formulaMatches)');
t('قاعده بدون بازه، نیمسال ۱۴۰۵۱ → مطابق', formulaMatches({ ...base }, { ...ctx, termCode: '14051' }));
t('قاعده ۱۴۰۵۰ تا ۱۴۰۵۲، نیمسال ۱۴۰۵۱ → مطابق',
  formulaMatches({ ...base, termFrom: '14050', termTo: '14052' }, { ...ctx, termCode: '14051' }));
t('قاعده ۱۴۰۵۰ تا ۱۴۰۵۲، نیمسال ۱۴۰۵۳ → رد',
  !formulaMatches({ ...base, termFrom: '14050', termTo: '14052' }, { ...ctx, termCode: '14053' }));
t('قاعده فقط termFrom=۱۴۰۵۲، نیمسال ۱۴۰۵۱ → رد',
  !formulaMatches({ ...base, termFrom: '14052' }, { ...ctx, termCode: '14051' }));
t('قاعده فقط termFrom=۱۴۰۵۲، نیمسال ۱۴۰۵۳ → مطابق',
  formulaMatches({ ...base, termFrom: '14052' }, { ...ctx, termCode: '14053' }));
t('قاعده بازه‌دار، فراخوانده بدون termCode → نادیدهگرفتن بازه (رفتار قبلی)',
  formulaMatches({ ...base, termFrom: '14050', termTo: '14052' }, { ...ctx }));
t('کد نیمسال غیرعددی (00EQ1) با قاعدهٔ بازه‌دار → رد',
  !formulaMatches({ ...base, termFrom: '14050' }, { ...ctx, termCode: '00EQ1' }));
t('کد نیمسال غیرعددی با قاعدهٔ بدون بازه → مطابق',
  formulaMatches({ ...base }, { ...ctx, termCode: '00EQ1' }));
t('قاعدهٔ غیرفعال همیشه رد',
  !formulaMatches({ ...base, isActive: 0 }, { ...ctx, termCode: '14051' }));

console.log('── انتخاب فرمول (pickFormula) با بازهٔ نیمسال');
const rules: FormulaLike[] = [
  { ...base, id: 10, title: 'عمومی همهٔ نیمسالها', fixedAmount: 500, priority: 100 },
  { ...base, id: 20, title: 'ویژهٔ ۱۴۰۵۱', fixedAmount: 9000, priority: 100, termFrom: '14051', termTo: '14051' },
  { ...base, id: 30, title: 'ویژهٔ قدیم ۱۴۰۲', fixedAmount: 700, priority: 100, termFrom: '14020', termTo: '14029' },
];
t('نیمسال ۱۴۰۵۱ → فرمول ویژهٔ همان نیمسال (اختساص بازه برنده)',
  pickFormula(rules, { ...ctx, termCode: '14051' })?.id === 20);
t('نیمسال ۱۴۰۵۲ → فرمول عمومی (بازهٔ ویژه منقضی)',
  pickFormula(rules, { ...ctx, termCode: '14052' })?.id === 10);
t('نیمسال ۱۴۰۲۵ → فرمول قدیم',
  pickFormula(rules, { ...ctx, termCode: '14025' })?.id === 30);
t('بدون نیمسال → رفتار قبلی (عمومی، هر دو ویژه خارج از فیلتر نمی‌روند)',
  pickFormula(rules, { ...ctx })?.id === 10);

console.log('── معادل‌سازی با بازهٔ ورودی همزمان');
t('بازهٔ ورودی ۱۴۰۳+ و نیمسال تا ۱۴۰۵۲: نیمسال ۱۴۰۵۱ و ورودی ۱۴۰۴ → مطابق',
  formulaMatches(
    { ...base, entryYearFrom: 1403, termFrom: '14050', termTo: '14052' },
    { ...ctx, entryYear: 1404, termCode: '14051' },
  ));
t('همان قاعده: ورودی ۱۴۰۲ → رد',
  !formulaMatches(
    { ...base, entryYearFrom: 1403, termFrom: '14050', termTo: '14052' },
    { ...ctx, entryYear: 1402, termCode: '14051' },
  ));

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
