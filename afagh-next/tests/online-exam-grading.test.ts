/**
 * نگهبان تصحیح آزمون آنلاین:
 *     npx tsx tests/online-exam-grading.test.ts
 */
import { gradeAttempt, gradeQuestion } from '../src/lib/online-exam-grading.ts';
import type { QuestionSnapshot, StudentAnswer } from '../src/lib/online-exam-types.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

const snap = (s: Partial<QuestionSnapshot> & Pick<QuestionSnapshot, 'type'>): QuestionSnapshot => ({
  stem: 'سؤال نمونه', ...s,
});

console.log('\n۱) چندگزینه‌ای');
{
  const single = snap({ type: 'MCQ_SINGLE', answerKey: { kind: 'CHOICE', correctLabels: ['B'] } });
  eq('تک‌پاسخ درست', gradeQuestion({
    snapshot: single, answer: { kind: 'CHOICE', selected: ['B'] }, maxScore: 2,
  }), { score: 2, needsManual: false, correct: true });
  eq('تک‌پاسخ غلط', gradeQuestion({
    snapshot: single, answer: { kind: 'CHOICE', selected: ['A'] }, maxScore: 2,
  }), { score: 0, needsManual: false, correct: false });
  eq('بی‌پاسخ', gradeQuestion({ snapshot: single, answer: null, maxScore: 2 }),
    { score: 0, needsManual: false, correct: null });

  const multi = snap({
    type: 'MCQ_MULTI', partialCreditMode: 'PROPORTIONAL',
    answerKey: { kind: 'CHOICE', correctLabels: ['A', 'B'] },
  });
  eq('چندپاسخ ۱ از ۲', gradeQuestion({
    snapshot: multi, answer: { kind: 'CHOICE', selected: ['A'] }, maxScore: 2,
  }), { score: 1, needsManual: false, correct: false });
  eq('چندپاسخ کامل', gradeQuestion({
    snapshot: multi, answer: { kind: 'CHOICE', selected: ['A', 'B'] }, maxScore: 2,
  }), { score: 2, needsManual: false, correct: true });
}

console.log('\n۲) درست/غلط');
{
  const tf = snap({ type: 'TRUE_FALSE', answerKey: { kind: 'CHOICE', correctLabels: ['TRUE'] } });
  eq('درست', gradeQuestion({
    snapshot: tf, answer: { kind: 'CHOICE', selected: ['TRUE'] }, maxScore: 1,
  }), { score: 1, needsManual: false, correct: true });
  eq('غلط', gradeQuestion({
    snapshot: tf, answer: { kind: 'CHOICE', selected: ['FALSE'] }, maxScore: 1,
  }), { score: 0, needsManual: false, correct: false });
  eq('بی‌پاسخ', gradeQuestion({ snapshot: tf, answer: null, maxScore: 1 }),
    { score: 0, needsManual: false, correct: null });
}

console.log('\n۳) پاسخ کوتاه');
{
  const q = snap({ type: 'SHORT_ANSWER', answerKey: { kind: 'TEXT', accepted: ['متد*', 'روش تحقیق'] } });
  eq('wildcard + نرمال‌سازی', gradeQuestion({
    snapshot: q, answer: { kind: 'TEXT', text: ' متدولوژي ' }, maxScore: 2,
  }), { score: 2, needsManual: false, correct: true });
  eq('پاسخ غلط', gradeQuestion({
    snapshot: q, answer: { kind: 'TEXT', text: 'آزمایش' }, maxScore: 2,
  }), { score: 0, needsManual: false, correct: false });
}

console.log('\n۴) عددی');
{
  const q = snap({ type: 'NUMERICAL', answerKey: { kind: 'NUMERIC', accepted: [3.14], tolerance: 0.01 } });
  eq('تلورانس + رقم فارسی', gradeQuestion({
    snapshot: q, answer: { kind: 'NUMERIC', value: '۳٫۱۴۵' }, maxScore: 2,
  }), { score: 2, needsManual: false, correct: true });
  eq('خارج تلورانس', gradeQuestion({
    snapshot: q, answer: { kind: 'NUMERIC', value: '3.2' }, maxScore: 2,
  }), { score: 0, needsManual: false, correct: false });
}

console.log('\n۵) جورکردن و مرتب‌سازی');
{
  const m = snap({ type: 'MATCHING', answerKey: { kind: 'MATCH', pairs: { A: '۱', B: '۲' } } });
  eq('جورکردن ۱ از ۲', gradeQuestion({
    snapshot: m, answer: { kind: 'MATCH', pairs: { A: '۱', B: 'x' } }, maxScore: 2,
  }), { score: 1, needsManual: false, correct: false });

  const o = snap({ type: 'ORDERING', answerKey: { kind: 'ORDER', order: ['A', 'B', 'C'] } });
  eq('مرتب‌سازی ۱ از ۳ (تنها جایگاه اول درست است)', gradeQuestion({
    snapshot: o, answer: { kind: 'ORDER', order: ['A', 'C', 'B'] }, maxScore: 3,
  }), { score: 1, needsManual: false, correct: false });
}

console.log('\n۶) تشریحی و انواع پیاده‌نشده');
{
  const essay = snap({ type: 'ESSAY', answerKey: { kind: 'MANUAL' } });
  eq('تشریحی → تصحیح دستی', gradeQuestion({
    snapshot: essay, answer: { kind: 'TEXT', text: 'پاسخ من' }, maxScore: 4,
  }), { score: null, needsManual: true, correct: null });
  eq('تشریحی بی‌پاسخ هم دستی است', gradeQuestion({ snapshot: essay, answer: null, maxScore: 4 }),
    { score: null, needsManual: true, correct: null });

  const desc = snap({ type: 'DESCRIPTION' });
  eq('توضیح → صفر و بدون تصحیح', gradeQuestion({ snapshot: desc, answer: null, maxScore: 0 }),
    { score: 0, needsManual: false, correct: null });

  const cloze = snap({ type: 'CLOZE' });
  eq('Cloze فعلاً دستی (نه صفر بی‌صدا)', gradeQuestion({
    snapshot: cloze, answer: { kind: 'TEXT', text: 'x' }, maxScore: 2,
  }), { score: null, needsManual: true, correct: null });
}

console.log('\n۷) جمع تلاش');
{
  const r = gradeAttempt(
    [
      { questionId: 1, snapshot: snap({ type: 'MCQ_SINGLE', answerKey: { kind: 'CHOICE', correctLabels: ['A'] } }), maxScore: 2 },
      { questionId: 2, snapshot: snap({ type: 'ESSAY', answerKey: { kind: 'MANUAL' } }), maxScore: 4 },
    ],
    new Map<number, StudentAnswer>([[1, { kind: 'CHOICE', selected: ['A'] }]]),
  );
  eq('نمرهٔ خودکار ۲ از ۶', [r.score, r.max], [2, 6]);
  eq('درصد ۳۳٫۳۳', r.percentage, 33.33);
  eq('نیازمند دستی', r.needsManual, true);
  eq('autoComplete=false', r.autoComplete, false);
  eq('تعداد ردیف', r.items.length, 2);
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
