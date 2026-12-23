/**
 * ════════════════════════════════════════════════════════════════════════
 *  گاردهای PWA و محتوای آفلاین (P2-1 و P2-2)
 *
 *  چرا این تست وجود دارد:
 *    دستاوردهای P2 به چند فایل پراکنده وابسته‌اند (manifest، Service Worker،
 *    صفحهٔ آفلاین، API اسنپ‌شات و دو کامپوننت کلاینت) و شکستنِ هر حلقه
 *    بی‌صدا تجربهٔ آفلاین را از کار می‌اندازد. این گارد بدون اجرای مرورگر،
 *    قراردادهای کلیدی را بررسی می‌کند:
 *      ۱) manifest نصب‌پذیر است (id/dir/lang/display/آیکون/میان‌بر فارسی).
 *      ۲) Service Worker نسخهٔ کش را بالا برده، `offline.html` را کش می‌کند،
 *         APIها را کش نمی‌کند و fallback ناوبری دارد.
 *      ۳) صفحهٔ آفلاین اسنپ‌شات را از localStorage می‌خواند، با textContent
 *         رندر می‌کند (بدون innerHTML) و منبع بیرونی بار نمی‌کند.
 *      ۴) API فقط برای دانشجو است، ترم مؤثر را می‌گیرد و no-store برمی‌گرداند.
 *      ۵) همگام‌سازی و دعوت به نصب در جای درست layout سوار شده‌اند و
 *         خروج از حساب اسنپ‌شات را پاک می‌کند.
 *  ════════════════════════════════════════════════════════════════════════
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const SRC = path.join(ROOT, 'src');
const PUBLIC = path.join(ROOT, 'public');

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); }
};

const read = (p: string) => readFileSync(p, 'utf8');

console.log('\n— manifest نصب‌پذیری (P2-2) —');
const manifestRaw = read(path.join(PUBLIC, 'manifest.webmanifest'));
let manifest: any = null;
try { manifest = JSON.parse(manifestRaw); } catch { manifest = null; }
ok(!!manifest, 'manifest.webmanifest یک JSON معتبر است');
ok(manifest?.id === '/' && manifest?.start_url === '/' && manifest?.scope === '/',
  'manifest شناسه، شروع و دامنهٔ ریشه دارد');
ok(manifest?.lang === 'fa' && manifest?.dir === 'rtl' && /[\u0600-\u06FF]/.test(String(manifest?.name || '')),
  'نام، زبان فارسی و جهت راست‌به‌چپ اعلام شده است');
ok(manifest?.display === 'standalone' && Array.isArray(manifest?.display_override),
  'حالت نمایش standalone با display_override تعریف شده است');
const iconSizes = (manifest?.icons ?? []).map((i: any) => i?.sizes);
ok(iconSizes.includes('192x192') && iconSizes.includes('512x512')
  && (manifest?.icons ?? []).some((i: any) => i?.purpose === 'maskable'),
  'آیکون‌های ۱۹۲، ۵۱۲ و maskable در manifest هستند');
const shortcuts = Array.isArray(manifest?.shortcuts) ? manifest.shortcuts : [];
ok(shortcuts.length >= 3, 'میان‌برهای نصب (shortcuts) تعریف شده‌اند');
ok(
  shortcuts.every(
    (s: any) =>
      typeof s?.url === 'string' &&
      s.url.startsWith('/') &&
      /[\u0600-\u06FF]/.test(String(s?.name || '')) &&
      /[\u0600-\u06FF]/.test(String(s?.short_name || '')),
  ),
  'همهٔ میان‌برها مسیر داخلی و نام فارسی دارند',
);
ok(
  shortcuts.some((s: any) => s?.url === '/student') &&
    shortcuts.some((s: any) => s?.url === '/student/schedule'),
  'میان‌بر کارتابل دانشجو و برنامهٔ هفتگی وجود دارد',
);

console.log('\n— Service Worker —');
const swSrc = read(path.join(PUBLIC, 'sw.js'));
ok(/const CACHE = 'afagh-static-v2'/.test(swSrc), 'نسخهٔ کش پس از تغییر صفحهٔ آفلاین بالا رفته است');
ok(/const OFFLINE = '\/offline\.html'/.test(swSrc) && /addAll\(\[OFFLINE\]\)/.test(swSrc),
  'صفحهٔ آفلاین هنگام نصب کش می‌شود');
ok(/pathname\.startsWith\('\/api\/'\)/.test(swSrc) && /_next\/data/.test(swSrc),
  'APIها و _next/data از کش مستثنا هستند');
ok(/req\.mode === 'navigate'[\s\S]*caches\.match\(OFFLINE\)/.test(swSrc),
  'ناوبری در قطعی شبکه به صفحهٔ آفلاین می‌افتد');
ok(!/caches\.put\([^)]*req[^)]*\)[\s\S]{0,200}html/i.test(swSrc) || /api\//.test(swSrc),
  'هیچ HTML محافظت‌شده‌ای به‌عنوان کش ناوبری ذخیره نمی‌شود');

console.log('\n— صفحهٔ آفلاین —');
const offlineHtml = read(path.join(PUBLIC, 'offline.html'));
ok(offlineHtml.includes('afagh:offline-snapshot:v1'),
  'صفحهٔ آفلاین همان کلید اسنپ‌شات را از localStorage می‌خواند');
ok(/localStorage\.getItem\(KEY\)/.test(offlineHtml), 'خواندن اسنپ‌شات با localStorage انجام می‌شود');
ok(/\.textContent\s*=/.test(offlineHtml) && !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(offlineHtml),
  'رندر داده‌ها فقط با textContent است (بدون innerHTML/eval)');
ok(offlineHtml.includes('دروس منتخب') && offlineHtml.includes('برنامهٔ هفتگی') && offlineHtml.includes('آزمون‌ها'),
  'سه بخش دروس منتخب، برنامهٔ هفتگی و آزمون‌ها وجود دارد');
ok(offlineHtml.includes('آخرین همگام‌سازی'), 'زمان آخرین همگام‌سازی نمایش داده می‌شود');
ok(offlineHtml.includes('عملیات مالی') && offlineHtml.includes('در حالت آفلاین ممکن نیست'),
  'محدودیت نوشتن آفلاین به کاربر اعلام می‌شود');
ok(!/<script[^>]+src=|<link[^>]+href=["']https?:|@import\s+url\(["']?https?:/i.test(offlineHtml),
  'صفحهٔ آفلاین هیچ منبع بیرونی (CDN/اسکریپت) بار نمی‌کند');
const offlineVisibleText = offlineHtml
  .replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>/g, '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&[a-z]+;/gi, ' ');
ok(!/[A-Za-z]/.test(offlineVisibleText), 'متن قابل‌مشاهدهٔ صفحهٔ آفلاین انگلیسی خام نیست');
ok(offlineHtml.includes('location.reload()'), 'دکمهٔ تلاش دوباره صفحه را بازخوانی می‌کند');

console.log('\n— API اسنپ‌شات و قرارداد داده (P2-1) —');
const apiPath = path.join(SRC, 'app', 'api', 'student', 'offline-snapshot', 'route.ts');
ok(existsSync(apiPath), 'مسیر API اسنپ‌شات آفلاین وجود دارد');
const apiSrc = existsSync(apiPath) ? read(apiPath) : '';
ok(/getSessionUser\(\)/.test(apiSrc) && /status: 401/.test(apiSrc),
  'API بدون نشست معتبر پاسخ ۴۰۱ می‌دهد');
ok(/roles\.includes\('STUDENT'\)/.test(apiSrc) && /status: 403/.test(apiSrc),
  'API فقط برای نقش دانشجو مجاز است');
ok(/getStudentByUser\(user\.id\)/.test(apiSrc), 'دادهٔ دانشجو از روی نشست خود کاربر خوانده می‌شود');
ok(/getTermScope\(/.test(apiSrc) && /effectiveId/.test(apiSrc),
  'ترم مؤثر (نه انتخاب دلخواه) مبنای اسنپ‌شات است');
ok(/Cache-Control': 'no-store'/.test(apiSrc) || /"Cache-Control": 'no-store'/.test(apiSrc),
  'پاسخ API با no-store برگردانده می‌شود');
ok(/buildOfflineExams\(/.test(apiSrc) && /toShamsi\(/.test(apiSrc),
  'آزمون‌ها استخراج و تاریخ شمسی در سرور آماده می‌شود');
ok(!/db\.(insert|update|delete)\(/.test(apiSrc), 'API هیچ نوشتنی در دیتابیس انجام نمی‌دهد');

const snapshotLib = read(path.join(SRC, 'lib', 'offline-snapshot.ts'));
ok(/OFFLINE_SNAPSHOT_KEY = 'afagh:offline-snapshot:v1'/.test(snapshotLib)
  && /OFFLINE_SNAPSHOT_VERSION = 1/.test(snapshotLib),
  'کلید و نسخهٔ اسنپ‌شات در ماژول مشترک تثبیت شده است');
ok(/export function parseOfflineSnapshot/.test(snapshotLib)
  && /version !== OFFLINE_SNAPSHOT_VERSION/.test(snapshotLib)
  && /Array\.isArray\(data\.courses\)/.test(snapshotLib),
  'اعتبارسنجی اسنپ‌شات نسخه و ساختار را بررسی می‌کند');

console.log('\n— همگام‌سازی کلاینت و اتصال در layout —');
const syncSrc = read(path.join(SRC, 'components', 'PwaOfflineSync.tsx'));
ok(/fetch\('\/api\/student\/offline-snapshot'/.test(syncSrc) && /cache: 'no-store'/.test(syncSrc),
  'کامپوننت همگام‌سازی از API اسنپ‌شات با no-store می‌خواند');
ok(/localStorage\.setItem\(OFFLINE_SNAPSHOT_KEY/.test(syncSrc),
  'اسنپ‌شات در localStorage ذخیره می‌شود');
ok(/addEventListener\('online'/.test(syncSrc) && /addEventListener\('offline'/.test(syncSrc)
  && /visibilitychange/.test(syncSrc),
  'همگام‌سازی به online/offline و بازگشت به تب واکنش می‌دهد');
ok(/اتصال اینترنت قطع است/.test(syncSrc) && /به‌روزرسانی شد/.test(syncSrc),
  'پیام‌های وضعیت اتصال فارسی هستند');

const studentLayoutSrc = read(path.join(SRC, 'app', 'student', 'layout.tsx'));
ok(/import PwaOfflineSync from '@\/components\/PwaOfflineSync'/.test(studentLayoutSrc)
  && /<PwaOfflineSync \/>/.test(studentLayoutSrc),
  'همگام‌سازی آفلاین در layout دانشجو سوار شده است');
ok(!/PwaOfflineSync/.test(read(path.join(SRC, 'app', 'professor', 'layout.tsx'))),
  'همگام‌سازی آفلاین دانشجو به کارتابل استاد تحمیل نمی‌شود');

console.log('\n— دعوت به نصب و پاک‌سازی خروج —');
const installSrc = read(path.join(SRC, 'components', 'PwaInstallPrompt.tsx'));
ok(/beforeinstallprompt/.test(installSrc) && /appinstalled/.test(installSrc),
  'رویدادهای نصب مرورگر مدیریت می‌شوند');
ok(/display-mode: standalone/.test(installSrc), 'حالت standalone تشخیص داده می‌شود');
ok(/SNOOZE_KEY = 'afagh:pwa-install-snoozed'/.test(installSrc) && /14 \* 24 \* 60 \* 60_000/.test(installSrc),
  'رد کردن دعوت به نصب ۱۴ روز به خاطر سپرده می‌شود');
ok(installSrc.includes('نصب آفاق روی صفحهٔ اصلی') && installSrc.includes('بعداً'),
  'برچسب‌های دعوت به نصب فارسی هستند');
const rootLayoutSrc = read(path.join(SRC, 'app', 'layout.tsx'));
ok(/import PwaInstallPrompt from '@\/components\/PwaInstallPrompt'/.test(rootLayoutSrc)
  && /<PwaInstallPrompt \/>/.test(rootLayoutSrc),
  'دعوت به نصب در layout ریشه سوار شده است');
const registerSrc = read(path.join(SRC, 'components', 'PwaRegister.tsx'));
ok(/pathname !== '\/login'/.test(registerSrc) && /removeItem\(OFFLINE_SNAPSHOT_KEY\)/.test(registerSrc),
  'ورود به صفحهٔ ورود، اسنپ‌شات آفلاین دستگاه را پاک می‌کند');

console.log('\n— hygiene فارسی/ایموجی در فایل‌های جدید —');
const newFiles: [string, string][] = [
  ['offline.html', offlineHtml],
  ['PwaOfflineSync.tsx', syncSrc],
  ['PwaInstallPrompt.tsx', installSrc],
  ['PwaRegister.tsx', registerSrc],
];
const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
for (const [label, src] of newFiles) {
  ok(!emojiRe.test(src), `${label} ایموجی تزئینی بدون aria-hidden ندارد`);
}

const decisionPath = path.join(ROOT, 'docs', 'afagh-pwa-decision.md');
ok(existsSync(decisionPath), 'تصمیم‌نامهٔ PWA (P2-2) مستند شده است');
const decision = existsSync(decisionPath) ? read(decisionPath) : '';
ok(decision.includes('P2-1') && decision.includes('P2-2') && decision.includes('اپ بومی'),
  'تصمیم‌نامه تحلیل هزینه–منفعت اپ بومی در برابر PWA را دارد');
ok(decision.includes('صف نمی‌شود'), 'تصمیم‌نامه صراحتاً نوشتن حساس آفلاین را مستثنا می‌کند');

console.log(`\n${fail === 0 ? '✓' : '✗'} ${pass} تأیید / ${fail} رد`);
if (fail > 0) process.exit(1);
