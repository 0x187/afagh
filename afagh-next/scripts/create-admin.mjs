#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  ساخت حساب مدیر اولیه (P0-4 — «رمز ثابت در خروجی نصب» حذف شود)
 *
 *  پیش از این، خلاصهٔ نصب یک رمز ثابت (123456) و کدهای ملیِ دموی شناخته‌شده را
 *  چاپ می‌کرد. آن حساب‌ها فقط با «حالت دمو» ساخته می‌شوند و در ایمیج تولید قفل
 *  است — یعنی نصب پروداکشن عملاً *هیچ* ورودی نداشت و اگر دمو باز بود، ورودی با
 *  رمز حدس‌زدنی داشت. هر دو بد است.
 *
 *  این اسکریپت راه درست را می‌دهد:
 *    • رمز تصادفی قوی (پیش‌فرض ۲۰ کاراکتر از آلفابت بدون کاراکرتبهم)
 *    • mustChangePassword = 1 → اولین ورود، تغییر رمز اجباری است
 *    • رمز در **استاندارد خروجی چاپ نمی‌شود**؛ فقط در فایل کنارآمد (۰۶۰۰)
 *      و با --show یک‌بار نمایش داده می‌شود
 *    • اجرا در ایمیج migrator (اتصال مالک) یا روی هاست
 *
 *  استفاده:
 *    node scripts/create-admin.mjs                       ← مدیر تازه + رمز تصادفی
 *    node scripts/create-admin.mjs --show                 ← چاپ رمز برای اپراتور (یک‌بار)
 *    node scripts/create-admin.mjs --national-code 0000000001 --name "مدیر سامانه"
 *    node scripts/create-admin.mjs --reset                ← رمز حساب موجود را می‌چرخاند
 *    node scripts/create-admin.mjs --password "$(…) --no-force-change   ← خودکارسازی
 *
 *  در داکر:   docker compose run --rm --no-deps migrator node scripts/create-admin.mjs --show
 *  یا میان‌بُر:  make admin
 * ════════════════════════════════════════════════════════════════════════
 */
import { createCipheriv, createHmac, randomBytes, scrypt as _scrypt, scryptSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { POLICY } from './lib/secret-policy.mjs';

const scrypt = promisify(_scrypt);
/**
 * PII کد ملی — عیناً قرارداد src/lib/pii.ts (ستون خام nationalCode در 0187 حذف شد):
 * nationalCodeEnc = AES-256-GCM با پاکت v1:iv:tag:data و
 * nationalCodeBlindIndex = HMAC با context ثابت users.nationalCode.
 * کلید از AFAGH_PII_KEY؛ در production نبودنش fail-closed است.
 */
function piiKey() {
  const raw = (process.env.AFAGH_PII_KEY ?? '').trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      console.error('❌ AFAGH_PII_KEY تعریف نشده است — ساخت مدیر در production بدون کلید PII ممکن نیست.');
      process.exit(2);
    }
    console.warn('⚠ AFAGH_PII_KEY تنظیم نشده — کلید توسعهٔ عمومی pii.ts استفاده می‌شود (فقط محلی).');
    return scryptSync('afagh-dev-pii-key-not-for-production', 'afagh:pii:v1', 32,
      { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  return scryptSync(raw, 'afagh:pii:v1', 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}
function normalizeNc(v) {
  return String(v ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[‐‑‒–—―−-]/g, '')
    .trim();
}
function ncPiiFields(nc) {
  const key = piiKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(nc), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const indexKey = createHmac('sha256', key).update('afagh:pii:v1:blind-index').digest();
  const blind = createHmac('sha256', indexKey)
    .update(`v1|users.nationalCode|${normalizeNc(nc)}`, 'utf8').digest('hex');
  return { enc: `v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`, blind };
}

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };

const URL = process.env.DATABASE_URL;
if (!URL) { console.error('❌ DATABASE_URL لازم است (اتصال مالک — همان چیزی که migrator دارد).'); process.exit(2); }

const nationalCode = opt('--national-code', '1000000001');
const fullName = opt('--name', 'مدیر سامانه');
const role = opt('--role', 'ADMIN');
const credFile = opt('--credential-file', process.env.AFAGH_CREDENTIAL_FILE || path.join(process.cwd(), '.afagh-admin-credential'));
const forceChange = !flag('--no-force-change');

/** همان الگوی هش src/lib/auth.ts: salt:scrypt(password) — مهاجرت‌پذیر */
async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const buf = await scrypt(password, salt, 32, {
    N: Number(process.env.AFAGH_SCRYPT_N || 16384), r: 8, p: 1, maxmem: 256 * 1024 * 1024,
  });
  return `${salt}:${buf.toString('hex')}`;
}

function randomPassword(len = 24) {
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%';
  const b = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[b[i] % alphabet.length];
  return out;
}

const password = opt('--password') || randomPassword(24);
if (password.length < 12 && !flag('--allow-weak')) {
  console.error('❌ رمز داده‌شده کوتاه است (حداقل ۱۲). برای تست از --allow-weak استفاده کنید.');
  process.exit(2);
}

const c = new pg.Client({ connectionString: URL });
await c.connect();
try {
  const roleRow = await c.query('select id, code from roles where code=$1', [role]);
  if (!roleRow.rows.length) {
    console.error(`❌ نقش «${role}» در جدول roles نیست — اول: node scripts/seed-base.mjs (نقش‌ها را می‌سازد)`);
    process.exit(3);
  }
  const [firstName, ...rest] = String(fullName).trim().split(/\s+/);
  const lastName = rest.join(' ') || '—';

  const ncPii = ncPiiFields(nationalCode);
  const existing = await c.query('select id from users where "nationalCodeBlindIndex"=$1', [ncPii.blind]);
  let userId;
  if (existing.rows.length) {
    if (!flag('--reset')) {
      console.error(`❌ کاربری با کد ملی ${nationalCode} از قبل هست. برای چرخش رمز: --reset`);
      process.exit(4);
    }
    userId = existing.rows[0].id;
  } else {
    const ins = await c.query(
      `insert into users ("nationalCodeEnc","nationalCodeBlindIndex","firstName","lastName","passwordHash","isActive","mustChangePassword")
       values ($1,$2,$3,$4,$5,1,$6) returning id`,
      [ncPii.enc, ncPii.blind, firstName, lastName, await hashPassword(password), forceChange ? 1 : 0]);
    userId = ins.rows[0].id;
  }
  if (existing.rows.length) {
    await c.query('update users set "passwordHash"=$1, "mustChangePassword"=$2, "isActive"=1 where id=$3',
      [await hashPassword(password), forceChange ? 1 : 0, userId]);
  }
  await c.query('insert into user_roles ("userId","roleId") values ($1,$2) on conflict do nothing', [userId, roleRow.rows[0].id]);
  // نشست‌های قبلی باطل شود تا رمز تازه تنها راه ورود باشد
  await c.query('delete from sessions where "userId"=$1', [userId]);
  // پروندهٔ کارکنان (staff) — بدون آن، تأیید/انتشار برنامهٔ درسی و ثبت رویدادها خطا می‌دهد
  await c.query(
    `insert into staff ("userId","staffCode","staffType","isActive") values ($1,$2,'اداری',1)
     on conflict ("userId") do nothing`, [userId, 'ADMIN-' + userId]);

  const body = [
    `# ساخته‌شده: ${new Date().toISOString()}`,
    `# یک‌بار بخوانید و این فایل را پاک کنید:  rm ${credFile}`,
    `NATIONAL_CODE=${nationalCode}`,
    `PASSWORD=${password}`,
    `ROLE=${role}`,
    `FORCE_PASSWORD_CHANGE=${forceChange ? 1 : 0}`,
    '',
  ].join('\n');
  writeFileSync(credFile, body, { mode: 0o600 });
  if (existsSync(credFile)) { /* پوشش mode روی برخی فایل‌سیستم‌ها اعمال نمی‌شود */ }

  console.log(`✅ حساب «${fullName}» (کد ملی ${nationalCode}) با نقش ${role} آماده شد · userId=${userId}`);
  console.log(`   رمز در ${credFile} (chmod 600) — بعد از اولین ورود این فایل را پاک کنید.`);
  if (forceChange) console.log('   اولین ورود، تغییر رمز اجباری است (صفحهٔ «تغییر رمز»).');
  if (flag('--show')) {
    console.log('');
    console.log('⚠ فقط برای اپراتور — در لاگ/CI نگهش ندارید:');
    console.log(`   کد ملی: ${nationalCode}`);
    console.log(`   رمز   : ${password}`);
  }
  if (password.length < POLICY.minLenDb) {
    console.warn(`⚠ رمز کوتاه‌تر از سیاست پروداکشن (${POLICY.minLenDb}) است — تغییر اجباری آن را در اولین ورود حل می‌کند.`);
  }
} finally {
  await c.end();
}
