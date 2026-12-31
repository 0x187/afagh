/**
 * Architecture guard — F-P1-4 gradual `!important` reduction & CI ceiling.
 *
 * Baseline: 883 occurrences in src/app/globals.css. Duplicate dark override
 * rules were merged into grouped selector lists (no computed style change),
 * reaching 801. Print-studio isolation rules (commits 4ba1810c..dfa35b7e) added
 * 44 justified `@media print` / `.prof-week-print` declarations, bringing the
 * measured count to 845; screen CSS was not relaxed. Commit 499285ca replaced
 * the single `.print-studio-sheet .ds-sheet` rule (4 `!important`) with a
 * uniform-zoom variant (5 `!important`: zoom/width/height/max-width/aspect-ratio)
 * inside the same isolation block — net +1, still print-only — so the ceiling
 * moves 845 → 846. A later F-P1-4 batch merged adjacent identical dark-utility
 * overrides into grouped selector lists (bg-slate-200/80+90, bg-white/50+70+80,
 * hover slate/white 80, divide-slate-100+200) and removed the earlier of two
 * exact duplicate rules (bg-slate-50/80, bg-white/95; later copies retained) —
 * no computed-style change, print CSS untouched — moving the ceiling 846 → 839.
 * A later principled batch removed the flag from dark remap rules: the build
 * emits no cascade layers (Tailwind v3 directives expand in place, custom
 * rules follow `@tailwind utilities`), so `.dark .X`/`:hover` remaps win by
 * specificity (0,2,0 / 0,3,0) and source order without the flag. Five rules
 * kept their flag (text-slate-400 base competitor; text-rose-600 / bg-indigo-50 /
 * border-red-200 also used with Tailwind important utilities in markup;
 * cartable-header engineered overrides). A dead hover block whose selectors
 * lacked the `bg-` prefix (no markup usage) was removed entirely, and three
 * selector tokens duplicated by the later bg-white group were dropped from
 * the earlier list — ceiling 839 → 643. A print-only batch then dropped the
 * flag from `.print-area` / transcript-print-root declarations that win by
 * specificity (0,1,0 at a later source position, or an ID-bearing selector)
 * over their only competitors, removed one exact-duplicate early
 * `html, body` print rule (the later copy is retained), and kept the flag on
 * width/background where utility competitors exist — ceiling 643 → 630. Removing the
 * transcript button-print override (title/status are now plain spans) lowered the
 * measured count to 629, so the ceiling moved 630 → 629. New `!important` declarations
 * must be justified and added only with an explicit ceiling bump.
 *
 * Also guards W3C SC 2.4.11 focus-not-obscured scroll padding.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const css = fs.readFileSync(path.join(ROOT, 'src/app/globals.css'), 'utf8');

const CEILING = 629; // 883 → 801 (F-P1-4), 845 print-studio, 846 poster zoom (499285ca), 839 dark merges, 643 principled dark-flag removal + dead-block deletion, 630 print-area/transcript flag removal, 629 transcript button-print override removal
let pass = 0, fail = 0;
const ok = (cond: boolean, label: string, detail = '') => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; console.error('  ✗', label, detail ? `\n      ${detail}` : ''); }
};

const count = (css.match(/!important/g) ?? []).length;
ok(count <= CEILING, `تعداد !important در globals.css ≤ ${CEILING} (پایه: ۸۸۳؛ فعلی: ${count})`);

const comments = css.match(/\/\*[\s\S]*?\*\//g) ?? [];
const badComments = comments.filter(c => c.includes('!important'));
ok(badComments.length === 0, 'هیچ !important داخل کامنت‌های CSS وجود ندارد',
  `count=${badComments.length}`);

// SC 2.4.11: scroll-padding-top inside @media screen, without !important
const screenBlock = /@media\s+screen\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
ok(/html\s*\{\s*scroll-padding-top:\s*calc\(var\(--app-header-h,\s*6\.5rem\)\s*\+\s*0\.5rem\)\s*;\s*\}/.test(screenBlock)
  && !/scroll-padding[^;]*!important/.test(css),
  'SC 2.4.11: scroll-padding-top وابسته به --app-header-h داخل @media screen و بدون !important');

console.log(`\n${pass} assertions passed ✓ (${fail} failed)`);
if (fail > 0) process.exit(1);
