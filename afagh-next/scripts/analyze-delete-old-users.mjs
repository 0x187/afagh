#!/usr/bin/env node
/**
 * تحلیل کاربران قدیمیِ ادغام‌شدهٔ علامه پس از اصلاح کد ملی.
 * فقط خواندنی: تعداد student باقی‌مانده و ارجاع‌های FK به users را گزارش می‌کند.
 *
 * Usage: node scripts/analyze-delete-old-users.mjs /tmp/old_uids_3.txt
 */
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db' });
const file = process.argv[2] || '/tmp/old_uids_3.txt';
const uids = readFileSync(file, 'utf8').split(/[,\s]+/).map(Number).filter(Boolean);

const fks = await pool.query(`
  SELECT DISTINCT tc.table_name AS t, kcu.column_name AS c
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage ccu
    ON tc.constraint_name = ccu.constraint_name AND ccu.table_schema = tc.table_schema
  WHERE tc.constraint_type='FOREIGN KEY' AND ccu.table_name='users' AND ccu.column_name='id'
    AND tc.table_schema='public'
  ORDER BY 1,2`);

// student counts
const stu = await pool.query(`SELECT "userId" uid, count(*) n FROM students WHERE "userId" = ANY($1) GROUP BY 1`, [uids]);
const stuCount = new Map(stu.rows.map(r => [r.uid, Number(r.n)]));

const orphan = uids.filter(u => !stuCount.has(u));
const withStudents = uids.filter(u => stuCount.has(u));

// references for orphan set (and all set for context)
async function refCounts(idSet) {
  const out = {};
  for (const { t, c } of fks.rows) {
    try {
      const q = `SELECT count(*)::int n FROM "${t}" WHERE "${c}" = ANY($1)`;
      const r = await pool.query(q, [idSet]);
      if (r.rows[0].n > 0) out[`${t}.${c}`] = r.rows[0].n;
    } catch (e) {
      out[`${t}.${c}`] = `ERR:${String(e.message).slice(0, 80)}`;
    }
  }
  return out;
}

const orphanRefs = await refCounts(orphan);
const allRefs = await refCounts(uids);

// per-orphan detail for any non-role reference
const perUser = [];
for (const u of orphan) {
  const refs = {};
  for (const { t, c } of fks.rows) {
    if (t === 'user_roles') continue;
    try {
      const r = await pool.query(`SELECT count(*)::int n FROM "${t}" WHERE "${c}"=$1`, [u]);
      if (r.rows[0].n > 0) refs[`${t}.${c}`] = r.rows[0].n;
    } catch { /* ignore */ }
  }
  perUser.push({ uid: u, refs });
}
const orphansWithBusinessRefs = perUser.filter(x => Object.keys(x.refs).length);

const report = {
  totalOldUids: uids.length,
  withStudents: withStudents.length,
  orphanNoStudents: orphan.length,
  orphanUids: orphan,
  withStudentsDetail: withStudents.map(u => ({ uid: u, students: stuCount.get(u) })),
  orphanRefCountsAggregate: orphanRefs,
  allOldUserRefCountsAggregate: allRefs,
  orphansWithNonRoleReferences: orphansWithBusinessRefs,
};
writeFileSync('/tmp/delete_old_users_report.json', JSON.stringify(report, null, 2), 'utf8');
console.log('total', uids.length, 'withStudents', withStudents.length, 'orphan', orphan.length);
console.log('orphan aggregate refs:', JSON.stringify(orphanRefs, null, 2));
console.log('orphans with non-role refs:', orphansWithBusinessRefs.length);
console.log('sample withStudents:', report.withStudentsDetail.slice(0, 15));
await pool.end();
