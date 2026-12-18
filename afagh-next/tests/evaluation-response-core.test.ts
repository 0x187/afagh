import {
  clampEvaluationScore,
  dimensionsByTarget,
  EVALUATION_DIMENSIONS,
  EVALUATION_FORM_DEFS,
  EVALUATION_OPTION_LABELS,
  evaluationDimensionByKey,
  formDefByTarget,
  isEvaluationDimensionKey,
  isEvaluationPayloadObject,
  isLegacyEvaluationResponseRow,
  normalizeEvaluationPayload,
  optionLabelsForScale,
  parseLegacyEvaluationTextAnswer,
} from '../src/lib/evaluation-response-core';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
}
function eq(name: string, a: unknown, b: unknown) {
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (same) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n    expected=${JSON.stringify(b)}\n    actual=${JSON.stringify(a)}`); }
}

console.log('evaluation-response-core');

// ── ابعاد و فرم‌ها ──
eq('۸ بُعد ارزشیابی تعریف شده', EVALUATION_DIMENSIONS.length, 8);
eq('ابعاد فرم استاد ۴ مورد', dimensionsByTarget('PROFESSOR').length, 4);
eq('ابعاد فرم کلاس ۴ مورد', dimensionsByTarget('CLASSROOM').length, 4);
ok('هر بُعد axisLabel یکتا دارد', new Set(EVALUATION_DIMENSIONS.map(d => d.axisLabel)).size === 8);
ok('هر بُعد targetType معتبر دارد', EVALUATION_DIMENSIONS.every(d => d.targetType === 'PROFESSOR' || d.targetType === 'CLASSROOM'));
eq('دو فرم استاندارد', EVALUATION_FORM_DEFS.map(f => f.targetType), ['PROFESSOR', 'CLASSROOM']);
eq('فرم استاد سؤال متنی دارد', !!formDefByTarget('PROFESSOR').textQuestion, true);
eq('فرم کلاس سؤال متنی ندارد', formDefByTarget('CLASSROOM').textQuestion, undefined);

// ── مقیاس ۱..۵ ──
eq('پنج گزینهٔ مقیاس', optionLabelsForScale().length, 5);
eq('امتیاز گزینه‌ها ۱..۵', optionLabelsForScale().map(o => o.scoreValue), [1, 2, 3, 4, 5]);
ok('برچسب همهٔ گزینه‌ها غیرخالی', optionLabelsForScale().every(o => typeof o.label === 'string' && o.label.length > 0));
ok('برچسب‌های unique', new Set(optionLabelsForScale().map(o => o.label)).size === 5);
ok('برچسب‌های ۱..۵ تعریف شده', [1, 2, 3, 4, 5].every(s => typeof EVALUATION_OPTION_LABELS[s] === 'string'));

// ── clamp امتیاز ──
eq('عدد معتبر بدون تغییر', clampEvaluationScore(4), 4);
eq('بزرگ‌تر از ۵ → ۵', clampEvaluationScore(9), 5);
eq('کوچک‌تر از ۱ → ۱', clampEvaluationScore(-2), 1);
eq('اعشار به نزدیک‌ترین عدد صحیح', clampEvaluationScore(4.6), 5);
eq('ورودی NaN → ۳', clampEvaluationScore('نامعتبر'), 3);
eq('undefined → ۳', clampEvaluationScore(undefined), 3);

// ── نرمال‌سازی payload ──
const normalized = normalizeEvaluationPayload({
  profMastery: 5,
  profTeachingSkill: 10,
  profDiscipline: 0,
  profRespect: 4.4,
  roomProjector: 1,
  roomAirCondition: 2,
  roomLighting: '3',
  roomCleanliness: 'x',
  comment: '  متن نظر دانشجو  ',
});
eq('نمرات نرمال‌شده', normalized.scores, {
  profMastery: 5,
  profTeachingSkill: 5,
  profDiscipline: 1,
  profRespect: 4,
  roomProjector: 1,
  roomAirCondition: 2,
  roomLighting: 3,
  roomCleanliness: 3,
});
eq('نظر متنی trim شده', normalized.comment, 'متن نظر دانشجو');
eq('نظر بیش‌ازحد طولانی بریده می‌شود', normalizeEvaluationPayload({ comment: 'ا'.repeat(5000) }).comment.length, 2000);
eq('بدون نظر → رشتهٔ خالی', normalizeEvaluationPayload({}).comment, '');
eq('payload خالی همهٔ نمرات را ۳ می‌کند', Object.values(normalizeEvaluationPayload({}).scores).every(v => v === 3), true);

// ── اعتبارسنجی نوع payload ──
ok('شیء ساده معتبر است', isEvaluationPayloadObject({ profMastery: 5 }));
ok('null نامعتبر است', !isEvaluationPayloadObject(null));
ok('آرایه نامعتبر است', !isEvaluationPayloadObject([]));
ok('عدد نامعتبر است', !isEvaluationPayloadObject(12));
ok('رشته نامعتبر است', !isEvaluationPayloadObject('payload'));

// ── بازسازی ردیف‌های قدیمی (textAnswer) ──
eq('کلید بُعد شناخته‌شده معتبر است', isEvaluationDimensionKey('profMastery'), true);
eq('کلید ناشناخته بُعد نیست', isEvaluationDimensionKey('evilKey'), false);
eq('بُعد با کلید بازیابی می‌شود', evaluationDimensionByKey('roomLighting').targetType, 'CLASSROOM');

eq('امتیاز سادهٔ قدیمی', parseLegacyEvaluationTextAnswer('profMastery=4'), { kind: 'SCORE', key: 'profMastery', score: 4 });
eq('امتیاز با فاصله trim می‌شود', parseLegacyEvaluationTextAnswer('  profRespect = 5  '), { kind: 'SCORE', key: 'profRespect', score: 5 });
eq('امتیاز خارج از بازه clamp می‌شود (بالا)', parseLegacyEvaluationTextAnswer('roomProjector=99'), { kind: 'SCORE', key: 'roomProjector', score: 5 });
eq('امتیاز خارج از بازه clamp می‌شود (پایین)', parseLegacyEvaluationTextAnswer('roomProjector=-3'), { kind: 'SCORE', key: 'roomProjector', score: 1 });
eq('امتیاز اعشاری گرد می‌شود', parseLegacyEvaluationTextAnswer('profDiscipline=4.6'), { kind: 'SCORE', key: 'profDiscipline', score: 5 });

eq('نظر خام پس از comment= حفظ می‌شود', parseLegacyEvaluationTextAnswer('comment=استاد عالی بود'), { kind: 'COMMENT', comment: 'استاد عالی بود' });
eq('نظر دارای = بریده نمی‌شود', parseLegacyEvaluationTextAnswer('comment=a=b=c'), { kind: 'COMMENT', comment: 'a=b=c' });
eq('نظر خالی نامعتبر است', parseLegacyEvaluationTextAnswer('comment=   '), null);

eq('کلید ناشناخته پذیرفته نمی‌شود', parseLegacyEvaluationTextAnswer('otherKey=4'), null);
eq('امتیاز غیرعددی پذیرفته نمی‌شود', parseLegacyEvaluationTextAnswer('profMastery=abc'), null);
eq('رشتهٔ بدون = پذیرفته نمی‌شود', parseLegacyEvaluationTextAnswer('profMastery'), null);
eq('رشتهٔ خالی نامعتبر است', parseLegacyEvaluationTextAnswer(''), null);
eq('null نامعتبر است', parseLegacyEvaluationTextAnswer(null), null);
eq('عدد نامعتبر است', parseLegacyEvaluationTextAnswer(12), null);

eq('ردیف بدون پیوند ساختاریافته قدیمی است', isLegacyEvaluationResponseRow({ questionId: null, periodId: null, selectedOptionId: null }), true);
eq('ردیف دارای questionId قدیمی نیست', isLegacyEvaluationResponseRow({ questionId: 3, periodId: null, selectedOptionId: null }), false);
eq('ردیف دارای periodId قدیمی نیست', isLegacyEvaluationResponseRow({ questionId: null, periodId: 2, selectedOptionId: null }), false);
eq('ردیف دارای selectedOptionId قدیمی نیست', isLegacyEvaluationResponseRow({ questionId: null, periodId: null, selectedOptionId: 5 }), false);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
