/**
 * نگهبانِ پوششِ دفتر مهاجرت — تستِ ایستا (بدون DB).
 *
 * چرا؟ `scripts/migrate-db.mjs` فقط فایل‌هایی را اجرا می‌کند که در
 * `drizzle/meta/_journal.json` ثبت شده باشند. اگر فایل SQL بدون ورودهٔ
 * journal بماند، **هیچ‌جا اجرا نمی‌شود** و اسکیما در production با کد
 * ناهمخوان می‌شود — دقیقاً اتفاقی که برای ستون‌های target* درخواست‌ها افتاد
 * (صفحهٔ کارتابل با خطای «column does not exist» بالا می‌آمد).
 *
 * این تست هر دو جهت شکاف را می‌گیرد:
 *   ۱) فایل SQL بدون ورودهٔ journal (مهاجرتِ اجرا‌نشدنی)
 *   ۲) ورودهٔ journal بدون فایل SQL (مهاجرتِ شکست‌خوردهٔ بارگذاری)
 * به‌علاوهٔ یکپارچگی idx/tag و ترتیب اجرا.
 *
 * اجرا: npm test
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const root = join(import.meta.dirname, '..');
const drizzleDir = join(root, 'drizzle');
const journalPath = join(drizzleDir, 'meta', '_journal.json');

ok('فایل دفتر مهاجرت موجود است', existsSync(journalPath), journalPath);

interface JournalEntry { idx: number; version: string; when: number; tag: string; breakpoints?: boolean }
const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { version: string; entries: JournalEntry[] };
const entries = journal.entries ?? [];

const sqlFiles = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql'))
  .map((f) => f.replace(/\.sql$/, ''))
  .sort();
const tags = entries.map((e) => e.tag);

console.log('\n۱) پوشش دوطرفهٔ journal ↔ فایل‌های SQL');
const orphans = sqlFiles.filter((f) => !tags.includes(f));
ok(
  'هر فایل SQL در journal ثبت شده است',
  orphans.length === 0,
  orphans.length ? `بدون وروده: ${orphans.join(', ')}` : '',
);
const missingFiles = tags.filter((t) => !sqlFiles.includes(t));
ok(
  'هر ورودهٔ journal فایل SQL دارد',
  missingFiles.length === 0,
  missingFiles.length ? `فایل ناموجود: ${missingFiles.join(', ')}` : '',
);

console.log('\n۲) یکپارچگی دفتر');
ok('وروده‌ها خالی نیستند', entries.length > 0, `تعداد=${entries.length}`);
ok('idxها یکتا هستند', new Set(entries.map((e) => e.idx)).size === entries.length);
ok('tagها یکتا هستند', new Set(tags).size === tags.length);
const idxs = entries.map((e) => e.idx);
ok('idxها صعودی‌اند (ترتیب اجرا)', idxs.every((v, i) => i === 0 || v > idxs[i - 1]), idxs.join(' → '));
ok('هر وروده idx صحیح غیرمنفی دارد', entries.every((e) => Number.isInteger(e.idx) && e.idx >= 0));
ok('هر وروده when (زمان) دارد', entries.every((e) => Number.isFinite(e.when) && e.when > 0));
ok('هر وروده tag خالی ندارد', entries.every((e) => typeof e.tag === 'string' && e.tag.trim().length > 0));
ok('نسخهٔ دفتر با drizzle-kit سازگار است', journal.version === '7', `version=${journal.version}`);
ok(
  'نام فایل با tag وروده یکی است',
  entries.every((e) => existsSync(join(drizzleDir, `${e.tag}.sql`))),
);

console.log('\n۳) سلامت فایل‌های ثبت‌شده');
for (const e of entries.slice(-5)) {
  const p = join(drizzleDir, `${e.tag}.sql`);
  const sql = readFileSync(p, 'utf8');
  ok(
    `«${e.tag}» خالی نیست و دستور SQL دارد`,
    sql.trim().length > 0 && /\b(ALTER|CREATE|INSERT|UPDATE|DROP|COMMENT)\b/i.test(sql),
    p,
  );
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
