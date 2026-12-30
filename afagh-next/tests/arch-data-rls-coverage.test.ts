/**
 * Data-layer architecture guard: RLS read-path coverage & non-vacuous
 * pg-hardening.sql grant/policy parsing. Runs offline (no DB, no network).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHardeningSql, splitSqlStatements, runRlsCoverageAudit } from '../scripts/rls-coverage-audit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NEXT = path.join(HERE, '..');
const hardeningSql = readFileSync(path.join(NEXT, 'src/db/pg-hardening.sql'), 'utf8');

let pass = 0;
const fail: string[] = [];
const t = (name: string, fn: () => void): void => {
  try {
    fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e: any) {
    fail.push(name + ': ' + (e?.message ?? e));
    console.log('  ✗ ' + name + '\n      ' + (e?.message ?? e));
  }
};

console.log('\n══ RLS coverage audit ══');
const report = runRlsCoverageAudit();

t('zero unmitigated unscoped owner-pool reads', () => {
  assert.equal(report.summary.unmitigatedUnscopedCount, 0,
    JSON.stringify(report.unmitigatedUnscoped, null, 2));
});

t('zero withUserRls safety issues', () => {
  assert.equal(report.summary.rlsSafetyIssueCount, 0,
    JSON.stringify(report.paths.flatMap((p: any) => p.rlsSafetyIssues), null, 2));
});

t('no needs-review portal read paths', () => {
  assert.equal(report.summary.riskCounts['needs-review'] || 0, 0);
});

console.log('\n══ Non-vacuous pg-hardening.sql parsing ══');
const h = parseHardeningSql(hardeningSql);
const actualGrantLines = hardeningSql
  .split('\n')
  .map(l => l.trim())
  .filter(l => /^GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)\b.*\bTO\s+afagh_app\b/i.test(l));

t('parsed INSERT / UPDATE / DELETE grants are non-empty and match actual GRANT lines', () => {
  const g = h.summaryGrants;
  // F4 (0194): GRANT SELECT ON ALL TABLES حذف شده و با فهرست صریح حداقلی جایگزین شده است
  assert.equal(g.selectAllTables, false, 'F4: GRANT SELECT ON ALL TABLES must not exist');
  for (const table of [
    'student_ledger', 'student_subject_fees', 'student_course_tuition_overrides',
    'announcements', 'term_windows', 'polls', 'message_center_messages',
    'academic_terms', 'tuition_rules',
  ]) {
    assert.equal(h.hasSelectGrant(table), true, `explicit SELECT grant missing for ${table}`);
    // برخی policyها در مایگریشن‌های اختصاصی خود تعریف شدهاند، نه pg-hardening.sql
    const policiesOutsideHardening = [
      'academic_terms', 'tuition_rules',
      'announcements', 'term_windows', 'polls', 'message_center_messages',
    ];
    assert.equal(h.selectPolicyTables.has(table) || policiesOutsideHardening.includes(table), true,
      `SELECT policy missing for ${table}`);
  }
  assert.ok(g.insert.length > 0, 'INSERT grants parsed empty (vacuous write-grant check)');
  assert.ok(Object.keys(g.update).length > 0, 'UPDATE grants parsed empty (vacuous write-grant check)');
  assert.ok(g.delete.length > 0, 'DELETE grants parsed empty (vacuous write-grant check)');
  assert.ok(actualGrantLines.length >= 6, 'expected explicit DML GRANT lines for afagh_app');

  const hasLine = (priv: string, table: string) => actualGrantLines.some(l =>
    new RegExp(`^GRANT\\s+[^;]*\\b${priv}\\b[^;]*\\b"?${table}"?\\b[^;]*\\bTO\\s+afagh_app\\b`, 'i').test(l));
  for (const table of g.insert) assert.ok(hasLine('INSERT', table), `INSERT grant missing for ${table}`);
  for (const table of g.delete) assert.ok(hasLine('DELETE', table), `DELETE grant missing for ${table}`);
  for (const table of Object.keys(g.update)) assert.ok(hasLine('UPDATE', table), `UPDATE grant missing for ${table}`);

  // Column-scoped UPDATE grant on enrollments must be preserved.
  assert.deepEqual(g.update.enrollments?.sort(),
    ['hasAcceptedSameDayExam', 'status', 'waitlistPosition']);
  assert.equal(h.canUpdate('enrollments', ['status']), true);
  assert.equal(h.canUpdate('enrollments', ['studentId']), false);
});

t('RLS-enabled tables and policies parsed non-vacuously', () => {
  assert.ok(h.rlsTables.size > 100, 'ENABLE ROW LEVEL SECURITY count too low');
  assert.ok(h.selectPolicyTables.size > 100, 'SELECT policy table count too low');
  const policyCount = [...h.policies.values()].reduce((n, arr) => n + arr.length, 0);
  assert.ok(policyCount > 100, 'CREATE POLICY count too low');
  assert.equal(report.hardening.rlsEnabledCount, h.rlsTables.size);
  assert.equal(report.hardening.tablesWithAfaghAppSelectPolicy, h.selectPolicyTables.size);
  assert.equal(report.hardening.policyCount, policyCount);
});

t('REVOKE SELECT deny list parsed from hardening SQL', () => {
  // The REVOKE spans multiple lines in pg-hardening.sql, so check whole
  // statements (splitSqlStatements) rather than single lines.
  const revokeStmts = splitSqlStatements(hardeningSql)
    .filter(s => /^REVOKE\s+SELECT\b[\s\S]*\bFROM\s+afagh_app\b/i.test(s.trim()));
  assert.ok(revokeStmts.length > 0, 'expected at least one REVOKE SELECT ... FROM afagh_app statement');
  assert.ok(h.summaryGrants.selectRevokedTables.length > 0);
  for (const t of h.summaryGrants.selectRevokedTables) assert.equal(h.hasSelectGrant(t), false);
});

console.log('\n--- Student finance / transcript RLS wiring ---');
const studentDetail = readFileSync(path.join(NEXT, 'src/lib/finance-engine/student-detail.ts'), 'utf8');
t('getStudentFinance accepts userId and uses withUserRls for scoped reads', () => {
  assert.match(studentDetail, /userId\?: number/);
  assert.match(studentDetail, /withUserRls\(opts\.userId/);
  assert.doesNotMatch(studentDetail, /\bawait db\.select\(/);
  assert.doesNotMatch(studentDetail, /\bdb\.select\(/);
});
for (const rel of ['src/app/student/finance/page.tsx', 'src/app/student/finance/transcript/page.tsx']) {
  t(`${rel} passes userId to getStudentFinance`, () => {
    const src = readFileSync(path.join(NEXT, rel), 'utf8');
    assert.match(src, /getStudentFinance\(me\.id,\s*\{\s*userId:\s*user\.id\s*\}\)/);
  });
}
const transcriptView = readFileSync(path.join(NEXT, 'src/app/student/transcript/TranscriptView.tsx'), 'utf8');
t('TranscriptView wraps student-owned reads in withUserRls', () => {
  assert.match(transcriptView, /const myRecords = await withUserRls\(user\.id/);
  assert.match(transcriptView, /const \[identity\] = await withUserRls\(user\.id/);
  assert.match(transcriptView, /const transcriptReqRows = await withUserRls\(user\.id/);
  assert.match(transcriptView, /const reviewRequestRows = objectionCourseIds\.length\s+\?\s+await withUserRls\(user\.id/);
});

console.log('\n--- Offerings / schedules / poll votes RLS ---');
for (const tbl of ['course_offerings', 'schedules', 'poll_votes']) {
  t(`${tbl} has RLS enabled in hardening`, () => {
    assert.match(hardeningSql, new RegExp(`ALTER TABLE "${tbl}" ENABLE ROW LEVEL SECURITY`));
  });
}
t('offerings/schedules/poll_votes policies exist', () => {
  for (const p of [
    'CREATE POLICY offerings_read ON "course_offerings"',
    'CREATE POLICY offerings_staff_upd ON "course_offerings"',
    'CREATE POLICY schedules_read ON "schedules"',
    'CREATE POLICY schedules_staff_ins ON "schedules"',
    'CREATE POLICY schedules_staff_upd ON "schedules"',
    'CREATE POLICY pollvotes_self_read ON "poll_votes"',
    'CREATE POLICY pollvotes_self_ins ON "poll_votes"',
  ]) assert.ok(hardeningSql.includes(p), `missing policy: ${p}`);
});
t('student schedule page reads enrollments/offerings/schedules via withUserRls', () => {
  const src = readFileSync(path.join(NEXT, 'src/app/student/schedule/page.tsx'), 'utf8');
  assert.match(src, /withUserRls\(user\.id/);
  assert.match(src, /from\(enrollments\)/);
  assert.match(src, /from\(schedules\)/);
});
t('TranscriptView finalized-offerings read via withUserRls', () => {
  assert.match(transcriptView, /finalizedOfferingRows = offeringIds\.length[\s\S]*?withUserRls\(user\.id/);
});

console.log(`\n${pass} passed, ${fail.length} failed`);
if (fail.length) {
  console.error(fail.join('\n'));
  process.exit(1);
}
process.exit(0);
