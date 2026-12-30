/**
 * ★4 — تست رفتاری واقعیِ «idempotency بازگشت درگاه» (GET /api/payment/callback)
 *
 * مسیر تحت آزمون: src/app/api/payment/callback/route.ts:64-249
 * آداپتور واقعیِ MOCK از src/lib/payment-gateway.ts:178 (بدون شبکه) +
 * PostgreSQL واقعی در حافظه (PGlite) + Drizzle + NextRequest/NextResponse واقعی.
 *
 * تنها @/db و @/lib/audit و @/lib/settings با require.cache stub می‌شوند؛
 * handler مسیر، کوئری‌های Drizzle، SELECT ... FOR UPDATE، سه لایهٔ
 * idempotency، appendAudit و ریدایرکت‌ها **واقعاً اجرا می‌شوند**.
 *
 * اجرا:
 *   npx tsx --import ./tests/helpers/register-server-only-stub.mjs tests/payment-callback-idempotency.test.ts
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { NextRequest } from 'next/server';

const requireCjs = createRequire(import.meta.url);
const schema = requireCjs('../src/db/schema.ts') as typeof import('../src/db/schema.ts');
const student_ledger = schema.student_ledger;
const audit_logs = schema.audit_logs;
const payment_transactions = schema.payment_transactions;
const payment_gateways = schema.payment_gateways;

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

  const stub = (specifier: string, exports: Record<string, unknown>) => {
    const id = requireCjs.resolve(specifier);
    requireCjs.cache[id] = {
      id, filename: id, loaded: true, exports, children: [], paths: [],
    } as unknown as NodeModule;
  };

  const SECRET = 'SUPER_SECRET_PAY_MERCHANT_KEY_987654';
  process.env.PAY_MERCHANT_KEY = SECRET;
  process.env.PAY_MERCHANT_ID = SECRET;

  stub('@/db', { db, pool: {}, schema });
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
  stub('@/lib/settings', {
    getSetting: async () => '',
    getBool: async () => true,
    getPaymentCallbackUrl: async () => '',
  });
  stub('next/cache', { revalidatePath: () => {} });

  // بارگذاری handler واقعی و آداپتور واقعی پس از نصب stubها
  const { GET } = requireCjs('../src/app/api/payment/callback/route.ts') as typeof import('../src/app/api/payment/callback/route.ts');
  const { getGatewayAdapter } = requireCjs('../src/lib/payment-gateway.ts') as typeof import('../src/lib/payment-gateway.ts');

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
    CREATE TABLE payment_gateways (
      id serial primary key,
      "universityId" integer not null,
      code varchar(40) not null,
      title varchar(100) not null,
      "isActive" integer not null default 1,
      "isSandbox" integer not null default 1,
      config jsonb not null default '{}',
      "sortOrder" integer default 0,
      note text,
      "createdAt" timestamp default now(),
      "updatedAt" timestamp default now()
    );
    CREATE TABLE payment_transactions (
      id serial primary key,
      "universityId" integer not null,
      "studentId" integer not null,
      "termId" integer,
      "financialTermId" integer,
      "gatewayId" integer not null,
      authority varchar(100) not null unique,
      amount numeric(12,0) not null,
      description text,
      status varchar(20) not null default 'INITIATED',
      "gateway_status" varchar(50),
      "bank_ref_id" varchar(50),
      "card_pan" varchar(20),
      "payer_name" varchar(100),
      "payer_mobile" varchar(15),
      "payer_email" varchar(100),
      "client_ip" varchar(45),
      "user_agent" text,
      "expires_at" timestamp,
      "verified_at" timestamp,
      "ledgerTxnId" integer,
      "createdAt" timestamp default now(),
      "updatedAt" timestamp default now()
    );
  `);
  await pglite.exec(`
    INSERT INTO universities (id) VALUES (1);
    INSERT INTO students (id, "universityId") VALUES (1, 1);
    INSERT INTO payment_gateways (id, "universityId", code, title, "isActive", "isSandbox", config)
      VALUES (1, 1, 'MOCK', 'درگاه آزمایشی', 1, 1, '{}');
  `);

  const ledgerRows = async () => (await db.select().from(student_ledger)).sort((a, b) => a.id - b.id);
  const txnRows = async () => (await db.select().from(payment_transactions)).sort((a, b) => a.id - b.id);
  const auditRows = async () => (await db.select().from(audit_logs)).sort((a, b) => a.id - b.id);

  const addTxn = async (id: number, authority: string, amount: string, status = 'REDIRECTED') => {
    await pglite.query(
      `INSERT INTO payment_transactions (id, "universityId", "studentId", "gatewayId", authority, amount, description, status)
       VALUES ($1, 1, 1, 1, $2, $3, 'شهریه آزمایشی', $4)`,
      [id, authority, amount, status],
    );
  };
  const call = (qs: string) => GET(new NextRequest(`https://afagh.test/api/payment/callback?${qs}`));
  const assertNoSecret = async (res: Response, label: string) => {
    const body = await res.text();
    const headers = JSON.stringify(Object.fromEntries(res.headers.entries()));
    assert.ok(!body.includes(SECRET), `${label}: secret in body`);
    assert.ok(!headers.includes(SECRET), `${label}: secret in headers`);
    const all = JSON.stringify([await ledgerRows(), await txnRows(), await auditRows()]);
    assert.ok(!all.includes(SECRET), `${label}: secret in DB rows`);
  };

  console.log('\n— GET /api/payment/callback رفتاری (PGlite + MOCK adapter) —');

  await t('محیط آزمون: آداپتور MOCK واقعی بدون شبکه در دسترس است', async () => {
    const adapter = getGatewayAdapter('MOCK');
    assert.ok(adapter);
    assert.equal(adapter.code, 'MOCK');
    const verified = await adapter.verify({ authority: 'AUTH-PREFLIGHT', amount: 100_000, status: 'OK' });
    assert.equal(verified.ok, true);
  });

  // (الف) دو بار callback با همان Authority ⇒ دقیقاً ۱ ردیف دفتر و ۱ تراکنش VERIFIED
  await t('(الف) callback تکراری با همان Authority ⇒ دقیقاً ۱ ردیف PAYMENT و ۱ تراکنش VERIFIED', async () => {
    await addTxn(1, 'MOCK-AUTH-1', '250000');
    const qs = 'Authority=MOCK-AUTH-1&Status=OK';
    const r1 = await call(qs);
    const r2 = await call(qs);
    assert.equal(r1.status, 307);
    assert.equal(r2.status, 307);
    assert.equal(new URL(r1.headers.get('location')!).searchParams.get('pay'), 'success');
    assert.equal(new URL(r2.headers.get('location')!).searchParams.get('pay'), 'success');

    const ledger = await ledgerRows();
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].transactionType, 'PAYMENT');
    assert.equal(ledger[0].amount, '250000');
    assert.equal(ledger[0].referenceId, 1);
    assert.equal(ledger[0].depositType, 'ONLINE');
    const txns = await txnRows();
    assert.equal(txns.length, 1);
    assert.equal(txns[0].status, 'VERIFIED');
    assert.equal(txns[0].ledgerTxnId, ledger[0].id);
    assert.equal((await auditRows()).filter((a) => a.action === 'PAYMENT_VERIFIED').length, 1);
    await assertNoSecret(r1, '(الف)');
  });

  // (ج) دستکاری مبلغ در Querystring نباید مبلغ سرور را عوض کند
  await t('(ج) دستکاری amount/Amount در درخواست، مبلغ ذخیره‌شده از سرور (۲۵۰٬۰۰۰) را عوض نمی‌کند', async () => {
    const r = await call('Authority=MOCK-AUTH-1&Status=OK&amount=1&Amount=999999999');
    assert.equal(r.status, 307);
    const ledger = await ledgerRows();
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].amount, '250000');
  });

  // (ب) callback همزمان
  await t('(ب) دو callback همزمان با همان Authority ⇒ دقیقاً ۱ ردیف دفتر و ۱ لاگ PAYMENT_VERIFIED', async () => {
    await addTxn(2, 'MOCK-AUTH-2', '300000');
    const qs = 'Authority=MOCK-AUTH-2&Status=OK';
    const [r1, r2] = await Promise.all([call(qs), call(qs)]);
    assert.equal(r1.status, 307);
    assert.equal(r2.status, 307);
    assert.equal(new URL(r1.headers.get('location')!).searchParams.get('pay'), 'success');
    assert.equal(new URL(r2.headers.get('location')!).searchParams.get('pay'), 'success');
    const ledger = await ledgerRows();
    assert.equal(ledger.filter((r) => r.referenceId === 2).length, 1);
    assert.equal(ledger.find((r) => r.referenceId === 2)!.amount, '300000');
    assert.equal((await txnRows()).find((x) => x.id === 2)!.status, 'VERIFIED');
    assert.equal((await auditRows()).filter((a) => a.action === 'PAYMENT_VERIFIED').length, 2);
  });

  // (ب-۲) لایهٔ سوم idempotency: ردیف دفتر از قبل هست ولی تراکنش هنوز VERIFIED نشده
  await t('(ب-۲) وجود ردیف دفتر با همان referenceId، تراکنش را VERIFIED می‌کند بدون درج تکراری', async () => {
    await addTxn(3, 'MOCK-AUTH-3', '400000');
    await pglite.exec(
      `INSERT INTO student_ledger ("studentId", "transactionType", amount, "referenceId", "universityId", "depositType")
       VALUES (1, 'PAYMENT', '400000', 3, 1, 'ONLINE')`,
    );
    const r = await call('Authority=MOCK-AUTH-3&Status=OK');
    assert.equal(new URL(r.headers.get('location')!).searchParams.get('pay'), 'success');
    assert.equal((await ledgerRows()).filter((x) => x.referenceId === 3).length, 1);
    assert.equal((await txnRows()).find((x) => x.id === 3)!.status, 'VERIFIED');
    assert.equal((await auditRows()).filter((a) => a.action === 'PAYMENT_VERIFIED').length, 2); // بدون لاگ جدید
  });

  // (د) عدم نشت کلیدِ محرمانه در پاسخ و خطاها
  await t('(د) PAY_MERCHANT_KEY در پاسخِ موفق، لغو، ناموفق و ناشناس نشت نمی‌کند', async () => {
    await addTxn(4, 'MOCK-AUTH-4', '150000');
    const okRes = await call('Authority=MOCK-AUTH-4&Status=OK');
    assert.equal(new URL(okRes.headers.get('location')!).searchParams.get('pay'), 'success');
    await assertNoSecret(okRes, 'موفق');

    const unknownRes = await call('Authority=UNKNOWN-AUTH&Status=OK');
    assert.equal(new URL(unknownRes.headers.get('location')!).searchParams.get('pay'), 'failed');
    await assertNoSecret(unknownRes, 'ناشناس');

    await addTxn(5, 'MOCK-AUTH-5', '0'); // مبلغ صفر ⇒ MOCK verify شکست می‌خورد
    const failRes = await call('Authority=MOCK-AUTH-5&Status=OK');
    assert.equal(new URL(failRes.headers.get('location')!).searchParams.get('pay'), 'failed');
    assert.equal((await txnRows()).find((x) => x.id === 5)!.status, 'FAILED');
    await assertNoSecret(failRes, 'ناموفق');
    assert.equal((await auditRows()).filter((a) => a.action === 'PAYMENT_VERIFY_FAILED').length, 1);
  });

  // پوشش اضافی: Status=NOK تراکنش REDIRECTED را CANCELLED می‌کند و دفتر نمی‌نویسد
  await t('(هـ) Status=NOK ⇒ وضعیت CANCELLED، بدون ثبت ردیف دفتر', async () => {
    await addTxn(6, 'MOCK-AUTH-6', '90000');
    const before = (await ledgerRows()).length;
    const r = await call('Authority=MOCK-AUTH-6&Status=NOK');
    assert.equal(new URL(r.headers.get('location')!).searchParams.get('pay'), 'cancelled');
    assert.equal((await txnRows()).find((x) => x.id === 6)!.status, 'CANCELLED');
    assert.equal((await ledgerRows()).length, before);
    await assertNoSecret(r, 'لغو');
  });

  /**
   * ⚠ ناسازگاری واقعی در کد تولید (src/app/api/payment/callback/route.ts:96-104):
   * بلوک CANCEL_STATUSES **پیش از** گارد idempotency وضعیت VERIFIED (خط ۱۰۷)
   * ارزیابی می‌شود. بنابراین اگر callbackِ لغو پس از تأیید موفق تکرار شود،
   * ریدایرکت `pay=cancelled` برمی‌گرداند، گرچه تراکنش در DB VERIFIED باقی می‌ماند
   * و پول واقعاً وصول شده است. این تست رفتار فعلی را صادقانه قفل می‌کند تا
   * اصلاح آیندهٔroute (قرار دادن گارد VERIFIED پیش از بلوک لغو) آشکار شود.
   */
  await t('(و) تکرار Status=NOK پس از VERIFIED: ریدایرکت cancelled ولی DB VERIFIED می‌ماند (ناسازگاری ثبت‌شده)', async () => {
    const r = await call('Authority=MOCK-AUTH-4&Status=NOK');
    assert.equal(new URL(r.headers.get('location')!).searchParams.get('pay'), 'cancelled');
    assert.equal((await txnRows()).find((x) => x.id === 4)!.status, 'VERIFIED');
    assert.equal((await ledgerRows()).filter((x) => x.referenceId === 4).length, 1);
    await assertNoSecret(r, 'لغو پس از تأیید');
  });

  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق (اجرای واقعی GET callback روی PGlite)`);
  await pglite.close();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
