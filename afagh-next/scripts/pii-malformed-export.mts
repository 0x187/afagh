#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════
 *  خروجی CSV ردیف‌های «کد ملی ناسالم» در users (برای اصلاح دستی)
 *  ────────────────────────────────────────────────────────────────────
 *  فقط خواندن؛ خروجی در یک فایل CSV روی سرور نوشته می‌شود (نه روی stdout).
 *  شامل: id کاربر، دانشگاه، نام/نام خانوادگی، نام پدر، شماره شناسنامه،
 *  کد دانشجویی/پرسنلی (اگر موجود)، کد ملی فعلی ذخیره‌شده (رمزگشایی‌شده
 *  یا خام)، طبقه‌بندی ناسالمی و ستون خالی `correctedNationalCode` برای
 *  برگرداندن دادهٔ سالم. ردیف سالم (۱۰ رقم دقیق و Enc قابل‌رمزگشایی و
 *  منطبق با خام) در خروجی نیست.
 *
 *  ⚠ فایل خروجی حاوی PII است؛ بعد از تحویل/اصلاح، حذفش کنید.
 *
 *  اجرا (داخل کانتینر app، مثل backfill):
 *    npx tsx scripts/pii-malformed-export.mts [--out /tmp/malformed-users.csv]
 * ══════════════════════════════════════════════════════════════════════
 */
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { decryptPii } from '../src/lib/pii';

const { Pool } = pg;

function parseArgs(argv: string[]): { out: string; db: string | null; help: boolean } {
  const out = { out: '/tmp/malformed-users.csv', db: null as string | null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--out') out.out = argv[++i] ?? out.out;
    else if (a === '--db') out.db = argv[++i] ?? null;
  }
  return out;
}

const USAGE = `استفاده:
  npx tsx scripts/pii-malformed-export.mts [--db <url> | DATABASE_URL] [--out <path>]
پیش‌فرض خروجی: /tmp/malformed-users.csv`;

/** ارقام فارسی/عربی → انگلیسی، trim */
function toEnDigits(v: string): string {
  return v
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim();
}

type NcClass = 'EMPTY' | 'ALPHA' | 'SHORT' | 'LONG' | 'VALID';

function classify(v: string): NcClass {
  const s = toEnDigits(v);
  if (!s) return 'EMPTY';
  if (!/^\d+$/.test(s)) return 'ALPHA';
  if (s.length < 10) return 'SHORT';
  if (s.length > 10) return 'LONG';
  return 'VALID';
}

const csvCell = (v: unknown): string => {
  const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

type Row = {
  id: number;
  universityId: number | null;
  universityTitle: string | null;
  firstName: string | null;
  lastName: string | null;
  fatherName: string | null;
  birthCertNo: string | null;
  studentCode: string | null;
  staffCode: string | null;
  raw: string | null;
  enc: string | null;
  createdAt: Date | string | null;
  isActive: number | null;
};

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(USAGE); return; }

  const dbUrl = args.db || process.env.DATABASE_URL || '';
  if (!dbUrl) {
    console.error('DATABASE_URL تنظیم نشده و --db داده نشده است — بدون آن اجرا نمی‌شود.');
    process.exit(2);
  }

  const pool = new Pool({ connectionString: dbUrl, max: 5 });
  const header = [
    'userId', 'universityId', 'universityTitle', 'firstName', 'lastName', 'fatherName',
    'birthCertNo', 'studentCode', 'staffCode', 'currentNationalCode', 'class', 'encState',
    'createdAt', 'isActive', 'correctedNationalCode', 'note',
  ];
  const lines: string[] = [header.map(csvCell).join(',')];
  let total = 0;
  let exported = 0;

  try {
    let lastId = 0;
    for (;;) {
      const rows = (await pool.query(
        `SELECT u."id", u."universityId", un."title" AS "universityTitle",
                u."firstName", u."lastName", u."fatherName", u."birthCertNo",
                (SELECT s."studentCode" FROM "students" s WHERE s."userId" = u."id" ORDER BY s."id" LIMIT 1) AS "studentCode",
                (SELECT st."staffCode" FROM "staff" st WHERE st."userId" = u."id" ORDER BY st."id" LIMIT 1) AS "staffCode",
                u."nationalCode" AS raw, u."nationalCodeEnc" AS enc, u."createdAt", u."isActive"
           FROM "users" u
           LEFT JOIN "universities" un ON un."id" = u."universityId"
          WHERE u."id" > $1 ORDER BY u."id" LIMIT 1000`,
        [lastId],
      )).rows as Row[];
      if (!rows.length) break;

      for (const r of rows) {
        lastId = r.id;
        total++;
        let decoded = '';
        let encBad = false;
        try {
          decoded = decryptPii(r.enc);
        } catch {
          encBad = true;
        }
        const rawS = r.raw == null ? '' : String(r.raw);
        const value = decoded || rawS;
        const cls = classify(value);
        const mismatch = !!decoded && !!rawS && toEnDigits(decoded) !== toEnDigits(rawS);
        if (cls === 'VALID' && !encBad && !mismatch) continue;

        const encState = encBad ? 'BAD_ENVELOPE' : decoded ? 'OK' : r.enc ? 'OTHER' : 'NULL';
        const classes = [cls, encBad ? 'ENC_BAD' : '', mismatch ? 'RAW_NE_ENC' : ''].filter(Boolean).join('+');
        lines.push([
          r.id, r.universityId ?? '', r.universityTitle ?? '', r.firstName ?? '', r.lastName ?? '',
          r.fatherName ?? '', r.birthCertNo ?? '', r.studentCode ?? '', r.staffCode ?? '',
          value, classes, encState, r.createdAt ?? '', r.isActive ?? '', '', '',
        ].map(csvCell).join(','));
        exported++;
      }
    }
  } finally {
    await pool.end();
  }

  // BOM برای بازشدن درست فارسی در Excel
  writeFileSync(args.out, '﻿' + lines.join('\r\n') + '\r\n', 'utf8');
  console.log(`[nc-export] جمع کاربران بررسی‌شده: ${total} | ردیف ناسالم در خروجی: ${exported} | فایل: ${args.out}`);
}

main().catch((e) => {
  console.error('[nc-export] خطای اجرا:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
