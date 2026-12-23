/**
 * تست‌های هستهٔ «رتبه/مقایسهٔ معدل دانشجو» (G8-د).
 * بدون دیتابیس، فقط توابع خالص.
 */
import {
  FINAL_GRADE_STATUSES,
  bandLabelFa,
  computeRank,
  computeWeightedGpa,
  formatGpa,
  formatPercentile,
  isFinalGradeStatus,
  rowCountsTowardWeightedGpa,
} from '../src/lib/student-rank-core.ts';

let pass = 0;
let fail = 0;
const t = (name: string, fn: () => unknown): void => {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e: any) {
    fail++;
    console.log(`  ✗ ${name}\n      ${e?.message ?? e}`);
  }
};
const ok = (cond: unknown, msg: string): void => {
  if (!cond) throw new Error(msg);
};
const eq = (actual: unknown, expected: unknown, msg: string): void => {
  if (actual !== expected) throw new Error(`${msg} | expected=${String(expected)} actual=${String(actual)}`);
};

console.log('\n[G8-d] student-rank-core — معدل وزنی');

// --- فیلتر نمرهٔ نهایی ---
t('FINAL_GRADE_STATUSES شامل وضعیت‌های مجاز نهایی است', () => {
  ok(FINAL_GRADE_STATUSES.includes('FINALIZED'), 'FINALIZED missing');
  ok(FINAL_GRADE_STATUSES.includes('EXEMPT'), 'EXEMPT missing');
  ok(FINAL_GRADE_STATUSES.includes('PASSED_NO_GRADE'), 'PASSED_NO_GRADE missing');
});
t('فقط وضعیت نهایی مجاز شمرده می‌شود (PENDING رد می‌شود)', () => {
  ok(isFinalGradeStatus('FINALIZED') === true, 'FINALIZED should be final');
  ok(isFinalGradeStatus('PENDING') === false, 'PENDING must not be final');
  ok(isFinalGradeStatus('TEMPORARY') === false, 'TEMPORARY must not be final');
  ok(isFinalGradeStatus(null) === false, 'null must not be final');
});

// --- معدل وزنی با/بدون واحد ---
t('معدل وزنی بر پایهٔ واحد درس محاسبه می‌شود (واحد اثر دارد)', () => {
  const r = computeWeightedGpa([
    { gradeValue: 20, units: 3, gradeStatus: 'FINALIZED' },
    { gradeValue: 10, units: 1, gradeStatus: 'FINALIZED' },
  ]);
  // (20*3 + 10*1) / (3+1) = 70/4 = 17.5
  eq(r.gpa, 17.5, 'weighted gpa');
  eq(r.gradedUnits, 4, 'graded units');
  eq(r.countedCourses, 2, 'counted');
});

t('درس بدون واحد معتبر در معدل شمرده نمی‌شود', () => {
  const r = computeWeightedGpa([
    { gradeValue: 20, units: 0, gradeStatus: 'FINALIZED' },
    { gradeValue: 15, units: null, gradeStatus: 'FINALIZED' },
    { gradeValue: 18, units: 2, gradeStatus: 'FINALIZED' },
  ]);
  eq(r.gpa, 18, 'only valid-unit row counted');
  eq(r.gradedUnits, 2, 'graded units');
  eq(r.countedCourses, 1, 'counted');
});

t('ردیف PENDING/غیرنهایی در معدل نمی‌آید', () => {
  const r = computeWeightedGpa([
    { gradeValue: 20, units: 3, gradeStatus: 'PENDING' },
    { gradeValue: 12, units: 2, gradeStatus: 'FINALIZED' },
  ]);
  eq(r.gpa, 12, 'only FINALIZED counted');
  eq(r.countedCourses, 1, 'counted');
});

t('درس بی‌اثر در معدل (affectsGpa=0 یا DESCRIPTIVE) شمرده نمی‌شود', () => {
  ok(rowCountsTowardWeightedGpa({ gradeValue: 20, units: 2, gradeStatus: 'FINALIZED', affectsGpa: 0 }) === false, 'affectsGpa=0 excluded');
  ok(rowCountsTowardWeightedGpa({ gradeValue: 20, units: 2, gradeStatus: 'FINALIZED', gradingType: 'DESCRIPTIVE' }) === false, 'DESCRIPTIVE excluded');
  const r = computeWeightedGpa([
    { gradeValue: 20, units: 2, gradeStatus: 'FINALIZED', affectsGpa: 0 },
    { gradeValue: 16, units: 2, gradeStatus: 'FINALIZED' },
  ]);
  eq(r.gpa, 16, 'only affective course counted');
});

// --- صفر نمره / بدون نمره ---
t('بدون هیچ نمرهٔ نهایی معتبر => معدل null و واحد صفر', () => {
  const r = computeWeightedGpa([]);
  eq(r.gpa, null, 'gpa null');
  eq(r.gradedUnits, 0, 'units 0');
  eq(r.countedCourses, 0, 'count 0');
});

t('همهٔ نمره‌ها غیرنهایی => معدل null', () => {
  const r = computeWeightedGpa([
    { gradeValue: 19, units: 3, gradeStatus: 'PENDING' },
    { gradeValue: 18, units: 2, gradeStatus: 'TEMPORARY' },
  ]);
  eq(r.gpa, null, 'gpa null');
  eq(r.countedCourses, 0, 'count 0');
});

t('نمرهٔ صفرِ نهایی و معتبر (مشروطی) در معدل وزنی لحاظ می‌شود', () => {
  const r = computeWeightedGpa([
    { gradeValue: 0, units: 2, gradeStatus: 'FINALIZED' },
    { gradeValue: 20, units: 2, gradeStatus: 'FINALIZED' },
  ]);
  eq(r.gpa, 10, 'zero grade counted');
  eq(r.gradedUnits, 4, 'units');
});

console.log('\n[G8-d] student-rank-core — رتبه/مقایسه (بدون افشای دیگران)');

// --- تساوی / رتبهٔ مشترک ---
t('تساوی معدل => رتبهٔ مشترک (competition ranking)', () => {
  // گروه: 18, 17, 17, 15 (فقط عدد، بدون هویت)
  const group = [18, 17, 17, 15];
  const me17 = computeRank(17, group);
  eq(me17.rank, 2, 'shared rank 2');
  eq(me17.total, 4, 'total 4');
  const me18 = computeRank(18, group);
  eq(me18.rank, 1, 'top rank 1');
  const me15 = computeRank(15, group);
  eq(me15.rank, 4, 'rank after tie is 4 (competition)');
});

t('دانشجوی تنها => رتبه ۱ از ۱ و درصدک ۱۰۰', () => {
  const r = computeRank(16.5, [16.5]);
  eq(r.rank, 1, 'rank 1');
  eq(r.total, 1, 'total 1');
  eq(r.percentile, 100, 'percentile 100');
});

t('معدل خود null => رتبه/درصدک نامشخص ولی میانگین گروه محاسبه می‌شود', () => {
  const r = computeRank(null, [14, 16, 18]);
  eq(r.gpa, null, 'gpa null');
  eq(r.rank, null, 'rank null');
  eq(r.percentile, null, 'percentile null');
  eq(r.total, 3, 'total counts valid gpas');
  eq(r.averageGpa, 16, 'average of group');
  eq(r.band, 'UNKNOWN', 'band unknown');
});

t('مقایسه با میانگین گروه: delta درست است', () => {
  const r = computeRank(18, [14, 16, 18, 20]);
  eq(r.averageGpa, 17, 'avg 17');
  eq(r.deltaFromAverage, 1, 'delta +1');
});

t('گروه خالی/بدون معدل معتبر => total 0 و average null', () => {
  const r = computeRank(15, [null, undefined, NaN as any]);
  eq(r.total, 0, 'total 0');
  eq(r.averageGpa, null, 'avg null');
  eq(r.rank, 1, 'rank 1 when alone among valids');
});

// --- نبود نام دیگران (حریم خصوصی) ---
t('خروجی رتبه هیچ فیلد هویتی/نام/نمرهٔ فرد دیگر ندارد', () => {
  const r = computeRank(17, [12, 17, 19, 15]);
  const keys = Object.keys(r).sort();
  // فقط فیلدهای آماریِ مجازِ خود/گروه
  const allowed = ['averageGpa', 'band', 'deltaFromAverage', 'gpa', 'percentile', 'rank', 'total'].sort();
  eq(JSON.stringify(keys), JSON.stringify(allowed), 'only allowed keys');
  const serialized = JSON.stringify(r).toLowerCase();
  for (const forbidden of ['name', 'studentname', 'firstname', 'lastname', 'national', 'code', 'gradevalue', 'scores', 'list']) {
    ok(!serialized.includes(forbidden), `forbidden token leaked: ${forbidden}`);
  }
});

t('ورودی گروه فقط عدد می‌گیرد و تابع نام/شناسه نمی‌پذیرد/برنمی‌گرداند', () => {
  // از نظر نوعی API فقط number|null می‌گیرد؛ در runtime هم فقط اعداد استفاده می‌شوند.
  const r = computeRank(14, [10, 14, 18]);
  ok(typeof r.total === 'number' && r.total === 3, 'total is numeric aggregate');
  ok(typeof r.rank === 'number' && r.rank === 2, 'rank numeric');
  // هیچ لیستی از نمرات دیگران در خروجی نیست
  ok(!('groupGpas' in (r as any)), 'no groupGpas leak');
  ok(!('others' in (r as any)), 'no others leak');
});

t('format helpers', () => {
  eq(formatGpa(null), '—', 'null gpa');
  eq(formatGpa(17.5), '17.50', 'format gpa');
  eq(bandLabelFa('TOP').length > 0, true, 'band label');
});

// --- ورودیِ شبیه دیتابیس (numeric به‌صورت رشته) ---
t('نمره/واحدِ رشته‌ای (همان numeric دیتابیس) درست شمرده می‌شود', () => {
  const r = computeWeightedGpa([
    { gradeValue: '17.50', units: '3', gradeStatus: 'FINALIZED' },
    { gradeValue: '14', units: '2', gradeStatus: 'FINALIZED' },
  ]);
  // (17.5*3 + 14*2) / 5 = 80.5/5 = 16.1
  eq(r.gpa, 16.1, 'string numeric gpa');
  eq(r.gradedUnits, 5, 'string units');
});

t('نمرهٔ خارج از بازهٔ ۰..۲۰ یا واحدِ منفی نادیده گرفته می‌شود', () => {
  ok(rowCountsTowardWeightedGpa({ gradeValue: 25, units: 3, gradeStatus: 'FINALIZED' }) === false, 'grade>20 excluded');
  ok(rowCountsTowardWeightedGpa({ gradeValue: -1, units: 3, gradeStatus: 'FINALIZED' }) === false, 'grade<0 excluded');
  ok(rowCountsTowardWeightedGpa({ gradeValue: 15, units: -2, gradeStatus: 'FINALIZED' }) === false, 'negative units excluded');
  ok(rowCountsTowardWeightedGpa({ gradeValue: 'abc', units: 3, gradeStatus: 'FINALIZED' }) === false, 'non-numeric grade excluded');
});

// --- ترتیب‌پذیری درصدک و بازه‌ها ---
t('درصدک با بالا رفتن معدل کم نمی‌شود (ترتیب‌پذیری)', () => {
  const group = [10, 12, 14, 16, 18];
  const a = computeRank(12, group).percentile as number;
  const b = computeRank(16, group).percentile as number;
  const c = computeRank(18, group).percentile as number;
  ok(a < b && b < c, `percentile must increase with gpa (${a} < ${b} < ${c})`);
  eq(computeRank(18, group).rank, 1, 'highest gpa => rank 1');
  eq(computeRank(10, group).rank, 5, 'lowest gpa => last rank');
});

t('همهٔ بازه‌های مقایسه برچسب فارسی دارند', () => {
  for (const band of ['TOP', 'ABOVE_AVERAGE', 'NEAR_AVERAGE', 'BELOW_AVERAGE', 'UNKNOWN'] as const) {
    const label = bandLabelFa(band);
    ok(label.length > 0, `empty label for ${band}`);
    ok(!/[A-Za-z]/.test(label), `label must be Persian-only: ${label}`);
  }
});

t('formatPercentile و خروجی معدل بدون افشای لیست نمرات', () => {
  eq(formatPercentile(null), '—', 'null percentile');
  eq(formatPercentile(82.4), '82٪', 'rounded percent');
  const r = computeRank(17, [12, 17, 19, 15]);
  const json = JSON.stringify(r);
  ok(!json.includes('['), 'no array of grades in output');
  ok(Object.values(r).every(v => typeof v === 'number' || typeof v === 'string'), 'only scalars in output');
});

console.log(`\n--- نتیجه: ${pass} passed, ${fail} failed ---`);
if (fail > 0) process.exit(1);
