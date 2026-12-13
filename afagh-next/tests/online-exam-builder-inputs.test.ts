/**
 * ورودیهای سازندهٔ آزمون: جدا شدن تاریخ/ساعت + نرمالسازی سؤال همانجا:
 *     npx tsx tests/online-exam-builder-inputs.test.ts
 */
import { splitJalaliDateTime, parseJalaliDateTime } from '../src/lib/online-exam-builder.ts';
import { normalizeBankQuestion } from '../src/lib/question-bank-core.ts';

let pass = 0;
let fail = 0;
const ok = (n: string, c: boolean) => { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.error(`  ✗ ${n}`); } };
const eq = (n: string, a: unknown, b: unknown) => ok(`${n} (${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b));

console.log('جداکردن تاریخ و ساعت');
{
  eq('رشتهٔ معمولی', splitJalaliDateTime('1405/10/20 09:00'), { date: '1405/10/20', time: '09:00' });
  eq('بدون ساعت', splitJalaliDateTime('1405/10/20'), { date: '1405/10/20', time: '' });
  eq('خالی', splitJalaliDateTime(''), { date: '', time: '' });
  eq('ترکیبِ دوباره همان تاریخِ معتبر است', parseJalaliDateTime('1405/10/20 09:00') != null, true);
  eq('جداکردن و بازترکیب', (() => {
    const p = splitJalaliDateTime('1405/10/20 09:00');
    return parseJalaliDateTime(`${p.date} ${p.time}`)?.toISOString() === parseJalaliDateTime('1405/10/20 09:00')?.toISOString();
  })(), true);
}

console.log('نرمالسازی سؤالِ جدید (همانجا)');
{
  const mcq = normalizeBankQuestion({
    type: 'MCQ_SINGLE', stem: 'پایتخت ایران کجاست؟', score: 2,
    options: [{ body: 'تهران', isCorrect: true }, { body: 'شیراز', isCorrect: false }],
  });
  ok('تکپاسخ معتبر', mcq.ok);
  eq('دو گزینه با برچسب A/B', mcq.ok ? mcq.options.map(o => o.label) : [], ['A', 'B']);
  eq('کلید CHOICE', mcq.ok ? mcq.key : null, { kind: 'CHOICE', correctLabels: ['A'] });

  const bad = normalizeBankQuestion({ type: 'MCQ_SINGLE', stem: 'سؤال؟', score: 1, options: [] });
  eq('بدون گزینه خطا', bad.ok, false);

  const essay = normalizeBankQuestion({ type: 'ESSAY', stem: 'مطلبی بنویسید.', score: 5 });
  eq('تشریحی → MANUAL', essay.ok ? essay.key : null, { kind: 'MANUAL' });

  const tf = normalizeBankQuestion({ type: 'TRUE_FALSE', stem: 'آیا ...؟', score: 1, answerKey: { kind: 'CHOICE', correctLabels: ['FALSE'] } });
  eq('درست/غلط → FALSE', tf.ok ? tf.key : null, { kind: 'CHOICE', correctLabels: ['FALSE'] });
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail ? 1 : 0);
