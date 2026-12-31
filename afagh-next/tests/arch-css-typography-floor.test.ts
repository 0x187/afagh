/**
 * Architecture guard — F-P1-2 typography floor (>=12px on screen).
 *
 * Print and physical CR80 ID cards keep their own pt/mm scales; every screen
 * `font-size` in globals.css and both Tailwind micro font-size tokens must be
 * >= 12px (0.75rem). Also locks the 5 targeted narrow-type TSX spots.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string, detail = '') => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; console.error('  ✗', label, detail ? `\n      ${detail}` : ''); }
};

const css = read('src/app/globals.css');
const tw = read('tailwind.config.ts');

// ── ۱) توکن‌های تیلویند ────────────────────────────────────────────────────
function tokenPx(step: '2xs' | '3xs'): number | null {
  const m = new RegExp(`['"]${step}['"]\\s*:\\s*\\[\\s*['"]([^'"]+)['"]`).exec(tw);
  if (!m) return null;
  const v = m[1];
  if (v.endsWith('rem')) return parseFloat(v) * 16;
  if (v.endsWith('px')) return parseFloat(v);
  return null;
}
for (const step of ['2xs', '3xs'] as const) {
  const px = tokenPx(step);
  ok(px !== null && px >= 12, `tailwind.config.ts: fontSize['${step}'] >= 12px`, `got=${px}px`);
}
ok(!/کف ۱۱px/.test(tw), 'توضیح منسوخ «کف ۱۱px» در tailwind.config.ts حذف شده است');

// ── ۲) کف سراسری صفحه (بدون .app-page و بدون !important) ───────────────────
const screenBodyFloor = /@media\s+screen\s*\{[\s\S]*?body\s+\.text-3xs\s*\{\s*font-size:\s*([^;}]+);/.exec(css);
ok(!!screenBodyFloor && parseFloat(screenBodyFloor[1]) * 16 >= 12,
  'قاعدهٔ کف `@media screen` برای `body .text-3xs` ≥ ۱۲px است',
  `got=${screenBodyFloor?.[1]}`);
ok(/\.app-page \.text-2xs/.test(css) && /\.app-page \.text-3xs/.test(css),
  'قواعد `.app-page .text-2xs` / `.app-page .text-3xs` حفظ شده‌اند (ui-ux-guards:641)');
ok(!/text-3xs\s*\{[^}]*!important/.test(css), 'هیچ نشانِ اهمیت در قواعد کف تایپوگرافی نیست');

// ── ۳) هر font-size در صفحه (غیر از @media print) ≥ ۱۲px ───────────────────
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
const trouble: string[] = [];
let mediaStack: string[] = [];
let skipStack: boolean[] = [];
let i = 0, lineNo = 1;
const skip = () => skipStack.some(Boolean);
while (i < stripped.length) {
  const ch = stripped[i];
  if (ch === '\n') { lineNo++; i++; continue; }
  let j = i, dp = 0, db = 0, quote = '';
  while (j < stripped.length) {
    const c = stripped[j];
    if (quote) { if (c === quote && stripped[j - 1] !== '\\') quote = ''; j++; continue; }
    if (c === '"' || c === "'") { quote = c; j++; continue; }
    if (c === '(') dp++; else if (c === ')') dp--;
    else if (c === '[') db++; else if (c === ']') db--;
    if (dp === 0 && db === 0 && (c === '{' || c === ';' || c === '}')) break;
    j++;
  }
  const head = stripped.slice(i, j).trim();
  const term = stripped[j];
  if (term === '{') {
    if (/^@media\b/i.test(head)) {
      mediaStack.push(head);
      skipStack.push(skip() || /\bprint\b/i.test(head));
    } else if (/^@(keyframes|font-face|page)\b/i.test(head)) {
      mediaStack.push(head);
      skipStack.push(true);
    } else {
      mediaStack.push(head);
      skipStack.push(skip());
    }
    i = j + 1;
    continue;
  }
  if (term === '}') {
    mediaStack.pop();
    skipStack.pop();
    i = j + 1;
    continue;
  }
  if (!skip() && /^font-size\s*:/i.test(head)) {
    const val = head.slice(head.indexOf(':') + 1).trim();
    const mLen = /^(-?[\d.]+)px\b/.exec(val);
    const mRem = /^(-?[\d.]+)rem\b/.exec(val);
    const px = mLen ? parseFloat(mLen[1]) : mRem ? parseFloat(mRem[1]) * 16 : null;
    if (px !== null && px < 12) trouble.push(`globals.css:${lineNo} font-size: ${val} (${px}px)`);
  }
  i = j + 1;
}
ok(trouble.length === 0, 'globals.css: هیچ font-size زیر ۱۲px در صفحه وجود ندارد (@media print مستثنا)',
  trouble.join('\n      '));

// ── ۴) ۵ نقطهٔ باریک TSX ───────────────────────────────────────────────────
ok(!read('src/app/admin/finance/desk/page.tsx').includes('text-emerald-50/90')
  && read('src/app/admin/finance/desk/page.tsx').includes('text-slate-700'),
  'desk/page.tsx: پاراگراف‌های text-emerald-50/90 به text-slate-700 تبدیل شدند');
ok(!read('src/app/admin/finance/student/[id]/page.tsx').includes('text-emerald-50/90')
  && read('src/app/admin/finance/student/[id]/page.tsx').includes('text-slate-700'),
  'finance/student/[id]/page.tsx: text-emerald-50/90 به text-slate-700 تبدیل شد');
ok(!read('src/app/admin/students/StudentsManagerClient.tsx').includes('text-[10.5px]'),
  'StudentsManagerClient.tsx: text-[10.5px] حذف شد');
ok(!read('src/app/admin/students/components/OfficialTranscriptView.tsx').includes('text-[7px]'),
  'OfficialTranscriptView.tsx: text-[7px] حذف شد');
const flat = read('src/components/FinancialTranscriptFlat.tsx');
const termShort = flat.slice(flat.indexOf('function termShort'), flat.indexOf('const STATUS_FA'));
ok((termShort.match(/text-xs print:text-\[7\.5pt\]/g) ?? []).length === 4
  && !/(?<!print:)text-\[7\.5pt\]/.test(termShort),
  'FinancialTranscriptFlat.tsx: برچسب‌های termShort در صفحه text-xs و در چاپ 7.5pt هستند');

console.log(`\n${pass} assertions passed ✓ (${fail} failed)`);
if (fail > 0) process.exit(1);
