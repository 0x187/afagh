import fs from 'node:fs';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};
const ok = (name: string, cond: boolean) => eq(name, cond, true);

const sql = fs.readFileSync(new URL('../drizzle/0148_thesis_supervision_quotas.sql', import.meta.url), 'utf8');
const settings = fs.readFileSync(new URL('../src/lib/settings.ts', import.meta.url), 'utf8');

console.log('--- ۱. جداول مهاجرت 0148 ---');
for (const table of [
  'thesis_supervisor_quotas',
  'thesis_supervisor_research_areas',
  'thesis_supervision_requests',
  'thesis_supervision_members',
  'thesis_supervision_request_events',
  'thesis_quota_events',
]) {
  ok(`جدول ${table}`, sql.includes(`CREATE TABLE IF NOT EXISTS "${table}"`));
  ok(`RLS برای ${table}`, sql.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`));
}

console.log('--- ۲. ایندکس‌ها و محدودیت‌های کلیدی ---');
ok('unique سهمیه', sql.includes('uq_thesis_quota_scope'));
ok('unique فعال درخواست دانشجو', sql.includes('uq_thesis_request_active_student'));
ok('شاخص جزئی فعال روی وضعیت‌ها', sql.includes(`WHERE "status" IN ('SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED')`));
ok('شاخص استاد سهمیه', sql.includes('idx_thesis_quota_supervisor'));
ok('شاخص درخواست سهمیه', sql.includes('idx_thesis_request_quota'));

console.log('--- ۳. majorId در سهمیه NOT NULL است ---');
const quotaBlock = sql.match(/CREATE TABLE IF NOT EXISTS "thesis_supervisor_quotas" \(([\s\S]*?)\);/);
ok('بلوک جدول سهمیه پیدا شد', !!quotaBlock);
ok('majorId NOT NULL', /"majorId"\s+integer\s+NOT NULL/.test(quotaBlock?.[1] ?? ''));
ok('universityId NOT NULL', /"universityId"\s+integer\s+NOT NULL/.test(quotaBlock?.[1] ?? ''));
ok('academicYear NOT NULL', /"academicYear"\s+integer\s+NOT NULL/.test(quotaBlock?.[1] ?? ''));

console.log('--- ۴. تنظیمات پایان‌نامه در settings.ts ---');
ok('گروه پایان‌نامه و دفاع', settings.includes("'پایان‌نامه و دفاع'"));
for (const key of [
  'THESIS_QUOTA_ENABLED',
  'THESIS_QUOTA_REQUIRE_APPROVAL',
  'THESIS_DEFAULT_SUPERVISOR_CAPACITY',
  'THESIS_SUPERVISOR_DECISION_SLA_DAYS',
  'THESIS_SUPERVISOR_ESCALATION_DAYS',
  'THESIS_ENROLLMENT_GATE_MODE',
  'THESIS_RESEARCH_AREAS_ENABLED',
  'THESIS_REQUIRED_DOCUMENTS',
]) {
  ok(`کلید ${key}`, settings.includes(`key: '${key}'`));
}

console.log(`\nنتیجه: ${pass} موفق | ${fail} شکست`);
process.exit(fail === 0 ? 0 : 1);
