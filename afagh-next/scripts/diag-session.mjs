#!/usr/bin/env node
/**
 * ابزار نشست تشخیصی موقت برای هارنس بار HTTP — afagh-next.
 *
 * الگوی ذخیرهسازی طبق SESSION-HANDOFF / src/lib/auth.ts:
 *   • جدول sessions فقط هش sha256(token) را نگه میدارد (varchar 64).
 *   • کوکی خام `token=<hex>` است و همان مقدار در LOAD_COOKIE استفاده میشود.
 *
 * اجرا:
 *   DATABASE_URL=... node scripts/diag-session.mjs
 *   DATABASE_URL=... node scripts/diag-session.mjs --cleanup <توکن خام>
 *
 * ⛔ محافظ production (پیش از هر INSERT): current_database()='afagh_db' یا
 *    inet_server_addr()='100.70.187.120' ممنوع است مگر ALLOW_PROD_BENCH=1.
 *    نبود نتیجهٔ کوئری شناسایی = fail-closed (کد خروج 2).
 * 🧹 پاکسازی در finally حتی هنگام خطا انجام میشود تا جدول sessions آلوده نشود.
 */
import crypto from 'node:crypto';
import pg from 'pg';

const HELP = `
🔑 نشست تشخیصی موقت — afagh-next

استفاده:
  DATABASE_URL=... node scripts/diag-session.mjs
  DATABASE_URL=... node scripts/diag-session.mjs --cleanup <توکن خام>

متغیرها:
  DATABASE_URL       الزامی (فقط دیتابیس NON-production)
  LOAD_USER_ID       اختیاری  شناسهٔ کاربر؛ در نبود آن اولین کاربر ADMIN
  ALLOW_PROD_BENCH   فقط با مقدار 1 محافظ production را دور میزند

کوکی خام چاپشده را مستقیماً در LOAD_COOKIE هارنس بار استفاده کنید.
`.trim();

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

class GuardError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.exitCode = code;
  }
}

const die = (message, code = 2) => {
  console.error(`❌ ${message}`);
  process.exit(code);
};

const URL = process.env.DATABASE_URL;
if (!URL) die('DATABASE_URL الزامی است.');

let cleanupToken = null;
if (argv.length > 0) {
  if (argv[0] !== '--cleanup') die(`آرگومان ناشناخته: ${argv[0]}`);
  cleanupToken = argv[1];
  if (!cleanupToken) die('--cleanup نیازمند توکن خام است (همان که چاپ شد).');
  if (argv.length > 2) die('آرگومان اضافی بعد از --cleanup مجاز نیست.');
}

const sha256 = (token) => crypto.createHash('sha256').update(token).digest('hex');

const client = new pg.Client({ connectionString: URL });
let guardPassed = false;
let createdHash = null;
let cleanupHash = null;
let keepSession = false; // در حالت ساخت، نشست عمداً تا پاکسازی صریح زنده میماند
let exitCode = 0;

async function assertNonProduction() {
  const { rows } = await client.query('SELECT current_database() AS db, inet_server_addr()::text AS addr');
  const row = rows[0];
  if (!row) {
    // fail-closed: بدون هویت دیتابیس نمیتوان مطمئن شد که production نیست.
    throw new GuardError('کوئری شناسایی دیتابیس بدون نتیجه برگشت — fail-closed: اجرا متوقف میشود.');
  }
  const { db, addr } = row;
  const isProd = db === 'afagh_db' || addr === '100.70.187.120';
  if (isProd && process.env.ALLOW_PROD_BENCH !== '1') {
    throw new GuardError(
      `دیتابیس production شناسایی شد (current_database=${db} · server_addr=${addr}). ` +
      'INSERT/DELETE در جدول sessions ممنوع است؛ از دیتابیس جداگانهٔ bench استفاده کنید ' +
      'یا در صورت آگاهی کامل ALLOW_PROD_BENCH=1 تنظیم نمایید.',
    );
  }
  console.log(`✅ محیط bench مجاز است: current_database=${db} · server_addr=${addr}`);
}

async function resolveUserId() {
  if (process.env.LOAD_USER_ID) {
    const id = Number(process.env.LOAD_USER_ID);
    if (!Number.isInteger(id) || id < 1) throw new GuardError(`LOAD_USER_ID نامعتبر است: ${process.env.LOAD_USER_ID}`);
    return id;
  }
  const { rows } = await client.query(
    `SELECT ur."userId" AS id
       FROM user_roles ur
       JOIN roles r ON r.id = ur."roleId"
      WHERE r.code ILIKE '%ADMIN%'
      ORDER BY ur."userId" ASC
      LIMIT 1`,
  );
  if (!rows[0]) throw new GuardError('هیچ کاربر ADMIN یافت نشد؛ LOAD_USER_ID را صریحاً تنظیم کنید.');
  return rows[0].id;
}

async function cleanup(hash) {
  const res = await client.query('DELETE FROM sessions WHERE token=$1', [hash]);
  console.log(`🧹 نشست تشخیصی حذف شد (${res.rowCount} ردیف): sha256=${hash}`);
}

async function main() {
  try {
    await client.connect();
    // محافظ قبل از هر INSERT/DELETE — حالت cleanup هم فقط روی bench اجرا میشود.
    await assertNonProduction();
    guardPassed = true;

    if (cleanupToken !== null) {
      // اگر کاربر هش ۶۴ کاراکتری داد مستقیماً از آن استفاده میشود، وگرنه توکن خام هش میشود.
      const hash = /^[0-9a-fA-F]{64}$/.test(cleanupToken)
        ? cleanupToken.toLowerCase()
        : sha256(cleanupToken);
      // حذف در finally انجام میشود (همان مسیر پاکسازی)، فقط هش را مشخص میکنیم.
      cleanupHash = hash;
      console.log(`🧹 درخواست پاکسازی نشست: sha256=${hash}`);
      return;
    }

    const userId = await resolveUserId();
    const token = crypto.randomBytes(32).toString('hex');
    const hash = sha256(token);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await client.query(
      'INSERT INTO sessions (token, "userId", "expiresAt") VALUES ($1, $2, $3)',
      [hash, userId, expiresAt],
    );
    createdHash = hash;
    keepSession = true;

    console.log('\n🔑 نشست تشخیصی موقت ساخته شد (انقضا: ۱۰ دقیقه)');
    console.log(`   userId=${userId} · sha256(token)=${hash}`);
    console.log(`   انقضا: ${expiresAt.toISOString()}`);
    console.log('\n🍪 کوکی خام (مقدار LOAD_COOKIE در هارنس بار):');
    console.log(`   token=${token}`);
    console.log(`\n   نمونه: LOAD_COOKIE='token=${token}' npx tsx scripts/http-load-run.mts`);
    console.log(`\n🧹 پاکسازی: node scripts/diag-session.mjs --cleanup ${token}`);
  } catch (error) {
    exitCode = error instanceof GuardError ? error.exitCode : 2;
    console.error('❌ خطا:', error instanceof Error ? error.message : String(error));
  } finally {
    // پاکسازی در هر مسیر خروج (خطا، Ctrl+C، اتمام کار) — فقط وقتی محافظ اجازه داده است.
    const target = cleanupHash ?? (keepSession ? null : createdHash);
    if (guardPassed && target) {
      try {
        await cleanup(target);
      } catch (error) {
        console.error('❌ پاکسازی نشست ناموفق بود:', error instanceof Error ? error.message : String(error));
        exitCode = 2;
      }
    }
    await client.end().catch(() => {});
  }
  process.exit(exitCode);
}

process.on('SIGINT', async () => {
  console.error('\n🧹 Ctrl+C — پاکسازی نشست تشخیصی...');
  keepSession = false;
  try {
    if (guardPassed && createdHash) await cleanup(createdHash);
  } catch (error) {
    console.error('❌ پاکسازی نشست ناموفق بود:', error instanceof Error ? error.message : String(error));
  }
  await client.end().catch(() => {});
  process.exit(130);
});

main();
