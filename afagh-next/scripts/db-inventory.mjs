#!/usr/bin/env node
/**
 * گزارش فقط‌خواندنیِ وضعیت پایگاه‌داده (فاز ۰ — سنجش پیش از بهینه‌سازی).
 *
 * خروجی: Markdown با اندازهٔ جدول‌های بزرگ، ایندکس‌های INVALID، ایندکس‌های
 * بی‌استفاده، تخمین bloat ایندکس‌های بزرگ و تأخیر Replication.
 *
 * اجرا:
 *   DATABASE_URL=... node scripts/db-inventory.mjs [--out=path]
 *
 * این اسکریپت هیچ نوشتنی انجام نمی‌دهد؛ علاوه بر SELECT-only بودن کوئری‌ها،
 * در سطح نشست default_transaction_read_only=on نیز فعال می‌شود.
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const URL = process.env.DATABASE_URL;
if (!URL) {
  console.error('❌ DATABASE_URL الزامی است.');
  process.exit(2);
}

const outArg = process.argv.find((a) => a.startsWith('--out='));
const outPath = outArg ? outArg.slice('--out='.length) : null;

const c = new pg.Client({ connectionString: URL });
await c.connect();
await c.query('SET default_transaction_read_only = on');
await c.query('SET statement_timeout = 30000');

const safe = async (fn, fallback) => {
  try { return await fn(); } catch (e) { return { error: e?.message || String(e), fallback }; }
};

const info = await c.query(`
  SELECT current_database() AS db, current_user AS usr, version() AS version, now() AS now
`);
const topTables = await c.query(`
  SELECT n.nspname AS schema_name,
         c.relname AS table_name,
         pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size,
         pg_size_pretty(pg_relation_size(c.oid)) AS table_size,
         pg_size_pretty(pg_indexes_size(c.oid)) AS indexes_size,
         GREATEST(c.reltuples, 0)::bigint AS est_rows,
         COALESCE(s.n_live_tup, 0)::bigint AS live_rows,
         COALESCE(s.seq_scan, 0)::bigint AS seq_scan,
         COALESCE(s.idx_scan, 0)::bigint AS idx_scan
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
  WHERE c.relkind = 'r'
    AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
  ORDER BY pg_total_relation_size(c.oid) DESC
  LIMIT 30
`);

const invalidIndexes = await c.query(`
  SELECT ns.nspname AS schema_name,
         tbl.relname AS table_name,
         idx.relname AS index_name,
         pg_size_pretty(pg_relation_size(idx.oid)) AS index_size,
         pg_get_indexdef(idx.oid) AS index_def
  FROM pg_index i
  JOIN pg_class idx ON idx.oid = i.indexrelid
  JOIN pg_class tbl ON tbl.oid = i.indrelid
  JOIN pg_namespace ns ON ns.oid = idx.relnamespace
  WHERE NOT i.indisvalid
    AND ns.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
  ORDER BY pg_relation_size(idx.oid) DESC
`);

const unusedIndexes = await c.query(`
  SELECT ns.nspname AS schema_name,
         tbl.relname AS table_name,
         idx.relname AS index_name,
         pg_size_pretty(pg_relation_size(idx.oid)) AS index_size,
         pg_relation_size(idx.oid)::bigint AS index_bytes,
         stat.idx_scan
  FROM pg_index i
  JOIN pg_class idx ON idx.oid = i.indexrelid
  JOIN pg_class tbl ON tbl.oid = i.indrelid
  JOIN pg_namespace ns ON ns.oid = idx.relnamespace
  JOIN pg_stat_user_indexes stat ON stat.indexrelid = i.indexrelid
  WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
    AND NOT i.indisprimary
    AND NOT i.indisunique
    AND NOT i.indisexclusion
    AND stat.idx_scan = 0
  ORDER BY pg_relation_size(idx.oid) DESC
  LIMIT 50
`);

// تخمین غربالگری bloat؛ جایگزین pgstattuple نیست.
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
  ),
  scored AS (
    SELECT schema_name, table_name, index_name, index_bytes,
           ROUND(GREATEST(index_bytes - est_rows * 64, 0) / NULLIF(index_bytes, 0) * 100, 1) AS est_bloat_pct
    FROM idx
  )
  SELECT schema_name, table_name, index_name,
         pg_size_pretty(index_bytes::bigint) AS index_size,
         est_bloat_pct
  FROM scored
  WHERE est_bloat_pct >= 25
  ORDER BY index_bytes DESC
  LIMIT 30
`);

const replication = await safe(
  () => c.query(`
    SELECT COUNT(*)::int AS replicas,
           COALESCE(MAX(pg_wal_lsn_diff(pg_current_wal_lsn(), COALESCE(replay_lsn, sent_lsn))), 0)::bigint AS max_lag_bytes,
           COALESCE(ROUND(EXTRACT(EPOCH FROM MAX(replay_lag)))::bigint, 0) AS max_lag_seconds
    FROM pg_stat_replication
  `),
  { rows: [], error: 'عدم دسترسی یا عدم پیکربندی Replication' },
);

const tableRows = (rows) => rows.length
  ? rows.map((r) => `| ${Object.values(r).map((v) => String(v ?? '—').replace(/\|/g, '\\|')).join(' | ')} |`).join('\n')
  : '| — | — | — | — | — | — | — | — | — |';

const md = [];
md.push('# گزارش فاز ۰ — وضعیت پایگاه‌داده آفاق');
md.push('');
md.push(`- **زمان:** ${new Date(info.rows[0].now).toISOString()}`);
md.push(`- **پایگاه‌داده:** ${info.rows[0].db}`);
md.push(`- **کاربر:** ${info.rows[0].usr}`);
md.push(`- **نسخه:** ${String(info.rows[0].version).split(',')[0]}`);
md.push('- **نوع گزارش:** فقط‌خواندنی؛ هیچ نوشتنی در پایگاه‌داده انجام نشد.');
md.push('');
md.push('## ۱) خلاصهٔ اجرایی');
md.push('');
md.push(`- ایندکس‌های INVALID: **${invalidIndexes.rows.length}**`);
md.push(`- ایندکس‌های بی‌استفاده (کاندید بررسی، نه حذف): **${unusedIndexes.rows.length}**`);
md.push(`- ایندکس‌های بزرگ با bloat تخمینی ≥ ۲۵٪: **${bloat.rows.length}**`);
if (replication.error) {
  md.push(`- Replication: **قابل خواندن نبود** — ${replication.error}`);
} else {
  const r = replication.rows[0] ?? {};
  md.push(`- Replication: **${r.replicas ?? 0}** replica، حداکثر lag بایت **${r.max_lag_bytes ?? 0}**، lag ثانیه **${r.max_lag_seconds ?? 0}**`);
}
md.push('');
md.push('## ۲) جدول‌های بزرگ (۳۰ مورد نخست بر اساس حجم کل)');
md.push('');
md.push('| schema | table | total | table | indexes | est_rows | live_rows | seq_scan | idx_scan |');
md.push('|---|---|---|---|---|---|---|---|---|');
md.push(tableRows(topTables.rows));
md.push('');
md.push('## ۳) ایندکس‌های INVALID');
md.push('');
if (invalidIndexes.rows.length) {
  md.push('| schema | table | index | size | definition |');
  md.push('|---|---|---|---|---|');
  md.push(invalidIndexes.rows.map((r) => `| ${[r.schema_name, r.table_name, r.index_name, r.index_size, r.index_def].map((v) => String(v ?? '—').replace(/\|/g, '\\|')).join(' | ')} |`).join('\n'));
  md.push('');
  md.push('> هر ایندکس INVALID باید پیش از استقرار بعدی حذف و بازسازی شود؛ `IF NOT EXISTS` آن را تعمیر نمی‌کند.');
} else {
  md.push('هیچ ایندکس INVALID یافت نشد.');
}
md.push('');
md.push('## ۴) ایندکس‌های بی‌استفاده (کاندید بررسی)');
md.push('');
if (unusedIndexes.rows.length) {
  md.push('| schema | table | index | size | idx_scan |');
  md.push('|---|---|---|---|---|');
  md.push(unusedIndexes.rows.map((r) => `| ${[r.schema_name, r.table_name, r.index_name, r.index_size, r.idx_scan].map((v) => String(v ?? '—').replace(/\|/g, '\\|')).join(' | ')} |`).join('\n'));
  md.push('');
  md.push('> `idx_scan=0` دلیل کافی برای حذف نیست: ریست آماره، Replica، گزارش‌های دوره‌ای و کوئری‌های ad-hoc باید بررسی شوند.');
} else {
  md.push('ایندکس بی‌استفاده‌ای با معیار فعلی یافت نشد.');
}
md.push('');
md.push('## ۵) تخمین bloat ایندکس‌های بزرگ (غربالگری)');
md.push('');
if (bloat.rows.length) {
  md.push('| schema | table | index | size | est_bloat_pct |');
  md.push('|---|---|---|---|---|');
  md.push(bloat.rows.map((r) => `| ${[r.schema_name, r.table_name, r.index_name, r.index_size, r.est_bloat_pct].map((v) => String(v ?? '—').replace(/\|/g, '\\|')).join(' | ')} |`).join('\n'));
  md.push('');
  md.push('> این عدد تخمینی و غربالگری است؛ برای تصمیم نهایی از `pgstattuple` یا بازبینی دستی استفاده شود.');
} else {
  md.push('ایندکس بزرگی با bloat تخمینی ≥ ۲۵٪ یافت نشد.');
}
md.push('');
md.push('## ۶) Replication');
md.push('');
if (replication.error) {
  md.push(`- خطا/عدم دسترسی: ${replication.error}`);
} else {
  const r = replication.rows[0] ?? {};
  md.push(`- replicas: ${r.replicas ?? 0}`);
  md.push(`- max_lag_bytes: ${r.max_lag_bytes ?? 0}`);
  md.push(`- max_lag_seconds: ${r.max_lag_seconds ?? 0}`);
}
md.push('');
md.push('## ۷) آستانه‌های پیشنهادی برای فاز ۱');
md.push('');
md.push('- `lock_timeout` مهاجرت: ۵ ثانیه (قابل تنظیم با ENV).');
md.push('- `statement_timeout` مهاجرت: ۳۰ دقیقه (قابل تنظیم؛ برای backfillهای سنگین جداگانه).');
md.push('- جدول بزرگ: بیش از ۱۰۰ هزار ردیف زنده یا بیش از ۱۰۰ مگابایت حجم کل.');
md.push('- ایندکس بزرگ: بیش از ۱۰ مگابایت؛ bloat تخمینی ≥ ۲۵٪ فقط کاندید بررسی.');
md.push('- Replication lag: آستانهٔ بایت ۶۴ مگابایت و ثانیه ۳۰ ثانیه؛ ۳ تلاش با مکث ۳۰ ثانیه‌ای.');
md.push('');
md.push('---');
md.push('> این گزارش فقط شاهد وضعیت است و جایگزین آزمون staging، تأیید کارفرما یا تصمیم حذف ایندکس نیست.');

const text = md.join('\n') + '\n';
if (outPath) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, text, 'utf8');
  console.error(`✅ گزارش در ${outPath} نوشته شد.`);
} else {
  process.stdout.write(text);
}

await c.end();
