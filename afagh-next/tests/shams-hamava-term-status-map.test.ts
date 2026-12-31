/**
 * گارد نگاشت وضعیت نیمسال شمس (هم‌آوا).
 *
 * رگرسیون واقعی: کدهای وضعیت نیمسال هم‌آوا با سما فرق دارند (مثلاً کد ۵ در
 * هم‌آوا «مرخصی» است نه «تعلیق بدون احتساب سنوات») و ایمپورت شمس عنوان‌ها را
 * خالی گذاشته بود؛ در نتیجه کارنامه به‌جای وضعیت، «؟/—» نشان می‌داد.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HAMAVA_TERM_STATUS_TITLES,
  hamavaTermStatusTitle,
} from '../scripts/lib/hamava-term-status-map.mjs';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

console.log('\n— نگاشت هم‌آوا —');
ok(HAMAVA_TERM_STATUS_TITLES['1'] === 'در حال تحصیل', 'کد ۱ = در حال تحصیل');
ok(HAMAVA_TERM_STATUS_TITLES['2'] === 'معلق', 'کد ۲ = معلق');
ok(HAMAVA_TERM_STATUS_TITLES['4'] === 'حذف ترم', 'کد ۴ = حذف ترم');
ok(HAMAVA_TERM_STATUS_TITLES['5'] === 'مرخصی', 'کد ۵ = مرخصی (نه تعلیق سما)');
ok(HAMAVA_TERM_STATUS_TITLES['7'] === 'عدم مراجعه', 'کد ۷ = عدم مراجعه');
ok(HAMAVA_TERM_STATUS_TITLES['9'] === 'میهمان از', 'کد ۹ = میهمان از');
ok(HAMAVA_TERM_STATUS_TITLES['10'] === 'معرفی به استاد', 'کد ۱۰ = معرفی به استاد');
ok(hamavaTermStatusTitle('5') === 'مرخصی', 'تابع کمکی کد رشته‌ای را نگاشت می‌کند');
ok(hamavaTermStatusTitle('') === null && hamavaTermStatusTitle('99') === null, 'کد خالی/ناشناخته ⇒ null');

console.log('\n— ایمپورت شمس —');
const imp = read('scripts/import-sama-afagh.mjs');
ok(/hamava-term-status-map\.mjs/.test(imp), 'ایمپورت از نگاشت مشترک هم‌آوا استفاده می‌کند');
ok(/SOURCE === 'SHAMS'[\s\S]{0,160}hamavaTermStatusTitle/.test(imp), 'برای SHAMS ابتدا نگاشت هم‌آوا اعمال می‌شود');
ok(/st:\s*statusTitle/.test(imp), 'عنوان نگاشت‌شده در statusTitle ذخیره می‌شود');

console.log('\n— اسکریپت تکمیل داده —');
const backfill = read('scripts/backfill-shams-hamava-term-statuses.mjs');
ok(/HAMAVA_TERM_STATUS_TITLES/.test(backfill), 'از همان نگاشت مشترک استفاده می‌کند');
ok(/code = 'SHAMS'/.test(backfill), 'دامنه را با کد دانشگاه SHAMS مشخص می‌کند');
ok(/UPDATE student_term_states[\s\S]*"statusTitle"[\s\S]*"statusTitle", ''\)\) = ''/.test(backfill), 'فقط عنوان‌های خالی را پر می‌کند');
ok(/args\.dry === 'true'/.test(backfill), 'حالت --dry دارد');
ok(/ROLLBACK/.test(backfill) && /COMMIT/.test(backfill), 'حالت آزمایشی و واقعی تراکنشی است');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
