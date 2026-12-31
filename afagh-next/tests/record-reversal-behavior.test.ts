/**
 * ★3 — تست رفتاری واقعیِ «برگشت مالی» (recordReversalAction)
 *
 * مسیر تحت آزمون: src/app/admin/finance/actions/ledger.ts:189-279
 * بدون دیتابیس توسعه: PostgreSQL واقعی در حافظه (PGlite) + Drizzle.
 *
 * تنها زیرساختِ بیرونی (auth / security / audit / next/cache / @/db) با
 * require.cache به نسخهٔ آزمایشی هدایت می‌شود؛ **منطق واقعی اکشن، کوئری‌های
 * Drizzle، SELECT ... FOR UPDATE، سقف برگشت و تفکیک وظایف از روی audit_logs،
 * بدون تغییر حتی یک خط در src/ اجرا می‌شوند.**
 *
 * محدودیت صادقانه: PGlite تک‌اتصالی است؛ `Promise.all` مسیرِ قفل را اجرا
 * می‌کند اما رقابتِ واقعیِ چنداتصالی را شبیه‌سازی نمی‌کند. گاردهای
 * requireRole / assertServerActionOrigin / requireStudentScope stub می‌شوند.
 *
 * اجرا:
 *   npx tsx --import ./tests/helpers/register-server-only-stub.mjs tests/record-reversal-behavior.test.ts
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

const requireCjs = createRequire(import.meta.url);
const schema = requireCjs('../src/db/schema.ts') as typeof import('../src/db/schema.ts');
const student_ledger = schema.student_ledger;
const audit_logs = schema.audit_logs;
const students = schema.students;

let pass = 0;
let fail = 0;
const t = async (name: string, fn: () => Promise<void> | void) => {
  try {
    await fn();
    pass++;
    console.log('  ✓', name);
  } catch (e: any) {
    fail++;
    console.error('  ✗', name, '\n     ', e?.message ?? e);
  }
};

async function main() {
  const pglite = new PGlite();
  const db = drizzle(pglite);

  const CREATOR_ID = 101;
  const REVERSER_ID = 202;
  const STUDENT_ID = 1;
  let actorId: number | null = REVERSER_ID;

  const stub = (specifier: string, exports: Record<string, unknown>) => {
    const id = requireCjs.resolve(specifier);
    requireCjs.cache[id] = {
      id, filename: id, loaded: true, exports, children: [], paths: [],
    } as unknown as NodeModule;
  };

  stub('@/db', { db, pool: {}, schema });
  stub('@/lib/auth', {
    requireRole: async () => true,
    getSessionUser: async () => (actorId === null ? null : { id: actorId, roles: ['FINANCE'] }),
  });
  stub('@/lib/security', {
    assertServerActionOrigin: async () => ({ ok: true }),
    requireStudentScope: async () => ({ ok: true }),
  });
  stub('@/lib/university-scope', {
    getCurrentUniversity: async () => ({ id: 1 }),
  });
  stub('@/lib/audit', {
    appendAudit: async (tx: any, entry: any) => {
      await tx.insert(audit_logs).values({
        actorUserId: entry.actorUserId ?? null,
        action: entry.action,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
        details: entry.details ?? null,
        hash: 'test-stub-hash',
      });
      return 'test-stub-hash';
    },
  });
  stub('@/lib/finance-engine', {
    computeFormulaTuition: async () => ({ formula: null, total: 0 }),
  });
  stub('next/cache', { revalidatePath: () => {} });

  // بارگذاری اکشن واقعی پس از نصب stubها
  const { recordLedgerAction, recordReversalAction } =
    requireCjs('../src/app/admin/finance/actions/ledger.ts') as typeof import('../src/app/admin/finance/actions/ledger.ts');

  await pglite.exec(`
    CREATE TABLE universities (id serial primary key);
    CREATE TABLE students (id serial primary key, "universityId" integer);
    CREATE TABLE audit_logs (
      id serial primary key,
      "actorUserId" integer,
      action varchar(100) not null,
      "entityType" varchar(50),
      "entityId" integer,
      details text,
      "prevHash" varchar(64),
      hash varchar(64) not null,
      "ipAddress" varchar(50),
      "createdAt" timestamp default now()
    );
    CREATE TABLE student_ledger (
      id serial primary key,
      "studentId" integer not null,
      "termId" integer,
      "financialTermId" integer,
      "transactionType" varchar(32) not null,
      amount numeric(12,0) not null,
      description text,
      "referenceId" integer,
      "universityId" integer,
      "depositType" varchar(50),
      "depositDate" timestamp,
      "payerName" varchar(120),
      "payerNationalCode" varchar(12),
      "receiptNo" varchar(40),
      "voucherNo" varchar(80),
      "payTypeCode" integer,
      "accountNo" varchar(30),
      "cardNo" varchar(30),
      "bankName" varchar(60),
      "branchName" varchar(60),
      "recorderCode" integer,
      "recorderName" varchar(120),
      "legacyRem" text,
      "createdAt" timestamp default now()
    );
  `);
  await pglite.exec(`
    INSERT INTO universities (id) VALUES (1);
    INSERT INTO students (id, "universityId") VALUES (1, 1);
  `);

  const rows = async () => (await db.select().from(student_ledger)).sort((a, b) => a.id - b.id);
  const audits = async () => (await db.select().from(audit_logs)).sort((a, b) => a.id - b.id);
  const sumReversed = (all: Awaited<ReturnType<typeof rows>>, originalId: number) =>
    all.filter((r) => r.referenceId === originalId && Number(r.amount) < 0)
      .reduce((acc, r) => acc + Math.abs(Number(r.amount)), 0);

  /** ردیف اصل واقعی با ثبت‌کنندهٔ CREATOR_ID (از طریق recordLedgerAction) */
  async function seedOriginal(amount: number): Promise<number> {
    actorId = CREATOR_ID;
    const created = await recordLedgerAction({
      studentId: STUDENT_ID,
      termId: null,
      transactionType: 'PAYMENT',
      amount,
      description: 'واریز آزمایشی',
    });
    assert.equal(created.ok, true, `seed recordLedgerAction failed: ${created.error}`);
    return created.ledgerId!;
  }

  console.log('\n— recordReversalAction رفتاری (PGlite) —');

  // (الف) برگشت جزئی مجاز + پیوند به اصل + لاگ حسابرسی
  await t('(الف) برگشت جزئی ۴۰۰٬۰۰۰ از اصل ۱٬۰۰۰٬۰۰۰ مجاز است و ردیف منفی پیوند می‌خورد', async () => {
    const origId = await seedOriginal(1_000_000);
    actorId = REVERSER_ID;
    const res = await recordReversalAction({
      studentId: STUDENT_ID, termId: null, originalLedgerId: origId,
      transactionType: 'PAYMENT', amount: 400_000, reason: 'اشتباه در مبلغ فیش',
    });
    assert.equal(res.ok, true, res.error);
    const all = await rows();
    assert.equal(all.length, 2);
    const rev = all.find((r) => r.id === res.ledgerId)!;
    assert.equal(rev.amount, '-400000');
    assert.equal(rev.referenceId, origId);
    assert.equal(rev.transactionType, 'PAYMENT');
    assert.match(rev.description ?? '', /برگشتی PAYMENT/);
    assert.match(rev.description ?? '', /اشتباه در مبلغ فیش/);
    const log = (await audits()).find((a) => a.entityId === res.ledgerId)!;
    assert.equal(log.action, 'FINANCE_LEDGER_PAYMENT_REVERSAL');
    assert.equal(log.actorUserId, REVERSER_ID);
    assert.equal(sumReversed(all, origId), 400_000);
  });

  // (ب) برگشت مازاد بر (اصل − برگشتی‌های قبلی) رد می‌شود
  await t('(ب) برگشت مازاد بر ماندهٔ قابل‌برگشت رد می‌شود و ردیف جدیدی ایجاد نمی‌کند', async () => {
    const before = (await rows()).length;
    const origId = (await rows()).find((r) => r.referenceId === null && Number(r.amount) === 1_000_000)!.id;
    actorId = REVERSER_ID;
    const res = await recordReversalAction({
      studentId: STUDENT_ID, termId: null, originalLedgerId: origId,
      transactionType: 'PAYMENT', amount: 700_000, reason: 'مازاد',
    });
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /ماندهٔ قابل‌برگشت/);
    assert.equal((await rows()).length, before);
  });

  // (ج) دو برگشت همزمان با قفل FOR UPDATE ⇒ مجموع ≤ اصل
  await t('(ج) دو برگشت همزمان ۶۰۰٬۰۰۰ ⇒ تنها یکی موفق؛ مجموع ≤ اصل (FOR UPDATE)', async () => {
    const origId = await seedOriginal(1_000_000);
    actorId = REVERSER_ID;
    const input = {
      studentId: STUDENT_ID, termId: null, originalLedgerId: origId,
      transactionType: 'PAYMENT' as const, amount: 600_000, reason: 'برگشت همزمان',
    };
    const results = await Promise.all([recordReversalAction(input), recordReversalAction(input)]);
    const okCount = results.filter((r) => r.ok).length;
    assert.equal(okCount, 1, `expected exactly 1 success, got ${okCount}: ${JSON.stringify(results)}`);
    assert.match(results.find((r) => !r.ok)!.error ?? '', /ماندهٔ قابل‌برگشت/);
    const total = sumReversed(await rows(), origId);
    assert.equal(total, 600_000);
    assert.ok(total <= 1_000_000);
  });

  // (د) تفکیک وظایف
  await t('(د) ثبت‌کنندهٔ اصل نمیتواند همان ردیف را برگرداند (تفکیک وظایف)', async () => {
    const origId = await seedOriginal(500_000);
    actorId = CREATOR_ID;
    const res = await recordReversalAction({
      studentId: STUDENT_ID, termId: null, originalLedgerId: origId,
      transactionType: 'PAYMENT', amount: 100_000, reason: 'خودم برگشت میزنم',
    });
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /تفکیک وظایف/);
    assert.equal(sumReversed(await rows(), origId), 0);
  });

  // (هـ) ناسازگاری نوع تراکنش
  await t('(هـ) نوع تراکنش برگشتی ناسازگار با ردیف اصل رد می‌شود', async () => {
    const origId = await seedOriginal(500_000);
    actorId = REVERSER_ID;
    const res = await recordReversalAction({
      studentId: STUDENT_ID, termId: null, originalLedgerId: origId,
      transactionType: 'CHARGE', amount: 100_000, reason: 'نوع نادرست',
    });
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /نوع تراکنش/);
    assert.equal(sumReversed(await rows(), origId), 0);
  });

  // (و) اعتبارسنجی ورودی
  await t('(و) دلیل خالی، مبلغ اعشاری، صفر/منفی و originalLedgerId نامعتبر رد می‌شوند', async () => {
    const origId = await seedOriginal(500_000);
    actorId = REVERSER_ID;
    const base = {
      studentId: STUDENT_ID, termId: null, originalLedgerId: origId,
      transactionType: 'PAYMENT' as const, amount: 100_000, reason: 'دلیل معتبر',
    };
    const emptyReason = await recordReversalAction({ ...base, reason: '   ' });
    assert.equal(emptyReason.ok, false);
    assert.match(emptyReason.error ?? '', /دلیل برگشتی الزامی/);

    const fractional = await recordReversalAction({ ...base, amount: 100_000.5 });
    assert.equal(fractional.ok, false);
    assert.match(fractional.error ?? '', /عدد صحیح/);

    const zero = await recordReversalAction({ ...base, amount: 0 });
    assert.equal(zero.ok, false);
    const negative = await recordReversalAction({ ...base, amount: -10_000 });
    assert.equal(negative.ok, false);
    const noOriginal = await recordReversalAction({ ...base, originalLedgerId: 0 });
    assert.equal(noOriginal.ok, false);
    assert.match(noOriginal.error ?? '', /الزامی است/);
    const missingOriginal = await recordReversalAction({ ...base, originalLedgerId: 999_999 });
    assert.equal(missingOriginal.ok, false);
    assert.match(missingOriginal.error ?? '', /یافت نشد/);
    assert.equal(sumReversed(await rows(), origId), 0);
  });

  // (ز) مالکیت ردیف اصل
  await t('(ز) ردیف اصل متعلق به دانشجوی دیگر یافت نشد تلقی می‌شود', async () => {
    await pglite.exec(`INSERT INTO students (id, "universityId") VALUES (2, 1);`);
    const origId = (await rows()).find((r) => r.referenceId === null && Number(r.amount) === 500_000)!.id;
    actorId = REVERSER_ID;
    const res = await recordReversalAction({
      studentId: 2, termId: null, originalLedgerId: origId,
      transactionType: 'PAYMENT', amount: 10_000, reason: 'دانشجوی اشتباه',
    });
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /یافت نشد/);
  });

  void students;
  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق (اجرای واقعی recordReversalAction روی PGlite)`);
  await pglite.close();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
