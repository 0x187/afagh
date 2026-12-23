import fs from 'node:fs';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  âœ“ ${name}`); }
  else { fail++; console.log(`  âœ— ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};
const ok = (name: string, cond: boolean) => eq(name, cond, true);

const sql = fs.readFileSync(new URL('../drizzle/0148_thesis_supervision_quotas.sql', import.meta.url), 'utf8');
const settings = fs.readFileSync(new URL('../src/lib/settings.ts', import.meta.url), 'utf8');

console.log('--- غ±. ط¬ط¯ط§ظˆظ„ ظ…ظ‡ط§ط¬ط±طھ 0148 ---');
for (const table of [
  'thesis_supervisor_quotas',
  'thesis_supervisor_research_areas',
  'thesis_supervision_requests',
  'thesis_supervision_members',
  'thesis_supervision_request_events',
  'thesis_quota_events',
]) {
  ok(`ط¬ط¯ظˆظ„ ${table}`, sql.includes(`CREATE TABLE IF NOT EXISTS "${table}"`));
  ok(`RLS ط¨ط±ط§غŒ ${table}`, sql.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`));
}

console.log('--- غ². ط§غŒظ†ط¯ع©ط³â€Œظ‡ط§ ظˆ ظ…ط­ط¯ظˆط¯غŒطھâ€Œظ‡ط§غŒ ع©ظ„غŒط¯غŒ ---');
ok('unique ط³ظ‡ظ…غŒظ‡', sql.includes('uq_thesis_quota_scope'));
ok('unique ظپط¹ط§ظ„ ط¯ط±ط®ظˆط§ط³طھ ط¯ط§ظ†ط´ط¬ظˆ', sql.includes('uq_thesis_request_active_student'));
ok('ط´ط§ط®طµ ط¬ط²ط¦غŒ ظپط¹ط§ظ„ ط±ظˆغŒ ظˆط¶ط¹غŒطھâ€Œظ‡ط§', sql.includes("WHERE \"status\" IN ('SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED')"));
ok('ط´ط§ط®طµ ط§ط³طھط§ط¯ ط³ظ‡ظ…غŒظ‡', sql.includes('idx_thesis_quota_supervisor'));
ok('ط´ط§ط®طµ ط¯ط±ط®ظˆط§ط³طھ ط³ظ‡ظ…غŒظ‡', sql.includes('idx_thesis_request_quota'));

console.log('--- غ³. majorId ط¯ط± ط³ظ‡ظ…غŒظ‡ NOT NULL ط§ط³طھ ---');
const quotaBlock = sql.match(/CREATE TABLE IF NOT EXISTS "thesis_supervisor_quotas" \(([\s\S]*?)\);/);
ok('ط¨ظ„ظˆع© ط¬ط¯ظˆظ„ ط³ظ‡ظ…غŒظ‡ ظ¾غŒط¯ط§ ط´ط¯', !!quotaBlock);
ok('majorId NOT NULL', /"majorId"\s+integer\s+NOT NULL/.test(quotaBlock?.[1] ?? ''));
ok('universityId NOT NULL', /"universityId"\s+integer\s+NOT NULL/.test(quotaBlock?.[1] ?? ''));
ok('academicYear NOT NULL', /"academicYear"\s+integer\s+NOT NULL/.test(quotaBlock?.[1] ?? ''));

console.log('--- غ´. طھظ†ط¸غŒظ…ط§طھ ظ¾ط§غŒط§ظ†â€Œظ†ط§ظ…ظ‡ ط¯ط± settings.ts ---');
ok('ع¯ط±ظˆظ‡ ظ¾ط§غŒط§ظ†â€Œظ†ط§ظ…ظ‡ ظˆ ط¯ظپط§ط¹', settings.includes("'ظ¾ط§غŒط§ظ†â€Œظ†ط§ظ…ظ‡ ظˆ ط¯ظپط§ط¹'"));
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
  ok(`ع©ظ„غŒط¯ ${key}`, settings.includes(`key: '${key}'`));
}

console.log(`\nظ†طھغŒط¬ظ‡: ${pass} ظ…ظˆظپظ‚ | ${fail} ط´ع©ط³طھ`);
process.exit(fail === 0 ? 0 : 1);
