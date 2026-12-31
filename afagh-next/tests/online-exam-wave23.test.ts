/**
 * رگرسیون موج ۲ و ۳ آزمون آنلاین:
 * نگهبان یکپارچگی نمره/تنظیمات/ایمپورت و راحتی کاربر دانشجو، استاد و سازنده.
 *     npx tsx tests/online-exam-wave23.test.ts
 */
import { readFileSync } from 'node:fs';

import { gradeQuestion } from '../src/lib/online-exam-grading.ts';
import { parseMoodleXml, isMoodleXml } from '../src/lib/moodle-xml-import.ts';
import { MEDIA_KEY_RE, normalizeQuestionMedia } from '../src/lib/question-media.ts';
import { parseQuestionImport, parseQuestionType } from '../src/lib/online-exam-import.ts';
import { buildQuestionBankTemplate } from '../src/lib/online-exam-template.ts';
import { buildQuestionSnapshot } from '../src/lib/online-exam-builder.ts';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), `got: ${JSON.stringify(got)} · want: ${JSON.stringify(want)}`);

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');
const scoreOf = (result: { score: number | null }): number => result.score ?? 0;

const engine = read('src/lib/online-exam-grading-engine.ts');
const core = read('src/lib/online-exam-core.ts');
const gradingLib = read('src/lib/online-exam-grading.ts');
const actions = read('src/app/admin/online-exams/actions.ts');
const importRoute = read('src/app/api/admin/question-bank/import/route.ts');
const builder = read('src/app/admin/online-exams/[id]/ExamBuilderClient.tsx');
const gradingClient = read('src/app/admin/online-exams/[id]/grading/GradingClient.tsx');
const bankClient = read('src/app/admin/question-bank/QuestionBankClient.tsx');
const bankPage = read('src/app/admin/question-bank/page.tsx');
const fileRoute = read('src/app/api/exam/file/route.ts');
const mediaRoute = read('src/app/api/admin/question-bank/media/route.ts');
const studio = read('src/components/QuestionAuthoringStudio.tsx');
const authoring = read('src/lib/online-exam-authoring.ts');

console.log('\n۱) موج ۲ — نمرهٔ منفی در همهٔ انواع عینی');
{
  const snap = (type: string, extra: Record<string, unknown> = {}) => ({
    type, stem: 'سؤال', options: [
      { label: 'A', body: 'الف', isCorrect: false },
      { label: 'B', body: 'ب', isCorrect: true },
      { label: 'C', body: 'ج', isCorrect: false },
    ],
    answerKey: { kind: 'CHOICE', correctLabels: ['B'] },
    negativeScore: 0.5, score: 2,
    ...extra,
  }) as Parameters<typeof gradeQuestion>[0]['snapshot'];

  ok('MCQ تک‌پاسخ غلط با نمرهٔ منفی جریمه می‌شود',
    scoreOf(gradeQuestion({ snapshot: snap('MCQ_SINGLE'), answer: { kind: 'CHOICE', selected: ['A'] }, maxScore: 2 })) < 0);
  ok('MCQ چندپاسخ تناسبی جریمهٔ گزینهٔ غلط را اعمال می‌کند',
    scoreOf(gradeQuestion({ snapshot: snap('MCQ_MULTI'), answer: { kind: 'CHOICE', selected: ['A', 'B'] }, maxScore: 2 })) < 2);
  ok('درست/غلط غلط با نمرهٔ منفی جریمه می‌شود',
    scoreOf(gradeQuestion({ snapshot: snap('TRUE_FALSE', {
      options: [{ label: 'TRUE', body: 'درست', isCorrect: false }, { label: 'FALSE', body: 'غلط', isCorrect: true }],
      answerKey: { kind: 'CHOICE', correctLabels: ['FALSE'] },
    }), answer: { kind: 'CHOICE', selected: ['TRUE'] }, maxScore: 2 })) < 0);
  ok('پاسخ کوتاه غلط با نمرهٔ منفی جریمه می‌شود',
    scoreOf(gradeQuestion({ snapshot: snap('SHORT_ANSWER', { answerKey: { kind: 'TEXT', accepted: ['نیوتن'] } }),
      answer: { kind: 'TEXT', text: 'ولت' }, maxScore: 2 })) < 0);
  ok('عددی غلط با نمرهٔ منفی جریمه می‌شود',
    scoreOf(gradeQuestion({ snapshot: snap('NUMERICAL', { answerKey: { kind: 'NUMERIC', accepted: [10], tolerance: 0 } }),
      answer: { kind: 'NUMERIC', value: '20' }, maxScore: 2 })) < 0);
  ok('جورکردن با نمرهٔ منفی جریمه می‌شود',
    scoreOf(gradeQuestion({ snapshot: snap('MATCHING', {
      options: [{ label: 'A', body: 'ایران', isCorrect: false, matchKey: 'تهران' }, { label: 'B', body: 'فرانسه', isCorrect: false, matchKey: 'پاریس' }],
      answerKey: { kind: 'MATCH', pairs: { A: 'تهران', B: 'پاریس' } },
    }), answer: { kind: 'MATCH', pairs: { A: 'پاریس', B: 'تهران' } }, maxScore: 2 })) < 0);
  ok('مرتب‌سازی با نمرهٔ منفی جریمه می‌شود',
    scoreOf(gradeQuestion({ snapshot: snap('ORDERING', {
      options: [{ label: 'A', body: 'یک', isCorrect: false }, { label: 'B', body: 'دو', isCorrect: false }],
      answerKey: { kind: 'ORDER', order: ['A', 'B'] },
    }), answer: { kind: 'ORDER', order: ['B', 'A'] }, maxScore: 2 })) < 0);
  ok('OnlineExamCore تناسبی و negativeScore را در scoreChoice پیاده‌ می‌کند',
    /negative \* \(wrongPicked \/ total\)/.test(core));
  ok('OnlineExamGrading negativeOf را برای همهٔ انواع می‌فرستد',
    (gradingLib.match(/negativeScore: negative/g) ?? []).length >= 6);
}

console.log('\n۲) موج ۲ — تصحیح دستی و یکپارچگی نمره');
{
  ok('saveManualGrade کف صفر، ممنوعیت تصحیح عینی مدیر و به‌روزرسانی grade_syncs دارد',
    /Math\.max\(0,/.test(engine) && /تصحیح دستی سؤالات عینی فقط توسط استاد/.test(engine)
    && /online_exam_grade_syncs/.test(engine) && /ONLINE_EXAM_GRADE_SYNC_UPDATE/.test(engine));
  ok('اعلان نمره تنها در تکمیل نخستین بار فرستاده می‌شود',
    /notifyStudent: beforePending > 0 && pending === 0/.test(engine));
  ok('CSV فقط نتایج نهایی و با روش نمره‌دهی و تاریخ جلالی صادر می‌کند',
    /exportResultsCsv/.test(engine) && /formatJalaliDateTime/.test(engine) && /gradingMethod/.test(engine));
}

console.log('\n۳) موج ۲ — قوانین سازنده و وضعیت');
{
  ok('قفل تغییر نوع آزمون رسمی و requireEduApproval برای استاد',
    /formalTypes\.includes\(input\.examType as ExamType\)/.test(actions)
    && /requireEduApproval: isPrivileged\(user\)/.test(actions));
  ok('پنجرهٔ پایان در گذشته رد می‌شود و تداخل فقط همان ارائه است',
    /endAt\.getTime\(\) <= Date\.now\(\)/.test(actions) && /findExamTimeConflict/.test(actions));
  ok('استخرهای هم‌پوشان PER_STUDENT در ماده‌سازی رد می‌شوند',
    /استخرهای «هر دانشجو جداگانه» هم‌پوشان‌اند/.test(actions));
  ok('.deleteSectionAction با استخر وابسته جلوگیری و وابستگی سؤال‌ها را پاک می‌کند',
    /online_exam_pool_rules\.sectionId/.test(actions) && /online_exam_questions\.sectionId/.test(actions));
  ok('ایمپورت all-or-nothing پیش از تراکنش ارجاع‌های درس را حل می‌کند',
    /courseIdByQ/.test(importRoute) && /unresolved\.length/.test(importRoute));
}

console.log('\n۴) موج ۲ — Moodle XML و ایمپورت');
{
  const xml = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="multichoice">
    <name><text>سؤال تست</text></name>
    <questiontext format="html"><text><![CDATA[حاصل &lt;b&gt;۲+۲&lt;/b&gt; &amp; ۳؟]]></text></questiontext>
    <defaultgrade>2</defaultgrade>
    <single>false</single>
    <shuffleanswers>false</shuffleanswers>
    <answer fraction="100"><text>۴</text></answer>
    <answer fraction="-50"><text>۵</text></answer>
  </question>
  <question type="shortanswer">
    <name><text>معادله</text></name>
    <questiontext format="html"><text><![CDATA[x=۲ چیست؟]]></text></questiontext>
    <answer fraction="100"><text>x=۲</text></answer>
  </question>
</quiz>`, 'utf8');
  ok('تشخیص Moodle XML', isMoodleXml('export.xml', xml));
  const parsed = parseMoodleXml(xml);
  eq('تعداد سؤال‌های XML', parsed.rows.length, 2);
  ok('موجودیت‌های استاندارد XML بدون پردازش خارجی دیکد و HTML پاک می‌شود',
    (parsed.rows[0]?.question?.stem ?? '').includes('&')
    && (parsed.rows[0]?.question?.stem ?? '').includes('۲+۲')
    && !(parsed.rows[0]?.question?.stem ?? '').includes('<b>'));
  ok('fraction منفی Moodle به negativeScore تبدیل می‌شود',
    (parsed.rows[0]?.question?.negativeScore ?? 0) > 0);
  ok('shuffleanswers=false روی MCQ_MULTI → ALL_OR_NOTHING',
    parsed.rows[0]?.question?.partialCreditMode === 'ALL_OR_NOTHING');
  ok('علامت «=» در پاسخ کوتاه حفظ می‌شود',
    (parsed.rows[1]?.question?.answerKey?.kind === 'TEXT' ? parsed.rows[1].question.answerKey.accepted : []).includes('x=۲'));
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml.toString('utf8'), 'utf16le')]);
  ok('UTF-16 LE BOM پشتیبانی می‌شود', isMoodleXml('u16.xml', utf16) && parseMoodleXml(utf16).rows.length === 2);
  ok('سقف ۵۰۰ سطر در parseQuestionImport اعمال می‌شود', /MAX_IMPORT_ROWS/.test(read('src/lib/online-exam-import.ts')));
  ok('ستون «رسانه» در قالب و پارس ایمپورت تعریف است',
    /'رسانه'/.test(read('src/lib/online-exam-template-spec.ts')) && /MEDIA_KEY_RE/.test(read('src/lib/online-exam-import.ts')));
  ok('قالب اکسل با ستون رسانه سالم ساخته می‌شود', buildQuestionBankTemplate().length > 0);
  ok('پارس نوع سؤال هنوز سالم است', parseQuestionType('چندگزینه') === 'MCQ_SINGLE');
}

console.log('\n۵) موج ۳ — تصویر، فرمول و رندر امن');
{
  const key = 'exam-media/12/uuid.png';
  ok('الگوی کلید رسانه فقط آرشیو امن استاد را می‌پذیرد', MEDIA_KEY_RE.test(key));
  ok('لینک خارجی و کلید تلاش/وب‌کم در media رد می‌شوند',
    !MEDIA_KEY_RE.test('https://evil.example/a.png')
    && !MEDIA_KEY_RE.test('exam-answers/1/2/3.png'));
  eq('normalizeQuestionMedia خالی برای ورودی نامعتبر', normalizeQuestionMedia(['https://evil.example/a.png']), []);
  eq('حداکثر ۸ تصویر معتبر نگهداری می‌شود',
    normalizeQuestionMedia(Array.from({ length: 10 }, (_, i) => ({ key: `exam-media/12/img${i}.png`, name: `تصویر ${i}` }))).length, 8);
  const snap = buildQuestionSnapshot({
    id: 1, type: 'MCQ_SINGLE', stem: 'شکل زیر را ببینید', stemFormat: 'MARKDOWN',
    answerKeyJson: { kind: 'CHOICE', correctLabels: ['A'] }, explanation: null,
    partialCreditMode: null, negativeScore: 0,
    mediaJson: [{ key, name: 'شکل' }, { key: 'https://evil.example/x.png' }],
  }, [{ label: 'A', body: 'الف', isCorrect: 1, matchKey: null }]);
  eq('mediaJson در snapshot قفل و فیلتر می‌شود', snap.media, [{ key, name: 'شکل' }]);
  ok('QuestionRichText KaTeX با trust:false و تنها خروجی KaTeX را تزریق می‌کند',
    /trust: false/.test(read('src/components/exam/QuestionRichText.tsx'))
    && /dangerouslySetInnerHTML=\{\{ __html: html \}\}/.test(read('src/components/exam/QuestionRichText.tsx')));
  ok('/api/exam/file میان‌بر isPrivileged ندارد و no-store + nosniff می‌فرستد',
    /MEDIA_RE/.test(fileRoute) && /'Cache-Control': 'no-store'/.test(fileRoute)
    && !/isPrivileged\(/.test(fileRoute));
  ok('آپلود تصویر استاد فقط JPG/PNG/WebP با magic bytes و ۲ مگابایت',
    /matchesUploadMagic/.test(mediaRoute) && /exam-media\/\$\{staff\.id\}/.test(mediaRoute));
  ok('موتور طرح سؤال و بانک، بارگذاری تصویر و ثبت mediaJson را وصل کرده‌اند',
    /question-bank\/media/.test(studio) && /media/.test(authoring)
    && /question-bank\/media/.test(bankClient) && /mediaJson/.test(bankPage));
}

console.log('\n۶) موج ۳ — تجربه تصحیح استاد و پیش‌نمایش سازنده/بانک');
{
  ok('تصحیح: ارقام فارسی، نمایش کامل گزینه/پاسخ/کلید، ذخیره گروهی و هشدار تغییرات ذخیره‌نشده',
    /normalizeDigits/.test(gradingClient) && /answerView/.test(gradingClient)
    && /correctView/.test(gradingClient) && /saveAll/.test(gradingClient)
    && /saveAndNext/.test(gradingClient) && /hasUnsaved/.test(gradingClient)
    && /q\.type !== 'DESCRIPTION'/.test(gradingClient));
  ok('سرور جزئیات کامل پاسخ و گزینه‌ها را برای تصحیح می‌فرستد',
    /answerView/.test(engine) && /correctView/.test(engine) && /isCorrect/.test(engine)
    && /options: shownOptions/.test(engine));
  ok('پیش‌نمایش ایمپورت سازنده فیلدهای مسطح type/stem و rows/unresolved خطا را نشان می‌دهد',
    /r\.type \?\? null/.test(builder) && /r\.stem \?\? ''/.test(builder)
    && /unresolved/.test(builder) && /data\.rows/.test(builder));
  ok('مودال سؤال جدید فقط پس از موفقیت بسته می‌شود و difficulty=3 می‌فرستد',
    /if \(!r\.ok\) \{ setToast\(r\.error/.test(builder) && /difficulty: 3/.test(builder));
  ok('قواعد استخر شبح و رقابت onBlur/انتشار برطرف شده‌اند',
    /showSectionsStep = true/.test(builder) && /commitPendingScores/.test(builder));
  ok('بانک فیلتر سروری، آمار واقعی، RETIRED حفظ‌شده و کلید ردیف یکتا',
    /searchParams/.test(bankPage) && /filteredTotal/.test(bankPage)
    && /'RETIRED'/.test(bankClient) && /r\.sheet \?\? ''/.test(bankClient));
}

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
