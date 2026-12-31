#!/usr/bin/env node
/**
 * بررسی نهایی ردیف‌های خاص شمس که اسکریپت اصلی sync گزارش می‌کند:
 *  - کد درس بدشکل: -117116 / 118116-  (نرمال‌سازی با حذف '-')
 *  - ترم خام 1411 (فرمول درست → 14011)
 *  - ترم‌های معادلسازی 101-104 (با سال ورود دانشجو → <entryYear><suffix>)
 * فقط خواندنی؛ وجود enrollment را در prod بررسی می‌کند.
 */
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db' });
const FILE = process.argv[2] || '/tmp/hamava_all_lessons.jsonl';
const norm = v => String(v ?? '').trim();
function mapTermFixed(raw, entryYear) {
  const s = norm(raw);
  if (/^1[34]\d{3}$/.test(s)) return s;
  if (/^14\d{2}$/.test(s)) return `140${s[2]}${s[3]}`; // 1401->14001, 1411->14011
  if (/^[89]\d{2}$/.test(s)) return `13${s}`;
  if (/^4\d{2}$/.test(s)) return `140${s[1]}${s[2]}`;
  // 101-104 equivalency terms were reconciled by a dedicated script (suffix 4..7); excluded here.
  return s;
}
function normCourse(c) {
  let s = norm(c);
  if (s.startsWith('-')) s = s.slice(1);
  if (s.endsWith('-')) s = s.slice(0, -1);
  return s;
}
const isSpecial = r => {
  const tc = norm(r.TermCode); const lc = norm(r.LessonCode);
  return lc.startsWith('-') || lc.endsWith('-') || tc === '1411';
};
const rl = readline.createInterface({ input: createReadStream(FILE), crlfDelay: Infinity });
let total = 0, special = 0, exists = 0, missing = 0, noStudent = 0, noTerm = 0, noCourse = 0, noOffering = 0;
const missingRows = [];
for await (const line of rl) {
  if (!line.trim()) continue;
  total++;
  let r; try { r = JSON.parse(line); } catch { continue; }
  if (!isSpecial(r)) continue;
  special++;
  const stno = norm(r.StudentNumber);
  const su = await pool.query(`SELECT s.id, s."entryYear" FROM students s WHERE s."universityId"=4 AND s."studentCode"=$1`, [stno]);
  if (!su.rowCount) { noStudent++; continue; }
  const { id: sid, entryyear } = su.rows[0];
  const termCode = mapTermFixed(r.TermCode, entryyear);
  const t = await pool.query(`SELECT id FROM academic_terms WHERE "universityId"=4 AND "termCode"=$1`, [termCode]);
  if (!t.rowCount) { noTerm++; if (missingRows.length < 60) missingRows.push({ stno, rawTerm: r.TermCode, termCode, course: r.LessonCode, reason: 'noTerm' }); continue; }
  const courseCode = normCourse(r.LessonCode);
  const c = await pool.query(`SELECT id FROM courses WHERE "universityId"=4 AND code=$1`, [courseCode]);
  if (!c.rowCount) { noCourse++; if (missingRows.length < 60) missingRows.push({ stno, termCode, course: courseCode, reason: 'noCourse' }); continue; }
  const g = Number(r.LessonGroup);
  const o = await pool.query(`SELECT id FROM course_offerings WHERE "termId"=$1 AND "courseId"=$2 AND "groupNumber"=$3`, [t.rows[0].id, c.rows[0].id, Number.isFinite(g) ? Math.trunc(g) : 1]);
  if (!o.rowCount) { noOffering++; if (missingRows.length < 60) missingRows.push({ stno, termCode, course: courseCode, group: r.LessonGroup, reason: 'noOffering' }); continue; }
  const e = await pool.query(`SELECT 1 FROM enrollments WHERE "studentId"=$1 AND "offeringId"=$2`, [sid, o.rows[0].id]);
  if (e.rowCount) exists++;
  else { missing++; if (missingRows.length < 60) missingRows.push({ stno, termCode, course: courseCode, group: r.LessonGroup, reason: 'missingEnrollment' }); }
}
console.log(JSON.stringify({ total, special, exists, missing, noStudent, noTerm, noCourse, noOffering }, null, 2));
console.log('missing/sample:', JSON.stringify(missingRows.slice(0, 40), null, 1));
await pool.end();
