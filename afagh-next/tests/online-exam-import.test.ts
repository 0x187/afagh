/**
 * نگهبان واردسازی انبوه بانک سؤال:
 *     npx tsx tests/online-exam-import.test.ts
 *
 * فایل نمونه با CSV ساخته می‌شود؛ همان مسیری که کاربر با «ذخیره به‌عنوان CSV»
 * یا اکسل طی می‌کند (پارس هر دو در `parseTabular` مشترک است).
 */
import { parseQuestionImport, questionDedupeKey } from '../src/lib/online-exam-import.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

const HEADERS = [
  'نوع سؤال', 'صورت سؤال', 'گزینه 1', 'گزینه 2', 'گزینه 3', 'گزینه 4',
  'پاسخ صحیح', 'پاسخ', 'تلورانس', 'جفت ها', 'ترتیب صحیح', 'بارم', 'نمره منفی',
  'سختی', 'برچسب ها', 'توضیح', 'وضعیت',
];

const ROWS: (string | number)[][] = [
  ['چندگزینه ای', 'پایتخت ایران کدام است؟', 'تهران', 'اصفهان', 'شیراز', '', 'B', '', '', '', '', 2, 0, 2, 'جغرافیا', 'پایتخت تهران است', 'APPROVED'],
  ['چندپاسخ', 'کدام موارد عدد اول هستند؟', '۲', '۳', '۴', '', '"A,C"', '', '', '', '', 2, 0, 3, 'ریاضی', '', ''],
  ['درست/غلط', 'زمین مسطح است', '', '', '', '', 'غلط', '', '', '', '', 1, 0, 1, '', '', ''],
  ['پاسخ کوتاه', 'نام روش تحقیق کیفی چیست؟', '', '', '', '', '', 'متد*|روش تحقیق', '', '', '', 2, 0, '', 'روش', '', ''],
  ['عددی', 'مقدار پی تقریبی', '', '', '', '', '', '3.14', '0.01', '', '', 2, 0, 2, 'ریاضی', '', ''],
  ['جورکردن', 'هر کشور را به پایتخت وصل کنید', '', '', '', '', '', '', '', 'ایران=تهران;فرانسه=پاریس', '', 3, 0, 2, '', '', ''],
  ['مرتب سازی', 'مراحل را مرتب کنید', '', '', '', '', '', '', '', '', 'جمع|تفریق|ضرب', 3, 0, 2, '', '', ''],
  ['تشریحی', 'توضیح دهید چرا', '', '', '', '', '', '', '', '', '', 4, 0, '', '', '', ''],
  ['توضیح', 'به سؤال بعد دقت کنید', '', '', '', '', '', '', '', '', '', 0, 0, '', '', '', ''],
  ['فلهای', 'سؤال نامعتبر', '', '', '', '', '', '', '', '', '', 1, '', '', '', '', ''],
  ['چندگزینه ای', 'بدون کلید', 'الف', 'ب', '', '', '', '', '', '', '', 1, '', '', '', '', ''],
  ['عددی', 'بدون پاسخ', '', '', '', '', '', '', '', '', '', 1, '', '', '', '', ''],
];

const csv = [HEADERS, ...ROWS].map(r => r.join(',')).join('\n');

console.log('\n۱) پارس کلی');
const res = parseQuestionImport('questions.csv', Buffer.from(csv, 'utf8'));
eq('شیت CSV', res.sheet, 'CSV');
eq('بدون خطای سرستون', res.headerErrors, []);
eq('تعداد سطر', res.total, 12);
eq('تعداد سالم', res.rows.filter(r => r.ok).length, 9);
eq('تعداد خطادار', res.rows.filter(r => !r.ok).length, 3);

console.log('\n۲) چندگزینه‌ای');
{
  const q = res.rows[0]?.question;
  eq('نوع', q?.type, 'MCQ_SINGLE');
  eq('بارم', q?.score, 2);
  eq('سختی', q?.difficulty, 2);
  eq('وضعیت', q?.status, 'APPROVED');
  eq('برچسب', q?.topicTags, 'جغرافیا');
  eq('گزینه‌ها', q?.options.map(o => o.label), ['A', 'B', 'C']);
  eq('کلید B', q?.answerKey, { kind: 'CHOICE', correctLabels: ['B'] });
  eq('گزینهٔ درست', q?.options.filter(o => o.isCorrect).map(o => o.label), ['B']);
}

console.log('\n۳) چندپاسخ');
{
  const q = res.rows[1]?.question;
  eq('نوع', q?.type, 'MCQ_MULTI');
  eq('کلید A,C', q?.answerKey, { kind: 'CHOICE', correctLabels: ['A', 'C'] });
  eq('دو گزینهٔ درست', q?.options.filter(o => o.isCorrect).length, 2);
}

console.log('\n۴) درست/غلط');
{
  const q = res.rows[2]?.question;
  eq('نوع', q?.type, 'TRUE_FALSE');
  eq('کلید FALSE', q?.answerKey, { kind: 'CHOICE', correctLabels: ['FALSE'] });
  eq('برچسب گزینه‌ها', q?.options.map(o => o.label), ['TRUE', 'FALSE']);
}

console.log('\n۵) پاسخ کوتاه و عددی');
{
  const s = res.rows[3]?.question;
  eq('پاسخ کوتاه', s?.answerKey, { kind: 'TEXT', accepted: ['متد*', 'روش تحقیق'] });
  const n = res.rows[4]?.question;
  eq('عددی', n?.answerKey, { kind: 'NUMERIC', accepted: [3.14], tolerance: 0.01 });
}

console.log('\n۶) جورکردن و مرتب‌سازی');
{
  const m = res.rows[5]?.question;
  eq('نوع', m?.type, 'MATCHING');
  eq('جفت‌ها با برچسب گزینه', m?.answerKey, { kind: 'MATCH', pairs: { A: 'تهران', B: 'پاریس' } });
  eq('متن چپ', m?.options.map(o => o.body), ['ایران', 'فرانسه']);

  const o = res.rows[6]?.question;
  eq('نوع', o?.type, 'ORDERING');
  eq('ترتیب', o?.answerKey, { kind: 'ORDER', order: ['A', 'B', 'C'] });
  eq('متن موارد', o?.options.map(x => x.body), ['جمع', 'تفریق', 'ضرب']);
}

console.log('\n۷) تشریحی و توضیح');
eq('تشریحی → MANUAL', res.rows[7]?.question?.answerKey, { kind: 'MANUAL' });
eq('توضیح → بدون کلید', res.rows[8]?.question?.answerKey, null);

console.log('\n۸) سطرهای خطادار');
eq('نوع ناشناخته', res.rows[9]?.ok, false);
eq('نوع ناشناخته پیام دارد', (res.rows[9]?.errors.length ?? 0) > 0, true);
eq('بدون کلید', res.rows[10]?.ok, false);
eq('بدون کلید پیام دارد', res.rows[10]?.errors.some(e => e.includes('پاسخ صحیح')), true);
eq('عددی بدون پاسخ', res.rows[11]?.ok, false);
eq('عددی بدون پاسخ پیام دارد', res.rows[11]?.errors.some(e => e.includes('عددی')), true);

console.log('\n۹) سرستون‌های ناقص');
{
  const bad = parseQuestionImport('bad.csv', Buffer.from('صورت سؤال,گزینه 1\nسؤال,الف', 'utf8'));
  eq('خطای نبود نوع', bad.headerErrors.some(e => e.includes('نوع سؤال')), true);
  eq('بدون سطر', bad.rows.length, 0);
}

console.log('\n۱۰) کلید تشخیص تکرار');
eq('نیم‌فاصله و فاصله یکسان',
  questionDedupeKey({ type: 'SHORT_ANSWER', stem: 'می‌شود' }),
  questionDedupeKey({ type: 'SHORT_ANSWER', stem: 'می شود' }));

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
