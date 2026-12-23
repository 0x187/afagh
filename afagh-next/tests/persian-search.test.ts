/**
 * جست‌وجوی فارسی — «ي» با «ی» و «ك» با «ک» باید همدیگر را پیدا کنند.
 * هم سمت کاربر (normalizeFa/faIncludes) و هم سمت دیتابیس (normCol).
 *
 * بخش دوم: جست‌وجوی «نام + نام خانوادگی» با هم (fullNameCond) —
 * «علی رضایی» یک‌جا، «رضایی علی» برعکس، و پسوندِ فامیل.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  faAllTokens,
  faIncludes,
  faLikePattern,
  fullNameCond,
  nameTokens,
  normalizeFa,
  normCol,
} from '../src/lib/persian-search';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8');
/** متنِ SQL تولیدشده (برای بازرسی ساختاری، بدون اجرای دیتابیس) */
const sqlText = (v: unknown) => JSON.stringify((v as { queryChunks?: unknown })?.queryChunks ?? v);

console.log('\n— normalizeFa —');
ok(normalizeFa('علي') === 'علی', 'ي عربی → ی فارسی');
ok(normalizeFa('كتاب') === 'کتاب', 'ك عربی → ک فارسی');
ok(normalizeFa('فاطمة') === 'فاطمه', 'ة → ه');
ok(normalizeFa('مؤمن') === 'مومن', 'ؤ → و');
ok(normalizeFa('رئیس') === 'رییس', 'ئ → ی');
ok(normalizeFa('أحمد إبراهيم آذر') === 'احمد ابراهیم اذر', 'أ/إ/آ → ا + ي → ی');
ok(normalizeFa('  علی‌رضا  ') === 'علی رضا', 'نیم‌فاصله → فاصله + trim');
ok(normalizeFa(null) === '', 'ورودی null → رشته خالی');
ok(normalizeFa('123') === '123', 'کد لاتین دست‌نخورده می‌ماند');

console.log('\n— faIncludes —');
ok(faIncludes('علی رضایی', 'علي') === true, 'جستجوی «علي» نام «علی» را پیدا می‌کند');
ok(faIncludes('کتابخانه', 'كتاب') === true, 'جستجوی «كتاب» عنوان «کتاب» را پیدا می‌کند');
ok(faIncludes('مهندسی', '') === true, 'عبارت خالی → همه');
ok(faIncludes('مهندسی کامپیوتر', 'عمران') === false, 'نامرتبط → false');
ok(faIncludes(null, 'علی') === false, 'haystack خالی → false');

console.log('\n— faLikePattern / normCol —');
ok(faLikePattern('علي') === '%علی%', 'الگوی LIKE نرمال‌شده با % ساخته می‌شود');
{
  const v = normCol('x' as never) as unknown as { queryChunks?: { value?: unknown }[] };
  const s = JSON.stringify(v?.queryChunks ?? v);
  ok(s.includes('ي') && s.includes('ی') && s.includes('آ'), 'normCol حروف دو املایی را REPLACE می‌کند');
  ok(s.includes('8204'), 'normCol نیم‌فاصله (chr 8204) را به فاصله تبدیل می‌کند');
}

console.log('\n— nameTokens —');
{
  const t = nameTokens('علی رضایی');
  ok(t.length === 2 && t[0] === 'علی' && t[1] === 'رضایی', '«علی رضایی» → دو توکن');
  ok(nameTokens('  علی   رضایی ').length === 2, 'فاصله‌های تکراری توکن اضافه نمی‌سازند');
  ok(nameTokens('ذکريا')[0] === 'ذکریا', 'توکن با ي عربی نرمال می‌شود');
  ok(nameTokens('دهقان‌خانقاهی').join(' ') === 'دهقان خانقاهی', 'نیم‌فاصلهٔ ورودی → فاصله (و دو توکن)');
  ok(nameTokens('').length === 0 && nameTokens(null).length === 0, 'عبارت خالی → بدون توکن');
  ok(nameTokens('a b c d e f g h').length === 6, 'سقف ۶ توکن (جلوگیری از کوئری سنگین)');
}

console.log('\n— faAllTokens (فیلتر کلاینتی هم‌رفتار با SQL) —');
{
  ok(faAllTokens('علی خضرلو', 'خضرلو علی') === true, 'ترتیب برعکس هم پیدا می‌شود');
  ok(faAllTokens('علي خضرلو', 'علی خضرلو') === true, 'ي عربی در داده ↔ ی فارسی در ورودی');
  ok(faAllTokens('دهقان خانقاهی', 'دهقان‌خانقاهی') === true, 'نیم‌فاصلهٔ ورودی');
  ok(faAllTokens('علی خضرلو', 'رضایی') === false, 'نامرتبط → false');
  ok(faAllTokens('هرچیز', '') === true, 'عبارت خالی → همه');
}

console.log('\n— fullNameCond —');
{
  const two = fullNameCond('f' as never, 'l' as never, 'علی رضایی');
  ok(two !== null, 'برای عبارت دوکلمه‌ای شرط ساخته می‌شود');
  const s = sqlText(two);
  ok(s.includes('AND'), 'توکن‌ها با AND ترکیب می‌شوند (نه تطبیق کلِ عبارت)');
  ok(s.includes('علی') && s.includes('رضایی'), 'هر دو توکن در شرط حاضرند');
  ok(s.includes('ILIKE') && s.includes('ESCAPE'), 'تطبیق درصدی با ESCAPE ساخته می‌شود');
  ok(s.includes('COALESCE'), 'نامِ کامل با COALESCE ساخته می‌شود (نام/فامیل تهی هم امن است)');

  // ترتیب برعکس باید همان مجموعهٔ توکن را بدهد
  const rev = sqlText(fullNameCond('f' as never, 'l' as never, 'رضایی علی'));
  ok(rev.includes('علی') && rev.includes('رضایی'), 'ترتیب برعکس هم همان دو توکن را دارد');

  // تک‌کلمه = همان رفتار قدیمِ درصدی (پسوند/میانِ فامیل)
  const one = sqlText(fullNameCond('f' as never, 'l' as never, 'ضرلو'));
  ok(one.includes('ضرلو') && !one.includes('AND'), 'تک‌کلمه یک شرط درصدی است (پسوند فامیل پیدا می‌شود)');

  // wildcard کاربر باید خنثی شود
  ok(sqlText(fullNameCond('f' as never, 'l' as never, 'a%b')).includes('\\%'), '٪ کاربر با \\ خنثی می‌شود');

  ok(fullNameCond('f' as never, 'l' as never, '   ') === null, 'عبارت خالی → null (شرطی اضافه نمی‌شود)');
}

console.log('\n— پوشش: همهٔ جست‌وجوهای نام از fullNameCond استفاده می‌کنند —');
{
  // اگر جایی به ILIKE خام برگردد، «علی رضایی» دوباره ۰ ردیف می‌دهد.
  const mustUse = [
    'app/admin/students/page.tsx',
    'app/admin/students/staff-data.ts',
    'app/admin/students/report-data.ts',
    'app/admin/finance/desk/page.tsx',
    'app/admin/finance/desk/actions.ts',
    'app/admin/student-cards/page.tsx',
    'app/admin/manual-enroll/actions.ts',
    'app/admin/reports/report-helpers.ts',
    'app/admin/reports/r-staff.ts',
    'app/admin/reports/r-prof-class.ts',
    'app/admin/reports/r-exam.ts',
    'app/admin/reports/r-finance.ts',
    'lib/finance-engine/list-students.ts',
  ];
  for (const rel of mustUse) {
    const src = read(rel);
    ok(/fullNameCond\(/.test(src), `${rel}: از fullNameCond استفاده می‌کند`);
    ok(!/(users|u|pu)\.(firstName|lastName)\}?[^;\n]*ILIKE[^;\n]*(firstName|lastName)/.test(src),
      `${rel}: جست‌وجوی خامِ نام باقی نمانده`);
  }
}

console.log('\n— گزارش‌گیری از فهرست دانشجویان — گیتِ اجرا و خروجی —');
{
  const data = read('app/admin/students/report-data.ts');
  const page = read('app/admin/students/page.tsx');
  const panel = read('app/admin/students/ReportPanel.tsx');
  const route = read('app/admin/students/report/route.ts');

  ok(/rep'\) === '1'/.test(data), 'گیتِ اجرا با rep=1 تعریف شده است');
  ok(/repRan\s*\?\s*\n?\s*runStudentReport/.test(page), 'گزارش فقط وقتی اجرا می‌شود که کاربر «اجرا» زده باشد');
  ok(/!ran &&/.test(panel), 'قبل از اجرا حالتِ خالی (بدون ردیف) نمایش داده می‌شود');
  ok(/اجرای گزارش/.test(panel), 'دکمهٔ «اجرای گزارش» وجود دارد');
  ok(/text-\[10px\]|text-\[11px\]/.test(panel) === false, 'پنل از پله‌های متن مجاز استفاده می‌کند');
  ok(/\\uFEFF/.test(data), 'خروجی CSV با BOM ساخته می‌شود (Excel فارسی)');
  ok(/text\/csv/.test(route), 'مسیر خروجی content-type درست دارد');
  ok(/requireRoleOrPermission/.test(route), 'مسیر خروجی احراز هویت دارد');
  ok(/entryYear/.test(data) && /major/.test(data) && /degreeLevelId/.test(data) && /status/.test(data),
    'فیلترهای ورودی/رشته/مقطع/وضعیت در گزارش هست');
}

if (fail) { console.log(`\n✗ ${fail} failed, ${pass} passed`); process.exit(1); }
console.log(`\n✓ همه (${pass}) گذشت`);
