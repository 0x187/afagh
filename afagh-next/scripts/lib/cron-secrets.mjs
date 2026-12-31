/**
 * ══════════════════════════════════════════════════════════════════════
 *  کلیدهای پویش زمان‌بندی‌شده (cron.env) — رمزنگاری در استراحت و خروجی متن ساده
 *
 *  چرا این ماژول؟
 *  تنظیمات محرمانه (`type: 'secret'` در src/lib/settings.ts) در جدول
 *  `system_settings` به‌صورت پاکت رمزشدهٔ `v1:<iv>:<tag>:<data>` ذخیره
 *  می‌شوند (همان قالب src/lib/pii.ts). اپ هنگام خواندن با `getSetting`
 *  پاکت را با `AFAGH_PII_KEY` باز می‌کند و **متن ساده** را با هدر
 *  `x-cron-secret` مقایسه می‌کند.
 *
 *  scheduler اما فایل `/secrets/cron.env` را مستقیم می‌خواند و بدون کلید
 *  رمزگشایی است. اگر seed-base همان پاکت `v1:` را در فایل بنویسد،
 *  scheduler رمز را می‌فرستد ولی اپ متن ساده را انتظار دارد → ۴۰۱ برای
 *  همهٔ پویش‌ها. پس این ماژول:
 *    • هنگام نوشتن فایل، پاکت DB را به متن ساده باز می‌کند؛
 *    • مقدار تازه (از ENV یا تصادفی) را پیش از ذخیره در DB رمز می‌کند؛
 *    • مقدار قدیمیِ متن ساده را بدون شکستن سازگاری می‌پذیرد.
 *
 *  پیاده‌سازی عمداً آینهٔ src/lib/pii.ts است (نمک و پارامترهای scrypt
 *  یکسان) تا کلیدهای ساخته‌شده در هر دو مسیر یکی باشند. تغییر هر کدام
 *  بدون دیگری یعنی ۴۰۱ خاموش در همهٔ پویش‌ها.
 * ══════════════════════════════════════════════════════════════════════
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

export const PII_KEY_ENV = 'AFAGH_PII_KEY';
export const PII_KEY_PREVIOUS_ENV = 'AFAGH_PII_KEY_PREVIOUS';

const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PASSPHRASE_SALT = 'afagh:pii:v1';
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** آیا مقدار پاکت رمزشدهٔ `v1:<iv>:<tag>:<data>` است؟ */
export function isSecretEnvelope(value) {
  const v = String(value ?? '');
  const parts = v.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) return false;
  const [, iv, tag, data] = parts;
  return (
    new RegExp(`^[0-9a-f]{${IV_BYTES * 2}}$`, 'i').test(iv) &&
    new RegExp(`^[0-9a-f]{${TAG_BYTES * 2}}$`, 'i').test(tag) &&
    /^[0-9a-f]*$/i.test(data) &&
    data.length % 2 === 0
  );
}

/** ۶۴ کاراکتر hex → ۳۲ بایت خام؛ هر چیز دیگر → scrypt با نمک ثابت. */
function deriveKey(raw) {
  const value = String(raw ?? '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex');
  return scryptSync(value, PASSPHRASE_SALT, 32, SCRYPT_OPTS);
}

function keysFromEnv(env) {
  const keys = [];
  for (const name of [PII_KEY_ENV, PII_KEY_PREVIOUS_ENV]) {
    const raw = String(env?.[name] ?? '').trim();
    if (!raw) continue;
    const key = deriveKey(raw);
    if (!keys.some((k) => k.equals(key))) keys.push(key);
  }
  return keys;
}

/**
 * بازکردن مقدار ذخیره‌شده در DB برای مصرف در cron.env.
 *
 * خروجی:
 *   { ok: true, plain, wasEncrypted } — متن سادهٔ آماده برای فایل
 *   { ok: false, error }              — پاکت قابل رمزگشایی نیست (کلید غایب/اشتباه)
 *
 * مقدار بدون پاکت (متن سادهٔ قدیمی) بدون تغییر برمی‌گردد تا مهاجرت تدریجی
 * ممکن باشد؛ مثل رفتار `decryptSettingValue` در سمت اپ.
 */
export function decryptStoredSecret(stored, env = process.env) {
  const raw = String(stored ?? '').trim();
  if (!raw) return { ok: true, plain: '', wasEncrypted: false };
  if (!isSecretEnvelope(raw)) return { ok: true, plain: raw, wasEncrypted: false };

  const keys = keysFromEnv(env);
  if (keys.length === 0) {
    return { ok: false, error: `${PII_KEY_ENV} تنظیم نشده — پاکت رمزشده قابل بازکردن نیست` };
  }

  const [, ivHex, tagHex, dataHex] = raw.split(':');
  for (const key of keys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]).toString('utf8');
      return { ok: true, plain, wasEncrypted: true };
    } catch {
      // کلید بعدی (مثلاً کلید قبلی در دورهٔ گردش) را امتحان کن
    }
  }
  return {
    ok: false,
    error: 'رمزگشایی ناموفق بود — کلید AFAGH_PII_KEY اشتباه است یا داده دستکاری شده',
  };
}

/**
 * رمزکردن مقدار تازه برای ذخیره در DB.
 * اگر کلید PII در محیط نباشد (محیط توسعهٔ بدون کلید)، متن ساده برمی‌گرداند
 * تا اسکریپت نشکند؛ در پروداکشن migrator کلید را از .env دارد.
 */
export function encryptStoredSecret(plain, env = process.env) {
  const text = String(plain ?? '');
  if (!text) return '';
  if (isSecretEnvelope(text)) return text;
  const keys = keysFromEnv(env);
  if (keys.length === 0) return text;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keys[0], iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}
