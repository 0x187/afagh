/**
 * ★2 — تست رفتاری واقعیِ «اتصال فرمول مرخصی/انصراف به صدور فاکتور»
 *
 * مسیر تحت آزمون:
 *   src/lib/tuition-engine.ts:402 (chargeTermTuition)
 *   → src/lib/leave-tuition-charge.ts:43 (getSpecialTermStatus)
 *   → :96 (resolveSpecialTermCharge) → :181 (chargeLeaveWithdrawalTuition)
 *   → src/app/admin/finance/actions/ledger.ts:282 (chargeByFormulaAction)
 *
 * PostgreSQL واقعی در حافظه (PGlite) + DDL ساخته‌شده از src/db/schema.ts +
 * ON CONFLICT DO UPDATE روی ایندکس جزئی uq_student_ledger_tuition_charge.
 * فقط @/db، auth، security، audit، university-scope، settings و next/cache
 * stubاند؛ تمام محاسبات و نوشتن دفتر/ممیزی واقعاً اجرا می‌شوند.
 *
 * اجرا:
 *   npx tsx --import ./tests/helpers/register-server-only-stub.mjs tests/leave-withdrawal-invoice-behavior.test.ts
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

const requireCjs = createRequire(import.meta.url);
const schema = requireCjs('../src/db/schema.ts') as typeof import('../src/db/schema.ts');
const welfare = requireCjs('../src/db/schema-welfare.ts') as typeof import('../src/db/schema-welfare.ts');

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

function ddl(table: any): string {
  const cols = Object.values(getTableColumns(table)) as any[];
  const defs = cols.map((c) => {
    const sqlType: string = c.getSQLType();
    if (c.primary && sqlType === 'serial') return `"${c.name}" serial primary key`;
    let suffix = c.notNull ? ' not null' : '';
    if (c.hasDefault) {
      const d = c.default;
      if (typeof d === 'string') suffix += ` default '${d.replace(/'/g, "''")}'`;
      else if (typeof d === 'number' || typeof d === 'boolean') suffix += ` default ${d}`;
    }
    return `"${c.name}" ${sqlType}${suffix}`;
  });
  return `CREATE TABLE "${getTableName(table)}" (${defs.join(', ')});`;
}

async function main() {
  const pglite = new PGlite();
  const db = drizzle(pglite);
  const settings: Record<string, string> = {
    TUITION_LEAVE_RULE: '{"fixedCoefficient":1,"variableUnits":0}',
    TUITION_WITHDRAWAL_RULES: '[{"degreeLevelId":1,"fixedCoefficient":0.5,"unitsByType":{"theory":6,"practical":2,"general":1}}]',
    EQUIV_FIXED_TUITION_MODE: 'NORMAL',
  };

  const stub = (specifier: string, exports: Record<string, unknown>) => {
    const id = requireCjs.resolve(specifier);
    requireCjs.cache[id] = {
      id, filename: id, loaded: true, exports, children: [], paths: [],
    } as unknown as NodeModule;
  };

  stub('@/db', { db, pool: {}, schema });
  stub('@/lib/auth', {
    requireRole: async () => true,
    getSessionUser: async () => ({ id: 202, roles: ['FINANCE'] }),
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
      await tx.insert(schema.audit_logs).values({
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
    getSetting: async (key: string) => settings[key] ?? '',
    getBool: async () => true,
    getPaymentCallbackUrl: async () => '',
  });
  stub('next/cache', { revalidatePath: () => {} });

  const { chargeTermTuition } =
    requireCjs('../src/lib/tuition-engine.ts') as typeof import('../src/lib/tuition-engine.ts');
  const { chargeLeaveWithdrawalTuition, getSpecialTermStatus, resolveSpecialTermCharge } =
    requireCjs('../src/lib/leave-tuition-charge.ts') as typeof import('../src/lib/leave-tuition-charge.ts');
  const { chargeByFormulaAction } =
    requireCjs('../src/app/admin/finance/actions/ledger.ts') as typeof import('../src/app/admin/finance/actions/ledger.ts');
  const { computeLeaveCharge, computeWithdrawalCharge, DEFAULT_LEAVE_RULE, parseWithdrawalRules } =
    requireCjs('../src/lib/leave-tuition.ts') as typeof import('../src/lib/leave-tuition.ts');

  const TABLES = [
    schema.universities, schema.students, schema.academic_terms, schema.financial_terms,
    schema.course_modes, schema.tuition_rules, schema.tuition_coefficients,
    schema.courses, schema.course_offerings, schema.enrollments,
    schema.student_ledger, schema.audit_logs, schema.student_term_states,
    schema.subject_fee_types, schema.student_subject_fees,
    welfare.student_tuition_overrides, welfare.student_course_tuition_overrides,
  ];
  for (const table of TABLES) await pglite.exec(ddl(table));
  await pglite.exec(`
    CREATE UNIQUE INDEX uq_student_ledger_tuition_charge
      ON "student_ledger" ("studentId", "termId", "transactionType")
      WHERE "transactionType" = 'TUITION_CHARGE';
  `);

  await pglite.exec(`
    INSERT INTO "universities" (id, code, title, kind, status, "isActive")
      VALUES (1, 'TEST', 'دانشگاه تست', 'MAIN', 'ACTIVE', 1);
    INSERT INTO "course_modes" (id, code, title, "appliesTuition", "universityId")
      VALUES (1, 'NORMAL', 'عادی', 1, 1), (2, 'EXEMPT', 'معاف', 0, 1);
    INSERT INTO "academic_terms" (id, "universityId", "termCode", title, "termType", "isSummer")
      VALUES (10, 1, '14051', 'نیمسال اول ۱۴۰۵', 'NORMAL', 0);
    INSERT INTO "tuition_rules" (id, code, title, "degreeLevelId", "fixedAmount", "perUnitTheory",
        "perUnitPractical", "perUnitGeneral", priority, "isActive", "universityId")
      VALUES (7, 'F-TEST', 'فرمول آزمایشی', 1, 1000000, 100000, 200000, 50000, 10, 1, 1);
    -- ضریب ثابت ۲ فقط برای اثبات عدم جمع مضاعف در سناریو (ز)
    INSERT INTO "tuition_coefficients" (id, "termId", "fixed_coefficient", "variable_coefficient", "universityId")
      VALUES (1, 10, 2, 1, 1);
    INSERT INTO "students" (id, "userId", "studentCode", "universityId", "degreeLevelId", "regulationId", "entryYear", "studyingMode")
      VALUES (1, 11, 'S001', 1, 1, 1, 1404, 'NORMAL'),
             (2, 12, 'S002', 1, 1, 1, 1404, 'NORMAL'),
             (3, 13, 'S003', 1, 1, 1, 1404, 'NORMAL'),
             (4, 14, 'S004', 1, 1, 1, 1404, 'EXEMPT'),
             (5, 15, 'S005', 1, 1, 1, 1404, 'NORMAL'),
             (6, 16, 'S006', 1, 1, 1, 1404, 'NORMAL'),
             (7, 17, 'S007', 1, 1, 1, 1404, 'NORMAL'),
             (8, 18, 'S008', 1, 1, 1, 1404, 'NORMAL');
    INSERT INTO "courses" (id, code, title, units, "theoreticalUnits", "practicalUnits", "courseType")
      VALUES (100, 'C100', 'درس تستی', 3, 3, 0, 'CORE');
    INSERT INTO "course_offerings" (id, "courseId", "termId", "offeringType", capacity, "universityId")
      VALUES (500, 100, 10, 'NORMAL', 30, 1);
    INSERT INTO "enrollments" (id, "studentId", "offeringId", status)
      VALUES (907, 7, 500, 'APPROVED');
  `);

  const insertState = async (studentId: number, cols: string[], vals: string[]) => {
    const names = cols.map((c) => `"${c}"`).join(', ');
    const params = vals.map((_, i) => `$${i + 2}`).join(', ');
    await pglite.query(
      `INSERT INTO "student_term_states" ("studentId", "termId", "termCode", "universityId", ${names})
       VALUES ($1, 10, '14051', 1, ${params})`,
      [studentId, ...vals],
    );
  };

  const ledger = async () => (await db.select().from(schema.student_ledger)).sort((a, b) => a.id - b.id);
  const audits = async () => (await db.select().from(schema.audit_logs)).sort((a, b) => a.id - b.id);
  const chargeLogs = async () => (await audits()).filter((a) => a.action === 'FINANCE_LEAVE_WITHDRAWAL_CHARGED');
  const expectedLeave = computeLeaveCharge({ fixedTuition: 1_000_000, perUnitTuition: 100_000, rule: DEFAULT_LEAVE_RULE });
  const withdrawalRule = parseWithdrawalRules(settings.TUITION_WITHDRAWAL_RULES)[0];
  const expectedWithdrawal = computeWithdrawalCharge({
    degreeLevelId: 1, fixedTuition: 1_000_000,
    perUnit: { theory: 100_000, practical: 200_000, general: 50_000 },
    rules: [withdrawalRule],
  })!;

  console.log('\n— اتصال فرمول مرخصی/انصراف رفتاری (PGlite) —');
  console.log(`  [مبنای مقایسه] مرخصی=${expectedLeave.total}، انصراف=${expectedWithdrawal.total}`);

  // (الف) مرخصی ⇒ ۱ ردیف با مبلغ computeLeaveCharge + توضیح فرمول + لاگ ممیزی
  await t('(الف) «مرخصی» ⇒ ۱ ردیف TUITION_CHARGE با مبلغ computeLeaveCharge، فرمول در توضیح و لاگ ممیزی', async () => {
    await insertState(1, ['statusTitle'], ['مرخصی']);
    assert.deepEqual(await getSpecialTermStatus(1, 10), { kind: 'LEAVE', statusTitle: 'مرخصی' });
    const res = await chargeTermTuition(1, 10, { actorUserId: 202 });
    assert.equal(res.charged, expectedLeave.total);
    const rows = (await ledger()).filter((r) => r.studentId === 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].transactionType, 'TUITION_CHARGE');
    assert.equal(Number(rows[0].amount), 1_000_000);
    assert.match(rows[0].description ?? '', /وضعیت «مرخصی»/);
    assert.match(rows[0].description ?? '', /ثابت 1000000 × 1/);
    const logs = (await chargeLogs()).filter((a) => a.entityId === rows[0].id);
    assert.equal(logs.length, 1);
    const d = JSON.parse(logs[0].details!);
    assert.equal(d.kind, 'LEAVE');
    assert.equal(d.exempt, false);
    assert.equal(d.amount, 1_000_000);
  });

  // (ب) انصراف با قاعدهٔ مقطع و واحدهای نظری/عملی/عمومی
  await t('(ب) «انصراف» با قاعدهٔ مقطع ⇒ مبلغ دقیق نظری/عملی/عمومی و تفکیک در فرمول', async () => {
    await insertState(2, ['statusTitle'], ['انصراف']);
    const res = await chargeTermTuition(2, 10, { actorUserId: 202 });
    assert.equal(res.charged, expectedWithdrawal.total);
    assert.equal(res.charged, 1_550_000);
    const rows = (await ledger()).filter((r) => r.studentId === 2);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].amount), 1_550_000);
    assert.match(rows[0].description ?? '', /نظری 6×100000/);
    assert.match(rows[0].description ?? '', /عملی 2×200000/);
    assert.match(rows[0].description ?? '', /عمومی 1×50000/);
    const logs = (await chargeLogs()).filter((a) => a.entityId === rows[0].id);
    assert.equal(JSON.parse(logs[0].details!).kind, 'WITHDRAWAL');
  });

  // (ج) انصراف بدون قاعده ⇒ صفر ردیف و skipped:'NO_SPECIAL_RULE' (نه شارژ کامل)
  await t('(ج) انصراف بدون قاعده ⇒ skipped=NO_SPECIAL_RULE، صفر ردیف (بدون سقوط به شارژ عادی)', async () => {
    await insertState(3, ['statusTitle'], ['انصراف']);
    settings.TUITION_WITHDRAWAL_RULES = '[]';
    const res = await chargeTermTuition(3, 10);
    assert.equal(res.charged, 0);
    assert.equal(res.totalTuition, 0);
    assert.equal(res.skipped, 'NO_SPECIAL_RULE');
    assert.equal((await ledger()).filter((r) => r.studentId === 3).length, 0);
    const act = await chargeByFormulaAction({ studentId: 3, termId: 10 });
    assert.equal(act.ok, false);
    assert.match(act.error ?? '', /قاعدهٔ قابلِ شارژی تعریف نشده است/);
    assert.equal((await ledger()).filter((r) => r.studentId === 3).length, 0);
    settings.TUITION_WITHDRAWAL_RULES = '[{"degreeLevelId":1,"fixedCoefficient":0.5,"unitsByType":{"theory":6,"practical":2,"general":1}}]';
  });

  // (د) معافیت کد دوره ⇒ مبلغ ۰ در دفتر و ممیزی exempt:true
  await t('(د) معافیت کد دوره ⇒ مبلغ ۰ و ممیزی FINANCE_LEAVE_WITHDRAWAL_CHARGED با exempt:true', async () => {
    await insertState(4, ['statusTitle'], ['مرخصی']);
    const res = await chargeLeaveWithdrawalTuition(4, 10, 202);
    assert.equal(res.exempt, true);
    assert.equal(res.charged, 0);
    assert.equal(res.totalTuition, 0);
    const rows = (await ledger()).filter((r) => r.studentId === 4);
    assert.equal(rows.length, 0, 'کد معاف نباید ردیف مثبت TUITION_CHARGE بسازد');
    const logs = (await chargeLogs()).filter((a) => JSON.parse(a.details!).studentId === 4);
    assert.equal(logs.length, 1);
    const d = JSON.parse(logs[0].details!);
    assert.equal(d.exempt, true);
    assert.equal(d.amount, 0);

    // معافیتِ بعد از شارژ: ردیف موجود باید به ۰ صفر شود (بازگشت مالی)
    const pre = await chargeByFormulaAction({ studentId: 8, termId: 10 });
    assert.equal(pre.ok, true, pre.error);
    await insertState(8, ['statusTitle'], ['مرخصی']);
    await pglite.exec(`UPDATE "students" SET "studyingMode" = 'EXEMPT' WHERE id = 8`);
    const res2 = await chargeLeaveWithdrawalTuition(8, 10, 202);
    assert.equal(res2.exempt, true);
    assert.equal(res2.charged, 0);
    const rows8 = (await ledger()).filter((r) => r.studentId === 8);
    assert.equal(rows8.length, 1);
    assert.equal(Number(rows8[0].amount), 0);
    assert.match(rows8[0].description ?? '', /معاف از سیستم شهریه/);
    const logs8 = (await chargeLogs()).filter((a) => JSON.parse(a.details!).studentId === 8);
    assert.equal(logs8.length, 1);
    assert.equal(JSON.parse(logs8[0].details!).exempt, true);
  });

  // (هـ) دو فراخوانی همزمان ⇒ ۱ ردیف، بدون 25P02
  await t('(هـ) دو فراخوانی همزمان مرخصی ⇒ دقیقاً ۱ ردیف و بدون 25P02', async () => {
    await insertState(5, ['statusTitle'], ['مرخصی']);
    const [a, b] = await Promise.all([
      chargeTermTuition(5, 10, { actorUserId: 202 }),
      chargeTermTuition(5, 10, { actorUserId: 202 }),
    ]);
    assert.equal(a.charged, expectedLeave.total);
    assert.equal(b.charged, expectedLeave.total);
    const rows = (await ledger()).filter((r) => r.studentId === 5);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].amount), 1_000_000);
  });

  // (و) املای legacy «مرخصي» و فیلد normalizedStatusTitle
  await t('(و) املای legacy «مرخصي» در normalizedStatusTitle تشخیص داده می‌شود و شارژ می‌گردد', async () => {
    await insertState(6, ['statusTitle', 'normalizedStatusTitle'], ['', 'مرخصي']);
    const status = await getSpecialTermStatus(6, 10);
    assert.deepEqual(status, { kind: 'LEAVE', statusTitle: 'مرخصي' });
    const special = await resolveSpecialTermCharge(6, 10);
    assert.equal(special?.kind, 'LEAVE');
    const res = await chargeTermTuition(6, 10, { actorUserId: 202 });
    assert.equal(res.charged, 1_000_000);
    const rows = (await ledger()).filter((r) => r.studentId === 6);
    assert.equal(rows.length, 1);
    assert.match(rows[0].description ?? '', /وضعیت «مرخصي»/);
  });

  // (ز) تداخل با ردیف موجود chargeByFormulaAction ⇒ بدون جمع مضاعف
  await t('(ز) وجود ردیف شارژ عادی pre-existing ⇒ به‌روزرسانی به مبلغ مرخصی، بدون جمع مضاعف', async () => {
    const before = await chargeByFormulaAction({ studentId: 7, termId: 10 });
    assert.equal(before.ok, true, before.error);
    assert.equal(before.amount, 2_300_000); // ضریب ثابت ۲ در tuition_coefficients
    await insertState(7, ['statusTitle'], ['مرخصی']);
    const after = await chargeByFormulaAction({ studentId: 7, termId: 10 });
    assert.equal(after.ok, true, after.error);
    const rows = (await ledger()).filter((r) => r.studentId === 7 && r.transactionType === 'TUITION_CHARGE');
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].amount), 1_000_000);
    assert.notEqual(Number(rows[0].amount), 2_300_000 + 1_000_000);
    assert.match(rows[0].description ?? '', /وضعیت «مرخصی»/);
  });

  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق (اجرای واقعی chargeTermTuition / chargeLeaveWithdrawalTuition روی PGlite)`);
  await pglite.close();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
