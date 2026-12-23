/**
 * نگهبان تحلیل آزمون و سیاست دیده‌شدن نمره:
 *     npx tsx tests/online-exam-analysis.test.ts
 */
import { analyzeItems, examSummaryOf, scoreDistribution, type AnalysisRow } from '../src/lib/online-exam-analysis.ts';
import { isResultVisible } from '../src/lib/online-exam-attempt.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

console.log('\n۱) شاخص سختی (p-value)');
{
  const rows: AnalysisRow[] = [
    { questionId: 1, score: 1, maxScore: 1, correct: true, attemptTotal: 5, selected: 'A' },
    { questionId: 1, score: 1, maxScore: 1, correct: true, attemptTotal: 4, selected: 'A' },
    { questionId: 1, score: 0, maxScore: 1, correct: false, attemptTotal: 3, selected: 'B' },
    { questionId: 1, score: null, maxScore: 1, correct: null, attemptTotal: 0 },
  ];
  const [stat] = analyzeItems(rows);
  eq('پاسخ‌داده‌شده', stat.answered, 3);
  eq('درست', stat.correctCount, 2);
  eq('p-value = ۰٫۶۶۷', stat.pValue, 0.667);
  eq('در انتظار تصحیح دستی', stat.manualPending, 1);
  eq('شمارش گزینه‌ها', stat.optionCounts, { A: 2, B: 1 });
  eq('n کوچک → تمایز null', stat.discrimination, null);
}

console.log('\n۲) شاخص تمایز (۲۷٪ بالا/پایین)');
{
  const rows: AnalysisRow[] = [];
  // ۱۲ تلاش: ۳ نفر بالا همه درست، ۳ نفر پایین همه غلط، بقیه پراکنده
  const totals = [20, 19, 18, 17, 16, 15, 5, 4, 3, 2, 1, 0];
  totals.forEach((total, i) => {
    const correct = i < 3 ? true : i >= 9 ? false : (i % 2 === 0);
    rows.push({ questionId: 7, score: correct ? 1 : 0, maxScore: 1, correct, attemptTotal: total, selected: correct ? 'A' : 'B' });
  });
  const [stat] = analyzeItems(rows);
  eq('تمایز = ۱ (بالا ۱، پایین ۰)', stat.discrimination, 1);
  eq('p-value', stat.pValue, Math.round((rows.filter(r => r.correct).length / 12 + Number.EPSILON) * 1000) / 1000);
}

console.log('\n۳) توزیع نمره');
{
  const dist = scoreDistribution([
    { score: 2, maxScore: 20 },   // ۱۰٪ → ۰–۲۰
    { score: 10, maxScore: 20 },  // ۵۰٪ → ۴۰–۶۰
    { score: 18, maxScore: 20 },  // ۹۰٪ → ۸۰–۱۰۰
    { score: 18, maxScore: 20 },
  ]);
  eq('سطل‌ها', dist.map(d => d.count), [1, 0, 1, 0, 2]);
}

console.log('\n۴) خلاصهٔ آزمون');
{
  const sum = examSummaryOf([
    { status: 'GRADED', score: 10, maxScore: 20, percentage: 50, passed: true },
    { status: 'GRADED', score: 16, maxScore: 20, percentage: 80, passed: true },
    { status: 'SUBMITTED', score: null, maxScore: 20, percentage: null, passed: null },
  ], true);
  eq('تعداد تلاش', sum.attempts, 3);
  eq('نمره‌شده', sum.graded, 2);
  eq('میانگین درصد', sum.avgPercentage, 65);
  eq('نرخ قبولی', sum.passRate, 1);
  eq('در انتظار تصحیح', sum.manualPending, 1);
}

console.log('\n۵) سیاست دیده‌شدن نمره');
const submitted = new Date('2026-01-01T09:00:00Z');
eq('IMMEDIATE → بلافاصله', isResultVisible('IMMEDIATE', 'PUBLISHED', 'GRADED', submitted), true);
eq('AFTER_SUBMIT → بلافاصله', isResultVisible('AFTER_SUBMIT', 'PUBLISHED', 'SUBMITTED', submitted), true);
eq('AFTER_PUBLISH → قبل از انتشار نه', isResultVisible('AFTER_PUBLISH', 'PUBLISHED', 'GRADED', submitted), false);
eq('AFTER_PUBLISH → پس از انتشار', isResultVisible('AFTER_PUBLISH', 'PUBLISHED', 'PUBLISHED', submitted), true);
eq('AFTER_CLOSE → پس از بسته‌شدن آزمون', isResultVisible('AFTER_CLOSE', 'CLOSED', 'GRADED', submitted), true);
eq('AFTER_CLOSE → آزمون باز است', isResultVisible('AFTER_CLOSE', 'PUBLISHED', 'GRADED', submitted), false);
eq('NEVER → هرگز', isResultVisible('NEVER', 'CLOSED', 'PUBLISHED', submitted), false);
eq('بدون ارسال → هیچ', isResultVisible('IMMEDIATE', 'PUBLISHED', 'GRADED', null), false);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
