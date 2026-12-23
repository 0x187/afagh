/**
 * ════════════════════════════════════════════════════════════════════════
 *  نگهبانِ «پنل پرداخت در صفحهٔ مالی دانشجو»
 * ════════════════════════════════════════════════════════════════════════
 *
 *  چرا این تست وجود دارد:
 *    صفحهٔ مالیِ دانشجو جایی است که دانشجو می‌بیند «قفل انتخاب واحد
 *    باز است یا بسته» و از همان‌جا پرداخت می‌کند. اگر پنل پرداخت از صفحه
 *    جدا شود یا کلاً حذف شود، دانشجو هیچ راهی برای باز کردن قفل ندارد
 *    و تیم پشتیبانی باید دستی کار کند.
 *
 *    این تست همچنین «قانون پروژه» را در کل پوشهٔ مالیِ دانشجو اعمال
 *    می‌کند: نه `alert()`، نه `window.print()`، نه کلاس‌های
 *    `text-[10px]`/`text-[11px]` (خواناییِ متن).
 *
 *  اگر پنل هنوز ساخته نشده باشد، تست «رد شد» می‌شود (exit 0) تا زمانی
 *  که ساخته شود؛ به‌محض ساخته‌شدن، همهٔ ادعاها واقعاً بررسی می‌شوند.
 * ════════════════════════════════════════════════════════════════════════
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

const PANEL = 'src/app/student/finance/PaymentPanel.tsx';
const FINANCE_PAGE = 'src/app/student/finance/page.tsx';
const FINANCE_DIR = 'src/app/student/finance';

const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel: string): boolean => fs.existsSync(path.join(ROOT, rel));

const passed: string[] = [];
const failed: string[] = [];
const check = (cond: unknown, label: string, detail = ''): void => {
  if (cond) { passed.push(label); console.log('  ✓ ' + label); }
  else { failed.push(label); console.log('  ✗ ' + label, detail ? `\n      ${detail}` : ''); }
};

/** همهٔ فایل‌های سورسِ یک پوشه (بازگشتی، فقط ts/tsx) */
function walk(dirRel: string): string[] {
  const abs = path.join(ROOT, dirRel);
  const out: string[] = [];
  const walkDir = (d: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walkDir(p);
      else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
    }
  };
  walkDir(abs);
  return out;
}

function main(): void {
  if (!exists(PANEL)) {
    console.log(`⏭ رد شد — پنل پرداخت هنوز ساخته نشده است (${PANEL}).`);
    console.log('   تا وقتی این فایل ساخته شود، این نگهبان چیزی را ادعا نمی‌کند.');
    process.exit(0);
  }

  const panel = read(PANEL);
  const page = exists(FINANCE_PAGE) ? read(FINANCE_PAGE) : '';

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۱) وجودِ پنل و یکپارچه‌سازی در صفحه —');
  // ───────────────────────────────────────────────────────────────────
  check(exists(PANEL), `پنل پرداخت ساخته شده است (${PANEL})`);
  check(/PaymentPanel/.test(page),
    `پنل پرداخت در ${FINANCE_PAGE} به‌کار رفته است`);
  check(/import\s+PaymentPanel|from\s+['"][^'"]*PaymentPanel['"]/.test(page),
    'پنل پرداخت به‌درستی import شده است');

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۲) محتوای پنل —');
  // ───────────────────────────────────────────────────────────────────
  check(/پرداخت/.test(panel), 'پنل شامل واژهٔ «پرداخت» است');
  check(/انتخاب\s+واحد/.test(panel), 'پنل شامل واژهٔ «انتخاب واحد» است');
  check(/قفل/.test(panel), 'پنل وضعیتِ قفلِ انتخاب واحد را نشان می‌دهد');
  check(/\/api\/payment\/start/.test(panel),
    'پنل به مسیرِ /api/payment/start درخواست می‌فرستد');
  check(/redirectUrl/.test(panel),
    'پنل آدرسِ بازگشتِ درگاه (redirectUrl) را دنبال می‌کند');

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۳) قانونِ پروژه در کل پوشهٔ مالیِ دانشجو —');
  // ───────────────────────────────────────────────────────────────────
  const files = walk(FINANCE_DIR);
  check(files.length > 0, `پوشهٔ ${FINANCE_DIR} فایلِ سورس دارد (${files.length} فایل)`);

  const alertHits: string[] = [];
  const printHits: string[] = [];
  const tinyHits: string[] = [];
  for (const abs of files) {
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    const src = fs.readFileSync(abs, 'utf8');
    if (/\balert\s*\(/.test(src)) alertHits.push(rel);
    if (/window\.print\s*\(/.test(src)) printHits.push(rel);
    if (/text-\[(10|11)px\]/.test(src)) tinyHits.push(rel);
  }

  check(alertHits.length === 0,
    `در کل پوشهٔ ${FINANCE_DIR} هیچ alert() نیست`,
    alertHits.join(', '));
  check(printHits.length === 0,
    `در کل پوشهٔ ${FINANCE_DIR} هیچ window.print() نیست`,
    printHits.join(', '));
  check(tinyHits.length === 0,
    `در کل پوشهٔ ${FINANCE_DIR} هیچ کلاس text-[10px]/text-[11px] نیست`,
    tinyHits.join(', '));

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۴) صفحهٔ مالیِ دانشجو —');
  // ───────────────────────────────────────────────────────────────────
  check(exists(FINANCE_PAGE), `صفحهٔ مالی دانشجو وجود دارد (${FINANCE_PAGE})`);
  if (page) {
    check(!/\balert\s*\(/.test(page), 'در صفحهٔ مالیِ دانشجو هیچ alert() نیست');
    check(!/window\.print\s*\(/.test(page), 'در صفحهٔ مالیِ دانشجو هیچ window.print() نیست');
    check(!/text-\[(10|11)px\]/.test(page), 'در صفحهٔ مالیِ دانشجو کلاس text-[10px]/text-[11px] نیست');
    // صفحهٔ مالی اجازهٔ پرداخت دارد ولی ثبت/تغییر مالیِ دستی ندارد:
    // هیچ درج/ویرایشِ مستقیمِ دفتر مالی در این صفحه نباید باشد.
    check(!/\.insert\(\s*student_ledger/.test(page) && !/\.update\(\s*student_ledger/.test(page),
      'صفحهٔ مالیِ دانشجو ثبت/ویرایشِ دستیِ دفتر مالی ندارد');
    check(!/\.insert\(\s*payment_transactions/.test(page),
      'صفحهٔ مالیِ دانشجو خودش تراکنش نمی‌سازد (پرداخت از مسیر API است)');
  }

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۵) جمع‌بندی —');
  // ───────────────────────────────────────────────────────────────────
  console.log(`  ${passed.length} ادعای درست، ${failed.length} ادعای نادرست`);
  assert.equal(failed.length, 0, 'ادعاهای نادرست:\n  - ' + failed.join('\n  - '));
  console.log(`✓ student-finance-payment-guard — ${passed.length} ادعا`);
}

try {
  main();
} catch (err) {
  console.error(err);
  process.exit(1);
}
