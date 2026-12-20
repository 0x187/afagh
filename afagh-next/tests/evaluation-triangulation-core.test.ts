/**
 * تست‌های هستهٔ مثلثی‌سازی ارزشیابی (G7-ب) — بدون DB.
 * الگو: مشابه tests/polls-core.test.ts
 */
import {
  computeTriangulatedScore,
  computeWeightedScore,
  resolveWeights,
  splitTop20,
  type GradeRow,
  type ResponseRow,
  type WeightRow,
} from '../src/lib/evaluation-triangulation-core.ts';

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.error(`  ✗ ${m}`); }
};

const approx = (a: number | null, b: number | null, eps = 0.0001) =>
  a == null || b == null ? a === b : Math.abs(a - b) <= eps;

console.log('\n۱) وزن پیش‌فرض');
{
  const m = resolveWeights([], 10);
  ok(m.get('STUDENT')?.weight === 1 && m.get('STUDENT')?.isDefault === true, 'بدون تنظیم وزن، پیش‌فرض STUDENT=1');
  ok(m.get('STUDENT_TOP20')?.weight === 1 && m.get('STUDENT_TOP20')?.isDefault === true, 'بدون تنظیم وزن، پیش‌فرض STUDENT_TOP20=1');
  ok(m.get('VICE_EDU')?.weight === 1, 'بدون تنظیم وزن، پیش‌فرض VICE_EDU=1');
  ok(m.get('DEP_HEAD')?.weight === 1, 'بدون تنظیم وزن، پیش‌فرض DEP_HEAD=1');
}

console.log('\n۲) اولویت وزن دوره‌ای نسبت به سراسری');
{
  const weights: WeightRow[] = [
    { periodId: null, source: 'STUDENT', weight: 1, isActive: true },
    { periodId: 5, source: 'STUDENT', weight: 2, isActive: true },
    { periodId: null, source: 'VICE_EDU', weight: 3, isActive: true },
    { periodId: 5, source: 'VICE_EDU', weight: 4, isActive: true },
    { periodId: 99, source: 'STUDENT', weight: 9, isActive: true }, // دورهٔ دیگر
  ];
  const m = resolveWeights(weights, 5);
  ok(m.get('STUDENT')?.weight === 2 && m.get('STUDENT')?.isDefault === false, 'وزن دوره‌ای STUDENT بر سراسری اولویت دارد');
  ok(m.get('VICE_EDU')?.weight === 4, 'وزن دوره‌ای VICE_EDU بر سراسری اولویت دارد');
  ok(m.get('DEP_HEAD')?.weight === 1 && m.get('DEP_HEAD')?.isDefault === true, 'منبع بدون تنظیم همچنان پیش‌فرض ۱');

  const mOther = resolveWeights(weights, 77);
  ok(mOther.get('STUDENT')?.weight === 1, 'برای دورهٔ بدون تنظیم اختصاصی، وزن سراسری اعمال می‌شود');
  ok(mOther.get('VICE_EDU')?.weight === 3, 'برای دورهٔ دیگر، وزن سراسری VICE_EDU اعمال می‌شود');
}

console.log('\n۳) مرز دقیق ۲۰٪ بالای کلاس');
{
  // 10 نفر با نمره => ceil(10*0.2)=2 نفر برتر
  const g10: GradeRow[] = Array.from({ length: 10 }, (_, i) => ({ respondentKey: `u${i + 1}`, gradeValue: i + 1 })); // 1..10
  const r10 = splitTop20(g10);
  ok(r10.eligibleCount === 10, '۱۰ نفر دارای نمره');
  ok(r10.topCount === 2, '۲۰٪ از ۱۰ نفر = ۲ نفر');
  ok(r10.topKeys.has('u10') && r10.topKeys.has('u9'), 'دو نمرهٔ برتر (۱۰ و ۹) انتخاب شده‌اند');
  ok(!r10.topKeys.has('u8'), 'نفر سوم (نمره ۸) در ۲۰٪ بالا نیست');

  // 5 نفر => ceil(5*0.2)=1 نفر
  const g5: GradeRow[] = [
    { respondentKey: 'a', gradeValue: 12 },
    { respondentKey: 'b', gradeValue: 18 },
    { respondentKey: 'c', gradeValue: 15 },
    { respondentKey: 'd', gradeValue: 10 },
    { respondentKey: 'e', gradeValue: 19 },
  ];
  const r5 = splitTop20(g5);
  ok(r5.topCount === 1 && r5.topKeys.has('e'), '۲۰٪ از ۵ نفر = ۱ نفر (بالاترین نمره)');

  // 4 نفر => ceil(4*0.2)=1 نفر
  const g4: GradeRow[] = [
    { respondentKey: 'a', gradeValue: 10 },
    { respondentKey: 'b', gradeValue: 20 },
    { respondentKey: 'c', gradeValue: 14 },
    { respondentKey: 'd', gradeValue: 16 },
  ];
  const r4 = splitTop20(g4);
  ok(r4.topCount === 1 && r4.topKeys.has('b'), '۲۰٪ از ۴ نفر = ceil(0.8)=۱ نفر');

  // 1 نفر => ceil(0.2)=1
  const r1 = splitTop20([{ respondentKey: 'x', gradeValue: 17 }]);
  ok(r1.topCount === 1 && r1.topKeys.has('x'), 'یک نفر دارای نمره => همان یک نفر جزو ۲۰٪ بالا');
}

console.log('\n۴) بدون نمرهٔ ثبت‌شده / نمرهٔ null');
{
  // همه gradeValue null => تفکیک ۲۰٪ اعمال نشود
  const grades: GradeRow[] = [
    { respondentKey: 'u1', gradeValue: null },
    { respondentKey: 'u2', gradeValue: null },
  ];
  const split = splitTop20(grades);
  ok(split.eligibleCount === 0 && split.topCount === 0, 'بدون نمرهٔ معتبر، مجموعهٔ ۲۰٪ خالی است');

  const responses: ResponseRow[] = [
    { respondentKey: 'u1', source: 'STUDENT', questionKey: 'q1', score: 4 },
    { respondentKey: 'u2', source: 'STUDENT', questionKey: 'q1', score: 2 },
  ];
  const res = computeTriangulatedScore({ responses, grades, weights: [], periodId: 1 });
  ok(res.top20Applied === false, 'بدون نمرهٔ ثبت‌شده، تفکیک ۲۰٪ اعمال نمی‌شود');
  ok(res.breakdown.length === 1 && res.breakdown[0].source === 'STUDENT', 'همهٔ دانشجویان با منبع STUDENT محاسبه می‌شوند');
  ok(approx(res.finalScore, 3), 'نمره برابر میانگین سادهٔ دانشجویان است (رفتار پیشین)');

  // پاسخ نامعتبر (NaN) نادیده گرفته می‌شود
  const resBad = computeTriangulatedScore({
    responses: [
      { respondentKey: 'u1', source: 'STUDENT', questionKey: 'q1', score: Number.NaN },
      { respondentKey: 'u2', source: 'STUDENT', questionKey: 'q1', score: 5 },
    ],
    grades: [],
    weights: [],
    periodId: null,
  });
  ok(resBad.totalResponses === 1 && approx(resBad.finalScore, 5), 'امتیاز نامعتبر نادیده گرفته می‌شود');

  // بدون هیچ پاسخ
  const empty = computeTriangulatedScore({ responses: [], grades: [], weights: [], periodId: null });
  ok(empty.finalScore === null && empty.totalResponses === 0, 'بدون پاسخ، نمرهٔ نهایی null است');
}

console.log('\n۵) میانگین وزنی و اولویت وزن دوره‌ای در محاسبه');
{
  const responses: ResponseRow[] = [
    { respondentKey: 's1', source: 'STUDENT', questionKey: 'q1', score: 4 },
    { respondentKey: 's2', source: 'STUDENT', questionKey: 'q1', score: 5 },
    { respondentKey: 'v1', source: 'VICE_EDU', questionKey: 'q1', score: 2 },
    { respondentKey: 'h1', source: 'DEP_HEAD', questionKey: 'q1', score: 3 },
  ];
  const grades: GradeRow[] = [
    { respondentKey: 's1', gradeValue: 19 }, // top
    { respondentKey: 's2', gradeValue: 10 },
  ];
  const weights: WeightRow[] = [
    { periodId: null, source: 'STUDENT', weight: 1, isActive: true },
    { periodId: null, source: 'STUDENT_TOP20', weight: 2, isActive: true },
    { periodId: 7, source: 'VICE_EDU', weight: 3, isActive: true }, // دوره‌ای
    { periodId: null, source: 'VICE_EDU', weight: 1, isActive: true },
    { periodId: 7, source: 'DEP_HEAD', weight: 1, isActive: true },
  ];

  const res = computeTriangulatedScore({ responses, grades, weights, periodId: 7 });
  ok(res.top20Applied === true, 'با وجود نمره، تفکیک ۲۰٪ بالا اعمال شده');
  // s1 (top20, w=2, score=4), s2 (student, w=1, score=5), v1 (vice_edu, w=3 دوره‌ای, score=2), h1 (dep_head, w=1, score=3)
  // weighted = (2*4 + 1*5 + 3*2 + 1*3) / (2+1+3+1) = (8+5+6+3)/7 = 22/7 = 3.142857...
  ok(approx(res.finalScore, 22 / 7), `نمرهٔ ترکیبی وزنی درست است (${res.finalScore})`);

  // بررسی اعمال وزن دوره‌ای (اگر دوره‌ای نبود، VICE_EDU وزن 1 می‌گرفت)
  const resGlobal = computeTriangulatedScore({ responses, grades, weights, periodId: 999 });
  // v1 با وزن سراسری 1: (2*4 + 1*5 + 1*2 + 1*3) / (2+1+1+1) = (8+5+2+3)/5 = 18/5 = 3.6
  ok(approx(resGlobal.finalScore, 18 / 5), `بدون وزن دوره‌ای، وزن سراسری اعمال می‌شود (${resGlobal.finalScore})`);
}

console.log('\n۶) breakdown خروجی');
{
  const responses: ResponseRow[] = [
    { respondentKey: 's1', source: 'STUDENT', questionKey: 'q1', score: 4 },
    { respondentKey: 's2', source: 'STUDENT', questionKey: 'q1', score: 2 },
    { respondentKey: 'v1', source: 'VICE_EDU', questionKey: 'q1', score: 5 },
  ];
  const grades: GradeRow[] = [
    { respondentKey: 's1', gradeValue: 20 },
    { respondentKey: 's2', gradeValue: 10 },
  ];
  const weights: WeightRow[] = [
    { periodId: null, source: 'STUDENT_TOP20', weight: 1.5, isActive: true },
  ];
  const res = computeTriangulatedScore({ responses, grades, weights, periodId: null });
  ok(res.breakdown.length === 3, 'سه منبع در breakdown هستند (STUDENT_TOP20, STUDENT, VICE_EDU)');

  const top = res.breakdown.find((b) => b.source === 'STUDENT_TOP20');
  const stu = res.breakdown.find((b) => b.source === 'STUDENT');
  const vice = res.breakdown.find((b) => b.source === 'VICE_EDU');
  ok(!!top && top.score === 4 && top.responseCount === 1 && top.respondentCount === 1 && top.weight === 1.5 && top.isDefaultWeight === false,
    'breakdown STUDENT_TOP20 درست است');
  ok(!!stu && stu.score === 2 && stu.responseCount === 1 && stu.weight === 1 && stu.isDefaultWeight === true,
    'breakdown STUDENT درست است (وزن پیش‌فرض)');
  ok(!!vice && vice.score === 5 && vice.responseCount === 1 && vice.weight === 1 && vice.isDefaultWeight === true,
    'breakdown VICE_EDU درست است');
}

console.log('\n۷) computeWeightedScore');
{
  ok(approx(computeWeightedScore([{ score: 4, weight: 1 }, { score: 2, weight: 3 }]), 2.5), 'میانگین وزنی ساده درست');
  ok(computeWeightedScore([]) === null, 'لیست خالی => null');
  ok(computeWeightedScore([{ score: Number.NaN, weight: 1 }]) === null, 'امتیاز نامعتبر => null');
  ok(approx(computeWeightedScore([{ score: 5, weight: 0 }, { score: 1, weight: 2 }]), 1), 'وزن صفر کنار گذاشته می‌شود (اثر ندارد)');
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
