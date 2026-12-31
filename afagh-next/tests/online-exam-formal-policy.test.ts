/**
 * نگهبان قواعد آزمون‌های رسمی (پایان‌ترم/میان‌ترم) و زمان برنامه‌ریزی‌شده:
 *     npx tsx tests/online-exam-formal-policy.test.ts
 */
import {
  DEFAULT_FORMAL_EXAM_TYPES, isFormalExamType, normalizeFormalExamSettings,
  parseFormalExamTypes, plannedStartText, type ExamSettingsInput,
} from '../src/lib/online-exam-builder.ts';
import { toJalali } from '../src/lib/calendar.ts';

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

const base: ExamSettingsInput = {
  title: 'آزمون نمونه', examType: 'FINAL', deliveryMode: 'WINDOWED', structureMode: 'LINEAR',
  gradingMode: 'AUTO', questionBehaviour: 'DEFERRED', gradingMethod: 'HIGHEST',
  startAtText: '1405/10/20 09:00', endAtText: '1405/10/20 09:30', durationMinutes: 90,
  graceSeconds: 60, attemptsAllowed: 3, passScore: null,
  shuffleQuestions: false, shuffleOptions: false, questionsPerPage: 1,
  allowBackwardNav: true, allowReviewBeforeSubmit: true, lockdownLevel: 'NONE',
  webcamRequired: false, resultPolicy: 'AFTER_PUBLISH', reviewPolicy: 'AFTER_CLOSE',
  gradeComponent: 'NONE', gradeSyncMode: 'REPORT_ONLY', requireEduApproval: false, reviewMatrix: {}, levelCuts: [],
};

console.log('\n۱) سیاست انواع آزمون رسمی (تنظیمات مدیر)');
eq('پیش‌فرض پایان‌ترم و میان‌ترم', [...DEFAULT_FORMAL_EXAM_TYPES], ['FINAL', 'MIDTERM']);
eq('پارس فهرست معتبر', parseFormalExamTypes('FINAL, MIDTERM'), ['FINAL', 'MIDTERM']);
eq('پارس نام فارسی نوع', parseFormalExamTypes('پایان‌ترم، میان‌ترم'), ['FINAL', 'MIDTERM']);
eq('کدهای نامعتبر حذف می‌شوند', parseFormalExamTypes('FINAL, BOGUS'), ['FINAL']);
eq('خالی = بدون قفل', parseFormalExamTypes(''), []);
ok('تشخیص نوع رسمی با فهرست سفارشی', isFormalExamType('QUIZ', ['QUIZ']) && !isFormalExamType('FINAL', ['QUIZ']));

console.log('\n۲) قفل تلاش/شیوهٔ تحویل/پایان خودکار');
{
  const out = normalizeFormalExamSettings(base, ['FINAL', 'MIDTERM']);
  eq('تعداد تلاش = ۱', out.attemptsAllowed, 1);
  eq('شیوهٔ تحویل = هم‌زمان', out.deliveryMode, 'SCHEDULED');
  eq('پایان واردشدهٔ استاد حفظ می‌شود', out.endAtText, '1405/10/20 09:30');
  eq('اگر پایان خالی باشد = شروع + مدت',
    normalizeFormalExamSettings({ ...base, endAtText: '' }, ['FINAL', 'MIDTERM']).endAtText, '1405/10/20 10:30');

  const quiz = normalizeFormalExamSettings({ ...base, examType: 'QUIZ' }, ['FINAL', 'MIDTERM']);
  eq('کوییز دست‌نخورده می‌ماند', [quiz.attemptsAllowed, quiz.deliveryMode, quiz.endAtText], [3, 'WINDOWED', '1405/10/20 09:30']);

  const custom = normalizeFormalExamSettings({ ...base, examType: 'QUIZ' }, ['QUIZ']);
  eq('اگر مدیر کوییز را رسمی کند هم قفل می‌شود', [custom.attemptsAllowed, custom.deliveryMode], [1, 'SCHEDULED']);
}

console.log('\n۳) زمان شروع از جدول برنامه‌ریزی');
{
  const j = toJalali(2026, 12, 25);
  const jy = `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
  eq('تاریخ میلادی + ساعت → متن شمسی', plannedStartText('2026-12-25', '09:30:00'), `${jy} 09:30`);
  // ستون schedules.examDate برچسب شمسی است (YYYY-MM-DD یا YYYY/MM/DD) — نباید دوباره میلادی تلقی شود (باگ سال ۷۸۴)
  eq('برچسب شمسی با خط‌تیره دست‌نخورده می‌ماند', plannedStartText('1405-10-20', '08:00:00'), '1405/10/20 08:00');
  eq('برچسب شمسی با اسلش دست‌نخورده می‌ماند', plannedStartText('1405/10/20', '8:05'), '1405/10/20 08:05');
  eq('برچسب شمسی با ارقام فارسی', plannedStartText('۱۴۰۵-۱۰-۲۰', '۰۸:۰۰'), '1405/10/20 08:00');
  eq('ساعت نامعتبر → null', plannedStartText('1405-10-20', '25:00'), null);
  eq('بدون تاریخ → null', plannedStartText(null, '09:30:00'), null);
  eq('بدون ساعت → null', plannedStartText('2026-12-25', null), null);
  eq('فرمت نامعتبر → null', plannedStartText('not-a-date', '09:30'), null);
}

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
