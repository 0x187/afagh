/**
 * گاردِ چاپ کارنامه — دو رگرسیون واقعی که قبلاً اتفاق افتاد:
 *
 * ۱) دکمه‌های ویرایشِ درون کارنامه (عنوان نیمسال و وضعیت) در چاپ **حذف** می‌شدند:
 *    قاعدهٔ سراسری `button { display:none !important }` در @media print همهٔ دکمه‌ها
 *    را می‌بلعد و چون عنوان نیمسال حالا دکمه است، کارنامه بدون عنوانِ نیمسال چاپ می‌شد.
 *
 * ۲) سطر اولِ فوتر هر نیمسال («نیمسال — اخذشده/گذرانده/…») در ستونِ یک‌سوم صفحه
 *    دو خط می‌شد؛ الان برچسب «نیمسال» hanging است و سطر nowrap است.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

const globals = read('src/app/globals.css');
const view = read('src/app/admin/students/components/OfficialTranscriptView.tsx');

console.log('\n— دکمه‌های کارنامه در چاپ نباید حذف شوند —');
ok(/\.transcript-print-area button\s*\{\s*display:\s*inline !important/.test(globals),
  'دکمه‌های درون transcript-print-area در چاپ به‌صورت متن چاپ می‌شوند');
ok(/font:\s*inherit/.test(globals.match(/\.transcript-print-area button\s*\{[^}]*\}/)?.[0] ?? ''),
  'دکمه در چاپ ظاهرِ متن معمولی می‌گیرد (font inherit، بدون حاشیه/پس‌زمینه)');

console.log('\n— فوتر نیمسال: برچسب hanging و سطر یک‌خطی —');
ok(/\.transcript-print-area \.tr-term-sum\s*\{[^}]*white-space:\s*nowrap/.test(globals),
  'سطر آمار نیمسال nowrap است (دو خط نمی‌شود)');
ok(/\.transcript-print-area \.tr-term-sum > \.tr-hang-label\s*\{[^}]*margin-inline-start:\s*-\d+pt/.test(globals),
  'برچسب «نیمسال» به‌صورت hanging بیرون بلوک می‌زند');
ok(/body\.printing-portrait \.transcript-print-area \.tr-term-sum\s*\{ font-size:\s*7pt/.test(globals),
  'در چاپ عمودی هم فونت سطر فشرده است تا جا شود');

console.log('\n— برچسب‌های فوتر —');
ok(view.includes('معدل نیمسال:') && view.includes('امتیاز نیمسال:'),
  'سطر دوم فوتر «معدل نیمسال» و «امتیاز نیمسال» را صریح می‌گوید');
ok(view.includes('معدل کل:') && view.includes('امتیاز کل:'),
  'سطر تجمیعی هم «معدل کل»/«امتیاز کل» صریح است');
ok(!view.includes('موثر ترم:'), 'برچسب بلندِ «موثر ترم» کوتاه شده تا سطر یک‌خطی بماند');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
