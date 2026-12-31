/**
 * رگرسیون هم‌خوانی تنظیمات آزمون با رفتار واقعی رانر:
 * رانر تک‌سؤالی است؛ پس «سؤال در هر صفحه» باید همیشه ۱ باشد و بخش‌ها تایمر
 * مستقل ندارند. این تست از برگشت تنظیمات گمراه‌کننده جلوگیری می‌کند.
 *     npx tsx tests/online-exam-settings-honesty.test.ts
 */
import { readFileSync } from 'node:fs';

import { validateExamSettings, type ExamSettingsInput } from '../src/lib/online-exam-builder.ts';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');
const builder = read('src/app/admin/online-exams/[id]/ExamBuilderClient.tsx');
const actions = read('src/app/admin/online-exams/actions.ts');
const runner = read('src/app/student/online-exams/attempt/[attemptId]/AttemptRunner.tsx');

const base: ExamSettingsInput = {
  title: 'آزمون نمونه', description: '', examType: 'QUIZ', deliveryMode: 'SELF_PACED',
  structureMode: 'LINEAR', gradingMode: 'AUTO', questionBehaviour: 'IMMEDIATE', gradingMethod: 'HIGHEST',
  startAtText: '', endAtText: '', durationMinutes: 30, graceSeconds: 60, attemptsAllowed: 1,
  passScore: 10, shuffleQuestions: false, shuffleOptions: false, questionsPerPage: 1,
  allowBackwardNav: true, allowReviewBeforeSubmit: true, lockdownLevel: 'NONE',
  webcamRequired: false, resultPolicy: 'AFTER_PUBLISH', reviewPolicy: 'AFTER_CLOSE',
  gradeComponent: 'NONE', gradeSyncMode: 'REPORT_ONLY', requireEduApproval: false,
  reviewMatrix: {}, levelCuts: [],
};

{
  const r = validateExamSettings({ ...base, questionsPerPage: 1 });
  ok('questionsPerPage = 1 پذیرفته می‌شود', r.ok, r.errors.join(' | '));
}
{
  const r = validateExamSettings({ ...base, questionsPerPage: 5 });
  ok('questionsPerPage > 1 رد می‌شود', !r.ok);
  ok('پیام خطا رفتار واقعی رانر را توضیح می‌دهد',
    r.errors.some(e => /هر صفحه یک سؤال/.test(e) && /باید ۱ باشد/.test(e)));
}
{
  const r = validateExamSettings({ ...base, questionsPerPage: 0 });
  ok('questionsPerPage = 0 رد می‌شود', !r.ok);
}

ok('سرور هنگام ذخیره همیشه questionsPerPage = 1 می‌نویسد',
  /questionsPerPage: 1,/.test(actions) && !/questionsPerPage: Math\.round\(normalized\.questionsPerPage\)/.test(actions));
ok('سازنده ورودی عددی «سؤال در هر صفحه» را حذف کرده و متن ثابت نشان می‌دهد',
  /هر صفحه یک سؤال \(ثابت\)/.test(builder)
  && !/value=\{f\.questionsPerPage\}/.test(builder)
  && !/تعداد در صفحه/.test(builder));
ok('سازنده پیام قدیمی و نادرست «همهٔ سؤال‌ها در یک صفحه» را ندارد',
  !/همهٔ سؤال‌ها را در یک صفحه/.test(builder));
ok('سازنده دیگر تایمر مستقل بخش را پیشنهاد نمی‌دهد و توضیح شفاف دارد',
  /تایمر مستقل ندارد/.test(builder)
  && !/دقیقه \(اختیاری\)/.test(builder)
  && !/timeLimitMinutes: newSection\.minutes/.test(builder));
ok('سازنده سیاست واقعی STRICT را شفاف توضیح می‌دهد (ثبت پیش‌فرض، مسدودسازی با تنظیم)',
  /اجبار مرورگر امن/.test(builder) && /فقط ثبت می‌شود/.test(builder));
ok('رانر واقعاً تک‌سؤالی است (نمایش «سؤال idx+1 از» و یک کارت سؤال)',
  /سؤال \{idx \+ 1\} از \{data\.questions\.length\}/.test(runner)
  && !/questionsPerPage/.test(runner));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
