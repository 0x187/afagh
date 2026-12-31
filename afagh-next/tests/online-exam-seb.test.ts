/**
 * قرارداد SEB — تست‌های کلیدی:
 *     npx tsx tests/online-exam-seb.test.ts
 */
import {
  buildSebConfigXml, computeRequestHash, deriveExamKeys, generateQuitPassword, hashKey, looksLikeSeb,
  quitPasswordHash, safeEqualHex, sebConfigFilename, verifySebRequest,
} from '../src/lib/online-exam-seb.ts';

let pass = 0;
let fail = 0;
const ok = (n: string, c: boolean) => { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.error(`  ✗ ${n}`); } };
const eq = (n: string, a: unknown, b: unknown) => ok(`${n} (${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b));

const SECRET = 'unit-test-secret';
const hdr = (m: Record<string, string>) => ({ get: (n: string) => m[n.toLowerCase()] ?? null });
const URL = 'https://afagh.test/api/exam/attempt/7/answer';

const signed = (examId: number, url: string) => {
  const k = deriveExamKeys(examId, SECRET);
  return hdr({
    'x-safeexambrowser-configkeyhash': hashKey(k.configKey),
    'x-safeexambrowser-requesthash': computeRequestHash(k.examKey, url),
  });
};

console.log('کلیدها');
{
  eq('مشتق‌سازی قطعی', deriveExamKeys(7, SECRET), deriveExamKeys(7, SECRET));
  ok('per-exam است', deriveExamKeys(7, SECRET).examKey !== deriveExamKeys(8, SECRET).examKey);
  ok('۶۴ hex', /^[a-f0-9]{64}$/.test(deriveExamKeys(7, SECRET).configKey));
  ok('safeEqualHex برابر', safeEqualHex('abc123', 'abc123'));
  ok('safeEqualHex نابرابر', !safeEqualHex('abc123', 'abc124'));
  ok('طول نابرابر رد', !safeEqualHex('abc', 'abcd'));
}

console.log('گذرواژهٔ خروج');
{
  const p = generateQuitPassword();
  ok('قالب ۴×۴ رقم', /^\d{4}-\d{4}-\d{4}-\d{4}$/.test(p));
  ok('هش قطعی', quitPasswordHash(p) === quitPasswordHash(p));
  ok('هش ۶۴ hex', quitPasswordHash(p).length === 64);
}

console.log('اعتبارسنجی درخواست');
{
  ok('NONE بدون هدر مجاز', verifySebRequest({ headers: hdr({}), examId: 7, url: URL, lockdownLevel: 'NONE', secret: SECRET }).ok);

  const missing = verifySebRequest({ headers: hdr({}), examId: 7, url: URL, lockdownLevel: 'STRICT', secret: SECRET });
  ok('STRICT بدون هدر رد', !missing.ok && missing.reason === 'MISSING_HEADERS' && missing.severity === 'WARN');

  ok('هدر درست پذیرفته', verifySebRequest({ headers: signed(7, URL), examId: 7, url: URL, lockdownLevel: 'STRICT', secret: SECRET }).ok);

  // بدنه: SEB 3.x هش را روی «URL + بدنه» می‌سازد؛ همین باید پذیرفته شود،
  // وگرنه همهٔ POST/PATCHهای واقعی SEB با REQUEST_MISMATCH رد می‌شدند.
  const examKey = deriveExamKeys(7, SECRET).examKey;
  const configHash = hashKey(deriveExamKeys(7, SECRET).configKey);
  const bodyText = JSON.stringify({ attemptQuestionId: 12, answer: 'الف' });
  const withBody = hdr({
    'x-safeexambrowser-configkeyhash': configHash,
    'x-safeexambrowser-requesthash': computeRequestHash(examKey, URL, bodyText),
  });
  ok('هش روی بدنه پذیرفته می‌شود', verifySebRequest({
    headers: withBody, examId: 7, url: URL, body: bodyText, lockdownLevel: 'STRICT', secret: SECRET,
  }).ok);

  // 🔒 سخت‌گیری بدنه: درخواستِ بدنه‌دار نباید با امضای «بدنهٔ خالی» (مثل GET) پذیرفته شود.
  const emptyBodySig = verifySebRequest({
    headers: signed(7, URL), examId: 7, url: URL, body: bodyText, lockdownLevel: 'STRICT', secret: SECRET,
  });
  ok('امضای بدنهٔ خالی برای درخواست بدنه‌دار رد می‌شود',
    !emptyBodySig.ok && emptyBodySig.reason === 'REQUEST_MISMATCH' && emptyBodySig.severity === 'HIGH');
  // درخواست بدون بدنه (GET/ضربان) با امضای بدنهٔ خالی معتبر است.
  ok('درخواست بدون بدنه با امضای بدنهٔ خالی پذیرفته می‌شود', verifySebRequest({
    headers: signed(7, URL), examId: 7, url: URL, lockdownLevel: 'STRICT', secret: SECRET,
  }).ok);

  // مشبکهٔ multipart: بایت دودویی نباید به رشته تبدیل شود.
  const binBody = Buffer.from([0xff, 0x00, 0x41, 0x42]);
  const withBin = hdr({
    'x-safeexambrowser-configkeyhash': configHash,
    'x-safeexambrowser-requesthash': computeRequestHash(examKey, URL, binBody),
  });
  ok('بدنهٔ دودویی پذیرفته می‌شود', verifySebRequest({
    headers: withBin, examId: 7, url: URL, body: binBody, lockdownLevel: 'STRICT', secret: SECRET,
  }).ok);

  const wrongBody = hdr({
    'x-safeexambrowser-configkeyhash': configHash,
    'x-safeexambrowser-requesthash': computeRequestHash(examKey, URL, bodyText + 'x'),
  });
  const wrongBodyVerdict = verifySebRequest({
    headers: wrongBody, examId: 7, url: URL, body: bodyText, lockdownLevel: 'STRICT', secret: SECRET,
  });
  ok('بدنهٔ ناهمخوان رد می‌شود', !wrongBodyVerdict.ok && wrongBodyVerdict.reason === 'REQUEST_MISMATCH');

  const wrongCfg = verifySebRequest({
    headers: hdr({ 'x-safeexambrowser-configkeyhash': 'ffff', 'x-safeexambrowser-requesthash': computeRequestHash(deriveExamKeys(7, SECRET).examKey, URL) }),
    examId: 7, url: URL, lockdownLevel: 'STRICT', secret: SECRET,
  });
  ok('کانفیگ غلط رد + HIGH', !wrongCfg.ok && wrongCfg.reason === 'CONFIG_MISMATCH' && wrongCfg.severity === 'HIGH');

  const wrongReq = verifySebRequest({
    headers: hdr({ 'x-safeexambrowser-configkeyhash': hashKey(deriveExamKeys(7, SECRET).configKey), 'x-safeexambrowser-requesthash': computeRequestHash('nope', URL) }),
    examId: 7, url: URL, lockdownLevel: 'STRICT', secret: SECRET,
  });
  ok('درخواست غلط رد', !wrongReq.ok && wrongReq.reason === 'REQUEST_MISMATCH');

  const rotated = verifySebRequest({
    headers: signed(7, URL), examId: 7, url: URL, lockdownLevel: 'STRICT',
    storedConfigKeyHash: hashKey(deriveExamKeys(7, SECRET).configKey),
    storedExamKeyHash: hashKey(deriveExamKeys(7, SECRET).examKey),
    secret: 'rotated-secret',
  });
  ok('چرخش راز ⇒ کانفیگ قبلی بی‌اعتبار', !rotated.ok);
}

console.log('تولید فایل .seb');
{
  const quit = generateQuitPassword();
  const xml = buildSebConfigXml({
    examId: 7,
    examTitle: 'آزمون <آزمایشی> & "نمونه"',
    startUrl: 'https://afagh.test/student/online-exams',
    allowedOrigin: 'https://afagh.test',
    hashedQuitPassword: quitPasswordHash(quit),
    secret: SECRET,
  });
  const k = deriveExamKeys(7, SECRET);

  ok('پیشوند plist', xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  ok('بستهٔ plist', xml.trimEnd().endsWith('</plist>'));
  ok('startURL درج شده', xml.includes('<string>https://afagh.test/student/online-exams</string>'));
  ok('configKey مشتق‌شده درج شده', xml.includes(`<string>${k.configKey}</string>`));
  ok('browserExamKey = examKey', xml.includes(`<string>${k.examKey}</string>`));
  ok('ارسال کلید آزمون فعال', /<key>sendBrowserExamKey<\/key>\s*<true\/>/.test(xml));
  ok('هش گذرواژهٔ خروج درج شده', xml.includes(`<string>${quitPasswordHash(quit)}</string>`));
  ok('خروج بدون گذرواژه بسته نیست', /<key>allowQuit<\/key>\s*<true\/>/.test(xml));
  // 🔒 بدون هش گذرواژهٔ خروج، خروج باید کامل بسته باشد (هش خالی = بدون گذرواژه در SEB).
  const noQuitXml = buildSebConfigXml({
    examId: 7, examTitle: 'آزمون', startUrl: 'https://afagh.test/student/online-exams',
    allowedOrigin: 'https://afagh.test', hashedQuitPassword: null, secret: SECRET,
  });
  ok('بدون گذرواژهٔ خروج: allowQuit=false', /<key>allowQuit<\/key>\s*<false\/>/.test(noQuitXml));
  ok('بدون گذرواژهٔ خروج: hashedQuitPassword صادر نمی‌شود', !noQuitXml.includes('<key>hashedQuitPassword</key>'));
  ok('بدون گذرواژهٔ خروج: quitURLConfirmMessage صادر نمی‌شود', !noQuitXml.includes('<key>quitURLConfirmMessage</key>'));
  const emptyQuitXml = buildSebConfigXml({
    examId: 7, examTitle: 'آزمون', startUrl: 'https://afagh.test/student/online-exams',
    allowedOrigin: 'https://afagh.test', hashedQuitPassword: '   ', secret: SECRET,
  });
  ok('هش خالی/فاصله‌دار هم خروج را می‌بندد', /<key>allowQuit<\/key>\s*<false\/>/.test(emptyQuitXml));
  ok('مسیرهای فرار بسته', ['allowSwitchToApplications', 'allowDownloads', 'allowPrinting', 'allowDeveloperConsole']
    .every(key => new RegExp(`<key>${key}</key>\\s*<false/>`).test(xml)));
  ok('فیلتر URL فعال با مبدأ خودمان', /<key>activateURLFiltering<\/key>\s*<true\/>/.test(xml)
    && xml.includes('<string>https://afagh.test</string>'));
  // تزریق XML: عنوان آزمون کاربرساخته است و باید escape شود.
  ok('عنوان escape شده', xml.includes('&lt;آزمایشی&gt; &amp; &quot;نمونه&quot;'));
  ok('هیچ تگ خام از عنوان نشت نکرده', !xml.includes('<آزمایشی>'));
  // گذرواژهٔ مدیریت تصادفی است ⇒ دو کانفیگ همیشه متفاوت‌اند (بازپخش کانفیگ قبلی بی‌فایده).
  const xml2 = buildSebConfigXml({
    examId: 7, examTitle: 'x', startUrl: 'https://afagh.test/student/online-exams',
    allowedOrigin: 'https://afagh.test', secret: SECRET,
  });
  ok('گذرواژهٔ مدیریت هر بار تازه', xml !== xml2);
}

console.log('کمکی');
{
  ok('UA عادی SEB نیست', !looksLikeSeb('Mozilla/5.0 Chrome/120'));
  ok('UA SEB شناسایی می‌شود', looksLikeSeb('SafeExamBrowser/3.5.0'));
  ok('نام فایل بی‌نویسهٔ مسیر', !/[/\\:]/.test(sebConfigFilename(1, 'a/b:c')));
}

console.log(`\n${fail === 0 ? '✅' : '❌'} seb: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
