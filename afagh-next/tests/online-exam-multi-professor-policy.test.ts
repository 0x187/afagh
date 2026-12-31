/**
 * رگرسیون سیاست چنداستاده (درس مشترک/هم‌تدریس) برای بانک سؤال و استخر آزمون:
 *   • بانک هر استاد خصوصی می‌ماند؛
 *   • منبع استخر تصادفی، سازندهٔ آزمون اگر استاد همین درس باشد، وگرنه استاد اصلی؛
 *   • تصمیم قطعی است و به این که چه کسی منتشر می‌کند وابسته نیست.
 *     npx tsx tests/online-exam-multi-professor-policy.test.ts
 */
import { readFileSync } from 'node:fs';

import { pickExamBankOwnerStaffId } from '../src/lib/online-exam-wave1-policy.ts';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), `got: ${JSON.stringify(got)} · want: ${JSON.stringify(want)}`);

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');
const access = read('src/lib/online-exam-access.ts');
const actions = read('src/app/admin/online-exams/actions.ts');
const engine = read('src/lib/online-exam-attempt-engine.ts');
const bankActions = read('src/app/admin/question-bank/actions.ts');
const page = read('src/app/admin/online-exams/[id]/page.tsx');
const builder = read('src/app/admin/online-exams/[id]/ExamBuilderClient.tsx');

// ── تصمیم خالص ──
eq('سازندهٔ استادِ همین درس ⇒ بانک سازنده',
  pickExamBankOwnerStaffId({ creatorStaffId: 11, creatorIsExamProfessor: true, primaryProfessorId: 22 }), 11);
eq('سازندهٔ استادِ همین درس (هم‌تدریس) ⇒ بانک سازنده حتی بدون استاد اصلی',
  pickExamBankOwnerStaffId({ creatorStaffId: 11, creatorIsExamProfessor: true, primaryProfessorId: null }), 11);
eq('سازندهٔ مدیر/غیراستاد ⇒ استاد اصلی درس',
  pickExamBankOwnerStaffId({ creatorStaffId: 33, creatorIsExamProfessor: false, primaryProfessorId: 22 }), 22);
eq('سازندهٔ بدون پروندهٔ استاد ⇒ استاد اصلی درس',
  pickExamBankOwnerStaffId({ creatorStaffId: null, creatorIsExamProfessor: false, primaryProfessorId: 22 }), 22);
eq('بدون سازنده/استاد ⇒ null (استخر بدون کاندیدا می‌ماند)',
  pickExamBankOwnerStaffId({ creatorStaffId: null, creatorIsExamProfessor: false, primaryProfessorId: null }), null);

// ── سیم‌کشی سرور ──
ok('resolveExamBankOwnerStaffId سازنده را می‌سنجد و به تابع خالص می‌سپارد',
  /pickExamBankOwnerStaffId\(\{/.test(access)
  && /creatorIsExamProfessor = await professorOfExam\(creator\.staffId, exam\.id\)/.test(access)
  && /createdByUserId\?: number \| null/.test(access));
ok('پروفایل استاد از userId سازنده خوانده می‌شود (نه نقش مدیر)',
  /from\(staff\)\s*\n\s*\.where\(eq\(staff\.userId, exam\.createdByUserId\)\)/.test(access));
ok('استخر انتشار از همان سیاست استفاده می‌کند',
  /resolvePoolOwnerForAction\([\s\S]{0,700}resolveExamBankOwnerStaffId\(exam\)/.test(actions));
ok('موتور شروع تلاش هم همان تابع را برای PER_STUDENT صدا می‌زند',
  /resolveExamBankOwnerStaffId\(exam\)/.test(engine)
  && /eq\(question_bank_items\.ownerStaffId, poolOwnerStaffId \?\? -1\)/.test(engine));
ok('استخر فقط از بانک مالک کشیده می‌شود و سؤال همکار هرگز کاندیدا نمی‌شود',
  /if \(!item \|\| item\.ownerStaffId !== poolOwnerStaffId\) continue;/.test(engine)
  && /هرگز از بانک خصوصی همکاران/.test(actions));

// ── خصوصی‌بودن بانک ──
ok('ویرایش/حذف بانک فقط با ownerStaffId خود استاد',
  (bankActions.match(/eq\(question_bank_items\.ownerStaffId, staff\.id\)/g) ?? []).length >= 3);
ok('افزودن سؤال دستی به آزمون هم فقط از بانک خود استاد است',
  /addExamQuestionsAction[\s\S]{0,2500}eq\(question_bank_items\.ownerStaffId, staff\.id\)/.test(actions));

// ── شفافیت در UI ──
ok('سازنده نام مالک بانک استخر را نشان می‌دهد و سیاست را توضیح می‌دهد',
  /bankOwnerName/.test(builder)
  && /منبع استخر تصادفی، بانک سؤالِ مالک آزمون است/.test(builder)
  && /بانک هر استاد خصوصی است/.test(builder));
ok('صفحهٔ سازنده نام مالک بانک را از سرور می‌گیرد',
  /resolveExamBankOwnerStaffId\(exam\)/.test(page) && /bankOwnerName=\{bankOwnerName\}/.test(page));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
