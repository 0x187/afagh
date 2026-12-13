/**
 * نگهبان تعیین سطح آزمون آنلاین:
 *     npx tsx tests/online-exam-levels.test.ts
 */
import {
  asLevelResult, levelDistribution, normalizeLevelCuts, resolveLevel,
} from '../src/lib/online-exam-levels.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

console.log('\n۱) پاک‌سازی برش‌ها');
eq('ورودی غیرآرایه', normalizeLevelCuts({ a: 1 }), []);
eq('حذف نامعتبر + مرتب نزولی', normalizeLevelCuts([
  { minPercent: 0, label: 'A1' },
  { minPercent: 80, label: 'C1' },
  { minPercent: -5, label: 'بد' },
  { minPercent: 50, label: '' },
  { minPercent: 50, label: 'B1' },
  { minPercent: 50, label: 'تکراری' },
  { minPercent: 'x', label: 'نامعتبر' },
]), [{ label: 'C1', minPercent: 80 }, { label: 'B1', minPercent: 50 }, { label: 'A1', minPercent: 0 }]);
eq('گرد کردن دو رقم', normalizeLevelCuts([{ minPercent: 59.999, label: 'B1' }]),
  [{ label: 'B1', minPercent: 60 }]);
eq('برچسب بلند حذف', normalizeLevelCuts([{ minPercent: 10, label: 'x'.repeat(25) }]), []);

const cuts = [
  { minPercent: 0, label: 'A1' },
  { minPercent: 40, label: 'A2' },
  { minPercent: 55, label: 'B1' },
  { minPercent: 70, label: 'B2' },
  { minPercent: 85, label: 'C1' },
  { minPercent: 95, label: 'C2' },
];

console.log('\n۲) تعیین سطح');
eq('صفر → A1', resolveLevel(cuts, 0)?.label, 'A1');
eq('مرز ۵۵ → B1', resolveLevel(cuts, 55)?.label, 'B1');
eq('۵۴٫۹۹ → A2', resolveLevel(cuts, 54.99)?.label, 'A2');
eq('۱۰۰ → C2', resolveLevel(cuts, 100)?.label, 'C2');
eq('بالاتر از ۱۰۰ → C2 (سقف)', resolveLevel(cuts, 140)?.label, 'C2');
eq('منفی → A1 (کف)', resolveLevel(cuts, -3)?.label, 'A1');
eq('بدون برش → null', resolveLevel([], 80), null);
eq('پایین‌تر از همهٔ برش‌ها → null', resolveLevel([{ minPercent: 50, label: 'B1' }], 40), null);
eq('درصد نامعتبر → null', resolveLevel(cuts, Number.NaN), null);
eq('درصد null → null', resolveLevel(cuts, null), null);
eq('نتیجه شامل درصد گردشده', resolveLevel(cuts, 70.126),
  { label: 'B2', minPercent: 70, percentage: 70.13 });

console.log('\n۳) خواندن امن نتیجهٔ ذخیره‌شده');
eq('معتبر', asLevelResult({ label: 'B1', minPercent: 55, percentage: 61 }), 
  { label: 'B1', minPercent: 55, percentage: 61 });
eq('بدون برچسب', asLevelResult({ minPercent: 55, percentage: 61 }), null);
eq('درصد خارج بازه', asLevelResult({ label: 'B1', minPercent: 55, percentage: 101 }), null);
eq('رشته', asLevelResult('B1'), null);
eq('null', asLevelResult(null), null);

console.log('\n۴) توزیع سطح');
eq('ترتیب بر اساس برش + شمارش', levelDistribution([
  { label: 'B1', minPercent: 55, percentage: 60 },
  { label: 'A1', minPercent: 0, percentage: 20 },
  { label: 'B1', minPercent: 55, percentage: 80 },
  null,
], cuts), [
  { label: 'A1', minPercent: 0, count: 1 },
  { label: 'A2', minPercent: 40, count: 0 },
  { label: 'B1', minPercent: 55, count: 2 },
  { label: 'B2', minPercent: 70, count: 0 },
  { label: 'C1', minPercent: 85, count: 0 },
  { label: 'C2', minPercent: 95, count: 0 },
]);
eq('برچسب ناشناخته در پایان', levelDistribution([
  { label: 'ویژه', minPercent: 99, percentage: 100 },
], cuts).at(-1), { label: 'ویژه', minPercent: null, count: 1 });

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
