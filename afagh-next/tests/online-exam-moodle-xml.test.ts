/**
 * نگهبان تبدیل خودکار XML مودل به بانک سؤال آفاق:
 *     npx tsx tests/online-exam-moodle-xml.test.ts
 */
import { isMoodleXml, parseMoodleXml } from '../src/lib/moodle-xml-import.ts';
import { parseQuestionImport } from '../src/lib/online-exam-import.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="multichoice">
    <name><text>پایتخت ایران</text></name>
    <questiontext format="html"><text><![CDATA[<p>پایتخت ایران کدام است؟</p>]]></text></questiontext>
    <defaultgrade>2</defaultgrade>
    <generalfeedback format="html"><text><![CDATA[تهران پایتخت است.]]></text></generalfeedback>
    <single>true</single>
    <answer fraction="100" format="html"><text><![CDATA[تهران]]></text></answer>
    <answer fraction="0" format="html"><text><![CDATA[اصفهان]]></text></answer>
    <answer fraction="0" format="html"><text><![CDATA[شیراز]]></text></answer>
    <answer fraction="0" format="html"><text><![CDATA[تبریز]]></text></answer>
  </question>
  <question type="truefalse">
    <name><text>یخ زدن آب</text></name>
    <questiontext format="html"><text><![CDATA[آب در صفر درجه یخ می‌زند.]]></text></questiontext>
    <answer fraction="100"><text>true</text></answer>
    <answer fraction="0"><text>false</text></answer>
  </question>
  <question type="shortanswer">
    <name><text>نیرو</text></name>
    <questiontext format="html"><text><![CDATA[واحد نیرو در SI چیست؟]]></text></questiontext>
    <answer fraction="100" format="html"><text><![CDATA[نیوتن]]></text></answer>
    <answer fraction="100" format="html"><text><![CDATA[Newton]]></text></answer>
  </question>
  <question type="numerical">
    <name><text>ضرب</text></name>
    <questiontext format="html"><text><![CDATA[۱۲ × ۳؟]]></text></questiontext>
    <answer fraction="100"><text>36</text><tolerance>0.5</tolerance></answer>
  </question>
  <question type="matching">
    <name><text>پایتخت‌ها</text></name>
    <questiontext format="html"><text><![CDATA[هر کشور را وصل کنید.]]></text></questiontext>
    <subquestion><text><![CDATA[ایران]]></text><answer><text><![CDATA[تهران]]></text></answer></subquestion>
    <subquestion><text><![CDATA[فرانسه]]></text><answer><text><![CDATA[پاریس]]></text></answer></subquestion>
  </question>
  <question type="essay">
    <name><text>تشریحی</text></name>
    <questiontext format="html"><text><![CDATA[انرژی پتانسیل و جنبشی را مقایسه کنید.]]></text></questiontext>
    <answer fraction="0"><text></text></answer>
  </question>
  <question type="calculated">
    <name><text>محاسباتی</text></name>
    <questiontext format="html"><text><![CDATA[محاسبهٔ پشتیبانی‌نشده]]></text></questiontext>
    <answer fraction="100"><text>{x}+2</text></answer>
  </question>
</quiz>`;

const buf = Buffer.from(XML, 'utf8');

console.log('\n۱) تشخیص و مسیر خودکار');
eq('تشخیص XML مودل', isMoodleXml('export.xml', buf), true);
eq('اکسل به‌عنوان مودل شناخته نشود', isMoodleXml('template.xlsx', Buffer.from('PK\x03\x04')), false);
const res = parseQuestionImport('export.xml', buf);
eq('شیت', res.sheet, 'Moodle XML');
eq('تعداد ردیف', res.total, 7);
eq('بدون خطای سرستون', res.headerErrors, []);

console.log('\n۲) تبدیل انواع');
eq('چندگزینه تک', res.rows[0]?.question?.type, 'MCQ_SINGLE');
eq('صورت سؤال پاک‌سازی‌شده', res.rows[0]?.question?.stem, 'پایتخت ایران کدام است؟');
eq('بارم', res.rows[0]?.question?.score, 2);
eq('توضیح', res.rows[0]?.question?.explanation, 'تهران پایتخت است.');
eq('کلید A', res.rows[0]?.question?.answerKey, { kind: 'CHOICE', correctLabels: ['A'] });
eq('درست/غلط', res.rows[1]?.question?.answerKey, { kind: 'CHOICE', correctLabels: ['TRUE'] });
eq('پاسخ کوتاه', res.rows[2]?.question?.answerKey, { kind: 'TEXT', accepted: ['نیوتن', 'Newton'] });
eq('عددی + تلورانس', res.rows[3]?.question?.answerKey, { kind: 'NUMERIC', accepted: [36], tolerance: 0.5 });
eq('جورکردن', res.rows[4]?.question?.answerKey, { kind: 'MATCH', pairs: { A: 'تهران', B: 'پاریس' } });
eq('تشریحی → MANUAL', res.rows[5]?.question?.answerKey, { kind: 'MANUAL' });
eq('تشریحی سالم', res.rows[5]?.ok, true);
eq('محاسباتی → خطای صادقانه', res.rows[6]?.ok, false);
ok('پیام نوع پشتیبانی‌نشده', (res.rows[6]?.errors.join(' ') ?? '').includes('پشتیبانی نمی‌شود'));

console.log('\n۳) XML نامعتبر');
{
  const bad = parseMoodleXml(Buffer.from('<notquiz><x>1</x></notquiz>'));
  ok('خطای نبود <quiz>', bad.headerErrors.some(e => e.includes('quiz')));
}

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
