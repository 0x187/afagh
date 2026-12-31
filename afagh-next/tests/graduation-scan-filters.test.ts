/**
 * ════════════════════════════════════════════════════════════════════════
 *  پویش فارغ‌التحصیلی با فیلتر + زمان‌بندی شبانه
 *
 *  چرا: پیش از این پویش فقط یک دکمهٔ «همه» داشت و روی کل دانشگاه (≈۵۲۲۴ دانشجو،
 *  حدود ۸ دقیقه) در هر ساعت از شبانه‌روز اجرا می‌شد و حلقهٔ scheduler را قفل می‌کرد.
 *  اکنون: ۱) اجرای دستی با فیلتر وضعیت/رشته/شناسهٔ دانشجو از صفحهٔ ادمین،
 *         ۲) اجرای خودکار فقط در پنجرهٔ شبانه (GRAD_SCAN_DAILY_AT، پیش‌فرض ۰۲:۳۰ تهران)
 *            با فیلتر پیش‌فرض تنظیمات؛ scheduler فقط probe سبک می‌زند.
 *
 *  اجرا: npx tsx tests/graduation-scan-filters.test.ts   (بدون DB)
 * ════════════════════════════════════════════════════════════════════════ */
import { readFileSync } from 'node:fs';
import {
  GRAD_SCAN_WINDOW_MIN, gradScanSlotDate, isInScanWindow, normalizeHHMM, normalizeScanStatusFilter,
  parseHHMM, tehranDateString, tehranMinutesOfDay,
} from '../src/lib/graduation-scan-schedule.ts';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');

console.log('\n        ۱) parseHHMM / normalizeHHMM');
{
  ok('«02:30» → ۱۵۰ دقیقه', parseHHMM('02:30') === 150);
  ok('«2:05» → ۱۲۵ دقیقه', parseHHMM('2:05') === 125);
  ok('فاصله‌های اطراف تحمل می‌شود', parseHHMM('  02:30  ') === 150);
  ok('«۲۴:۰۰» نامعتبر است', parseHHMM('24:00') === null);
  ok('«02:60» نامعتبر است', parseHHMM('02:60') === null);
  ok('رشتهٔ خالی/حروف نامعتبر است', parseHHMM('') === null && parseHHMM('abc') === null && parseHHMM('02:5') === null);
  ok('normalizeHHMM ساعت را صفرپر می‌کند', normalizeHHMM('2:05') === '02:05' && normalizeHHMM('23:59') === '23:59');
  ok('normalizeHHMM برای نامعتبر null می‌دهد', normalizeHHMM('25:00') === null);
}

console.log('\n        ۲) پنجرهٔ شبانه (isInScanWindow)');
{
  ok('پنجره ۳۵ دقیقه و بزرگ‌تر از فاصلهٔ probe (۱۵) است', GRAD_SCAN_WINDOW_MIN === 35 && GRAD_SCAN_WINDOW_MIN > 15);
  ok('دقیقاً ساعت تنظیم‌شده داخل پنجره است', isInScanWindow(150, 150) === true);
  ok('آخر پنجره (۰۳:۰۴ برای ۰۲:۳۰) داخل است', isInScanWindow(184, 150) === true);
  ok('مرز پنجره (۰۳:۰۵) بیرون است', isInScanWindow(185, 150) === false);
  ok('یک دقیقه پیش از ساعت، بیرون است', isInScanWindow(149, 150) === false);
  ok('دور میانهٔ شب: ۰۰:۱۰ برای ساعت ۲۳:۵۰ داخل است', isInScanWindow(10, 1430) === true);
  ok('دور میانهٔ شب: ۰۰:۳۰ برای ساعت ۲۳:۵۰ بیرون است', isInScanWindow(30, 1430) === false);
  ok('ظهرِ روزِ بعد برای ساعت شبانه بیرون است', isInScanWindow(720, 150) === false);
}

console.log('\n        ۳) ساعت تهران و نرمال‌سازی فیلتر وضعیت');
{
  // تهران UTC+3:30 (بدون ساعت تابستانی): 23:00Z نخستین روز = 02:30 روز بعد
  ok('tehranMinutesOfDay روی نمونهٔ معلوم درست است', tehranMinutesOfDay(new Date('2026-12-26T23:00:00Z')) === 150);
  ok('tehranMinutesOfDay در نیمه‌شب UTC برابر ۰۳:۳۰ است', tehranMinutesOfDay(new Date('2026-01-15T00:00:00Z')) === 210);
  ok('«active» → ACTIVE', normalizeScanStatusFilter('active') === 'ACTIVE');
  ok('« PENDING_GRADUATION » تحمل می‌شود', normalizeScanStatusFilter(' PENDING_GRADUATION ') === 'PENDING_GRADUATION');
  ok('مقدار ناشناخته → ALL (رفتار پیشین)', normalizeScanStatusFilter('xyz') === 'ALL' && normalizeScanStatusFilter(undefined) === 'ALL' && normalizeScanStatusFilter('ALL') === 'ALL');
  ok('tehranDateString روی نمونهٔ معلوم درست است', tehranDateString(new Date('2026-12-26T23:00:00Z')) === '2026-12-27');
  ok('تاریخ شبِ اجرا پیش از نیمه‌شب = امروزِ تهران', gradScanSlotDate(150, 150, new Date('2026-12-26T23:00:00Z')) === '2026-12-27');
  ok('تاریخ شبِ اجرا پس از نیمه‌شب (ساعت ۲۳:۵۰) = روز قبل', gradScanSlotDate(1430, 10, new Date('2026-12-26T20:40:00Z')) === '2026-12-26');
}

console.log('\n        ۴) قرارداد تنظیمات (SETTING_DEFS)');
{
  const settings = read('src/lib/settings.ts');
  ok('GRAD_SCAN_DAILY_AT با پیش‌فرض 02:30 ثبت شده است',
    /key:\s*'GRAD_SCAN_DAILY_AT'[^}]*default:\s*'02:30'/.test(settings));
  ok('GRAD_SCAN_FILTER_STATUS از نوع select با گزینه‌های ACTIVE/PENDING_GRADUATION است',
    /key:\s*'GRAD_SCAN_FILTER_STATUS'[\s\S]*?type:\s*'select'[\s\S]*?value:\s*'ACTIVE'/ .test(settings)
    && /value:\s*'PENDING_GRADUATION'/.test(settings));
  ok('GRAD_SCAN_FILTER_MAJOR_ID از نوع number با پیش‌فرض ۰ ثبت شده است',
    /key:\s*'GRAD_SCAN_FILTER_MAJOR_ID'[^}]*type:\s*'number'[^}]*default:\s*'0'/.test(settings));
}

console.log('\n        ۵) مسیر کرون: دروازهٔ شبانه + فیلتر تنظیمات');
{
  const route = read('src/app/api/cron/graduation-scan/route.ts');
  ok('route از هستهٔ خالص زمان‌بندی استفاده می‌کند', /graduation-scan-schedule/.test(route) && /isInScanWindow/.test(route) && /tehranMinutesOfDay/.test(route));
  ok('بیرون پنجره پاسخ skipped برمی‌گردد (نه اجرای پویش)', /skipped:\s*true/.test(route) && /outside_window/.test(route));
  ok('دورزدن با ?force=1 فقط از پارامتر می‌آید', /searchParams\.get\('force'\) === '1'/.test(route));
  ok('فیلترها از تنظیمات خوانده می‌شوند', /getSetting\('GRAD_SCAN_FILTER_STATUS'\)/.test(route) && /getNumber\('GRAD_SCAN_FILTER_MAJOR_ID'/.test(route));
  ok('GET وضعیت، ساعت و فیلتر مؤثر را نشان می‌دهد (بدون اجرا)', /filters/.test(route) && /scheduledAt/.test(route));
  ok('مقادیر پیکربندی‌شده در پاسخ POST و ممیزی ثبت می‌شوند', /filters/.test(route) && /auditCron\(auth\.actorUserId, \{[^}]*filters/.test(route));
  ok('اجرای تکراری در یک شب مهار می‌شود (already_ran_tonight + ثبت تاریخ شب)', /already_ran_tonight/.test(route) && /saveSettings\(\{ GRAD_SCAN_LAST_RUN_DATE: gate\.slotDate \}\)/.test(route));
  ok('پاسخ skipped هم فیلتر مؤثر را برمی‌گرداند (مشاهده‌پذیری probeها)', /skipped: true, reason: gate\.reason, scheduledAt: gate\.at, filters/.test(route));
}

console.log('\n        ۶) موتور پویش: فیلتر وضعیت و رشته');
{
  const engine = read('src/lib/graduation-engine.ts');
  ok('وضعیت از طریق normalizeScanStatusFilter اعمال می‌شود', /normalizeScanStatusFilter\(opts\.status\)/.test(engine));
  ok('فیلتر رشته روی students.majorId اعمال می‌شود', /eq\(students\.majorId, opts\.majorId\)/.test(engine));
  ok('موتور از هستهٔ خالص import می‌کند (نه تعریف موازی)', /from '@\/lib\/graduation-scan-schedule'/.test(engine));
}

console.log('\n        ۷) اکشن‌های ادمین: گارد نقش + ممیزی');
{
  const actions = read('src/app/admin/graduation/actions.ts');
  ok('scanAction فیلتر می‌پذیرد و رشته را در دامنهٔ دانشگاه بررسی می‌کند', /assertMajorInScope/.test(actions) && /runGraduationScan\(\{ force:/.test(actions));
  ok('ذخیرهٔ زمان‌بندی با گارد نقش انجام می‌شود', /saveGradScanScheduleAction/.test(actions) && /await guard\(\)/.test(actions));
  ok('ذخیره با ممیزی در یک تراکنش (saveSettingsWithAudit) است', /saveSettingsWithAudit\(\{[\s\S]*?GRAD_SCAN_DAILY_AT/.test(actions));
  ok('ساعت نامعتبر ذخیره نمی‌شود (اعتبارسنجی قبل از نوشتن)', /normalizeHHMM\(input\.dailyAt/.test(actions));
  ok('scanStudentAction به دانشگاه فعال محدود است (fail-closed) و سقف ۵۰۰ دارد', /eq\(students\.universityId, uni!\.id\)/.test(actions) && /\.slice\(0, 500\)/.test(actions));
}

console.log('\n        ۸) صفحهٔ ادمین: پنل فیلتر/زمان‌بندی و رشته‌ها');
{
  const client = read('src/app/admin/graduation/GraduationClient.tsx');
  const page = read('src/app/admin/graduation/page.tsx');
  ok('پنل پویش (grad-scan-panel) در صفحه هست', /grad-scan-panel/.test(client) && /زمان‌بندی شبانه/.test(client));
  ok('دکمهٔ سربرگ به پنل اسکرول می‌کند (نه اجرای بی‌فیلتر)', /scrollIntoView/.test(client));
  ok('اجرای دستی از scanAction با فیلتر و scanStudentAction با شناسه تغذیه می‌شود', /scanStudentAction\(idsText\)/.test(client) && /scanAction\(\{ force: scanForce/.test(client));
  ok('صفحه رشته‌ها و تنظیمات فعلی را به کلاینت می‌دهد', /initialMajors/.test(page) && /initialScanSettings/.test(page) && /initialMajors=\{/.test(page));
  ok('فهرست رشته‌ها از جدول majors با برچسب مقطع ساخته می‌شود', /degree_level_configs\.title/.test(page) && /eq\(majors\.isActive, 1\)/.test(page));
}

console.log('\n        ۹) زمان‌بند و کامپوز: probe سبک، اجرای واقعی شبانه');
{
  const scheduler = read('../deploy/scheduler.sh');
  const compose = read('../docker-compose.yml');
  ok('فاصلهٔ probe پیش‌فرض ۱۵ دقیقه است (نه ۱۴۴۰)', /GRAD_SCAN_INTERVAL_MIN:-15/.test(scheduler) && /GRAD_SCAN_INTERVAL_MIN: \$\{GRAD_SCAN_INTERVAL_MIN:-15\}/.test(compose));
  ok('مهلت اجرای پویش ۹۰۰ ثانیه است (پویش واقعی + حاشیهٔ رشد)', /call grad "\/api\/cron\/graduation-scan" "\$GRAD_SCAN_SECRET" next_grad "\$GRAD_MIN" 900/.test(scheduler));
  ok('توضیح پنجرهٔ شبانه در سربرگ scheduler هست', /GRAD_SCAN_DAILY_AT/.test(scheduler));
  ok('فاصلهٔ probe بزرگ‌تر از ۳۰ دقیقه در scheduler مهار می‌شود (جا ننداختن پنجره)', /GRAD_MIN" -gt 30/.test(scheduler));
}

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
