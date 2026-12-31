/**
 * ════════════════════════════════════════════════════════════════════════
 *  استاندارد سراسری «استودیو چاپ» — هیچ چاپی خارج از استودیو نیست
 *
 *  استاندارد جهانی مبنا (قفل‌شده در این تست):
 *    • کاغذ A4 (ISO 216) در 96dpi: افقی ‎1123×794‎ و عمودی ‎794×1123‎
 *    • یک دکمهٔ استاندارد «چاپ» (هدف لمسی ۴۴px، کنتراست AA، پنهان در چاپ)
 *    • نقطهٔ ورود واحد: PrintButton / PrintTranscriptButton / PrintStudio
 *    • پیش‌نمایش با چگالی چاپ (WYSIWYG)؛ زوم برازش‌عرض/برازش‌صفحه/درصدی
 *      و انتخاب جهت کاغذ داخل استودیو (الگوی PDF-viewerهای استاندارد)
 *    • نوار ابزار بدون سرریز افقی از ۳۲۰px (جمع‌شدن گروه‌ها)
 *    • بستن با Esc و تلهٔ فوکوس (useFocusTrap)
 *    • متن صفحه‌نمایشیِ اسناد چاپی با کلاس اختصاصیِ screen (نه print:hidden)
 *      تا پاک‌سازیِ کلونِ استودیو متن را حذف نکند
 *
 *  هر مورد این تست یک «ایراد» کلاس‌بندی‌شده از ممیزی زنده بوده است؛
 *  تغییر رفتار چاپ باید این گیت را سبز نگه دارد.
 * ════════════════════════════════════════════════════════════════════════
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const SRC = path.join(ROOT, 'src');

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); }
};

const walk = (dir: string): string[] => {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
};
const rel = (p: string) => path.relative(SRC, p).replaceAll('\\', '/');
const read = (p: string) => readFileSync(path.join(SRC, p), 'utf8');
const allFiles = walk(SRC);
const allText = allFiles.map((f) => readFileSync(f, 'utf8')).join('\n');

// ── ۱) هیچ window.print() مستقیمی در لایهٔ app نیست ─────────────────────
// مجازها: (الف) onPrint={() => window.print()} روی دکمهٔ استاندارد (ورود از استودیو)،
// (ب) PrintChartButton: تابع چاپ اختصاصیِ چارت که فقط از onPrint استودیو صدا می‌شود.
const appFiles = allFiles.filter((f) => rel(f).startsWith('app/'));
const directPrintViolations: string[] = [];
for (const f of appFiles) {
  const src = readFileSync(f, 'utf8');
  src.split('\n').forEach((line, i) => {
    if (!/window\.print\(\)/.test(line)) return;
    if (/onPrint=\{\(\) => window\.print\(\)\}/.test(line)) return;
    if (rel(f) === 'app/admin/curriculum/components/PrintChartButton.tsx' && /<PrintButton[^>]*onPrint=/.test(src)) return;
    directPrintViolations.push(`${rel(f)}:${i + 1}: ${line.trim().slice(0, 80)}`);
  });
}
ok(directPrintViolations.length === 0, `app: هیچ window.print() مستقیمی نیست (${directPrintViolations.length} مورد)`);
for (const v of directPrintViolations) console.log('     ↳', v);

// چاپ نهایی (گام آخر) فقط در موتورهای مشترک مجاز است
const engineAllow = new Set([
  'components/PrintButton.tsx',
  'components/print/PrintStudio.tsx',
  'components/print-transcript.ts',
  'lib/print-report.ts',
  'lib/report-export-core.ts', // رشتهٔ HTML فایل خروجی دانلودی، نه UI سامانه
]);
const engineViolations = allFiles
  .filter((f) => !rel(f).startsWith('app/') && !engineAllow.has(rel(f)))
  .flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .map((line, i) => (/window\.print\(\)/.test(line) && !line.trim().startsWith('*') && !line.trim().startsWith('//')
      ? `${rel(f)}:${i + 1}` : null))
    .filter(Boolean));
ok(engineViolations.length === 0, `components/lib: window.print فقط در موتورهای مشترک است (${engineViolations.join(', ') || 'بدون تخلف'})`);

// ── ۲) doPrintTranscript فقط از دکمهٔ استاندارد صدا می‌شود ──────────────
const transcriptViolations = allFiles
  .filter((f) => rel(f) !== 'components/PrintTranscriptButton.tsx' && rel(f) !== 'components/print-transcript.ts')
  .flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .map((line, i) => (/doPrintTranscript\(/.test(line) && !line.trim().startsWith('*') && !line.trim().startsWith('//')
      ? `${rel(f)}:${i + 1}` : null))
    .filter(Boolean));
ok(transcriptViolations.length === 0, `doPrintTranscript مستقیم جایی صدا نمی‌شود (${transcriptViolations.join(', ') || 'بدون تخلف'})`);

// ── ۳) دکمهٔ استاندارد: یک مدل، یک استایل، یک رفتار ─────────────────────
const printButton = read('components/PrintButton.tsx');
const transcriptButton = read('components/PrintTranscriptButton.tsx');
for (const [name, src] of [['PrintButton', printButton], ['PrintTranscriptButton', transcriptButton]] as const) {
  ok(/label = 'چاپ'/.test(src), `${name}: برچسب پیش‌فرض «چاپ» است`);
  ok(src.includes('min-h-[44px]') && src.includes('bg-slate-800'), `${name}: هدف لمسی ۴۴px با پس‌زمینهٔ استاندارد`);
  ok(src.includes('print:hidden'), `${name}: دکمه در چاپ پنهان است`);
  ok(/<PrintStudio/.test(src), `${name}: استودیو را باز می‌کند`);
}
ok(printButton.includes("cloneSelector = '.print-area'"), 'PrintButton: ناحیهٔ پیش‌فرض .print-area');
ok(transcriptButton.includes('cloneSelector=".transcript-print-area"'), 'PrintTranscriptButton: ناحیهٔ .transcript-print-area');
ok(/onPrint=\{chosen => doPrintTranscript\(chosen/.test(transcriptButton), 'PrintTranscriptButton: جهت نهایی استودیو به چاپ واقعی می‌رسد');
ok(/allowOrientationToggle/.test(printButton) && /allowOrientationToggle/.test(transcriptButton), 'هر دو دکمه: انتخاب جهت داخل استودیو ممکن است');

// wrapperهای محلی فقط واسطِ کامپوننت مشترک‌اند (منطق چاپِ جدا ندارند)
const wrappers = [
  'app/student/PrintButton.tsx',
  'app/applicant/PrintButton.tsx',
  'app/verify-finance/[token]/PrintButton.tsx',
  'app/verify-enrollment/[token]/PrintButton.tsx',
  'app/admin/weekly-board/PrintButton.tsx',
  'app/admin/documents/print/[kind]/DocPrintButton.tsx',
  'app/admin/graduation/degree-print/[id]/PrintDegreeButton.tsx',
];
for (const w of wrappers) {
  const src = read(w);
  ok(!/window\.print\(\)/.test(src) && /@\/components\/(PrintButton|PrintTranscriptButton)/.test(src), `${w}: واسطِ کامپوننت مشترک است`);
}

// ── ۴) استودیو: کاغذ استاندارد، زوم، ناوبری، بدون سرریز ─────────────────
const studio = read('components/print/PrintStudio.tsx');
ok(/landscape: \{ w: 1123, h: 794 \}/.test(studio) && /portrait: \{ w: 794, h: 1123 \}/.test(studio),
  'استودیو: ابعاد A4 در 96dpi (ISO 216) قفل است');
ok(/const PAGE_MARGIN = 30/.test(studio), 'استودیو: حاشیهٔ ثابت برگه (30px ≈ 8mm)');
// رگرسیون «از ۲» برای پوستر یک‌برگی: padding برگه نباید در ارتفاع محتوا دوباره حساب شود
ok(/getBoundingClientRect\(\)\.height \/ appliedZoom - PAGE_MARGIN \* 2/.test(studio),
  'استودیو: شمارش صفحه padding بالا/پایین برگه را دوباره حساب نمی‌کند');
// رگرسیون زندهٔ «از ۲» هنگام باز شدن/تعویض زوم: ارتفاع محتوا باید با زومِ اعمال‌شدهٔ CSS
// (getComputedStyle(...).zoom) اندازه‌گیری شود، نه زوم هدفِ state که هنوز به DOM نرسیده.
ok(/getComputedStyle\(sheetRef\.current \?\? content\)\.zoom/.test(studio),
  'استودیو: زومِ اعمال‌شدهٔ برگه از CSS خوانده می‌شود (اندازه‌گیری با زوم کهنه اشتباه نمی‌کند)');
// رگرسیون زندهٔ «از ۲»: محتوای کلون بعد از باز شدن می‌رسد؛ باید دوباره اندازه‌گیری شود
ok(/\[children, clonedHtml, open, recompute\]/.test(studio) && /new ResizeObserver\(/.test(studio),
  'استودیو: رسیدن کلون/تغییر ارتفاع محتوا شمارش صفحه را دوباره اندازه می‌گیرد');
ok(/Math\.max\(contentH, 1\) \/ printableH/.test(studio),
  'استودیو: سند بدون اندازه‌گیری/خالی یک صفحه شمرده می‌شود نه دو صفحه');
ok(studio.includes("value=\"fit-width\"") && studio.includes("value=\"fit-page\""), 'استودیو: زوم برازش‌عرض و برازش‌صفحه دارد');
ok(/aria-label="جهت کاغذ"/.test(studio), 'استودیو: انتخاب جهت کاغذ داخل استودیو است');
ok(/useFocusTrap\(dialogRef, open, onClose\)/.test(studio), 'استودیو: تلهٔ فوکوس و بستن با Esc دارد');
// رگرسیون «دکمه‌های زوم کار نمی‌کنند»: ریستِ هنگام بازشدن نباید به recompute وابسته باشد
ok(/setZoomMode\('fit-width'\)[\s\S]*?\}, \[open, orientation\]\);/.test(studio),
  'استودیو: ریستِ شروع فقط با [open, orientation] است (زوم کاربر را برنمی‌گرداند)');
ok(studio.includes('recomputeRef'), 'استودیو: recompute تازه از ref خوانده می‌شود');
// نوار ابزار در عرض کم سرریز نمی‌کند: گروه‌ها روی 560px جمع می‌شوند
ok(studio.includes('min-[560px]:inline-flex') && studio.includes('md:block'),
  'استودیو: نوار ابزار در موبایل جمع‌وجور می‌شود (بدون بیرون‌زدگی)');
ok(studio.includes('print-studio-sheet'), 'استودیو: برگه کلاس print-studio-sheet دارد (چگالی چاپ در پیش‌نمایش)');
// کلون: کلاس ریشه حفظ می‌شود تا قواعد اختصاصی سند (پوستر و…) گم نشود
ok(studio.includes('setClonedClass') && studio.includes('clonedClass'),
  'استودیو: کلاس ریشهٔ ناحیهٔ چاپی در کلون حفظ می‌شود');
ok(/print:!\?block/.test(studio) && studio.includes('prof-print-inner'),
  'استودیو: بخش‌های فقط‌چاپی (hidden print:block) در پیش‌نمایش کلون دیده می‌شوند');

// ── ۵) معماری متنِ چاپیِ جدول هفتگی (علت خالی‌دیدن بلوک‌ها در پیش‌نمایش) ─
const grid = read('app/professor/professor-calendar-grid.tsx');
ok(grid.includes('prof-week-screen'), 'جدول هفتگی: متن صفحه‌نمایشی کلاس prof-week-screen دارد');
ok(!/print:hidden/.test(grid), 'جدول هفتگی: هیچ print:hiddenای نیست تا کلون متن را حذف نکند');
ok(grid.includes('prof-door-card'), 'جدول هفتگی: کارت پوستر سردر کلاس مجزا دارد');
const globals = read('app/globals.css');
ok(/\.prof-week-screen \{ display: none !important; \}/.test(globals),
  'globals: در چاپ واقعی بخش صفحه‌نمایشی کارت پنهان می‌شود');
ok(globals.includes('.print-studio-sheet .prof-cal { --cal-hour: 44px !important; }'),
  'globals: پیش‌نمایش استودیو با چگالی چاپ (سطر 44px) رندر می‌شود — جا شدن در یک صفحه');
ok(globals.includes('.print-studio-sheet .ds-sheet { zoom: 0.9245 !important; width: 297mm !important; height: 210mm !important; max-width: none !important; aspect-ratio: auto !important; }'),
  'globals: پوستر سردر در استودیو با زوم یکنواخت (نه فشردن جعبه) به ارتفاع قابل‌چاپ 734px می‌رسد');
ok(!/height:\s*734px\s*!important/.test(globals),
  'globals: قاعدهٔ قدیمی فشردن جعبهٔ پوستر (height: 734px بدون مقیاس محتوا) حذف شده است');
ok(globals.includes('.print-studio-sheet .prof-cal-b { --cal-row: 66px !important; }')
  && /\.prof-week-print \.prof-cal-b \{[^}]*--cal-row:\s*66px !important/.test(globals)
  && /\.print-studio-sheet \.prof-print-title \{[^}]*font-size:\s*7pt;[^}]*line-height:\s*1\.1;/.test(globals)
  && /\.print-studio-sheet \.prof-print-meta \{[^}]*font-size:\s*5pt;[^}]*line-height:\s*1\.1;/.test(globals)
  && /\.prof-week-print \.prof-print-title \{[^}]*font-size:\s*7pt !important;[^}]*line-height:\s*1\.1 !important;/.test(globals),
  'globals: ارتفاع سطر چاپی جدول هفتگی ۶۶px با فونت فشرده است تا چهار سطر متن کارت بدون بریدگی/هم‌پوشانی در یک برگ جا شود');
ok(/\.print-studio-sheet \.prof-cal,\s*\.print-studio-sheet \.prof-cal-b,\s*\.print-studio-sheet \.prof-week-legend \{[^}]*--header-bg: #fff;[^}]*--header-text: #000;[^}]*\}/.test(globals)
  && /\.print-studio-sheet \.prof-week-legend \{[^}]*--bg-muted: #fff;[^}]*--t-900: #000;[^}]*\}/.test(globals),
  'globals: متغیرهای تم داخل پیش‌نمایش استودیو سفید/مشکی می‌شوند تا قواعد سراسری !important (مثل bg-slate-900) هم روشن چاپ شوند');
ok(/\.print-studio-sheet \.prof-cal-b > \.grid:first-child \{ background: #fff; color: #000; \}/.test(globals)
  && /\.print-studio-sheet \.prof-cal-b > \.grid:not\(:first-child\) > div:first-child \{ background: #fff; color: #000; border-color: #000; \}/.test(globals)
  && /\.print-studio-sheet \.prof-week-card:not\(\.prof-door-card\) \{[^}]*background: #fff;[^}]*\}/.test(globals)
  && /\.print-studio-sheet \.prof-week-legend \.prof-week-badge \{ background: #fff; color: #000; border-color: #000; \}/.test(globals)
  && /\.prof-week-print \.prof-cal-b > \.grid:first-child \{ background: #fff !important; color: #000 !important; \}/.test(globals)
  && /\.prof-week-print \.prof-cal-b \.prof-week-card \{[^}]*background: #ffffff !important;[^}]*\}/.test(globals)
  && /\.prof-week-print \.prof-week-badge \{[^}]*background: #ffffff !important;[^}]*\}/.test(globals),
  'globals: زمینه‌های تیره/رنگی جدول هفتگی (سرستون، برچسب روز، کارت، نشان) در چاپ و پیش‌نمایش استودیو سفید با متن مشکی‌اند (مصرف کم تونر)');
const studentSchedule = read('app/student/schedule/ScheduleClient.tsx');
ok((studentSchedule.match(/showCode=\{false\}/g) ?? []).length >= 2
  && (studentSchedule.match(/showBuilding=\{false\}/g) ?? []).length >= 2,
  'کارتابل دانشجو: هر دو کارت برنامه (صفحه و استودیو) کد درس و دانشکده/ساختمان را نشان نمی‌دهند');
ok(!studentSchedule.includes('it.code') && !studentSchedule.includes('cls.building'),
  'کارتابل دانشجو: کارت‌های موبایل برنامه هم کد درس و دانشکده را نشان نمی‌دهند');
ok(/\.schedule-print-head \{ direction: rtl; color: #000;/.test(globals)
  && /\.schedule-print-head \.schedule-print-logo \{[^}]*width:\s*24pt;[^}]*height:\s*24pt;/.test(globals)
  && /\.schedule-print-head \.schedule-print-title \{[^}]*font-size:\s*9pt;/.test(globals)
  && /\.schedule-print-head \.schedule-print-line \{[^}]*font-size:\s*7\.5pt;/.test(globals)
  && /\.schedule-print-head \.schedule-print-meta \{[^}]*font-size:\s*7pt;/.test(globals),
  'globals: سربرگ برنامهٔ هفتگی در چاپ و پیش‌نمایش استودیو فونت فشرده و ارم دانشگاه ۲۴pt دارد');
ok(studentSchedule.includes('prof-week-print-head schedule-print-head')
  && studentSchedule.includes('<div className="schedule-print-head"')
  && (studentSchedule.match(/className="schedule-print-logo"/g) ?? []).length >= 2
  && studentSchedule.includes('شامل روز و ساعت، استاد و محل کلاس هر درس')
  && !studentSchedule.includes('شماره کلاس فیزیکی و ساختمان'),
  'کارتابل دانشجو: سربرگ چاپ و استودیو فشرده‌اند، ارم دانشگاه در هر دو می‌آید و زیرنویس از ساختمان حرف نمی‌زند');
const studentSchedulePage = read('app/student/schedule/page.tsx');
ok(/getSetting\('UNIVERSITY_LOGO'\)/.test(studentSchedulePage)
  && /studentUniversity\?\.logoUrl[\s\S]{0,120}getSetting\('UNIVERSITY_LOGO'\)/.test(studentSchedulePage),
  'کارتابل دانشجو: نبود لوگوی دانشگاه با تنظیم سراسری UNIVERSITY_LOGO جبران می‌شود');
ok(!studentSchedule.includes('برنامهٔ امتحانات پایان‌نیمسال')
  && !studentSchedule.includes('sortedExams')
  && studentSchedule.includes('تاریخ و ساعت امتحان')
  && studentSchedule.includes('toShamsi(c.exam.examDate)'),
  'کارتابل دانشجو: کارت جداگانهٔ برنامهٔ امتحانات حذف و تاریخ/ساعت امتحان به جدول دروس منتقل شد');

// ── ۶) هر cloneSelector یک هدف واقعی در کد دارد ─────────────────────────
const selectorLiterals = new Set<string>();
for (const f of allFiles) {
  for (const m of readFileSync(f, 'utf8').matchAll(/cloneSelector="([^"]+)"/g)) selectorLiterals.add(m[1]);
}
for (const sel of selectorLiterals) {
  for (const part of sel.split(',').map((s) => s.trim())) {
    const needle = part.startsWith('.') ? part.slice(1) : part.replace(/[[\]]/g, '');
    const occurrences = allText.split(needle).length - 1;
    ok(occurrences >= 2, `هدف سلکتور «${part}» در کد وجود دارد (${occurrences} بار)`);
  }
}

// ── ۷) چاپ گزارش هم از استودیو می‌گذرد و موتور ایزوله‌اش حفظ شده ────────
const reportPrint = read('components/ui/ReportPrint.tsx');
ok(/<PrintStudio/.test(reportPrint) && reportPrint.includes('cloneSelector="[data-rp-template]"'),
  'ReportPrint: پیش‌نمایش از الگوی سند در استودیو است');
ok(reportPrint.includes('printReportDocument(paperOrientation)'),
  'ReportPrint: چاپ واقعی همان موتور ایزوله با جهت انتخاب‌شده در استودیوست');

// ── ۸) تنظیمات سراسری چاپ: کاغذ، جهت، فونت/اندازه و مقیاس چاپ واقعی ──────
const printSettings = read('lib/print-settings.ts');
const transcriptEngine = read('components/print-transcript.ts');
const reportEngine = read('lib/print-report.ts');
ok(/PAPER_SIZES/.test(printSettings) && /A4:/.test(printSettings) && /A3:/.test(printSettings)
  && /A5:/.test(printSettings) && /Letter:/.test(printSettings),
  'print-settings: نقشهٔ کاغذهای A4/A3/A5/Letter تعریف شده است');
ok(/FONT_FAMILIES/.test(printSettings) && /Shabnam/.test(printSettings) && /Sahel/.test(printSettings),
  'print-settings: خانواده‌های فونت (وزیرمتن/شبنم/ساحل/تاهوما) تعریف شده‌اند');
ok(/getActivePrintSettings/.test(printSettings) && /setActivePrintSettings/.test(printSettings)
  && /paperCssSize/.test(printSettings) && /--print-font-scale/.test(printSettings),
  'print-settings: تنظیمات فعال و متغیرهای CSS چاپ (فونت/مقیاس) منتشر می‌شوند');
ok(/printScaleMode/.test(printSettings) && /printScalePercent/.test(printSettings)
  && /--print-scale/.test(printSettings) && /setActivePrintScale/.test(printSettings),
  'print-settings: مقیاس چاپ واقعی (پیش‌فرض/برازش/دلخواه) و متغیر --print-scale دارد');
ok(studio.includes('aria-label="اندازه کاغذ"') && studio.includes('aria-label="جهت کاغذ"'),
  'استودیو: کنترل اندازه و جهت کاغذ دارد');
ok(studio.includes('aria-label="خانواده فونت چاپ"') && studio.includes('aria-label="اندازه قلم (درصد)"'),
  'استودیو: کنترل خانواده و اندازهٔ قلم دارد');
ok(studio.includes('aria-label="حالت مقیاس چاپ"') && studio.includes('aria-label="درصد مقیاس چاپ"')
  && /ref=\{scaleInputRef\}/.test(studio) && /commitPrintScale/.test(studio) && /commitFontSize/.test(studio),
  'استودیو: مقیاس چاپ واقعی (مشابه Chrome) قابل انتخاب/ویرایش است');
ok(studio.includes('value="default"') && studio.includes('value="fit-width"') && studio.includes('برازش با عرض کاغذ'),
  'استودیو: حالت‌های مقیاس چاپ شامل پیش‌فرض و برازش با عرض کاغذ است');
ok(studio.includes("'--print-font-family': fontStack") && studio.includes("'--print-font-scale': fontSize / 100"),
  'استودیو: متغیرهای فونت/مقیاس روی برگهٔ پیش‌نمایش اعمال می‌شوند');
ok(/data-print-scale-root/.test(studio) && /zoom:\s*effectivePrintScale/.test(studio),
  'استودیو: مقیاس چاپ واقعی روی پیش‌نمایش محتوا اعمال می‌شود');
ok(/getActivePrintSettings/.test(transcriptEngine) && /paperCssSize/.test(transcriptEngine),
  'موتور کارنامه: اندازهٔ کاغذ انتخاب‌شده را در @page به کار می‌برد');
ok(/getActivePrintSettings/.test(reportEngine) && /paperDimensionsMm/.test(reportEngine)
  && /--rp-page-w/.test(reportEngine) && /--rp-page-h/.test(reportEngine),
  'موتور گزارش: اندازهٔ کاغذ انتخاب‌شده را در @page و صفحه‌بندی به کار می‌برد');
ok(/font-family:\s*'Shabnam'/.test(globals) && /font-family:\s*'Sahel'/.test(globals),
  'globals: فونت‌های شبنم و ساحل @font-face دارند');
ok(/var\(--print-font-family/.test(globals) && /var\(--print-font-scale/.test(globals),
  'globals: پیش‌نمایش و چاپ از متغیرهای فونت/مقیاس استفاده می‌کنند');
ok(/var\(--print-scale/.test(globals) && /#transcript-print-root \.transcript-print-area\s*\{[^}]*zoom:\s*var\(--print-scale/.test(globals),
  'globals: مقیاس چاپ واقعی روی خروجی چاپ کارنامه اعمال می‌شود');
ok(/#report-print-root \.rp-page-body,\s*#report-print-root \.rp-page-foot\s*\{[^}]*zoom:\s*var\(--print-scale/.test(globals),
  'globals: مقیاس چاپ واقعی روی خروجی چاپ گزارش اعمال می‌شود');
ok(/\.print-studio-sheet \.report-print-template \{[^}]*display:\s*block/.test(globals),
  'globals: قالب گزارش در پیش‌نمایش استودیو دیده می‌شود');

console.log(`\nprint-studio-standard: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
