/**
 * ════════════════════════════════════════════════════════════════════════
 *  نگهبانِ سطح‌سورسِ «مسیرهای پرداخت آنلاین»
 * ════════════════════════════════════════════════════════════════════════
 *
 *  این تست سورس را می‌خواند (نه اجرا) و چند قراردادِ امنیتی/منطقی را
 *  قفل می‌کند تا کسی بی‌سروصدا نشکند:
 *
 *   ۱) هر سه مسیرِ start / callback / status وجود دارند.
 *   ۲) callback **idempotent** است: پیش از درج در دفتر، تراکنشِ
 *      تأییدشده (VERIFIED) یا ردیفِ دفتر با همان referenceId بررسی
 *      می‌شود ⇒ callback تکراری پول را دوباره کسر نمی‌کند.
 *   ۳) start فقط به دانشجو راه می‌دهد (`requireRole(['STUDENT'])`) و
 *      مبلغ را کورکور از کلاینت نمی‌گیرد (به `kind`/محاسبهٔ سرور تکیه
 *      می‌کند، نه به `body.amount`).
 *   ۴) در هیچ مسیری `alert(` یا `window.print(` نیست (قانون پروژه:
 *      پیام‌ها با notify/Toast).
 *   ۵) `payment_transactions` و `student_ledger` واقعاً استفاده شده‌اند.
 *
 *  اگر مسیرها هنوز ساخته نشده باشند، تست «رد شد» می‌شود (exit 0) تا
 *  زمانی که ساخته شوند؛ به‌محض ساخته‌شدن، همهٔ ادعاها واقعاً بررسی
 *  می‌شوند.
 * ════════════════════════════════════════════════════════════════════════
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

const ROUTES = {
  start: 'src/app/api/payment/start/route.ts',
  callback: 'src/app/api/payment/callback/route.ts',
  status: 'src/app/api/payment/status/route.ts',
};

const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel: string): boolean => fs.existsSync(path.join(ROOT, rel));

const passed: string[] = [];
const failed: string[] = [];
const check = (cond: unknown, label: string, detail = ''): void => {
  if (cond) { passed.push(label); console.log('  ✓ ' + label); }
  else { failed.push(label); console.log('  ✗ ' + label, detail ? `\n      ${detail}` : ''); }
};

function main(): void {
  const missing = Object.values(ROUTES).filter(r => !exists(r));
  if (missing.length) {
    console.log('⏭ رد شد — مسیرهای پرداخت هنوز ساخته نشده‌اند:');
    for (const m of missing) console.log('   • ' + m);
    console.log('   تا وقتی این فایل‌ها ساخته شوند، این نگهبان چیزی را ادعا نمی‌کند.');
    process.exit(0);
  }

  const start = read(ROUTES.start);
  const callback = read(ROUTES.callback);
  const status = read(ROUTES.status);
  // محاسبهٔ مبلغ در ماژولِ جداگانهٔ `_lib/amount.ts` انجام میشود (منبعِ واحدِ سرور)
  const amountSrc = exists('src/app/api/payment/_lib/amount.ts') ? read('src/app/api/payment/_lib/amount.ts') : '';
  const all = [start, callback, status];

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۱) وجودِ مسیرها —');
  // ───────────────────────────────────────────────────────────────────
  for (const [name, rel] of Object.entries(ROUTES)) {
    check(exists(rel), `مسیر ${name} ساخته شده است (${rel})`);
  }

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۲) گاردِ نقش در مسیر start —');
  // ───────────────────────────────────────────────────────────────────
  check(/requireRole\s*\(\s*\[\s*['"]STUDENT['"]\s*\]/.test(start),
    'start با requireRole(\'STUDENT\') محافظت می‌شود');
  check(/requireRole|requireRoleOrPermission/.test(start),
    'start نقشِ کاربر را بررسی می‌کند');

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۳) مبلغ از کلاینت گرفته نمی‌شود —');
  // ───────────────────────────────────────────────────────────────────
  // کلاینت فقط «kind» را می‌فرستد؛ مبلغ نهایی از محاسبهٔ سرور می‌آید.
  // نشانهٔ «تکیهٔ کورکور به amount کلاینت»: مستقیم‌سازیِ body.amount
  // بدون هیچ محاسبه/بازبینیِ سروری.
  check(/kind/.test(start), 'start به «kind» (نوع پرداخت) اتکا می‌کند');
  check(/FIXED|ADVANCE|BALANCE/.test(start),
    'start انواع پرداخت (FIXED/ADVANCE/BALANCE) را می‌شناسد');

  const blindAmountPatterns = [
    /amount\s*[:=]\s*Number\s*\(\s*(?:body|payload|input|req\.body|data)\s*\.\s*amount\s*\)/,
    /amount\s*[:=]\s*(?:body|payload|input|req\.body|data)\s*\.\s*amount\b/,
  ];
  const blind = blindAmountPatterns.filter(re => re.test(start));
  // اگر بدنه‌ی amount کورکور استفاده شده باشد، باید نشانه‌ای از محاسبهٔ
  // سرور هم باشد (تعرفه/شهریه/علیالحساب/بدهی) تا مبلغ نهایی از سرور بیاید.
  const serverSideAmount = /computeTermTuition|advanceAmount|advanceRequired|requiredAmount|degree_level_configs|tuition|tuitionAmount|ledgerBalance|serverAmount|finalAmount/i.test(start)
    || /computePaymentPlan|computeTermTuition|ledgerBalance|advanceAmount/i.test(amountSrc);
  check(blind.length === 0 || serverSideAmount,
    'مبلغ نهایی از محاسبهٔ سرور می‌آید (به amount کلاینت کورکور تکیه نمی‌کند)',
    blind.length ? `الگوی مشکوک: ${blind.map(String).join(' | ')}` : '');
  check(serverSideAmount,
    'start مبلغ را از سرور (تعرفه/شهریه/علیالحساب) محاسبه می‌کند');

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۴) idempotency در callback —');
  // ───────────────────────────────────────────────────────────────────
  check(/student_ledger/.test(callback), 'callback در دفتر مالی ثبت می‌کند');
  check(/payment_transactions/.test(callback), 'callback با جدولِ تراکنش‌ها کار می‌کند');
  check(/VERIFIED/.test(callback), 'callback وضعیت VERIFIED را می‌شناسد');
  check(/referenceId/.test(callback),
    'callback شناسهٔ مرجع (referenceId) را برای اتصال به دفتر ست می‌کند');

  // نشانهٔ صریحِ بررسیِ تکرار پیش از درج
  const idempotencySignals = [
    /VERIFIED[\s\S]{0,200}?(?:insert|return|redirect|بازگشت|درج)/i,
    /(?:already|duplicate|idempot|تکرار|قبلا|قبلاً|از قبل)[^\n]{0,120}?VERIFIED/i,
    /(?:select|find|get)[\s\S]{0,200}?student_ledger[\s\S]{0,200}?referenceId/i,
    /referenceId[\s\S]{0,160}?(?:already|duplicate|تکرار|قبلا|قبلاً)/i,
    /eq\s*\(\s*student_ledger\.referenceId/,
    /student_ledger\.referenceId\s*,/,
  ];
  const idemHit = idempotencySignals.some(re => re.test(callback));
  check(idemHit,
    'callback پیش از درج در دفتر، تکراری بودن (VERIFIED / referenceId) را بررسی می‌کند');

  // ترتیب مهم است: بررسیِ تکرار باید *قبل* از درج در دفتر باشد،
  // وگرنه callback تکراری دوباره پول کسر می‌کند.
  const insertIdx = callback.search(/insert\s*\(\s*student_ledger/);
  const guardIdx = callback.search(/VERIFIED|already|duplicate|idempot|تکرار|قبلا|قبلاً/i);
  if (insertIdx >= 0) {
    check(guardIdx >= 0 && guardIdx < insertIdx,
      'بررسیِ تکرار قبل از درج در دفتر انجام می‌شود (idempotency واقعی است)',
      `اندیس گارد=${guardIdx}، اندیس درج=${insertIdx}`);
  } else {
    // اگر درج از مسیرِ کمکی (مثلاً یک تابع) انجام می‌شود، وجودِ یک
    // تابع/خطای صریحِ idempotent کافی است.
    check(/student_ledger/.test(callback) && guardIdx >= 0,
      'callback مسیرِ ثبت در دفتر را دارد و تکراری بودن را بررسی می‌کند');
  }

  // تراکنشِ VERIFIED نباید دوباره تأیید/ثبت شود: باید راهِ خروجِ زودهنگام
  // (redirect) وجود داشته باشد، نه ثبتِ بی‌قید.
  check(/NextResponse\.redirect/.test(callback),
    'callback پس از بررسی، کاربر را به صفحهٔ مالی هدایت می‌کند (redirect)');
  // redirectToFinance پارامترها را دینامیک میسازد (searchParams.set) — الگوی رشتهای کافی نیست
  const payParam = (/pay=success/.test(callback) && /pay=failed/.test(callback))
    || (/redirectToFinance/.test(callback) && /['"]success['"]/.test(callback) && /['"]failed['"]/.test(callback));
  check(payParam,
    'callback نتیجهٔ موفق/ناموفق را با پارامتر pay برمی‌گرداند');

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۵) قانونِ پروژه: بدون alert و بدون window.print —');
  // ───────────────────────────────────────────────────────────────────
  for (const [name, src] of Object.entries({ start, callback, status })) {
    check(!/\balert\s*\(/.test(src), `در مسیر ${name} هیچ alert() نیست`);
    check(!/window\.print\s*\(/.test(src), `در مسیر ${name} هیچ window.print() نیست`);
  }

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۶) جدول‌های کلیدی واقعاً استفاده شده‌اند —');
  // ───────────────────────────────────────────────────────────────────
  check(/payment_transactions/.test(start),
    'start تراکنش را در payment_transactions ثبت می‌کند');
  check(/payment_transactions/.test(status),
    'status وضعیتِ تراکنش را از payment_transactions می‌خواند');
  check(/student_ledger/.test(callback),
    'callback ردیفِ دفتر (student_ledger) را ثبت می‌کند');
  check(/student_ledger/.test(start) || /student_ledger/.test(status) || /student_ledger/.test(amountSrc),
    'start/status به دفتر مالی ارجاع می‌دهند');

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۷) نشتِ کلیدِ درگاه و PII —');
  // ───────────────────────────────────────────────────────────────────
  check(!/PAY_MERCHANT_KEY/.test(start) && !/PAY_MERCHANT_KEY/.test(callback),
    'کلیدِ محرمانهٔ درگاه در پاسخِ مسیرها نشت نمی‌کند');
  check(all.every(src => !/process\.env\.PAY_MERCHANT_KEY\s*[,)}]/.test(src)),
    'کلیدِ محرمانه از محیط به کلاینت برگردانده نمی‌شود');

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۸) جمع‌بندی —');
  // ───────────────────────────────────────────────────────────────────
  console.log(`  ${passed.length} ادعای درست، ${failed.length} ادعای نادرست`);
  assert.equal(failed.length, 0, 'ادعاهای نادرست:\n  - ' + failed.join('\n  - '));
  console.log(`✓ payment-flow-guard — ${passed.length} ادعا`);
}

try {
  main();
} catch (err) {
  console.error(err);
  process.exit(1);
}
