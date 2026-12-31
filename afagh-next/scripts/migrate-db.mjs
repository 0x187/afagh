#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  migrator تولیدی — جایگزین `drizzle-kit push --force`
 *
 *  زنجیرهٔ استقرار: پشتیبان (fail-closed) → اعمال مهاجرت‌های نسخه‌دار از
 *  `drizzle/*.sql` (بر اساس `meta/_journal.json`) → راستی‌آزمایی دفتر مهاجرت.
 *
 *  - بدون `--baseline`  : همهٔ مهاجرت‌های اعمال‌نشده از صفر (یا از آخرین مهاجرت)
 *                         اجرا می‌شوند — برای محیط‌های جدید (CI، Production).
 *                         اگر دیتابیس از قبل جدول داشته باشد و دفتر مهاجرتش خالی
 *                         باشد، baseline خودکار انجام می‌شود (P0-3).
 *  - با `--baseline`     : برای دیتابیس‌های موجود که اسکیما را قبلاً با
 *                         `drizzle-kit push` ساخته‌اند — مهاجرت‌های فعلی فقط
 *                         «اعمال‌شده» ثبت می‌شوند (بدون اجرای SQL) تا از این پس
 *                         تغییرات فقط از راه مهاجرت‌ها وارد شوند. امن است:
 *                         فقط روی hashهایی که هنوز ثبت نشده‌اند می‌نویسد.
 *
 *  اجرا:  DATABASE_URL=… node scripts/migrate-db.mjs [--baseline]
 * ════════════════════════════════════════════════════════════════════════
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const URL = process.env.DATABASE_URL;
if (!URL) { console.error('❌ DATABASE_URL الزامی است.'); process.exit(2); }
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(HERE, '..', 'drizzle');
const BASELINE = process.argv.includes('--baseline');
const MIGRATE_LOCK_KEY = 918273645;

function nonNegativeInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

const LOCK_TIMEOUT_MS = nonNegativeInt(process.env.AFAGH_MIGRATE_LOCK_TIMEOUT_MS, 5000);
const STATEMENT_TIMEOUT_MS = nonNegativeInt(process.env.AFAGH_MIGRATE_STATEMENT_TIMEOUT_MS, 30 * 60 * 1000);

// ── ۱) پشتیبان پیش از استقرار (fail-closed: اگر پشتیبان نشد، توقف) ──
const backup = spawnSync(process.execPath, [path.join(HERE, 'backup-db.mjs')], { stdio: 'inherit' });
if (backup.status !== 0) {
  // فقط برای محیط توسعهٔ محلی که pg_dump با سرور ناسازگار است (override صریح).
  // در پایپ‌لاین تولیدی هرگز تنظیم نمی‌شود — fail-closed حفظ می‌شود.
  if (process.env.AFAGH_MIGRATE_NO_BACKUP === '1') {
    console.warn('⚠ AFAGH_MIGRATE_NO_BACKUP=1 — پشتیبان رد شد (فقط توسعهٔ محلی).');
  } else {
    console.error('❌ پشتیبان‌گیری ناموفق — مهاجرت متوقف شد.');
    process.exit(3);
  }
}

// ── ۲) خواندن دفترچهٔ مهاجرت‌ها ──
const journalPath = path.join(MIGRATIONS_DIR, 'meta', '_journal.json');
if (!fs.existsSync(journalPath)) {
  console.error(`❌ ${journalPath} یافت نشد — اول: npx drizzle-kit generate`);
  process.exit(4);
}
const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
const files = journal.entries.map((e) => {
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, `${e.tag}.sql`), 'utf8');
  return { tag: e.tag, sql, when: e.when, hash: crypto.createHash('sha256').update(sql).digest('hex') };
});

const c = new pg.Client({ connectionString: URL });
await c.connect();
const startedAt = Date.now();

await c.query("SET application_name = 'afagh-migrator'");
await c.query(`SET lock_timeout = '${LOCK_TIMEOUT_MS}ms'`);
await c.query(`SET statement_timeout = '${STATEMENT_TIMEOUT_MS}ms'`);

const lockRes = await c.query('SELECT pg_try_advisory_lock($1) AS acquired', [MIGRATE_LOCK_KEY]);
if (!lockRes.rows[0]?.acquired) {
  console.error('❌ migrator دیگری در حال اجراست (advisory lock آزاد نشد) — این اجرا متوقف شد.');
  await c.end();
  process.exit(7);
}

async function releaseAndExit(code) {
  try { await c.query('SELECT pg_advisory_unlock($1)', [MIGRATE_LOCK_KEY]); } catch {}
  try { await c.end(); } catch {}
  process.exit(code);
}

console.log(`🔐 قفل migrator گرفته شد؛ lock_timeout=${LOCK_TIMEOUT_MS}ms statement_timeout=${STATEMENT_TIMEOUT_MS}ms`);

const invalid = await c.query(`
  SELECT count(*)::int AS n
  FROM pg_index i
  JOIN pg_class idx ON idx.oid = i.indexrelid
  JOIN pg_namespace ns ON ns.oid = idx.relnamespace
  WHERE NOT i.indisvalid
    AND ns.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
`);
const invalidCount = invalid.rows[0]?.n ?? 0;
if (invalidCount > 0) {
  console.warn(`⚠ ${invalidCount} ایندکس INVALID در پایگاه‌داده وجود دارد؛ پیش از استقرار بعدی بررسی شود.`);
  if (process.env.AFAGH_MIGRATE_FAIL_ON_INVALID_INDEX === '1') {
    console.error('❌ AFAGH_MIGRATE_FAIL_ON_INVALID_INDEX=1 — مهاجرت به‌دلیل وجود ایندکس INVALID متوقف شد.');
    await releaseAndExit(8);
  }
}

const db = drizzle(c);

// ── ۳) دفتر مهاجرت (همان ساختار drizzle — سازگار با `drizzle-kit migrate`) ──
await c.query('CREATE SCHEMA IF NOT EXISTS drizzle');
await c.query(
  'CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)',
);

if (BASELINE) {
  // فقط ثبتِ «انجام‌شده» برای محیط‌های موجود (بدون اجرای SQL)
  let marked = 0;
  for (const f of files) {
    const has = await c.query('SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash=$1 LIMIT 1', [f.hash]);
    if (!has.rows.length) {
      await c.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1,$2)', [f.hash, f.when]);
      marked++;
    }
  }
  console.log(`✅ baseline: ${marked} مهاجرت به‌عنوان اعمال‌شده ثبت شد (${files.length} مهاجرت موجود).`);
  console.log('   از این پس تغییرات اسکیما فقط از راه drizzle/*.sql وارد می‌شوند.');
  console.log(`⏱ مدت اجرا: ${((Date.now() - startedAt) / 1000).toFixed(1)} ثانیه`);
  await releaseAndExit(0);
}

// ── ۳-ب) P0-3: دیتابیس‌های قدیمی که اسکیما را با `drizzle-kit push` ساخته‌اند ──
// دفتر مهاجرت خالی است ولی جدول‌ها موجودند → اگر مهاجرت‌ها را از اول اجرا کنیم،
// روی اسکیماى موجود می‌شکنند (CREATE TABLE تکراری). پس همین‌ها را «اعمال‌شده»
// ثبت می‌کنیم (فقط نوشتن hash؛ هیچ SQL اجرا نمی‌شود) و از این پس تغییرات فقط
// از راه drizzle/*.sql وارد می‌شود. با AFAGH_MIGRATE_NO_AUTO_BASELINE=1 خاموش.
{
  const { rows } = await c.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations');
  if (rows[0].n === 0) {
    const t = await c.query(
      "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='users' LIMIT 1");
    if (t.rows.length) {
      if (process.env.AFAGH_MIGRATE_NO_AUTO_BASELINE === '1') {
        console.error('❌ جدول‌ها موجودند ولی دفتر مهاجرت خالی است — یا --baseline بزنید یا AFAGH_MIGRATE_NO_AUTO_BASELINE را بردارید.');
        await releaseAndExit(6);
      }
      let marked = 0;
      for (const f of files) {
        await c.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1,$2)', [f.hash, f.when]);
        marked++;
      }
      console.log(`⚠ دیتابیس از پیش موجود بود و دفتر مهاجرت نداشت → ${marked} مهاجرت پیشین به‌عنوان اعمال‌شده ثبت شد (baseline خودکار).`);
      console.log('   از این پس مهاجرت‌ها deterministic و قابل audit پیش می‌روند.');
    }
  }
}

// ── ۳-ج) نقش afagh_app پیش از مهاجرت‌ها (نصب تازه) ──
// چند مهاجرت (0058/0061/…) سیاست RLS برای afagh_app می‌سازند ولی نقش را
// hardening بعد از مهاجرت‌ها ایجاد می‌کرد ⇒ نصب تازه روی DB خالی می‌شکست.
// نقش این‌جا NOLOGIN و بدون رمز ساخته می‌شود؛ hardening.mjs بعداً LOGIN و
// رمز AFAGH_APP_DB_PASSWORD را روی آن می‌نشاند. روی نصب موجود بی‌اثر است.
await c.query(`
  DO $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afagh_app') THEN
      CREATE ROLE afagh_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
    END IF;
  END $$`);

// ── ۴) اعمال مهاجرت‌های نسخه‌دار (تراکنشی، فقط pending) ──
await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

// ── ۵) راستی‌آزمایی ──
const { rows } = await c.query('SELECT count(*)::int AS n, max(created_at) AS last FROM drizzle.__drizzle_migrations');
const applied = rows[0].n;
console.log(`✅ مهاجرت انجام شد: ${applied}/${files.length} مهاجرت در دفتر ثبت است.`);
if (applied < files.length) {
  console.error(`❌ ناهماهنگی: ${files.length - applied} مهاجرت ثبت نشده — بررسی کنید.`);
  await releaseAndExit(5);
}
console.log('🏁 اسکیما در وضعیت مورد انتظار است.');
console.log(`⏱ مدت اجرا: ${((Date.now() - startedAt) / 1000).toFixed(1)} ثانیه`);
await releaseAndExit(0);
