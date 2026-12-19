/**
 * ════════════════════════════════════════════════════════════════════════
 *  گیت «کد اقدام/کلید فرم انگلیسی خام در کارتابل درخواست‌ها چاپ نشود»
 *
 *  چرا این تست وجود دارد:
 *    هم پرتال دانشجو (`StudentRequestsClient`) و هم کارتابل ادمین
 *    (`AdminWorkflowsClient`) همان `request_step_logs.action` و همان
 *    `formData` را نشان می‌دهند. پیش‌تر کدهایی مثل `SUBMIT`/`assign:`
 *    و کلیدهای فرم مثل `purpose` با مقدارهای کدیِ (`MILITARY`) انگلیسی
 *    خام چاپ می‌شدند.
 *
 *    قرارداد در `src/lib/workflow-labels.ts` یکجا شده است؛ اینجا هم
 *    رفتار helper و هم **اتصال دو نمایش‌دهنده** به آن قفل می‌شود.
 * ════════════════════════════════════════════════════════════════════════
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formDataLabel, formDataValueLabel, stepActionLabel } from '../src/lib/workflow-labels.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDENT_UI = path.join(HERE, '..', 'src', 'app', 'student', 'requests', 'StudentRequestsClient.tsx');
const ADMIN_UI = path.join(HERE, '..', 'src', 'app', 'admin', 'workflows', 'AdminWorkflowsClient.tsx');
const studentSrc = readFileSync(STUDENT_UI, 'utf8');
const adminSrc = readFileSync(ADMIN_UI, 'utf8');

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.error(`  ✗ ${m}`); }
};

const isLatin = (s: string) => /^[A-Za-z0-9_\s:./-]*$/.test(s);

console.log('\n▶ برچسب اقدام: هرگز کد انگلیسی خام');
ok(stepActionLabel('SUBMIT') === 'ثبت درخواست', 'SUBMIT فارسی می‌شود');
ok(stepActionLabel('RETURN_FOR_REVISION') === 'بازگشت جهت اصلاح', 'RETURN_FOR_REVISION فارسی می‌شود');
ok(stepActionLabel('assign') === 'واگذاری مرحله', 'کوچک‌سازِ assign هم پوشش دارد');
ok(stepActionLabel(null) === 'اقدام', 'خالی ⇒ «اقدام»');
{
  const unknown = stepActionLabel('SOMETHING_NEW');
  ok(!isLatin(unknown), `کد ناشناخته خام چاپ نمی‌شود (${unknown})`);
}

console.log('\n▶ کلید فرم: برچسب از formSchema فرآیند');
const schema = [
  { key: 'purpose', label: 'علت درخواست', type: 'select', options: [
    { value: 'MILITARY', label: 'ارائه به حوزهٔ نظام وظیفه' },
    { value: 'BANK', label: 'ارائه به بانک' },
  ] },
  { key: 'recipientOrg', label: 'نام ارگان مقصد', type: 'text' },
];
ok(formDataLabel(schema, 'purpose') === 'علت درخواست', 'کلید شناخته‌شده ⇒ برچسب فارسی');
ok(formDataLabel(schema, 'legacyKey') === 'فیلد فرم', 'کلید ناشناخته ⇒ برچسب فارسی (نه کد)');
ok(!isLatin(formDataLabel(null, 'purpose')), 'بدون schema هم کد چاپ نمی‌شود');

console.log('\n▶ مقدار فرم: گزینهٔ کدی ⇒ برچسب فارسی');
ok(formDataValueLabel(schema, 'purpose', 'MILITARY') === 'ارائه به حوزهٔ نظام وظیفه', 'مقدار select به برچسب تبدیل می‌شود');
ok(formDataValueLabel(schema, 'purpose', 'UNKNOWN_CODE') === '—', 'کد گزینهٔ خارج از schema پنهان می‌شود');
ok(formDataValueLabel(schema, 'purpose', null) === '—', 'خالی ⇒ خط تیره');
ok(formDataValueLabel(schema, 'recipientOrg', 'سازمان تأمین اجتماعی') === 'سازمان تأمین اجتماعی', 'متن ورودی کاربر دست‌نخورده می‌ماند');
ok(formDataValueLabel(schema, 'recipientOrg', 1405) === '1405', 'عدد دست‌نخورده می‌ماند');
ok(formDataValueLabel(schema, 'legacy', 'OLD_CODE') === '—', 'کلید ناشناختهٔ کدی هم پنهان می‌شود');
{
  const withAttach = formDataValueLabel(schema, 'recipientOrg', { name: 'transcript.pdf' });
  ok(withAttach === 'پیوست: transcript.pdf', `پیوست با نام فارسی نمایش داده می‌شود (${withAttach})`);
}

console.log('\n▶ گارد اتصال: هر دو نمایش‌دهنده از helper مشترک می‌خوانند');
ok(studentSrc.includes('stepActionLabel('), 'پرتال دانشجو از stepActionLabel استفاده می‌کند');
ok(adminSrc.includes('stepActionLabel('), 'کارتابل ادمین از stepActionLabel استفاده می‌کند');
ok(studentSrc.includes('formDataLabel(') && studentSrc.includes('formDataValueLabel('), 'پرتال دانشجو برچسب/مقدار فرم را از helper می‌گیرد');
ok(adminSrc.includes('formDataLabel(') && adminSrc.includes('formDataValueLabel('), 'کارتابل ادمین برچسب/مقدار فرم را از helper می‌گیرد');
ok(!/`assign: \$\{/.test(adminSrc), 'الگوی انگلیسی assign: حذف شده است');
ok(!/` · done: \$\{/.test(adminSrc), 'الگوی انگلیسی done: حذف شده است');
ok(!studentSrc.includes('{k}: '), 'کلید خام فرم در پرتال دانشجو چاپ نمی‌شود');
ok(!adminSrc.includes('>{k}</td>'), 'کلید خام فرم در کارتابل ادمین چاپ نمی‌شود');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail === 0 ? 0 : 1);
