/**
 * نگهبان هستهٔ آزمون آنلاین — روی کد واقعی اجرا می‌شود:
 *     npx tsx tests/online-exam-core.test.ts
 *
 * چیزی که این‌جا قفل می‌شود، همان چیزی است که بعداً «نمره» و «زمان» را
 * تعیین می‌کند: پنجرهٔ تلاش، تصادفی‌سازی قطعی، نرمال‌سازی پاسخ فارسی،
 * تصحیح انواع سؤال، جمع نمره و ماشین حالت.
 */
import {
  aggregateAttempt, canTransition, computeExamWindow, hashSeed, isAnswerAccepted,
  isAttemptEditable, isReviewVisible, isTerminalStatus, normalizeAnswerText,
  parseNumericAnswer, pickAttemptScore, remainingMs, scoreChoice, scoreMatching,
  scoreNumeric, scoreOrdering, scoreShortAnswer, scoreTrueFalse, shuffleWithSeed,
} from '../src/lib/online-exam-core.ts';
import type { ReviewMatrix } from '../src/lib/online-exam-types.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

const at = (iso: string) => new Date(iso);

console.log('\n۱) پنجرهٔ تلاش');
{
  const w = computeExamWindow({ startedAt: at('2026-01-01T09:00:00Z'), durationMinutes: 90, graceSeconds: 60 });
  eq('۹۰ دقیقه → پایان ۱۰:۳۰', w.expiresAt.toISOString(), '2026-01-01T10:30:00.000Z');
  eq('grace ۶۰ثانیه → ۱۰:۳۱', w.graceEndsAt.toISOString(), '2026-01-01T10:31:00.000Z');
  eq('پاسخ در ۱۰:۳۰:۳۰ پذیرفته است', isAnswerAccepted(at('2026-01-01T10:30:30Z'), w), true);
  eq('پاسخ در ۱۰:۳۱:۰۱ رد می‌شود', isAnswerAccepted(at('2026-01-01T10:31:01Z'), w), false);
  eq('باقی‌مانده در ۱۰:۰۰ = ۳۰ دقیقه', remainingMs(at('2026-01-01T10:00:00Z'), w), 30 * 60_000);

  const capped = computeExamWindow({
    startedAt: at('2026-01-01T09:00:00Z'), durationMinutes: 120, endAt: at('2026-01-01T10:00:00Z'),
  });
  eq('پنجرهٔ آزمون زودتر از مدت، سقف است', capped.expiresAt.toISOString(), '2026-01-01T10:00:00.000Z');

  const extra = computeExamWindow({
    startedAt: at('2026-01-01T09:00:00Z'), durationMinutes: 60, extraTimePercent: 50,
  });
  eq('۵۰٪ زمان اضافه → ۹۰ دقیقه', extra.expiresAt.toISOString(), '2026-01-01T10:30:00.000Z');
}

console.log('\n۲) تصادفی‌سازی قطعی');
{
  const items = Array.from({ length: 20 }, (_, i) => `q${i + 1}`);
  const a = shuffleWithSeed(items, 'attempt:111:42');
  const b = shuffleWithSeed(items, 'attempt:111:42');
  const c = shuffleWithSeed(items, 'attempt:111:43');
  eq('همان seed ⇒ همان ترتیب', a, b);
  eq('seed متفاوت ⇒ ترتیب متفاوت', a.join(',') === c.join(','), false);
  eq('همهٔ عناصر حفظ می‌شوند', [...a].sort(), [...items].sort());
  eq('seed عددی پایدار است', hashSeed('abc'), hashSeed('abc'));
}

console.log('\n۳) نرمال‌سازی پاسخ فارسی');
eq('ی/ک عربی', normalizeAnswerText('دكترى'), normalizeAnswerText('دکتری'));
eq('نیم‌فاصله ≡ فاصله', normalizeAnswerText('می‌شود'), normalizeAnswerText('می شود'));
eq('ارقام فارسی', normalizeAnswerText('۱۲۳'), '123');
eq('اعراب حذف می‌شود', normalizeAnswerText('مُحَمَّد'), normalizeAnswerText('محمد'));
eq('نگارش با نشانه', normalizeAnswerText('  پاسخ، درست!  '), 'پاسخ درست');
eq('عدد با هزارگان فارسی', parseNumericAnswer('۱٬۲۵۰'), 1250);
eq('اعشار فارسی', parseNumericAnswer('۲٫۵'), 2.5);
eq('ورودی نامعتبر → null', parseNumericAnswer('abc'), null);

console.log('\n۴) چندگزینه‌ای');
eq('تک‌پاسخ درست', scoreChoice({
  multiple: false, correctLabels: ['B'], selected: ['B'], score: 2,
}), { score: 2, correct: true });
eq('تک‌پاسخ غلط با نمرهٔ منفی', scoreChoice({
  multiple: false, correctLabels: ['B'], selected: ['A'], score: 2, negativeScore: 0.5,
}), { score: -0.5, correct: false });
eq('بدون پاسخ → صفر و بدون منفی', scoreChoice({
  multiple: false, correctLabels: ['B'], selected: [], score: 2, negativeScore: 0.5,
}), { score: 0, correct: null });
eq('چندپاسخ نسبی: ۱ از ۲', scoreChoice({
  multiple: true, correctLabels: ['A', 'B'], selected: ['A'], score: 2, partialCreditMode: 'PROPORTIONAL',
}), { score: 1, correct: false });
eq('چندپاسخ نسبی: یک درست + یک غلط → صفر', scoreChoice({
  multiple: true, correctLabels: ['A', 'B'], selected: ['A', 'C'], score: 2, partialCreditMode: 'PROPORTIONAL',
}), { score: 0, correct: false });
eq('چندپاسخ per-correct بدون جریمهٔ غلط', scoreChoice({
  multiple: true, correctLabels: ['A', 'B'], selected: ['A', 'C'], score: 2, partialCreditMode: 'PER_CORRECT',
}), { score: 1, correct: false });
eq('چندپاسخ همه‌یا هیچ', scoreChoice({
  multiple: true, correctLabels: ['A', 'B'], selected: ['A'], score: 2, partialCreditMode: 'ALL_OR_NOTHING',
}), { score: 0, correct: false });

console.log('\n۵) درست/غلط و عددی');
eq('درست/غلط درست', scoreTrueFalse({ correct: true, answer: 'درست', score: 1 }), { score: 1, correct: true });
eq('درست/غلط غلط', scoreTrueFalse({ correct: true, answer: false, score: 1 }), { score: 0, correct: false });
eq('درست/غلط بدون پاسخ', scoreTrueFalse({ correct: true, answer: null, score: 1 }), { score: 0, correct: null });
eq('عددی با تلورانس', scoreNumeric({
  accepted: [3.14], tolerance: 0.01, answer: '۳٫۱۴۵', score: 2,
}), { score: 2, correct: true });
eq('عددی خارج تلورانس', scoreNumeric({
  accepted: [3.14], tolerance: 0.01, answer: '3.2', score: 2,
}), { score: 0, correct: false });

console.log('\n۶) پاسخ کوتاه با wildcard');
eq('تطبیق دقیق نرمال‌شده', scoreShortAnswer({
  accepted: ['متدولوژی'], answer: ' متدولوژي ', score: 2,
}), { score: 2, correct: true });
eq('الگوی *', scoreShortAnswer({
  accepted: ['متد*'], answer: 'متدولوژی تحقیق', score: 2,
}), { score: 2, correct: true });
eq('پاسخ خالی', scoreShortAnswer({ accepted: ['x'], answer: '', score: 2 }), { score: 0, correct: null });

console.log('\n۷) جورکردن و مرتب‌سازی');
eq('جورکردن ۲ از ۳', scoreMatching({
  pairs: { a: '۱', b: '۲', c: '۳' }, answer: { a: '۱', b: 'x', c: '۳' }, score: 3,
}), { score: 2, correct: false });
eq('جورکردن کامل', scoreMatching({
  pairs: { a: '۱', b: '۲' }, answer: { a: '۱', b: '۲' }, score: 3,
}), { score: 3, correct: true });
eq('مرتب‌سازی ۱ از ۳', scoreOrdering({
  order: ['x', 'y', 'z'], answer: ['x', 'z', 'y'], score: 3,
}), { score: 1, correct: false });

console.log('\n۸) جمع نمرهٔ تلاش');
{
  const agg = aggregateAttempt([
    { questionId: 1, max: 2, score: 2, needsManual: false },
    { questionId: 2, max: 2, score: null, needsManual: true },
    { questionId: 3, max: 2, score: -1, needsManual: false },
  ]);
  eq('جمع = ۱ از ۶', [agg.score, agg.max], [1, 6]);
  eq('درصد = ۱۶٫۶۷', agg.percentage, 16.67);
  eq('نیازمند تصحیح دستی', agg.needsManual, true);
  eq('تصحیح خودکار کامل نیست', agg.autoComplete, false);

  const zero = aggregateAttempt([{ questionId: 1, max: 2, score: -2, needsManual: false }]);
  eq('کف نمرهٔ کل صفر است', zero.score, 0);
}

console.log('\n۹) روش نمرهٔ چند تلاش');
eq('بالاترین', pickAttemptScore('HIGHEST', [10, 14, null]), 14);
eq('میانگین', pickAttemptScore('AVERAGE', [10, 14, null]), 12);
eq('اولین', pickAttemptScore('FIRST', [10, 14]), 10);
eq('آخرین', pickAttemptScore('LAST', [10, 14]), 14);
eq('همه خالی → null', pickAttemptScore('HIGHEST', [null, null]), null);

console.log('\n۱۰) ماشین حالت');
eq('CREATED → IN_PROGRESS', canTransition('CREATED', 'IN_PROGRESS'), true);
eq('CREATED → PUBLISHED ممنوع', canTransition('CREATED', 'PUBLISHED'), false);
eq('SUBMITTING → IN_PROGRESS (rollback خطا)', canTransition('SUBMITTING', 'IN_PROGRESS'), true);
eq('PUBLISHED پایانی است', isTerminalStatus('PUBLISHED'), true);
eq('VOIDED پایانی است', isTerminalStatus('VOIDED'), true);
eq('فقط IN_PROGRESS قابل ویرایش', isAttemptEditable('IN_PROGRESS'), true);
eq('SUBMITTED قابل ویرایش نیست', isAttemptEditable('SUBMITTED'), false);

console.log('\n۱۱) ماتریس بازخورد');
{
  const matrix: ReviewMatrix = { closed: ['MARKS', 'CORRECT_ANSWER'] };
  eq('نمره پس از بسته‌شدن دیده می‌شود', isReviewVisible(matrix, 'closed', 'MARKS'), true);
  eq('بازخورد سؤال پس از بسته‌شدن پنهان است', isReviewVisible(matrix, 'closed', 'FEEDBACK'), false);
  eq('در حین آزمون هیچ‌چیز', isReviewVisible(matrix, 'during', 'MARKS'), false);
  eq('نبود ماتریس ⇒ fail-closed', isReviewVisible(null, 'closed', 'MARKS'), false);
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
