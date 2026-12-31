#!/usr/bin/env node
/**
 * حذف امن ۵۶ کاربر قدیمیِ ادغام‌شدهٔ علامه که پس از اصلاح کد ملی دیگر هیچ student ندارند.
 *
 * شرایط حذف (سخت‌گیرانه):
 *  - uid در لیست کاربران قدیمی درگیر اصلاح کد ملی باشد
 *  - universityId=3
 *  - هیچ ردیفی در students به آن وصل نباشد
 *  - وابستگی‌های FK دارای داده فقط: user_roles / notifications / notification_deliveries
 *    (این ردیف‌های فرعی هم حذف می‌شوند؛ دادهٔ مالی/نمره/ارزشیابی به student وصل است نه user)
 *
 * پیش از حذف، بکاپ JSON از کاربران و ردیف‌های فرعی در /tmp نوشته می‌شود.
 * پیش‌فرض dry-run؛ اعمال با --apply
 */
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
const APPLY = process.argv.includes('--apply');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db' });
const uids = readFileSync('/tmp/old_uids_3.txt', 'utf8').split(/[,\s]+/).map(Number).filter(Boolean);

// Recompute orphans right now (must be uni 3 + zero students)
const res = await pool.query(`
  SELECT u.id, u."firstName", u."lastName", u."universityId",
         (SELECT count(*) FROM students s WHERE s."userId"=u.id) AS students
  FROM users u WHERE u.id = ANY($1)`, [uids]);

const orphans = res.rows.filter(r => Number(r.students) === 0 && r.universityId === 3).map(r => r.id);
const blocked = res.rows.filter(r => Number(r.students) > 0).map(r => ({ id: r.id, students: Number(r.students) }));
const wrongUni = res.rows.filter(r => Number(r.students) === 0 && r.universityId !== 3).map(r => r.id);

console.log('candidates', res.rowCount, 'orphansToDelete', orphans.length, 'blockedHasStudents', blocked.length, 'wrongUni', wrongUni.length);

// dependency safety: ensure no other FK table has rows for orphans
const fks = await pool.query(`
  SELECT DISTINCT tc.table_name t, kcu.column_name c
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu ON tc.constraint_name=kcu.constraint_name AND tc.table_schema=kcu.table_schema
  JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name=ccu.constraint_name AND ccu.table_schema=tc.table_schema
  WHERE tc.constraint_type='FOREIGN KEY' AND ccu.table_name='users' AND ccu.column_name='id' AND tc.table_schema='public'`);
const ALLOW_CHILD = new Set(['user_roles.userId', 'notifications.userId', 'notification_deliveries.userId']);
const blockers = [];
for (const { t, c } of fks.rows) {
  const key = `${t}.${c}`;
  const r = await pool.query(`SELECT count(*)::int n FROM "${t}" WHERE "${c}" = ANY($1)`, [orphans]);
  if (r.rows[0].n > 0 && !ALLOW_CHILD.has(key)) blockers.push({ key, n: r.rows[0].n });
}
if (blockers.length) {
  console.error('BLOCKED by other references:', JSON.stringify(blockers, null, 2));
  process.exit(2);
}

// backup
const backup = { deletedAt: new Date().toISOString(), apply: APPLY, users: [], roles: [], notifications: [], deliveries: [] };
const uRows = await pool.query(`SELECT * FROM users WHERE id = ANY($1)`, [orphans]);
backup.users = uRows.rows;
backup.roles = (await pool.query(`SELECT * FROM user_roles WHERE "userId" = ANY($1)`, [orphans])).rows;
backup.notifications = (await pool.query(`SELECT * FROM notifications WHERE "userId" = ANY($1)`, [orphans])).rows;
backup.deliveries = (await pool.query(`SELECT * FROM notification_deliveries WHERE "userId" = ANY($1)`, [orphans])).rows;
writeFileSync('/tmp/deleted_allameh_users_backup.json', JSON.stringify(backup, null, 2), 'utf8');
console.log('backup written: users', backup.users.length, 'roles', backup.roles.length, 'notif', backup.notifications.length, 'deliveries', backup.deliveries.length);

if (!APPLY) {
  console.log('DRY-RUN — no deletion. Re-run with --apply.');
  await pool.end();
  process.exit(0);
}

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query(`DELETE FROM notification_deliveries WHERE "userId" = ANY($1)`, [orphans]);
  await client.query(`DELETE FROM notifications WHERE "userId" = ANY($1)`, [orphans]);
  await client.query(`DELETE FROM user_roles WHERE "userId" = ANY($1)`, [orphans]);
  const del = await client.query(`DELETE FROM users WHERE id = ANY($1) AND "universityId"=3 RETURNING id`, [orphans]);
  await client.query('COMMIT');
  console.log('DELETED users:', del.rowCount);
} catch (e) {
  await client.query('ROLLBACK');
  console.error('DELETE FAILED, rolled back:', e.message);
  process.exit(1);
} finally {
  client.release();
  await pool.end();
}
