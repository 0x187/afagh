#!/usr/bin/env node
/**
 * ساخت/به‌روزرسانی baseline از خروجی یک اجرای واقعی — «bench:baseline».
 *
 * چرا لازم است: baseline.json قبلی فقط آرایهٔ ردیف‌ها بود و هیچ‌کس نمی‌دانست روی چه
 * میزبانی، با چه نسخه‌ای و با چه حجم داده‌ای گرفته شده. بدون آن اطلاعات، هر مقایسه
 * می‌تواند تفاوت محیط را با رگرسیون کد اشتباه بگیرد.
 *
 * اجرا:
 *   node scripts/write-baseline.mjs --current benchmarks/out/micro.json --force
 *   DATABASE_URL=… node scripts/write-baseline.mjs --current … --out benchmarks/baseline.runner.json
 *
 * خروجی: پاکت { schemaVersion: 2, meta, rows } — compare-baseline هر دو شکل (آرایهٔ
 * قدیمی و پاکت v2) را می‌خواند، پس مهاجرت تدریجی است.
 *
 * کد خروجی: 0 = نوشته شد · 1 = ورودی نامعتبر · 2 = خطای پیکربندی.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectEnv } from './bench-env.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

const argv = process.argv.slice(2);
const getOpt = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`استفاده:
  node scripts/write-baseline.mjs --current <file> [--out <file>] [--force] [--dry-run]

گزینه‌ها:
  --current   الزامی؛ خروجی JSON یک اجرا (آرایه یا پاکت v2) یا چند فایل با کاما
  --all       همهٔ خروجی‌های معتبر benchmarks/out را ادغام می‌کند (--current لازم نیست)
  --dir       پوشهٔ خروجی برای --all (پیش‌فرض benchmarks/out)
  --out       پیش‌فرض benchmarks/baseline.json
  --force     بازنویسی baseline موجود
  --dry-run   فقط نمایش، بدون نوشتن

نکته: برای baseline سرور CI از --out جداگانه استفاده کنید
      (مثلاً benchmarks/baseline.runner.json) تا با baseline ماشین توسعه قاطی نشود.`);
  process.exit(0);
}

const currentArg = getOpt('current');
let currentPaths = (currentArg || '').split(',').map((s) => s.trim()).filter(Boolean);
const outPath = getOpt('out') || 'benchmarks/baseline.json';
const force = argv.includes('--force');
const dryRun = argv.includes('--dry-run');

// --all: فقط خروجی‌های شناخته‌شدهٔ لایه‌ها (نه هر JSON تصادفی در پوشه)
const KNOWN_OUTPUTS = ['micro.json', 'db.json', 'http.json', 'scenario.json', 'sql.json', 'infra.json'];
if (argv.includes('--all')) {
  const dir = resolve(ROOT, getOpt('dir') || 'benchmarks/out');
  if (!existsSync(dir)) {
    console.error(`❌ پوشهٔ خروجی یافت نشد: ${dir}`);
    process.exit(2);
  }
  currentPaths = KNOWN_OUTPUTS.filter((f) => existsSync(resolve(dir, f))).map((f) => resolve(dir, f));
}

if (currentPaths.length === 0) {
  console.error('❌ خروجی‌ای برای baseline پیدا نشد: --current (چند فایل با کاما) یا --all بدهید.');
  process.exit(2);
}

// ادغام چند لایه در یک baseline: micro + db + http + scenario + sql
const rows = [];
const labelOwner = new Map();
let reusedMeta = null;

for (const currentPath of currentPaths) {
  const absCurrent = resolve(ROOT, currentPath);
  if (!existsSync(absCurrent)) {
    console.error(`❌ فایل فعلی یافت نشد: ${absCurrent}`);
    process.exit(2);
  }

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(absCurrent, 'utf8'));
  } catch (error) {
    console.error(`❌ JSON نامعتبر در ${currentPath}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }

  const isEnvelope = parsed && !Array.isArray(parsed) && Array.isArray(parsed.rows);
  const fileRows = isEnvelope ? parsed.rows : parsed;
  if (!reusedMeta && isEnvelope && parsed.meta) reusedMeta = parsed.meta;

  if (!Array.isArray(fileRows) || fileRows.length === 0) {
    console.error(`❌ ${currentPath}: ورودی باید آرایهٔ غیرخالی یا پاکت {rows:[...]} باشد.`);
    process.exit(1);
  }

  for (const row of fileRows) {
    const label = row && typeof row === 'object' ? row.label : undefined;
    if (typeof label === 'string') {
      const owner = labelOwner.get(label);
      if (owner) {
        console.error(`❌ label «${label}» در دو فایل تکرار شده است: ${owner} و ${currentPath}`);
        process.exit(1);
      }
      labelOwner.set(label, currentPath);
    }
    rows.push(row);
  }
}

// ── اعتبارسنجی: baseline معیوب بدتر از نبود baseline است ──────────────────
const seen = new Set();
const clean = [];
for (const [index, row] of rows.entries()) {
  if (typeof row !== 'object' || row === null) {
    console.error(`❌ ردیف ${index} شیء نیست.`);
    process.exit(1);
  }
  if (typeof row.label !== 'string' || row.label.trim() === '') {
    console.error(`❌ ردیف ${index} فاقد label معتبر است.`);
    process.exit(1);
  }
  if (seen.has(row.label)) {
    console.error(`❌ label تکراری: ${row.label}`);
    process.exit(1);
  }
  seen.add(row.label);

  // ردیفهای شمارشی (مثلاً pool:waits) میتوانند صفر باشند؛ صفر یک اندازهگیری
  // معتبر است و نباید مانع ثبت baseline شود. compare هم صفر را جداگانه در نظر میگیرد.
  const allowZero = row.unit === 'count';
  for (const metric of ['mean', 'p50']) {
    const value = row[metric];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
      console.error(`❌ مقدار ${metric} برای «${row.label}» نامعتبر است: ${String(value)}`);
      process.exit(1);
    }
  }
  clean.push(row);
}

const absOut = resolve(ROOT, outPath);
if (existsSync(absOut) && !force && !dryRun) {
  console.error(`⛔ baseline موجود است و بازنویسی نمی‌شود: ${absOut}`);
  console.error('   اگر مطمئن هستید: --force');
  process.exit(2);
}

const meta = reusedMeta ?? (await collectEnv({ databaseUrl: process.env.DATABASE_URL }));

const envelope = {
  schemaVersion: 2,
  meta,
  rows: clean,
};

if (dryRun) {
  console.log(JSON.stringify(envelope, null, 2));
  process.exit(0);
}

writeFileSync(absOut, JSON.stringify(envelope, null, 2) + '\n', 'utf8');

console.log(`✅ baseline نوشته شد: ${absOut}`);
console.log(`   ردیف‌ها: ${clean.length} (${clean.map((r) => r.label).join(' · ')})`);
console.log(`   منبع متادیتا: ${reusedMeta ? 'از همان فایل اجرا' : 'جمع‌آوری تازه'}`);
if (meta?.git?.shortSha) console.log(`   git: ${meta.git.shortSha} (${meta.git.branch ?? '—'})`);
if (meta?.host?.hostname) console.log(`   میزبان: ${meta.host.hostname} · ${meta.runtime?.node ?? '—'}`);
if (meta?.dataset?.fingerprint) console.log(`   اثر انگشت دیتاست: ${meta.dataset.fingerprint}`);
else console.log('   ⚠ دیتاست ثبت نشد (بدون DATABASE_URL) — مقایسهٔ بعدی از نظر داده تأییدپذیر نیست.');
