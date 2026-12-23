/**
 * تست‌های هستهٔ بانک سؤال/فرم/تخصیص ارزشیابی (بدون دیتابیس).
 */

import {
  canPublishForm,
  computeFormStatus,
  EVALUATION_TARGET_TYPES,
  FORM_MAX_QUESTIONS,
  isEvaluationTargetType,
  isPublicationStatus,
  isQuestionType,
  normalizeQuestion,
  publicationStatusLabel,
  questionTypeLabel,
  targetLabel,
  validateAssignment,
  validateForm,
  validateQuestion,
  type QuestionInput,
} from '../src/lib/evaluation-bank-core.ts';

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.error(`  ✗ ${m}`); }
};
const hasAsciiWord = (s: string): boolean => /\b[A-Za-z]{4,}\b/.test(s);

console.log('\n۱) انواع و برچسب‌ها');
ok(isQuestionType('SINGLE_CHOICE'), 'نوع چندگزینه‌ای معتبر است');
ok(isQuestionType('TEXT'), 'نوع متنی معتبر است');
ok(isQuestionType('SCALE'), 'نوع طیفی وزن‌دار معتبر است');
ok(!isQuestionType('UNKNOWN'), 'نوع ناشناخته رد می‌شود');
ok(isPublicationStatus('DRAFT') && isPublicationStatus('PUBLISHED') && isPublicationStatus('ARCHIVED'), 'وضعیت‌های انتشار معتبرند');
ok(!isPublicationStatus('OPEN'), 'وضعیت انتشار نامعتبر رد می‌شود');
ok(EVALUATION_TARGET_TYPES.includes('PROFESSOR') && EVALUATION_TARGET_TYPES.includes('CLASSROOM'), 'اهداف فرم از هستهٔ ارزشیابی خوانده می‌شوند');
ok(isEvaluationTargetType('PROFESSOR'), 'هدف استاد معتبر است');
ok(!isEvaluationTargetType('STUDENT'), 'هدف نامعتبر رد می‌شود');

{
  const labels = [questionTypeLabel('SINGLE_CHOICE'), questionTypeLabel('TEXT'), questionTypeLabel('SCALE'), targetLabel('PROFESSOR'), targetLabel('CLASSROOM'), publicationStatusLabel('DRAFT'), publicationStatusLabel('PUBLISHED')];
  ok(labels.every((l) => !hasAsciiWord(l)), 'برچسب‌های نمایشی فارسی هستند (بدون واژه انگلیسی خام)');
}

console.log('\n۲) اعتبارسنجی سؤال');
{
  const good: QuestionInput = { questionText: 'تسلط استاد بر درس', questionType: 'SINGLE_CHOICE', weight: 1, options: [{ label: 'کم', scoreValue: 1 }, { label: 'زیاد', scoreValue: 5 }] };
  ok(validateQuestion(good).ok, 'سؤال چندگزینه‌ای معتبر پذیرفته می‌شود');
}
{
  const bad = validateQuestion({ questionText: '', questionType: 'SINGLE_CHOICE', weight: 1, options: [{ label: 'الف', scoreValue: 1 }, { label: 'ب', scoreValue: 2 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('متن سؤال')), 'متن سؤال خالی رد می‌شود');
}
{
  const bad = validateQuestion({ questionText: 'سؤال', questionType: 'SINGLE_CHOICE', weight: 0, options: [{ label: 'الف', scoreValue: 1 }, { label: 'ب', scoreValue: 2 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('وزن')), 'وزن غیرمثبت رد می‌شود');
}
{
  const bad = validateQuestion({ questionText: 'سؤال', questionType: 'SINGLE_CHOICE', weight: -2, options: [{ label: 'الف', scoreValue: 1 }, { label: 'ب', scoreValue: 2 }] });
  ok(!bad.ok, 'وزن منفی رد می‌شود');
}
{
  const bad = validateQuestion({ questionText: 'سؤال', questionType: 'SINGLE_CHOICE', weight: 1, options: [{ label: 'فقط یکی', scoreValue: 1 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('گزینه')), 'چندگزینه‌ای با کمتر از دو گزینه رد می‌شود');
}
{
  const bad = validateQuestion({ questionText: 'سؤال', questionType: 'SINGLE_CHOICE', weight: 1, options: [{ label: 'الف', scoreValue: 1 }, { label: 'الف', scoreValue: 2 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('تکراری')), 'گزینه تکراری رد می‌شود');
}
{
  const bad = validateQuestion({ questionText: 'سؤال', questionType: 'SINGLE_CHOICE', weight: 1, options: [{ label: 'الف', scoreValue: 1 }, { label: 'ب', scoreValue: 1 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('امتیاز تکراری')), 'امتیاز تکراری گزینه رد می‌شود');
}
{
  const okText = validateQuestion({ questionText: 'نظر شما؟', questionType: 'TEXT', weight: 1 });
  ok(okText.ok, 'سؤال متنی معتبر پذیرفته می‌شود');
}
{
  const bad = validateQuestion({ questionText: 'نظر شما؟', questionType: 'TEXT', weight: 1, options: [{ label: 'الف', scoreValue: 1 }, { label: 'ب', scoreValue: 2 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('نباید گزینه')), 'سؤال متنی با گزینه رد می‌شود');
}
{
  const bad = validateQuestion({ questionText: 'سؤال', questionType: 'BAD', weight: 1 });
  ok(!bad.ok && bad.errors.some((e) => e.includes('نوع سؤال')), 'نوع سؤال نامعتبر رد می‌شود');
}

console.log('\n۳) اعتبارسنجی فرم');
{
  const good = validateForm({
    title: 'فرم ارزشیابی استاد',
    targetType: 'PROFESSOR',
    status: 'DRAFT',
    questions: [
      { questionText: 'تسلط علمی', questionType: 'SCALE', weight: 1.2, options: [{ label: 'کم', scoreValue: 1 }, { label: 'زیاد', scoreValue: 5 }] },
      { questionText: 'نظم', questionType: 'SCALE', weight: 1, options: [{ label: 'کم', scoreValue: 1 }, { label: 'زیاد', scoreValue: 5 }] },
    ],
  });
  ok(good.ok, 'فرم معتبر پذیرفته می‌شود');
}
{
  const bad = validateForm({ title: '', targetType: 'PROFESSOR', questions: [{ questionText: 'سؤال', questionType: 'TEXT', weight: 1 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('عنوان فرم')), 'عنوان فرم خالی رد می‌شود');
}
{
  const bad = validateForm({ title: 'فرم', targetType: 'UNKNOWN', questions: [{ questionText: 'سؤال', questionType: 'TEXT', weight: 1 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('هدف فرم')), 'هدف فرم نامعتبر رد می‌شود');
}
{
  const bad = validateForm({ title: 'فرم', targetType: 'PROFESSOR', questions: [] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('حداقل')), 'فرم بدون سؤال رد می‌شود');
}
{
  const questions = Array.from({ length: FORM_MAX_QUESTIONS + 1 }, (_, i) => ({ questionText: `سؤال ${i + 1}`, questionType: 'TEXT' as const, weight: 1 }));
  const bad = validateForm({ title: 'فرم', targetType: 'PROFESSOR', questions });
  ok(!bad.ok && bad.errors.some((e) => e.includes('حداکثر')), 'فرم با بیش از سقف سؤال رد می‌شود');
}
{
  const bad = validateForm({
    title: 'فرم',
    targetType: 'PROFESSOR',
    questions: [
      { questionText: 'سؤال تکراری', questionType: 'TEXT', weight: 1 },
      { questionText: 'سؤال   تکراری', questionType: 'TEXT', weight: 1 },
    ],
  });
  ok(!bad.ok && bad.errors.some((e) => e.includes('تکراری')), 'سؤال تکراری در فرم رد می‌شود');
}
{
  const bad = validateForm({ title: 'فرم', targetType: 'PROFESSOR', status: 'BROKEN', questions: [{ questionText: 'سؤال', questionType: 'TEXT', weight: 1 }] });
  ok(!bad.ok && bad.errors.some((e) => e.includes('وضعیت انتشار')), 'وضعیت انتشار نامعتبر رد می‌شود');
}
{
  const allErrors = validateForm({ title: '', targetType: 'X', status: 'Y', questions: [] });
  ok(!allErrors.ok && allErrors.errors.every((e) => !hasAsciiWord(e)), 'پیام‌های خطای اعتبارسنجی فرم فارسی هستند');
}

console.log('\n۴) تخصیص و انتشار');
{
  ok(validateAssignment({ formId: 10, targetType: 'PROFESSOR' }).ok, 'تخصیص معتبر پذیرفته می‌شود');
  ok(!validateAssignment({ formId: 0, targetType: 'PROFESSOR' }).ok, 'شناسه فرم نامعتبر رد می‌شود');
  ok(!validateAssignment({ formId: 10, targetType: 'X' }).ok, 'هدف تخصیص نامعتبر رد می‌شود');
  ok(!validateAssignment({ formId: 10, targetType: 'PROFESSOR', departmentId: -1 }).ok, 'شناسه گروه نامعتبر رد می‌شود');
}
{
  const publishable = canPublishForm({ title: 'فرم', targetType: 'CLASSROOM', questions: [{ questionText: 'نور کلاس', questionType: 'SCALE', weight: 1, options: [{ label: 'کم', scoreValue: 1 }, { label: 'خوب', scoreValue: 5 }] }] });
  ok(publishable.ok, 'فرم معتبر قابل انتشار است');
  const notPublishable = canPublishForm({ title: '', targetType: 'CLASSROOM', questions: [] });
  ok(!notPublishable.ok, 'فرم نامعتبر قابل انتشار نیست');
}
{
  ok(computeFormStatus({ storedStatus: 'PUBLISHED', assignmentCount: 0 }) === 'PUBLISHED', 'وضعیت ذخیره‌شده معتبر اولویت دارد');
  ok(computeFormStatus({ storedStatus: null, assignmentCount: 2 }) === 'PUBLISHED', 'بدون ستون وضعیت، وجود تخصیص یعنی منتشرشده');
  ok(computeFormStatus({ storedStatus: null, assignmentCount: 0 }) === 'DRAFT', 'بدون تخصیص یعنی پیش‌نویس');
}

console.log('\n۵) نرمال‌سازی');
{
  const n = normalizeQuestion({ questionText: '  تسلط   علمی  ', questionType: 'SINGLE_CHOICE', weight: 1, options: [{ label: ' خیلی کم ', scoreValue: 1 }, { label: 'خوب', scoreValue: 5 }] });
  ok(n.questionText === 'تسلط علمی', 'متن سؤال نرمال می‌شود');
  ok(n.options?.[0].label === 'خیلی کم', 'برچسب گزینه نرمال می‌شود');
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail === 0 ? 0 : 1);
