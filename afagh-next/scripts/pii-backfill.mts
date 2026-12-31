#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════
 *  Backfill ستون‌های رمزشده و شاخص کورِ PII (کد ملی / موبایل)
 *  ────────────────────────────────────────────────────────────────────
 *  برای جدول‌هایی که هنوز ستون خام (plaintext) دارند، ستون‌های
 *  *Enc و *BlindIndex را از مقدار خام پر می‌کند — ایدمپوتنت، دسته‌ای،
 *  و با راستی‌آزماییِ رمزگشایی هر ردیف. هیچ مقدار PII لاگ نمی‌شود.
 *
 *  قراردادها دقیقاً از src/lib/pii.ts می‌آیند (encryptPii/decryptPii/
 *  blindIndex)؛ context شاخص کور طبق قرارداد «<جدول>.<ستون خام>» است و
 *  بعد از نوشتن هرگز نباید عوض شود.
 *
 *  ⚠ این اسکریپت ستون خام را حذف نمی‌کند (DROP COLUMN کارِ migration
 *  جداگانه، پس از تأیید شمارش‌ها و پشتیبان است — ر.ک
 *  docs/pii-cutover-status.md).
 *
 *  اجرا (پیش‌فرض: dry-run، فقط شمارش؛ نوشتن فقط با --execute):
 *    npx tsx scripts/pii-backfill.mts --db postgres://…        # شمارش
 *    npx tsx scripts/pii-backfill.mts --db postgres://… --execute
 *    npx tsx scripts/pii-backfill.mts --db postgres://… --execute --table users
 *    npx tsx scripts/pii-backfill.mts --db postgres://… --execute --limit 100
 *    npx tsx scripts/pii-backfill.mts --db postgres://… --reindex-blind --table admissions_staging
 *    npx tsx scripts/pii-backfill.mts --db postgres://… --reindex-blind --table admissions_staging --execute
 *  DATABASE_URL هم پذیرفته می‌شود؛ بدون آن و بدون --db اجرا نمی‌شود.
 * ══════════════════════════════════════════════════════════════════════
 */
import pg from 'pg';
import { blindIndex, decryptPii, encryptPii, isPiiCiphertext } from '../src/lib/pii';

const { Pool } = pg;

type FieldSpec = {
  /** ستون خام (plaintext) */
  raw: string;
  /** ستون رمزشده */
  enc: string;
  /** ستون شاخص کور — null یعنی فقط رمزنگاری (مثل موبایل) */
  blind: string | null;
  /** context دائمی شاخص کور */
  context: string;
};

type TableSpec = { table: string; fields: FieldSpec[] };

const TABLES: TableSpec[] = [
  // users/persons/person_source_identities/identity_resolution_reviews:
  // ستون‌های خامشان با migrationهای 0187 تا 0189 حذف شده‌اند و spec ندارند.
  // sanjesh_file_rows + admissions_staging removed post-0191 (raw nationalCode/mobile columns dropped; Enc/Blind/mobileEnc are source of truth).
];

const BATCH = 500;

function parseArgs(argv: string[]): { execute: boolean; reindexBlind: boolean; repair: boolean; table: string | null; limit: number | null; db: string | null; help: boolean } {
  const out = { execute: false, reindexBlind: false, repair: false, table: null as string | null, limit: null as number | null, db: null as string | null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--execute') out.execute = true;
    else if (a === '--reindex-blind') out.reindexBlind = true;
    else if (a === '--repair') out.repair = true;
    else if (a === '--table') out.table = argv[++i] ?? null;
    else if (a === '--limit') out.limit = Number(argv[++i]);
    else if (a === '--db') out.db = argv[++i] ?? null;
  }
  return out;
}

const USAGE = `استفاده:
  npx tsx scripts/pii-backfill.mts (--db <url> | DATABASE_URL) [--execute] [--table <name>] [--limit <n>] [--reindex-blind] [--repair]
پیش‌فرض dry-run است (فقط شمارش). نوشتن فقط با --execute.
حالت --reindex-blind: شاخص کور هر ردیف را با context قراردادیِ جدول بازمحاسبه و
فقط ردیف‌های ناهمخوان را اصلاح می‌کند (برای یکسان‌سازی context — مثل صف پذیرش).
حالت --repair: پاکت‌های Enc نامعتبر/ناهمخوان با خام را از مقدار معتبر
(رمزگشایی‌شده اگر ممکن بود، وگرنه خام) بازسازی می‌کند — برای داده‌های
مهاجرتیِ رمز‌شده با کلید قدیمی. مقدار خالی دست نمی‌خورد.`;

/** شناسهٔ امن SQL (نام جدول/ستون فقط از فهرست ثابت بالا می‌آید) */
const qi = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

/**
 * یکسان‌سازی شاخص کور با context قراردادی جدول: مقدار از Enc (رمزگشایی) یا
 * خام خوانده می‌شود، blind موردانتظار ساخته و فقط ردیف ناهمخوان اصلاح می‌شود.
 * پاکتِ نامعتبر ⇒ خطا و ردِ ردیف (fail-closed، مثل decryptPii).
 * برمی‌گرداند: تعداد خطاها.
 */
async function reindexBlindField(
  pool: InstanceType<typeof Pool>,
  spec: TableSpec,
  field: FieldSpec,
  execute: boolean,
  limit: number | null,
): Promise<number> {
  if (!field.blind) return 0;
  const blindCol = field.blind;
  let failures = 0;
  let mismatch = 0;
  let updated = 0;
  let lastId = 0;

  for (;;) {
    const rows = (await pool.query(
      `SELECT "id", ${qi(field.raw)} AS raw, ${qi(field.enc)} AS enc, ${qi(blindCol)} AS blind
       FROM ${qi(spec.table)} WHERE "id" > $1 ORDER BY "id" LIMIT ${BATCH}`,
      [lastId],
    )).rows as { id: number; raw: string | null; enc: string | null; blind: string | null }[];
    if (!rows.length) break;

    for (const r of rows) {
      lastId = r.id;
      let value = '';
      try {
        value = decryptPii(r.enc) || r.raw || '';
      } catch {
        failures++;
        console.error(`  ✗ ردیف id=${r.id} در ${spec.table}: رمزگشایی Enc ناموفق — رد شد`);
        continue;
      }
      if (!value || isPiiCiphertext(value)) continue;
      const expected = blindIndex(value, field.context);
      if (r.blind === expected) continue;
      mismatch++;
      if (!execute) continue;
      if (limit != null && updated >= limit) continue;
      const upd = await pool.query(
        `UPDATE ${qi(spec.table)} SET ${qi(blindCol)} = $2 WHERE "id" = $1 AND ${qi(blindCol)} IS DISTINCT FROM $2`,
        [r.id, expected],
      );
      if (upd.rowCount === 1) updated++;
    }
    if (execute && limit != null && updated >= limit) break;
  }

  console.log(`— ${spec.table}.${blindCol}: ${mismatch} ردیفِ ناهمخوان با context «${field.context}»${execute ? ` — ${updated} ردیف اصلاح شد` : ''}`);
  return failures;
}

/**
 * بازسازی Enc/Blindindex ردیف‌های خراب (پاکت نامعتبر با کلید قدیمی، یا
 * ناهمخوانی خام↔رمز): مقدار معتبر = رمزگشایی‌شده اگر ممکن بود وگرنه خامِ
 * موجود؛ مقدار دقیقاً حفظ می‌شود (حتی placeholderهای الفبایی/کوتاهِ مهاجرتی).
 * ردیفِ بدون هیچ مقداری دست نمی‌خورد. برمی‌گرداند: تعداد خطاها.
 */
async function repairField(
  pool: InstanceType<typeof Pool>,
  spec: TableSpec,
  field: FieldSpec,
  execute: boolean,
  limit: number | null,
): Promise<number> {
  if (!field.blind) return 0;
  const blindCol = field.blind;
  let failures = 0;
  let badEnc = 0;
  let mismatchEncWins = 0;
  let blindOnly = 0;
  let emptySkipped = 0;
  let unrepairable = 0;
  let updated = 0;
  let lastId = 0;

  for (;;) {
    const rows = (await pool.query(
      `SELECT "id", ${qi(field.raw)} AS raw, ${qi(field.enc)} AS enc, ${qi(blindCol)} AS blind
       FROM ${qi(spec.table)} WHERE "id" > $1 ORDER BY "id" LIMIT ${BATCH}`,
      [lastId],
    )).rows as { id: number; raw: string | null; enc: string | null; blind: string | null }[];
    if (!rows.length) break;

    for (const r of rows) {
      lastId = r.id;
      const rawS = r.raw == null ? '' : String(r.raw);
      let dec: string | null = null;
      let bad = false;
      try {
        dec = decryptPii(r.enc);
      } catch {
        bad = true;
      }
      const value = dec || rawS;
      if (!value) { emptySkipped++; continue; }
      if (isPiiCiphertext(value)) { unrepairable++; continue; }
      if (bad && !rawS) { unrepairable++; continue; }

      const isMismatch = !!dec && !!rawS && dec !== rawS;
      const expectedBlind = blindIndex(value, field.context);
      const needsEnc = bad || !dec;
      const needsBlind = r.blind !== expectedBlind;
      if (!needsEnc && !needsBlind) continue;
      if (needsEnc) badEnc++;
      else if (needsBlind) blindOnly++;
      if (isMismatch) mismatchEncWins++;
      if (!execute) continue;
      if (limit != null && updated >= limit) continue;

      const newEnc = needsEnc ? encryptPii(value) : String(r.enc);
      if (decryptPii(newEnc) !== value) {
        failures++;
        console.error(`  ✗ ردیف id=${r.id} در ${spec.table}: عدم تطابق رمزگشایی پس از بازسازی — رد شد`);
        continue;
      }
      const upd = await pool.query(
        `UPDATE ${qi(spec.table)} SET ${qi(field.enc)} = $2, ${qi(blindCol)} = $3
         WHERE "id" = $1 AND (${qi(field.enc)} IS DISTINCT FROM $2 OR ${qi(blindCol)} IS DISTINCT FROM $3)`,
        [r.id, newEnc, expectedBlind],
      );
      if (upd.rowCount === 1) updated++;
    }
    if (execute && limit != null && updated >= limit) break;
  }

  console.log(
    `— ${spec.table}.${field.enc} (repair): نیازمند بازسازی Enc=${badEnc} فقط Blind=${blindOnly} | Enc≠raw (Enc برنده)=${mismatchEncWins} | خالی ردشده=${emptySkipped} غیرقابل‌تعمیر=${unrepairable}` +
      (execute ? ` — ${updated} ردیف اصلاح شد` : ''),
  );
  return failures;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(USAGE); return; }

  const dbUrl = args.db || process.env.DATABASE_URL || '';
  if (!dbUrl) {
    console.error('DATABASE_URL تنظیم نشده و --db داده نشده است — بدون آن اجرا نمی‌شود.');
    process.exit(2);
  }
  if (args.table && !TABLES.some((t) => t.table === args.table)) {
    console.error(`جدول «${args.table}» در فهرست نیست: ${TABLES.map((t) => t.table).join(', ')}`);
    process.exit(2);
  }

  const pool = new Pool({ connectionString: dbUrl, max: 5 });
  const specs = args.table ? TABLES.filter((t) => t.table === args.table) : TABLES;
  const mode = args.execute ? 'EXECUTE' : 'DRY-RUN';
  console.log(`[pii-backfill] حالت: ${mode}${args.reindexBlind ? ' — REINDEX-BLIND' : ''}${args.repair ? ' — REPAIR' : ''}${args.limit ? ` — سقف هر جدول: ${args.limit}` : ''}`);

  let failures = 0;
  try {
    for (const spec of specs) {
      for (const field of spec.fields) {
        if (args.reindexBlind) {
          failures += await reindexBlindField(pool, spec, field, args.execute, args.limit);
          continue;
        }
        if (args.repair) {
          failures += await repairField(pool, spec, field, args.execute, args.limit);
          continue;
        }
        const missingCond = `(${qi(field.enc)} IS NULL OR ${qi(field.enc)} = '')`;
        const hasRawCond = `(${qi(field.raw)} IS NOT NULL AND ${qi(field.raw)} <> '')`;

        const countRes = await pool.query(
          `SELECT count(*)::int AS n FROM ${qi(spec.table)} WHERE ${missingCond} AND ${hasRawCond}`,
        );
        const missing = Number(countRes.rows[0]?.n ?? 0);
        console.log(`— ${spec.table}.${field.raw}: ${missing} ردیفِ نیازمند backfill`);

        if (!args.execute || missing === 0) continue;

        let processed = 0;
        let lastId = 0;
        // keyset pagination روی id — ایدمپوتنت حتی با اجرای موازیِ دوباره
        for (;;) {
          const rows = (await pool.query(
            `SELECT "id", ${qi(field.raw)} AS raw FROM ${qi(spec.table)}
             WHERE "id" > $1 AND ${missingCond} AND ${hasRawCond}
             ORDER BY "id" LIMIT ${BATCH}`,
            [lastId],
          )).rows as { id: number; raw: string }[];
          if (!rows.length) break;

          for (const r of rows) {
            lastId = r.id;
            if (args.limit != null && processed >= args.limit) break;
            // مقدار خامی که خودش پاکت رمزشده است: رمز دوباره نکن (ردیفِ نیمه‌مهاجرت‌شده)
            if (isPiiCiphertext(r.raw)) continue;

            const enc = encryptPii(r.raw);
            // راستی‌آزمایی پیش از نوشتن: رمزگشایی باید عینِ خام را برگرداند
            if (decryptPii(enc) !== String(r.raw)) {
              failures++;
              console.error(`  ✗ ردیف id=${r.id} در ${spec.table}: عدم تطابق رمزگشایی — رد شد`);
              continue;
            }
            const blind = field.blind ? blindIndex(r.raw, field.context) : null;
            const sets = blind
              ? `${qi(field.enc)} = $2, ${qi(field.blind)} = $3`
              : `${qi(field.enc)} = $2`;
            const params = blind ? [r.id, enc, blind] : [r.id, enc];
            const upd = await pool.query(
              `UPDATE ${qi(spec.table)} SET ${sets} WHERE "id" = $1 AND ${missingCond}`,
              params,
            );
            if (upd.rowCount === 1) processed++;
          }
          if (args.limit != null && processed >= args.limit) break;
        }
        console.log(`  ✓ ${spec.table}.${field.enc}: ${processed} ردیف به‌روز شد`);

        const after = await pool.query(
          `SELECT count(*)::int AS n FROM ${qi(spec.table)} WHERE ${missingCond} AND ${hasRawCond}`,
        );
        const left = Number(after.rows[0]?.n ?? 0);
        console.log(`  باقی‌ماندهٔ ${spec.table}.${field.raw}: ${left}`);
        if (left > 0 && args.limit == null) failures++;
      }
    }
  } finally {
    await pool.end();
  }

  if (failures > 0) {
    console.error(`[pii-backfill] ${failures} خطا — اجرا ناتمام/ناموفق تلقی می‌شود.`);
    process.exit(1);
  }
  console.log('[pii-backfill] پایان — خطایی ثبت نشد.');
}

main().catch((e) => {
  console.error('[pii-backfill] خطای اجرا:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
