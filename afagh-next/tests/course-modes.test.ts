/**
 * تست خالص گیت «شهریهپرداز» کدهای دوره (ماتریس ۱):
 *     npx tsx tests/course-modes.test.ts
 *
 * قرارداد fail-closed مشمول: studyingMode تهی، جدول خالی، یا کد بدون رکورد → مشمول.
 * فقط رکوردِ صریح با appliesTuition = 0 معاف است.
 */
import { tuitionAppliesForMode } from '../src/lib/finance-rules/course-modes.ts';

let pass = 0;
let fail = 0;
function t(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}`); }
}

const rows = [
  { code: 'روزانه', appliesTuition: 0 },
  { code: 'DAILY', appliesTuition: 0 },
  { code: 'شبانه', appliesTuition: 1 },
  { code: 'پیام‌نوش', appliesTuition: 1 },
];

console.log('── tuitionAppliesForMode');
t('کد تهی → مشمول', tuitionAppliesForMode(null, rows) === true);
t('کد خالی → مشمول', tuitionAppliesForMode('', rows) === true);
t('جدول خالی → مشمول', tuitionAppliesForMode('روزانه', []) === true);
t('کد بدون رکورد → مشمول', tuitionAppliesForMode('مجازی', rows) === true);
t('روزانه معاف (فارسی)', tuitionAppliesForMode('روزانه', rows) === false);
t('روزانه معاف (انگلیسی DAILY)', tuitionAppliesForMode('DAILY', rows) === false);
t('مقایسه بدون حساسیت به حروف/فاصله', tuitionAppliesForMode('  daily  ', rows) === false);
t('شبانه مشمول', tuitionAppliesForMode('شبانه', rows) === true);
t('appliesTuition رشته‌ای ۰ → معاف', tuitionAppliesForMode('شبانه', [{ code: 'شبانه', appliesTuition: '0' }]) === false);
t('appliesTuition رشته‌ای ۱ → مشمول', tuitionAppliesForMode('شبانه', [{ code: 'شبانه', appliesTuition: '1' }]) === true);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
