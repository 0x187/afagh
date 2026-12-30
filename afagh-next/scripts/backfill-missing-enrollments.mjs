#!/usr/bin/env node
/**
 * بک‌فیل انتخاب‌واحدهای جاافتادهٔ ممیزی‌شده (نژند 43 / افاق 36).
 * - دانشجوی ناموجود را با مقادیر پیش‌فرض معتبر همان دانشگاه می‌سازد (--create-students).
 * - آفرینگ ناموجود (ترم/درس/گروه) را می‌سازد.
 * - enrollment را با همان نگاشت وضعیت/نمرهٔ import-sama-afagh درج می‌کند.
 * - idempotent: وجود (studentId,offeringId) → skip.
 *
 * پیش‌فرض dry-run. اعمال: --apply --create-students
 *   node scripts/backfill-missing-enrollments.mjs --file /tmp/backfill_candidates.jsonl
 *   node scripts/backfill-missing-enrollments.mjs --file /tmp/backfill_candidates.jsonl --apply --create-students
 */
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const k = a.slice(2); args[k] = (process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) ? process.argv[++i] : 'true'; }
}
const FILE = args.file || '/tmp/backfill_candidates.jsonl';
const APPLY = args.apply === 'true';
const CREATE_STUDENTS = args['create-students'] === 'true';
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db' });

const EXEMPT_MS = new Set(['3', '16', '17', '32']);
const PASSNG_MS = new Set(['12', '18', '23', '27', '40', '50', '53', '54']);
const FAILNG_MS = new Set(['2', '22', '51', '24']);
const DROP_MS = new Set(['4', '5', '6', '7', '8', '9', '14', '15', '20', '28', '29', '200', '201', '300', '931', '941', '951', '-91', '-1', '-3', '-4', '-5', '-6', '55', '52']);
function mapGrade(ms, mark) {
  ms = String(ms ?? '').trim();
  const n = Number(String(mark ?? '').trim());
  const valid = mark !== '' && mark != null && Number.isFinite(n) && n >= 0 && n <= 20 ? n : null;
  let gs;
  if (EXEMPT_MS.has(ms)) gs = 'FINALIZED';
  else if (valid !== null) gs = 'FINALIZED';
  else if (PASSNG_MS.has(ms) || FAILNG_MS.has(ms) || DROP_MS.has(ms)) gs = 'FINALIZED';
  else gs = 'PENDING';
  const dropped = DROP_MS.has(ms);
  return { gradeValue: valid, gradeStatus: gs, status: dropped ? 'DROPPED' : 'REGISTERED' };
}
const norm = v => String(v ?? '').trim();
const ng = v => { const s = norm(v); const n = Number(s); return s && Number.isFinite(n) ? String(Math.trunc(n)) : s; };

async function readCandidates() {
  const rows = [];
  const rl = readline.createInterface({ input: createReadStream(FILE), crlfDelay: Infinity });
  for await (const line of rl) { const t = line.trim(); if (t) rows.push(JSON.parse(t)); }
  return rows;
}

async function main() {
  const cands = await readCandidates();
  const client = await pool.connect();
  const stats = { total: cands.length, inserted: 0, skippedExisting: 0, studentsCreated: 0, usersCreated: 0, offeringsCreated: 0, missingStudentNoCreate: 0, errors: 0 };
  const errors = [];
  const touchedOfferings = new Set();
  try {
    // caches per university
    const uniDefaults = new Map();
    const termCache = new Map();   // uni|code -> id
    const courseCache = new Map();
    const studentCache = new Map(); // uni|code -> id
    const offeringCache = new Map(); // uni|term|course|group -> id
    const tcOfferings = new Map();  // uni|term|course -> [{id,group}]

    async function defaults(uni) {
      if (uniDefaults.has(uni)) return uniDefaults.get(uni);
      const d = await client.query(`SELECT
        (SELECT "degreeLevelId" FROM students WHERE "universityId"=$1 GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) deg,
        (SELECT "regulationId" FROM students WHERE "universityId"=$1 GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) reg`, [uni]);
      const v = d.rows[0] || {};
      uniDefaults.set(uni, { deg: v.deg, reg: v.reg });
      return uniDefaults.get(uni);
    }
    async function termId(uni, code) {
      const k = `${uni}|${code}`;
      if (termCache.has(k)) return termCache.get(k);
      const r = await client.query(`SELECT id FROM academic_terms WHERE "universityId"=$1 AND "termCode"=$2`, [uni, code]);
      const id = r.rows[0]?.id || null; termCache.set(k, id); return id;
    }
    async function courseId(uni, code) {
      const k = `${uni}|${code}`;
      if (courseCache.has(k)) return courseCache.get(k);
      const r = await client.query(`SELECT id FROM courses WHERE "universityId"=$1 AND code=$2`, [uni, code]);
      const id = r.rows[0]?.id || null; courseCache.set(k, id); return id;
    }
    async function studentId(uni, code, info, entryYear) {
      const k = `${uni}|${code}`;
      if (studentCache.has(k)) return studentCache.get(k);
      const ex = await client.query(`SELECT id FROM students WHERE "universityId"=$1 AND "studentCode"=$2`, [uni, code]);
      if (ex.rowCount) { studentCache.set(k, ex.rows[0].id); return ex.rows[0].id; }
      if (!CREATE_STUDENTS) { stats.missingStudentNoCreate++; return null; }
      const { deg, reg } = await defaults(uni);
      if (!deg || !reg) throw new Error(`no degree/regulation default for uni ${uni}`);
      // name parse: "Family - First"
      let first = info?.name || `دانشجوی ${code}`, last = info?.family || '';
      if (!last && first.includes('-')) { const parts = first.split('-').map(s => s.trim()); if (parts.length >= 2) { last = parts[0]; first = parts.slice(1).join(' '); } }
      if (!last) last = first;
      if (!first) first = `دانشجوی ${code}`;
      let uid;
      if (APPLY) {
        const u = await client.query(
          `INSERT INTO users ("firstName","lastName","passwordHash","isAlive","isActive","mustChangePassword","universityId")
           VALUES ($1,$2,$3,1,1,0,$4) RETURNING id`,
          [first.slice(0, 100), last.slice(0, 100), 'MIGRATED:' + randomBytes(8).toString('hex'), uni]);
        uid = u.rows[0].id; stats.usersCreated++;
        const s = await client.query(
          `INSERT INTO students ("userId","studentCode","degreeLevelId","regulationId","entryYear","entryTerm","status","quotaType","universityId","currentTermNo","extraAllowedSemesters","extraAllowedProbations")
           VALUES ($1,$2,$3,$4,$5,1,'ACTIVE','NORMAL',$6,1,0,0) RETURNING id`,
          [uid, code, deg, reg, entryYear || 1400, uni]);
        var sid = s.rows[0].id; stats.studentsCreated++;
      } else {
        sid = -1; stats.studentsCreated++; stats.usersCreated++;
      }
      studentCache.set(k, sid); return sid;
    }
    async function offeringFor(uni, term, course, group, fixedId) {
      if (fixedId) {
        const v = await client.query(`SELECT id FROM course_offerings WHERE id=$1`, [fixedId]);
        if (v.rowCount) return fixedId;
      }
      const tid = await termId(uni, term); const cid = await courseId(uni, course);
      if (!tid || !cid) return null;
      const tk = `${uni}|${term}|${course}`;
      if (!tcOfferings.has(tk)) {
        const r = await client.query(`SELECT id,"groupNumber" FROM course_offerings WHERE "termId"=$1 AND "courseId"=$2`, [tid, cid]);
        tcOfferings.set(tk, r.rows.map(x => ({ id: x.id, group: ng(x.groupNumber) })));
      }
      const list = tcOfferings.get(tk);
      const g = ng(group) || '1';
      let hit = list.find(x => x.group === g) || list.find(x => x.group === '1') || list[0];
      if (hit) return hit.id;
      // create group 1
      if (!APPLY) { stats.offeringsCreated++; return -1; }
      const ins = await client.query(
        `INSERT INTO course_offerings ("termId","courseId","groupNumber",capacity,"enrolledCount","offeringType","isActive","universityId")
         VALUES ($1,$2,1,200,0,'NORMAL',1,$3) RETURNING id`, [tid, cid, uni]);
      const oid = ins.rows[0].id;
      list.push({ id: oid, group: '1' });
      stats.offeringsCreated++;
      return oid;
    }

    for (const c of cands) {
      try {
        const sid = await studentId(c.universityId, c.studentCode, c.newStudent, c.entryYear);
        if (sid === null) { errors.push({ code: c.studentCode, error: 'student missing and create disabled' }); continue; }
        const oid = await offeringFor(c.universityId, c.termCode, c.courseCode, c.sourceGroup, c.offeringId);
        if (!oid || oid < 0) { if (oid === null) errors.push({ code: c.studentCode, error: 'term/course not found', term: c.termCode, course: c.courseCode }); continue; }
        if (APPLY && sid > 0 && oid > 0) {
          const ex = await client.query(`SELECT id FROM enrollments WHERE "studentId"=$1 AND "offeringId"=$2`, [sid, oid]);
          if (ex.rowCount) { stats.skippedExisting++; continue; }
          const g = mapGrade(c.markStat, c.mark);
          await client.query(
            `INSERT INTO enrollments ("studentId","offeringId",status,"gradeValue","gradeStatus","hasEvaluated","registeredAt","samaGradeStatusCode","originalSamaCode","universityId")
             VALUES ($1,$2,$3,$4,$5,0,now(),$6,$7,$8)`,
            [sid, oid, g.status, g.gradeValue, g.gradeStatus, norm(c.markStat) || null, norm(c.susCode).slice(0, 10) || null, c.universityId]);
          stats.inserted++;
          touchedOfferings.add(oid);
        } else {
          // dry run: detect existing if ids resolvable (sid may be -1 for would-create)
          stats.inserted++;
          if (oid > 0 && sid > 0) {
            const ex = await client.query(`SELECT 1 FROM enrollments WHERE "studentId"=$1 AND "offeringId"=$2`, [sid, oid]);
            if (ex.rowCount) { stats.skippedExisting++; stats.inserted--; }
          }
          touchedOfferings.add(oid);
        }
      } catch (e) {
        stats.errors++; errors.push({ code: c.studentCode, term: c.termCode, course: c.courseCode, error: String(e.message || e).slice(0, 200) });
      }
    }

    // recompute enrolledCount for touched offerings (actual enrollment rows)
    if (APPLY) {
      for (const oid of touchedOfferings) {
        if (oid > 0) await client.query(
          `UPDATE course_offerings o SET "enrolledCount" = (SELECT count(*) FROM enrollments e WHERE e."offeringId"=o.id) WHERE o.id=$1`, [oid]);
      }
    }
  } finally {
    client.release(); await pool.end();
  }
  console.log(JSON.stringify({ mode: APPLY ? 'apply' : 'dry-run', createStudents: CREATE_STUDENTS, ...stats, touchedOfferings: touchedOfferings.size }, null, 2));
  if (errors.length) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync('/tmp/backfill_errors.json', JSON.stringify(errors, null, 2), 'utf8');
    console.log('errors sample:', errors.slice(0, 15));
  }
}
main().catch(e => { console.error(e); process.exit(1); });
