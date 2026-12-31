#!/usr/bin/env node
/**
 * تعمیر یک‌بارهٔ ترم ۱۴۰۵۱ آفاق بر اساس سما (uems1، ترم 14051) — 2026-12-31
 *
 *   ۱) ساخت ۳ درسِ جامانده در فهرست دروس آفاق: 57136، 57114، 57106
 *   ۲) ساخت ۶۳ ارائهٔ (درس، گروه) که در آفاق نبود: ۱٬۳۳۵ ردیف ثبت‌نام سما، ۴۳۹ دانشجو
 *   ۳) جابه‌جایی ۲۲ ثبت‌نامِ گروه‌ناهمخوان به گروهی که سما می‌گوید (اولویت سما)
 *
 * پیش‌فرض dry-run است؛ با `--apply` اعمال می‌شود. idempotent است (اجرای دوباره
 * چیزی نمی‌سازد و چیزی را جابه‌جا نمی‌کند). همه‌چیز در یک تراکنش است.
 * ثبت‌نام‌های ۱٬۳۳۵ ردیف با موتور رسمی `scripts/sama-sync.ts --apply` انجام
 * می‌شود (بعد از این اسکریپت)، نه اینجا.
 *
 * اجرا (روی سرور، با دسترسی به شبکهٔ دیتابیس):
 *   docker run --rm --network afagh_dbnet -v /root/afagh/afagh-next:/work -w /work \
 *     -e DATABASE_URL="$(docker exec afagh_app printenv DATABASE_URL)" --entrypoint "" \
 *     afagh-app:latest node scripts/fix-missing-offerings-14051.mjs --apply
 */
import pg from 'pg';
import { createHash } from 'node:crypto';

const { Client } = pg;
const APPLY = process.argv.includes('--apply');
const dbUrl = process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db';
const UNIVERSITY_ID = 1;
const TERM_CODE = '14051';

/* ── ۱) درس‌های جامانده (از LT7 سما؛ الگوی دروس ۵۷۱xx آفاق: دانشکدهٔ مدیریت، کارشناسی ارشد) ── */
const NEW_COURSES = [
  {
    "code": "57136",
    "title": "مديريت در ايران: سيرانديشه و عمل",
    "theoreticalUnits": 2.0,
    "practicalUnits": 0,
    "units": 2.0,
    "departmentId": 44,
    "degreeLevelId": 19,
    "courseType": "پايه",
    "courseNature": "پايه"
  },
  {
    "code": "57114",
    "title": "اصول حسابداري 1",
    "theoreticalUnits": 2.0,
    "practicalUnits": 0,
    "units": 2.0,
    "departmentId": 44,
    "degreeLevelId": 19,
    "courseType": "پايه",
    "courseNature": "پايه"
  },
  {
    "code": "57106",
    "title": "آمار و کاربرد آن در مديريت (1)",
    "theoreticalUnits": 2.0,
    "practicalUnits": 0,
    "units": 2.0,
    "departmentId": 44,
    "degreeLevelId": 19,
    "courseType": "پايه",
    "courseNature": "پايه"
  }
];

/* ── ۲) ارائه‌های جامانده: درس، گروه، ظرفیت (حداقل ۳۰ = عرف آفاق، یا تعداد دانشجوی سما) ── */
const NEW_OFFERINGS = [
  {
    "course": "99064",
    "group": 10,
    "capacity": 70
  },
  {
    "course": "99005",
    "group": 10,
    "capacity": 61
  },
  {
    "course": "99004",
    "group": 11,
    "capacity": 60
  },
  {
    "course": "99064",
    "group": 11,
    "capacity": 60
  },
  {
    "course": "99001",
    "group": 4,
    "capacity": 56
  },
  {
    "course": "99009",
    "group": 8,
    "capacity": 56
  },
  {
    "course": "48104",
    "group": 2,
    "capacity": 38
  },
  {
    "course": "48107",
    "group": 2,
    "capacity": 38
  },
  {
    "course": "48146",
    "group": 2,
    "capacity": 38
  },
  {
    "course": "99064",
    "group": 9,
    "capacity": 38
  },
  {
    "course": "43205",
    "group": 1,
    "capacity": 37
  },
  {
    "course": "43207",
    "group": 1,
    "capacity": 37
  },
  {
    "course": "43208",
    "group": 1,
    "capacity": 37
  },
  {
    "course": "43212",
    "group": 1,
    "capacity": 37
  },
  {
    "course": "43249",
    "group": 1,
    "capacity": 37
  },
  {
    "course": "48128",
    "group": 2,
    "capacity": 37
  },
  {
    "course": "43201",
    "group": 1,
    "capacity": 36
  },
  {
    "course": "99005",
    "group": 11,
    "capacity": 31
  },
  {
    "course": "53101",
    "group": 3,
    "capacity": 30
  },
  {
    "course": "53102",
    "group": 3,
    "capacity": 30
  },
  {
    "course": "53172",
    "group": 3,
    "capacity": 30
  },
  {
    "course": "57101",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "57104",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "57136",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "99004",
    "group": 12,
    "capacity": 30
  },
  {
    "course": "99009",
    "group": 7,
    "capacity": 30
  },
  {
    "course": "57114",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "57125",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "49020",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "49027",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "43205",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "43207",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "43208",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "43212",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "43249",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "43201",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "99055",
    "group": 2,
    "capacity": 30
  },
  {
    "course": "99004",
    "group": 30,
    "capacity": 30
  },
  {
    "course": "99005",
    "group": 30,
    "capacity": 30
  },
  {
    "course": "35004",
    "group": 20,
    "capacity": 30
  },
  {
    "course": "35005",
    "group": 20,
    "capacity": 30
  },
  {
    "course": "39205",
    "group": 30,
    "capacity": 30
  },
  {
    "course": "43211",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "45104",
    "group": 30,
    "capacity": 30
  },
  {
    "course": "47012",
    "group": 13,
    "capacity": 30
  },
  {
    "course": "47015",
    "group": 13,
    "capacity": 30
  },
  {
    "course": "48105",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "48111",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "48124",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "56001",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "57106",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "80022",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "81026",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "81028",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "87009",
    "group": 1,
    "capacity": 30
  },
  {
    "course": "99001",
    "group": 13,
    "capacity": 30
  },
  {
    "course": "99003",
    "group": 73,
    "capacity": 30
  },
  {
    "course": "99004",
    "group": 73,
    "capacity": 30
  },
  {
    "course": "99005",
    "group": 73,
    "capacity": 30
  },
  {
    "course": "99009",
    "group": 60,
    "capacity": 30
  },
  {
    "course": "99011",
    "group": 73,
    "capacity": 30
  },
  {
    "course": "99012",
    "group": 13,
    "capacity": 30
  },
  {
    "course": "99064",
    "group": 73,
    "capacity": 30
  }
];

/* ── ۳) جابه‌جایی گروه: ثبت‌نام آفاق → گروه سما ── */
const GROUP_MOVES = [
  {
    "studentCode": "4021227030",
    "course": "99041",
    "fromGroup": 2,
    "toGroup": 8,
    "enrollmentId": 1643204,
    "fromOfferingId": 76379,
    "toOfferingId": 76376
  },
  {
    "studentCode": "4021245012",
    "course": "99041",
    "fromGroup": 2,
    "toGroup": 8,
    "enrollmentId": 1643395,
    "fromOfferingId": 76379,
    "toOfferingId": 76376
  },
  {
    "studentCode": "4021254136",
    "course": "54002",
    "fromGroup": 2,
    "toGroup": 1,
    "enrollmentId": 1644714,
    "fromOfferingId": 77762,
    "toOfferingId": 76731
  },
  {
    "studentCode": "4021259701",
    "course": "59002",
    "fromGroup": 2,
    "toGroup": 1,
    "enrollmentId": 1662592,
    "fromOfferingId": 76545,
    "toOfferingId": 76544
  },
  {
    "studentCode": "4022249501",
    "course": "49044",
    "fromGroup": 3,
    "toGroup": 1,
    "enrollmentId": 2609191,
    "fromOfferingId": 79324,
    "toOfferingId": 76703
  },
  {
    "studentCode": "4022249501",
    "course": "49120",
    "fromGroup": 3,
    "toGroup": 1,
    "enrollmentId": 2609190,
    "fromOfferingId": 79331,
    "toOfferingId": 76721
  },
  {
    "studentCode": "4022253640",
    "course": "99041",
    "fromGroup": 2,
    "toGroup": 8,
    "enrollmentId": 1646370,
    "fromOfferingId": 76379,
    "toOfferingId": 76376
  },
  {
    "studentCode": "4031227006",
    "course": "99041",
    "fromGroup": 2,
    "toGroup": 8,
    "enrollmentId": 1647295,
    "fromOfferingId": 76379,
    "toOfferingId": 76376
  },
  {
    "studentCode": "4031227007",
    "course": "99041",
    "fromGroup": 2,
    "toGroup": 8,
    "enrollmentId": 1647311,
    "fromOfferingId": 76379,
    "toOfferingId": 76376
  },
  {
    "studentCode": "4031257034",
    "course": "99041",
    "fromGroup": 2,
    "toGroup": 8,
    "enrollmentId": 1649501,
    "fromOfferingId": 76379,
    "toOfferingId": 76376
  },
  {
    "studentCode": "4032254302",
    "course": "54002",
    "fromGroup": 2,
    "toGroup": 1,
    "enrollmentId": 1652314,
    "fromOfferingId": 77762,
    "toOfferingId": 76731
  },
  {
    "studentCode": "4032254334",
    "course": "54002",
    "fromGroup": 2,
    "toGroup": 1,
    "enrollmentId": 1652449,
    "fromOfferingId": 77762,
    "toOfferingId": 76731
  },
  {
    "studentCode": "4041254150",
    "course": "99041",
    "fromGroup": 2,
    "toGroup": 8,
    "enrollmentId": 1655801,
    "fromOfferingId": 76379,
    "toOfferingId": 76376
  },
  {
    "studentCode": "4042254208",
    "course": "54002",
    "fromGroup": 2,
    "toGroup": 1,
    "enrollmentId": 1660363,
    "fromOfferingId": 77762,
    "toOfferingId": 76731
  },
  {
    "studentCode": "4042254603",
    "course": "54002",
    "fromGroup": 2,
    "toGroup": 1,
    "enrollmentId": 1660490,
    "fromOfferingId": 77762,
    "toOfferingId": 76731
  },
  {
    "studentCode": "4042254605",
    "course": "54002",
    "fromGroup": 2,
    "toGroup": 1,
    "enrollmentId": 1660508,
    "fromOfferingId": 77762,
    "toOfferingId": 76731
  },
  {
    "studentCode": "4042259223",
    "course": "59002",
    "fromGroup": 2,
    "toGroup": 1,
    "enrollmentId": 1660659,
    "fromOfferingId": 76545,
    "toOfferingId": 76544
  },
  {
    "studentCode": "4051253029",
    "course": "99005",
    "fromGroup": 3,
    "toGroup": 9,
    "enrollmentId": 2611852,
    "fromOfferingId": 77200,
    "toOfferingId": 79423
  },
  {
    "studentCode": "4051253709",
    "course": "99005",
    "fromGroup": 3,
    "toGroup": 9,
    "enrollmentId": 2611879,
    "fromOfferingId": 77200,
    "toOfferingId": 79423
  },
  {
    "studentCode": "4051517721",
    "course": "99002",
    "fromGroup": 3,
    "toGroup": 30,
    "enrollmentId": 2611150,
    "fromOfferingId": 77184,
    "toOfferingId": 77878
  },
  {
    "studentCode": "4052239605",
    "course": "99003",
    "fromGroup": 7,
    "toGroup": 30,
    "enrollmentId": 2611390,
    "fromOfferingId": 79355,
    "toOfferingId": 77945
  },
  {
    "studentCode": "4052239605",
    "course": "99064",
    "fromGroup": 8,
    "toGroup": 30,
    "enrollmentId": 2611392,
    "fromOfferingId": 79361,
    "toOfferingId": 77950
  }
];

function auditHash(row) {
  return createHash('sha256').update(JSON.stringify([
    'afagh-audit-v2', row.actorUserId, row.action, row.entityType,
    row.entityId, row.details, row.ipAddress, row.createdAt.toISOString(), row.prevHash ?? '',
  ])).digest('hex');
}

async function writeAudit(client, { action, entityType, entityId, details }) {
  await client.query('SELECT pg_advisory_xact_lock(1801675111, 2)');
  const last = await client.query('SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1');
  const prevHash = last.rows[0]?.hash ?? '';
  const createdAt = new Date();
  const detailsStr = details == null ? null : JSON.stringify(details);
  const encoded = JSON.stringify({ auditFormat: 'afagh-audit-v2', data: detailsStr });
  const row = {
    actorUserId: null, action, entityType, entityId: entityId ?? null,
    details: encoded, ipAddress: null, createdAt, prevHash,
  };
  const hash = auditHash(row);
  await client.query(
    `INSERT INTO audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash, "ipAddress", "createdAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [row.actorUserId, row.action, row.entityType, row.entityId, row.details, row.prevHash, hash, row.ipAddress, row.createdAt],
  );
  return hash;
}

async function main() {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  const stats = {
    coursesCreated: [], offeringsCreated: [], offeringsExisting: 0,
    movesDone: [], movesSkipped: 0, movesConflict: [],
  };
  try {
    await client.query('BEGIN');

    const term = await client.query(
      `SELECT id FROM academic_terms WHERE "universityId"=$1 AND "termCode"=$2 LIMIT 1`,
      [UNIVERSITY_ID, TERM_CODE],
    );
    if (!term.rows[0]) throw new Error(`term not found: ${TERM_CODE} uni=${UNIVERSITY_ID}`);
    const termId = Number(term.rows[0].id);
    console.log(`term ${TERM_CODE} -> id ${termId}  mode=${APPLY ? 'APPLY' : 'DRY-RUN'}`);

    /* ── ۱) درس‌ها ── */
    const courseIdByCode = new Map();
    for (const c of NEW_COURSES) {
      const ex = await client.query(
        `SELECT id FROM courses WHERE "universityId"=$1 AND code=$2 LIMIT 1`, [UNIVERSITY_ID, c.code]);
      if (ex.rows[0]) { courseIdByCode.set(c.code, Number(ex.rows[0].id)); continue; }
      const ins = await client.query(
        `INSERT INTO courses (code, title, "theoreticalUnits", "practicalUnits", units,
           "courseType", "departmentId", "gradingType", "affectsGpa", "offeringScope",
           "locationType", "universityId", "courseNature", "degreeLevelId", "courseIsActive",
           "isThesis", "hasProject", "internshipUnits", "emergencyWithdrawal")
         VALUES ($1,$2,$3,$4,$5,$6,$7,'NUMERIC',1,'DEPARTMENTAL','IN_CAMPUS',$8,$9,$10,1,0,0,0,0)
         RETURNING id`,
        [c.code, c.title, c.theoreticalUnits, c.practicalUnits, c.units,
         c.courseType, c.departmentId, UNIVERSITY_ID, c.courseNature, c.degreeLevelId],
      );
      courseIdByCode.set(c.code, Number(ins.rows[0].id));
      stats.coursesCreated.push({ id: Number(ins.rows[0].id), code: c.code, title: c.title });
      console.log(`  + course ${c.code} «${c.title}» id=${ins.rows[0].id}`);
    }

    /* ── ۲) ارائه‌ها ── */
    for (const o of NEW_OFFERINGS) {
      let courseId = courseIdByCode.get(o.course);
      if (!courseId) {
        const cq = await client.query(
          `SELECT id FROM courses WHERE "universityId"=$1 AND code=$2 LIMIT 1`, [UNIVERSITY_ID, o.course]);
        if (!cq.rows[0]) throw new Error(`course not found: ${o.course}`);
        courseId = Number(cq.rows[0].id);
        courseIdByCode.set(o.course, courseId);
      }
      const ex = await client.query(
        `SELECT id, "isActive" FROM course_offerings
          WHERE "termId"=$1 AND "courseId"=$2 AND "groupNumber"=$3
          ORDER BY "enrolledCount" DESC, "isActive" DESC, id ASC LIMIT 1`,
        [termId, courseId, o.group],
      );
      if (ex.rows[0]) { stats.offeringsExisting++; continue; }
      const ins = await client.query(
        `INSERT INTO course_offerings ("termId","courseId","groupNumber",capacity,"enrolledCount","offeringType","isActive","universityId")
         VALUES ($1,$2,$3,$4,0,'NORMAL',1,$5) RETURNING id`,
        [termId, courseId, o.group, o.capacity, UNIVERSITY_ID],
      );
      stats.offeringsCreated.push({ id: Number(ins.rows[0].id), course: o.course, group: o.group, capacity: o.capacity });
    }
    console.log(`  offerings: created=${stats.offeringsCreated.length} existing=${stats.offeringsExisting}`);

    /* ── ۳) جابه‌جایی گروه ── */
    const touched = new Set();
    for (const m of GROUP_MOVES) {
      const stu = await client.query(
        `SELECT id FROM students WHERE "universityId"=$1 AND "studentCode"=$2`, [UNIVERSITY_ID, m.studentCode]);
      if (stu.rows.length !== 1) throw new Error(`student lookup failed: ${m.studentCode} rows=${stu.rows.length}`);
      const studentId = Number(stu.rows[0].id);

      const enr = await client.query(
        `SELECT e.id, e."studentId", e."offeringId", e.status, co."courseId", co."groupNumber", c.code AS course_code
           FROM enrollments e
           JOIN course_offerings co ON co.id = e."offeringId"
           JOIN courses c ON c.id = co."courseId"
          WHERE e.id = $1`, [m.enrollmentId]);
      if (!enr.rows[0]) throw new Error(`enrollment not found: ${m.enrollmentId}`);
      const e = enr.rows[0];
      if (Number(e.studentId) !== studentId) throw new Error(`enrollment ${m.enrollmentId} student mismatch`);
      if (String(e.course_code).replace(/^0+/, '') !== m.course) throw new Error(`enrollment ${m.enrollmentId} course mismatch: ${e.course_code} vs ${m.course}`);
      if (Number(e.groupNumber) !== m.fromGroup) throw new Error(`enrollment ${m.enrollmentId} group mismatch: ${e.groupNumber} vs ${m.fromGroup}`);

      const courseId = courseIdByCode.get(m.course) ?? Number(e.courseId);
      const tgt = await client.query(
        `SELECT id, "groupNumber", "isActive" FROM course_offerings
          WHERE "termId"=$1 AND "courseId"=$2 AND "groupNumber"=$3
          ORDER BY "enrolledCount" DESC, "isActive" DESC, id ASC LIMIT 1`,
        [termId, courseId, m.toGroup]);
      if (!tgt.rows[0]) throw new Error(`target offering not found: ${m.course} g${m.toGroup}`);
      const toOfferingId = Number(tgt.rows[0].id);
      if (toOfferingId !== m.toOfferingId) {
        console.log(`  ! target offering changed for ${m.course} g${m.toGroup}: expected ${m.toOfferingId}, live ${toOfferingId} — using live`);
      }
      if (toOfferingId === Number(e.offeringId)) { stats.movesSkipped++; continue; } // already there

      const conflict = await client.query(
        `SELECT id FROM enrollments WHERE "studentId"=$1 AND "offeringId"=$2 LIMIT 1`,
        [studentId, toOfferingId]);
      if (conflict.rows[0]) {
        stats.movesConflict.push({ studentCode: m.studentCode, course: m.course, existingId: Number(conflict.rows[0].id) });
        continue;
      }

      const up = await client.query(
        `UPDATE enrollments SET "offeringId"=$1 WHERE id=$2 AND "offeringId"=$3`,
        [toOfferingId, m.enrollmentId, Number(e.offeringId)]);
      if (up.rowCount !== 1) throw new Error(`move update failed for enrollment ${m.enrollmentId}`);
      touched.add(Number(e.offeringId));
      touched.add(toOfferingId);
      stats.movesDone.push({
        enrollmentId: m.enrollmentId, studentCode: m.studentCode, course: m.course,
        fromGroup: m.fromGroup, toGroup: m.toGroup,
        fromOfferingId: Number(e.offeringId), toOfferingId,
      });
    }
    console.log(`  moves: done=${stats.movesDone.length} skipped=${stats.movesSkipped} conflict=${stats.movesConflict.length}`);

    /* ── ۴) بازشماری enrolledCount ارائه‌های متأثر (فرمول رسمی enrollment-count.ts) ── */
    const ids = [...touched];
    if (ids.length) {
      await client.query(
        `UPDATE course_offerings o SET "enrolledCount" = (
            (SELECT count(*) FROM enrollments e WHERE e."offeringId" = o.id AND e.status = 'REGISTERED')
            + (SELECT count(*) FROM enroll_bypass_requests b WHERE b."offeringId" = o.id
                 AND b."seatReserved" = 1 AND b.status IN ('PENDING_MANAGER','ESCALATED_EXPERT'))
          )::int WHERE o.id = ANY($1::int[])`, [ids]);
    }

    /* ── ۵) حسابرسی (فقط اگر تغییری هست) ── */
    const changed = stats.coursesCreated.length || stats.offeringsCreated.length || stats.movesDone.length;
    if (changed) {
      if (stats.coursesCreated.length || stats.offeringsCreated.length) {
        await writeAudit(client, {
          action: 'SAMA_OFFERING_CREATE', entityType: 'course_offerings', entityId: null,
          details: {
            termCode: TERM_CODE, universityId: UNIVERSITY_ID,
            coursesCreated: stats.coursesCreated, offeringsCreated: stats.offeringsCreated,
            offeringsExisting: stats.offeringsExisting,
            source: 'uems1/14051 (SUS + LT7) — اسکریپت fix-missing-offerings-14051',
          },
        });
      }
      if (stats.movesDone.length) {
        await writeAudit(client, {
          action: 'SAMA_GROUP_ALIGN', entityType: 'enrollments', entityId: null,
          details: {
            termCode: TERM_CODE, universityId: UNIVERSITY_ID,
            moved: stats.movesDone, skipped: stats.movesSkipped, conflict: stats.movesConflict,
            note: 'اولویت با سما: ثبت‌نام به همان گروهی که سما می‌گوید منتقل شد',
          },
        });
      }
    }

    if (APPLY) { await client.query('COMMIT'); console.log('COMMITTED'); }
    else { await client.query('ROLLBACK'); console.log('DRY-RUN — rolled back'); }
    console.log(JSON.stringify(stats, null, 1));
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
