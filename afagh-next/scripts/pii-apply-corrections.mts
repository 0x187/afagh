#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════
 *  اعمال اصلاحات کد ملی کاربران (از CSV برگشتیِ اصلاح دستی)
 *  ────────────────────────────────────────────────────────────────────
 *  ورودی: CSV با ستون‌های userId و correctedNationalCode (خروجی
 *  pii-malformed-export.mts پس از پرشدن ستون اصلاح، یا فایل دو ستونی).
 *  پیش‌فرض: dry-run (فقط گزارش)؛ نوشتن فقط با --execute.
 *  اعتبارسنجی هر مقدار: دقیقاً ۱۰ رقم (پس از تبدیل ارقام فارسی/عربی)،
 *  چک‌سام ملی، نبود برخورد با کد موجودِ همان دانشگاه، نبود تکرار در فایل.
 *  ردیف نامعتبر رد می‌شود و در گزارش می‌آید — هیچ ردیفی حدسی اصلاح نمی‌شود.
 *  فقط Enc/BlindIndex نوشته می‌شود (ستون خام users در migration 0187 حذف شده است).
 *
 *  اجرا (داخل کانتینر app، مثل backfill):
 *    npx tsx scripts/pii-apply-corrections.mts --file /tmp/corrections.csv [--execute]
 * ══════════════════════════════════════════════════════════════════════
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { blindIndex, decryptPii, encryptPii, normalizePiiValue, USERS_NC_CONTEXT } from '../src/lib/pii';

const { Pool } = pg;

function parseArgs(argv: string[]): { execute: boolean; file: string; db: string | null; help: boolean } {
  const out = { execute: false, file: '/tmp/corrections.csv', db: null as string | null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--execute') out.execute = true;
    else if (a === '--file') out.file = argv[++i] ?? out.file;
    else if (a === '--db') out.db = argv[++i] ?? null;
  }
  return out;
}

const USAGE = `استفاده:
  npx tsx scripts/pii-apply-corrections.mts (--db <url> | DATABASE_URL) --file <path> [--execute]
پیش‌فرض dry-run است (فقط گزارش). نوشتن فقط با --execute.`;

/** چک‌سام کد ملی — همان الگوریتم checkNationalCode در src/lib/migration/normalize.ts */
function checksumOk(code: string): boolean {
  if (!/^\d{10}$/.test(code)) return false;
  if (/^(\d)\1{9}$/.test(code)) return false;
  const sum = code.split('').slice(0, 9).reduce((s, d, i) => s + +d * (10 - i), 0);
  const r = sum % 11;
  return (r < 2 ? r : 11 - r) === Number(code[9]);
}

/** پارس CSV ساده (کوتیشن دوبل پشتیبانی می‌شود) */
function parseCsv(text: string): Record<string, string>[] {
  const clean = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (inQ) {
      if (c === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); field = ''; lines.push(row); row = []; }
    else field += c;
  }
  if (field || row.length) { row.push(field); lines.push(row); }
  const data = lines.filter((r) => r.some((x) => x.trim() !== ''));
  if (!data.length) return [];
  const header = data[0].map((h) => h.trim());
  return data.slice(1).map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, i) => { o[h] = (r[i] ?? '').trim(); });
    return o;
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(USAGE); return; }

  const dbUrl = args.db || process.env.DATABASE_URL || '';
  if (!dbUrl) {
    console.error('DATABASE_URL تنظیم نشده و --db داده نشده است — بدون آن اجرا نمی‌شود.');
    process.exit(2);
  }

  const rawText = readFileSync(args.file, 'utf8');
  const entries = parseCsv(rawText)
    .map((r) => ({ id: Number(r.userId), nc: normalizePiiValue(r.correctedNationalCode ?? '') }))
    .filter((e) => Number.isInteger(e.id) && e.nc !== '');

  const pool = new Pool({ connectionString: dbUrl, max: 5 });
  const mode = args.execute ? 'EXECUTE' : 'DRY-RUN';
  console.log(`[nc-apply] حالت: ${mode} — ${entries.length} اصلاح در فایل`);

  let applied = 0;
  let skipped = 0;
  const seenNc = new Set<string>();
  try {
    for (const e of entries) {
      const reject = (why: string) => {
        skipped++;
        console.log(`  ✗ رد id=${e.id}: ${why}`);
      };
      if (!/^\d{10}$/.test(e.nc)) { reject('قالب نامعتبر (دقیقاً ۱۰ رقم لازم است)'); continue; }
      if (!checksumOk(e.nc)) { reject('چک‌سام کد ملی منطبق نیست'); continue; }
      if (seenNc.has(e.nc)) { reject('تکرار همین کد در فایل'); continue; }
      seenNc.add(e.nc);

      const [user] = (await pool.query(
        `SELECT "id", "universityId" FROM "users" WHERE "id" = $1`, [e.id],
      )).rows as { id: number; universityId: number | null }[];
      if (!user) { reject('کاربر یافت نشد'); continue; }

      const blind = blindIndex(e.nc, USERS_NC_CONTEXT);
      const clash = (await pool.query(
        `SELECT "id" FROM "users" WHERE "nationalCodeBlindIndex" = $1 AND "id" <> $2
           AND "universityId" IS NOT DISTINCT FROM $3 LIMIT 1`,
        [blind, e.id, user.universityId],
      )).rows;
      if (clash.length) { reject(`برخورد با کاربر موجود id=${clash[0].id} در همین دانشگاه`); continue; }

      if (!args.execute) { applied++; continue; }
      const enc = encryptPii(e.nc);
      if (decryptPii(enc) !== e.nc) { reject('عدم تطابق رمزگشایی پس از رمزکردن'); continue; }
      await pool.query(
        `UPDATE "users" SET "nationalCodeEnc" = $2, "nationalCodeBlindIndex" = $3 WHERE "id" = $1`,
        [e.id, enc, blind],
      );
      applied++;
    }
  } finally {
    await pool.end();
  }

  console.log(`[nc-apply] پایان — اعمال/قابل‌اعمال: ${applied} | ردشده: ${skipped}`);
  if (!args.execute && applied > 0) console.log('[nc-apply] این dry-run بود؛ برای نوشتن با --execute اجرا کنید.');
}

main().catch((e) => {
  console.error('[nc-apply] خطای اجرا:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
