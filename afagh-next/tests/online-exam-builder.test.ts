/**
 * نگهبان سازندهٔ آزمون آنلاین:
 *     npx tsx tests/online-exam-builder.test.ts
 */
import {
  buildQuestionSnapshot, formatJalaliInput, parseJalaliDateTime, pickPoolCandidates,
  poolEligible, publishReadiness, validateExamSettings, type ExamSettingsInput, type PoolCandidate,
} from '../src/lib/online-exam-builder.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

console.log('\n۱) تاریخ شمسی');
eq('رفت و برگشت', formatJalaliInput(parseJalaliDateTime('1405/10/20 09:00')), '1405/10/20 09:00');
eq('ارقام فارسی', formatJalaliInput(parseJalaliDateTime('۱۴۰۵/۱۰/۲۰ ۰۹:۰۰')), '1405/10/20 09:00');
eq('ماه ۱۳ نامعتبر', parseJalaliDateTime('1405/13/01 09:00'), null);
eq('خالی → null', parseJalaliDateTime(''), null);
eq('بدون ساعت → 00:00', formatJalaliInput(parseJalaliDateTime('1405/10/20')), '1405/10/20 00:00');
eq('format خالی', formatJalaliInput(null), '');

const base: ExamSettingsInput = {
  title: 'پایان‌ترم پایگاه داده',
  examType: 'FINAL',
  deliveryMode: 'SCHEDULED',
  structureMode: 'LINEAR',
  gradingMode: 'AUTO',
  questionBehaviour: 'DEFERRED',
  gradingMethod: 'HIGHEST',
  startAtText: '1405/10/20 09:00',
  endAtText: '1405/10/20 11:00',
  durationMinutes: 90,
  graceSeconds: 60,
  attemptsAllowed: 1,
  passScore: 10,
  shuffleQuestions: true,
  shuffleOptions: true,
  questionsPerPage: 1,
  allowBackwardNav: true,
  allowReviewBeforeSubmit: true,
  lockdownLevel: 'BASIC',
  webcamRequired: false,
  resultPolicy: 'AFTER_PUBLISH',
  reviewPolicy: 'AFTER_CLOSE',
  gradeComponent: 'FINAL', gradeSyncMode: 'REPORT_ONLY',
  requireEduApproval: false,
  reviewMatrix: { closed: ['MARKS', 'CORRECT_ANSWER'] },
  levelCuts: [],
};

console.log('\n۲) اعتبارسنجی تنظیمات');
eq('پایه معتبر', validateExamSettings(base).ok, true);
{
  const r = validateExamSettings({ ...base, durationMinutes: 200 });
  eq('مدت > پنجره', r.ok, false);
  eq('پیام مدت', r.errors.some(e => e.includes('بزرگ‌تر')), true);
}
{
  const r = validateExamSettings({ ...base, startAtText: '1405/10/20 12:00' });
  eq('پایان قبل از شروع', r.ok, false);
}
{
  const r = validateExamSettings({ ...base, lockdownLevel: 'STRICT', webcamRequired: false });
  eq('STRICT بدون وب‌کم', r.ok, false);
  eq('پیام وب‌کم', r.errors.some(e => e.includes('وب‌کم')), true);
}
eq('عنوان کوتاه', validateExamSettings({ ...base, title: 'ا' }).ok, false);
eq('بازهٔ بازخورد نامعتبر', validateExamSettings({
  ...base, reviewMatrix: { closed: ['NOPE' as never] },
}).ok, false);

console.log('\n۲٫۵) برش تعیین سطح');
{
  const r = validateExamSettings({
    ...base,
    levelCuts: [
      { minPercent: 0, label: 'A1' },
      { minPercent: 60, label: 'B1' },
      { minPercent: 60, label: 'تکراری' },
    ],
  });
  eq('برش معتبر', r.ok, true);
  eq('مرتب نزولی و بدون تکرار', r.levelCuts, [
    { label: 'B1', minPercent: 60 },
    { label: 'A1', minPercent: 0 },
  ]);
  eq('برچسب خالی نامعتبر', validateExamSettings({
    ...base, levelCuts: [{ minPercent: 10, label: '  ' }],
  }).ok, false);
  eq('درصد خارج از بازه نامعتبر', validateExamSettings({
    ...base, levelCuts: [{ minPercent: 120, label: 'X' }],
  }).ok, false);
}

console.log('\n۳) snapshot');
{
  const snap = buildQuestionSnapshot(
    {
      id: 7, type: 'MCQ_SINGLE', stem: 'پایتخت؟', stemFormat: 'MARKDOWN',
      answerKeyJson: { kind: 'CHOICE', correctLabels: ['B'] },
      explanation: 'تهران', partialCreditMode: 'PROPORTIONAL',
    },
    [
      { label: 'A', body: 'شیراز', isCorrect: 0, matchKey: null },
      { label: 'B', body: 'تهران', isCorrect: 1, matchKey: null },
    ],
  );
  eq('نوع', snap.type, 'MCQ_SINGLE');
  eq('کلید', snap.answerKey, { kind: 'CHOICE', correctLabels: ['B'] });
  eq('گزینهٔ درست', snap.options?.filter(o => o.isCorrect).map(o => o.label), ['B']);
  eq('توضیح', snap.explanation, 'تهران');
}

console.log('\n۴) استخر تصادفی');
const candidates: PoolCandidate[] = [
  { id: 1, type: 'MCQ_SINGLE', difficulty: 1, topicTags: 'ریاضی, پایه', courseId: 10 },
  { id: 2, type: 'MCQ_SINGLE', difficulty: 2, topicTags: 'ریاضی', courseId: 10 },
  { id: 3, type: 'SHORT_ANSWER', difficulty: 3, topicTags: 'فیزیک', courseId: 10 },
  { id: 4, type: 'MCQ_SINGLE', difficulty: 5, topicTags: 'ریاضی', courseId: 11 },
  { id: 5, type: 'ESSAY', difficulty: 2, topicTags: 'فیزیک', courseId: 11 },
];
eq('فیلتر برچسب', poolEligible(candidates, { tagFilter: 'ریاضی', drawCount: 5 }).map(c => c.id), [1, 2, 4]);
eq('فیلتر نوع', poolEligible(candidates, { typeFilter: 'MCQ_SINGLE', drawCount: 5 }).map(c => c.id), [1, 2, 4]);
eq('فیلتر سختی', poolEligible(candidates, { difficultyMin: 2, difficultyMax: 3, drawCount: 5 }).map(c => c.id), [2, 3, 5]);
eq('حذف انتخاب‌شده‌ها', poolEligible(candidates, { drawCount: 5 }, new Set([1, 2])).map(c => c.id), [3, 4, 5]);

const many: PoolCandidate[] = Array.from({ length: 10 }, (_, i) => ({
  id: i + 1, type: 'MCQ_SINGLE', difficulty: 2, topicTags: 'x', courseId: 1,
}));
const a = pickPoolCandidates(many, { drawCount: 5 }, 'exam:1:pool:1').map(c => c.id);
const b = pickPoolCandidates(many, { drawCount: 5 }, 'exam:1:pool:1').map(c => c.id);
const c = pickPoolCandidates(many, { drawCount: 5 }, 'exam:1:pool:2').map(c => c.id);
eq('تعداد انتخاب', a.length, 5);
eq('همان seed ⇒ همان انتخاب', a, b);
eq('seed متفاوت ⇒ انتخاب متفاوت', a.join(',') === c.join(','), false);
eq('کمبود موجودی → همهٔ موجود', pickPoolCandidates(many.slice(0, 3), { drawCount: 5 }, 's').length, 3);

console.log('\n۵) آمادگی انتشار');
eq('بدون سؤال', publishReadiness({
  questionsCount: 0, totalScore: 0, pools: [], startAt: null, endAt: null, durationMinutes: 60,
}).some(e => e.includes('هیچ سؤال')), true);
eq('بارم صفر', publishReadiness({
  questionsCount: 3, totalScore: 0, pools: [], startAt: null, endAt: null, durationMinutes: 60,
}).some(e => e.includes('بارم')), true);
eq('استخر ناکافی', publishReadiness({
  questionsCount: 0, totalScore: 0,
  pools: [{ rule: { tagFilter: 'ریاضی', drawCount: 10 }, eligibleCount: 4 }],
  startAt: null, endAt: null, durationMinutes: 60,
}).some(e => e.includes('فقط 4')), true);
eq('سالم', publishReadiness({
  questionsCount: 5, totalScore: 10, pools: [],
  startAt: new Date('2026-01-01T05:30:00Z'), endAt: new Date('2026-01-01T07:30:00Z'), durationMinutes: 90,
}), []);
const tStart = new Date('2026-01-01T05:30:00Z');
const tEnd = new Date('2026-01-01T07:30:00Z');
eq('مجموع بارم ۱۸ با نمرهٔ کل ۲۰ ناهماهنگ است', publishReadiness({
  questionsCount: 5, totalScore: 18, pools: [], targetTotalScore: 20,
  startAt: tStart, endAt: tEnd, durationMinutes: 90,
}).some(e => e.includes('برابر نیست') && e.includes('20')), true);
eq('مجموع بارم ۲۰ با نمرهٔ کل ۲۰ سالم است', publishReadiness({
  questionsCount: 5, totalScore: 20, pools: [], targetTotalScore: 20,
  startAt: tStart, endAt: tEnd, durationMinutes: 90,
}), []);
eq('نمرهٔ کل ۰ = بدون بررسی', publishReadiness({
  questionsCount: 5, totalScore: 12, pools: [], targetTotalScore: 0,
  startAt: tStart, endAt: tEnd, durationMinutes: 90,
}), []);
eq('قاعدهٔ انتخاب تصادفی در مجموع بارم حساب می‌شود (10 + 5×2 = 20)', publishReadiness({
  questionsCount: 5, totalScore: 10, targetTotalScore: 20,
  pools: [{ rule: { tagFilter: 'ریاضی', drawCount: 5, scoreEach: 2 }, eligibleCount: 20 }],
  startAt: tStart, endAt: tEnd, durationMinutes: 90,
}), []);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
