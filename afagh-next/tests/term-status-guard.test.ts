/**
 * گاردِ «وضعیت نیمسال» (مرخصی/فعال‌سازی ترم).
 *
 * رگرسیون واقعی: اکشن سرور و state مودال وجود داشت، ولی **هیچ Modal‌ای رندر
 * نمی‌شد** — یعنی کلیک روی عنوان ترم هیچ پنجره‌ای باز نمی‌کرد و قابلیت مرده
 * بود. همچنین ورودیِ UI فقط از سربرگ ترمِ موجود در کارنامه بود، پس ترمِ
 * بدون درس (مرخصی ابتدای ترم) اصلاً قابل ساخت نبود.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

const client = read('src/app/admin/students/StudentsManagerClient.tsx');
const page = read('src/app/admin/students/page.tsx');
const actions = read('src/app/admin/students/actions.ts');

console.log('\n— مودال واقعاً رندر می‌شود —');
ok(/<Modal\s+open=\{!!termStatusModal\}/.test(client), 'مودال وضعیت نیمسال به state وصل است (نه فقط state بی‌UI)');
ok(/onClick=\{saveTermStatus\}/.test(client), 'دکمهٔ ذخیره به اکشن وصل است');

console.log('\n— ساخت وضعیت برای ترم بدون درس —');
ok(/openTermStatusPicker/.test(client), 'ورودیِ «تعیین وضعیت نیمسال» وجود دارد');
ok(/termChoices\?:\s*\{\s*code:\s*string;\s*title:\s*string\s*\}\[\]/.test(client), 'پراپ فهرست ترم‌ها تعریف شده');
ok(/\(props\.termChoices \?\? \[\]\)\.map/.test(client), 'مودال ترم را از فهرست انتخاب می‌کند');
ok(/termStatusModal\.termCode \|\| termPickCode/.test(client), 'ذخیره، ترمِ انتخابی را هم می‌پذیرد');
ok(/termChoices=\{termChoices\}/.test(page), 'صفحه فهرست ترم‌ها را پاس می‌دهد');
ok(/academic_terms/.test(page), 'فهرست ترم‌ها از academic_terms خوانده می‌شود');

console.log('\n— قواعد سرور —');
ok(/reason\.length < 3/.test(actions), 'دلیل تغییر وضعیت الزامی است');
ok(/این دانشجو در این نیمسال درس ثبت‌شده دارد/.test(actions), 'مرخصی با درس ثبت‌شده مسدود می‌شود');
ok(/student_term_states/.test(actions), 'وضعیت در student_term_states ذخیره می‌شود');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
