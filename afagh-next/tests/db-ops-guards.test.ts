/**
 * گیت‌های ایمنی فاز ۰ و ۱ پایگاه‌داده — تست ایستا (بدون DB).
 *
 * چرا؟ مهاجرت‌های پرریسک روی جدول‌های بزرگ باید همیشه:
 *  - قفل advisory داشته باشند تا دو migrator هم‌زمان اجرا نشوند؛
 *  - lock_timeout/statement_timeout داشته باشند؛
 *  - ایندکس INVALID را پیش از اجرا تشخیص دهند؛
 *  - ابزار سنجش فقط‌خواندنی برای invalid/unused/bloat/replication داشته باشند.
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const root = path.join(import.meta.dirname, '..');
const migratorPath = path.join(root, 'scripts', 'migrate-db.mjs');
const inventoryPath = path.join(root, 'scripts', 'db-inventory.mjs');
const indexReviewPath = path.join(root, 'scripts', 'db-index-review.mjs');
const pkgPath = path.join(root, 'package.json');

ok('اسکریپت migrator موجود است', existsSync(migratorPath));
ok('اسکریپت inventory موجود است', existsSync(inventoryPath));
ok('اسکریپت index-review موجود است', existsSync(indexReviewPath));

const migrator = existsSync(migratorPath) ? readFileSync(migratorPath, 'utf8') : '';
const inventory = existsSync(inventoryPath) ? readFileSync(inventoryPath, 'utf8') : '';
const indexReview = existsSync(indexReviewPath) ? readFileSync(indexReviewPath, 'utf8') : '';
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };

console.log('\n— فاز ۱: سخت‌سازی migrator —');
ok('advisory lock برای جلوگیری از اجرای هم‌زمان', /pg_try_advisory_lock/.test(migrator));
ok('آزادسازی advisory lock در پایان', /pg_advisory_unlock/.test(migrator));
ok('lock_timeout قابل تنظیم با ENV', /AFAGH_MIGRATE_LOCK_TIMEOUT_MS/.test(migrator) && /SET lock_timeout/.test(migrator));
ok('statement_timeout قابل تنظیم با ENV', /AFAGH_MIGRATE_STATEMENT_TIMEOUT_MS/.test(migrator) && /SET statement_timeout/.test(migrator));
ok('تشخیص ایندکس INVALID پیش از مهاجرت', /NOT i\.indisvalid/.test(migrator));
ok('امکان fail-closed روی ایندکس INVALID', /AFAGH_MIGRATE_FAIL_ON_INVALID_INDEX/.test(migrator));
ok('مسیرهای خروج از قفل آزاد می‌کنند', /releaseAndExit/.test(migrator) && /releaseAndExit\(0\)/.test(migrator) && /releaseAndExit\(5\)/.test(migrator));

console.log('\n— فاز ۰: ابزار سنجش فقط‌خواندنی —');
ok('نشست فقط‌خواندنی فعال می‌شود', /default_transaction_read_only\s*=\s*on/.test(inventory));
ok('شناسایی ایندکس INVALID', /indisvalid/.test(inventory));
ok('شناسایی ایندکس بی‌استفاده', /pg_stat_user_indexes/.test(inventory) && /idx_scan\s*=\s*0/.test(inventory));
ok('تخمین bloat ایندکس', /est_bloat_pct/.test(inventory));
ok('بررسی replication lag', /pg_stat_replication/.test(inventory) && /replay_lag/.test(inventory));
ok('اسکریپت npm برای inventory', pkg.scripts?.['db:inventory'] === 'node scripts/db-inventory.mjs');
ok('بررسی تفصیلی ایندکس‌ها فقط‌خواندنی است', /default_transaction_read_only\s*=\s*on/.test(indexReview));
ok('بررسی تفصیلی ایندکس‌ها تکراری‌ها را می‌یابد', /indexrelid\s*<\s*ib\.indexrelid/.test(indexReview));
ok('اسکریپت npm برای index-review', pkg.scripts?.['db:index-review'] === 'node scripts/db-index-review.mjs');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
