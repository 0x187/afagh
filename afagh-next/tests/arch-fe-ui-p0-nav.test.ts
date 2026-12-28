/**
 * نگهبانِ اصلاحات معماری فرانت‌اند — F-P0-5، F-P0-6، F-P0-7 و بخش رجیستریِ F-P2-1
 *
 * اجرا: npx tsx tests/arch-fe-ui-p0-nav.test.ts
 *
 * پوشش:
 *  • F-P0-5: دکمهٔ بازگشت روی مقصدِ ریدایرکتِ ریشه (`/group-manager` → `/group-manager/courses`)
 *    حلقهٔ بسته نمی‌سازد و `null` برمی‌گرداند (هیچ `<a>` با href خود-ریدایرکت رندر نمی‌شود).
 *  • F-P0-6: فایل‌ها و مسیرهای اعلانِ تکراری حذف‌اند، هیچ ارجاعی به
 *    `/api/student/notifications` نیست و زنگ درون‌صفحه‌ای فقط زیر lg است تا با زنگ هدر تکرار نشود.
 *  • F-P0-7: چک‌باکسِ مانیتور آزمون ابعاد صریح ≥ ۲۴px دارد و `label` پوشش ۴۴px حفظ کرده است.
 *  • F-P2-1: `PORTAL_ROUTES` / `PORTALS` شش پرتالِ رسمی و `CROSS_PORTAL_UTILITY_ROUTES`
 *    با `matcher` پراکسی، آیتم‌های `portal-nav` و `homeFor()` هم‌راستا و پویا (`force-dynamic`)‌اند.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeFor } from '../src/lib/home-route.ts';
import { isSelfRedirectingBackTarget, REDIRECTING_HOME_TARGETS } from '../src/lib/back-button.ts';
import {
  PORTAL_ROUTES,
  PORTALS,
  CROSS_PORTAL_UTILITY_ROUTES,
  PORTAL_RENDER_DYNAMIC_RULE,
  PROFESSOR_GROUPS,
  GM_GROUPS,
  STUDENT_GROUPS,
  PROCTOR_GROUPS,
  ALUMNI_GROUPS,
  type NavGroup,
} from '../src/lib/portal-nav.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const SRC = path.join(ROOT, 'src');
const read = (...parts: string[]) => readFileSync(path.join(ROOT, ...parts), 'utf8');
const rel = (abs: string) => path.relative(ROOT, abs).replace(/\\/g, '/');

function walkFiles(dir: string, extRe: RegExp = /\.(ts|tsx|mts|mjs|js)$/, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walkFiles(full, extRe, out);
    else if (extRe.test(name)) out.push(full);
  }
  return out;
}

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.error('  ✗ ' + name); }
}

/* ── F-P0-5: لینک بازگشت حلقه‌بسته ───────────────────────────────────────── */
console.log('— F-P0-5: عدم حلقهٔ بازگشت روی مقصد ریدایرکت ریشه —');
const gmPage = read('src', 'app', 'group-manager', 'page.tsx');
const gmRedirectMatch = gmPage.match(/redirect\(\s*['"]([^'"]+)['"]\s*\)/);
ok(!!gmRedirectMatch, 'ریشهٔ /group-manager در page.tsx ریدایرکت است');
const gmTarget = gmRedirectMatch?.[1] ?? '';
ok(REDIRECTING_HOME_TARGETS['/group-manager'] === gmTarget,
  `نگاشت REDIRECTING_HOME_TARGETS['/group-manager'] با page.tsx یکی است (${gmTarget})`);
ok(isSelfRedirectingBackTarget('/group-manager', gmTarget),
  'isSelfRedirectingBackTarget برای (/group-manager → مقصد ریدایرکت) درست است');
ok(isSelfRedirectingBackTarget('/group-manager/', gmTarget),
  'اسلش پایانی href هم حلقه را تشخیص می‌دهد');
ok(isSelfRedirectingBackTarget('/group-manager/courses', '/group-manager/courses'),
  'مساوی بودن مستقیم href و pathname هم حلقه است');
ok(!isSelfRedirectingBackTarget('/group-manager', '/group-manager/offerings'),
  'روی زیرصفحهٔ دیگر مدیر گروه دکمهٔ بازگشت حذف نمی‌شود');
ok(isSelfRedirectingBackTarget('/student', '/student') && !isSelfRedirectingBackTarget('/student', '/student/online-exams'),
  'رفتار سایر پرتال‌ها (مانند /student) دست‌نخورده و سازگار باقی مانده است');

const backBtnSrc = read('src', 'components', 'BackToDashboard.tsx');
ok(/isSelfRedirectingBackTarget\(\s*href\s*,\s*pathname\s*\)/.test(backBtnSrc),
  'BackToDashboard از isSelfRedirectingBackTarget استفاده می‌کند (خروجی null قبل از رندر Link)');
ok(/<BackToDashboard\s+href="\/group-manager"/.test(read('src', 'app', 'group-manager', 'layout.tsx')),
  'layout مدیر گروه همچنان همان props سازگار BackToDashboard را دارد');

// مقصدِ ریدایرکت خودش نباید به ریشه ریدایرکت کند (حلقهٔ صفحه‌ای)
ok(existsSync(path.join(SRC, 'app', 'group-manager', 'courses', 'page.tsx')),
  'صفحهٔ مقصد /group-manager/courses وجود دارد');
const gmCoursesPage = read('src', 'app', 'group-manager', 'courses', 'page.tsx');
ok(!/redirect\(\s*['"]\/group-manager['"]\s*\)/.test(gmCoursesPage),
  '/group-manager/courses به /group-manager ریدایرکت نمی‌کند');
// هیچ صفحهٔ دیگری در group-manager به URL ریدایرکت‌شوندهٔ خودش لینک ثابت نمی‌سازد
for (const file of walkFiles(path.join(SRC, 'app', 'group-manager'), /\.tsx$/)) {
  const code = readFileSync(file, 'utf8');
  const relPath = rel(file).replace(/^src\/app/, '');
  if (relPath === '/group-manager/layout.tsx') continue; // BackToDashboard گارد شده است
  const selfLinks = [...code.matchAll(/href=["'](\/group-manager(?:\/[^"']*)?)["']/g)]
    .map(m => m[1])
    .filter(h => isSelfRedirectingBackTarget(h, relPath));
  ok(selfLinks.length === 0, `هیچ لینک خود-ریدایرکت‌زننده‌ای در ${relPath} نیست`);
}

/* ── F-P0-6: زنگ اعلان تکراری و API حذف‌شده ──────────────────────────────── */
console.log('— F-P0-6: تک‌زنگ بودن اعلان دانشجو و حذف کامل API قدیمی —');
ok(!existsSync(path.join(SRC, 'app', 'student', 'online-exams', 'NotificationsBell.tsx')),
  'فایل حذف‌شدهٔ NotificationsBell.tsx بازگردانده نشده است');
ok(!existsSync(path.join(SRC, 'app', 'api', 'student', 'notifications', 'route.ts')),
  'فایل حذف‌شدهٔ api/student/notifications/route.ts بازگردانده نشده است');

const scanFiles = [
  ...walkFiles(path.join(SRC)),
  ...walkFiles(path.join(ROOT, 'tests')).filter(f => !f.endsWith('arch-fe-ui-p0-nav.test.ts')),
  ...walkFiles(path.join(ROOT, 'scripts')),
];
const badRefs: string[] = [];
for (const f of scanFiles) {
  const code = readFileSync(f, 'utf8');
  if (code.includes('/api/student/notifications') || /student\/online-exams\/NotificationsBell/.test(code)) {
    badRefs.push(rel(f));
  }
}
ok(badRefs.length === 0, `هیچ فایلی در src/tests/scripts به API یا کامپوننت حذف‌شده ارجاع نمی‌دهد${badRefs.length ? ' — یافته‌شده: ' + badRefs.join(', ') : ''}`);

const examsClientSrc = read('src', 'app', 'student', 'online-exams', 'StudentExamsClient.tsx');
const examsPageSrc = read('src', 'app', 'student', 'online-exams', 'page.tsx');
ok(!/NotificationBell/.test(examsPageSrc),
  'خود صفحهٔ سرور آزمون‌های آنلاین زنگ جداگانه‌ای رندر نمی‌کند');
if (/NotificationBell/.test(examsClientSrc)) {
  ok(/className="[^"]*lg:hidden[^"]*"\s*>\s*<NotificationBell/.test(examsClientSrc),
    'زنگ درون‌صفحه‌ای فقط زیر lg (lg:hidden) است و با زنگ سربرگ دسکتاپ هم‌پوشانی ندارد');
}

const stLayoutSrc = read('src', 'app', 'student', 'layout.tsx');
const stNavSrc = read('src', 'app', 'student', 'StudentNav.tsx');
ok((stLayoutSrc.match(/<NotificationBell\b/g) ?? []).length === 1 && (stNavSrc.match(/<NotificationBell\b/g) ?? []).length === 1,
  'یک زنگ در سربرگ دسکتاپ (layout) و یک ورودی در شیت موبایل (StudentNav) — هرکدام یک بار');
const sharedBellSrc = read('src', 'components', 'notifications', 'NotificationBell.tsx');
ok(sharedBellSrc.includes("fetch('/api/notifications'") && existsSync(path.join(SRC, 'app', 'api', 'notifications', 'route.ts')),
  'زنگ مشترک از /api/notifications می‌خواند و مسیر API آن وجود دارد');
ok(existsSync(path.join(SRC, 'app', 'student', 'messages', 'page.tsx')),
  'مقصد پیام‌های دانشجو (/student/messages) وجود دارد');

/* ── F-P0-7: ابعاد چک‌باکس مانیتور آزمون ────────────────────────────────── */
console.log('— F-P0-7: هدف لمسی چک‌باکس مانیتور آزمون —');
const monitorSrc = read('src', 'app', 'admin', 'online-exams', '[id]', 'monitor', 'MonitorClient.tsx');
const labelMatch = monitorSrc.match(/<label([^>]*min-h-\[44px\][^>]*)>([\s\S]{0,500}?فقط نیازمند بررسی[\s\S]{0,50}?)<\/label>/);
ok(!!labelMatch && labelMatch[2].includes('type="checkbox"'), 'چک‌باکس فقط نیازمند بررسی درون label با min-h-[44px] یافت شد');
if (labelMatch) {
  const labelCls = labelMatch[1].match(/className="([^"]*)"/)?.[1] ?? '';
  const inputCls = labelMatch[2].match(/className="([^"]*)"/)?.[1] ?? '';
  const pxOf = (cls: string, prefix: string): number => {
    const m = cls.match(new RegExp(`(?:^|\\s)${prefix}-(\\d+(?:\\.\\d+)?)(?:\\s|$)`));
    return m ? Number(m[1]) * 4 : 0; // Tailwind: ۱ واحد = ۰٫۲۵rem = ۴px (w-6 → ۲۴px)
  };
  ok(pxOf(inputCls, 'w') >= 24 && pxOf(inputCls, 'h') >= 24,
    `ابعاد صریح چک‌باکس حداقل ۲۴px است (${inputCls})`);
  ok(labelCls.includes('min-h-[44px]') && labelCls.includes('cursor-pointer'),
    'label والد min-h-[44px] و cursor-pointer خود را حفظ کرده است');
}

/* ── F-P2-1: رجیستری پرتال↔مسیر، مسیرهای فراپرتال و قاعدهٔ force-dynamic ─── */
console.log('— F-P2-1: رجیستری کانونی شش پرتال و مسیرهای ابزار فراپرتال —');
const expectedKeys = ['admin', 'professor', 'group-manager', 'student', 'proctor', 'alumni'];
ok(Object.keys(PORTAL_ROUTES).sort().join(',') === [...expectedKeys].sort().join(','),
  'PORTAL_ROUTES دقیقاً کلیدهای شش پرتال رسمی را دارد');
ok(expectedKeys.every(k => PORTAL_ROUTES[k as keyof typeof PORTAL_ROUTES] === `/${k}`),
  'مقادیر PORTAL_ROUTES مطابق مسیر ریشه /کیلد هستند');
ok(PORTALS.length === 6 && PORTALS.every(p => PORTAL_ROUTES[p.key] === p.route),
  'فهرست PORTALS با PORTAL_ROUTES یک‌به‌یک هم‌خوان است');
ok((CROSS_PORTAL_UTILITY_ROUTES as readonly string[]).includes('/messenger'),
  '/messenger در CROSS_PORTAL_UTILITY_ROUTES ثبت شده است');

for (const u of CROSS_PORTAL_UTILITY_ROUTES) {
  const pagePath = path.join(SRC, 'app', u.slice(1), 'page.tsx');
  ok(existsSync(pagePath), `صفحهٔ مسیر ابزار فراپرتال ${u} وجود دارد`);
  const src = existsSync(pagePath) ? readFileSync(pagePath, 'utf8') : '';
  ok(src.includes('getSessionUser()'), `صفحهٔ ${u} با getSessionUser() گارد داخلی دارد`);
}

const proxySrc = read('src', 'proxy.ts');
const matcherMatch = proxySrc.match(/matcher:\s*\[([^\]]+)\]/);
const matcherItems = matcherMatch
  ? [...matcherMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1])
  : [];
ok(matcherItems.length > 0, 'matcher پراکسی خوانده شد');
for (const item of matcherItems) {
  const prefix = item.replace(/\/:path\*$/, '');
  const allowed =
    (Object.values(PORTAL_ROUTES) as readonly string[]).includes(prefix) ||
    (CROSS_PORTAL_UTILITY_ROUTES as readonly string[]).includes(prefix);
  ok(allowed, `ورودی matcher «${item}» متعلق به یک پرتال رسمی یا مسیر ابزارِ ثبت‌شده است`);
}
for (const route of [...Object.values(PORTAL_ROUTES), ...CROSS_PORTAL_UTILITY_ROUTES]) {
  ok(matcherItems.includes(`${route}/:path*`), `مسیر «${route}» در matcher پراکسی پوشش داده شده است`);
}
ok(!matcherItems.some(m => m.startsWith('/change-password')),
  '/change-password طبق قاعدهٔ مستند خارج از matcher پراکسی مانده است');

const allGroups: NavGroup[] = [PROFESSOR_GROUPS, GM_GROUPS, STUDENT_GROUPS, PROCTOR_GROUPS, ALUMNI_GROUPS].flat();
const studentScheduleNav = STUDENT_GROUPS.flatMap(g => g.items).find(it => it.href === '/student/schedule');
ok(studentScheduleNav?.label === 'برنامه هفتگی',
  'عنوان منوی برنامهٔ هفتگی دانشجو کوتاه و بدون «و آزمون» است');
const allowedPrefixes = [...Object.values(PORTAL_ROUTES), ...CROSS_PORTAL_UTILITY_ROUTES];
for (const g of allGroups) {
  for (const it of g.items) {
    const under = allowedPrefixes.some(p => it.href === p || it.href.startsWith(p + '/'));
    ok(under, `href منو «${it.href}» (${g.title}) زیر یک پرتال یا مسیر ابزار مجاز است`);
  }
}

// سازگاری homeFor با رجیستری پرتال‌ها
const homeCases: Array<[string[], string]> = [
  [['ADMIN'], PORTAL_ROUTES.admin],
  [['EDU_EXPERT'], PORTAL_ROUTES.admin],
  [['PROFESSOR'], PORTAL_ROUTES.professor],
  [['DEP_HEAD'], PORTAL_ROUTES['group-manager']],
  [['PROCTOR'], PORTAL_ROUTES.proctor],
  [['STUDENT'], PORTAL_ROUTES.student],
];
for (const [roles, want] of homeCases) {
  ok(homeFor(roles) === want, `homeFor(${roles.join(',')}) === ${want}`);
}
const sampleRoles = ['ADMIN', 'FINANCE_EXPERT', 'VAULT_MANAGER', 'MILITARY_OFFICER', 'ARCHIVE_EXPERT', 'GRADUATION_EXPERT', 'ATTENDANCE_CONTROLLER', 'PROFESSOR', 'DEP_HEAD', 'PROCTOR', 'STUDENT'];
ok(sampleRoles.every(r => Object.values(PORTAL_ROUTES).some(p => homeFor([r]) === p || homeFor([r]).startsWith(p + '/'))),
  'همهٔ خروجی‌های homeFor برای نقش‌های پرتالی زیر یکی از شش ریشهٔ پرتال هستند');

// قاعدهٔ force-dynamic روی صفحات ریشهٔ شش پرتال
ok(PORTAL_RENDER_DYNAMIC_RULE === 'force-dynamic', 'ثابت قاعدهٔ رندر force-dynamic است');
for (const route of Object.values(PORTAL_ROUTES)) {
  const pageSrc = read('src', 'app', route.slice(1), 'page.tsx');
  if (pageSrc.includes('redirect(') && !pageSrc.includes("dynamic = 'force-dynamic'")) {
    // استثنای مستند: صفحهٔ فقط-ریدایرکت؛ مقصد باید صفحهٔ معتبر و پویا باشد
    const target = pageSrc.match(/redirect\(\s*['"]([^'"]+)['"]\s*\)/)?.[1];
    const targetFile = target ? path.join(SRC, 'app', target.slice(1), 'page.tsx') : '';
    ok(!!target && existsSync(targetFile) && readFileSync(targetFile, 'utf8').includes("dynamic = 'force-dynamic'"),
      `صفحهٔ فقط-ریدایرکت ${route} به مقصد پویای معتبر (${target}) می‌رود`);
  } else {
    ok(pageSrc.includes("dynamic = 'force-dynamic'"), `صفحهٔ ریشهٔ ${route} صریحاً force-dynamic است`);
  }
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
