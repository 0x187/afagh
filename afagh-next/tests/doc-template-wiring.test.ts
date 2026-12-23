/**
 * گاردِ «یکپارچگی منبع قالب اسناد» (۳.۶).
 *
 * پیش‌تر گواهی اشتغال در کارتابل دانشجو و گردش‌کار ادمین متنِ ثابتِ هاردکد
 * داشت؛ قالب‌های /admin/documents/templates فقط در /admin/documents/print
 * استفاده می‌شدند. حالا هر سه مسیر از یک منبع رندر می‌شوند.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

console.log('\n— سمت دانشجو —');
{
  const a = read('src/app/student/requests/actions.ts');
  ok(/export async function renderRequestDocAction/.test(a), 'اکشن رندر گواهی دانشجو وجود دارد');
  ok(/buildDocVars\(\{[^}]*kind: 'ENROLLMENT_CERT'/.test(a.replace(/\r/g, '')) || /kind: 'ENROLLMENT_CERT',/.test(a), 'از buildDocVars با همان کد سند استفاده می‌کند');
  ok(/\.kind \|\| ''\)\.toUpperCase\(\) !== 'HTML'/.test(a), 'قالب ورد → fallback (رندر HTML فقط برای قالب HTML)');
  ok(/recipientOrg: String\(formData\.recipientOrg/.test(a), 'دادهٔ فرم درخواست (recipientOrg) در قالب تزریق می‌شود');
  ok(/studentId !== me\.id/.test(a), 'گارد تعلق درخواست به دانشجو');
}
{
  const c = read('src/app/student/requests/StudentRequestsClient.tsx');
  ok(/renderRequestDocAction/.test(c), 'کلاینت اکشن را صدا می‌زند');
  ok(/docHtml \? \(|dangerouslySetInnerHTML=\{\{ __html: docHtml\.html \}\}/.test(c), 'خروجی قالب رندر می‌شود');
  ok(/در حال آماده‌سازی گواهی/.test(c), 'حالت بارگذاری دارد');
}

console.log('\n— سمت گردش‌کار ادمین —');
{
  const a = read('src/app/admin/workflows/actions.ts');
  ok(/export async function renderWorkflowDocAction/.test(a), 'اکشن رندر ادمین وجود دارد');
  ok(/buildDocVars/.test(a), 'همان منبع داده (buildDocVars)');
}
{
  const c = read('src/app/admin/workflows/AdminWorkflowsClient.tsx');
  ok(/renderWorkflowDocAction/.test(c), 'کلاینت اکشن را صدا می‌زند');
  ok(/certDocHtml && certDocHtml\.requestId === certReq\.id/.test(c), 'خروجی قالب فقط برای همان درخواست رندر می‌شود');
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
