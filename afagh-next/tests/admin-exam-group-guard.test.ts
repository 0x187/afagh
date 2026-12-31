/**
 * گاردِ دستهٔ کارت «مدیریت و برنامه‌ریزی امتحانات».
 *
 * رگرسیون واقعی: این کارت در `/admin/c/plan` («برنامه‌ریزی درسی») نمایش داده
 * می‌شد در حالی که باید در دستهٔ «امتحانات» (`/admin/c/exam`) باشد.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

const modules = read('src/lib/admin-modules.tsx');
const categoryPage = read('src/app/admin/c/[group]/page.tsx');

/** تجزیهٔ بلوک‌های شیء داخل ADMIN_MODULES با شمارش آکولاد (بدون regex شکننده) */
function adminModuleBlocks(src: string): { href: string; body: string }[] {
  const start = src.indexOf('export const ADMIN_MODULES');
  if (start < 0) return [];
  const open = src.indexOf('[', start);
  if (open < 0) return [];
  const close = src.indexOf('\n];', open);
  const arr = src.slice(open, close > 0 ? close : src.length);
  const out: { href: string; body: string }[] = [];
  let depth = 0;
  let objStart = -1;
  for (let i = 0; i < arr.length; i += 1) {
    const c = arr[i];
    if (c === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth === 0 && objStart >= 0) {
        const body = arr.slice(objStart, i + 1);
        const href = /href:\s*'([^']+)'/.exec(body)?.[1];
        if (href) out.push({ href, body });
        objStart = -1;
      }
    }
  }
  return out;
}

console.log('\n— دستهٔ کارت مدیریت و برنامه‌ریزی امتحانات —');
const blocks = adminModuleBlocks(modules);
const examEntries = blocks.filter((b) => b.href === '/admin/exams');
ok(examEntries.length === 1, `ماژول /admin/exams دقیقاً یک بار در ADMIN_MODULES ثبت شده است (${examEntries.length})`);
const examEntry = examEntries[0]?.body ?? '';
ok(/title:\s*'مدیریت و برنامه‌ریزی امتحانات'/.test(examEntry), 'عنوان کارت «مدیریت و برنامه‌ریزی امتحانات» است');
ok(/group:\s*'exam'/.test(examEntry), 'دستهٔ ماژول /admin/exams برابر exam است');
ok(!/group:\s*'plan'/.test(examEntry), 'ماژول /admin/exams دیگر در دستهٔ plan نیست');
ok(/inGrid:\s*true/.test(examEntry), 'کارت در شبکهٔ دسته‌ها نمایش داده می‌شود');

console.log('\n— صفحهٔ دسته‌ها کارت را از همان رجیستری می‌سازد —');
ok(/MODULE_GROUPS/.test(modules) && /key:\s*'exam',\s*title:\s*'امتحانات'/.test(modules), 'دستهٔ exam با عنوان «امتحانات» تعریف شده است');
ok(/key:\s*'plan',\s*title:\s*'برنامه‌ریزی درسی'/.test(modules), 'دستهٔ plan با عنوان «برنامه‌ریزی درسی» تعریف شده است');
ok(categoryPage.includes('groupedModules(user.roles, permissionCodes)')
  && categoryPage.includes('groups.find(x => x.group.key === key)'),
  'صفحهٔ /admin/c/[group] کارت‌ها را بر اساس group.key فیلتر می‌کند');
ok(!categoryPage.includes('/admin/exams'), 'مسیر /admin/exams در صفحهٔ دسته به‌صورت دستی/ثابت تکرار نشده است');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
