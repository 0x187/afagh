/**
 * ════════════════════════════════════════════════════════════════════════
 *  گیت‌های UI/UX — نگهبان دستاوردهای بازبینی طراحی
 *
 *  چرا این تست وجود دارد:
 *    در بازبینی UI/UX چند نقص ریشه‌ای پیدا و رفع شد که هیچ گاردی نداشتند و
 *    به‌راحتی برمی‌گردند:
 *      ۱) کلاس‌های نامعتبرِ تیلویند ۳ (`shadow-xs`, `backdrop-blur-xs`,
 *         `blur-xs`) که بی‌صدا حذف می‌شدند ⇒ باید در tailwind.config توکن
 *         داشته باشند.
 *      ۲) `animate-in/fade-in/zoom-in-*` که به پلاگین نصب‌نشده وابسته بودند
 *         ⇒ باید در globals.css پیاده شده باشند.
 *      ۳) نبودِ `loading.tsx` در شاخه‌ها ⇒ ناوبری بی‌واکنش.
 *      ۴) اندازه‌های هاردکد `text-[10px]/text-[11px]` (۲٬۰۶۰ مورد) ⇒
 *         جایگزین با پله‌های `2xs/3xs`.
 *      ۵) `text-align: left` در کارت‌های موبایلِ RTL.
 *      ۶) نبودِ جایگزین برای `alert()`/`confirm()` بومی.
 *      ۷) نبودِ فوکوس مرئی و skip-link.
 *  هر مورد اینجا با خواندن فایل‌ها (بدون اجرای مرورگر) بررسی می‌شود.
 * ════════════════════════════════════════════════════════════════════════
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const SRC = path.join(ROOT, 'src');

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); }
};

const read = (p: string) => readFileSync(p, 'utf8');
const globals = read(path.join(SRC, 'app', 'globals.css'));
const twConfig = read(path.join(ROOT, 'tailwind.config.ts'));
const rootLayout = read(path.join(SRC, 'app', 'layout.tsx'));
const mobileTables = read(path.join(SRC, 'styles', 'mobile-tables.css'));

/** همهٔ فایل‌های tsx زیر src (برای گشت‌های سبک) */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.tsx')) out.push(p);
  }
  return out;
}
const tsxFiles = walk(SRC);

console.log('\n— توکن‌های تیلویند (کلاس‌های بی‌صدا) —');
ok(/boxShadow:\s*\{[^}]*xs:/.test(twConfig), 'توکن shadow-xs در tailwind.config تعریف شده است');
ok(/backdropBlur:\s*\{\s*xs:/.test(twConfig), 'توکن backdrop-blur-xs در tailwind.config تعریف شده است');
ok(/blur:\s*\{\s*xs:/.test(twConfig), 'توکن blur-xs در tailwind.config تعریف شده است');
ok(/fontSize:\s*\{[\s\S]*?'2xs':/.test(twConfig), 'پلهٔ متن 2xs (جانشین text-[11px]) تعریف شده است');
ok(/fontSize:\s*\{[\s\S]*?'3xs':/.test(twConfig), 'پلهٔ متن 3xs (جانشین text-[10px]) تعریف شده است');

console.log('\n— انیمیشن ورود (بدون پلاگین) —');
ok(/\.animate-in\s*\{/.test(globals), 'کلاس .animate-in در globals.css پیاده شده است');
ok(/@keyframes\s+ui-enter/.test(globals), 'keyframes ورود (ui-enter) وجود دارد');
ok(/\.fade-in\s*\{/.test(globals), 'کلاس .fade-in با متغیر opacity پیاده شده است');
ok(/\.zoom-in-95\s*\{/.test(globals), 'کلاس .zoom-in-95 پیاده شده است');

console.log('\n— دسترسی‌پذیری پایه —');
ok(/:focus-visible\s*\{/.test(globals), 'قاعدهٔ سراسری :focus-visible وجود دارد');
ok(/\.skip-link\s*\{/.test(globals), 'استایل .skip-link تعریف شده است');
ok(/href="#main"/.test(rootLayout), 'لینک «پرش به محتوا» در layout ریشه هست');
ok(/id="main"/.test(read(path.join(SRC, 'app', 'admin', 'layout.tsx'))), 'عنصر <main> شاخهٔ مدیریت id="main" دارد');
ok(/prefers-reduced-motion/.test(globals), 'حالت «کاهش حرکت» رعایت شده است');

console.log('\n— حالت شب بدون فلش —');
ok(/localStorage\.getItem\('theme'\)/.test(rootLayout), 'اسکریپت ضدفلش کلاس dark را پیش از paint ست می‌کند');
ok(/suppressHydrationWarning/.test(rootLayout), 'hydrate شدن <html> با کلاس وارونه هشدار نمی‌دهد');
ok(/font-weight:\s*900/.test(globals), 'وزن ۹۰۰ فونت (font-black) تعریف شده است');

console.log('\n— لایهٔ بازخورد سراسری —');
ok(existsSync(path.join(SRC, 'components', 'ui', 'Toast.tsx')), 'ToastProvider ساخته شده است');
ok(existsSync(path.join(SRC, 'components', 'ui', 'Confirm.tsx')), 'دیالوگ تأیید (useConfirm) ساخته شده است');
ok(existsSync(path.join(SRC, 'components', 'ui', 'Modal.tsx')), 'Modal با ترپ فوکوس ساخته شده است');
ok(/<ToastProvider>/.test(rootLayout) && /<ConfirmProvider>/.test(rootLayout), 'هر دو Provider در layout ریشه نصب شده‌اند');
ok(/aria-live="polite"/.test(read(path.join(SRC, 'components', 'ui', 'Toast.tsx'))), 'توست ناحیهٔ زندهٔ aria-live دارد');
ok(/role="dialog"/.test(read(path.join(SRC, 'components', 'ui', 'Modal.tsx')))
  && /aria-modal/.test(read(path.join(SRC, 'components', 'ui', 'Modal.tsx'))), 'Modal نقش dialog + aria-modal دارد');

console.log('\n— حالت بارگذاری شاخه‌ها —');
for (const area of ['admin', 'student', 'professor', 'group-manager', 'alumni', 'proctor']) {
  ok(existsSync(path.join(SRC, 'app', area, 'loading.tsx')), `loading.tsx برای شاخهٔ /${area} وجود دارد`);
}

console.log('\n— RTL در کارت‌های موبایل —');
ok(!/text-align:\s*left/.test(mobileTables), 'هیچ text-align:left در کارت‌های موبایل نمانده است');
ok(!/margin-left:\s*8px/.test(mobileTables), 'فاصلهٔ برچسب با margin-inline-start داده می‌شود');

console.log('\n— اندازه‌های متن هاردکد —');
let tiny = 0;
for (const f of tsxFiles) {
  const s = read(f);
  tiny += (s.match(/text-\[10px\]/g) ?? []).length + (s.match(/text-\[11px\]/g) ?? []).length;
}
ok(tiny === 0, `هیچ text-[10px]/text-[11px] باقی نمانده است (یافت‌شده: ${tiny})`);

console.log('\n— دیالوگ‌های بومی (alert/confirm) —');
/** خطوط کامنت و رشته‌های توضیحی را حذف کن تا هشدار کاذب ندهد. */
const stripCommentLines = (s: string) =>
  s
    .split('\n')
    .filter(l => {
      const t = l.trimStart();
      return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
    })
    .join('\n');

let nativeAlert = 0;
let nativeConfirm = 0;
for (const f of tsxFiles) {
  const body = stripCommentLines(read(f));
  nativeAlert += (body.match(/(^|[^.\w])alert\(/g) ?? []).length;
  // پلِ بازخورد (fallback) و ConfirmProvider مجازند
  if (f.endsWith(path.join('lib', 'ui-feedback.ts'))) continue;
  if (f.includes(path.join('components', 'ui'))) continue;
  nativeConfirm += (body.match(/(^|[^.\w])confirm\(|window\.confirm\(/g) ?? []).length;
}
ok(nativeAlert === 0, `هیچ alert() بومی در کد نمانده است (یافت‌شده: ${nativeAlert})`);
ok(nativeConfirm === 0, `هیچ confirm() بومی در کد نمانده است (یافت‌شده: ${nativeConfirm})`);
ok(existsSync(path.join(SRC, 'lib', 'ui-feedback.ts')), 'پلِ بازخورد (notify/askConfirm) موجود است');

console.log('\n— ناوبری کارتابل مدیریت (سایدبار دسکتاپ) —');
const adminNavSrc = read(path.join(SRC, 'app', 'admin', 'AdminNav.tsx'));
const adminShortcutsSrc = read(path.join(SRC, 'app', 'admin', 'AdminShortcuts.tsx'));
const adminLayoutSrc = read(path.join(SRC, 'app', 'admin', 'layout.tsx'));
ok(/lg:static/.test(adminNavSrc) && /lg:sticky/.test(adminNavSrc),
  'AdminNav در دسکتاپ به سایدبار چسبان تبدیل می‌شود');
ok(/lg:hidden/.test(adminNavSrc), 'دکمهٔ شناور «منو» فقط در موبایل نمایش داده می‌شود');
ok(!/backdrop-blur/.test(adminNavSrc), 'بلورِ سنگین از کشو حذف شده است (لگ لمس در موبایل)');
ok(adminLayoutSrc.indexOf('<AdminNav') > adminLayoutSrc.indexOf('</header>'),
  'AdminNav بیرون از <header> و در ستون بدنه رندر می‌شود (سایدبار واقعی)');
ok(/aria-haspopup="dialog"/.test(adminNavSrc) && /aria-expanded/.test(adminNavSrc),
  'تریگر منو aria-haspopup/aria-expanded دارد');
ok(!/نمایش میانبرهای صفحه‌کلید/.test(adminShortcutsSrc),
  'دکمهٔ میانبرها در هدر کارتابل‌ها نمایش داده نمی‌شود (راهنما با کلید ؟ باز می‌شود)');

console.log('\n— گزارش‌های پرداختی مالی (r-finance) —');
const financeR = read(path.join(SRC, 'app', 'admin', 'reports', 'r-finance.ts'));
const helpers = read(path.join(SRC, 'app', 'admin', 'reports', 'report-helpers.ts'));
const reportsClient = read(path.join(SRC, 'app', 'admin', 'reports', 'ReportsClient.tsx'));
const PAY_KINDS = [
  'total-payments',
  'student-payments',
  'term-payments',
  'accounting-voucher',
  'term-financial',
  // گزارش‌های مدیریتی تجمیعی شهریه
  'tuition-overview',
  'tuition-faculty-detail',
  'faculty-financial',
  'major-financial',
];
for (const k of PAY_KINDS) {
  ok(financeR.includes(`kind === '${k}'`), `منطق گزارش «${k}» در r-finance پیاده شده است`);
  ok(helpers.includes(`'${k}'`), `«${k}» در ALL_REPORT_KINDS ثبت شده است`);
  ok(reportsClient.includes(`kind: '${k}'`), `کارت «${k}» در مرکز گزارش‌ها موجود است`);
}

console.log('\n— فیلتر وضعیت تحصیلی و دامنهٔ گزارش —');
const helpersSrc = read(path.join(SRC, 'app', 'admin', 'reports', 'report-helpers.ts'));
ok(/status\?: string/.test(helpersSrc), 'نوع فیلتر «وضعیت تحصیلی» در ReportFilters تعریف شده است');
ok(/scope\?: string/.test(helpersSrc), 'نوع فیلتر «دامنه» (کل/ترم) در ReportFilters تعریف شده است');
ok(/f\.status === 'ALL'|f\.status !== 'ALL'/.test(helpersSrc), 'شرط وضعیت تحصیلی در studentWhere اعمال می‌شود');
ok(/f\.scope === 'term'/.test(helpersSrc), 'شرط دامنهٔ «فقط همین نیمسال» در studentWhere هست');
for (const st of ['ACTIVE', 'GRADUATED', 'SUSPENDED', 'WITHDRAWN', 'EXPELLED', 'TRANSFERRED', 'NO_SHOW']) {
  ok(reportsClient.includes(`value="${st}"`), `گزینهٔ وضعیت «${st}» در UI گزارش‌ها موجود است`);
}
ok(reportsClient.includes('value="all"') && reportsClient.includes('value="term"'),
  'انتخاب‌گر دامنه (کل دوره / فقط همین نیمسال) در UI هست');

console.log('\n— تراکم میانبرهای موبایلی استاد/دانشجو —');
const professorHome = read(path.join(SRC, 'app', 'professor', 'page.tsx'));
const studentHome = read(path.join(SRC, 'app', 'student', 'page.tsx'));
ok(/grid-cols-4 sm:grid-cols-4 lg:grid-cols-5/.test(professorHome), 'شبکهٔ میانبر استاد در موبایل چهار ستونه است');
ok(/p-2\.5 sm:p-4/.test(professorHome), 'کارتهای میانبر استاد در موبایل فشردهاند');
ok(/order-1 hidden sm:block/.test(professorHome), 'سربرگ میزکار استاد در موبایل پنهان است و از تبلت به بالا اولین بلوک صفحه است');
ok(/hidden print:hidden md:grid gap-6/.test(professorHome), 'فهرست کلاسها و قرارداد در موبایل پنهاناند و از میانبرها قابل دسترساند');
ok(/order-7 lg:order-3/.test(professorHome), 'ویجت کلاس آنلاین در موبایل به انتهای صفحه منتقل شده است');
ok(/grid-cols-4 sm:grid-cols-4 lg:grid-cols-5/.test(studentHome), 'شبکهٔ میانبر دانشجو در موبایل چهار ستونه است');
ok(/p-2\.5 sm:p-4/.test(studentHome), 'کارتهای میانبر دانشجو در موبایل فشردهاند');

console.log('\n— جریان آزمون آنلاین (P0-E1/E2/E3 گزارش UX) —');
const attemptRunner = read(path.join(SRC, 'app', 'student', 'online-exams', 'attempt', '[attemptId]', 'AttemptRunner.tsx'));
const examGuard = read(path.join(SRC, 'app', 'student', 'online-exams', 'attempt', '[attemptId]', 'ExamGuard.tsx'));
const checkClient = read(path.join(SRC, 'app', 'student', 'online-exams', '[id]', 'check', 'CheckClient.tsx'));
const studentExams = read(path.join(SRC, 'app', 'student', 'online-exams', 'StudentExamsClient.tsx'));
const examFiles = [
  ['AttemptRunner.tsx', attemptRunner],
  ['ExamGuard.tsx', examGuard],
  ['CheckClient.tsx', checkClient],
  ['StudentExamsClient.tsx', studentExams],
] as const;
for (const [name, src] of examFiles) {
  ok(!/text-2xs|text-3xs/.test(src.replace(/^\s*\{\/\*.*\*\/\s*$/gm, '')),
    `${name}: هیچ متن ۱۱/۱۲px (text-2xs/3xs) در سطح آزمون باقی نمانده است (متن ≥۱۴px)`);
}
ok(/h-11 w-11 rounded-lg text-sm font-bold/.test(attemptRunner), 'پالت سؤال آزمون ۴۴px است (h-11 w-11)');
ok(!/backdrop-blur/.test(examGuard), 'backdrop-blur از نوار نظارت ExamGuard حذف شده است');
ok(/px-3 py-1\.5 font-bold/.test(examGuard), 'دکمهٔ تمامصفحهٔ ExamGuard هدف لمسی کافی دارد');
ok(/mc-desktop overflow-x-auto rounded-2xl/.test(studentExams), 'جدول آزمون‌ها در موبایل صفحه‌نمایش پنهان است (mc-desktop؛ چاپ‌امن) و کارت موبایل جایگزین می‌شود');
ok(/space-y-3 md:hidden/.test(studentExams), 'جانشین کارتی آزمونها در موبایل موجود است');
ok(/role="alert"/.test(attemptRunner) && /ارسال آزمون ناموفق بود/.test(attemptRunner),
  'بنر پایدار وضعیت ناموفق ارسال (P0-E3) با role="alert" موجود است');
ok(/تلاش شمارهٔ \{submitFail\.attempts\}/.test(attemptRunner), 'بنر ارسال ناموفق شمارهٔ تلاش را نشان میدهد');
ok(/setSubmitFail\(p => \(\{ attempts: \(p\?\.attempts \?\? 0\) \+ 1/.test(attemptRunner),
  'هر تلاش ناموفق submit شمارندهٔ صادقانه را افزایش میدهد');
ok(/submitFail &&/.test(attemptRunner), 'بنر ارسال ناموفق پس از موفقیت حذف میشود (setSubmitFail(null))');

console.log('\n— شرط اجرای آزمون و صفحهٔ حضور QR (P1-E1 + اصلاح /p/[code]) —');
const engineSrc = read(path.join(SRC, 'lib', 'online-exam-attempt-engine.ts'));
const qrPage = read(path.join(SRC, 'app', 'p', '[code]', 'page.tsx'));
ok(/webcamRequired: boolean/.test(engineSrc), 'StudentExamRow فیلد webcamRequired دارد (P1-E1)');
ok(/e\."webcamRequired",/.test(engineSrc), 'کوئری فهرست دانشجو webcamRequired را میخواند');
ok(/conditionBadges/.test(studentExams), 'نشان شرط اجرا (قفل/وبکم/تایمردار) در فهرست آزمونها هست');
ok(!/text-\[9px\]/.test(qrPage), 'صفحهٔ حضور QR: هیچ متن ۹px باقی نمانده است');
ok(!/text-3xs/.test(qrPage), 'صفحهٔ حضور QR: پلهٔ ۱۱px حذف شده است');
ok(/rounded-lg px-4 py-2\.5 shadow-sm/.test(qrPage), 'دکمههای «ثبت حضور» QR پدینگ لمسی دارند (بلندا با min-h-[44px] در گارد P0-2)');
ok(/px-3 py-1 text-base/.test(examGuard), 'دکمهٔ بستن اعلان نظارت هدف لمسی کافی دارد');

console.log('\n— حل تعارض پاسخ و مرکز اعلان آزمون (P1-E2/E3) —');
ok(/clientMeta\?: \{ seq\?: number; actionAt\?: string \}/.test(engineSrc),
  'saveAnswer پارامتر clientMeta (seq + actionAt) دارد');
ok(/code: 'STALE_ANSWER'/.test(engineSrc), 'سرور نوشتن کهنه را با کد STALE_ANSWER رد میکند');
ok(/answerUpdatedAt.*10 seconds/.test(engineSrc), 'گارد نسخهٔ کهنه با حاشیهٔ ۱۰ ثانیه اعمال میشود');
ok(/answerMeta: Record<number, \{ updatedAt/.test(engineSrc), 'وضعیت تلاش answerUpdatedAt هر سؤال را میدهد');
const answerRoute = read(path.join(SRC, 'app', 'api', 'exam', 'attempt', '[id]', 'answer', 'route.ts'));
ok(/seq: Number\.isFinite\(Number\(body\?\.seq\)\)/.test(answerRoute) && /actionAt: typeof body\?\.actionAt/.test(answerRoute),
  'مسیر PATCH پاسخ seq/actionAt کلاینت را به saveAnswer میرساند');
ok(/skewRef/.test(attemptRunner) && /actionAt: atsRef\.current\[id\]/.test(attemptRunner),
  'کلاینت seq/actionAt (با اصلاح ساعت سرور) در PATCH میفرستد');
ok(/STALE_ANSWER/.test(attemptRunner), 'کلاینت پاسخ کهنه را از صف حذف و وضعیت را صادقانه اعلام میکند');
ok(/notifyExamSubmit/.test(engineSrc) && /eventCode: 'EXAM_SUBMITTED'/.test(engineSrc)
  && /eventCode: 'EXAM_GRADE_PUBLISHED'/.test(engineSrc),
  'اعلان ثبت آزمون و اعلام نمره در هستهٔ ارسال emit میشود');
ok(/user_notification_prefs/.test(engineSrc), 'emit اعلان به ترجیح کاربر (examEvents) احترام میگذارد');
ok(existsSync(path.join(ROOT, 'drizzle', '0184_user_notification_prefs.sql')),
  'مهاجرت ۰۱۸۴ جدول user_notification_prefs را میسازد');
ok(existsSync(path.join(SRC, 'app', 'api', 'notifications', 'route.ts')),
  'API مرکز اعلان (GET/POST) موجود است');
const bellSrc = read(path.join(SRC, 'components', 'notifications', 'NotificationBell.tsx'));
ok(/NotificationBell/.test(studentExams) && /aria-expanded/.test(bellSrc),
  'زنگ اعلان در صفحهٔ آزمونها نصب و با aria-expanded قابل دسترس است');
ok(/'pref'/.test(read(path.join(SRC, 'app', 'api', 'notifications', 'route.ts'))),
  'تغییر ترجیح اعلان آزمون از سمت کلاینت ذخیره میشود');
const gradingEngine = read(path.join(SRC, 'lib', 'online-exam-grading-engine.ts'));
ok(/notifyGradePublished/.test(gradingEngine) && /result\.status === 'GRADED'/.test(gradingEngine),
  'اعلان «نمره نهایی شد» پس از تصحیح دستی کامل emit میشود');
ok(/EXAM_GRADE_PUBLISHED/.test(gradingEngine) && /optedOut/.test(gradingEngine),
  'انتشار گروهی نتایج اعلان درونسامانه‌ای با فیلتر ترجیح کاربر میفرستد');

console.log('\n— موج تکمیلی دسکتاپ/موبایل (P0-3/P0-1/P0-2/P1-4/P2-4/P1-1/P1-5) —');
ok(existsSync(path.join(SRC, 'components', 'ui', 'useFocusTrap.ts')), 'هوک مشترک دام فوکوس (useFocusTrap) وجود دارد');
ok(/useFocusTrap\(panelRef, open/.test(adminNavSrc), 'کشوی مدیریت با دام فوکوس و بازگردانی فوکوس بسته می‌شود (P0-3)');
ok(/searchInputRef/.test(adminNavSrc) && /isCtrlK/.test(adminNavSrc), 'میانبر جست‌وجوی ماژول (/ یا Ctrl+K) در سایدبار مدیریت هست (P2-1)');
ok(/afagh:admin-shortcuts-disabled/.test(adminNavSrc) && /afagh:admin-shortcuts-disabled/.test(adminShortcutsSrc),
  'میانبرهای مدیریت قابل خاموش‌کردن هستند و تنظیم‌شان ذخیره می‌شود (P2-1)');
ok(/type="checkbox"/.test(adminShortcutsSrc) && /فعال بودن میانبرهای صفحه‌کلید/.test(adminShortcutsSrc),
  'پنل میانبرها دکمهٔ فعال/غیرفعال دارد (P2-1)');
ok(!/DensityToggle/.test(adminNavSrc), 'دکمهٔ تراکم در فوتر سایدبار مدیریت نیست (حذف محصولی)');
ok(!existsSync(path.join(SRC, 'components', 'ui', 'DensityToggle.tsx')), 'کامپوننت DensityToggle حذف شده است');
ok(!/html\[data-table-density/.test(globals), 'قاعدهٔ تراکم فشرده در globals.css نیست (دکمهٔ تراکم حذف شد)');
ok(/--portal-shell-max: 1600px/.test(globals) && /--app-header-h: 6\.5rem/.test(globals),
  'توکن‌های عرض پوسته و ارتفاع هدر منبع واحد دارند (P0-1/P1-1)');
ok(/\.dt-head thead th\s*\{/.test(globals), 'سرستون چسبان دسکتاپ (.dt-head) در globals.css تعریف شده است (P0-2)');
const dataTableSrc = read(path.join(SRC, 'components', 'DataTable.tsx'));
ok(/export function ServerTh[\s\S]*?aria-sort=/.test(dataTableSrc), 'ServerTh وضعیت مرتب‌سازی را با aria-sort اعلام می‌کند (P0-2)');
const accountingSrc = read(path.join(SRC, 'app', 'admin', 'accounting', 'AccountingClient.tsx'));
ok(/dt-head rt rt--scroll/.test(accountingSrc) && /<caption className="sr-only">/.test(accountingSrc)
  && /<th scope="col"/.test(accountingSrc),
  'جدول‌های حسابداری سرستون چسبان + caption + scope دارند (P0-2/P2-2)');
ok(/localBufferAllowedRef/.test(attemptRunner) && /policy\?\.level === 'NONE'/.test(attemptRunner),
  'بافر محلی پاسخ فقط آزمون بدون نظارت را می‌پذیرد (P2-E4)');
const accessFormsSrc = read(path.join(SRC, 'app', 'applicant', 'AccessForms.tsx'));
const applicantPageSrc = read(path.join(SRC, 'app', 'applicant', 'page.tsx'));
ok(/sharedNcProps/.test(accessFormsSrc) && /<AccessForms /.test(applicantPageSrc),
  'کد ملی داوطلب در هر دو فرم یکی است و دوبار تایپ نمی‌شود (P1-5)');
const loginPageSrc = read(path.join(SRC, 'app', 'login', 'page.tsx'));
ok(!/به دلیل عدم فعالیت/.test(loginPageSrc), 'بنر انقضای نشست در صفحهٔ ورود نمایش داده نمی‌شود');
const studentNavSrc = read(path.join(SRC, 'app', 'student', 'StudentNav.tsx'));
const professorNavSrc = read(path.join(SRC, 'app', 'professor', 'ProfessorNav.tsx'));
ok(/STUDENT_GROUPS/.test(studentNavSrc) && /PROFESSOR_GROUPS/.test(professorNavSrc),
  'شیت «بیشتر» در موبایل با گروه‌های سایدبار دسکتاپ چیده می‌شود (P1-1)');
ok(/بیشتر/.test(studentNavSrc) && /بیشتر/.test(professorNavSrc)
  && /bottomHrefSet/.test(studentNavSrc) && /bottomHrefSet/.test(professorNavSrc),
  'نوار پایین ۳–۵ مقصد ثابت + دکمهٔ «بیشتر» دارد و شیت فقط مقاصد باقی‌مانده را نشان می‌دهد (P1-1)');
const studentDashSrc = read(path.join(SRC, 'app', 'student', 'page.tsx'));
ok(/وظیفهٔ بعدی/.test(studentDashSrc) && /listInboxForUser/.test(studentDashSrc),
  'داشبورد دانشجو وظیفهٔ بعدی و شمارندهٔ خوانده‌نشده دارد (P1-2/P1-4)');
const proctorLayoutSrc = read(path.join(SRC, 'app', 'proctor', 'layout.tsx'));
const alumniLayoutSrc = read(path.join(SRC, 'app', 'alumni', 'layout.tsx'));
ok(/surface="proctor"/.test(proctorLayoutSrc) && /surface="alumni"/.test(alumniLayoutSrc),
  'سایدبار مشترک به مراقب و دانش‌آموخته هم وصل است (P0-5)');
const helpNavSrc = read(path.join(SRC, 'components', 'help', 'HelpNav.tsx'));
ok(!/min-h-\[36px\]/.test(helpNavSrc) && !/min-h-6/.test(helpNavSrc),
  'اهداف لمسی HelpNav به ۴۴px رسیده‌اند');
const examTicketSrc = read(path.join(SRC, 'app', 'exam-ticket', '[token]', 'page.tsx'));
ok(/sticky top-0/.test(examTicketSrc) && !/backdrop-blur/.test(examTicketSrc),
  'بلیت آزمون هدر چسبان بدون backdrop-blur دارد');
ok(!/\.app-nav[__\s,{:\[]/.test(mobileTables), 'CSS مردهٔ drawer (.app-nav) از mobile-tables.css حذف شده است');

console.log('\n— اصلاح ریشه‌ای انقضای فوری پس از ورود (sessseen میان workerها) —');
const sessionLockSrc = read(path.join(SRC, 'lib', 'session-lock.ts'));
const authSrc = read(path.join(SRC, 'lib', 'auth.ts'));
ok(/touchActivityNow/.test(sessionLockSrc) && /forceSet\(KEY\(userId\)/.test(sessionLockSrc),
  'لمس و پاک‌سازی قفل هنگام ورود با نوشتن اجباری (retry) انجام می‌شود');
ok(/currentSessionAgeMinutes/.test(authSrc) && /healFreshSessionActivity/.test(authSrc),
  'عمر نشست از sessions.createdAt خوانده و ترمیم نشست تازه در auth هست');
ok(/createdAt: timestamp\('createdAt'\)\.notNull\(\)\.defaultNow\(\)/.test(read(path.join(SRC, 'db', 'schema.ts'))),
  'ستون sessions.createdAt در اسکیما هست');
ok(existsSync(path.join(ROOT, 'drizzle', '0185_sessions_created_at.sql'))
  && /0185_sessions_created_at/.test(read(path.join(ROOT, 'drizzle', 'meta', '_journal.json'))),
  'مهاجرت ۰۱۸۵ و ورودهٔ journal آن موجود است');
for (const lf of ['admin', 'professor', 'student', 'group-manager', 'proctor']) {
  ok(/healFreshSessionActivity\(user\.id, lockMin\)/.test(read(path.join(SRC, 'app', lf, 'layout.tsx'))),
    `layout ${lf} پیش از ارزیابی قفل نشست تازه را ترمیم می‌کند`);
}
ok(/logReauthExpiry\('admin'/.test(read(path.join(SRC, 'app', 'admin', 'layout.tsx'))),
  'انقضای reaauth با لاگ پاک‌سازی‌شده ثبت می‌شود');

console.log('\n— موج پوشش جدول‌ها و کارتابل استاد (دو ایجنت) —');
const profDashSrc = read(path.join(SRC, 'app', 'professor', 'page.tsx'));
ok(/وظیفهٔ بعدی/.test(profDashSrc) && /listInboxForUser/.test(profDashSrc) && /runningSession/.test(profDashSrc),
  'کارتابل استاد وظیفهٔ بعدی (کلاس زنده ← پیام خوانده‌نشده) دارد');
ok(/min-h-\[44px\]/.test(read(path.join(SRC, 'app', 'student', 'StudentNav.tsx'))),
  'ردیف‌های شیت و راهنمای موبایل دانشجو کف ۴۴px دارند');
const portalNavSrc = read(path.join(SRC, 'components', 'portal', 'PortalNav.tsx'));
ok(!/DensityToggle/.test(portalNavSrc) && !/DensityToggle/.test(read(path.join(SRC, 'app', 'admin', 'AdminNav.tsx'))),
  'تاگل تراکم عمداً فقط در سایدبار مدیریت هست؛ در فوتر مشترک پرتال‌ها نیست (تصمیم محصولی)');
for (const [tf, tl] of [
  ['finance/FinanceTable.tsx', 'مالی'],
  ['staff/StaffTable.tsx', 'کارکنان'],
  ['exams/ExamPlanningClient.tsx', 'برنامه‌ریزی آزمون'],
  ['terms/TermsClient.tsx', 'نیمسال‌ها'],
  ['class-sessions/ClassSessionsClient.tsx', 'جلسات کلاس'],
  ['edu-expert-assign/EduExpertAssignClient.tsx', 'کارشناس آموزش'],
  ['schedule-conflicts/ScheduleConflictsClient.tsx', 'تداخل برنامه'],
] as const) {
  const tsrc = read(path.join(SRC, 'app', 'admin', tf));
  ok(/dt-head/.test(tsrc) && /<caption className="sr-only">/.test(tsrc) && /dir="auto"/.test(tsrc),
    `جدول ${tl} سرستون چسبان + caption + dir=auto دارد`);
}
const examPlanSrc = read(path.join(SRC, 'app', 'admin', 'exams', 'ExamPlanningClient.tsx'));
ok(((examPlanSrc.match(/<caption className="sr-only">/g) ?? []).length) >= 3,
  'هر سه جدول برنامه‌ریزی آزمون (سشن/دروس/رادار) caption دارند');
const studentsMgrSrc = read(path.join(SRC, 'app', 'admin', 'students', 'StudentsManagerClient.tsx'));
ok(/کارنامهٔ دانشجو/.test(studentsMgrSrc) && /فهرست استادان و کارکنان/.test(studentsMgrSrc)
  && /سوابق تغییرات نمرات دانشجو/.test(studentsMgrSrc),
  'جدول‌های ثانویهٔ مدیریت دانشجویان (کارنامه/کارکنان/ممیزی) caption و سرستون چسبان دارند');
const loginCardSrc = read(path.join(SRC, 'app', 'login', 'LoginCard.tsx'));
ok(/attempt < 2/.test(loginCardSrc) && /setTimeout\(r, 2500\)/.test(loginCardSrc),
  'ارسال کد ورود روی خطای ارتباط یک بار با مکث خودکار تلاش مجدد می‌کند');
const pollWorkerSrc = read(path.join(SRC, 'lib', 'messenger-poll-worker.ts'));
ok(!/catch\(\(\) => instanceId\)/.test(pollWorkerSrc),
  'پولر پیام‌رسان هنگام خطای Redis مالکیت قفل را فرض نمی‌کند (ضد getUpdates ‏409 دوپولر)');

console.log('\n— یکسان‌سازی الگوی موبایل کارتابل‌ها (استاد/دانشجو/مدیریت) —');
const pillRe = /fixed top-3 right-3[^"]*min-h-\[44px\][^"]*px-3 py-2/;
ok(pillRe.test(studentNavSrc) && pillRe.test(professorNavSrc) && pillRe.test(adminNavSrc),
  'دکمهٔ شناور «منو» در هر سه کارتابل یک شکل است (قرص بالا-راست)');
ok(!/باز کردن منوی کامل/.test(studentNavSrc),
  '«منو» از نوار پایین دانشجو حذف شده (فقط دکمهٔ شناور)');
ok(/items-stretch/.test(studentNavSrc) && /items-stretch/.test(professorNavSrc),
  'هندسهٔ نوار پایین دانشجو و استاد یکی است');
ok(/<p className="font-extrabold[^"]*">منوی استاد<\/p>/.test(professorNavSrc) === false
  && /<p className="font-extrabold[^"]*">منوی دانشجو<\/p>/.test(studentNavSrc) === false
  && !/aria-label="بستن منو"/.test(professorNavSrc)
  && !/aria-label="بستن منو"/.test(studentNavSrc)
  && !/aria-label="بستن منو"/.test(adminNavSrc),
  'هدر شیت استاد/دانشجو/مدیریت عنوان و دکمهٔ × جداگانه ندارد؛ همان دکمهٔ سه‌خطِ شناور می‌ماند و با لمس دوباره می‌بندد');
ok(/fixed top-3 right-3 z-\[70\]/.test(studentNavSrc) && /fixed top-3 right-3 z-\[70\]/.test(professorNavSrc)
  && /fixed top-3 right-3 z-\[70\]/.test(adminNavSrc)
  && /setOpen\(o => !o\)/.test(studentNavSrc) && /setOpen\(o => !o\)/.test(professorNavSrc)
  && /setOpen\(o => !o\)/.test(adminNavSrc)
  && /aria-label=\{open \? 'بستن منو'/.test(studentNavSrc)
  && /aria-label=\{open \? 'بستن منو'/.test(professorNavSrc)
  && /aria-label=\{open \? 'بستن منو'/.test(adminNavSrc),
  'تریگر شناور «منو» بالای شیت باز می‌ماند (z-[70])، تاگل می‌شود و برچسبش با وضعیت باز/بسته عوض می‌شود');
ok(/پرتکرارها/.test(studentNavSrc) && /پرتکرارها/.test(adminNavSrc) && /پرتکرارها/.test(professorNavSrc)
  && /PINNED_QUICK/.test(studentNavSrc) && /PINNED_QUICK/.test(adminNavSrc)
  && /grid grid-cols-5 gap-1\.5/.test(studentNavSrc) && /grid grid-cols-5 gap-1\.5/.test(adminNavSrc)
  && /pinnedHrefSet/.test(studentNavSrc),
  'ردیف «پرتکرارها» با کاشی‌های یکسان در شیت استاد/دانشجو/مدیریت هست و در دانشجو از فهرست گروه‌ها حذف شده است');
ok(/top-0 inset-x-0/.test(adminNavSrc) && /rounded-b-3xl/.test(adminNavSrc)
  && !/absolute top-0 right-0 h-full w-80/.test(adminNavSrc),
  'منوی مدیریت در موبایل شیت پایین است (نه کشوی راست)؛ دسکتاپ سایدبار می‌ماند');
const adminLayoutSrc2 = read(path.join(SRC, 'app', 'admin', 'layout.tsx'));
const studentLayoutSrc2 = read(path.join(SRC, 'app', 'student', 'layout.tsx'));
const professorLayoutSrc2 = read(path.join(SRC, 'app', 'professor', 'layout.tsx'));
ok(/mobileTools/.test(adminNavSrc) && /mobileTools=\{headerSwitchers\}/.test(adminLayoutSrc2),
  'سوییچرهای مدیریت در موبایل داخل شیت‌اند');
ok(/className="hidden lg:flex shrink-0 items-center gap-0\.5/.test(studentLayoutSrc2)
  && ((adminLayoutSrc2.match(/hdr-controls[^"]*hidden/g) ?? []).length) >= 2
  && /hdr-controls hidden lg:flex/.test(professorLayoutSrc2),
  'ابزارهای هدر روی موبایل پنهان‌اند (الگوی استاد) در هر سه کارتابل؛ هدر فقط هویت');
ok(/w-20 shrink-0 lg:hidden/.test(studentLayoutSrc2) && /w-20 shrink-0 lg:hidden/.test(professorLayoutSrc2),
  'جای دکمهٔ شناور «منو» در هدر دانشجو و استاد رزرو شده (بدون هم‌پوشانی با هویت)');

console.log('\n— همسان‌سازی موبایل همهٔ کارتابل‌ها (مدیرگروه/مراقب/دانش‌آموخته + سطوح عمومی) —');
const mobilePortalNavSrc = read(path.join(SRC, 'components', 'portal', 'MobilePortalNav.tsx'));
ok(/fixed top-3 right-3/.test(mobilePortalNavSrc) && /useFocusTrap/.test(mobilePortalNavSrc)
  && /top-0 inset-x-0/.test(mobilePortalNavSrc),
  'منوی موبایل مشترک (شناور قرصی + شیت پایین + دام فوکوس) برای کارتابل‌های بدون الگو هست');
ok(/fixed top-3 right-3 z-\[70\]/.test(mobilePortalNavSrc)
  && /aria-label=\{open \? 'بستن منو'/.test(mobilePortalNavSrc)
  && !/aria-label="بستن منو"/.test(mobilePortalNavSrc),
  'تریگر منوی مشترک بالای شیت می‌ماند و با لمس دوباره می‌بندد؛ هدر شیت × جداگانه ندارد');
const gmNavSrc = read(path.join(SRC, 'app', 'group-manager', 'GroupManagerNav.tsx'));
ok(/پرتکرارها/.test(mobilePortalNavSrc) && /pinned\?:/.test(mobilePortalNavSrc) && /pinnedHrefSet/.test(mobilePortalNavSrc)
  && /grid grid-cols-5 gap-1\.5/.test(mobilePortalNavSrc)
  && /pinned=\{PINNED_QUICK\}/.test(gmNavSrc),
  'پوستهٔ مشترک از «پرتکرارها» پشتیبانی می‌کند و مدیرگروه آن را با همان کاشی‌های یکسان پر می‌کند');
ok(/بیشتر/.test(mobilePortalNavSrc) && /bottomHrefSet/.test(mobilePortalNavSrc)
  && /بیشتر/.test(adminNavSrc) && /bottomGroups/.test(adminNavSrc),
  'نوار پایین مدیرگروه/مراقب/دانش‌آموخته و مدیریت هم «بیشتر» دارد و شیت را به مقاصد باقی‌مانده محدود می‌کند (P1-1)');
const gmLayoutSrc3 = read(path.join(SRC, 'app', 'group-manager', 'layout.tsx'));
const proctorLayoutSrc3 = read(path.join(SRC, 'app', 'proctor', 'layout.tsx'));
const alumniLayoutSrc3 = read(path.join(SRC, 'app', 'alumni', 'layout.tsx'));
ok(/<MobilePortalNav/.test(gmLayoutSrc3) || /<GroupManagerNav/.test(gmLayoutSrc3),
  'مدیرگروه به منوی موبایل مشترک وصل است');
ok(/<MobilePortalNav/.test(proctorLayoutSrc3) && /<MobilePortalNav/.test(alumniLayoutSrc3),
  'مراقب و دانش‌آموخته هم منوی موبایل مشترک دارند');
ok(/w-20 shrink-0 lg:hidden/.test(gmLayoutSrc3) && /w-20 shrink-0 lg:hidden/.test(proctorLayoutSrc3)
  && /w-20 shrink-0 lg:hidden/.test(alumniLayoutSrc3),
  'رزرو جای دکمهٔ شناور در هدر هر سه کارتابل هست');
ok(/hidden flex-wrap items-center gap-1\.5 lg:flex/.test(gmLayoutSrc3)
  && /hidden flex-wrap items-center gap-2 lg:flex/.test(proctorLayoutSrc3)
  && /hidden flex-wrap items-center gap-2 lg:flex/.test(alumniLayoutSrc3),
  'ابزارهای هدر مدیرگروه/مراقب/دانش‌آموخته روی موبایل در شیت‌اند');
ok(/min-h-\[44px\][^"]*lg:min-h-0/.test(read(path.join(SRC, 'app', 'applicant', 'AccessForms.tsx'))),
  'اهداف لمسی فرم‌های عمومی داوطلب روی موبایل ۴۴px هستند');
ok(/text-xs[^"]*lg:text-3xs/.test(read(path.join(SRC, 'app', 'verify', '[code]', 'page.tsx'))),
  'برچسب‌های دادهٔ استعلام روی موبایل ۱۲px هستند (دسکتاپ دست‌نخورده)');

console.log('\n— جداول موبایل (جلوگیری از تکرار جدول دسکتاپ + کارت) —');
const studentsMgrSrcMobile = read(path.join(SRC, 'app', 'admin', 'students', 'StudentsManagerClient.tsx'));
ok(/mc-desktop overflow-x-auto[^\n]*\n\s*<table[^\n]*rt rt--scroll/.test(studentsMgrSrcMobile),
  'جدول اصلی دانشجویان روی موبایل پنهان است (mc-desktop) و کارت موبایل تنها نمای موبایل است');
ok((studentsMgrSrcMobile.match(/<MobileCardList/g) || []).length >= 2,
  'لیست دانشجویان و فهرست اساتید هر دو نمای کارت موبایل دارند');
const rosterTabSrc = read(path.join(SRC, 'app', 'professor', 'grades', 'components', 'RosterTab.tsx'));
ok(/hidden md:block overflow-x-auto/.test(rosterTabSrc) && /rt rt--scroll/.test(rosterTabSrc) && /md:hidden/.test(rosterTabSrc),
  'جدول دسکتاپ ورود نمره روی موبایل پنهان است و کارت موبایل تنها نمای موبایل است (بدون تکرار ورود نمره)');
const verifyDocSrc = read(path.join(SRC, 'app', 'verify', 'document', '[hash]', 'page.tsx'));
ok(/<dl[\s>]/.test(verifyDocSrc) && !/<table[^>]*\brt\b/.test(verifyDocSrc),
  'صفحهٔ تأیید سند به‌جای جدول بدون thead از dl واکنش‌گرا استفاده می‌کند');

console.log('\n— باقیمانده‌های P0 (تب فعال، هدف لمسی، کارت حضور، اسکرول تک) —');
const navActiveFiles: [string, string][] = [
  ['StudentNav.tsx', read(path.join(SRC, 'app', 'student', 'StudentNav.tsx'))],
  ['ProfessorNav.tsx', read(path.join(SRC, 'app', 'professor', 'ProfessorNav.tsx'))],
  ['PortalNav.tsx', read(path.join(SRC, 'components', 'portal', 'PortalNav.tsx'))],
  ['MobilePortalNav.tsx', read(path.join(SRC, 'components', 'portal', 'MobilePortalNav.tsx'))],
  ['AdminNav.tsx', read(path.join(SRC, 'app', 'admin', 'AdminNav.tsx'))],
];
for (const [name, src] of navActiveFiles) {
  ok(/startsWith\([^)]*\+ '\/'\)/.test(src) && !/startsWith\((href|it\.href|n\.href)\)/.test(src),
    `${name}: تطابق تب فعال بخشی است (با اسلش) تا دو تب هم‌زمان فعال نشوند (P0-1)`);
}
ok(/@media screen and \(max-width: 768px\)[\s\S]*table\.rt button,[\s\S]*min-height: 44px/.test(mobileTables),
  'کارت‌های موبایل جداول کف هدف لمسی ۴۴px دارند (P0-2؛ فقط صفحه، چاپ دست‌نخورده)');
ok(((qrPage.match(/min-h-\[44px\][\s\S]{0,260}ثبت حضور/g) || []).length) >= 2,
  'دکمه‌های «ثبت حضور» صفحهٔ QR دست‌کم ۴۴px بلندا دارند (P0-2)');
ok(((qrPage.match(/<summary className="cursor-pointer list-none flex min-h-\[44px\]/g) || []).length) >= 2,
  'سرفصل‌های بازشوندهٔ صفحهٔ QR هدف لمسی ۴۴px دارند (P0-2)');
const profAttSrc = read(path.join(SRC, 'app', 'professor', 'attendance', 'ProfessorAttendanceClient.tsx'));
ok(/نمای موبایل «همهٔ جلسات»/.test(profAttSrc) && /space-y-3 md:hidden/.test(profAttSrc)
  && /openAllSession\(r\.offeringId, r\.sessionNo\)/.test(profAttSrc),
  'نمای «همهٔ جلسات» حضور استاد در موبایل کارت لمسی دارد، نه جدول پنهان (P0-4)');
for (const portal of ['student', 'professor', 'group-manager', 'proctor', 'alumni']) {
  const layoutSrc = read(path.join(SRC, 'app', portal, 'layout.tsx'));
  ok(!/overflow-y-auto/.test(layoutSrc) && /overflow-x-hidden/.test(layoutSrc),
    `پوستهٔ ${portal}: اسکرول عمودی فقط صفحه است و ناوبری گم نمی‌شود (P0-5)`);
}
ok(!/text-xs/.test(attemptRunner),
  'AttemptRunner: هیچ متن ۱۲px در جریان آزمون نمانده است (P0-E1)');


console.log('\n— P2-2 دسکتاپ (caption/scope جدول‌ها + ارقام جدولی) —');
{
  const req = createRequire(import.meta.url);
  const tsmod = req('typescript');
  let tableCount = 0;
  let captionMissing = 0;
  let thMissing = 0;
  for (const f of tsxFiles) {
    const src = read(f);
    if (!src.includes('<table') && !src.includes('<th')) continue;
    const sf = tsmod.createSourceFile(f, src, tsmod.ScriptTarget.Latest, true, tsmod.ScriptKind.TSX);
    const stack = [sf];
    while (stack.length) {
      const n = stack.pop();
      if (tsmod.isJsxElement(n)) {
        const tag = n.openingElement.tagName.getText();
        if (tag === 'table') {
          tableCount++;
          const hasCaption = n.children.some((c: any) => tsmod.isJsxElement(c) && c.openingElement.tagName.getText() === 'caption');
          if (!hasCaption) captionMissing++;
        }
        if (tag === 'th') {
          const hasScope = n.openingElement.attributes.properties.some((p: any) => tsmod.isJsxAttribute(p) && p.name.getText() === 'scope');
          if (!hasScope) thMissing++;
        }
      } else if (tsmod.isJsxSelfClosingElement(n)) {
        const tag = n.tagName.getText();
        if (tag === 'th') {
          const hasScope = n.attributes.properties.some((p: any) => tsmod.isJsxAttribute(p) && p.name.getText() === 'scope');
          if (!hasScope) thMissing++;
        }
      }
      tsmod.forEachChild(n, (c: any) => { stack.push(c); });
    }
  }
  ok(captionMissing === 0, `همهٔ جدول‌های TSX دارای <caption> هستند (${tableCount} جدول)`);
  ok(thMissing === 0, `همهٔ th های TSX دارای scope هستند`);
  ok(/font-variant-numeric:\s*tabular-nums/.test(globals), 'جدول‌ها ارقام tabular-nums دارند (P2-2)');
}

// ── P0 موبایل: جریان آزمون و ورودی مرکز اعلان (نقشهٔ موبایل) ──
console.log('\n— P0 موبایل (آزمون و اعلان) —');
{
  const studentNav = read(path.join(SRC, 'app', 'student', 'StudentNav.tsx'));
  const professorNav = read(path.join(SRC, 'app', 'professor', 'ProfessorNav.tsx'));
  const examsClient = read(path.join(SRC, 'app', 'student', 'online-exams', 'StudentExamsClient.tsx'));
  const examGuard = read(path.join(SRC, 'app', 'student', 'online-exams', 'attempt', '[attemptId]', 'ExamGuard.tsx'));
  const bell = read(path.join(SRC, 'components', 'notifications', 'NotificationBell.tsx'));

  // P0-2: در مسیر تلاش آزمون قرص «منو» و نوار پایین پنهان‌اند
  ok(studentNav.includes("pathname.startsWith('/student/online-exams/attempt/')")
    && /\{!inExamAttempt && \(/.test(studentNav),
    'StudentNav قرص منو و نوار پایین را در مسیر تلاش آزمون پنهان می‌کند (P0-2)');
  ok(/min-h-\[44px\]/.test(examGuard) && examGuard.includes('تمام‌صفحه'),
    'دکمهٔ تمام‌صفحهٔ نوار نظارت کف ۴۴px دارد (P0-2/P0-3)');

  // P0-3: کف ۴۴px دکمه‌های شروع آزمون و مودال اعتراض
  const c44 = (examsClient.match(/min-h-\[44px\]/g) ?? []).length;
  ok(c44 >= 4, `دکمه‌های شروع/آماده‌سازی و ارسال/انصراف اعتراض کف ۴۴px دارند (${c44} مورد)`);

  // P0-4: ورودی زنگ اعلان در شیت هر دو کارتابل + هدف لمسی ۴۴px
  ok(/NotificationBell variant="panel"/.test(studentNav), 'شیت موبایل دانشجو ردیف زنگ اعلان دارد (P0-4)');
  ok(/NotificationBell variant="panel"/.test(professorNav), 'شیت موبایل استاد ردیف زنگ اعلان دارد (P0-4)');
  ok(/variant=\{?['"]?panel/.test(bell) && /h-11 w-11/.test(bell), 'variant پنل زنگ، قاب هدف لمسی ۴۴px دارد (P0-4)');
}

// ── درخواست‌های زندهٔ UX کاربر (حضور و غیاب، برنامهٔ هفتگی، آزمون آنلاین) ──
console.log('\n— درخواست‌های زندهٔ UX —');
{
  const attendance = read(path.join(SRC, 'app', 'professor', 'attendance', 'ProfessorAttendanceClient.tsx'));
  const schedule = read(path.join(SRC, 'app', 'professor', 'schedule', 'ProfessorScheduleClient.tsx'));
  const professorLayout = read(path.join(SRC, 'app', 'professor', 'layout.tsx'));
  const professorNav = read(path.join(SRC, 'app', 'professor', 'ProfessorNav.tsx'));
  const adminExams = read(path.join(SRC, 'app', 'admin', 'online-exams', 'page.tsx'));

  // ۱) پیش‌فرض مرتب‌سازی فهرست دانشجویان: نام خانوادگی (نه ردیف)
  ok(/useState<RosterSortKey>\('NAME'\)/.test(attendance),
    'پیش‌فرض مرتب‌سازی فهرست حضور و غیاب، نام خانوادگی است');
  // ۲) شیت منوی استاد از بالا باز می‌شود
  ok(/absolute top-0 inset-x-0[\s\S]{0,80}rounded-b-3xl/.test(professorNav ?? read(path.join(SRC, 'app', 'professor', 'ProfessorNav.tsx'))),
    'شیت منوی استاد از بالای صفحه باز می‌شود');
  // ۳) تفکیک رنگی روزها در فهرست روزانهٔ موبایل
  ok(/DAY_ACCENTS/.test(schedule) && /acc\.band/.test(schedule),
    'فهرست روزانهٔ موبایل برنامهٔ هفتگی نوار رنگی هر روز را دارد');
  // ۴) عنوان درس در موبایل به حضور و غیاب همان درس لینک است
  ok(/href=\{`\/professor\/attendance\?offeringId=\$\{it\.id\}`\}/.test(schedule),
    'عنوان درس در فهرست موبایل به صفحهٔ حضور و غیاب همان درس لینک است');
  // ۵/۶) زیرنویس و ردیف «برنامه آموزشی مصوب» در موبایل پنهان، در چاپ حاضر
  ok(/hidden md:block print:block/.test(schedule) && schedule.includes('شامل شماره کلاس'),
    'زیرنویس جدول در موبایل پنهان و در دسکتاپ/چاپ حاضر است');
  ok(/hidden md:flex items-center gap-2 mb-1 print:flex/.test(schedule),
    'ردیف «برنامه آموزشی مصوب» در موبایل پنهان و در دسکتاپ/چاپ حاضر است');
  // ۷) لینک بازگشت به کارتابل استاد (فقط موبایل) کامل حذف شده است
  ok(!professorLayout.includes('BackToDashboard'),
    'لینک «بازگشت به کارتابل استاد» از layout استاد حذف شده است');
  // ۸) سه دکمهٔ سرصفحه در موبایل یک ردیف سه‌ستونه با برچسب کوتاه
  ok(/grid w-full grid-cols-3 gap-2 print:hidden sm:flex/.test(schedule)
    && schedule.includes('sm:hidden">حضور و غیاب<'),
    'سه دکمهٔ سرصفحه در موبایل برچسب کوتاه و چیدمان سه‌ستونه دارند');
  // ۹) جدول /admin/online-exams در موبایل با کارت جایگزین می‌شود
  ok(/className="mc-desktop /.test(adminExams) && /className="mc-list"/.test(adminExams),
    'جدول آزمون آنلاین ادمین mc-desktop و کارت جایگزین mc-list دارد');
  ok(/const faNum =/.test(adminExams), 'صفحهٔ آزمون آنلاین ادمین helper ارقام فارسی دارد');

  // ۱۰) فهرست «همهٔ جلسات» پایین صفحهٔ حضور و غیاب: گروه‌های درس بر اساس نام مرتب‌اند
  const sessionFilters = (attendance.match(/\.filter\(o => o\.sessions\.some\(s => s\.sessionDate\)\)/g) ?? []).length;
  ok(/allSessionCourses\s*=\s*useMemo/.test(attendance)
    && /normalizeRosterText\(a\.title\)\.localeCompare\(normalizeRosterText\(b\.title\), 'fa'\)/.test(attendance)
    && sessionFilters === 1
    && (attendance.match(/\{allSessionCourses\s*\n\s*\.map\(o => \{/g) ?? []).length === 2,
    `گروه‌های درسِ فهرست «همهٔ جلسات» بر اساس نام درس مرتب می‌شوند (هر دو نمای دسکتاپ و موبایل؛ فیلتر باقی‌مانده: ${sessionFilters})`);

  // ۱۱) جدول «فهرست تفکیکی دروس» در موبایل پنهان و کارت جایگزین با سه دکمهٔ عملیات
  ok(/className="mc-desktop overflow-x-auto"/.test(schedule), 'جدول تفکیکی دروس در موبایل با mc-desktop پنهان می‌شود');
  const mcListBlock = schedule.slice(schedule.indexOf('className="mc-list"'));
  ok(mcListBlock.includes('className="mc-card"')
    && mcListBlock.includes('/professor/attendance?offeringId=${item.id}')
    && mcListBlock.includes('/professor/grades?offeringId=${item.id}')
    && mcListBlock.includes('/professor/lesson-plan/${item.id}'),
    'کارت جایگزین موبایل، سه دکمهٔ حضور و غیاب/ثبت نمره/طرح درس را دارد');

  // ۱۲) برگهٔ چاپی ماتریس از فهرست/مرتب‌سازی فعلیِ بالای صفحه پیروی می‌کند
  const matrixSheet = read(path.join(SRC, 'app', 'professor', 'attendance', 'AttendanceMatrixSheet.tsx'));
  ok(/students\s*\?\s*:\s*StudentInfo\[\]/.test(matrixSheet)
    && /const list = students \?\? offering\.students/.test(matrixSheet)
    && (attendance.match(/students=\{visibleStudents\}/g) ?? []).length === 1
    && /totalStudents=\{currentOffering\.students\.length\}/.test(attendance),
    'برگهٔ چاپی ماتریس حضور، از ترتیب/فیلتر فعلیِ فهرست دانشجویان پیروی می‌کند');

  // ۱۳) دکمهٔ وضعیت در فهرست کارتی موبایل: متن = وضعیت فعلی (نه اقدام بعدی)
  ok(/ROSTER_STATUS_UI/.test(attendance)
    && /\{ui\.label\}/.test(attendance)
    && /\{isAbsent \? 'حاضر' : 'غایب'\}/.test(attendance) === false,
    'متن دکمهٔ وضعیت موبایل، وضعیتِ ثبت‌شدهٔ فعلی را نشان می‌دهد و رنگ هم همان وضعیت است');

  // ۱۴) شمارهٔ ردیف = موقعیت بصری پس از مرتب‌سازی/جست‌وجو (هم موبایل، هم دسکتاپ)
  ok((attendance.match(/visibleStudents\.map\(\(st, i\) => \{/g) ?? []).length === 2
    && /const rowNo = i \+ 1;/.test(attendance)
    && !/rosterBaseOrder\.get\(st\.id\)/.test(attendance),
    'شمارهٔ ردیف بعد از مرتب‌سازی «نام» با ترتیب بصری می‌خواند (موبایل و دسکتاپ)');

  // ۱۵) متن دکمهٔ صفحهٔ حضور پیشنهادی استاد
  const availability = read(path.join(SRC, 'app', 'professor', 'availability', 'ProfessorAvailabilityClient.tsx'));
  ok(availability.includes('ثبت ساعات حضور پیشنهادی')
    && !availability.includes('ثبت ماتریس ساعات حضور (پایگاه داده)'),
    'دکمهٔ صفحهٔ حضور پیشنهادی، برچسب «ثبت ساعات حضور پیشنهادی» دارد');
}

// ── انسجام P0 دسکتاپ (نقشهٔ اصلاح گزارش دسکتاپ؛ گاردهای «وجود» این‌ها را نمی‌گرفتند) ──
console.log('\n— انسجام P0 دسکتاپ —');
{
  // P0-2: فقط یک DensityToggle، با کلید و ویژگیِ واحد
  const densityFiles: string[] = [];
  const findDensity = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) findDensity(p);
      else if (name === 'DensityToggle.tsx') densityFiles.push(path.relative(ROOT, p).split(path.sep).join('/'));
    }
  };
  findDensity(SRC);
  ok(densityFiles.length === 0,
    `هیچ DensityToggle در کد نیست — دکمهٔ تراکم کامل حذف شد (${densityFiles.join('، ')})`);
  ok(!/html\[data-density/.test(globals), 'قاعدهٔ مردهٔ html[data-density] در globals.css حذف شده است (P0-2)');
  const adminLayout = read(path.join(SRC, 'app', 'admin', 'layout.tsx'));
  ok(!/DensityToggle/.test(adminLayout), 'سربرگ مدیریت دکمهٔ تراکم ندارد (حذف محصولی)');
  ok(!existsSync(path.join(SRC, 'components', 'ui', 'DensityToggle.tsx')), 'فایل DensityToggle وجود ندارد (حذف کامل)');

  // P0-1: آفست سرستون چسبان از توکن ارتفاع سربرگ، نه top: 0
  const dtHead = globals.match(/\.dt-head thead th\s*\{[^}]*\}/)?.[0] ?? '';
  ok(/top:\s*var\(--app-header-h\)/.test(dtHead), 'سرستون چسبان dt-head از توکن --app-header-h می‌خواند، نه top: 0 (P0-1)');
  const accountingSrc = read(path.join(SRC, 'app', 'admin', 'accounting', 'AccountingClient.tsx'));
  ok(!/<thead[^>]*\bsticky\b/.test(accountingSrc), 'جداول حسابداری سازوکار چسبانی موازی درون‌خطی ندارند (P0-1)');

  // P0-3: ظرف rt-wrap جدول‌های دارای سرستون چسبان در دسکتاپ ظرف اسکرول نیست
  const mobileTables = read(path.join(SRC, 'styles', 'mobile-tables.css'));
  ok(/\.rt-wrap:has\(>\s*\.dt-head\)\s*\{[^}]*overflow:\s*visible/.test(mobileTables),
    'rt-wrap برای جدول‌های dt-head در دسکتاپ overflow: visible دارد تا سرستون بچسبد (P0-3)');

  // موبایل: هدرهای فرعیِ صفحه اسکرول را نمی‌گیرند و روی محتوا شناور نمی‌مانند
  // (گزارش کاربر: هیرو تقریباً کل صفحهٔ موبایل را می‌گرفت و جدول زیر صفحه می‌افتاد)
  const panelHeroSrc = read(path.join(SRC, 'components', 'PanelHero.tsx'));
  ok(/grid-cols-3/.test(panelHeroSrc) && !/col-span-2/.test(panelHeroSrc)
    && /hidden[^"]*sm:block/.test(panelHeroSrc),
    'PanelHero در موبایل فشرده است: آمار سه‌تاییِ تک‌ردیفه بدون ستونِ دوبل، با زیرعنوانِ پنهان در موبایل');
  const stickyIdentitySrc = read(path.join(SRC, 'app', 'admin', 'students', 'profile', 'StickyIdentityHeader.tsx'));
  ok(/lg:sticky/.test(stickyIdentitySrc) && !/className="sticky /.test(stickyIdentitySrc),
    'نوار هویت پرونده در موبایل چسبان نیست (فقط lg) تا روی فرم شناور نماند');
  const reportsSrcMobile = read(path.join(SRC, 'app', 'admin', 'reports', 'ReportsClient.tsx'));
  ok(/lg:sticky lg:top-\[var\(--app-header-h\)\]/.test(reportsSrcMobile),
    'نوار عملیات گزارش‌ها در موبایل چسبان نیست (فقط lg)');
  ok(/max-width:\s*1023\.98px[\s\S]*thead\.sticky[\s\S]*position:\s*static/.test(mobileTables),
    'سرستون‌های دستیِ چسبان جداول در کمتر از lg غیرچسبان می‌شوند تا زیر هدر پرتال خفه/شناور نشوند');

  // P0-4: فقط یک قاعدهٔ کف تایپوگرافی (بدون !important موازی)
  const floors = globals.match(/@media[^{]*min-width:\s*1024px[^{]*\{[\s\S]*?text-(2xs|3xs)[\s\S]*?\n\}/g) ?? [];
  ok(/\.app-page \.text-2xs/.test(globals) && !/text-3xs\s*\{[^}]*!important/.test(globals),
    `تنها یک قاعدهٔ کف تایپوگرافی باقی است (P0-4؛ بلوک‌های موازی: ${floors.length})`);
}

// ── متن مخدوش (mojibake): «????» یا U+FFFD جای متن فارسی ──
// ریشهٔ باگ: چند کامیت متن فارسی را با تبدیل lossy ذخیره کردند (هر کاراکتر
// غیر-ASCII ⇒ `؟`)؛ بدون این گارد دوباره بی‌صدا برمی‌گردد.
console.log('\n— متن مخدوش (mojibake) —');
{
  const bad: string[] = [];
  const scanDir = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) { scanDir(p); continue; }
      if (!/\.(ts|tsx|css|sql)$/.test(name)) continue;
      const src = read(p);
      const rel = path.relative(ROOT, p).split(path.sep).join('/');
      if (src.includes('\uFFFD')) bad.push(`${rel} (U+FFFD)`);
      src.split('\n').forEach((line, i) => {
        if (/\?{3,}/.test(line)) bad.push(`${rel}:${i + 1}`);
      });
    }
  };
  scanDir(SRC);
  scanDir(path.join(ROOT, 'drizzle'));
  ok(bad.length === 0, `هیچ متن مخدوش (???? / U+FFFD) در src و drizzle نیست${bad.length ? ` — ${bad.slice(0, 6).join('، ')}` : ''}`);
}

console.log(`\n${fail === 0 ? '✓' : '✗'} ${pass} قبول / ${fail} رد`);
if (fail > 0) process.exit(1);
