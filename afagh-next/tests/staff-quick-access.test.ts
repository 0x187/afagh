/**
 * گاردِ «دسترسی سریع» پروفایل استاد.
 *
 * پیش‌تر پروندهٔ استاد فقط یک لینک به گروه‌های آموزشی داشت؛ کارشناس برای
 * برنامهٔ هفتگی/حق‌التدریس/ارزشیابی باید مسیر را از منو پیدا می‌کرد.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const panel = readFileSync(path.join(ROOT, 'src/app/admin/students/profile/StaffProfilePanel.tsx'), 'utf8');

console.log('\n— دسترسی سریع پروفایل استاد —');
ok(/دسترسی سریع/.test(panel), 'بلوک «دسترسی سریع» وجود دارد');
ok(/\/admin\/weekly-board\?q=\$\{encodeURIComponent/.test(panel), 'برنامهٔ هفتگی با جست‌وجوی نام استاد لینک شده');
ok(/href="\/admin\/payroll\?tab=live"/.test(panel), 'حق‌التدریس/فیش به ماژول حقوق لینک شده');
ok(/href="\/admin\/evaluations"/.test(panel), 'گزارش ارزشیابی لینک شده');
ok(/\/admin\/reports\?kind=staff-timetable/.test(panel), 'گزارش برنامهٔ استاد از مرکز گزارش‌ها لینک شده');
ok(/print:hidden/.test(panel.match(/دسترسی سریع[\s\S]{0,600}/)?.[0] ?? ''), 'بلوک در چاپ دیده نمی‌شود');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
