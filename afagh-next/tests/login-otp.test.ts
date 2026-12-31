import {
  LOGIN_OTP_EVENT,
  LOGIN_OTP_INVALID_MSG,
  LOGIN_OTP_MAX_ATTEMPTS,
  LOGIN_OTP_PUBLIC_MSG,
  LOGIN_OTP_RATE_MSG,
  LOGIN_OTP_TARGET_TYPE,
  LOGIN_OTP_TTL_MINUTES,
  generateLoginOtp,
  hashLoginOtp,
  isLoginOtpFormat,
  loginOtpChannels,
  loginOtpHashEquals,
  looksLikeMobile,
  normalizeMobile,
} from '../src/lib/login-otp-core';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
}
function eq(name: string, a: unknown, b: unknown) {
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (same) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n    expected=${JSON.stringify(b)}\n    actual=${JSON.stringify(a)}`); }
}

console.log('login-otp');

// ── ثابت‌های طرح ──
eq('اعتبار کد ۵ دقیقه', LOGIN_OTP_TTL_MINUTES, 5);
eq('حداکثر ۵ تلاش کد اشتباه', LOGIN_OTP_MAX_ATTEMPTS, 5);
eq('targetType جدا از بازیابی رمز', LOGIN_OTP_TARGET_TYPE, 'LOGIN_OTP');
ok('رویداد حاوی OTP است (ماسک متن در messaging)', /OTP/i.test(LOGIN_OTP_EVENT));
ok('پاسخ عمومی وجود حساب را افشا نمی‌کند', LOGIN_OTP_PUBLIC_MSG.startsWith('اگر این شناسه'));
ok('پاسخ عمومی حاوی رقم نیست', !/\d/.test(LOGIN_OTP_PUBLIC_MSG));
ok('پیام خطای واحد برای نادرست/منقضی', LOGIN_OTP_INVALID_MSG.length > 10);
ok('پیام سقف نرخ فارسی است', LOGIN_OTP_RATE_MSG.includes('مجاز'));

// ── تولید کد ──
const code = generateLoginOtp();
ok('کد دقیقاً ۶ رقم انگلیسی', /^\d{6}$/.test(code));
ok('صفرهای پیشرو حفظ می‌شوند (۲۰۰ نمونه)', Array.from({ length: 200 }, generateLoginOtp).every((c) => /^\d{6}$/.test(c)));
ok('دو تولید متفاوت است (تصادفی بودن)', new Set(Array.from({ length: 50 }, generateLoginOtp)).size > 1);

// ── اعتبارسنجی قالب ──
ok('قالب انگلیسی پذیرفته', isLoginOtpFormat('123456'));
ok('قالب فارسی پذیرفته و نرمال می‌شود', isLoginOtpFormat('۱۲۳۴۵۶'));
ok('قالب عربی پذیرفته', isLoginOtpFormat('١٢٣٤٥٦'));
ok('طول کوتاه رد می‌شود', !isLoginOtpFormat('12345'));
ok('طول بلند رد می‌شود', !isLoginOtpFormat('1234567'));
ok('حروف رد می‌شود', !isLoginOtpFormat('abcdef'));
ok('خالی رد می‌شود', !isLoginOtpFormat(''));
ok('null رد می‌شود', !isLoginOtpFormat(null as unknown as string));
ok('کد با فاصله رد می‌شود', !isLoginOtpFormat('123 456'));

// ── هش HMAC ──
const h1 = hashLoginOtp(1, '123456');
eq('هش hex با طول ۶۴', h1.length, 64);
ok('هش قطعی است', hashLoginOtp(1, '123456') === h1);
ok('برای کاربر متفاوت متفاوت است', hashLoginOtp(2, '123456') !== h1);
ok('برای کد متفاوت متفاوت است', hashLoginOtp(1, '654321') !== h1);
ok('هش، خودِ کد نیست', !h1.includes('123456'));

// ── fail-closed در production بدون راز OTP ──
{
  const savedNodeEnv = process.env.NODE_ENV;
  const savedSecret = process.env.AFAGH_OTP_SECRET;
  const savedTicket = process.env.TICKET_TOKEN_SECRET;
  (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
  delete process.env.AFAGH_OTP_SECRET;
  delete process.env.TICKET_TOKEN_SECRET;
  let threw = false;
  try { hashLoginOtp(1, '123456'); } catch { threw = true; }
  ok('production بدون راز OTP → fail-closed (خطا)', threw);
  (process.env as Record<string, string | undefined>).NODE_ENV = savedNodeEnv;
  if (savedSecret !== undefined) process.env.AFAGH_OTP_SECRET = savedSecret;
  if (savedTicket !== undefined) process.env.TICKET_TOKEN_SECRET = savedTicket;
}

// ── مقایسهٔ امن ──
ok('هش‌های برابر تأیید می‌شوند', loginOtpHashEquals(h1, h1));
ok('هش‌های نابرابر رد می‌شوند', !loginOtpHashEquals(h1, hashLoginOtp(1, '654321')));
ok('طول متفاوت امن رد می‌شود', !loginOtpHashEquals('ab', h1));
ok('رشتهٔ خالی رد می‌شود', !loginOtpHashEquals('', ''));
ok('هش غیرهگزادسیمال رد می‌شود', !loginOtpHashEquals('zz', h1));

// ── فیلتر کانال‌ها: فقط پیام‌رسان (بدون SMS و بدون INAPP) ──
eq('پیامک حذف می‌شود', loginOtpChannels(['SMS', 'BALE']), ['BALE']);
eq('پیام درون‌سامانه حذف می‌شود', loginOtpChannels(['INAPP', 'TELEGRAM']), ['TELEGRAM']);
eq('فقط پیام‌رسان‌ها می‌مانند', loginOtpChannels(['SMS', 'INAPP', 'EITAA', 'SOROUSH']), ['EITAA', 'SOROUSH']);
eq('تکراری حذف می‌شود', loginOtpChannels(['BALE', 'BALE', 'IGAP']), ['BALE', 'IGAP']);
eq('لیست خالی', loginOtpChannels([]), []);
eq('حروف کوچک نرمال می‌شود', loginOtpChannels(['bale']), ['BALE']);
eq('ورودی null به لیست خالی', loginOtpChannels([null as unknown as string]), []);

// ── نرمال‌سازی موبایل و هشدار کلاینتی ──
eq('ارقام فارسی نرمال می‌شود', normalizeMobile('۰۹۱۲۱۲۳۴۵۶۷'), '09121234567');
eq('خط تیره و فاصله حذف می‌شود', normalizeMobile('0912-123 4567'), '09121234567');
eq('null → خالی', normalizeMobile(null), '');
ok('موبایل معتبر تشخیص داده می‌شود', looksLikeMobile('09121234567'));
ok('موبایل با ارقام فارسی تشخیص داده می‌شود', looksLikeMobile('۰۹۱۲۱۲۳۴۵۶۷'));
ok('کد دانشجویی موبایل شناخته نمی‌شود', !looksLikeMobile('4011234567'));
ok('موبایل کوتاه موبایل شناخته نمی‌شود', !looksLikeMobile('0912123456'));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail > 0) process.exit(1);
