/**
 * گاردِ «حذف آموزشی گروهی» (کد ۴۰۰).
 *
 * قبلاً فقط تک‌درس حذف می‌شد؛ پایان ترم باید ده‌ها درس یک‌جا حذف شود.
 * نکتهٔ ایمنی: ردیفی که نمرهٔ ثبت‌شده دارد **نباید** بی‌سروصدا پاک شود.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

const actions = read('src/app/admin/students/actions.ts');
const client = read('src/app/admin/students/StudentsManagerClient.tsx');

console.log('\n— اکشن سرور —');
ok(/export async function adminBulkEducationalDropAction/.test(actions), 'اکشن حذف گروهی تعریف شده');
const fn = actions.slice(actions.indexOf('export async function adminBulkEducationalDropAction'));
ok(/db\.transaction\(async \(tx\)/.test(fn.slice(0, 4000)), 'همهٔ حذف‌ها در یک تراکنش انجام می‌شود');
ok(/samaGradeStatusCode: '400'/.test(fn.slice(0, 4000)), 'کد وضع ۴۰۰ (حذف آموزشی) ثبت می‌شود');
ok(/appendAudit\(tx/.test(fn.slice(0, 4000)), 'برای هر ردیف لاگ ممیزی نوشته می‌شود');
ok(/hasGrade/.test(fn.slice(0, 4000)) && /نمرهٔ ثبت‌شده دارد/.test(fn.slice(0, 4000)),
  'ردیفِ دارای نمره حذف نمی‌شود و گزارش می‌شود');
ok(/ids\.length > 60/.test(fn.slice(0, 4000)), 'سقف ۶۰ درس در هر بار');
ok(/reason\.length < 3/.test(fn.slice(0, 4000)), 'دلیل الزامی است');
ok(/requireStudentUniversity/.test(fn.slice(0, 4000)), 'دامنهٔ دانشگاه چک می‌شود');

console.log('\n— رابط کاربری —');
ok(/adminBulkEducationalDropAction/.test(client), 'کلاینت اکشن را صدا می‌زند');
ok(/open=\{bulkDropOpen\}/.test(client), 'مودال حذف گروهی رندر می‌شود');
ok(/حذف آموزشی گروهی/.test(client), 'دکمهٔ ورود وجود دارد');
ok(/disabled=\{hasGrade\}/.test(client), 'چک‌باکس ردیفِ نمره‌دار غیرفعال است');
ok(/bulkDropIds\.length === 0/.test(client), 'بدون انتخاب، ارسال نمی‌شود');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
