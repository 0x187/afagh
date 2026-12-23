/**
 * ════════════════════════════════════════════════════════════════════════
 *  آمارِ جمعیتی دانشجویان (رشته × سال ورودی) — منطق خالص، بدون DB
 *
 *  این تست فقط توابع «خالص» `src/lib/thesis/cohort-stats.ts` را می‌سنجد:
 *    • طبقه‌بندی وضعیت دانشجو (دارای استاد / در انتظار / بدون اقدام)
 *    • مشتقِ شمارنده‌های در انتظار و بدون اقدام
 *    • درصد پوشش راهنمایی
 *    • قالبِ سال (بدون جداکنندهٔ هزارگان — ریشهٔ باگِ «سال ورودی مثل مبلغ»)
 * ════════════════════════════════════════════════════════════════════════
 */
import {
  COHORT_ACTIVE_REQUEST_STATUSES,
  COHORT_STATE_LABELS,
  buildCohortSummary,
  cohortState,
  coveragePercent,
  formatAcademicRangeFa,
  formatYearFa,
  sumCohort,
  type CohortState,
} from '../src/lib/thesis/cohort-stats.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else {
    fail++;
    console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`);
  }
};
const ok = (name: string, cond: boolean) => eq(name, cond, true);

console.log('\n── طبقه‌بندی وضعیت دانشجو (cohortState)');
eq('درخواست قطعی → دارای استاد', cohortState({ activeRequestCount: 1, confirmedRequestCount: 1 }), 'ASSIGNED');
eq('درخواستِ تأییدشده ولی نه قطعی → در انتظار', cohortState({ activeRequestCount: 1, confirmedRequestCount: 0 }), 'PENDING');
eq('درخواست ارسالی → در انتظار', cohortState({ activeRequestCount: 1 }), 'PENDING');
eq('بدون درخواست → بدون اقدام', cohortState({ activeRequestCount: 0, confirmedRequestCount: 0 }), 'NONE');
eq('استادِ ثبت‌شده در پروندهٔ پایان‌نامه → دارای استاد', cohortState({ activeRequestCount: 0, hasAssignedSupervisor: true }), 'ASSIGNED');
eq('اولویت با استادِ قطعی است', cohortState({ activeRequestCount: 3, confirmedRequestCount: 0, hasAssignedSupervisor: true }), 'ASSIGNED');
eq('مقادیر تهی → بدون اقدام', cohortState({}), 'NONE');
eq('مقادیر تهیِ صریح → بدون اقدام', cohortState({ activeRequestCount: null, confirmedRequestCount: null, hasAssignedSupervisor: null }), 'NONE');

console.log('\n── وضعیت‌های بازِ درخواست');
eq('سه وضعیت باز', [...COHORT_ACTIVE_REQUEST_STATUSES], ['SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED']);
eq('برچسب هر سه وضعیت', (['ASSIGNED', 'PENDING', 'NONE'] as CohortState[]).map((s) => !!COHORT_STATE_LABELS[s]), [true, true, true]);

console.log('\n── مشتقِ شمارنده‌ها (buildCohortSummary)');
const summaries = buildCohortSummary([
  { majorId: 148, entryYear: 1405, activeCount: 100, requestedCount: 30, assignedCount: 20 },
  { majorId: 148, entryYear: 1404, activeCount: 50, requestedCount: 10, assignedCount: 10 },
  { majorId: 137, entryYear: 1405, activeCount: 20, requestedCount: 5, assignedCount: 1 },
]);
eq('سه cohort', summaries.length, 3);
eq('ترتیب: سال ورودی نزولی', summaries.map((s) => s.entryYear), [1405, 1405, 1404]);
const s1405a = summaries.find((s) => s.majorId === 148 && s.entryYear === 1405)!;
eq('در انتظار = درخواست − قطعی', s1405a.pendingCount, 10);
eq('بدون اقدام = فعال − درخواست', s1405a.noActionCount, 70);
const s1405b = summaries.find((s) => s.majorId === 137 && s.entryYear === 1405)!;
eq('در انتظارِ cohort دوم', s1405b.pendingCount, 4);
eq('بدون اقدامِ cohort دوم', s1405b.noActionCount, 15);

console.log('\n── ادغامِ چند منبع برای یک cohort');
const merged = buildCohortSummary([
  { majorId: 1, entryYear: 1405, activeCount: 10, requestedCount: 4, assignedCount: 2 },
  { majorId: 1, entryYear: 1405, activeCount: 5, requestedCount: 1, assignedCount: 1 },
]);
eq('یک cohort ادغام‌شده', merged.length, 1);
eq('جمعِ فعال', merged[0].activeCount, 15);
eq('جمعِ درخواست', merged[0].requestedCount, 5);
eq('جمعِ قطعی', merged[0].assignedCount, 3);
eq('در انتظارِ ادغام‌شده', merged[0].pendingCount, 2);
eq('بدون اقدامِ ادغام‌شده', merged[0].noActionCount, 10);

console.log('\n── مقادیر متضاد (/defensive)');
const neg = buildCohortSummary([
  { majorId: 1, entryYear: 1405, activeCount: 5, requestedCount: 0, assignedCount: 2 },
]);
eq('درخواستِ کمتر از قطعی → در انتظارِ صفر', neg[0].pendingCount, 0);
eq('بدون اقدامِ منفی → صفر', neg[0].noActionCount, 5);

console.log('\n── جمعِ کل (sumCohort)');
const totals = sumCohort(summaries);
eq('جمعِ فعال', totals.activeCount, 170);
eq('جمعِ درخواست', totals.requestedCount, 45);
eq('جمعِ قطعی', totals.assignedCount, 31);
eq('جمعِ در انتظار', totals.pendingCount, 14);
eq('جمعِ بدون اقدام', totals.noActionCount, 125);
eq('جمعِ خالی', sumCohort([]).activeCount, 0);

console.log('\n── درصد پوشش');
eq('پوششِ کامل', coveragePercent({ activeCount: 10, assignedCount: 10 }), 100);
eq('پوششِ صفر', coveragePercent({ activeCount: 10, assignedCount: 0 }), 0);
eq('پوششِ ۵ از ۲۰', coveragePercent({ activeCount: 20, assignedCount: 5 }), 25);
eq('بدون دانشجو → صفر (نه NaN)', coveragePercent({ activeCount: 0, assignedCount: 0 }), 0);

console.log('\n── قالبِ سال (بدون جداکنندهٔ هزارگان)');
eq('۱۴۰۵', formatYearFa(1405), '۱۴۰۵');
eq('۱۴۰۳', formatYearFa(1403), '۱۴۰۳');
eq('۱۳۹۹', formatYearFa(1399), '۱۳۹۹');
ok('بدون جداکنندهٔ هزارگان', !/[٬,]/.test(formatYearFa(1405)));
ok('فقط ارقام فارسی', /^[۰-۹]+$/.test(formatYearFa(1405)));
eq('رشتهٔ عددی', formatYearFa('1405' as unknown as number), '۱۴۰۵');
eq('تهی → خط تیره', formatYearFa(null), '—');
eq('undefined → خط تیره', formatYearFa(undefined), '—');
eq('بازهٔ سال تحصیلی', formatAcademicRangeFa(1405), '۱۴۰۵-۱۴۰۶');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
