#!/usr/bin/env node
/**
 * مقایسه و تکمیل ثبت‌نام/نمرات دانشجویان شمس (universityId=4) از منبع هم‌آوا (Hamava).
 *
 * منبع: خروجی JSONL استخراج‌شده از بکاپ SQL Server هم‌آوا (Education.StudentLessons + ...).
 * رفتار: فقط ردیف‌های مفقود را درج می‌کند (idempotent, ON CONFLICT DO NOTHING). هیچ ردیف موجودی را
 * بازنویسی نمی‌کند؛ اختلاف‌های موجود را گزارش می‌کند.
 *
 * اجرا:
 *   node scripts/sync-shams-hamava-enrollments.mjs --file /tmp/hamava_all_lessons.jsonl --dry
 *   node scripts/sync-shams-hamava-enrollments.mjs --file /tmp/hamava_all_lessons.jsonl
 *   node scripts/sync-shams-hamava-enrollments.mjs --file /tmp/hamava_all_lessons.jsonl --student 9111311034
 *
 * DATABASE_URL یا --db قابل استفاده است.
 */
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import pg from 'pg';

const { Pool } = pg;

const raw = process.argv.slice(2);
const args = {};
for (let i = 0; i < raw.length; i++) {
  if (raw[i].startsWith('--')) {
    const key = raw[i].slice(2);
    args[key] = (raw[i + 1] && !raw[i + 1].startsWith('--')) ? raw[++i] : 'true';
  }
}

const FILE = args.file || '/tmp/hamava_all_lessons.jsonl';
const DRY = args.dry === 'true';
const ONLY_STUDENT = args.student ? String(args.student).trim() : '';
const UNIVERSITY_ID = 4; // شمس
const dbUrl = args.db || process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db';
const pool = new Pool({ connectionString: dbUrl });

// Hamava status semantics (from LessonGradeStatuses / StudentLessonStatuses)
const DROP_LGS = new Set([5, 6, 12, 13, 18]); // آیین‌نامه‌ای، اضطراری، پزشکی، شورای آموزشی، حذف توسط استاد
const DROP_SLS = new Set([2, 10]); // حذف در حذف‌و‌اضافه، حذف توسط آموزش

function mapTermCode(hamavaTermCode) {
  const s = String(hamavaTermCode || '').trim();
  if (!s) return '';
  // already in prod format (139xx or 140xx)
  if (/^1[34]\d{3}$/.test(s)) return s;
  // 4-digit like 1401 -> 14001, 1411 -> 14011
  if (/^14\d{2}$/.test(s)) return `14${s[2]}0${s[3]}`;
  // 3-digit normal academic terms 8xx/9xx: 891->13891, 901->13901, 911->13911, 991->13991
  if (/^[89]\d{2}$/.test(s)) return `13${s}`;
  // 3-digit 401/411 style -> 14001/14011
  if (/^4\d{2}$/.test(s)) return `14${s[1]}0${s[2]}`;
  // 101-108 equivalency terms: no known standard prod code; keep raw (will be reported missing)
  return s;
}

function toInt(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

function normGrade(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return n;
}

function isDropped(row) {
  const lgs = toInt(row.LessonGradeStatusId);
  const sls = toInt(row.StudentLessonStatusId);
  if (lgs !== null && DROP_LGS.has(lgs)) return true;
  if (sls !== null && DROP_SLS.has(sls)) return true;
  return false;
}

function gradeStatusFor(row, dropped, grade) {
  // Keep consistent with existing import: drops are FINALIZED.
  if (dropped) return 'FINALIZED';
  if (grade !== null) return 'FINALIZED';
  // No grade, not dropped (e.g. lgs=7 نمره گزارش نشده, sls=1 انتخاب واحد)
  return 'NOT_ENTERED';
}

function origCode(row) {
  const lgs = toInt(row.LessonGradeStatusId);
  const sls = toInt(row.StudentLessonStatusId);
  return `H${lgs ?? 'x'}-${sls ?? 'x'}`.slice(0, 10);
}

async function loadProd(client) {
  const students = new Map(); // studentCode -> {id, studentCode}
  const stRes = await client.query(
    `SELECT id, "studentCode" FROM students WHERE "universityId"=$1 AND "studentCode" IS NOT NULL AND "studentCode" <> ''`,
    [UNIVERSITY_ID],
  );
  for (const r of stRes.rows) students.set(String(r.studentCode).trim(), r);

  const terms = new Map(); // termCode -> {id, termCode, startDate}
  const tRes = await client.query(
    `SELECT id, "termCode", "startDate" FROM academic_terms WHERE "universityId"=$1`,
    [UNIVERSITY_ID],
  );
  for (const r of tRes.rows) terms.set(String(r.termCode).trim(), r);

  const courses = new Map(); // code -> {id, code}
  const cRes = await client.query(
    `SELECT id, code FROM courses WHERE "universityId"=$1`,
    [UNIVERSITY_ID],
  );
  for (const r of cRes.rows) courses.set(String(r.code).trim(), r);

  const offerings = new Map(); // termId|courseId|group -> id
  const oRes = await client.query(
    `SELECT id, "termId", "courseId", "groupNumber" FROM course_offerings WHERE "universityId"=$1`,
    [UNIVERSITY_ID],
  );
  for (const r of oRes.rows) offerings.set(`${r.termId}|${r.courseId}|${r.groupNumber}`, r.id);

  // existing enrollment keys per student: studentId -> Set("termCode|courseCode|group")
  const existing = new Map();
  const eRes = await client.query(
    `SELECT e."studentId", t."termCode", c.code AS "courseCode", co."groupNumber", e.status, e."gradeValue"
     FROM enrollments e
     JOIN course_offerings co ON co.id=e."offeringId"
     JOIN academic_terms t ON t.id=co."termId"
     JOIN courses c ON c.id=co."courseId"
     WHERE e."universityId"=$1`,
    [UNIVERSITY_ID],
  );
  for (const r of eRes.rows) {
    let set = existing.get(r.studentId);
    if (!set) { set = new Set(); existing.set(r.studentId, set); }
    set.add(`${String(r.termCode).trim()}|${String(r.courseCode).trim()}|${Number(r.groupNumber)}`);
  }

  return { students, terms, courses, offerings, existing };
}

async function ensureOffering(client, offerings, termId, courseId, groupNumber) {
  const key = `${termId}|${courseId}|${groupNumber}`;
  const found = offerings.get(key);
  if (found) return found;
  if (DRY) {
    // fake negative id placeholder won't be used for actual insert in dry-run
    const fake = `DRY-${key}`;
    offerings.set(key, fake);
    return fake;
  }
  const ins = await client.query(
    `INSERT INTO course_offerings ("termId","courseId","groupNumber",capacity,"enrolledCount","offeringType","isActive","universityId")
     VALUES ($1,$2,$3,999,0,'TRANSFER',1,$4)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [termId, courseId, groupNumber, UNIVERSITY_ID],
  );
  if (ins.rows[0]) { offerings.set(key, ins.rows[0].id); return ins.rows[0].id; }
  const sel = await client.query(
    `SELECT id FROM course_offerings WHERE "termId"=$1 AND "courseId"=$2 AND "groupNumber"=$3 LIMIT 1`,
    [termId, courseId, groupNumber],
  );
  if (sel.rows[0]) { offerings.set(key, sel.rows[0].id); return sel.rows[0].id; }
  return null;
}

async function main() {
  const client = await pool.connect();
  try {
    console.log(`loading prod maps (universityId=${UNIVERSITY_ID})...`);
    const prod = await loadProd(client);
    console.log(`prod: students=${prod.students.size} terms=${prod.terms.size} courses=${prod.courses.size} offerings=${prod.offerings.size} studentsWithEnrollments=${prod.existing.size}`);

    const stats = {
      lines: 0, matchedStudent: 0, missingStudent: 0,
      alreadyExists: 0, inserted: 0, wouldInsert: 0,
      missingTerm: 0, missingCourse: 0, missingOffering: 0,
      droppedInserted: 0, registeredInserted: 0,
      badLine: 0,
    };
    const missingStudents = new Set();
    const missingTerms = new Set();
    const missingCourses = new Set();
    const samples = [];

    const rl = readline.createInterface({ input: createReadStream(FILE, { encoding: 'utf8' }), crlfDelay: Infinity });
    let batch = [];
    const BATCH_SIZE = 500;

    async function flushBatch(items) {
      if (!items.length) return;
      if (DRY) {
        for (const it of items) {
          stats.wouldInsert++;
          if (it.dropped) stats.droppedInserted++; else stats.registeredInserted++;
          if (samples.length < 30) samples.push(it.sample);
        }
        return;
      }
      await client.query('BEGIN');
      try {
        for (const it of items) {
          const res = await client.query(
            `INSERT INTO enrollments ("studentId","offeringId",status,"gradeValue","gradeStatus","hasEvaluated","registeredAt","samaGradeStatusCode","originalSamaCode","universityId")
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT ("studentId","offeringId") DO NOTHING`,
            [it.studentId, it.offeringId, it.status, it.grade, it.gradeStatus, it.grade !== null ? 1 : 0, it.registeredAt, null, it.originalSamaCode, UNIVERSITY_ID],
          );
          if (res.rowCount > 0) {
            stats.inserted++;
            if (it.dropped) stats.droppedInserted++; else stats.registeredInserted++;
            if (samples.length < 50) samples.push(it.sample);
          } else {
            stats.alreadyExists++; // raced or existed
          }
        }
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    }

    for await (const line of rl) {
      if (!line.trim()) continue;
      stats.lines++;
      let row;
      try { row = JSON.parse(line); } catch { stats.badLine++; continue; }

      const studentCode = String(row.StudentNumber || '').trim();
      if (!studentCode) continue;
      if (ONLY_STUDENT && studentCode !== ONLY_STUDENT) continue;

      const student = prod.students.get(studentCode);
      if (!student) {
        stats.missingStudent++;
        if (missingStudents.size < 50) missingStudents.add(studentCode);
        continue;
      }
      stats.matchedStudent++;

      const termCode = mapTermCode(row.TermCode);
      if (!termCode) continue;
      const term = prod.terms.get(termCode);
      if (!term) { stats.missingTerm++; if (missingTerms.size < 50) missingTerms.add(termCode); continue; }

      const courseCode = String(row.LessonCode || '').trim();
      const course = prod.courses.get(courseCode);
      if (!course) { stats.missingCourse++; if (missingCourses.size < 50) missingCourses.add(courseCode); continue; }

      const groupNumber = toInt(row.LessonGroup);
      if (groupNumber === null) continue;

      const key = `${termCode}|${courseCode}|${groupNumber}`;
      let existSet = prod.existing.get(student.id);
      if (existSet && existSet.has(key)) { stats.alreadyExists++; continue; }

      const offeringId = await ensureOffering(client, prod.offerings, term.id, course.id, groupNumber);
      if (!offeringId) { stats.missingOffering++; continue; }

      const dropped = isDropped(row);
      const grade = normGrade(row.Grade);
      const status = dropped ? 'DROPPED' : 'REGISTERED';
      const gradeStatus = gradeStatusFor(row, dropped, grade);
      const originalSamaCode = origCode(row);
      const registeredAt = term.startDate || new Date();

      batch.push({
        studentId: student.id,
        offeringId,
        status,
        grade,
        gradeStatus,
        registeredAt,
        originalSamaCode,
        dropped,
        sample: `${studentCode} ${termCode} ${courseCode} g=${groupNumber} ${status} lgs=${row.LessonGradeStatusId} sls=${row.StudentLessonStatusId} grade=${row.Grade ?? ''}`,
      });
      // mark as existing to avoid dup within same run
      if (!existSet) { existSet = new Set(); prod.existing.set(student.id, existSet); }
      existSet.add(key);

      if (batch.length >= BATCH_SIZE) {
        await flushBatch(batch);
        batch = [];
        if ((stats.inserted + stats.wouldInsert) % 2000 < BATCH_SIZE) {
          console.log(`  progress: lines=${stats.lines} inserted=${stats.inserted} wouldInsert=${stats.wouldInsert} exists=${stats.alreadyExists}`);
        }
      }
    }
    if (batch.length) await flushBatch(batch);

    console.log('=== SUMMARY ===');
    console.log(JSON.stringify(stats, null, 2));
    console.log('missingTerms(sample):', [...missingTerms].slice(0, 30).join(', '));
    console.log('missingCourses(sample):', [...missingCourses].slice(0, 30).join(', '));
    console.log('missingStudents(sample count):', missingStudents.size);
    console.log('sample inserts:');
    for (const s of samples.slice(0, 30)) console.log(' ', s);
    if (DRY) console.log('DRY RUN - no changes written.');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
