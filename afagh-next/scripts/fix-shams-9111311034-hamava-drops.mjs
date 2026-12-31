#!/usr/bin/env node
/**
 * تعمیر یک‌باره: بازسازی ردیف‌های جاافتادهٔ دانشجوی شمس 9111311034 (سمیرا جوادی)
 * بر اساس منبع اصلی هم‌آوا (Hamava SQL Server backup: Shams-Hamava).
 *
 * مشکل: در ایمپورت شمس، ترم 13912 و ردیف‌های حذف‌شده (حذف اضطراری/حذف شورای آموزشی/
 * حذف پزشکی/حذف در حذف‌و‌اضافه) برای این دانشجو وارد نشده بودند.
 *
 * منبع: جدول StudentLessons هم‌آوا (بکاپ Shams-Hamava) برای StudentNumber=9111311034.
 * این اسکریپت فقط همین ۱۱ ردیفِ مفقود را درج می‌کند (idempotent: ON CONFLICT DO NOTHING).
 *
 * اجرا (روی سرور، داخل کانتینر app):
 *   docker exec -i afagh_app node scripts/fix-shams-9111311034-hamava-drops.mjs
 * یا با DATABASE_URL:
 *   DATABASE_URL=... node scripts/fix-shams-9111311034-hamava-drops.mjs
 */
import pg from 'pg';

const { Pool } = pg;
const dbUrl = process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db';
const pool = new Pool({ connectionString: dbUrl });

const STUDENT_CODE = '9111311034';
const UNIVERSITY_ID = 4; // شمس

// ۱۱ ردیف مفقود (استخراج‌شده از Hamava.StudentLessons برای همین دانشجو)
const ROWS = [
  { termCode: '911', lessonCode: '131103', group: 2, lgsId: 13, slsId: 1, grade: null, note: 'حذف توسط شورای آموزشی' },
  { termCode: '911', lessonCode: '555501', group: 2, lgsId: 6,  slsId: 1, grade: null, note: 'حذف اضطراری' },
  { termCode: '912', lessonCode: '131109', group: 2, lgsId: 13, slsId: 1, grade: null, note: 'حذف توسط شورای آموزشی (ترم 13912)' },
  { termCode: '912', lessonCode: '131110', group: 2, lgsId: 13, slsId: 1, grade: null, note: 'حذف توسط شورای آموزشی (ترم 13912)' },
  { termCode: '912', lessonCode: '131111', group: 2, lgsId: 13, slsId: 1, grade: null, note: 'حذف توسط شورای آموزشی (ترم 13912)' },
  { termCode: '912', lessonCode: '131112', group: 1, lgsId: 13, slsId: 10, grade: null, note: 'حذف توسط شورای آموزشی/حذف توسط آموزش (ترم 13912)' },
  { termCode: '912', lessonCode: '555502', group: 2, lgsId: 13, slsId: 1, grade: null, note: 'حذف توسط شورای آموزشی (ترم 13912)' },
  { termCode: '912', lessonCode: '555503', group: 1, lgsId: 13, slsId: 1, grade: null, note: 'حذف توسط شورای آموزشی (ترم 13912)' },
  { termCode: '912', lessonCode: '555504', group: 1, lgsId: 13, slsId: 1, grade: null, note: 'حذف توسط شورای آموزشی (ترم 13912)' },
  { termCode: '931', lessonCode: '131132', group: 1, lgsId: 7,  slsId: 2, grade: null, note: 'حذف در حذف‌و‌اضافه (نمره گزارش نشده)' },
  { termCode: '932', lessonCode: '555502', group: 1, lgsId: 12, slsId: 1, grade: null, note: 'حذف پزشکی' },
];

function mapTermCode(hamavaTermCode) {
  // 911 -> 13911, 912 -> 13912, ...
  return `139${String(hamavaTermCode).slice(1)}`;
}

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const stu = await client.query(
      `SELECT id, "studentCode" FROM students WHERE "studentCode"=$1 AND "universityId"=$2 LIMIT 1`,
      [STUDENT_CODE, UNIVERSITY_ID],
    );
    if (!stu.rows[0]) throw new Error(`student not found: ${STUDENT_CODE} uni=${UNIVERSITY_ID}`);
    const student = stu.rows[0];
    console.log(`student: ${student.id} ${student.studentCode}`);

    let inserted = 0;
    let skipped = 0;
    const missing = [];

    for (const row of ROWS) {
      const termCode = mapTermCode(row.termCode);
      const term = await client.query(
        `SELECT id, "termCode", "startDate" FROM academic_terms WHERE "termCode"=$1 AND "universityId"=$2 LIMIT 1`,
        [termCode, UNIVERSITY_ID],
      );
      if (!term.rows[0]) { missing.push(`term not found: ${termCode}`); continue; }
      const termId = term.rows[0].id;
      const startDate = term.rows[0].startDate || new Date();

      const course = await client.query(
        `SELECT id, code, title FROM courses WHERE code=$1 AND "universityId"=$2 LIMIT 1`,
        [row.lessonCode, UNIVERSITY_ID],
      );
      if (!course.rows[0]) { missing.push(`course not found: ${row.lessonCode}`); continue; }
      const courseId = course.rows[0].id;

      // find or create offering
      let off = await client.query(
        `SELECT id FROM course_offerings WHERE "termId"=$1 AND "courseId"=$2 AND "groupNumber"=$3 LIMIT 1`,
        [termId, courseId, row.group],
      );
      let offeringId;
      if (off.rows[0]) {
        offeringId = off.rows[0].id;
      } else {
        const insOff = await client.query(
          `INSERT INTO course_offerings ("termId","courseId","groupNumber",capacity,"enrolledCount","offeringType","isActive","universityId")
           VALUES ($1,$2,$3,999,0,'TRANSFER',1,$4)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [termId, courseId, row.group, UNIVERSITY_ID],
        );
        if (insOff.rows[0]) {
          offeringId = insOff.rows[0].id;
          console.log(`  created offering: term=${termCode} course=${row.lessonCode} group=${row.group} id=${offeringId}`);
        } else {
          // race/unique shape fallback
          off = await client.query(
            `SELECT id FROM course_offerings WHERE "termId"=$1 AND "courseId"=$2 AND "groupNumber"=$3 LIMIT 1`,
            [termId, courseId, row.group],
          );
          offeringId = off.rows[0]?.id;
        }
      }
      if (!offeringId) { missing.push(`offering missing: ${termCode}/${row.lessonCode}/g${row.group}`); continue; }

      // varchar(10) in DB; keep traceable but short (H<lgsId>-<slsId>, source=Hamava)
      const originalSamaCode = `H${row.lgsId}-${row.slsId}`;
      const res = await client.query(
        `INSERT INTO enrollments ("studentId","offeringId",status,"gradeValue","gradeStatus","hasEvaluated","registeredAt","samaGradeStatusCode","originalSamaCode","universityId")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT ("studentId","offeringId") DO NOTHING`,
        [student.id, offeringId, 'DROPPED', row.grade, 'FINALIZED', 0, startDate, null, originalSamaCode, UNIVERSITY_ID],
      );
      if (res.rowCount > 0) {
        inserted++;
        console.log(`  + inserted: term=${termCode} course=${row.lessonCode} g=${row.group} lgs=${row.lgsId} sls=${row.slsId} (${row.note})`);
      } else {
        skipped++;
        console.log(`  = exists:   term=${termCode} course=${row.lessonCode} g=${row.group}`);
      }
    }

    if (missing.length) {
      console.log('MISSING/ERRORS:');
      for (const m of missing) console.log('  !', m);
      throw new Error(`aborting due to ${missing.length} missing refs`);
    }

    await client.query('COMMIT');
    console.log(`done. inserted=${inserted} skipped=${skipped} total=${ROWS.length}`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
