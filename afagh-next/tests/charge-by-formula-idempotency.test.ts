/**
 * ★1 — تست رفتاری واقعیِ «شارژ فرمولی ایدمپاتنت» (chargeByFormulaAction)
 *
 * مسیر تحت آزمون:
 *   src/app/admin/finance/actions/ledger.ts:282 (chargeByFormulaAction)
 *   → src/lib/tuition-engine.ts:402 (chargeTermTuition)
 *   → یندکس جزئی uq_student_ledger_tuition_charge + ON CONFLICT DO UPDATE
 *
 * PostgreSQL واقعی در حافظه (PGlite) + Drizzle + DDL ساخته‌شده از کالبد
 * واقعی src/db/schema.ts. توابع computeFormulaTuition و computeTermTuition
 * **واقعاً اجرا می‌شوند** تا مبلغ شارژ با موتور شهریه مقایسه شود، نه با
 * فرمول قدیمی. فقط @/db، auth، security، audit، university-scope و settings
 * با require.cache stubاند.
 *
 * اجرا:
 *   npx tsx --import ./tests/helpers/register-server-only-stub.mjs tests/charge-by-formula-idempotency.test.ts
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

/** ساخت DDL حداقلی از تعریف واقعی جدول‌های Drizzle (بدون دست‌زدن به src/) */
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
  const settings: Record<string, string> = {};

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

  const { chargeByFormulaAction } =
    requireCjs('../src/app/admin/finance/actions/ledger.ts') as typeof import('../src/app/admin/finance/actions/ledger.ts');
  const { computeTermTuition } =
    requireCjs('../src/lib/tuition-engine.ts') as typeof import('../src/lib/tuition-engine.ts');
  const { computeFormulaTuition } =
    requireCjs('../src/lib/finance-engine/formulas.ts') as typeof import('../src/lib/finance-engine/formulas.ts');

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

  // ── دادهٔ پایه ─────────────────────────────────────────────────────────
  await pglite.exec(`
    INSERT INTO "universities" (id, code, title, kind, status, "isActive")
      VALUES (1, 'TEST', 'دانشگاه تست', 'MAIN', 'ACTIVE', 1);
    INSERT INTO "course_modes" (id, code, title, "appliesTuition", "universityId")
      VALUES (1, 'NORMAL', 'عادی', 1, 1), (2, 'EXEMPT', 'معاف', 0, 1);
    INSERT INTO "academic_terms" (id, "universityId", "termCode", title, "termType", "isSummer")
      VALUES (10, 1, '14051', 'نیمسال اول ۱۴۰۵', 'NORMAL', 0);
    INSERT INTO "tuition_rules" (id, code, title, "degreeLevelId", "fixedAmount", "perUnitTheory",
        "perUnitPractical", "perUnitGeneral", priority, "isActive", "universityId")
      VALUES (7, 'F-TEST', 'فرمول آزمایشی', 1, 1000000, 100000, 0, 0, 10, 1, 1);
    -- ضریب ثابت ۲: computeTermTuition ≠ computeFormulaTuition (برای اثبات تک‌منبع بودن)
    INSERT INTO "tuition_coefficients" (id, "termId", "fixed_coefficient", "variable_coefficient", "universityId")
      VALUES (1, 10, 2, 1, 1);
    INSERT INTO "students" (id, "userId", "studentCode", "universityId", "degreeLevelId", "regulationId", "entryYear", "studyingMode")
      VALUES (1, 11, 'S001', 1, 1, 1, 1404, 'NORMAL'),
             (2, 12, 'S002', 1, 1, 1, 1404, 'EXEMPT'),
             (3, 13, 'S003', 1, 1, 1, 1404, 'NORMAL');
    INSERT INTO "courses" (id, code, title, units, "theoreticalUnits", "practicalUnits", "courseType")
      VALUES (100, 'C100', 'درس تستی', 3, 3, 0, 'CORE');
    INSERT INTO "course_offerings" (id, "courseId", "termId", "offeringType", capacity, "universityId")
      VALUES (500, 100, 10, 'NORMAL', 30, 1);
    INSERT INTO "enrollments" (id, "studentId", "offeringId", status)
      VALUES (900, 1, 500, 'APPROVED'), (901, 3, 500, 'APPROVED');
  `);

  const ledger = async () => (await db.select().from(schema.student_ledger)).sort((a, b) => a.id - b.id);
  const audits = async () => (await db.select().from(schema.audit_logs)).sort((a, b) => a.id - b.id);
  const expectedTerm = await computeTermTuition(1, 10);
  const oldFormula = await computeFormulaTuition(1, 10);

  console.log('\n— chargeByFormulaAction رفتاری (PGlite) —');
  console.log(`  [مبنای مقایسه] computeTermTuition=${expectedTerm.totalTuition}، computeFormulaTuition(قدیمی)=${oldFormula.total}`);

  // (الف) دو بار فراخوانی ⇒ دقیقاً ۱ ردیف TUITION_CHARGE
  await t('(الف) دو بار chargeByFormulaAction ⇒ دقیقاً ۱ ردیف TUITION_CHARGE', async () => {
    const r1 = await chargeByFormulaAction({ studentId: 1, termId: 10 });
    const r2 = await chargeByFormulaAction({ studentId: 1, termId: 10 });
    assert.equal(r1.ok, true, r1.error);
    assert.equal(r2.ok, true, r2.error);
    assert.equal(r1.amount, expectedTerm.totalTuition);
    assert.equal(r2.amount, expectedTerm.totalTuition);
    const all = await ledger();
    assert.equal(all.filter((r) => r.transactionType === 'TUITION_CHARGE').length, 1);
  });

  // (د) مبلغ از computeTermTuition (نه computeFormulaTuition قدیمی) + referenceId=formula.id
  await t('(د) مبلغ برابر computeTermTuition است (نه فرمول قدیمی) و referenceId=formula.id', async () => {
    assert.notEqual(expectedTerm.totalTuition, oldFormula.total, 'پیش‌شرط: دو محاسبه باید متفاوت باشند');
    const all = await ledger();
    const row = all.find((r) => r.transactionType === 'TUITION_CHARGE')!;
    assert.equal(Number(row.amount), expectedTerm.totalTuition);
    assert.equal(Number(row.amount), 2_300_000);
    assert.notEqual(Number(row.amount), oldFormula.total);
    assert.equal(row.referenceId, 7);
    assert.match(row.description ?? '', /فرمول «فرمول آزمایشی»/);
  });

  // (هـ) ردیف audit_logs با FINANCE_TUITION_CHARGED_BY_FORMULA
  await t('(هـ) ممیزی FINANCE_TUITION_CHARGED_BY_FORMULA با مبلغ و referenceId ثبت می‌شود', async () => {
    const logs = (await audits()).filter((a) => a.action === 'FINANCE_TUITION_CHARGED_BY_FORMULA');
    assert.equal(logs.length, 2);
    const d = JSON.parse(logs[0].details!);
    assert.equal(d.amount, expectedTerm.totalTuition);
    assert.equal(d.referenceId, 7);
    assert.equal(d.formulaTitle, 'فرمول آزمایشی');
    assert.equal(d.studentId, 1);
  });

  // (ج) کد دورهٔ معاف ⇒ رد با پیام فارسی و صفر ردیف
  await t('(ج) کد دورهٔ معاف ⇒ رد با پیام فارسی و بدون ردیف دفتر', async () => {
    const before = (await ledger()).length;
    const res = await chargeByFormulaAction({ studentId: 2, termId: 10 });
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /معاف از سیستم شهریه/);
    assert.equal((await ledger()).length, before);
  });

  // (ب) دو فراخوانی همزمان ⇒ بدون شارژ مضاعف و بدون 25P02
  await t('(ب) دو فراخوانی همزمان ⇒ بدون شارژ مضاعف و بدون خطای 25P02', async () => {
    const [r1, r2] = await Promise.all([
      chargeByFormulaAction({ studentId: 3, termId: 10 }),
      chargeByFormulaAction({ studentId: 3, termId: 10 }),
    ]);
    assert.equal(r1.ok, true, r1.error);
    assert.equal(r2.ok, true, r2.error);
    assert.ok(!(r1.error ?? '').includes('25P02'));
    assert.ok(!(r2.error ?? '').includes('25P02'));
    const rows = (await ledger()).filter((r) => r.studentId === 3 && r.transactionType === 'TUITION_CHARGE');
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].amount), expectedTerm.totalTuition);
  });

  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق (اجرای واقعی chargeByFormulaAction + chargeTermTuition روی PGlite)`);
  await pglite.close();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
