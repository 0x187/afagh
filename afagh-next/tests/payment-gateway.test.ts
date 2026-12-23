/**
 * ══════════════════════════════════════════════════════════════════════
 *  تست لایهٔ درگاه پرداخت آنلاین (src/lib/payment-gateway.ts)
 * ══════════════════════════════════════════════════════════════════════
 *
 *  این تست «بدون پایگاه داده» اجرا می‌شود:
 *      npx tsx tests/payment-gateway.test.ts
 *
 *  پوشش:
 *   ۱) کارخانهٔ آداپتورها — کد ناشناخته ⇒ null
 *   ۲) آداپتور MOCK — شروع تراکنش (Authority/redirectUrl) و تأیید
 *   ۳) نرمال‌سازی و اعتبارسنجی مبلغ (≤ ۰ / غیرعدد / اعشاری / بیش از سقف)
 *
 *  قاعدهٔ تست‌های این پروژه: پیام‌های خطا باید فارسی و قابل‌نمایش به
 *  دانشجو باشند، پس اینجا هم روی «فارسی بودن» متن خطا assertions داریم.
 */
import { createRequire } from 'module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// همان الگوی tests/debt-threshold-setting.test.ts: خنثی کردن گارد server-only بیرون از Next
const requireCjs = createRequire(import.meta.url);
const serverOnlyId = requireCjs.resolve('server-only');
(requireCjs as any).cache[serverOnlyId] = {
  id: serverOnlyId, filename: serverOnlyId, loaded: true, exports: {}, children: [], paths: [],
};

const { getGatewayAdapter, normalizeGatewayAmount } =
  require('../src/lib/payment-gateway') as typeof import('../src/lib/payment-gateway');

let pass = 0;
let fail = 0;
const t = async (name: string, fn: () => unknown | Promise<unknown>): Promise<void> => {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e: any) {
    fail++;
    console.log(`  ✗ ${name}\n      ${e?.message ?? e}`);
  }
};
const ok = (cond: unknown, msg: string): void => {
  if (!cond) throw new Error(msg);
};
const eq = (got: unknown, want: unknown, msg = ''): void => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    throw new Error(`${msg}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`);
  }
};

/** آیا متن شامل حرف فارسی/عربی است؟ (پیام خطا باید فارسی باشد) */
const hasPersian = (s: string): boolean => /[\u0600-\u06FF]/.test(s);

const CALLBACK = 'https://afagh.example.ac.ir/api/payment/callback';

async function main(): Promise<void> {
  console.log('\n── ۱) کارخانهٔ آداپتورها ──');
  await t('کد MOCK آداپتور می‌سازد', () => {
    const a = getGatewayAdapter('MOCK');
    ok(a !== null, 'آداپتور MOCK باید ساخته شود');
    eq(a!.code, 'MOCK', 'کد آداپتور:');
  });
  await t('کد ZARINPAL آداپتور می‌سازد', () => {
    const a = getGatewayAdapter('ZARINPAL');
    ok(a !== null, 'آداپتور ZARINPAL باید ساخته شود');
    eq(a!.code, 'ZARINPAL', 'کد آداپتور:');
  });
  await t('کد ناشناخته ⇒ null', () => {
    eq(getGatewayAdapter('ناشناخته'), null, 'کد ناشناخته:');
  });
  await t('کد خالی و کدهای ناشناختهٔ دیگر ⇒ null', () => {
    eq(getGatewayAdapter(''), null, 'کد خالی:');
    eq(getGatewayAdapter('MELLAT'), null, 'کد MELLAT:');
    eq(getGatewayAdapter('SAMAN'), null, 'کد SAMAN:');
  });
  await t('آداپتور MOCK همیشه پیکربندی‌شده است', async () => {
    const a = getGatewayAdapter('MOCK')!;
    eq(await a.isConfigured(), true, 'isConfigured:');
  });

  console.log('\n── ۲) آداپتور MOCK — شروع تراکنش ──');
  const mock = getGatewayAdapter('MOCK')!;

  await t('شروع موفق ⇒ authority از الگوی MOCK-<orderId>', async () => {
    const r = await mock.start({
      amount: 12_500_000, description: 'شهریه ترم ۱۴۰۵', orderId: 'TX-77', callbackUrl: CALLBACK,
    });
    ok(r.ok, `شروع باید موفق باشد، ولی خطا داد: ${r.ok ? '' : r.error}`);
    if (!r.ok) return; // باریک‌سازی union برای دسترسی به authority
    eq(r.authority, 'MOCK-TX-77', 'authority:');
  });
  await t('شروع موفق ⇒ redirectUrl شامل Authority و Status=OK است', async () => {
    const r = await mock.start({
      amount: 12_500_000, description: 'شهریه ترم ۱۴۰۵', orderId: 'TX-77', callbackUrl: CALLBACK,
    });
    ok(r.ok, 'شروع باید موفق باشد');
    if (!r.ok) return; // باریک‌سازی union برای دسترسی به redirectUrl
    ok(r.redirectUrl.startsWith(CALLBACK), 'redirectUrl باید با نشانی callback شروع شود');
    ok(r.redirectUrl.includes('Authority=MOCK-TX-77'), `redirectUrl باید Authority داشته باشد: ${r.redirectUrl}`);
    ok(r.redirectUrl.includes('Status=OK'), `redirectUrl باید Status=OK داشته باشد: ${r.redirectUrl}`);
  });
  await t('redirectUrl وقتی callback پرس‌وجو دارد با & ادامه می‌یابد', async () => {
    const r = await mock.start({
      amount: 1000, description: 'تست', orderId: 'TX-1', callbackUrl: `${CALLBACK}?x=1`,
    });
    ok(r.ok, 'شروع باید موفق باشد');
    if (!r.ok) return; // باریک‌سازی union برای دسترسی به redirectUrl
    ok(r.redirectUrl.includes('?x=1&'), `پارامترها باید با & اضافه شوند: ${r.redirectUrl}`);
    ok(r.redirectUrl.includes('Authority=MOCK-TX-1'), `redirectUrl باید Authority داشته باشد: ${r.redirectUrl}`);
  });
  await t('شروع با مبلغ صفر ⇒ خطای فارسی', async () => {
    const r = await mock.start({
      amount: 0, description: 'تست', orderId: 'TX-2', callbackUrl: CALLBACK,
    });
    ok(!r.ok, 'شروع باید ناموفق باشد');
    if (r.ok) return; // باریک‌سازی union
    ok(hasPersian(r.error), `پیام خطا باید فارسی باشد: ${r.error}`);
  });
  await t('شروع بدون callback ⇒ خطای فارسی', async () => {
    const r = await mock.start({ amount: 1000, description: 'تست', orderId: 'TX-3', callbackUrl: '' });
    ok(!r.ok, 'شروع باید ناموفق باشد');
    if (r.ok) return; // باریک‌سازی union
    ok(hasPersian(r.error), `پیام خطا باید فارسی باشد: ${r.error}`);
  });
  await t('شروع بدون orderId ⇒ خطای فارسی', async () => {
    const r = await mock.start({ amount: 1000, description: 'تست', orderId: '', callbackUrl: CALLBACK });
    ok(!r.ok, 'شروع باید ناموفق باشد');
    if (r.ok) return; // باریک‌سازی union
    ok(hasPersian(r.error), `پیام خطا باید فارسی باشد: ${r.error}`);
  });

  console.log('\n── ۳) آداپتور MOCK — تأیید پرداخت ──');
  await t('تأیید موفق ⇒ status=OK', async () => {
    const r = await mock.verify({ authority: 'MOCK-TX-77', amount: 12_500_000 });
    ok(r.ok, `تأیید باید موفق باشد، ولی خطا داد: ${r.ok ? '' : r.error}`);
    if (!r.ok) return; // باریک‌سازی union
    eq(r.status, 'OK', 'status:');
  });
  await t('تأیید موفق ⇒ refId برابر authority', async () => {
    const r = await mock.verify({ authority: 'MOCK-TX-77', amount: 12_500_000 });
    ok(r.ok, 'تأیید باید موفق باشد');
    if (!r.ok) return; // باریک‌سازی union
    eq(r.refId, 'MOCK-TX-77', 'refId:');
  });
  await t('تأیید با مبلغ منفی ⇒ خطای فارسی و status=FAILED', async () => {
    const r = await mock.verify({ authority: 'MOCK-TX-77', amount: -5 });
    ok(!r.ok, 'تأیید باید ناموفق باشد');
    if (r.ok) return; // باریک‌سازی union
    eq(r.status, 'FAILED', 'status:');
    ok(hasPersian(r.error), `پیام خطا باید فارسی باشد: ${r.error}`);
  });
  await t('تأیید بدون authority ⇒ خطای فارسی', async () => {
    const r = await mock.verify({ authority: '', amount: 1000 });
    ok(!r.ok, 'تأیید باید ناموفق باشد');
    if (r.ok) return; // باریک‌سازی union
    ok(hasPersian(r.error), `پیام خطا باید فارسی باشد: ${r.error}`);
  });

  console.log('\n── ۴) نرمال‌سازی و اعتبارسنجی مبلغ ──');
  await t('مبلغ معتبر ⇒ همان عدد ریال', () => {
    const r = normalizeGatewayAmount(12_500_000);
    ok(r.ok, 'مبلغ معتبر باید پذیرفته شود');
    if (!r.ok) return; // باریک‌سازی union برای دسترسی به amount
    eq(r.amount, 12_500_000, 'مبلغ:');
  });
  // GatewayAmountResult یک union تفکیکی است؛ ok() تابع است و تایپ را باریک نمیکند،
  // پس باریک‌سازی با if انجام میشود تا TS روی r.error خطا ندهد.
  const expectAmountRejected = (r: ReturnType<typeof normalizeGatewayAmount>, msg: string) => {
    ok(!r.ok, msg);
    if (!r.ok) ok(hasPersian(r.error), `پیام خطا باید فارسی باشد: ${r.error}`);
  };
  await t('مبلغ صفر ⇒ خطای فارسی', () => {
    const r = normalizeGatewayAmount(0);
    expectAmountRejected(r, 'مبلغ صفر باید رد شود');
  });
  await t('مبلغ منفی ⇒ خطای فارسی', () => {
    const r = normalizeGatewayAmount(-1000);
    expectAmountRejected(r, 'مبلغ منفی باید رد شود');
  });
  await t('مبلغ غیرعدد (رشته) ⇒ خطای فارسی', () => {
    const r = normalizeGatewayAmount('10000');
    expectAmountRejected(r, 'مبلغ رشته‌ای باید رد شود');
  });
  await t('مبلغ NaN / Infinity ⇒ خطای فارسی', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      const r = normalizeGatewayAmount(bad);
      expectAmountRejected(r, `مبلغ ${String(bad)} باید رد شود`);
    }
  });
  await t('مبلغ اعشاری ⇒ خطای فارسی', () => {
    const r = normalizeGatewayAmount(1000.5);
    expectAmountRejected(r, 'مبلغ اعشاری باید رد شود');
  });
  await t('مبلغ null / undefined ⇒ خطای فارسی', () => {
    for (const bad of [null, undefined]) {
      const r = normalizeGatewayAmount(bad);
      expectAmountRejected(r, `مبلغ ${String(bad)} باید رد شود`);
    }
  });
  await t('مبلغ بیش از سقف ⇒ خطای فارسی', () => {
    const r = normalizeGatewayAmount(999_999_999_999 + 1);
    expectAmountRejected(r, 'مبلغ بیش از سقف باید رد شود');
  });
  await t('سقف مجاز ⇒ پذیرفته می‌شود', () => {
    const r = normalizeGatewayAmount(999_999_999_999);
    ok(r.ok, 'مبلغ حداکثری باید پذیرفته شود');
    if (!r.ok) return; // باریک‌سازی union
  });

  console.log('\n── ۵) نگهبان‌های متن مبدأ ──');
  const src = readFileSync(fileURLToPath(new URL('../src/lib/payment-gateway.ts', import.meta.url)), 'utf8');
  await t('فایل با «server-only» شروع می‌شود (الگوی پروژه)', () => {
    ok(src.startsWith("import 'server-only';"), 'اولین خط باید import server-only باشد');
  });
  await t('خطای «پیکربندی نشده» به فارسی و با راهنمای پنل مدیر است', () => {
    ok(/درگاه پرداخت پیکربندی نشده است/.test(src), 'باید پیام «درگاه پرداخت پیکربندی نشده است» داشته باشد');
    ok(/پنل مدیر/.test(src), 'باید راهنمای پنل مدیر داشته باشد');
  });
  await t('هیچ کلید/کد درگاهی در پیام خطای قابل‌نمایش نشت نمی‌کند', () => {
    // پیام‌های خطا فقط از متن پاک‌شدهٔ درگاه ساخته می‌شوند (تابع redact)
    ok(/redact\(rawMsg/.test(src), 'پیام خام درگاه باید از redact عبور کند');
    ok(/PAY_MERCHANT_KEY/.test(src) === false, 'کلید پذیرنده نباید اصلاً خوانده/نشت کند');
  });
  await t('تایم‌اوت ۱۵ ثانیه‌ای روی فراخوانی درگاه هست', () => {
    ok(/GATEWAY_TIMEOUT_MS\s*=\s*15_000/.test(src), 'تایم‌اوت باید ۱۵ ثانیه باشد');
    ok(/AbortSignal\.timeout\(GATEWAY_TIMEOUT_MS\)/.test(src), 'AbortSignal.timeout باید استفاده شود');
  });
  await t('نشانی‌های ZarinPal (و حالت sandbox) درست است', () => {
    ok(src.includes('https://api.zarinpal.com'), 'نشانی اصلی ZarinPal');
    ok(src.includes('https://sandbox.zarinpal.com'), 'نشانی sandbox');
    ok(src.includes('/pg/v4/payment/request.json'), 'مسیر request.json');
    ok(src.includes('/pg/v4/payment/verify.json'), 'مسیر verify.json');
  });

  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
  // خروج صریح: استخر pg در src/db حلقهٔ رویداد را باز نگه می‌دارد.
  process.exit(fail ? 1 : 0);
}

main();
