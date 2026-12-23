/**
 * نگهبان آماده‌سازی سؤال برای دانشجو:
 *     npx tsx tests/online-exam-attempt.test.ts
 *
 * مهم‌ترین تست: هیچ کلید پاسخی در خروجی دانشجو نباشد.
 */
import {
  buildRenderMap, isAnswerEmpty, isValidAnswerShape, resolveMatchAnswer, sanitizeQuestion,
} from '../src/lib/online-exam-attempt.ts';
import type { QuestionSnapshot, StudentAnswer } from '../src/lib/online-exam-types.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

const mcq: QuestionSnapshot = {
  type: 'MCQ_SINGLE', stem: '۲+۲ چند است؟', stemFormat: 'MARKDOWN',
  options: [
    { label: 'A', body: '۳', isCorrect: false },
    { label: 'B', body: '۴', isCorrect: true },
    { label: 'C', body: '۵', isCorrect: false },
  ],
  answerKey: { kind: 'CHOICE', correctLabels: ['B'] },
  explanation: 'جمع ساده',
};

console.log('\n۱) بدون نشت کلید');
{
  const render = buildRenderMap(mcq, { shuffleOptions: false, seed: 's1' });
  const student = sanitizeQuestion(mcq, render);
  const json = JSON.stringify(student);
  eq('answerKey نیست', json.includes('answerKey'), false);
  eq('isCorrect نیست', json.includes('isCorrect'), false);
  eq('explanation نیست', json.includes('explanation'), false);
  eq('همهٔ گزینه‌ها هستند', student.options.length, 3);
  eq('بدون ترتیب تصادفی، ترتیب اصلی', render.optionOrder, ['A', 'B', 'C']);
}

console.log('\n۲) تصادفی‌سازی گزینه‌ها');
{
  const r1 = buildRenderMap(mcq, { shuffleOptions: true, seed: 'seed-1' });
  const r2 = buildRenderMap(mcq, { shuffleOptions: true, seed: 'seed-1' });
  eq('قطعی', r1.optionOrder, r2.optionOrder);
  const s1 = sanitizeQuestion(mcq, r1);
  eq('متن‌ها همراه با گزینه‌ها می‌مانند', s1.options.length, 3);
}

console.log('\n۳) جورکردن');
{
  const match: QuestionSnapshot = {
    type: 'MATCHING', stem: 'کشور ↔ پایتخت',
    options: [
      { label: 'A', body: 'ایران', isCorrect: false, matchKey: 'تهران' },
      { label: 'B', body: 'فرانسه', isCorrect: false, matchKey: 'پاریس' },
      { label: 'C', body: 'ژاپن', isCorrect: false, matchKey: 'توکیو' },
    ],
    answerKey: { kind: 'MATCH', pairs: { A: 'تهران', B: 'پاریس', C: 'توکیو' } },
  };
  const render = buildRenderMap(match, { shuffleOptions: false, seed: 's2' });
  const student = sanitizeQuestion(match, render);
  const json = JSON.stringify(student);
  eq('matchKey leaked نیست', json.includes('matchKey'), false);
  eq('پایتخت‌ها به‌شکل هدف‌اند', (student.targets ?? []).length, 3);
  eq('نقشهٔ کامل هدف', Object.keys(render.targetKey ?? {}).length, 3);
  eq('هر هدف یک متن', new Set(Object.values(render.targetKey ?? {})).size, 3);

  const resolved = resolveMatchAnswer({ kind: 'MATCH', pairs: { A: 'T1', B: 'T2' } }, render);
  eq('تبدیل هدف به متن', resolved, { kind: 'MATCH', pairs: { A: render.targetKey?.T1, B: render.targetKey?.T2 } });
}

console.log('\n۴) مرتب‌سازی');
{
  const order: QuestionSnapshot = {
    type: 'ORDERING', stem: 'مرتب کنید',
    options: [
      { label: 'A', body: 'الف' }, { label: 'B', body: 'ب' }, { label: 'C', body: 'ج' },
    ],
    answerKey: { kind: 'ORDER', order: ['A', 'B', 'C'] },
  };
  const render = buildRenderMap(order, { shuffleOptions: false, seed: 'x7' });
  eq('مرتب‌سازی همیشه به‌هم‌ریخته است', (render.optionOrder ?? []).join('|') !== 'A|B|C', true);
  eq('همهٔ موارد', (render.optionOrder ?? []).length, 3);
  const student = sanitizeQuestion(order, render);
  eq('بدون ترتیب درست', JSON.stringify(student).includes('"order"'), false);
}

console.log('\n۵) پاسخ خالی');
const empty: StudentAnswer | null = null;
eq('null خالی است', isAnswerEmpty(empty), true);
eq('بی‌انتخاب', isAnswerEmpty({ kind: 'CHOICE', selected: [] }), true);
eq('متن خالی', isAnswerEmpty({ kind: 'TEXT', text: '  ' }), true);
eq('متن پر', isAnswerEmpty({ kind: 'TEXT', text: 'x' }), false);
eq('جورکردن خالی', isAnswerEmpty({ kind: 'MATCH', pairs: { A: '', B: '' } }), true);

console.log('\n۶) شکل پاسخ');
eq('shape درست', isValidAnswerShape({ kind: 'CHOICE', selected: ['A'] }), true);
eq('گزینهٔ طولانی رد', isValidAnswerShape({ kind: 'CHOICE', selected: ['x'.repeat(50)] }), false);
eq('عدد بلند رد', isValidAnswerShape({ kind: 'NUMERIC', value: 'x'.repeat(100) }), false);
eq('متن بزرگ رد', isValidAnswerShape({ kind: 'TEXT', text: 'x'.repeat(20001) }), false);
eq('نوع ناشناخته رد', isValidAnswerShape({ kind: 'HACK' }), false);
eq('بدون شکل رد', isValidAnswerShape('TEXT'), false);

eq('FILE با فایل‌ها', isValidAnswerShape({ kind: 'FILE', files: [{ id: 'exam-answers/1/2/x.jpg', name: 'x.jpg' }] }), true);
eq('FILE با متن', isValidAnswerShape({ kind: 'FILE', text: 'پاسخ متنی' }), true);
eq('FILE با بیش از ۵ فایل رد', isValidAnswerShape({
  kind: 'FILE', files: Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, name: 'x' })),
}), false);
eq('FILE با شناسهٔ بلند رد', isValidAnswerShape({ kind: 'FILE', fileId: 'x'.repeat(300) }), false);
eq('FILE خالی با متن خالی', isAnswerEmpty({ kind: 'FILE', text: '' }), true);
eq('FILE با فایل', isAnswerEmpty({ kind: 'FILE', files: [{ id: 'a', name: 'b' }] }), false);
eq('FILE با متن', isAnswerEmpty({ kind: 'FILE', text: 'پاسخ' }), false);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
