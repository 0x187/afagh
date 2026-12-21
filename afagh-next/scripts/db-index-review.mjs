#!/usr/bin/env node
/**
 * بررسی فقط‌خواندنی ایندکس‌ها — لایهٔ دوم فاز ۰.
 *
 * خروجی Markdown:
 *  - کاندیدهای بی‌استفاده با تعریف کامل، حجم، constraint و آمارهٔ جدول
 *  - ایندکس‌های دقیقاً تکراری
 *  - ایندکس‌های متورم بزرگ (تخمین غربالگری)
 *  - هشدار دربارهٔ تازگی reset آماره‌ها
 *
 * اجرا: DATABASE_URL=... node scripts/db-index-review.mjs [--out=path]
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const URL = process.env.DATABASE_URL;
if (!URL) { console.error('❌ DATABASE_URL الزامی است.'); process.exit(2); }
const outArg = process.argv.find((a) => a.startsWith('--out='));
const outPath = outArg ? outArg.slice('--out='.length) : null;

const c = new pg.Client({ connectionString: URL });
await c.connect();
await c.query('SET default_transaction_read_only = on');
await c.query('SET statement_timeout = 30000');

const stats = await c.query(`
  SELECT stats_reset, now() AS now
  FROM pg_stat_database
  WHERE datname = current_database()
`);

const unused = await c.query(`
  SELECT ns.nspname AS schema_name,
         tbl.relname AS table_name,
         idx.relname AS index_name,
         pg_size_pretty(pg_relation_size(idx.oid)) AS index_size,
         pg_relation_size(idx.oid)::bigint AS index_bytes,
         stat.idx_scan,
         stat.idx_tup_read,
         stat.idx_tup_fetch,
         pg_get_indexdef(idx.oid) AS index_def,
         COALESCE(con.conname, '') AS constraint_name,
         COALESCE(con.contype, '') AS constraint_type,
         pg_size_pretty(pg_total_relation_size(tbl.oid)) AS table_size,
         GREATEST(tbl.reltuples, 0)::bigint AS est_rows,
         COALESCE(tstat.seq_scan, 0)::bigint AS table_seq_scan,
         COALESCE(tstat.idx_scan, 0)::bigint AS table_idx_scan
  FROM pg_index i
  JOIN pg_class idx ON idx.oid = i.indexrelid
  JOIN pg_class tbl ON tbl.oid = i.indrelid
  JOIN pg_namespace ns ON ns.oid = idx.relnamespace
  JOIN pg_stat_user_indexes stat ON stat.indexrelid = i.indexrelid
  LEFT JOIN pg_constraint con ON con.conindid = i.indexrelid
  LEFT JOIN pg_stat_user_tables tstat ON tstat.relid = tbl.oid
  WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
    AND NOT i.indisprimary
    AND NOT i.indisunique
    AND NOT i.indisexclusion
    AND stat.idx_scan = 0
  ORDER BY pg_relation_size(idx.oid) DESC
  LIMIT 100
`);

const duplicates = await c.query(`
  SELECT tbl.relname AS table_name,
         a.relname AS index_a,
         pg_size_pretty(pg_relation_size(a.oid)) AS size_a,
         b.relname AS index_b,
         pg_size_pretty(pg_relation_size(b.oid)) AS size_b
  FROM pg_index ia
  JOIN pg_index ib
    ON ia.indrelid = ib.indrelid
   AND ia.indexrelid < ib.indexrelid
   AND ia.indkey::text = ib.indkey::text
   AND ia.indclass::text = ib.indclass::text
   AND ia.indoption::text = ib.indoption::text
   AND COALESCE(ia.indpred::text, '') = COALESCE(ib.indpred::text, '')
   AND COALESCE(ia.indexprs::text, '') = COALESCE(ib.indexprs::text, '')
  JOIN pg_class a ON a.oid = ia.indexrelid
  JOIN pg_class b ON b.oid = ib.indexrelid
  JOIN pg_class tbl ON tbl.oid = ia.indrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
  ORDER BY pg_relation_size(a.oid) + pg_relation_size(b.oid) DESC
  LIMIT 50
`);

const bloat = await c.query(`
  WITH idx AS (
    SELECT ns.nspname AS schema_name,
           tbl.relname AS table_name,
           idx.relname AS index_name,
           pg_relation_size(idx.oid)::numeric AS index_bytes,
           GREATEST(tbl.reltuples, 0)::numeric AS est_rows
    FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = idx.relnamespace
    WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND idx.relam = (SELECT oid FROM pg_am WHERE amname = 'btree')
      AND pg_relation_size(idx.oid) >= 10 * 1024 * 1024
  )
  SELECT schema_name, table_name, index_name,
         pg_size_pretty(index_bytes::bigint) AS index_size,
         ROUND(GREATEST(index_bytes - est_rows * 64, 0) / NULLIF(index_bytes, 0) * 100, 1) AS est_bloat_pct
  FROM idx
  WHERE ROUND(GREATEST(index_bytes - est_rows * 64, 0) / NULLIF(index_bytes, 0) * 100, 1) >= 25
  ORDER BY index_bytes DESC
  LIMIT 30
`);

const fmt = (v) => String(v ?? '—').replace(/\|/g, '\\|');
const table = (headers, rows, mapper) => {
  if (!rows.length) return '_موردی یافت نشد._';
  const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`];
  for (const r of rows) lines.push(`| ${mapper(r).map(fmt).join(' | ')} |`);
  return lines.join('\n');
};

const resetAt = stats.rows[0]?.stats_reset ? new Date(stats.rows[0].stats_reset) : null;
const resetAgeDays = resetAt ? Math.floor((Date.now() - resetAt.getTime()) / 86400000) : null;

const md = [];
md.push('# بررسی تفصیلی ایندکس‌ها — ۲۱ دسامبر ۲۰۲۶');
md.push('');
md.push('> فقط‌خواندنی؛ هیچ ایندکس یا داده‌ای تغییر نکرد.');
md.push('');
md.push('## خلاصه');
md.push('');
md.push(`- کاندیدهای بی‌استفاده (سقف ۱۰۰): **${unused.rows.length}**`);
md.push(`- جفت‌های ایندکس دقیقاً تکراری: **${duplicates.rows.length}**`);
md.push(`- ایندکس‌های بزرگ با bloat تخمینی ≥ ۲۵٪: **${bloat.rows.length}**`);
md.push(`- آخرین reset آماره‌ها: **${resetAt ? resetAt.toISOString() : 'نامشخص'}**${resetAgeDays != null ? ` (حدود ${resetAgeDays} روز پیش)` : ''}`);
md.push('');
md.push('> اگر reset آماره‌ها اخیر باشد، `idx_scan=0` فقط نشان‌دهندهٔ دورهٔ کوتاه مشاهده است و برای حذف کافی نیست.');
md.push('');
md.push('## ۱) کاندیدهای بی‌استفاده — با تعریف و وابستگی');
md.push('');
md.push(table(
  ['schema', 'table', 'index', 'size', 'idx_scan', 'constraint', 'table_size', 'est_rows', 'table_seq_scan', 'table_idx_scan', 'definition'],
  unused.rows,
  (r) => [r.schema_name, r.table_name, r.index_name, r.index_size, r.idx_scan, r.constraint_name || '—', r.table_size, r.est_rows, r.table_seq_scan, r.table_idx_scan, r.index_def],
));
md.push('');
md.push('## ۲) ایندکس‌های دقیقاً تکراری');
md.push('');
md.push(table(
  ['table', 'index_a', 'size_a', 'index_b', 'size_b'],
  duplicates.rows,
  (r) => [r.table_name, r.index_a, r.size_a, r.index_b, r.size_b],
));
md.push('');
md.push('## ۳) bloat تخمینی ایندکس‌های بزرگ');
md.push('');
md.push(table(
  ['schema', 'table', 'index', 'size', 'est_bloat_pct'],
  bloat.rows,
  (r) => [r.schema_name, r.table_name, r.index_name, r.index_size, r.est_bloat_pct],
));
md.push('');
md.push('## ۴) راهنمای تصمیم');
md.push('');
md.push('- **نگه‌دار:** ایندکس‌های متصل به constraint، کلید یکتا/اصلی، یا ایندکس‌هایی که در دورهٔ مشاهدهٔ کافی اسکن شده‌اند.');
md.push('- **حذف پس از تأیید:** فقط ایندکس‌های غیرقید‌دار، غیرتکراری و با `idx_scan=0` در بازهٔ مشاهدهٔ کافی، پس از بررسی Replica/گزارش‌ها و با `DROP INDEX CONCURRENTLY`.');
md.push('- **نیازمند مشاهده:** ایندکس‌های بزرگ با `idx_scan=0` وقتی reset آماره اخیر است، یا جدول‌هایی که گزارش‌های دوره‌ای دارند.');
md.push('- **بازسازی:** فقط در صورت bloat تأییدشده و با `REINDEX INDEX CONCURRENTLY` و کنترل فضای دیسک/Replication.');
md.push('');
md.push('---');
md.push('> این گزارش مبنای تصمیم است، نه مجوز حذف. حذف هر ایندکس باید جداگانه تأیید شود.');

const text = md.join('\n') + '\n';
if (outPath) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, text, 'utf8');
  console.error(`✅ گزارش در ${outPath} نوشته شد.`);
} else {
  process.stdout.write(text);
}
await c.end();
