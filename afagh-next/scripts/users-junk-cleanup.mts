#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════
 *  حذف ردیف‌های زباله/تستِ users (بچ مهاجرتی ۱۵:۱۶ و حساب‌های آزمایشی)
 *  ────────────────────────────────────────────────────────────────────
 *  پیش‌فرض: dry-run (فقط گزارش لینک‌ها). نوشتن فقط با --execute و فقط
 *  برای ردیف‌هایی که هیچ لینکی ندارند (students/staff/user_roles/sessions).
 *  ردیف لینک‌دار هرگز خودکار حذف نمی‌شود — در گزارش می‌آید تا دستی تصمیم‌گیری شود.
 *  ردیف‌های EMPTY اکتبر (افراد واقعی بدون کد ملی) عمداً در فهرست نیستند.
 *
 *  اجرا (داخل کانتینر app):
 *    npx tsx scripts/users-junk-cleanup.mts [--execute] [--set junk|test|placeholder|all]
 * ══════════════════════════════════════════════════════════════════════
 */
import pg from 'pg';

const { Pool } = pg;

// بچ EMPTY ساعت ۱۵:۱۶ دانشگاه آفاق (۲۴ سپتامبر) — نام‌ها تکه‌متن‌اند، شخص نیستند
const JUNK_EMPTY_SEP24 = [
  103302, 103327, 103328, 103336, 103341, 103343, 103349, 103358, 103361, 103363, 103369, 103417,
  103431, 103433, 103461, 103472, 103475, 103478, 103482, 103486, 103487, 103500, 103503, 103530,
  103534, 103540, 103546, 103547, 103552, 103553, 103554, 103567, 103568, 103575, 103578, 103580,
  103581, 103583, 103585, 103588, 103589, 103597, 103609, 103610, 103638, 103639, 103650, 103652,
  103656, 103663, 103666, 103671, 103674, 103678, 103699, 103705, 103712, 103713, 103714, 103717,
  103722, 103728, 103733, 103734, 103736, 103741, 103742, 103749, 103753, 103758, 103760, 103761,
  103762, 103782, 103784, 103785, 103790, 103795, 103796, 103815, 103816, 103819, 103826, 103838,
  103854, 103879, 103880, 103887, 103891, 103906, 103920, 103928, 103935, 104022, 104114, 104180,
  104199, 104202, 104233, 104247, 104302, 104344,
];

// حساب‌های تست/آزمایشی و نامشخصِ غیرفعال
const TEST_ACCOUNTS = [137008, 137009, 137010, 137011, 140817, 140818, 12412, 19775, 98387, 138776];

// نام‌های placeholder (نامشخص/پیش‌فرض/حذفی) — احتمالاً لینک دانشجویی دارند؛ فقط گزارش
const PLACEHOLDER_NAMES = [99572, 100137, 100635, 101060, 101211, 101296, 101447];

function parseArgs(argv: string[]): { execute: boolean; set: string; db: string | null; help: boolean } {
  const out = { execute: false, set: 'all', db: null as string | null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--execute') out.execute = true;
    else if (a === '--set') out.set = argv[++i] ?? out.set;
    else if (a === '--db') out.db = argv[++i] ?? null;
  }
  return out;
}

const USAGE = `استفاده:
  npx tsx scripts/users-junk-cleanup.mts [--db <url> | DATABASE_URL] [--set junk|test|placeholder|all] [--execute]
پیش‌فرض dry-run است (فقط گزارش). حذف فقط برای ردیف بدون لینک و فقط با --execute.`;

type Row = {
  id: number; firstName: string | null; lastName: string | null;
  createdAt: Date | string | null; isActive: number | null;
  students: number; staff: number; roles: number; sessions: number;
};

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(USAGE); return; }

  const sets: Record<string, number[]> = {
    junk: JUNK_EMPTY_SEP24,
    test: TEST_ACCOUNTS,
    placeholder: PLACEHOLDER_NAMES,
    all: [...JUNK_EMPTY_SEP24, ...TEST_ACCOUNTS, ...PLACEHOLDER_NAMES],
  };
  const ids = sets[args.set];
  if (!ids) {
    console.error(`--set نامعتبر: ${args.set} (معتبر: junk, test, placeholder, all)`);
    process.exit(2);
  }

  const dbUrl = args.db || process.env.DATABASE_URL || '';
  if (!dbUrl) {
    console.error('DATABASE_URL تنظیم نشده و --db داده نشده است — بدون آن اجرا نمی‌شود.');
    process.exit(2);
  }

  const pool = new Pool({ connectionString: dbUrl, max: 5 });
  const mode = args.execute ? 'EXECUTE' : 'DRY-RUN';
  console.log(`[junk-cleanup] حالت: ${mode} — مجموعهٔ «${args.set}»: ${ids.length} شناسه`);

  let deletable = 0;
  let linked = 0;
  let missing = 0;
  let deleted = 0;
  try {
    const rows = (await pool.query(
      `SELECT u."id", u."firstName", u."lastName", u."createdAt", u."isActive",
              (SELECT count(*)::int FROM "students" s WHERE s."userId" = u."id") AS students,
              (SELECT count(*)::int FROM "staff" st WHERE st."userId" = u."id") AS staff,
              (SELECT count(*)::int FROM "user_roles" ur WHERE ur."userId" = u."id") AS roles,
              (SELECT count(*)::int FROM "sessions" se WHERE se."userId" = u."id") AS sessions
         FROM "users" u WHERE u."id" = ANY($1::int[]) ORDER BY u."id"`,
      [ids],
    )).rows as Row[];

    const found = new Set(rows.map((r) => r.id));
    missing = ids.filter((id) => !found.has(id)).length;

    for (const r of rows) {
      const hasLinks = r.students > 0 || r.staff > 0 || r.roles > 0 || r.sessions > 0;
      const name = `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim().slice(0, 24);
      if (hasLinks) {
        linked++;
        console.log(`  ⛔ id=${r.id} «${name}» لینک دارد: دانشجو=${r.students} استاد=${r.staff} نقش=${r.roles} نشست=${r.sessions} — حذف نمی‌شود`);
        continue;
      }
      deletable++;
      if (!args.execute) {
        console.log(`  • id=${r.id} «${name}» بدون لینک — قابل حذف`);
        continue;
      }
      const del = await pool.query(`DELETE FROM "users" WHERE "id" = $1`, [r.id]);
      if (del.rowCount === 1) deleted++;
    }
  } finally {
    await pool.end();
  }

  console.log(`[junk-cleanup] پایان — یافت‌شدهٔ بدون لینک: ${deletable} | لینک‌دار (ردشده): ${linked} | ناموجود: ${missing}` +
    (args.execute ? ` | حذف‌شده: ${deleted}` : ' | این dry-run بود؛ برای حذف با --execute اجرا کنید.'));
}

main().catch((e) => {
  console.error('[junk-cleanup] خطای اجرا:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
