/**
 * گاردهای تجربی F-P2-2: جلوگیری از بازگشت ایموجی در گره‌های متنی JSX،
 * mojibake، متن سفید کم‌کنتراست و جدول rt بدون سرآیند (منبع data-label).
 * اجرا: npx tsx tests/arch-fe-experience-guards.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REPO = path.resolve(ROOT, '..');
const walk = (dir: string, ext: string): string[] => {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p, ext));
    else if (ent.name.endsWith(ext)) out.push(p);
  }
  return out;
};
let pass = 0;
const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); pass++; };

function main() {
  const appFiles = walk(path.join(ROOT, 'src', 'app'), '.tsx');
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const backlog = JSON.parse(
    fs.readFileSync(path.join(REPO, 'docs', '.arch-deep-research', 'emoji-jsx-backlog.json'), 'utf8'),
  ) as Record<string, number>;

  // ── ۱) سقف ایموجی در گره‌های متنی JSX (فقط کاهش مجاز، بازگشت ممنوع) ──
  let currentTotal = 0;
  const currentByFile: Record<string, number> = {};
  for (const f of appFiles) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    let n = 0;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      if (line.includes('aria-hidden') || /^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      for (const m of line.matchAll(/>([^<>{}]*?)</g)) {
        if (emoji.test(m[1])) n++;
      }
    }
    if (n) { currentByFile[rel] = n; currentTotal += n; }
  }
  const baselineTotal = Object.values(backlog).reduce((a, b) => a + b, 0);
  ok(currentTotal <= baselineTotal,
    `تعداد ایموجی در گره‌های متنی JSX افزایش نیافته است (${currentTotal} <= ${baselineTotal})`);
  for (const [rel, base] of Object.entries(backlog)) {
    ok((currentByFile[rel] ?? 0) <= base, `بازگشت ایموجی در ${rel} رخ نداده است`);
  }
  ok(/EMOJI_TO_NAME/.test(fs.readFileSync(path.join(ROOT, 'src', 'components', 'ui', 'Icon.tsx'), 'utf8')),
    'لایهٔ جانشین Icon.tsx برای مهاجرت تدریجی ایموجی حفظ شده است');

  // ── ۲) گارد mojibake ──
  const mojibake = /âœ“|âœ“|Ø§Ù|ظ¾ط§|ï¼[±¡]/;
  const allTsx = [...appFiles, ...walk(path.join(ROOT, 'src', 'components'), '.tsx')];
  for (const f of allTsx) {
    const s = fs.readFileSync(f, 'utf8');
    ok(!mojibake.test(s), `${path.relative(ROOT, f)} رشتهٔ دوباررمزگذاری‌شده ندارد`);
  }

  // ── ۳) متن سفید کم‌کنتراست (فقط استثنای کارت فیزیکی) ──
  for (const f of allTsx) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    if (rel === 'src/components/StudentCardView.tsx') continue; // کارت فیزیکی CR80
    ok(!/text-white\/85/.test(fs.readFileSync(f, 'utf8')),
      `${rel}: text-white/85 روی سطح روشن باقی نمانده است`);
  }

  // ── ۴) زنجیرهٔ data-label جداول rt ──
  const enhancer = fs.readFileSync(path.join(ROOT, 'src', 'components', 'MobileTableEnhancer.tsx'), 'utf8');
  ok(/setAttribute\('data-label'/.test(enhancer) && /th\.textContent/.test(enhancer),
    'MobileTableEnhancer سرآیندها را به data-label سلول‌ها تزریق می‌کند');
  let rtTables = 0;
  for (const f of appFiles) {
    const s = fs.readFileSync(f, 'utf8');
    if (/<table[^>]*\brt\b/.test(s)) {
      rtTables++;
      ok(/<thead\b/.test(s), `${path.relative(ROOT, f)}: جدول rt دارای thead (منبع data-label) است`);
    }
  }
  ok(rtTables > 0, 'جداول rt در صفحات یافت شدند');

  console.log(`✓ arch-fe-experience-guards — ${pass} ادعا (${rtTables} جدول rt، ${currentTotal} ایموجی ثبت‌شده)`);
}

main();
