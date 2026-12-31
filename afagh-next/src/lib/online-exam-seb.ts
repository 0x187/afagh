/**
 * قفل مرورگر (Safe Exam Browser) — قرارداد، نه ادعا.
 *
 * ═══ چرا این فایل «قرارداد» است ═══
 * سند پلن §۳٫۱۰: «قفل مرورگر یک قرارداد است، نه یک ادعا». یعنی هر درخواستِ
 * اجرا در حالت `STRICT` باید هدرهای SEB معتبر داشته باشد؛ وگرنه ۴۰۳ + رخداد.
 * این ماژول همان قرارداد را می‌سازد و می‌سنجد:
 *
 *   ۱) کلیدها **مشتق** می‌شوند، ذخیره نمی‌شوند.
 *      `configKey` و `examKey` از `AFAGH_SEB_SECRET` + شناسهٔ آزمون با HMAC
 *      ساخته می‌شوند. در DB فقط SHA-256 هر کلید می‌نشیند (`sebConfigKeyHash`،
 *      `sebExamKeyHash`) تا اگر دیتابیس لو رفت، کسی نتواند کانفیگ جعل کند.
 *      مزیت مشتق‌بودن: برای تولید فایل `.seb` لازم نیست متن کلید را ذخیره کنیم.
 *      هزینه‌اش: چرخش راز ⇒ کانفیگ‌های قبلی بی‌اعتبار (در runbook آمده).
 *
 *   ۲) `configKeyHash` = SHA-256(configKey) — همان چیزی که SEB در هدر
 *      `X-SafeExamBrowser-ConfigKeyHash` می‌فرستد.
 *
 *   ۳) `requestHash` = Base64(HMAC-SHA256(examKey, absoluteURL + body)) — همان
 *      چیزی که SEB در هدر `X-SafeExamBrowser-RequestHash` می‌فرستد. مقایسه
 *      زمان‌ثابت است (timingSafeEqual) تا نشت زمانی نداشته باشیم.
 *
 * ⚠ صداقت مهندسی: نام کلیدهای داخل plist مطابق SEB 3.x است، اما نسخهٔ SEB
 * نصب‌شده در دانشگاه باید یک‌بار با یک آزمون آزمایشی صحت‌سنجی شود
 * (`docs/online-exam-proctoring.md`). اگر نسخهٔ SEB کلیدی را نشناسد، آن را
 * نادیده می‌گیرد و کانفیگ باز هم کار می‌کند؛ چیزی که **هرگز** نادیده گرفته
 * نمی‌شود، اعتبارسنجی سمت سرور است — آن مستقل از plist است.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** هدرهایی که SEB می‌فرستد (نام‌ها lowercase؛ Headers نیز همین‌طور برمی‌گرداند). */
export const SEB_HEADER_CONFIG_KEY = 'x-safeexambrowser-configkeyhash';
export const SEB_HEADER_REQUEST_HASH = 'x-safeexambrowser-requesthash';
export const SEB_HEADER_BROWSER_EXAM_KEY = 'x-safeexambrowser-browser-exam-key';

/** خوانندهٔ هدر — ساختاری، تا بدون Next/DOM هم تست شود. */
export type HeaderReader = { get(name: string): string | null };

export type SebVerifyReason =
  | 'OK'
  | 'NOT_STRICT'
  | 'MISSING_HEADERS'
  | 'CONFIG_MISMATCH'
  | 'REQUEST_MISMATCH';

export interface SebVerifyResult {
  ok: boolean;
  reason: SebVerifyReason;
  /** هدرها بودند ولی ناهمخوان ⇒ رخداد HIGH؛ نبودن هدر ⇒ رخداد WARN. */
  severity: 'INFO' | 'WARN' | 'HIGH';
  detail?: string;
}

// ─────────────────────────── راز و کلیدها ───────────────────────────

/**
 * راز مادر مشتق‌سازی. در production اجباری است (fail-closed)؛ در توسعه یک
 * مقدار ثابتِ صریحاً-ناامن تا تست‌ها/دمو بدون تنظیم محیط کار کنند.
 */
export function sebSecret(): string {
  const configured = (process.env.AFAGH_SEB_SECRET || '').trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('AFAGH_SEB_SECRET تنظیم نشده است؛ قفل مرورگر در حالت STRICT بدون آن قابل صدور نیست.');
  }
  return 'afagh-dev-seb-secret-not-for-production';
}

const hmacHex = (secret: string, label: string): string =>
  createHmac('sha256', secret).update(label).digest('hex');

/**
 * کلیدهای قطعیِ هر آزمون. `examId` بخشی از برچسب است ⇒ دو آزمون کلید یکسان
 * ندارند، و همان آزمون همیشه همان کلید را می‌گیرد (بازتولیدپذیر).
 */
export function deriveExamKeys(examId: number, secret = sebSecret()): { configKey: string; examKey: string } {
  const id = Math.trunc(examId);
  if (!Number.isFinite(id) || id <= 0) throw new Error('شناسهٔ آزمون برای مشتق‌سازی کلید نامعتبر است.');
  return {
    configKey: hmacHex(secret, `seb:config:${id}`),
    examKey: hmacHex(secret, `seb:exam:${id}`),
  };
}

export function hashKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

/** مقایسهٔ زمان‌ثابت هش‌های hex — طول نابرابر ⇒ false بدون استثنا. */
export function safeEqualHex(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a.toLowerCase(), 'utf8');
  const bb = Buffer.from(b.toLowerCase(), 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

// ─────────────────────── گذرواژهٔ خروج ───────────────────────

/**
 * گذرواژهٔ خروج خوانا برای مراقب: ۴ گروه چهاررقمی (`1234-5678-9012-3456`).
 * چرا فقط هش ذخیره می‌شود: متن آن «قدرت خروج از آزمون» است؛ اگر در DB بماند،
 * هر کسی با دسترسی خواندن می‌تواند قفل را بشکند.
 */
export function generateQuitPassword(): string {
  const bytes = randomBytes(16);
  let out = '';
  for (let i = 0; i < 16; i++) out += String((bytes[i] ?? 0) % 10);
  return out.match(/.{1,4}/g)?.join('-') ?? out;
}

/**
 * SEB هش SHA-256 گذرواژه را می‌خواهد (hex). خط تیره‌ها **حذف نمی‌شوند**؛
 * مراقب همان رشتهٔ نمایش‌داده‌شده را تایپ می‌کند و هش باید یکی بخواند.
 */
export function quitPasswordHash(password: string): string {
  return createHash('sha256').update(password, 'utf8').digest('hex');
}

// ─────────────────────── هش درخواست ───────────────────────

/** بدنهٔ درخواست: متن خام یا بایت‌های خام (برای multipart که UTF-8 نیست). */
export type SebRequestBody = string | Buffer;

/**
 * هش درخواست: Base64(HMAC-SHA256(examKey, url + body)).
 * `url` باید مطلق باشد (همان چیزی که SEB می‌بیند) و `body` بدنهٔ خام درخواست.
 *
 * چرا Buffer هم پذیرفته می‌شود: بدنهٔ multipart (آپلود فایل/عکس وب‌کم) بایت
 * دودویی دارد؛ اگر آن را به رشته تبدیل کنیم، HMAC روی بایت‌های دیگری حساب
 * می‌شود و درخواست معتبرِ SEB رد می‌شد.
 */
export function computeRequestHash(examKey: string, url: string, body: SebRequestBody = ''): string {
  const h = createHmac('sha256', examKey).update(url, 'utf8');
  if (body && body.length > 0) h.update(body);
  return h.digest('base64');
}

function base64Equal(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, 'base64');
    const bb = Buffer.from(b, 'base64');
    if (ba.length === 0 || ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/** آیا این User-Agent از SEB آمده؟ (فقط برای UI؛ ملاک، هدرهاست.) */
export function looksLikeSeb(userAgent: string | null | undefined): boolean {
  return /SafeExamBrowser/i.test(userAgent ?? '');
}

// ─────────────────────── اعتبارسنجی درخواست ───────────────────────

export interface SebRequestInput {
  headers: HeaderReader;
  examId: number;
  /** URL مطلق درخواست (با پروتکل و میزبان). */
  url: string;
  /** بدنهٔ خام همان درخواست (متن یا بایت). */
  body?: SebRequestBody;
  /** هش‌های ثبت‌شده در DB — اگر null باشند، مبنا همان کلید مشتق‌شده است. */
  storedConfigKeyHash?: string | null;
  storedExamKeyHash?: string | null;
  /** قفل نظارتیِ همین تلاش (نه تنظیم فعلی آزمون). */
  lockdownLevel: string;
  secret?: string;
}

/**
 * قرارداد SEB برای یک درخواست اجرا.
 *
 * · `lockdownLevel !== 'STRICT'` ⇒ `NOT_STRICT` و ok=true (این حالت قفل ندارد).
 * · STRICT و بدون هدر ⇒ ۴۰۳ با شدت WARN (شاید دانشجو مرورگر عادی باز کرده).
 * · هدر ناهمخوان ⇒ ۴۰۳ با شدت HIGH (جعل/کانفیگ قدیمی).
 */
export function verifySebRequest(input: SebRequestInput): SebVerifyResult {
  if (input.lockdownLevel !== 'STRICT') {
    return { ok: true, reason: 'NOT_STRICT', severity: 'INFO' };
  }

  const providedConfig = input.headers.get(SEB_HEADER_CONFIG_KEY);
  const providedRequest = input.headers.get(SEB_HEADER_REQUEST_HASH);
  if (!providedConfig || !providedRequest) {
    return {
      ok: false, reason: 'MISSING_HEADERS', severity: 'WARN',
      detail: 'درخواست از مرورگر عادی (بدون هدرهای SEB) در آزمون با قفل سخت.',
    };
  }

  const { configKey, examKey } = deriveExamKeys(input.examId, input.secret ?? sebSecret());
  const expectedConfig = input.storedConfigKeyHash || hashKey(configKey);
  if (!safeEqualHex(providedConfig, expectedConfig)) {
    return {
      ok: false, reason: 'CONFIG_MISMATCH', severity: 'HIGH',
      detail: 'هش کلید کانفیگ با کانفیگ صادرشدهٔ این آزمون نمی‌خواند.',
    };
  }

  const expectedExamKeyHash = input.storedExamKeyHash || hashKey(examKey);
  // اگر راز چرخیده باشد، examKey مشتق‌شده دیگر با هش ذخیره‌شده نمی‌خواند؛
  // در آن حالت کانفیگ قدیمی معتبر نیست و باید دوباره صادر شود.
  if (!safeEqualHex(hashKey(examKey), expectedExamKeyHash)) {
    return {
      ok: false, reason: 'CONFIG_MISMATCH', severity: 'HIGH',
      detail: 'کلید آزمون با هش ثبت‌شده نمی‌خواند (چرخش راز یا کانفیگ منقضی).',
    };
  }

  // ── تحملِ نسخه‌های SEB در URL ──
  // برخی نسخه‌ها URL را با query امضا می‌کنند و برخی بدون آن. پذیرش هر دو
  // صورت، «آیا این درخواست از SEB است» را تضعیف نمی‌کند (کلید هنوز لازم است)
  // ولی از ردِ نادرستِ دانشجو در نسخه‌های مختلف جلوگیری می‌کند.
  //
  // 🔒 اما دربارهٔ بدنه سخت‌گیرانه‌ایم: اگر درخواست بدنه دارد، امضا باید روی
  // همان بدنه باشد. پذیرش امضای «بدنهٔ خالی» برای درخواستِ بدنه‌دار یعنی
  // مهاجم می‌تواند بدنهٔ دلخواه را با امضای یک درخواست GET بازپخش کند
  // (حملات replay/cross-endpoint). درخواست‌های بدون بدنه (GET/ضربان) فقط با
  // امضای بدنهٔ خالی معتبرند.
  const candidates = [input.url, input.url.split('?')[0] ?? input.url];
  const hasBody = input.body !== undefined && input.body.length > 0;
  const bodies: SebRequestBody[] = hasBody ? [input.body as SebRequestBody] : [''];
  const requestOk = candidates.some(c =>
    bodies.some(b => base64Equal(providedRequest, computeRequestHash(examKey, c, b))),
  );
  if (!requestOk) {
    return {
      ok: false, reason: 'REQUEST_MISMATCH', severity: 'HIGH',
      detail: 'هش درخواست با URL/بدنهٔ همین درخواست نمی‌خواند.',
    };
  }

  return { ok: true, reason: 'OK', severity: 'INFO' };
}

// ─────────────────────── تولید فایل .seb ───────────────────────

const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const plistString = (key: string, value: string): string =>
  `  <key>${xmlEscape(key)}</key>\n  <string>${xmlEscape(value)}</string>`;

const plistBool = (key: string, value: boolean): string =>
  `  <key>${xmlEscape(key)}</key>\n  <${value ? 'true' : 'false'}/>`;

const plistInt = (key: string, value: number): string =>
  `  <key>${xmlEscape(key)}</key>\n  <integer>${Math.trunc(value)}</integer>`;

export interface SebConfigInput {
  examId: number;
  examTitle: string;
  /** آدرس شروع داخل SEB (مطلق). */
  startUrl: string;
  /** مبدأ مجاز برای فیلتر URL (مثلاً https://afagh.example.ac.ir). */
  allowedOrigin: string;
  /** هش گذرواژهٔ خروج همین تلاش؛ اگر null ⇒ خروج بسته است. */
  hashedQuitPassword?: string | null;
  /** پیام کوتاه بالای پنجرهٔ SEB. */
  quitMessage?: string;
  secret?: string;
}

/**
 * تولید plist نسخهٔ ۳ SEB. فقط مسیرهای لازم باز است و خروج بدون گذرواژه ممکن نیست.
 * `browserExamKey` همان `examKey` است تا هش درخواست‌ها با سرور بخواند.
 *
 * ⚠ دربارهٔ افشای کلید: پروتکل SEB کلیدهای `configKey` و `browserExamKey` را
 * در خود فایل کانفیگ (روی دستگاه دانشجو) لازم دارد؛ این «راز سرور» نیست و
 * نمی‌توان آن را از دانشجو پنهان کرد. امنیت واقعی از سه چیز می‌آید:
 *   ۱) کلیدها به‌ازای هر آزمون مشتق می‌شوند و در DB فقط هش‌شان می‌نشیند؛
 *   ۲) هر درخواست باید HMAC همان URL + بدنهٔ همان درخواست را داشته باشد
 *      (پس امضای یک درخواست برای درخواست دیگر قابل استفاده نیست)؛
 *   ۳) تخطی از قرارداد (هدر ناهمخوان/غایب) سمت سرور رخداد و شمارنده می‌سازد
 *      و در حالت «اجبار SEB» مسدود می‌شود.
 * با چرخش `AFAGH_SEB_SECRET` همهٔ کانفیگ‌های قدیمی بی‌اعتبار می‌شوند.
 */
export function buildSebConfigXml(input: SebConfigInput): string {
  const { configKey, examKey } = deriveExamKeys(input.examId, input.secret ?? sebSecret());
  // گذرواژهٔ مدیریت ناشناخته: هیچ‌کس (حتی سازندهٔ آزمون) نمی‌تواند تنظیمات SEB را
  // داخل جلسه باز کند؛ تغییر تنظیمات فقط با صدور کانفیگ تازه ممکن است.
  const unknownAdminPassword = randomBytes(32).toString('hex');
  const lines: string[] = [];

  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">');
  lines.push('<plist version="1.0">');
  lines.push('<dict>');
  lines.push('  <!-- ═══ آزمون آنلاین افق — کانفیگ قفل مرورگر ═══ -->');
  lines.push(`  <!-- exam: ${xmlEscape(input.examTitle)} (#${input.examId}) -->`);

  lines.push(plistString('startURL', input.startUrl));
  lines.push(plistString('configKey', configKey));
  lines.push(plistBool('sendBrowserExamKey', true));
  lines.push(plistString('browserExamKey', examKey));

  lines.push(plistString('hashedAdminPassword', hashKey(unknownAdminPassword)));
  // 🔒 خروج فقط وقتی باز است که گذرواژهٔ خروج (هش) واقعاً وجود داشته باشد.
  // پیش‌تر allowQuit=true با hashedQuitPassword خالی صادر می‌شد؛ در SEB هش خالی
  // یعنی «بدون گذرواژه» و دانشجو می‌توانست بدون دخالت مراقب از آزمون خارج شود.
  const quitHash = (input.hashedQuitPassword ?? '').trim();
  const canQuit = quitHash.length > 0;
  lines.push(plistBool('allowQuit', canQuit));
  if (canQuit) {
    lines.push(plistString('hashedQuitPassword', quitHash));
    lines.push(plistString('quitURLConfirmMessage', input.quitMessage ?? 'خروج از آزمون فقط با گذرواژهٔ مراقب ممکن است.'));
  }
  lines.push(plistString('quitURL', ''));

  // ── بستن مسیرهای فرار ──
  lines.push(plistBool('allowSwitchToApplications', false));
  lines.push(plistBool('allowFlashFullscreen', false));
  lines.push(plistBool('browserWindowAllowReload', false));
  lines.push(plistBool('showTaskBar', false));
  lines.push(plistBool('enableBrowserWindowToolbar', false));
  lines.push(plistBool('allowSpellCheck', false));
  lines.push(plistBool('allowDictionaryLookup', false));
  lines.push(plistBool('allowScreenSharing', false));
  lines.push(plistBool('enablePrintScreen', false));
  lines.push(plistBool('allowPrinting', false));
  lines.push(plistBool('enableJava', false));
  lines.push(plistBool('enablePlugIns', false));
  lines.push(plistBool('enableFind', false));
  lines.push(plistBool('allowDeveloperConsole', false));
  lines.push(plistBool('allowDownloads', false));
  lines.push(plistBool('allowUploads', true));
  lines.push(plistBool('enableZoomText', true));
  lines.push(plistBool('enableZoomPage', true));
  lines.push(plistInt('zoomMode', 0));

  // ── فیلتر URL: فقط مبدأ خودمان ──
  lines.push(plistBool('activateURLFiltering', true));
  lines.push(plistBool('filterEmbeddedObjects', true));
  lines.push('  <key>URLFilterRules</key>');
  lines.push('  <array>');
  lines.push('    <dict>');
  lines.push('      <key>action</key>');
  lines.push('      <integer>1</integer>');
  lines.push('      <key>active</key>');
  lines.push('      <true/>');
  lines.push('      <key>expression</key>');
  lines.push(`      <string>${xmlEscape(input.allowedOrigin)}</string>`);
  lines.push('      <key>regex</key>');
  lines.push('      <false/>');
  lines.push('    </dict>');
  lines.push('  </array>');

  // ── مسیرهای مجاز ارتباط (سرور ما) ──
  lines.push('  <key>permittedProcesses</key>');
  lines.push('  <array/>');

  lines.push('</dict>');
  lines.push('</plist>');
  lines.push('');

  return lines.join('\n');
}

/** نام فایل امن برای دانلود (بدون نویسهٔ کنترلی/مسیر). */
export function sebConfigFilename(examId: number, examTitle: string): string {
  const slug = examTitle
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, '-')
    .slice(0, 60)
    .trim();
  return `exam-${examId}${slug ? `-${slug}` : ''}.seb`;
}
