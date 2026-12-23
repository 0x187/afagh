/**
 * ════════════════════════════════════════════════════════════════════════
 *  نگهبانِ کارتابل کارشناس مالی — تستِ ایستا (بدون DB)
 * ════════════════════════════════════════════════════════════════════════
 *
 *  چرا این گارد:
 *    در بازبینیِ UX کارتابل مالی، سه باگِ واقعی پیدا شد که هرکدام
 *    «عددِ غلط» یا «ناوبریِ شکسته» به کاربر نشان می‌دادند:
 *
 *      ۱) فیلترِ «فقط دانشجویان بدهکاران» **بعد** از صفحه‌بندی اعمال
 *         می‌شد ⇒ صفحه‌ها ناقص، شمارنده‌ها و صفحه‌بندی نادرست
 *         (نمونهٔ واقعی: «۳۱ از ۴٬۴۸۰» با ۹۰ صفحه).
 *      ۲) جمعِ KPIها روی سقفِ ۵٬۰۰۰ دانشجو بریده می‌شد، ولی شمارنده
 *         کلِ جمعیت را نشان می‌داد ⇒ اعدادِ KPI با جمعیت نمی‌خواندند.
 *      ۳) لینک‌های صفحه‌بندی پارامترِ «همهٔ وضعیت‌ها» را دور می‌ریختند ⇒
 *         با یک کلیک روی «بعدی»، دامنهٔ داده عوض می‌شد.
 *      ۴) جست‌وجوی نام با `ILIKE` خام انجام می‌شد ⇒ «ي/ك/ة» یکسان نمی‌شدند
 *         و «ذکریا» (کیبورد فارسی) دانشجوی «ذكريا» (دادهٔ کهن) را پیدا
 *         نمی‌کرد؛ نتیجه: «۰ از ۰» برای نامی که وجود دارد.
 *
 *  این گارد جلوی برگشتِ همان اشکال‌ها را می‌گیرد.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string, detail = ''): void => {
  if (c) { pass++; console.log('  ✓', m); }
  else { fail++; console.log('  ✗', m, detail ? `\n      ${detail}` : ''); }
};
const read = (p: string) => readFileSync(path.join(ROOT, p), 'utf8');

const ENGINE = read('src/lib/finance-engine/list-students.ts');
const PAGE = read('src/app/admin/finance/page.tsx');

console.log('\n۱) فیلترِ بدهکاران پیش از صفحه‌بندی اعمال می‌شود');
{
  const debtorIdx = ENGINE.indexOf('WHERE balance > 0');
  const limitIdx = ENGINE.indexOf('LIMIT ${opts.limit}');
  ok(debtorIdx > 0, 'فیلترِ «مانده > 0» در موتور هست');
  ok(limitIdx > 0, 'برشِ صفحه در موتور هست');
  ok(debtorIdx < limitIdx, 'فیلترِ بدهکاران پیش از LIMIT اعمال می‌شود',
    `debtor=${debtorIdx} limit=${limitIdx}`);
  ok(!/OFFSET[^\n]*\n[\s\S]{0,400}?onlyDebtors\s*\?\s*sql`WHERE balance > 0`/.test(ENGINE),
    'فیلترِ بدهکاران در CTE اعمال می‌شود، نه بعد از OFFSET');
}

console.log('\n۲) KPIها روی کلِ جمعیت حساب می‌شوند (نه سقفِ ۵۰۰۰)');
{
  ok(!/limit:\s*5000|Math\.min\(Math\.max\(filters\.limit \?\? 5000/.test(ENGINE),
    'سقفِ ۵۰۰۰ حذف شده است');
  ok(/SUM\(f\.charges\) OVER \(\)/.test(ENGINE), 'جمع‌ها با پنجره (OVER) روی کلِ مجموعه گرفته می‌شوند');
  ok(/total_all/.test(ENGINE) && /total_debtors/.test(ENGINE), 'شمارندهٔ کل و شمارندهٔ بدهکار جداگانه می‌آید');
}

console.log('\n۳) صفحه‌بندی همهٔ فیلترها را حفظ می‌کند');
{
  ok(/params\.set\('all'/.test(PAGE), 'پارامترِ «all» در لینکِ صفحه‌بندی حفظ می‌شود');
  ok(/params\.set\('debtors'/.test(PAGE), 'پارامترِ «debtors» در لینکِ صفحه‌بندی حفظ می‌شود');
  ok(/params\.set\('q'/.test(PAGE), 'پارامترِ جست‌وجو در لینکِ صفحه‌بندی حفظ می‌شود');
}

console.log('\n۴) تیکِ «همهٔ وضعیت‌ها» واقعاً اثر دارد');
{
  ok(/allList\.includes\('0'\)/.test(PAGE), 'حالتِ صریحِ «فقط در حال تحصیل» (all=0) پشتیبانی می‌شود');
  ok(/<input type="hidden" name="all" value="0" \/>/.test(PAGE),
    'ورودیِ پنهانِ all=0 تا برداشتنِ تیک هم مؤثر باشد');
  ok(!/statusScope = .*search !== ''/.test(PAGE),
    'جست‌وجو دیگر به‌زور همهٔ وضعیت‌ها را فعال نمی‌کند');
}

console.log('\n۵) دامنهٔ نیمسال و برچسبِ رشته دیده می‌شوند');
{
  ok(/scopeTermTitle \?\? 'همهٔ نیمسال‌ها'/.test(PAGE), 'ترمِ دامنه در سربرگ نمایش داده می‌شود');
  ok(!/<span className="hidden">\{scopeTermTitle/.test(PAGE), 'ترمِ دامنه دیگر مخفی نیست');
  ok(/\{m\.label\}/.test(PAGE), 'فهرستِ رشته از برچسبِ یکتا (نام+مقطع) استفاده می‌کند');
}

console.log('\n۶) شمارهٔ صفحه و بازهٔ نمایش');
{
  ok(/pageWindow/.test(PAGE), 'شمارهٔ صفحه‌ها نمایش داده می‌شود');
  ok(/rangeTo = students\.length \? rangeFrom \+ students\.length - 1/.test(PAGE),
    'بازهٔ «نمایش X تا Y» با تعدادِ واقعیِ ردیف‌ها می‌خواند');
}

console.log('\n۷) جست‌وجوی نام: نرمال‌سازیِ فارسی + «نام + نام خانوادگی» با هم');
{
  // پیش‌تر «ذکریا» (کیبورد فارسی) دانشجوی «ذكريا» را پیدا نمی‌کرد؛
  // و «علی رضایی» که یک‌جا تایپ می‌شود هیچ‌وقت پیدا نمی‌شد (هر ستون جدا سنجیده می‌شد).
  const DESK_PAGE = read('src/app/admin/finance/desk/page.tsx');
  const DESK_ACTIONS = read('src/app/admin/finance/desk/actions.ts');
  const files: Array<[string, string]> = [
    ['کارتابل (موتور)', ENGINE],
    ['میز کار مالی (صفحه)', DESK_PAGE],
    ['میز کار مالی (اکشن)', DESK_ACTIONS],
  ];
  ok(/fullNameCond\(/.test(ENGINE), 'کارتابل: نام و نام خانوادگی با هم جست‌وجو می‌شوند');
  ok(/toEnDigits/.test(ENGINE), 'کارتابل: ارقامِ فارسی برای کدِ ملی/دانشجویی انگلیسی می‌شود');
  for (const [label, src] of files) {
    ok(!/`\$\{users\.firstName\} ILIKE/.test(src), `${label}: جست‌وجوی نامِ خام باقی نمانده`);
    ok(!/`\$\{users\.lastName\} ILIKE/.test(src), `${label}: جست‌وجوی نامِ خانوادگیِ خام باقی نمانده`);
  }
  ok(/fullNameCond\(/.test(DESK_PAGE), 'میز کار مالی: نام کامل جست‌وجو می‌شود');
  ok(/fullNameCond\(/.test(DESK_ACTIONS), 'جست‌وجوی سروریِ میز کار مالی: نام کامل جست‌وجو می‌شود');
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
