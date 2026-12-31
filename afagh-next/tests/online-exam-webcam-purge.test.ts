/**
 * رگرسیون پاک‌سازی تصاویر وب‌کم:
 * دسته‌ای/حلقه‌ای با سقف بالاتر، هم‌زمانی محدود، و بازهٔ پیش‌فرض ساعتی.
 *     npx tsx tests/online-exam-webcam-purge.test.ts
 */
import { readFileSync } from 'node:fs';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');
const proctor = read('src/lib/online-exam-proctor.ts');
const route = read('src/app/api/cron/exam-webcam-purge/route.ts');
const scheduler = read('../deploy/scheduler.sh');
const compose = read('../docker-compose.yml');

const purgeFn = (() => {
  const start = proctor.indexOf('export async function purgeExpiredWebcamShots');
  return start < 0 ? '' : proctor.slice(start, proctor.indexOf('// ═══════════════════════════ داشبورد زنده', start));
})();

ok('تابع پاک‌سازی وجود دارد', purgeFn.length > 0);
ok('سقف هر اجرا ۲۰۰۰ ردیف است', /WEBCAM_PURGE_MAX_PER_RUN = 2000/.test(proctor));
ok('اندازهٔ دسته ۲۰۰ است', /WEBCAM_PURGE_BATCH_SIZE = 200/.test(proctor));
ok('هم‌زمانی حذف محدود (۸) است', /WEBCAM_PURGE_CONCURRENCY = 8/.test(proctor));

ok('حلقهٔ دسته‌ای تا سقف اجرا می‌شود (نه یک‌بار limit ثابت)',
  /while \(scanned < max\)/.test(purgeFn) && /const want = Math\.min\(batchSize, max - scanned\)/.test(purgeFn));
ok('پیشرفت با scanned/rows.length کنترل و در پایان دستهٔ ناقص متوقف می‌شود',
  /scanned \+= rows\.length/.test(purgeFn) && /if \(rows\.length < want\) break;/.test(purgeFn));
ok('ردیف‌های ناموفق در همان اجرا دوباره انتخاب نمی‌شوند (جلوگیری از حلقهٔ بی‌پایان)',
  /attempted\.length \? notInArray\(online_exam_webcam_shots\.id, attempted\) : undefined/.test(purgeFn)
  && /attempted\.push\(r\.id\)/.test(purgeFn));
ok('حذف از ذخیره‌ساز با هم‌زمانی محدود (chunk + Promise.all) است',
  /i \+= WEBCAM_PURGE_CONCURRENCY/.test(purgeFn) && /Promise\.all\(chunk\.map/.test(purgeFn));
ok('هر ردیف پس از حذف از ذخیره‌ساز deletedAt می‌گیرد (نه حذف ردیف DB)',
  /set\(\{ deletedAt: new Date\(\) \}\)/.test(purgeFn) && !/delete\(online_exam_webcam_shots\)/.test(purgeFn));
ok('خروجی شامل تعداد دسته‌هاست', /scanned, removed, failed, batches/.test(purgeFn));

ok('مسیر cron با سقف پیش‌فرض (بدون ۲۰۰ ثابت) صدا می‌زند',
  /await purgeExpiredWebcamShots\(\)/.test(route) && !/purgeExpiredWebcamShots\(200\)/.test(route));
ok('مستند مسیر، بازهٔ پیش‌فرض ساعتی را می‌گوید', /پیش‌فرض ۶۰ دقیقه/.test(route));
ok('زمان‌بند پیش‌فرض ۶۰ دقیقه دارد (نه ۱۴۴۰)',
  /EXAM_WEBCAM_PURGE_INTERVAL_MIN:-60/.test(scheduler) && !/EXAM_WEBCAM_PURGE_INTERVAL_MIN:-1440/.test(scheduler));
ok('docker-compose هم پیش‌فرض ۶۰ دقیقه دارد',
  /EXAM_WEBCAM_PURGE_INTERVAL_MIN: \$\{EXAM_WEBCAM_PURGE_INTERVAL_MIN:-60\}/.test(compose));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
