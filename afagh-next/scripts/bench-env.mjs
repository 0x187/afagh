#!/usr/bin/env node
/**
 * جمع‌آوری متادیتای محیط اجرای بنچمارک — پایهٔ «baseline v2».
 *
 * چرا لازم است: مقایسهٔ عددهای بنچمارک تنها وقتی معنا دارد که میزبان، نسخهٔ Node،
 * نسخهٔ PostgreSQL و «شکل دیتاست» یکسان باشند. بدون این متادیتا، مقایسهٔ dev↔runner
 * تقریبی و گمراه‌کننده است.
 *
 * اجرا:
 *   node scripts/bench-env.mjs            # JSON کامل روی stdout
 *   node scripts/bench-env.mjs --no-db    # بدون اتصال به دیتابیس
 *
 * خروجی: فقط JSON روی stdout (هیچ لاگ اضافه‌ای چاپ نمی‌شود تا قابل parse باشد).
 * کد خروجی همیشه 0 است؛ نبود دیتابیس خطا نیست، فقط dataset=null می‌شود.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

// همان seed پیش‌فرض load-test-seed.mjs؛ اگر تغییر کند، اثر انگشت دیتاست هم عوض می‌شود.
const SEED = Number(process.env.BENCH_SEED || 1405);

// جدول‌هایی که load-test-seed.mjs پر می‌کند. شمارش دقیق (نه reltuples) چون
// تخمین planner با ANALYZE جابه‌جا می‌شود و اثر انگشت ناپایدار می‌شود.
const TABLES = [
  'users',
  'students',
  'staff',
  'courses',
  'course_offerings',
  'offering_professors',
  'enrollments',
  'class_sessions',
  'academic_terms',
  'electronic_documents',
];

function gitInfo() {
  const run = (args) => {
    try {
      return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return null;
    }
  };
  return {
    sha: run(['rev-parse', 'HEAD']),
    shortSha: run(['rev-parse', '--short', 'HEAD']),
    branch: run(['rev-parse', '--abbrev-ref', 'HEAD']),
    dirty: run(['status', '--porcelain']) ? true : false,
  };
}

function hostInfo() {
  const cpus = os.cpus();
  return {
    hostname: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    cpuModel: cpus[0]?.model ?? null,
    cpuCount: cpus.length,
    totalMemMB: Math.round(os.totalmem() / 1024 / 1024),
    // فشار بار میزبان در لحظهٔ اجرا؛ برای توضیح پرنویسی اندازه‌گیری مفید است.
    loadAvg1m: typeof os.loadavg === 'function' ? Number(os.loadavg()[0].toFixed(2)) : null,
  };
}

function runtimeInfo() {
  return {
    node: process.version,
    v8: process.versions.v8,
    pid: process.pid,
  };
}

/**
 * هویت دیتابیس + شمارش ردیف‌ها + اثر انگشت دیتاست.
 * نبود اتصال خطا نیست: { error } برمی‌گرداند تا بنچمارک میکرو در CI بدون DB هم کار کند.
 */
async function dbInfo(connectionString) {
  let pg;
  try {
    pg = (await import('pg')).default;
  } catch {
    return { error: 'پکیج pg در دسترس نیست' };
  }

  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });

  try {
    await client.connect();
    const identity = (
      await client.query('SELECT current_database() AS db, inet_server_addr()::text AS addr')
    ).rows[0];
    const version = (await client.query('SHOW server_version')).rows[0]?.server_version ?? null;

    const counts = {};
    for (const table of TABLES) {
      try {
        const { rows } = await client.query(`SELECT count(*)::bigint AS c FROM "${table}"`);
        counts[table] = Number(rows[0].c);
      } catch {
        // جدول در این دیتابیس وجود ندارد — نبودش بخشی از هویت دیتاست است.
        counts[table] = null;
      }
    }

    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ seed: SEED, counts }))
      .digest('hex')
      .slice(0, 16);

    return {
      version,
      database: identity?.db ?? null,
      serverAddr: identity?.addr ?? null,
      counts,
      fingerprint,
      seed: SEED,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  } finally {
    await client.end().catch(() => {});
  }
}

export async function collectEnv({ databaseUrl, withDb = true } = {}) {
  const url = databaseUrl ?? process.env.DATABASE_URL;
  const db = withDb && url ? await dbInfo(url) : null;

  return {
    schemaVersion: 2,
    capturedAt: new Date().toISOString(),
    git: gitInfo(),
    host: hostInfo(),
    runtime: runtimeInfo(),
    db,
    dataset: db && !db.error
      ? { seed: db.seed, fingerprint: db.fingerprint, counts: db.counts }
      : null,
    note:
      'این متادیتا شرط اعتبار مقایسهٔ baseline است: اگر fingerprint دیتاست یا نسخهٔ PostgreSQL عوض شود، ' +
      'تفاوت زمان‌ها ممکن است ناشی از محیط باشد نه کد.',
  };
}

// ── CLI ────────────────────────────────────────────────────────────────────
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const withDb = !process.argv.includes('--no-db');
  collectEnv({ withDb })
    .then((env) => {
      process.stdout.write(JSON.stringify(env, null, 2) + '\n');
    })
    .catch((error) => {
      // حتی خطای غیرمنتظره هم نباید orchestrator را بشکند؛ متادیتای حداقلی می‌دهیم.
      process.stdout.write(
        JSON.stringify(
          {
            schemaVersion: 2,
            capturedAt: new Date().toISOString(),
            git: gitInfo(),
            host: hostInfo(),
            runtime: runtimeInfo(),
            db: null,
            dataset: null,
            error: error instanceof Error ? error.message : String(error),
          },
          null,
          2,
        ) + '\n',
      );
    });
}
