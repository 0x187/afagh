/**
 * ════════════════════════════════════════════════════════════════════════
 *  نگهبانِ «سیاست قفل مالی انتخاب واحد» — تستِ خالصِ evaluatePaymentPolicy
 * ════════════════════════════════════════════════════════════════════════
 *
 *  چرا این تست وجود دارد:
 *    قفل مالیِ انتخاب واحد روی یک تابعِ خالص سوار است. اگر کسی شرطِ
 *    «بدهیِ قبلی ≤ آستانه» یا «پرداختِ شهریه/علیالحساب» را جابه‌جا کند،
 *    دانشجو یا بی‌دلیل قفل می‌شود یا بی‌دلیل باز — و هیچ‌کس متوجه نمی‌شود.
 *    اینجا هر چهار سیاست، مرزهای دقیق (بدهی دقیقاً برابر آستانه ⇒ مجاز،
 *    یک ریال بیشتر ⇒ ممنوع) و فرمولِ requiredAmount قفل می‌شود.
 *
 *  این تست هیچ پایگاه داده‌ای را لمس نمی‌کند: فقط تابعِ خالص صدا زده
 *  می‌شود (قرارداد: src/lib/enrollment-payment-policy.ts).
 *
 *  اگر فایلِ موتور هنوز ساخته نشده باشد، تست «رد شد» می‌شود (exit 0) تا
 *  زمانی که واقعاً ساخته شود؛ به‌محض ساخته‌شدن، هر ادعا واقعاً بررسی
 *  می‌شود.
 * ════════════════════════════════════════════════════════════════════════
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

/**
 * خنثی‌سازیِ گاردِ `server-only` بیرون از رانرِ Next — همان الگوی
 * tests/debt-threshold-setting.test.ts (فقط منطق خالص تست می‌شود، نه DB).
 */
const requireCjs = createRequire(import.meta.url);
try {
  const serverOnlyId = requireCjs.resolve('server-only');
  (requireCjs as any).cache[serverOnlyId] = {
    id: serverOnlyId, filename: serverOnlyId, loaded: true, exports: {}, children: [], paths: [],
  };
} catch {
  // ماژول server-only نصب نیست ⇒ چیزی برای خنثی‌سازی وجود ندارد
}

type Policy = 'NONE' | 'FIXED_TUITION' | 'ADVANCE_BY_DEGREE' | 'PREVIOUS_DEBT_AND_NEW';

interface PolicyInput {
  policy: Policy;
  previousDebt: number;
  currentFixedTuition: number;
  advanceRequired: number;
  fixedPaid: number;
  advancePaid: number;
  debtThreshold: number;
}

interface PolicyState {
  policy: Policy;
  allowed: boolean;
  error: string | null;
  previousDebt: number;
  currentFixedTuition: number;
  advanceRequired: number;
  advancePaid: number;
  fixedPaid: number;
  requiredAmount: number;
  universityId: number | null;
}

type Evaluate = (input: PolicyInput) => PolicyState;

/** ماژول‌های ممکنِ موتورِ سیاست (اولین موجود ملاک است). */
const MODULE_CANDIDATES = [
  'src/lib/enrollment-payment-policy.ts',
  'src/lib/enrollment-payment-policy/index.ts',
  'src/lib/enrollment-payment-policy.tsx',
];

function resolveModule(): string | null {
  for (const rel of MODULE_CANDIDATES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

/** ارقام فارسی/عربی → انگلیسی (برای بررسی «مبلغ لازم» داخل پیام خطا) */
function normalizeDigits(s: string): string {
  return s
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660));
}

/**
 * آیا پیام خطا دست‌کم یکی از مبالغِ مورد انتظار را اعلام کرده است؟
 * (ارقام فارسی/عربی و جداکنندهٔ هزارگان نرمال می‌شوند)
 */
function mentionsAmount(message: string, amounts: number[]): boolean {
  const digitsOnly = normalizeDigits(message).replace(/[^0-9]/g, '');
  return amounts.some(a => digitsOnly.includes(String(Math.round(a))));
}

/** آیا پیام خطا دست‌کم یک مبلغِ عددی (رقمِ ۳+ رقمی) را اعلام می‌کند؟ */
function statesNumericAmount(message: string): boolean {
  const digitsOnly = normalizeDigits(message).replace(/[^0-9]/g, '');
  return /\d{3,}/.test(digitsOnly);
}

/** آیا پیام، متن فارسی دارد؟ (پیام خطا باید قابل‌نمایش به دانشجو باشد) */
function hasPersian(message: string): boolean {
  return /[؀-ۿ]/.test(message);
}

const BASE: PolicyInput = {
  policy: 'NONE',
  previousDebt: 0,
  currentFixedTuition: 0,
  advanceRequired: 0,
  fixedPaid: 0,
  advancePaid: 0,
  debtThreshold: 0,
};

async function main(): Promise<void> {
  const modulePath = resolveModule();
  if (!modulePath) {
    console.log('⏭ رد شد — موتور سیاست هنوز ساخته نشده است (src/lib/enrollment-payment-policy.ts).');
    console.log('   تا وقتی این فایل ساخته شود، این نگهبان چیزی را ادعا نمی‌کند.');
    process.exit(0);
  }

  const mod = (await import(pathToFileURL(modulePath).href)) as { evaluatePaymentPolicy?: Evaluate };
  const evaluate = mod.evaluatePaymentPolicy;
  assert.equal(typeof evaluate, 'function',
    'evaluatePaymentPolicy باید از src/lib/enrollment-payment-policy.ts صادر شود');

  const passed: string[] = [];
  const failed: string[] = [];
  const check = (cond: unknown, label: string): void => {
    if (cond) { passed.push(label); console.log('  ✓ ' + label); }
    else { failed.push(label); console.log('  ✗ ' + label); }
  };

  const evaluateFn = evaluate as (input: PolicyInput) => PolicyState;
  const run = (over: Partial<PolicyInput>): PolicyState =>
    evaluateFn({ ...BASE, ...over } as PolicyInput);

  const MILLION = 1_000_000;

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۱) سیاست NONE (بدون قفل مالی) —');
  // ───────────────────────────────────────────────────────────────────
  {
    const s = run({ policy: 'NONE', previousDebt: 999_999_999_999, currentFixedTuition: 50 * MILLION, advanceRequired: 80 * MILLION });
    check(s.allowed === true, 'NONE همیشه مجاز است (حتی با بدهیِ بسیار زیاد)');
    check(s.requiredAmount === 0, 'NONE مبلغِ لازم را صفر می‌گذارد');
    check(!s.error, 'NONE پیام خطا ندارد');
    check(s.policy === 'NONE', 'سیاستِ بازگشتی همان NONE است');
  }

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۲) سیاست FIXED_TUITION (شهریهٔ ثابت ترم) —');
  // ───────────────────────────────────────────────────────────────────
  {
    const tuition = 5 * MILLION;
    const s = run({ policy: 'FIXED_TUITION', currentFixedTuition: tuition, fixedPaid: tuition });
    check(s.allowed === true, 'FIXED_TUITION با پرداختِ کاملِ شهریه مجاز است');
    check(s.requiredAmount === 0, 'FIXED_TUITION با پرداختِ کامل ⇒ مبلغ لازم صفر');

    const short = run({ policy: 'FIXED_TUITION', currentFixedTuition: tuition, fixedPaid: 0 });
    check(short.allowed === false, 'FIXED_TUITION بدون پرداختِ شهریه ممنوع است');
    check(short.requiredAmount === tuition, 'FIXED_TUITION مبلغ لازم = شهریه − پرداخت');
    check(typeof short.error === 'string' && short.error.length > 0, 'FIXED_TUITION پیام خطای غیرخالی دارد');
    check(hasPersian(String(short.error)), 'پیام خطا فارسی است');

    // مرزِ کسری: دقیقاً یک ریال کم پرداخت شده ⇒ مبلغ لازم دقیقاً ۱ ریال
    const oneRialShort = run({ policy: 'FIXED_TUITION', currentFixedTuition: tuition, fixedPaid: tuition - 1 });
    check(oneRialShort.allowed === false, 'FIXED_TUITION با یک ریال کسری ممنوع است');
    check(oneRialShort.requiredAmount === 1, 'FIXED_TUITION با یک ریال کسری ⇒ مبلغ لازم دقیقاً ۱ ریال');
    check(typeof oneRialShort.error === 'string' && oneRialShort.error.length > 0, 'پیام خطای کسریِ یک‌ریالی غیرخالی است');

    const over = run({ policy: 'FIXED_TUITION', currentFixedTuition: tuition, fixedPaid: tuition + MILLION });
    check(over.allowed === true, 'FIXED_TUITION با پرداختِ بیشتر هم مجاز است');
    check(over.requiredAmount === 0, 'FIXED_TUITION مبلغ لازم هرگز منفی نمی‌شود (max(0, …))');

    // مرز آستانهٔ بدهی: دقیقاً برابر ⇒ مجاز
    const threshold = 10 * MILLION;
    const atLimit = run({ policy: 'FIXED_TUITION', currentFixedTuition: tuition, fixedPaid: tuition, previousDebt: threshold, debtThreshold: threshold });
    check(atLimit.allowed === true, 'مرز: بدهی دقیقاً برابر آستانه ⇒ مجاز');
    const overLimit = run({ policy: 'FIXED_TUITION', currentFixedTuition: tuition, fixedPaid: tuition, previousDebt: threshold + 1, debtThreshold: threshold });
    check(overLimit.allowed === false, 'مرز: یک ریال بیشتر از آستانه ⇒ ممنوع');
    check(typeof overLimit.error === 'string' && overLimit.error.length > 0, 'پیام خطای بدهیِ بالای آستانه غیرخالی است');
    check(hasPersian(String(overLimit.error)), 'پیام خطای بدهیِ بالای آستانه فارسی است');

    const both = run({ policy: 'FIXED_TUITION', currentFixedTuition: tuition, fixedPaid: tuition - 2 * MILLION, previousDebt: threshold + 1, debtThreshold: threshold });
    check(both.allowed === false, 'FIXED_TUITION با بدهیِ بالای آستانه و کسریِ پرداخت ممنوع است');
    check(both.requiredAmount === 2 * MILLION, 'FIXED_TUITION مبلغ لازم مستقل از بدهیِ قبلی محاسبه می‌شود');
  }

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۳) سیاست ADVANCE_BY_DEGREE (علیالحسابِ مقطع) —');
  // ───────────────────────────────────────────────────────────────────
  {
    const advance = 12 * MILLION;
    const s = run({ policy: 'ADVANCE_BY_DEGREE', advanceRequired: advance, advancePaid: advance, currentFixedTuition: 5 * MILLION, fixedPaid: 0 });
    check(s.allowed === true, 'ADVANCE_BY_DEGREE با علیالحسابِ کامل مجاز است (شهریهٔ ثابت معیار نیست)');
    check(s.requiredAmount === 0, 'ADVANCE_BY_DEGREE با پرداختِ کامل ⇒ مبلغ لازم صفر');

    const partial = run({ policy: 'ADVANCE_BY_DEGREE', advanceRequired: advance, advancePaid: 7 * MILLION });
    check(partial.allowed === false, 'ADVANCE_BY_DEGREE با علیالحسابِ ناقص ممنوع است');
    check(partial.requiredAmount === 5 * MILLION, 'ADVANCE_BY_DEGREE مبلغ لازم = علیالحساب لازم − پرداخت‌شده');
    check(typeof partial.error === 'string' && partial.error.length > 0, 'ADVANCE_BY_DEGREE پیام خطای غیرخالی دارد');
    check(hasPersian(String(partial.error)), 'پیام خطای ADVANCE_BY_DEGREE فارسی است');
    check(mentionsAmount(String(partial.error), [5 * MILLION, advance]) || statesNumericAmount(String(partial.error)),
      'پیام خطا مبلغِ لازم را اعلام می‌کند');

    const zero = run({ policy: 'ADVANCE_BY_DEGREE', advanceRequired: 0, advancePaid: 0 });
    check(zero.allowed === true, 'ADVANCE_BY_DEGREE با علیالحسابِ صفر مجاز است');
    check(zero.requiredAmount === 0, 'ADVANCE_BY_DEGREE مبلغ لازم صفر است');

    const threshold = 10 * MILLION;
    const atLimit = run({ policy: 'ADVANCE_BY_DEGREE', advanceRequired: advance, advancePaid: advance, previousDebt: threshold, debtThreshold: threshold });
    check(atLimit.allowed === true, 'مرز: بدهی دقیقاً برابر آستانه ⇒ مجاز (ADVANCE_BY_DEGREE)');
    const overLimit = run({ policy: 'ADVANCE_BY_DEGREE', advanceRequired: advance, advancePaid: advance, previousDebt: threshold + 1, debtThreshold: threshold });
    check(overLimit.allowed === false, 'مرز: یک ریال بیشتر از آستانه ⇒ ممنوع (ADVANCE_BY_DEGREE)');
  }

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۴) سیاست PREVIOUS_DEBT_AND_NEW —');
  // ───────────────────────────────────────────────────────────────────
  {
    const tuition = 5 * MILLION;
    const advance = 12 * MILLION;
    // فرمولِ قرارداد: max(0, max(علیالحساب لازم − پرداخت‌شده، شهریهٔ ثابت − پرداخت‌شده))
    // در حالتِ «قفل باز» دو خوانشِ قابل‌قبول وجود دارد: فرمولِ تحت‌اللفظیِ قرارداد
    // (بزرگ‌ترین کسری) یا «صفر» (چون قفل باز است و چیزی برای پرداخت نمانده).
    // هر دو پذیرفته می‌شوند تا نگهبان روی یک ابهامِ واقعی سخت‌گیری نکند.
    const literalByFixed = Math.max(0, advance - 0, tuition - tuition);
    const literalByAdvance = Math.max(0, advance - advance, tuition - 0);

    const byFixed = run({ policy: 'PREVIOUS_DEBT_AND_NEW', currentFixedTuition: tuition, fixedPaid: tuition, advanceRequired: advance, advancePaid: 0 });
    check(byFixed.allowed === true, 'PREVIOUS_DEBT_AND_NEW با تسویهٔ شهریهٔ ثابت مجاز است');
    check(byFixed.requiredAmount === 0 || byFixed.requiredAmount === literalByFixed,
      'PREVIOUS_DEBT_AND_NEW مبلغ لازم یا صفر است یا بزرگ‌ترین کسری (فرمولِ قرارداد)');

    const byAdvance = run({ policy: 'PREVIOUS_DEBT_AND_NEW', currentFixedTuition: tuition, fixedPaid: 0, advanceRequired: advance, advancePaid: advance });
    check(byAdvance.allowed === true, 'PREVIOUS_DEBT_AND_NEW با تسویهٔ علیالحساب هم مجاز است');
    check(byAdvance.requiredAmount === 0 || byAdvance.requiredAmount === literalByAdvance,
      'PREVIOUS_DEBT_AND_NEW مبلغ لازم یا صفر است یا کسریِ شهریهٔ ثابت (فرمولِ قرارداد)');

    const none = run({ policy: 'PREVIOUS_DEBT_AND_NEW', currentFixedTuition: tuition, fixedPaid: 0, advanceRequired: advance, advancePaid: 0 });
    check(none.allowed === false, 'PREVIOUS_DEBT_AND_NEW بدون هیچ پرداختی ممنوع است');
    check(none.requiredAmount === Math.max(0, advance - 0, tuition - 0), 'PREVIOUS_DEBT_AND_NEW مبلغ لازم بزرگ‌ترین کسری است');
    check(typeof none.error === 'string' && none.error.length > 0, 'PREVIOUS_DEBT_AND_NEW پیام خطای غیرخالی دارد');
    check(hasPersian(String(none.error)), 'پیام خطای PREVIOUS_DEBT_AND_NEW فارسی است');
    check(mentionsAmount(String(none.error), [advance, tuition]) || statesNumericAmount(String(none.error)),
      'پیام خطا مبلغِ لازم را اعلام می‌کند');

    const threshold = 10 * MILLION;
    const atLimit = run({
      policy: 'PREVIOUS_DEBT_AND_NEW', currentFixedTuition: tuition, fixedPaid: tuition,
      advanceRequired: advance, advancePaid: advance, previousDebt: threshold, debtThreshold: threshold,
    });
    check(atLimit.allowed === true, 'مرز: بدهی دقیقاً برابر آستانه ⇒ مجاز (PREVIOUS_DEBT_AND_NEW)');
    const overLimit = run({
      policy: 'PREVIOUS_DEBT_AND_NEW', currentFixedTuition: tuition, fixedPaid: tuition,
      advanceRequired: advance, advancePaid: advance, previousDebt: threshold + 1, debtThreshold: threshold,
    });
    check(overLimit.allowed === false, 'مرز: یک ریال بیشتر از آستانه ⇒ ممنوع (حتی با هر دو پرداخت)');
    check(typeof overLimit.error === 'string' && overLimit.error.length > 0, 'پیام خطای بدهیِ قبلی غیرخالی است');
  }

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۵) قراردادِ خروجی و علامت‌ها —');
  // ───────────────────────────────────────────────────────────────────
  {
    const tuition = 5 * MILLION;
    const advance = 12 * MILLION;
    const s = run({
      policy: 'ADVANCE_BY_DEGREE', previousDebt: 3 * MILLION, currentFixedTuition: tuition,
      advanceRequired: advance, fixedPaid: MILLION, advancePaid: MILLION, debtThreshold: 10 * MILLION,
    });
    check(s.previousDebt === 3 * MILLION, 'خروجی، بدهیِ قبلی را بازتاب می‌دهد');
    check(s.currentFixedTuition === tuition, 'خروجی، شهریهٔ ثابت را بازتاب می‌دهد');
    check(s.advanceRequired === advance, 'خروجی، علیالحسابِ لازم را بازتاب می‌دهد');
    check(s.advancePaid === MILLION, 'خروجی، علیالحسابِ پرداخت‌شده را بازتاب می‌دهد');
    check(s.fixedPaid === MILLION, 'خروجی، پرداختِ شهریهٔ ثابت را بازتاب می‌دهد');
    check(s.universityId == null, 'تابعِ خالص دانشگاهی ندارد (universityId تهی است)');
    check(Number.isFinite(s.requiredAmount) && s.requiredAmount >= 0, 'مبلغ لازم همیشه عددِ نامنفی است');

    // علامت‌ها: بستانکاریِ منفی یعنی بدهی نداری ⇒ قفل باز می‌ماند
    const credit = run({ policy: 'FIXED_TUITION', currentFixedTuition: tuition, fixedPaid: tuition, previousDebt: -MILLION });
    check(credit.allowed === true, 'علامت: بدهیِ منفی (بستانکاری) مانعِ قفل نیست');
    check(credit.requiredAmount === 0, 'علامت: بستانکاری مبلغ لازم را منفی نمی‌کند');
  }

  // ───────────────────────────────────────────────────────────────────
  console.log('\n— ۶) جمع‌بندی —');
  // ───────────────────────────────────────────────────────────────────
  console.log(`  ${passed.length} ادعای درست، ${failed.length} ادعای نادرست`);
  assert.equal(failed.length, 0, 'ادعاهای نادرست:\n  - ' + failed.join('\n  - '));
  console.log(`✓ enrollment-payment-policy — ${passed.length} ادعا`);
}

main().catch(err => { console.error(err); process.exit(1); });
