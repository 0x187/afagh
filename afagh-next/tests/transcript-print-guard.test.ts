/**
 * گاردِ چاپ/نمایش کارنامه — رگرسیون‌های واقعی که قبلاً اتفاق افتاد:
 *
 * ۱) عنوان و وضعیت نیمسال داخل دکمه بودند؛ استودیو چاپ موقع ساخت کلون همهٔ
 *    دکمه‌ها را حذف می‌کند و در پیش‌نمایش/چاپ اثری از نام نیمسال نمی‌ماند.
 *    حالا عنوان/وضعیت متنِ span هستند و دکمه فقط آیکون ویرایش است.
 * ۲) وقتی termStatusTitle خالی بود، وضعیت روی صفحه «?» نشان می‌داد؛ جایگزین
 *    درست «—» است.
 * ۳) سطر اولِ فوتر هر نیمسال («نیمسال — اخذشده/گذرانده/…») در ستونِ یک‌سوم
 *    صفحه دو خط می‌شد؛ الان برچسب «نیمسال» hanging است و سطر nowrap است.
 * ۴) در کارت‌های سه‌ستونهٔ صفحه، ستون کد درس (۱۷٪) برای کد ۶ رقمی جا نداشت و
 *    در ستون نام درس سرریز/هم‌پوشانی می‌ساخت؛ ستون نمره هم برای «۱۴٫۲۵» تنگ بود.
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
const studio = read('src/components/print/PrintStudio.tsx');

console.log('\n— عنوان و وضعیت نیمسال در چاپ و پیش‌نمایش استودیو —');
ok(view.includes('const termTitleText = termDisplayTitle(t.termCode, t.termTitle);')
  && /<span className="tr-term-title">\{termTitleText\}<\/span>/.test(view),
  'عنوان نیمسال متنِ span است (با حذف دکمه‌ها در کلون استودیو از بین نمی‌رود)');
ok(view.includes("const termStatusText = t.termStatusTitle?.trim() || '—';")
  && /<b className="font-bold">\{termStatusText\}<\/b>/.test(view),
  'وضعیت نیمسال هم متنِ span است و جایگزین خالی «—» است');
ok(!/termStatusTitle\s*\|\|\s*'\?'/.test(view) && !view.includes("|| '?'"),
  'وضعیت نامعلوم دیگر با علامت «?» نمایش داده نمی‌شود');
ok(!/<button[^>]*>\s*\{(?:termTitleText|termStatusText)\}/.test(view),
  'عنوان/وضعیت داخل دکمه نیستند؛ دکمهٔ ویرایش فقط آیکون دارد');
ok(studio.includes("clone.querySelectorAll('button, input, select, textarea').forEach(el => el.remove())")
  && !/\.transcript-print-area button\s*\{[^}]*display:\s*inline/.test(globals),
  'استودیو دکمه‌ها را حذف می‌کند و دیگر لازم نیست دکمه‌های کارنامه در چاپ نمایش داده شوند');

console.log('\n— فوتر نیمسال: برچسب hanging و سطر یک‌خطی —');
ok(/\.transcript-print-area \.tr-term-sum\s*\{[^}]*white-space:\s*nowrap/.test(globals),
  'سطر آمار نیمسال nowrap است (دو خط نمی‌شود)');
ok(/\.transcript-print-area \.tr-term-sum > \.tr-hang-label\s*\{[^}]*margin-inline-start:\s*-\d+pt/.test(globals),
  'برچسب «نیمسال» به‌صورت hanging بیرون بلوک می‌زند');
ok(/body\.printing-portrait \.transcript-print-area \.tr-term-sum\s*\{ font-size:\s*7pt/.test(globals),
  'در چاپ عمودی هم فونت سطر فشرده است تا جا شود');

console.log('\n— ستون‌های جدول نیمسال در صفحه (بدون سرریز کد/نمره) —');
ok(/@media screen\s*\{\s*\.transcript-print-area \.tr-term-table\s*\{[^}]*--tr-col-code:\s*22%;[^}]*--tr-col-name:\s*35%;[^}]*--tr-col-units:\s*11%;[^}]*--tr-col-grade:\s*16%;[^}]*--tr-col-status:\s*16%;[^}]*\}/s.test(globals),
  'صفحه: ستون کد ۲۲٪، نام ۳۵٪، واحد ۱۱٪، نمره ۱۶٪ و وضع ۱۶٪ است');
ok(/\.transcript-print-area \.tr-term-table th,\s*\.transcript-print-area \.tr-term-table td\s*\{[^}]*padding-left:\s*2px;[^}]*padding-right:\s*2px;/s.test(globals),
  'صفحه: فاصلهٔ افقی سلول‌های جدول نیمسال به ۲px رسید تا کد ۶–۷ رقمی یک‌خطی جا شود');
for (const [name, fallback] of [
  ['code', '17%'], ['name', '41%'], ['units', '10%'], ['grade', '15%'], ['status', '17%'],
] as const) {
  ok(view.includes(`var(--tr-col-${name}, ${fallback})`), `چاپ: fallback ستون ${name} روی ${fallback} حفظ شد`);
}
ok(/<td className="whitespace-nowrap p-1 font-mono text-center text-\[12px\]" dir="ltr">\{faDigits\(r\.courseCode\)\}<\/td>/.test(view),
  'سلول کد درس تک‌خطی است');

console.log('\n— برچسب‌های فوتر —');
ok(view.includes('معدل نیمسال:') && view.includes('امتیاز نیمسال:'),
  'سطر دوم فوتر «معدل نیمسال» و «امتیاز نیمسال» را صریح می‌گوید');
ok(view.includes('معدل کل:') && view.includes('امتیاز کل:'),
  'سطر تجمیعی هم «معدل کل»/«امتیاز کل» صریح است');
ok(!view.includes('موثر ترم:'), 'برچسب بلندِ «موثر ترم» کوتاه شده تا سطر یک‌خطی بماند');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
