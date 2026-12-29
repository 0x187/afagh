#!/usr/bin/env node
/**
 * پرکردن عنوان وضعیت نیمسال دانشجویان شمس از روی کدهای هم‌آوا.
 *
 * داده‌های شمس از هم‌آوا منتقل شده و کدهای `StudentTermStatusId` هم‌آوا با سما
 * متفاوت‌اند؛ در ایمپورت اولیه فقط `statusCode` ثبت شده و `statusTitle` خالی مانده
 * است. این اسکریپت فقط ردیف‌های شمس با عنوان خالی را با نگاشت تأییدشدهٔ هم‌آوا
 * پر می‌کند و مقادیر موجود را بازنویسی نمی‌کند (idempotent).
 *
 * اجرا:
 *   node scripts/backfill-shams-hamava-term-statuses.mjs --dry
 *   node scripts/backfill-shams-hamava-term-statuses.mjs
 *   node scripts/backfill-shams-hamava-term-statuses.mjs --db postgres://...
 */
import pg from 'pg';
import { HAMAVA_TERM_STATUS_TITLES } from './lib/hamava-term-status-map.mjs';

const { Pool } = pg;

const raw = process.argv.slice(2);
const args = {};
for (let i = 0; i < raw.length; i++) {
  if (raw[i].startsWith('--')) {
    const key = raw[i].slice(2);
    args[key] = (raw[i + 1] && !raw[i + 1].startsWith('--')) ? raw[++i] : 'true';
  }
}

const DRY = args.dry === 'true';
const dbUrl = args.db || process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db';
const pool = new Pool({ connectionString: dbUrl });

async function main() {
  const client = await pool.connect();
  try {
    const uniRes = await client.query(`SELECT id FROM universities WHERE code = 'SHAMS' LIMIT 1`);
    const universityId = Number(uniRes.rows[0]?.id);
    if (!universityId) throw new Error('دانشگاه شمس (SHAMS) یافت نشد.');

    await client.query('BEGIN');
    let updated = 0;
    for (const [code, title] of Object.entries(HAMAVA_TERM_STATUS_TITLES)) {
      const res = await client.query(
        `UPDATE student_term_states
            SET "statusTitle" = $1
          WHERE "universityId" = $2
            AND btrim(COALESCE("statusCode", '')) = $3
            AND btrim(COALESCE("statusTitle", '')) = ''`,
        [title, universityId, code],
      );
      if (res.rowCount) {
        updated += res.rowCount;
        console.log(`  کد ${code} → ${title}: ${res.rowCount} ردیف`);
      }
    }

    const unmapped = await client.query(
      `SELECT btrim(COALESCE("statusCode", '')) AS code, count(*)::int AS n
         FROM student_term_states
        WHERE "universityId" = $1
          AND btrim(COALESCE("statusTitle", '')) = ''
          AND NOT (btrim(COALESCE("statusCode", '')) = ANY($2::text[]))
        GROUP BY 1 ORDER BY 1`,
      [universityId, Object.keys(HAMAVA_TERM_STATUS_TITLES)],
    );
    if (unmapped.rows.length) {
      console.warn('⚠ کدهای بدون نگاشت (دست‌نخورده ماندند):',
        unmapped.rows.map(r => `${r.code || 'خالی'}=${r.n}`).join('، '));
    }

    if (DRY) {
      await client.query('ROLLBACK');
      console.log(`پیش‌نمایش: ${updated} ردیف از وضعیت‌های شمس قابل تکمیل است (بدون تغییر در دیتابیس).`);
    } else {
      await client.query('COMMIT');
      console.log(`✅ ${updated} ردیف از وضعیت‌های نیمسال شمس تکمیل شد.`);
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

main()
  .catch((err) => {
    console.error('خطا در تکمیل وضعیت‌های نیمسال شمس:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
