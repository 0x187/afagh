/**
 * قاعدهٔ کلی سربرگ فرعی کارتابل‌ها (مبنا: کارتابل استاد)
 *  ────────────────────────────────────────────────────────────────
 *  ۱) مؤلفهٔ <SubHeader> و قاعدهٔ CSSِ .cartable-header وجود دارند.
 *  ۲) هر بنرِ گرادینتیِ سربرگ فرعی در src/app حتماً cartable-header دارد
 *     (تا با قاعدهٔ واحد روشن/یکدست رندر شود، نه گرادینت تیره).
 *  ۳) صفحات اصلی کارتابل‌ها از PanelHeroِ روشن استفاده می‌کنند.
 *  ۴) دکمه‌های سربرگ فرعی حداقل ۴۴px لمسی‌اند.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
let n = 0, failed = 0;
const ok = (label: string, cond: boolean) => {
  n++;
  if (cond) console.log(`ok ${n} - ${label}`);
  else { failed++; console.error(`FAIL ${n} - ${label}`); }
};
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : (e.name.endsWith('.tsx') ? [p] : []);
  });

const sub = read('src/components/SubHeader.tsx');
const css = read('src/app/globals.css');
ok('مؤلفهٔ سربرگ فرعی SubHeader با قاعدهٔ مستند وجود دارد',
  sub.includes('قاعدهٔ کلی سربرگ فرعی') && sub.includes('min-h-[44px]')
  && sub.includes('shortLabel') && sub.includes('fullLabel'));
ok('قاعدهٔ CSSِ .cartable-header در globals.css تعریف شده است',
  css.includes('.cartable-header') && css.includes('background-image: none !important')
  && css.includes('min-height: 44px'));
ok('قاعدهٔ سربرگ فرعی به توکن‌های تم وابسته است → هم حالت روشن هم دارک خواناست',
  css.includes('--bg-secondary') && css.includes('--t-900') && css.includes('--b-200')
  && css.includes('.dark .cartable-header') && css.includes('.dark {'));

// دامنهٔ قاعده: کارتابل‌های نقش‌ها (نه صفحات عمومی استعلام/تأیید مدرک).
// سربرگ باید مؤلفهٔ <SubHeader> (یا PanelHero) باشد، نه بنر گرادینتی.
const CARTABLES = ['admin', 'student', 'professor', 'proctor', 'group-manager', 'alumni'];
const tsx = CARTABLES.flatMap(role => walk(path.join(ROOT, 'src', 'app', role)));
const grad = /bg-gradient-to-[lr] from-[a-z]+-[0-9]+/;
const pad = /\b(?:p-4|p-5|p-6|sm:p-5|p-3\.5|!p-5)\b/;
const notBtn = /\b(?:px-4 py-2|px-5 py-2|py-3 |h-14|w-14|w-16|h-16|font-extrabold)\b/;
const orphans: string[] = [];
for (const f of tsx) {
  const lines = read(path.relative(ROOT, f)).split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!line.includes('text-white') || !grad.test(line) || !pad.test(line) || notBtn.test(line)) return;
    orphans.push(`${path.relative(ROOT, f)}:${i + 1}`);
  });
}
ok('در کارتابل‌ها هیچ بنر سربرگ فرعیِ گرادینتی باقی نمانده است',
  orphans.length === 0, );
if (orphans.length) console.error('  gradient banners (باید <SubHeader> شوند):', orphans.join(', '));

for (const p of ['src/app/admin/page.tsx', 'src/app/student/page.tsx', 'src/app/professor/page.tsx',
  'src/app/group-manager/courses/page.tsx']) {
  ok(`سربرگ اصلی ${p} از PanelHeroِ روشن استفاده می‌کند`, read(p).includes('<PanelHero'));
}

// رگرسیون: ستون عنوان PanelHero نباید زیر ردیف آمار له/برش‌خورده شود
// (پایهٔ حداقل ۲۰rem برای عنوان + شکست خط آمار به ردیف بعد؛ h1 بدون truncate)
const panelHero = read('src/components/PanelHero.tsx');
ok('ستون عنوان PanelHero حداقل ۲۰rem رزرو می‌کند تا زیر آمار له نشود',
  panelHero.includes('flex-[1_1_20rem]'));
ok('عنوان PanelHero برش (truncate) نمی‌خورد و می‌تواند دوخطی شود',
  !/<h1 className="truncate/.test(panelHero));

console.log(`\n${n - failed} assertions passed ✓ (${failed} failed)`);
if (failed) process.exit(1);
