import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { observePoolErrors } from './pool-errors';
import { createLogger } from '@/lib/logger';
import { assertProdSecrets } from '@/lib/secret-guard';
import * as schema from './schema';

// ── گارد production: در پروداکشن متغیر‌های زیرساخت باید تعیین شوند، نه با پیش‌فرض ──
// (NEXT_PHASE یعنی در حال build هستیم؛ اتصال ایجاد نمی‌شود)
const isBuilding = !!process.env.NEXT_PHASE;
const log = createLogger({ mod: 'db' });
const requireEnvInProd = (name: string, url: string) => {
  // مقدار خالی یا فقط-فاصله به‌مثابه «تنظیم‌نشده» در نظر گرفته می‌شود؛ در production
  // هرگز به پیش‌فرض توسعهای سقوط نمی‌کنیم (fail-closed).
  const configured = process.env[name]?.trim();
  if (!isBuilding && process.env.NODE_ENV === 'production' && !configured) {
    // ⚠ به‌جای اتصال با پیش‌فرض ضعیف، جریان شروع را متوقف می‌کنیم (fail-fast)
    throw new Error(`[db] در production متغیر ${name} اجباری است و نمی‌تواند خالی بماند (پیش‌فرض توسعه‌ای «${url}» در production پذیرفته نمی‌شود).`);
  }
  return configured || url;
};

// 🔒 P0-1: پیش از ساختن هر استخر اتصال، سیاست سکرت پروداکشن بررسی می‌شود.
// (قدیم اگر کسی compose/check-env را دور می‌زد، اپ با «afagh-app-pass» هم بالا می‌آمد
//  و RLS روی نقشی با رمز قابل‌حدس می‌نشست.)
assertProdSecrets();

// ── سقف استخر per-process ──
// در استقرار چند-پروسه‌ای (server-cluster.cjs)، هر ورکر سهم کوچکی از
// max_connections را می‌گیرد تا مجموع اتصال‌ها از سقف Postgres نگذرد.
// پیش‌فرض‌ها همان مقادیر قبلی‌اند (۲۰/۱۰) تا رفتار اجرای تک‌پروسه‌ای عوض نشود.
const envPoolMax = (name: string, fallback: number): number => {
  const n = Number(String(process.env[name] ?? '').trim());
  // مقدار خالی/نامعتبر → پیش‌فرض قبلی
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 100) : fallback;
};
const APP_POOL_MAX = envPoolMax('AFAGH_DB_POOL_MAX', 20);
const RLS_POOL_MAX = envPoolMax('AFAGH_RLS_POOL_MAX', 10);

// اتصال تنبل (lazy) — در زمان build فایل‌های استاتیک، به دیتابیس وصل نمی‌شود
const globalForDb = globalThis as unknown as { pool?: Pool; appPool?: Pool };
export const pool = globalForDb.pool ?? new Pool({
  connectionString: requireEnvInProd('DATABASE_URL', 'postgres://afagh:afagh@localhost:5432/afagh_db'),
  max: APP_POOL_MAX,
});
if (process.env.NODE_ENV !== 'production') globalForDb.pool = pool;

observePoolErrors(pool);
export const db = drizzle(pool, { schema });
export { schema };

// ═══ پچ‌های اسکیما (Schema Patches) ═══
// ⚠ سیاست مهاجرت امن (مطابق بررسی مهندسی): اجرای اصلی پچ‌ها وظیفهٔ «migrator»
//   است (Dockerfile: drizzle-kit push → apply-patches → seed-base → hardening)
//   و پیش از استارت اپ انجام می‌شود. در runtime پروداکشن این خودترمیمی
//   غیرفعال است؛ فقط در توسعه (جایی که ممکن است DB محلی قدیمی باشد) به‌عنوان
//   راحتی اجرا می‌شود. متن کامل پچ‌ها خارج از کد: src/db/patches.sql
let schemaEnsured = false;
export async function ensureDbSchemaPatches() {
  if (schemaEnsured) return;
  schemaEnsured = true;
  if (process.env.NODE_ENV === 'production') {
    log.warn('schema_patches_skipped_in_prod');
    return;
  }
  try {
    // در dev، cwd ریشهٔ پروژه است (src/db/patches.sql). در باندل Next ممکن است
    // __dirname به .next/server اشاره کند و فایل آن‌جا نباشد — چند مسیر امتحان می‌شود.
    const candidates = [
      path.join(process.cwd(), 'src', 'db', 'patches.sql'),
      path.join(__dirname, 'patches.sql'),
      path.join(process.cwd(), 'patches.sql'),
    ];
    let patchSql: string | null = null;
    for (const p of candidates) {
      try {
        patchSql = fs.readFileSync(p, 'utf8');
        break;
      } catch { /* مسیر بعدی */ }
    }
    if (patchSql == null) throw new Error('patches.sql در هیچ مسیری پیدا نشد');
    await pool.query(patchSql);
  } catch (err: any) {
    log.error('schema_patches_failed', { error: String(err?.message ?? err) });
  }
}

// ═══ RLS (سند §۲۱۷۰) ═══
// استخر جدا با نقشِ فقط-خواندنیِ afagh_app (NOSUPERUSER → تابعیت کامل از RLS).
// خواندن‌های دانشکیت از این مسیر می‌رود: با set_config محلیِ تراکنش، حتی با
// بایپس کد اپ، دیتای دانشجوی دیگر قابل خواندن نیست.
export const appPool = globalForDb.appPool ?? new Pool({
  connectionString: requireEnvInProd('DATABASE_URL_APP', 'postgres://afagh_app:afagh_app@127.0.0.1:5432/afagh_db'),
  max: RLS_POOL_MAX,
});
if (process.env.NODE_ENV !== 'production') globalForDb.appPool = appPool;

observePoolErrors(appPool);
export const appDb = drizzle(appPool, { schema });

type RlsTx = Parameters<Parameters<typeof appDb.transaction>[0]>[0];

/**
 * اجرای کوئری‌های دانشجو/استاد در بستر RLSِ همان کاربر — set_config فقط در همین تراکنش زنده است.
 *
 * 🔴 سیاست FAIL-CLOSED (بررسی مهندسی — P0-1):
 * اگر زیرساخت RLS (نقش afagh_app، grantها یا پچ‌های RLS) از دست برود، هرگز به
 * اتصال مالک (BYPASSRLS) برگردانده نمی‌شود — چون در آن صورت عملاً کل عایق
 * امنیتی سطری دور زده می‌شود. رفتار:
 *   • production: خطای امنیتی کنترل‌شده + لاگ — **بدون هیچ escape hatch** (بازبینی بند ۶)
 *   • توسعه: fallback مجاز با هشدار بلند (برای دباگ بدون afagh_app محلی)
 */
export async function withUserRls<T>(userId: number, fn: (tx: RlsTx) => Promise<T>): Promise<T> {
  try {
    return await appDb.transaction(async tx => {
      await tx.execute(sql`select set_config('app.user_id', ${String(userId)}, true)`);
      return fn(tx);
    });
  } catch (err: any) {
    const msg = String(err?.message ?? '');
    const rlsInfraProblem =
      err?.code === '28P01' || // password/authentication
      err?.code === '42501' || // permission denied
      err?.code === '42P01' || // undefined table
      err?.code === '3D000' || // database does not exist
      err?.code === '28000' || // invalid authorization
      err?.code === '25006' || // read-only transaction (نقش فقط-خواندنی)
      msg.includes('afagh_app') ||
      msg.includes('permission denied') ||
      msg.includes('does not exist') ||
      msg.includes('connection');
    if (!rlsInfraProblem) throw err;

    const isProd = process.env.NODE_ENV === 'production';
    if (isProd) {
      // 🔴 production: NEVER fallback (بازبینی — بند ۶). هیچ ENV عمومی‌ای نمی‌تواند
      // مسیر privileged را باز کند؛ در صورت نیاز دسترسی اضطراری، بازیابی از پشتیبان/
      // کنسول مستقیم DBA انجام می‌شود، نه از طریق اپ.
      log.error('rls_infra_lost', { code: err?.code ?? '?', error: msg });
      throw new Error('خطای امنیتی زیرساخت (RLS). با مدیر سامانه تماس بگیرید.');
    }
    // فقط توسعه (برای دباگ بدون afagh_app محلی): fallback با لاگ هشدار
    log.warn('rls_dev_fallback_enabled');
    return (db as any).transaction(async (tx: any) => {
      await tx.execute(sql`select set_config('app.user_id', ${String(userId)}, true)`);
      return fn(tx);
    });
  }
}
