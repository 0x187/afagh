/**
 * ════════════════════════════════════════════════════════════════════════
 *  گارد P0 معماری فرانت‌اند — کنتراست سربرگ فرعی و سرستون چسبان `.dt-head`
 *  (F-P0-1، F-P0-2، F-P0-3، F-P0-4)
 *
 *  بدون مرورگر و بدون DB:
 *   الف) بلوک Eِ `globals.css` را با یک ارزیابِ واقعیِ انتخابگر/آبشار (specificity،
 *       ترتیب منبع، `!important`، media query) روی DOM ساختگی آزمایش می‌کند تا:
 *       - هیچ قاعدهٔ تیره‌کنندهٔ متن به فرزندانِ `button[class*="bg-"]` اعمال نشود.
 *       - معاف‌سازیِ کور `text-emerald` حذف شده باشد و حتی `text-emerald-50/90`
 *         باقی‌مانده در بنرهای دیگر نیز به توکن خوانای `--t-700` برسد.
 *   ب) سه فایل هدف را از نظر کلاس‌های ناایمن بررسی می‌کند (سوییچر `text-white/85`،
 *      پاراگراف هدف در desk، span دکمهٔ indigo در permissions، و پوشش CSS برای
 *      تمام رخدادهای `text-emerald-50/90` داخل `.cartable-header`).
 *   ج) آبشارِ دسکتاپ و موبایل را برای `thead th` جدول‌های `dt-head` در ترتیب واقعی
 *      import در `layout.tsx` (globals.css سپس mobile-tables.css) محاسبه می‌کند
 *      و برنده را `position: sticky`، `top: var(--app-header-h)` (۶٫۵rem) و
 *      `z-index: 30` می‌یابد و رقیبِ `top: 0` را پیروز نمی‌داند.
 *   د) نسبت کنتراست WCAG (luminance نسبی) را با مقادیر واقعی توکن‌های `:root` و
 *      `.dark` و نگاشت کلاس‌های utility در `globals.css` محاسبه و ≥۴٫۵:۱ برای متن
 *      معمولی و ≥۳:۱ برای مؤلفه‌های رابط کاربری را بررسی می‌کند.
 * ════════════════════════════════════════════════════════════════════════ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
let fail = 0;
const ok = (cond: boolean, label: string, detail = '') => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; console.error('  ✗', label, detail ? `\n      ${detail}` : ''); }
};

// ── ۱) تجزیهٔ CSS (کامنت‌زدایی + بلوک‌های تودرتو + اعلان‌ها) ────────────────
interface Decl { prop: string; value: string; important: boolean }
interface CssRule {
  selectors: string[];
  decls: Decl[];
  media: string[];
  layer: string | null;
  order: number;
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');

function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = [];
  let depthP = 0, depthB = 0, quote = '', start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === quote && s[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(') depthP++;
    else if (c === ')') depthP--;
    else if (c === '[') depthB++;
    else if (c === ']') depthB--;
    else if (c === sep && depthP === 0 && depthB === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out.map(x => x.trim()).filter(Boolean);
}

function findClosing(s: string, openIdx: number): number {
  let depth = 0, quote = '';
  for (let i = openIdx; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === quote && s[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return s.length;
}

function parseDecls(body: string): Decl[] {
  return splitTopLevel(body, ';').map(part => {
    const colon = part.indexOf(':');
    if (colon < 0) return null;
    const prop = part.slice(0, colon).trim().toLowerCase();
    let value = part.slice(colon + 1).trim();
    const important = /!important\s*$/i.test(value);
    if (important) value = value.replace(/!important\s*$/i, '').trim();
    return { prop, value, important };
  }).filter((d): d is Decl => !!d && !!d.prop);
}

function parseCss(raw: string): CssRule[] {
  const css = stripComments(raw);
  const rules: CssRule[] = [];
  let order = 0;

  function walk(text: string, media: string[], layers: string[]) {
    let i = 0;
    while (i < text.length) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (i >= text.length) break;
      // یافتن انتهای prelude (با احترام به پرانتز/براکت/کوتش)
      let j = i, dp = 0, db = 0, quote = '';
      while (j < text.length) {
        const c = text[j];
        if (quote) { if (c === quote && text[j - 1] !== '\\') quote = ''; j++; continue; }
        if (c === '"' || c === "'") { quote = c; j++; continue; }
        if (c === '(') dp++; else if (c === ')') dp--;
        else if (c === '[') db++; else if (c === ']') db--;
        if (dp === 0 && db === 0 && (c === '{' || c === ';' || c === '}')) break;
        j++;
      }
      const term = text[j];
      const head = text.slice(i, j).trim();
      if (term === ';' || term === undefined) { i = j + 1; continue; }
      if (term === '}') { return; }
      const close = findClosing(text, j);
      const inner = text.slice(j + 1, close);
      i = close + 1;
      if (!head) continue;
      if (head.startsWith('@')) {
        if (/^@media\b/i.test(head)) {
          walk(inner, [...media, head.replace(/^@media\s*/i, '').trim()], layers);
        } else if (/^@layer\s+[\w.-]+\s*$/i.test(head)) {
          walk(inner, media, [...layers, head.replace(/^@layer\s+/i, '').trim()]);
        }
        // @keyframes، @font-face، @page و … در آبشارِ رنگ/موقعیتِ ما ورودی نیستند
        continue;
      }
      rules.push({
        selectors: splitTopLevel(head, ','),
        decls: parseDecls(inner),
        media,
        layer: layers.length ? layers.join('.') : null,
        order: order++,
      });
    }
  }
  walk(css, [], []);
  return rules;
}

// ── ۲) وزن انتخابگر (specificity) و تطبیق‌دهندهٔ انتخابگر روی DOM ساختگی ────
type Spec = [number, number, number];

function maxSpec(a: Spec, b: Spec): Spec {
  if (a[0] !== b[0]) return a[0] > b[0] ? a : b;
  if (a[1] !== b[1]) return a[1] > b[1] ? a : b;
  return a[2] >= b[2] ? a : b;
}

function specificity(sel: string): Spec {
  let a = 0, b = 0, c = 0;
  let i = 0;
  const isIdent = (ch: string) => /[\w-]/.test(ch);
  while (i < sel.length) {
    const ch = sel[i];
    if (ch === '*') { i++; continue; }
    if (ch === '#') { a++; i += 2; while (i < sel.length && isIdent(sel[i])) i++; continue; }
    if (ch === '.') { b++; i += 2; while (i < sel.length && isIdent(sel[i])) i++; continue; }
    if (ch === '[') {
      b++;
      let d = 1; i++;
      while (i < sel.length && d > 0) { if (sel[i] === '[') d++; else if (sel[i] === ']') d--; i++; }
      continue;
    }
    if (ch === ':') {
      const isElem = sel[i + 1] === ':';
      if (isElem) { c++; i += 2; } else i++;
      const start = i;
      while (i < sel.length && isIdent(sel[i])) i++;
      const name = sel.slice(start, i).toLowerCase();
      if (sel[i] === '(') {
        let d = 1, j = i + 1;
        while (j < sel.length && d > 0) { if (sel[j] === '(') d++; else if (sel[j] === ')') d--; j++; }
        const arg = sel.slice(i + 1, j - 1);
        i = j;
        if (isElem) c++;
        else if (name === 'where') { /* صفر */ }
        else if (name === 'is' || name === 'not' || name === 'has') {
          for (const sub of splitTopLevel(arg, ',')) {
            const [sa, sb, sc] = maxSpec(specificity(sub), [0, 0, 0]);
            a += sa; b += sb; c += sc;
          }
        } else b++;
      } else if (!isElem) b++;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      while (i < sel.length && isIdent(sel[i])) i++;
      c++;
      continue;
    }
    i++;
  }
  return [a, b, c];
}

interface DomEl {
  tag: string;
  classes: string[];
  attrs: Record<string, string>;
  parent: DomEl | null;
  children: DomEl[];
}

function el(tag: string, className = '', parent: DomEl | null = null, attrs: Record<string, string> = {}): DomEl {
  const node: DomEl = {
    tag: tag.toLowerCase(),
    classes: className.split(/\s+/).filter(Boolean),
    attrs: { ...attrs, class: className },
    parent,
    children: [],
  };
  if (parent) parent.children.push(node);
  return node;
}

function descendants(node: DomEl): DomEl[] {
  return node.children.flatMap(c => [c, ...descendants(c)]);
}

function parseComplex(sel: string): { comb: ' ' | '>' | null; compound: string }[] {
  const parts: { comb: ' ' | '>' | null; compound: string }[] = [];
  let buf = '', dp = 0, db = 0, quote = '', pending: ' ' | '>' = ' ';
  const flush = () => {
    const t = buf.trim();
    if (t) parts.push({ comb: parts.length === 0 ? null : pending, compound: t });
    buf = '';
    pending = ' ';
  };
  for (let k = 0; k < sel.length; k++) {
    const ch = sel[k];
    if (quote) { buf += ch; if (ch === quote && sel[k - 1] !== '\\') quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '(') dp++; else if (ch === ')') dp--;
    else if (ch === '[') db++; else if (ch === ']') db--;
    if (dp === 0 && db === 0) {
      if (ch === '>') { flush(); pending = '>'; continue; }
      if (/\s/.test(ch)) { flush(); if (pending !== '>') pending = ' '; continue; }
    }
    buf += ch;
  }
  flush();
  return parts;
}

function matchCompound(node: DomEl | null, compound: string): boolean {
  if (!node) return false;
  let i = 0;
  const isIdent = (ch: string) => /[\w-]/.test(ch);
  // تگ یا * در ابتدای compound
  if (compound[i] === '*') i++;
  else if (/[a-zA-Z]/.test(compound[i] || '')) {
    const s = i;
    while (i < compound.length && isIdent(compound[i])) i++;
    if (node.tag !== compound.slice(s, i).toLowerCase()) return false;
  }
  while (i < compound.length) {
    const ch = compound[i];
    if (ch === '#') {
      i++;
      const s = i;
      while (i < compound.length && isIdent(compound[i])) i++;
      if (node.attrs.id !== compound.slice(s, i)) return false;
      continue;
    }
    if (ch === '.') {
      i++;
      const s = i;
      while (i < compound.length && isIdent(compound[i])) i++;
      const cls = compound.slice(s, i);
      if (!node.classes.includes(cls)) return false;
      continue;
    }
    if (ch === '[') {
      let d = 1, j = i + 1, quote = '';
      while (j < compound.length && d > 0) {
        const cj = compound[j];
        if (quote) { if (cj === quote) quote = ''; j++; continue; }
        if (cj === '"' || cj === "'") { quote = cj; j++; continue; }
        if (cj === '[') d++; else if (cj === ']') d--;
        j++;
      }
      const expr = compound.slice(i + 1, j - 1).trim();
      const m = /^([\w-]+)\s*([*]?=)\s*(.+)$/.exec(expr);
      if (m) {
        const [, attr, op, rawVal] = m;
        const val = rawVal.trim().replace(/^(['"])(.*)\1$/, '$2');
        const actual = node.attrs[attr] ?? '';
        if (op === '*=' ? !actual.includes(val) : actual !== val) return false;
      } else if (!(expr in node.attrs)) return false;
      i = j;
      continue;
    }
    if (ch === ':') {
      i++;
      const s = i;
      while (i < compound.length && isIdent(compound[i])) i++;
      const name = compound.slice(s, i).toLowerCase();
      if (compound[i] === '(') {
        let d = 1, j = i + 1;
        while (j < compound.length && d > 0) { if (compound[j] === '(') d++; else if (compound[j] === ')') d--; j++; }
        const arg = compound.slice(i + 1, j - 1);
        i = j;
        if (name === 'not') {
          if (splitTopLevel(arg, ',').some(sub => matchesSelector(node, sub))) return false;
        } else if (name === 'is' || name === 'where') {
          if (!splitTopLevel(arg, ',').some(sub => matchesSelector(node, sub))) return false;
        } else if (name === 'has') {
          const subs = splitTopLevel(arg, ',').map(s2 => s2.trim());
          const all = descendants(node);
          const okHas = subs.some(sub => {
            if (sub.startsWith('>')) {
              const rest = sub.slice(1).trim();
              return node.children.some(c => matchesSelector(c, rest));
            }
            return all.some(c => matchesSelector(c, sub));
          });
          if (!okHas) return false;
        } else return false; // سایر شبه‌کلاس‌های پویا در سناریوهای ثابت فعال نیستند
      } else if (name === 'first-child') {
        if (!node.parent || node.parent.children[0] !== node) return false;
      } else if (name === 'disabled') {
        if (!('disabled' in node.attrs)) return false;
      } else return false;
      continue;
    }
    if (!/\s/.test(ch)) return false; // کاراکتر ناشناخته در انتخابگر ساده = تطابق ندارد
    i++;
  }
  return true;
}

function matchesSelector(node: DomEl | null, complex: string): boolean {
  const parts = parseComplex(complex);
  const matchAt = (cur: DomEl | null, idx: number): boolean => {
    if (!cur || !matchCompound(cur, parts[idx].compound)) return false;
    if (idx === 0) return true;
    if (parts[idx].comb === '>') return matchAt(cur.parent, idx - 1);
    for (let p = cur.parent; p; p = p.parent) if (matchAt(p, idx - 1)) return true;
    return false;
  };
  return parts.length > 0 && matchAt(node, parts.length - 1);
}

// ── ۳) محاسبهٔ آبشار ────────────────────────────────────────────────────────
function mediaMatches(media: string[], width: number, type = 'screen'): boolean {
  return media.every(m => {
    if (/\bprint\b/.test(m) && type !== 'print') return false;
    if (/\bscreen\b/.test(m) && type !== 'screen') return false;
    const minM = /min-width:\s*([\d.]+)px/.exec(m);
    if (minM && width < Number(minM[1])) return false;
    const maxM = /max-width:\s*([\d.]+)px/.exec(m);
    if (maxM && width > Number(maxM[1])) return false;
    return true;
  });
}

function compareRulePriority(x: CssRule & { spec: Spec }, y: CssRule & { spec: Spec }): number {
  // غیرمهم: بدون‌لایه بر لایه می‌چربد. در این پروژه قواعد هدف بیرون از @layer هستند.
  if (!!x.layer !== !!y.layer) return x.layer ? -1 : 1;
  for (let i = 0; i < 3; i++) if (x.spec[i] !== y.spec[i]) return x.spec[i] - y.spec[i];
  return x.order - y.order;
}

function winningDecl(node: DomEl, prop: string, ruleSets: CssRule[][], width: number) {
  const matches: (CssRule & { spec: Spec; value: string; important: boolean })[] = [];
  for (const rules of ruleSets) {
    for (const r of rules) {
      if (!mediaMatches(r.media, width, 'screen')) continue;
      let bestSpec: Spec | null = null;
      for (const sel of r.selectors) {
        if (matchesSelector(node, sel)) {
          const sp = specificity(sel);
          if (!bestSpec || compareSpec(sp, bestSpec) > 0) bestSpec = sp;
        }
      }
      if (!bestSpec) continue;
      for (const d of r.decls) {
        if (d.prop === prop) matches.push({ ...r, spec: bestSpec, value: d.value, important: d.important });
      }
    }
  }
  if (!matches.length) return null;
  matches.sort((a, b) => {
    if (a.important !== b.important) return a.important ? 1 : -1;
    return compareRulePriority(a, b);
  });
  return matches[matches.length - 1];
}

function compareSpec(a: Spec, b: Spec) {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

// ── ۴) خواندن فایل‌ها و توکن‌های تم ─────────────────────────────────────────
const globalsCss = read('src/app/globals.css');
const mobileCss = read('src/styles/mobile-tables.css');
const layoutSrc = read('src/app/layout.tsx');
const globalsRules = parseCss(globalsCss);
const mobileRules = parseCss(mobileCss);

function tokensIn(scopeSelector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of globalsRules) {
    if (r.media.length === 0 && r.selectors.includes(scopeSelector)) {
      for (const d of r.decls) if (d.prop.startsWith('--')) out[d.prop] = d.value;
    }
  }
  return out;
}
const rootTokens = tokensIn(':root');
const darkTokens = { ...rootTokens, ...tokensIn('.dark') };

function resolveVar(value: string, theme: Record<string, string>): string {
  const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/.exec(value.trim());
  if (!m) return value.trim();
  return theme[m[1]] ?? (m[2] ? m[2].trim() : value);
}

function utilityProp(cls: string, prop: string): string | null {
  for (const r of globalsRules) {
    if (r.layer === null && r.selectors.includes(`.${cls}`)) {
      const d = r.decls.find(x => x.prop === prop);
      if (d) return d.value;
    }
  }
  return null;
}

// ── ۵) الف: قواعد متن داخل `.cartable-header` ────────────────────────────────
console.log('\n— الف) کنتراست متن در سربرگ فرعی .cartable-header —');

ok(!/:not\(\[class\*="text-emerald"\]\)/.test(stripComments(globalsCss)),
  'معاف‌سازی کور :not([class*="text-emerald"]) از بلوک E حذف شده است');

// قواعد داخل .cartable-header که رنگ متن تیره (توکن‌های متن اصلی/ثانویه یا hex تیره) اعمال می‌کنند
const darkTextColors = new Set(['var(--t-900)', 'var(--t-800)', 'var(--t-700)', 'var(--t-600)', 'var(--t-500)']);
const cartableDarkTextRules = globalsRules.filter(r =>
  r.selectors.some(s => s.includes('.cartable-header')) &&
  r.decls.some(d => d.prop === 'color' && (darkTextColors.has(d.value) || /^#(?:0f172a|1e293b|334155|475569|0f172)/i.test(d.value)))
);
ok(cartableDarkTextRules.length > 0, 'قواعد تغذیهٔ متن تیرهٔ .cartable-header پیدا شدند');

// سناریوی دکمهٔ رنگی: span و strong و پیوندِ فرزند
function buildColoredButtonScenario(withExplicitSpanTextWhite: boolean) {
  const body = el('body');
  const header = el('div', 'cartable-header text-white', body);
  const btn = el('button', 'bg-indigo-600 hover:bg-indigo-500 text-white font-black', header);
  const span = el('span', withExplicitSpanTextWhite ? 'text-white' : '', btn);
  const strong = el('strong', '', btn);
  const linkWrap = el('div', 'cartable-header text-white', body);
  const aColored = el('a', 'bg-emerald-600 text-white', linkWrap);
  const innerSpan = el('span', 'text-white', aColored);
  return { body, btn, span, strong, innerSpan };
}

for (const withClass of [false, true]) {
  const sc = buildColoredButtonScenario(withClass);
  const forced = [sc.span, sc.strong, sc.innerSpan].filter(node =>
    winningDecl(node, 'color', [globalsRules, mobileRules], 1280)?.value && darkTextColors.has(winningDecl(node, 'color', [globalsRules, mobileRules], 1280)!.value)
  );
  ok(forced.length === 0,
    `هیچ قاعدهٔ متن تیره به فرزندان دکمهٔ رنگی اعمال نمی‌شود (span با text-white صریح: ${withClass})`);
}

// راستی‌آزمایی مستقیم از انتخابگر: هیچ انتخابگر متن تیره‌ای با الگوی button[class*="bg-"] * سازگار نیست
const coloredBtnSpan = el('span', '', el('button', 'bg-indigo-600', el('div', 'cartable-header')));
ok(cartableDarkTextRules.every(r => r.selectors.every(sel => !matchesSelector(coloredBtnSpan, sel))),
  'هیچ انتخابگر forcing متن تیره‌ای با فرزندِ button[class*="bg-"] تطابق ندارد');

// پاراگراف روشن روی کارت سفید: حتی اگر کلاس قدیمی text-emerald-50/90 داشته باشد باید --t-700 برنده شود
const hdrBody = el('body');
const hdr = el('div', 'cartable-header bg-gradient-to-l from-emerald-700 text-white', hdrBody);
const legacyP = el('p', 'mt-1 text-xs text-emerald-50/90', hdr);
const legacyWin = winningDecl(legacyP, 'color', [globalsRules], 1280);
ok(legacyWin?.value === 'var(--t-700)',
  'متن قدیمی text-emerald-50/90 داخل .cartable-header توسط آبشار به var(--t-700) تبدیل می‌شود',
  `winning=${legacyWin?.value}`);

// ── ۶) ب: بررسی سه فایل هدف TSX ─────────────────────────────────────────────
console.log('\n— ب) بررسی کلاس‌های سه فایل هدف —');

const deskSrc = read('src/app/admin/finance/desk/page.tsx');
const permSrc = read('src/app/admin/permissions/AdminPermissionsClient.tsx');
const studentSrc = read('src/app/admin/finance/student/[id]/page.tsx');

// سربرگ desk به SubHeader مهاجرت کرده است (c60e9efc) — بنر گرادیانی .cartable-header دیگر نیست؛
// به‌جای آن SubHeader با توکن‌های خوانای تم رندر می‌شود و text-emerald-50/90 نباید باشد.
const deskHeaderMatch = /<SubHeader[\s\S]*?<form/.exec(deskSrc);
ok(!!deskHeaderMatch && !deskSrc.includes('text-emerald-50/90') && !deskSrc.includes('cartable-header'),
  'سربرگ /admin/finance/desk با SubHeader است و text-emerald-50/90 ندارد');

for (const [name, src] of [['desk', deskSrc], ['permissions', permSrc], ['student/[id]', studentSrc]] as const) {
  ok(!src.includes('text-white/85'), `هیچ رخداد text-white/85 در فایل ${name} باقی نمانده است`);
}

// تمام رخدادهای text-emerald-50/90 در کل ۳ فایل: اگر داخل cartable-header هستند باید آبشار آن‌ها را خوانا کند
ok(!!deskHeaderMatch, 'بلوک سربرگ desk (SubHeader) برای آزمون پیدا شد');
// permissions هم به SubHeader مهاجرت کرده: دکمهٔ «تعریف نقش جدید» اکشنِ tone=primary است
// (متن سفید روی bg-indigo-600 داخل خود SubHeader رندر می‌شود و span دستی لازم نیست).
ok(permSrc.includes('<SubHeader') && permSrc.includes("fullLabel: '+ تعریف نقش سازمانی جدید'") && permSrc.includes("tone: 'primary'"),
  'دکمهٔ تعریف نقش در permissions اکشن primaryِ SubHeader است');

const switcherStart = studentSrc.indexOf('<div className="flex overflow-hidden');
const switcherEnd = studentSrc.indexOf('نوع ب', switcherStart);
const switcherMatch = switcherStart >= 0 && switcherEnd > switcherStart
  ? studentSrc.slice(switcherStart, studentSrc.indexOf('</div>', switcherEnd) + 6)
  : '';
ok(switcherMatch.length > 0 && !switcherMatch.includes('text-white') && !switcherMatch.includes('bg-white/10') && !switcherMatch.includes('border-white/30'),
  'سوییچر student/[id] فاقد متن سفید، bg-white/10 و border-white/30 روی سطح روشن است');
ok(switcherMatch.includes('bg-slate-100') && switcherMatch.includes('text-slate-700'),
  'سوییچر student/[id] از توکن‌های تم‌محور bg-slate-100 و text-slate-700 استفاده می‌کند');

// هر رخداد باقی‌ماندهٔ text-emerald-50/90 در این ۳ فایل باید داخل بنرِ نرم‌شدهٔ cartable-header باشد
// تا قاعدهٔ تازهٔ آبشار آن را به --t-700 تبدیل کند (نه متن سفید روی سطح دلخواه بیرون از بنر).
for (const [name, src] of [['desk', deskSrc], ['permissions', permSrc], ['student/[id]', studentSrc]] as const) {
  const lines = src.split(/\r?\n/);
  const badOutside: number[] = [];
  lines.forEach((line, idx) => {
    if (!line.includes('text-emerald-50/90')) return;
    const before = lines.slice(Math.max(0, idx - 30), idx + 1).join('\n');
    const lastCartable = before.lastIndexOf('cartable-header');
    const lastClose = before.lastIndexOf('</div>\n');
    if (lastCartable < 0 || lastClose > lastCartable) badOutside.push(idx + 1);
  });
  ok(badOutside.length === 0, `تمام رخدادهای text-emerald-50/90 در ${name} داخل .cartable-header (تحت پوشش --t-700) هستند`, `lines=${badOutside.join(',')}`);
}

// ── ۷) ج: آبشار سرستون چسبان .dt-head ──────────────────────────────────────
console.log('\n— ج) آبشار و تثبیت سرستون چسبان .dt-head —');

const impOrder = layoutSrc.indexOf("import './globals.css'") < layoutSrc.indexOf("import '../styles/mobile-tables.css'");
ok(impOrder, 'ترتیب import در layout.tsx همان globals.css سپس mobile-tables.css است (فرض آبشار تست)');

// سربرگ پرتال باید واقعاً sticky بماند: بلوک `.app-header` در globals.css بعد از
// یوتیلیتی‌های تیلویند در خروجی کامپایل می‌نشیند، پس هر اعلام `position` در آن
// کلاس `sticky top-0` لایه‌ها را خنثی می‌کند و نوارهای چسبان داخلی با آفستِ
// ارتفاع هدر روی محتوای در حال اسکرول شناور می‌مانند (باگ گزارش‌شدهٔ کاربر).
const appHeaderRules = globalsRules.filter(r =>
  r.selectors.includes('.app-header') && r.decls.some(d => d.prop === 'isolation'));
ok(appHeaderRules.length > 0 && appHeaderRules.every(r => !r.decls.some(d => d.prop === 'position')),
  'بلوک .app-header هیچ position اعلام نمی‌کند تا sticky تیلویند سربرگ پرتال خنثی نشود');

function buildAuditTable() {
  const body = el('body');
  const wrap = el('div', 'card overflow-x-auto p-0', body);
  const table = el('table', 'dt-head w-full text-right text-xs rt', wrap);
  const thead = el('thead', 'bg-slate-50 text-slate-600', table);
  const tr = el('tr', 'border-b border-slate-200', thead);
  const th = el('th', 'p-2 font-bold whitespace-nowrap', tr, { scope: 'col' });
  return { body, wrap, th };
}
function buildAccountingTable() {
  const body = el('body');
  const wrap = el('div', 'rt-wrap', body);
  const table = el('table', 'dt-head rt rt--scroll w-full text-xs', wrap);
  const thead = el('thead', '', table);
  const tr = el('tr', 'bg-slate-50 text-slate-600', thead);
  const th = el('th', 'px-2 py-2 text-right', tr, { scope: 'col' });
  return { body, wrap, th };
}

for (const [label, sc] of [['/admin/audit (dt-head rt)', buildAuditTable()], ['/admin/accounting (dt-head rt rt--scroll)', buildAccountingTable()]] as const) {
  const pos = winningDecl(sc.th, 'position', [globalsRules, mobileRules], 1280);
  const top = winningDecl(sc.th, 'top', [globalsRules, mobileRules], 1280);
  const z = winningDecl(sc.th, 'z-index', [globalsRules, mobileRules], 1280);
  ok(pos?.value === 'sticky', `${label}: position برنده در دسکتاپ = sticky`, `got=${pos?.value}`);
  ok(top?.value === 'var(--app-header-h)', `${label}: top برنده در دسکتاپ = var(--app-header-h) (نه 0px)`, `got=${top?.value}`);
  ok(z?.value === '30', `${label}: z-index برنده در دسکتاپ = 30 (نه 5)`, `got=${z?.value}`);
  ok(top !== null && !top.important, `${label}: هیچ قاعدهٔ !important رقیبی top را بازنویسی نمی‌کند`);

  const topMobile = winningDecl(sc.th, 'top', [globalsRules, mobileRules], 768);
  const zMobile = winningDecl(sc.th, 'z-index', [globalsRules, mobileRules], 768);
  ok(topMobile?.value !== 'var(--app-header-h)' && zMobile?.value !== '30',
    `${label}: قاعدهٔ چسبانِ آفست‌دار فقط در دسکتاپ (≥۷۶۹px) فعال است`);

  // توکن ریشه --app-header-h = 6.5rem و پس‌زمینهٔ غیرشفاف سرستون
  ok(rootTokens['--app-header-h'] === '6.5rem', `${label}: توکن --app-header-h در :root برابر 6.5rem است`);
  const bgWin = winningDecl(sc.th, 'background-color', [globalsRules, mobileRules], 1280);
  ok(bgWin?.value === 'var(--bg-tertiary, #f8fafc)', `${label}: پس‌زمینهٔ سرستون چسبان صریح و غیرشفاف است`, `got=${bgWin?.value}`);
}

// ظرف‌های اسکرولِ واسط برای جدول‌های تمام‌عرض (مثل audit) و rt-wrap در دسکتاپ باز می‌شوند
const wrapRuleOk = globalsRules.concat(mobileRules).some(r =>
  r.layer === null &&
  r.selectors.some(s => /:has\(> \.dt-head\)/.test(s) || /div\.overflow-x-auto:has\(> table\.dt-head\)/.test(s)) &&
  r.decls.some(d => d.prop === 'overflow' && d.value === 'visible' && !d.important) &&
  r.media.some(m => m.includes('min-width: 769px') && m.includes('screen'))
);
ok(wrapRuleOk, 'قواعد بازکردن ظرفِ اسکرولِ واسطِ جدول‌های dt-head در دسکتاپ بدون !important وجود دارند');

// ── ۸) د: محاسبهٔ کنتراست WCAG با توکن‌های واقعی CSS ───────────────────────
console.log('\n— د) نسبت‌های کنتراست WCAG (روشن و تاریک) —');

function srgbLum(hex: string): number {
  const h = hex.replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const num = parseInt(full, 16);
  const rgb = [(num >> 16) & 255, (num >> 8) & 255, num & 255].map(v => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(fg: string, bg: string): number {
  const l1 = srgbLum(fg), l2 = srgbLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
const resolveTokenVal = (cssValue: string, theme: Record<string, string>) =>
  resolveVar(cssValue, theme);

// نگاشت utilityها از خودِ globals.css خوانده می‌شود تا تست مستقل از حافظهٔ هاردکد باشد
const uBgWhite = utilityProp('bg-white', 'background-color')!;
const uBgSlate100 = utilityProp('bg-slate-100', 'background-color')!;
const uText900 = utilityProp('text-slate-900', 'color')!;
const uText700 = utilityProp('text-slate-700', 'color')!;
const uTextWhite = utilityProp('text-white', 'color')!;

const INDIGO_600 = '#4f46e5'; // تیلویند bg-indigo-600
const INDIGO_700 = '#4338ca'; // تیلویند hover:bg-indigo-700

interface PairCheck { label: string; fg: string; bg: string; min: number }
const checks: PairCheck[] = [];
for (const [mode, theme] of [['روشن', rootTokens], ['تاریک', darkTokens]] as const) {
  const bannerBg = resolveTokenVal('var(--bg-secondary)', theme);
  const t900 = resolveTokenVal('var(--t-900)', theme);
  const t700 = resolveTokenVal('var(--t-700)', theme);
  const t600 = resolveTokenVal('var(--t-600)', theme);
  checks.push({ label: `${mode}: تیتر h1/h2 (--t-900) روی بنر سربرگ`, fg: t900, bg: bannerBg, min: 4.5 });
  checks.push({ label: `${mode}: متن بنر (--t-700) روی بنر سربرگ`, fg: t700, bg: bannerBg, min: 4.5 });
  checks.push({ label: `${mode}: متن فرعی (--t-600) روی بنر سربرگ`, fg: t600, bg: bannerBg, min: 4.5 });
  checks.push({ label: `${mode}: متن text-slate-700 پاراگراف desk روی بنر`, fg: resolveTokenVal(uText700, theme), bg: bannerBg, min: 4.5 });
  checks.push({ label: `${mode}: span سفید دکمه روی bg-indigo-600`, fg: resolveTokenVal(uTextWhite, theme), bg: INDIGO_600, min: 4.5 });
  checks.push({ label: `${mode}: span سفید دکمه روی hover:bg-indigo-700`, fg: resolveTokenVal(uTextWhite, theme), bg: INDIGO_700, min: 4.5 });

  // سوییچر student/[id]
  const trackBg = resolveTokenVal(uBgSlate100, theme);
  const activeBg = resolveTokenVal(uBgWhite, theme);
  checks.push({ label: `${mode}: لینک غیرفعال سوییچر (text-slate-700) روی ریل bg-slate-100`, fg: resolveTokenVal(uText700, theme), bg: trackBg, min: 4.5 });
  checks.push({ label: `${mode}: لینک فعال سوییچر (text-slate-900) روی bg-white`, fg: resolveTokenVal(uText900, theme), bg: activeBg, min: 4.5 });
  // کنتراست غیرمتنی ≥۳:۱ برای مرز کنترل‌های فرم/ورودی داخل سربرگ (--b-400) نسبت به سطح بنر
  checks.push({ label: `${mode}: مؤلفهٔ غیرمتنی — مرز کنترل (--b-400) نسبت به سطح بنر`, fg: theme['--b-400'], bg: bannerBg, min: 3 });
}

for (const c of checks) {
  const ratio = contrast(c.fg, c.bg);
  ok(ratio >= c.min, `${c.label} = ${ratio.toFixed(2)}:1 (≥${c.min}:1)`, `fg=${c.fg} bg=${c.bg}`);
}

console.log(`\n${pass} assertions passed ✓ (${fail} failed)`);
if (fail) process.exit(1);
