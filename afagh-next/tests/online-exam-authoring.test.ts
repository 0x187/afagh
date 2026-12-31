/**
 * نگهبان موتور طرح سؤال — including the exact Tab-pasted line from the UI report:
 *     npx tsx tests/online-exam-authoring.test.ts
 */
import { emptyDraft, normalizeDelimiterLine, parseBulkLine, validateDraft, buildDraftsXlsx } from '../src/lib/online-exam-authoring.ts';
import { parseQuestionImport } from '../src/lib/online-exam-import.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

const LINE = 'پایتخت ایران کدام است؟\tتهران\tاصفهان\tشیراز\tتبریز\tA';

console.log('\n۱) خط چسبانده‌شده با Tab واقعی (گزارش تصویر کاربر)');
{
  const d = parseBulkLine(LINE, 'MCQ_SINGLE', '\t', emptyDraft());
  eq('صورت سؤال', d.stem, 'پایتخت ایران کدام است؟');
  eq('گزینه‌ها', d.options, ['تهران', 'اصفهان', 'شیراز', 'تبریز']);
  eq('کلید', d.correct, 'A');
  eq('بدون خطای اعتبارسنجی', validateDraft(d), []);
}

console.log('\n۲) Tab کپی‌شده به ⇥ یا چند فاصله');
for (const [name, sep] of [['نشان ⇥', '\u21E5'], ['دو فاصله', '  ']] as const) {
  const line = LINE.replace(/\t/g, sep);
  const d = parseBulkLine(line, 'MCQ_SINGLE', '\t', emptyDraft());
  eq(`${name} → ۴ گزینه و کلید A`, [d.options, d.correct, validateDraft(d)], [
    ['تهران', 'اصفهان', 'شیراز', 'تبریز'], 'A', [],
  ]);
}

console.log('\n۳) جداکنندهٔ ویرگول و انواع دیگر');
{
  const d = parseBulkLine('واحد نیرو؟,نیوتن|Newton', 'SHORT_ANSWER', ',', emptyDraft());
  eq('پاسخ کوتاه', [d.stem, d.answer, validateDraft(d)], ['واحد نیرو؟', 'نیوتن|Newton', []]);
  const e = parseBulkLine('تشریحی بدهید', 'ESSAY', '\t', emptyDraft());
  eq('تشریحی', [e.stem, validateDraft(e)], ['تشریحی بدهید', []]);
}

console.log('\n۴) رفت‌وبرگشت کامل به پارس سرور');
{
  const d = parseBulkLine(LINE, 'MCQ_SINGLE', '\t', emptyDraft());
  d.course = '۱۲۰۳۴';
  d.courseGroup = '۱۲';
  const buf = Buffer.from(buildDraftsXlsx([d]));
  const res = parseQuestionImport('authored.xlsx', buf);
  eq('بدون خطای سرستون', res.headerErrors, []);
  eq('۱ سطر سالم', res.rows.filter(r => r.ok).length, 1);
  eq('نوع MCQ_SINGLE', res.rows[0]?.question?.type, 'MCQ_SINGLE');
  eq('کلید A', res.rows[0]?.question?.answerKey, { kind: 'CHOICE', correctLabels: ['A'] });
  eq('۴ گزینه', res.rows[0]?.question?.options.map(o => o.body), ['تهران', 'اصفهان', 'شیراز', 'تبریز']);
  eq('کد درس و کد گروه حفظ می‌شوند',
    [res.rows[0]?.question?.courseRef, res.rows[0]?.question?.courseGroupRef], ['۱۲۰۳۴', '۱۲']);
}

console.log('\n۴ب) سؤال شش‌گزینه‌ای');
{
  const line = ['کدام شهر پایتخت است؟', 'تهران', 'اصفهان', 'شیراز', 'تبریز', 'مشهد', 'قم', 'E'].join('\t');
  const d = parseBulkLine(line, 'MCQ_SINGLE', '\t', emptyDraft());
  eq('۶ گزینه', d.options, ['تهران', 'اصفهان', 'شیراز', 'تبریز', 'مشهد', 'قم']);
  eq('کلید E', d.correct, 'E');
  eq('بدون خطای اعتبارسنجی', validateDraft(d), []);
  const res = parseQuestionImport('authored6.xlsx', Buffer.from(buildDraftsXlsx([d])));
  eq('۶ گزینه در پارس سرور', res.rows[0]?.question?.options.length, 6);
  eq('کلید E در پارس سرور', res.rows[0]?.question?.answerKey, { kind: 'CHOICE', correctLabels: ['E'] });
}

console.log('\n۴پ) کلید گزینه با حروف فارسی (الف..ز)');
{
  const faLine = ['پایتخت ایران کدام است؟', 'تهران', 'اصفهان', 'شیراز', 'تبریز', 'ب'].join('\t');
  const d = parseBulkLine(faLine, 'MCQ_SINGLE', '\t', emptyDraft());
  eq('کلید فارسی «ب» → کاننیک B', [d.options, d.correct, validateDraft(d)], [
    ['تهران', 'اصفهان', 'شیراز', 'تبریز'], 'B', [],
  ]);
  const multi = parseBulkLine(
    ['کدام‌ها شهرند؟', 'تهران', 'اصفهان', 'کوه', 'الف,ب'].join('\t'),
    'MCQ_MULTI', '\t', emptyDraft(),
  );
  eq('کلید چندپاسخ «الف,ب» → کاننیک A,B', multi.correct, 'A,B');
  const seven = ['کدام گزینه؟', 'شهر', 'روستا', 'کوه', 'دریا', 'جنگل', 'کویر', 'بیابان', 'ز'].join('\t');
  const d7 = parseBulkLine(seven, 'MCQ_SINGLE', '\t', emptyDraft());
  eq('۷ گزینه با کلید «ز»', [d7.options.length, d7.correct, validateDraft(d7)], [7, 'G', []]);
  const eight = ['کدام گزینه؟', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'ح'].join('\t');
  const d8 = parseBulkLine(eight, 'MCQ_SINGLE', '\t', emptyDraft());
  eq('۸ گزینه با کلید «ح»', [d8.options.length, d8.correct, validateDraft(d8)], [8, 'H', []]);
  const vab = parseBulkLine(
    ['کدام‌ها شهرند؟', 'تهران', 'اصفهان', 'کوه', 'الف و ب'].join('\t'),
    'MCQ_MULTI', '\t', emptyDraft(),
  );
  eq('کلید «الف و ب» (با وِ عطفی) → کاننیک A,B', [vab.correct, validateDraft(vab)], ['A,B', []]);
  const dup = parseBulkLine(
    ['انتخاب کن', 'تهران', 'اصفهان', 'کوه', 'الف,ا'].join('\t'),
    'MCQ_SINGLE', '\t', emptyDraft(),
  );
  eq('کلید تکراری «الف,ا» یک‌بار حساب می‌شود', [dup.correct, validateDraft(dup)], ['A', []]);
  // خروجی اکسل باید پاسخ صحیح را فارسی بنویسد
  const xlsxRes = parseQuestionImport('fa.xlsx', Buffer.from(buildDraftsXlsx([{ ...d, options: ['تهران', 'اصفهان', 'شیراز', 'تبریز'] }])));
  eq('رفت‌وبرگشت کلید فارسی', xlsxRes.rows[0]?.question?.answerKey, { kind: 'CHOICE', correctLabels: ['B'] });
}

console.log('\n۵) انواع جداکننده و تشخیص خودکار');
{
  const cols = ['پایتخت ایران کدام است؟', 'تهران', 'اصفهان', 'شیراز', 'تبریز', 'A'];
  for (const [name, sep] of [
    ['Tab', '\t'], ['ویرگول', ','], ['سمی‌کولن', ';'], ['لوله', '|'],
    ['دو دونقطه', '::'], ['چند فاصله', '  '], ['خودکار', 'auto'],
  ] as const) {
    const line = cols.join(sep === 'auto' ? '\t' : sep);
    const d = parseBulkLine(line, 'MCQ_SINGLE', sep, emptyDraft());
    eq(`${name} → ۴ گزینه و کلید A`, [d.options, d.correct, validateDraft(d)], [
      ['تهران', 'اصفهان', 'شیراز', 'تبریز'], 'A', [],
    ]);
  }
  const match = parseBulkLine('پایتخت‌ها\tairan=تهران;فرانسه=پاریس', 'MATCHING', 'auto', emptyDraft());
  eq('تشخیص خودکار جورکردن: «;» داخل جفت‌ها خورده نشود', [match.stem, match.pairs, validateDraft(match)], [
    'پایتخت‌ها', 'airan=تهران;فرانسه=پاریس', [],
  ]);
  const short = parseBulkLine('واحد نیرو؟\tنیوتن|Newton', 'SHORT_ANSWER', 'auto', emptyDraft());
  eq('تشخیص خودکار پاسخ کوتاه: «|» داخل پاسخ خورده نشود', [short.answer, validateDraft(short)], [
    'نیوتن|Newton', [],
  ]);
}

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
